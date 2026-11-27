"""Prepare verified desktop PostgreSQL resources; never access user database storage."""

import argparse
import base64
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
import xml.etree.ElementTree as ET
import zipfile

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


def run(arguments, *, cwd=ROOT, env=None, failure_message=None, timeout=1800, input_bytes=None, decode_output=True):
    result = subprocess.run(arguments, cwd=cwd, env=env, input=input_bytes, capture_output=True, timeout=timeout)
    failure = None
    if not result.returncode:
        if not decode_output:
            return result.stdout
        try:
            return result.stdout.decode("utf-8")
        except UnicodeDecodeError:
            failure = "invalid-utf8-output"
    # Build diagnostics can contain private paths. Callers retain them only in
    # their ignored local log, and normal command output remains portable.
    directory = ROOT / ".local"
    directory.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(prefix="database-resource-command-", suffix=".log", dir=directory, delete=False) as log:
        metadata = {"program": Path(arguments[0]).name, "returnCode": result.returncode,
                    "returnCodeHex": f"0x{result.returncode & 0xffffffff:08x}"}
        if failure is not None:
            metadata["failure"] = failure
        log.write(json.dumps(metadata, separators=(",", ":")).encode("ascii") + b"\n")
        log.write(result.stdout + result.stderr)
        name = Path(log.name).name
    raise RuntimeError(failure_message or "Resource command failed; inspect .local/" + name)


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
    digest = hashlib.sha256()
    with path.open("rb") as content:
        for block in iter(lambda: content.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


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


def audit_windows_native(root, plan, reader):
    """Inspect every selected PE with the supplied Rust LLVM tools installation."""
    bundled = {Path(name).name.lower() for name in plan["files"] if name.startswith(("bin/", "lib/"))}
    # Exact observed Windows API/CRT boundary; do not accept arbitrary API-set names.
    external = {"advapi32.dll", "bcrypt.dll", "crypt32.dll", "kernel32.dll", "msvcp140.dll",
                "msvcrt.dll", "secur32.dll", "shell32.dll", "user32.dll", "vcruntime140.dll",
                "wldap32.dll", "ws2_32.dll"}
    external.update("api-ms-win-crt-" + part + "-l1-1-0.dll" for part in (
        "convert", "environment", "filesystem", "heap", "locale", "math", "multibyte",
        "runtime", "stdio", "string", "time", "utility"))
    observed = set()
    for name in plan["files"]:
        if not name.startswith(("bin/", "lib/")):
            continue
        path = root / name
        # ASCII basenames keep tool diagnostics independent of the host code page.
        headers = run([str(reader), "--file-headers", "--coff-imports", path.name], cwd=path.parent, timeout=30).replace("\r\n", "\n")
        if (re.findall(r"^Format: (.+)$", headers, re.M) != ["COFF-x86-64"]
                or re.findall(r"^  Machine: (.+)$", headers, re.M) != ["IMAGE_FILE_MACHINE_AMD64 (0x8664)"]
                or re.findall(r"^  Magic: (.+)$", headers, re.M) != ["0x20B", "MZ"]):
            raise RuntimeError("Unexpected Windows database architecture")
        if re.findall(r"DelayImportDescriptorSize: (\S+)", headers) != ["0x0"]:
            raise RuntimeError("Unreviewed Windows delay-loaded dependency")
        major = re.findall(r"MajorSubsystemVersion: (\d+)", headers)
        minor = re.findall(r"MinorSubsystemVersion: (\d+)", headers)
        if len(major) != 1 or len(minor) != 1 or (int(major[0]), int(minor[0])) > (10, 0):
            raise RuntimeError("Windows database exceeds the subsystem version floor")
        imports = re.findall(r"^Import \{\n  Name: ([^\r\n]+)", headers, re.M)
        table = re.findall(r"^    ImportTableSize: (0x[0-9A-Fa-f]+)$", headers, re.M)
        if (len(imports) != len(re.findall(r"^Import \{", headers, re.M)) or len(table) != 1
                or bool(imports) != (int(table[0], 16) != 0)):
            raise RuntimeError("Incomplete Windows dependency inspection")
        folded = {name.lower() for name in imports}
        if not folded.issubset(bundled | external):
            raise RuntimeError("Unexpected Windows database dependency")
        observed.update(folded - bundled)
    return sorted(observed)


def audit_native(root, plan, *, pe_reader=None):
    if plan["platform"] == "windows":
        audit_windows_native(root, plan, pe_reader)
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
        elif plan["platform"] != "windows":
            raise RuntimeError("Unsupported database resource platform")
    for name in plan["files"]:
        if name.startswith("bin/") and (plan["platform"] != "windows" or name.endswith(".exe")):
            if plan["postgresVersion"] not in run([str(root / name), "--version"], timeout=30):
                raise RuntimeError("Rewritten database tool did not report the pinned version")


def audit_privacy(root, names):
    prefixes = {str(path).encode(encoding) for path in (Path.home(), ROOT)
                for encoding in ("utf-8", "utf-16le", "utf-16be")}
    pattern = re.compile(rb"(?:/Users/|/home/|[A-Za-z]:\\Users\\)[^\s\x00/\\]+[/\\]")
    for name in names:
        with (root / name).open("rb") as source:
            overlap = b""
            while chunk := source.read(65536):
                data = overlap + chunk
                # Scan both UTF-16 alignments as Windows version/debug resources
                # need not start on a chunk boundary. ASCII remains byte-exact.
                utf16 = [data[offset:].decode(encoding, errors="ignore").encode("utf-8")
                         for encoding in ("utf-16le", "utf-16be") for offset in (0, 1)]
                if any(prefix in data for prefix in prefixes) or any(pattern.search(value) for value in [data, *utf16]):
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


def extract_windows(archive, stage, plan):
    """Copy only policy-owned members after checking the complete pinned ZIP index."""
    with zipfile.ZipFile(archive) as source:
        entries = source.infolist()
        if len(entries) > 40000 or sum(entry.file_size for entry in entries) > 4 * 1024**3:
            raise RuntimeError("Windows archive exceeds extraction bounds")
        seen = set()
        for entry in entries:
            # ZipInfo normalizes Windows separators and truncates at NUL. Check
            # the original decoded wire name before selection or extraction.
            if entry.orig_filename != entry.filename:
                raise RuntimeError("Unexpected Windows archive entry")
            name = entry.orig_filename.removesuffix("/")
            path = PurePosixPath(name)
            mode = (entry.external_attr >> 16) & 0o170000
            if (not name or path.is_absolute() or ".." in path.parts or "\\" in name
                    or ":" in name or path.parts[0] != "pgsql" or path.as_posix() != name
                    or name.casefold() in seen or mode not in (0, 0o100000, 0o040000)
                    or entry.flag_bits & 1):
                raise RuntimeError("Unexpected Windows archive entry")
            seen.add(name.casefold())
        selected = [source.getinfo("pgsql/" + name) for name in plan["files"]]
        if any(entry.is_dir() or (entry.external_attr >> 16) & 0o170000 == 0o040000
               or entry.file_size > 1024**3 for entry in selected):
            raise RuntimeError("Unexpected Windows resource member")
        if sum(entry.file_size for entry in selected) > 2 * 1024**3:
            raise RuntimeError("Windows resources exceed extraction bounds")
        for name, entry in zip(plan["files"], selected, strict=True):
            destination = stage / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            with source.open(entry) as content, destination.open("xb") as output:
                shutil.copyfileobj(content, output, length=65536)


def prepare_windows(archive, work, stage, plan, manifest_tool):
    extract_windows(archive, stage, plan)
    utf8 = ROOT / "apps/desktop/src-tauri/native/assets/postgresql-windows-utf8.manifest"
    for name in plan["files"]:
        if not name.endswith(".exe"):
            continue
        executable = stage / name
        with tempfile.TemporaryDirectory(prefix="manifest-", dir=work) as temporary:
            directory = Path(temporary)
            original, merged, observed = [directory / name for name in ("original.xml", "merged.xml", "observed.xml")]
            inspection = subprocess.run([str(manifest_tool), "-nologo", f"-inputresource:{executable};#1",
                                         f"-out:{original}"], capture_output=True, timeout=30)
            if inspection.returncode not in (0, 31):
                raise RuntimeError("Windows manifest inspection failed")
            inputs = [str(original), str(utf8)] if inspection.returncode == 0 else [str(utf8)]
            for arguments in (["-manifest", *inputs, f"-out:{merged}"],
                              ["-manifest", str(merged), f"-outputresource:{executable};#1"],
                              [f"-inputresource:{executable};#1", f"-out:{observed}"]):
                result = subprocess.run([str(manifest_tool), "-nologo", *arguments], capture_output=True, timeout=30)
                if result.returncode:
                    raise RuntimeError("Windows UTF-8 manifest preparation failed")
            if observed.read_bytes() != merged.read_bytes():
                raise RuntimeError("Windows embedded manifest differs from the preserved merge")
            codepages = ET.parse(observed).findall(
                ".//{http://schemas.microsoft.com/SMI/2019/WindowsSettings}activeCodePage")
            if len(codepages) != 1 or codepages[0].text != "UTF-8":
                raise RuntimeError("Windows executable lacks its UTF-8 process setting")


def secure_windows_staging(directory):
    # Python's owner-rights ACE may refer to Administrators on an elevated
    # builder. PostgreSQL's restricted child must inherit an explicit user ACE.
    # Only the freshly created, private staging directory reaches this effect.
    script = r"""
$ErrorActionPreference = 'Stop'
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
$item = Get-Item -LiteralPath $p -Force
if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Invalid resource staging directory'
}
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object Security.AccessControl.DirectorySecurity
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
foreach ($id in @($sid.Value, 'S-1-5-18', 'S-1-5-32-544')) {
    $identity = New-Object Security.Principal.SecurityIdentifier($id)
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $p -AclObject $acl
"""
    encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
    # Set-Acl's first use in a session loads PowerShell's security module, measured at 56 seconds on
    # a fresh CI runner and 13 seconds for the call once loaded (D2064), so the bound leaves room for
    # that cold load rather than assuming a warm machine.
    run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        input_bytes=json.dumps(str(directory)).encode("ascii"), timeout=180,
        failure_message="Windows resource staging permissions unavailable")


def prepare(args):
    tool = resource_tool()
    plan = json.loads(run([str(tool), "plan", args.target]))
    host = (sys.platform, platform.machine().lower())
    supported = {
        "aarch64-apple-darwin": ("darwin", "arm64"),
        "x86_64-apple-darwin": ("darwin", "x86_64"),
        "aarch64-unknown-linux-gnu": ("linux", "aarch64"),
        "x86_64-unknown-linux-gnu": ("linux", "x86_64"),
        "x86_64-pc-windows-msvc": ("win32", "amd64"),
    }
    if supported.get(args.target) != host:
        raise RuntimeError("Resource preparation requires its supported native build host")
    if plan["platform"] == "windows":
        if sys.getwindowsversion().build < 18362:
            raise RuntimeError("Windows resource preparation requires Windows 10 version 1903 or later")
        if args.archive is None:
            raise RuntimeError("Windows preparation requires a pinned archive acquired with native HTTPS")
        if any(path is None or not path.is_file() for path in (args.manifest_tool, args.pe_reader)):
            raise RuntimeError("Windows preparation requires the SDK manifest tool and LLVM PE reader")
        args.manifest_tool = args.manifest_tool.resolve()
        args.pe_reader = args.pe_reader.resolve()
    elif args.verify_existing:
        raise RuntimeError("Independent existing-resource reconstruction currently requires Windows")
    destination = args.destination.absolute()
    destination.parent.mkdir(parents=True, exist_ok=True)
    lock = destination.parent / ("." + destination.name + ".prepare.lock")
    # Exclusive creation covers cooperating builders; no stale lock is removed automatically.
    descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        os.close(descriptor)
        if args.verify_existing:
            if not destination.is_dir() or destination.is_symlink():
                raise RuntimeError("Existing resource directory is required")
        elif os.path.lexists(destination):
            raise RuntimeError("Resource destination exists; overwrite refused")
        with tempfile.TemporaryDirectory(prefix=".postgres-prepare-", dir=destination.parent) as temporary:
            work = Path(temporary)
            if plan["platform"] == "windows":
                secure_windows_staging(work)
            archive = args.archive or work / "source.tar.bz2"
            if args.archive is None:
                run(["curl", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
                     "--proto-redir", "=https", "--max-time", "600", "--max-filesize", "536870912",
                     plan["sourceUrl"], "--output", str(archive)])
            if checksum(archive) != plan["sourceSha256"]:
                raise RuntimeError("Database archive checksum mismatch; extraction refused")
            stage = work / "prepared"
            stage.mkdir()
            if plan["platform"] == "windows":
                prepare_windows(archive, work, stage, plan, args.manifest_tool)
            else:
                build_source(archive, work, stage, plan)
            audit_native(stage, plan, pe_reader=args.pe_reader)
            audit_privacy(stage, plan["files"])
            payload = {"format": 1, "postgresVersion": plan["postgresVersion"], "target": args.target,
                       "sourceSha256": plan["sourceSha256"], "files": []}
            for name in plan["files"]:
                path = stage / name
                payload["files"].append({"path": name, "bytes": path.stat().st_size, "sha256": checksum(path)})
                with path.open("r+b") as resource:
                    os.fsync(resource.fileno())
            manifest = stage / "manifest.json"
            with manifest.open("x", encoding="utf-8") as output:
                json.dump(payload, output, separators=(",", ":"))
                output.flush()
                os.fsync(output.fileno())
            digest = checksum(manifest)
            result = json.loads(run([str(tool), "verify", args.target, str(stage), digest],
                                    failure_message="Database resource integrity verification failed"))
            if not args.verify_existing:
                publish(stage, destination)
            # Re-read the promoted bytes before reporting success.
            run([str(tool), "verify", args.target, str(destination), digest],
                failure_message="Database resource integrity verification failed")
            print(json.dumps({**result, "target": args.target, "manifestSha256": digest,
                              "reconstructed": args.verify_existing,
                              **({"redistributionReady": False, "redistributionIssue": "D272"}
                                 if plan["platform"] == "windows" else {})}))
    finally:
        lock.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True)
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--manifest-tool", type=Path)
    parser.add_argument("--pe-reader", type=Path)
    parser.add_argument("--verify-existing", action="store_true",
                        help="Independently reconstruct Windows resources from the pinned archive")
    parser.add_argument("--destination", type=Path,
                        default=ROOT / "apps/desktop/src-tauri/resources/postgres")
    try:
        with preparation_permissions():
            prepare(parser.parse_args())
    except (OSError, RuntimeError, subprocess.SubprocessError, tarfile.TarError,
            zipfile.BadZipFile, KeyError, ET.ParseError, ValueError) as error:
        message = str(error) if isinstance(error, RuntimeError) else "Database resource preparation failed"
        print(message, file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
