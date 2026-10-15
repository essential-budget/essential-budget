"""Acquire the pinned EDB Windows archive and stage only reviewed resources."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--archive", type=Path, help="Previously downloaded official archive")
parser.add_argument("--verify-existing", action="store_true")
parser.add_argument("--manifest-tool", type=Path,
    help="Windows SDK mt.exe; prepares UTF-8 process manifests before packaging")
parser.add_argument("--output", type=Path,
    default=root / "packages/native-probe/src-tauri/resources/postgres")
args = parser.parse_args()
if sys.platform == "win32" and args.archive is None:
    raise SystemExit("Use native Windows HTTPS acquisition and supply --archive.")
if sys.platform == "win32" and args.manifest_tool is None:
    raise SystemExit("Windows resource preparation requires the SDK manifest tool.")
if args.manifest_tool is not None and not args.manifest_tool.is_file():
    raise SystemExit("The SDK manifest tool is unavailable.")
pin = json.loads((root / "packages/native-probe/windows-toolchains.json").read_text())["postgres"]
if args.verify_existing and (not args.output.is_dir() or args.output.is_symlink()):
    raise SystemExit("Expected an existing resource directory, without a symlink.")
if args.output.exists() and not args.verify_existing:
    raise SystemExit("Resource destination already exists; refusing to overwrite it.")

expected = set((root / "packages/native-probe/postgres.windows.files").read_text().splitlines())
if len(expected) != 50:
    raise SystemExit("Unexpected Windows native resource inventory.")
for name in expected:
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or path.parts[0] not in ("bin", "lib"):
        raise SystemExit("Invalid Windows resource inventory path.")

with tempfile.TemporaryDirectory(prefix="eb-native-acquire-") as temporary:
    archive = args.archive or Path(temporary) / "postgres.zip"
    if args.archive is None:
        with urllib.request.urlopen(
            pin["url"],
            timeout=60,
        ) as source, archive.open("wb") as destination:
            shutil.copyfileobj(source, destination)
    with archive.open("rb") as source:
        checksum = hashlib.file_digest(source, "sha256").hexdigest()
    if checksum != pin["sha256"]:
        raise SystemExit("Windows archive checksum mismatch; extraction refused.")
    with zipfile.ZipFile(archive) as source:
        notices = {"server_license.txt", "commandlinetools_3rd_party_licenses.txt"}
        names = expected | notices
        for entry in source.namelist():
            path = PurePosixPath(entry)
            # Match the Mac/Linux fixture's disabled database message catalogs.
            # Product UI localization is separate from these server diagnostics.
            if (entry.startswith("pgsql/share/")
                    and not entry.startswith("pgsql/share/locale/")
                    and not entry.endswith("/")):
                if path.is_absolute() or ".." in path.parts or "\\" in entry:
                    raise SystemExit("Invalid Windows shared resource path.")
                names.add(entry.removeprefix("pgsql/"))
        # Confirm the complete allowlist before creating any output.
        for name in names:
            source.getinfo("pgsql/" + name)
        # Derive expected bytes from the pinned archive on every invocation.
        # Existing resources or a mutable hash receipt never supply trusted input.
        prepared = Path(temporary) / "prepared"
        for name in sorted(names):
            destination = prepared / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            with source.open("pgsql/" + name) as content, destination.open("xb") as output:
                shutil.copyfileobj(content, output)
        if args.manifest_tool is not None:
            executables = sorted(name for name in expected if name.endswith(".exe"))
            if len(executables) != 10:
                raise SystemExit("Unexpected database executable inventory.")
            utf8 = root / "packages/native-probe/postgres.windows.utf8.manifest"
            for name in executables:
                executable = prepared / name
                original = Path(temporary) / "original.manifest"
                merged = Path(temporary) / "merged.manifest"
                observed = Path(temporary) / "observed.manifest"
                inspection = subprocess.run(
                    [str(args.manifest_tool), "-nologo", f"-inputresource:{executable};#1",
                     f"-out:{original}"], capture_output=True, timeout=30,
                )
                if inspection.returncode not in (0, 31):
                    raise SystemExit("Database manifest inspection failed.")
                inputs = [str(original), str(utf8)] if inspection.returncode == 0 else [str(utf8)]
                # Let the SDK merge existing settings instead of replacing them.
                commands = [
                    ["-manifest", *inputs, f"-out:{merged}"],
                    ["-manifest", str(merged), f"-outputresource:{executable};#1"],
                    [f"-inputresource:{executable};#1", f"-out:{observed}"],
                ]
                for command in commands:
                    result = subprocess.run([str(args.manifest_tool), "-nologo", *command],
                        capture_output=True, timeout=30)
                    if result.returncode:
                        raise SystemExit("Database UTF-8 manifest preparation failed.")
                if observed.read_bytes() != merged.read_bytes():
                    raise SystemExit("Embedded database manifest differs from the preserved merge.")
                codepages = ET.parse(observed).findall(
                    ".//{http://schemas.microsoft.com/SMI/2019/WindowsSettings}activeCodePage")
                if len(codepages) != 1 or codepages[0].text != "UTF-8":
                    raise SystemExit("The database executable lacks its UTF-8 process setting.")
        if args.verify_existing:
            entries = list(args.output.rglob("*"))
            actual = {p.relative_to(args.output).as_posix() for p in entries if p.is_file()}
            if any(p.is_symlink() for p in entries) or actual != names:
                raise SystemExit("Existing Windows resource inventory mismatch.")
            for name in sorted(names):
                with (prepared / name).open("rb") as original, (args.output / name).open("rb") as installed:
                    if hashlib.file_digest(original, "sha256").digest() != hashlib.file_digest(installed, "sha256").digest():
                        raise SystemExit("Existing Windows resource content mismatch.")
            print("Existing Windows resources exactly match the pinned, prepared allowlist.")
            raise SystemExit(0)
        for name in sorted(names):
            destination = args.output / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            with (prepared / name).open("rb") as content, destination.open("xb") as output:
                shutil.copyfileobj(content, output)
print("Pinned Windows resources staged: 50 native files, shared data, and license notices.")
