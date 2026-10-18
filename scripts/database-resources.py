"""Prepare verified desktop PostgreSQL resources; never access user database storage."""

import argparse
import ctypes
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "apps/desktop/src-tauri/Cargo.toml"


@contextmanager
def preparation_permissions():
    # Preparation is a single-threaded build process. Keep the staging root
    # private while giving published assets stable read/execute permissions.
    previous = os.umask(0o022)
    try:
        yield
    finally:
        os.umask(previous)


def run(arguments, *, cwd=ROOT, env=None):
    result = subprocess.run(arguments, cwd=cwd, env=env, capture_output=True, timeout=1800)
    if result.returncode:
        # Build diagnostics can contain private paths. Callers retain them only in
        # their ignored local log, and normal command output remains portable.
        directory = ROOT / ".local"
        directory.mkdir(exist_ok=True)
        with tempfile.NamedTemporaryFile(prefix="database-resource-command-", suffix=".log", dir=directory, delete=False) as log:
            log.write(result.stdout + result.stderr)
            name = Path(log.name).name
        raise RuntimeError("Resource command failed; inspect .local/" + name)
    return result.stdout.decode("utf-8")


def resource_tool():
    output = run(["cargo", "build", "--manifest-path", str(MANIFEST), "--locked", "--offline", "--no-default-features",
                  "--features", "resource-tools", "--bin", "essential-budget-resources",
                  "--message-format=json"])
    for line in reversed(output.splitlines()):
        record = json.loads(line)
        if record.get("reason") == "compiler-artifact" and record.get("executable"):
            if record["target"]["name"] == "essential-budget-resources":
                return Path(record["executable"])
    raise RuntimeError("Resource verifier build did not produce an executable")


def checksum(path):
    with path.open("rb") as content:
        return hashlib.file_digest(content, "sha256").hexdigest()


def publish(source, destination):
    """Atomic no-replace rename; unsupported filesystems fail closed."""
    if sys.platform == "win32":
        os.rename(source, destination)  # Windows refuses any existing destination.
        return
    library = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        operation = library.renamex_np
        operation.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
        operation.restype = ctypes.c_int
        result = operation(os.fsencode(source), os.fsencode(destination), 0x4)  # RENAME_EXCL
    elif sys.platform == "linux":
        operation = library.renameat2
        operation.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        operation.restype = ctypes.c_int
        result = operation(-100, os.fsencode(source), -100, os.fsencode(destination), 1)  # NOREPLACE
    else:
        raise RuntimeError("Atomic resource publication is unavailable")
    if result:
        raise RuntimeError("Atomic resource publication refused; existing destination preserved")


def audit_native(root, plan):
    native = [root / name for name in plan["files"] if name.startswith(("bin/", "lib/"))]
    for path in native:
        if plan["platform"] == "macos":
            architecture = "arm64" if plan["target"].startswith("aarch64") else "x86_64"
            if run(["lipo", "-archs", str(path)]).strip() != architecture:
                raise RuntimeError("Unexpected database architecture")
            headers = run(["otool", "-l", str(path)])
            floor = re.search(r"\bminos ([0-9.]+)", headers)
            if floor is None or tuple(map(int, floor[1].split("."))) > (13, 0):
                raise RuntimeError("Database exceeds the macOS deployment floor")
            allowed = {"/usr/lib/libSystem.B.dylib", "/usr/lib/libz.1.dylib", "@rpath/libpq.5.dylib"}
            loads = run(["otool", "-L", str(path)]).splitlines()[1:]
            if any(line.strip().split(" (", 1)[0] not in allowed for line in loads):
                raise RuntimeError("Unexpected database library dependency")
            expected = "@loader_path/.." if path.parent.name == "postgresql" else "@loader_path/../lib"
            if re.findall(r"\bpath (.+?) \(offset", headers) != [expected]:
                raise RuntimeError("Unexpected database library search path")
            run(["codesign", "--verify", "--strict", str(path)])
        elif plan["platform"] == "linux":
            arm = plan["target"].startswith("aarch64")
            machine = r"AArch64" if arm else r"Advanced Micro Devices X86-64"
            loader = "ld-linux-aarch64.so.1" if arm else "ld-linux-x86-64.so.2"
            if not re.search(r"Machine:\s+" + machine + r"\b", run(["readelf", "--file-header", str(path)])):
                raise RuntimeError("Unexpected database architecture")
            allowed = {loader, "libc.so.6", "libm.so.6", "libpq.so.5", "libz.so.1",
                       "libpthread.so.0", "libdl.so.2", "librt.so.1"}
            if not set(run(["patchelf", "--print-needed", str(path)]).splitlines()).issubset(allowed):
                raise RuntimeError("Unexpected database library dependency")
            expected = "$ORIGIN/.." if path.parent.name == "postgresql" else "$ORIGIN/../lib"
            if run(["patchelf", "--print-rpath", str(path)]).strip() != expected:
                raise RuntimeError("Unexpected database library search path")
            info = run(["readelf", "--version-info", str(path)])
            versions = [tuple(map(int, value.split("."))) for value in re.findall(r"Name: GLIBC_([0-9.]+)", info)]
            if (versions and max(versions) > (2, 34)) or "GLIBC_PRIVATE" in info:
                raise RuntimeError("Database exceeds the direct glibc symbol floor")
        else:
            raise RuntimeError("Windows production resource auditing remains pending")
    for name in plan["files"]:
        if name.startswith("bin/"):
            if plan["postgresVersion"] not in run([str(root / name), "--version"]):
                raise RuntimeError("Rewritten database tool did not report the pinned version")


def audit_privacy(root, names):
    prefixes = {os.fsencode(Path.home()), os.fsencode(ROOT)}
    pattern = re.compile(rb"(?:/Users/|/home/|[A-Za-z]:\\Users\\)[^\s\x00/\\]+[/\\]")
    for name in names:
        with (root / name).open("rb") as source:
            overlap = b""
            while chunk := source.read(65536):
                data = overlap + chunk
                if any(prefix in data for prefix in prefixes) or pattern.search(data):
                    raise RuntimeError("Database resource contains a private path; no path printed")
                overlap = data[-4096:]


def build_source(archive, work, stage, plan):
    expected_prefix = "postgresql-" + plan["postgresVersion"]
    with tarfile.open(archive, "r:bz2") as source:
        entries = source.getmembers()
        if len(entries) > 20000 or sum(entry.size for entry in entries) > 2 * 1024**3:
            raise RuntimeError("Database source archive exceeds build bounds")
        for entry in entries:
            path = PurePosixPath(entry.name)
            if (path.is_absolute() or ".." in path.parts or "\\" in entry.name
                    or not path.parts or path.parts[0] != expected_prefix
                    or not (entry.isfile() or entry.isdir())):
                raise RuntimeError("Unexpected database source archive entry")
        source.extractall(work, filter="data")
    source_root = work / expected_prefix
    prefix = "/usr/local/essential-budget"
    installed = work / "install" / prefix.removeprefix("/")
    env = os.environ.copy()
    env.update(CFLAGS="-O2", CPPFLAGS="", LDFLAGS="", LC_ALL="C", TZ="UTC")
    if plan["platform"] == "macos":
        architecture = "arm64" if plan["target"].startswith("aarch64") else "x86_64"
        env.update(MACOSX_DEPLOYMENT_TARGET="13.0", CFLAGS=f"-O2 -mmacosx-version-min=13.0 -arch {architecture}")
    else:
        if run(["patchelf", "--version"]).strip() != "patchelf 0.19.2":
            raise RuntimeError("The reviewed patchelf 0.19.2 is required")
    run(["./configure", "--host=" + plan["target"], "--prefix=" + prefix, "--without-icu", "--without-readline",
         "--without-openssl", "--without-libxml", "--without-gssapi", "--without-ldap",
         "--without-pam", "--without-lz4", "--without-zstd", "--with-zlib", "--disable-rpath"],
        cwd=source_root, env=env)
    run(["make", "-j4"], cwd=source_root, env=env)
    run(["make", "install", "DESTDIR=" + str(work / "install")], cwd=source_root, env=env)
    run(["make", "-C", "contrib/pg_trgm", "install", "DESTDIR=" + str(work / "install")],
        cwd=source_root, env=env)
    notices = {"COPYRIGHT": source_root / "COPYRIGHT",
               "THIRD-PARTY-NOTICES": ROOT / "apps/desktop/src-tauri/native/assets/postgresql-notices.txt"}
    for name in plan["files"]:
        original = notices.get(name, installed / name)
        destination = stage / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(original, destination)
        destination.chmod(0o755 if name.startswith(("bin/", "lib/")) else 0o644)
    if plan["platform"] == "macos":
        run(["install_name_tool", "-id", "@rpath/libpq.5.dylib", str(stage / "lib/libpq.5.dylib")])
    for name in plan["files"]:
        if not name.startswith(("bin/", "lib/")):
            continue
        path = stage / name
        if plan["platform"] == "macos":
            run(["install_name_tool", "-change", prefix + "/lib/libpq.5.dylib", "@rpath/libpq.5.dylib", str(path)])
            rpath = "@loader_path/.." if path.parent.name == "postgresql" else "@loader_path/../lib"
            run(["install_name_tool", "-add_rpath", rpath, str(path)])
            run(["codesign", "--force", "--sign", "-", str(path)])
        else:
            run(["strip", "--strip-debug", str(path)])
            rpath = "$ORIGIN/.." if path.parent.name == "postgresql" else "$ORIGIN/../lib"
            run(["patchelf", "--set-rpath", rpath, str(path)])


def prepare(args):
    tool = resource_tool()
    plan = json.loads(run([str(tool), "plan", args.target]))
    host = (sys.platform, platform.machine().lower())
    supported = {
        "aarch64-apple-darwin": ("darwin", "arm64"),
        "x86_64-apple-darwin": ("darwin", "x86_64"),
        "aarch64-unknown-linux-gnu": ("linux", "aarch64"),
        "x86_64-unknown-linux-gnu": ("linux", "x86_64"),
    }
    if supported.get(args.target) != host:
        raise RuntimeError("Resource preparation requires its supported native build host")
    destination = args.destination.absolute()
    destination.parent.mkdir(parents=True, exist_ok=True)
    lock = destination.parent / ("." + destination.name + ".prepare.lock")
    # Exclusive creation covers cooperating builders; no stale lock is removed automatically.
    descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        os.close(descriptor)
        if os.path.lexists(destination):
            raise RuntimeError("Resource destination exists; overwrite refused")
        with tempfile.TemporaryDirectory(prefix=".postgres-prepare-", dir=destination.parent) as temporary:
            work = Path(temporary)
            archive = args.archive or work / "source.tar.bz2"
            if args.archive is None:
                run(["curl", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
                     "--proto-redir", "=https", "--max-time", "600", "--max-filesize", "536870912",
                     plan["sourceUrl"], "--output", str(archive)])
            if checksum(archive) != plan["sourceSha256"]:
                raise RuntimeError("Database archive checksum mismatch; extraction refused")
            stage = work / "prepared"
            stage.mkdir()
            build_source(archive, work, stage, plan)
            audit_native(stage, plan)
            audit_privacy(stage, plan["files"])
            payload = {"format": 1, "postgresVersion": plan["postgresVersion"], "target": args.target,
                       "sourceSha256": plan["sourceSha256"], "files": []}
            for name in plan["files"]:
                path = stage / name
                payload["files"].append({"path": name, "bytes": path.stat().st_size, "sha256": checksum(path)})
                with path.open("rb") as resource:
                    os.fsync(resource.fileno())
            manifest = stage / "manifest.json"
            with manifest.open("x", encoding="utf-8") as output:
                json.dump(payload, output, separators=(",", ":"))
                output.flush()
                os.fsync(output.fileno())
            digest = checksum(manifest)
            result = json.loads(run([str(tool), "verify", args.target, str(stage), digest]))
            publish(stage, destination)
            # Re-read the promoted bytes before reporting success.
            run([str(tool), "verify", args.target, str(destination), digest])
            print(json.dumps({**result, "target": args.target, "manifestSha256": digest}))
    finally:
        lock.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True)
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--destination", type=Path,
                        default=ROOT / "apps/desktop/src-tauri/resources/postgres")
    try:
        with preparation_permissions():
            prepare(parser.parse_args())
    except (OSError, RuntimeError, subprocess.SubprocessError, tarfile.TarError, ValueError) as error:
        message = str(error) if isinstance(error, RuntimeError) else "Database resource preparation failed"
        print(message, file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
