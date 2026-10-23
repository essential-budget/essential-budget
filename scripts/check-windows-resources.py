"""Opt-in actual Windows preparation/reconstruction checks; no hosted access."""

import argparse
import base64
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys

spec = importlib.util.spec_from_file_location("database_resources", Path(__file__).with_name("database-resources.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)


def verify(args):
    if sys.platform != "win32":
        raise RuntimeError("Actual Windows resource execution is required")
    if any(path is None or not path.is_file() for path in (args.archive, args.manifest_tool, args.pe_reader)):
        raise RuntimeError("Pinned archive, SDK manifest tool and LLVM PE reader are required")
    command = [sys.executable, str(resources.ROOT / "scripts/database-resources.py"),
               "--target", "x86_64-pc-windows-msvc", "--archive", str(args.archive.resolve()),
               "--manifest-tool", str(args.manifest_tool.resolve()), "--pe-reader", str(args.pe_reader.resolve())]
    source = resources.ROOT / "apps/desktop/src-tauri/resources/postgres"
    if os.path.lexists(source):
        raise RuntimeError("Windows fixture requires an absent desktop resource destination")
    source.parent.mkdir(parents=True, exist_ok=True)
    local = resources.ROOT / ".local"
    local.mkdir(exist_ok=True)
    # Ordinary inherited creation plus an explicit current-user ACE also permits
    # initdb's restricted token. Python's temporary-directory ACL is not assumed.
    root = local / ("resource-check-" + secrets.token_hex(12))
    root.mkdir()
    marker = root / "owned-disposable-fixture"
    token = secrets.token_hex(24)
    marker.write_text(token)
    copied = root / "recursos espa\u00f1oles"
    source_owned = False
    try:
        damaged_archive = root / "invalid.zip"
        damaged_archive.write_bytes(b"synthetic invalid archive")
        damaged_command = command.copy()
        damaged_command[damaged_command.index("--archive") + 1] = str(damaged_archive)
        rejected = subprocess.run([*damaged_command, "--destination", str(copied)], capture_output=True, timeout=180)
        if rejected.returncode == 0 or b"archive checksum mismatch" not in rejected.stderr or copied.exists():
            raise RuntimeError("Windows archive integrity refusal failed")
        print("Windows resources: archive checksum refusal passed", flush=True)
        result = json.loads(resources.run([*command, "--destination", str(copied)]))
        if (result.get("redistributionReady") is not False or result.get("redistributionIssue") != "D272"
                or result.get("files") != 711 or result.get("verified") is not True):
            raise RuntimeError("Windows readiness limitation is missing")
        print(json.dumps({"phase": "prepared", "files": result["files"],
                          "manifestSha256": result["manifestSha256"]}), flush=True)
        original_manifest = (copied / "manifest.json").read_bytes()
        reconstructed = json.loads(resources.run([*command, "--destination", str(copied), "--verify-existing"]))
        if not reconstructed.get("reconstructed") or result["manifestSha256"] != reconstructed["manifestSha256"]:
            raise RuntimeError("Windows independent reconstruction differs")
        print("Windows resources: independent reconstruction passed", flush=True)
        failed = subprocess.run([*command, "--destination", str(copied)], capture_output=True, timeout=180)
        if failed.returncode == 0 or b"overwrite refused" not in failed.stderr:
            raise RuntimeError("Windows overwrite refusal failed")
        print("Windows resources: overwrite refusal passed", flush=True)
        executable = copied / "bin/initdb.exe"
        original = executable.read_bytes()
        for failure in ("modified", "unexpected", "missing", "forged"):
            if failure in ("modified", "forged"):
                executable.write_bytes(original + b"synthetic-tamper")
            elif failure == "unexpected":
                (copied / "unexpected.txt").write_text("synthetic")
            else:
                executable.unlink()
            if failure == "forged":
                payload = json.loads(original_manifest)
                item = next(item for item in payload["files"] if item["path"] == "bin/initdb.exe")
                item.update(bytes=executable.stat().st_size, sha256=resources.checksum(executable))
                (copied / "manifest.json").write_text(json.dumps(payload, separators=(",", ":")))
            refused = subprocess.run([*command, "--destination", str(copied), "--verify-existing"],
                                     capture_output=True, timeout=180)
            if refused.returncode == 0 or refused.stderr.strip() != b"Database resource integrity verification failed":
                raise RuntimeError("Windows reconstruction tamper control failed")
            print("Windows resources: tamper refusal passed: " + failure, flush=True)
            executable.write_bytes(original)
            (copied / "unexpected.txt").unlink(missing_ok=True)
            (copied / "manifest.json").write_bytes(original_manifest)
        if list(root.glob(".postgres-prepare-*")) or list(root.glob("*.prepare.lock")):
            raise RuntimeError("Windows resource failure cleanup left staging files")

        # Independent compiled-anchor control uses the normal build-owned path.
        source.mkdir()
        source_owned = True
        shutil.copytree(copied, source, dirs_exist_ok=True)
        env = os.environ.copy()
        env["EB_DATABASE_MANIFEST_SHA256"] = result["manifestSha256"]
        output = resources.run(["cargo", "build", "--manifest-path", str(resources.MANIFEST), "--locked", "--offline",
                                "--no-default-features", "--features", "resource-tools,bundled-database",
                                "--bin", "essential-budget-resources", "--message-format=json"], env=env)
        binaries = [Path(record["executable"]) for line in output.splitlines()
                    if (record := json.loads(line)).get("reason") == "compiler-artifact"
                    and record.get("target", {}).get("name") == "essential-budget-resources" and record.get("executable")]
        if len(binaries) != 1:
            raise RuntimeError("Compiled Windows resource verifier is ambiguous")
        resources.run([sys.executable, str(resources.ROOT / "scripts/check-packaged-resource-controls.py"),
                       "--verifier", str(binaries[0]), "--resources", str(copied)])
        print("Windows resources: compiled manifest controls passed", flush=True)

        acl = r"""
$ErrorActionPreference = 'Stop'
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$a = New-Object Security.AccessControl.DirectorySecurity
$a.SetOwner($sid)
$a.SetAccessRuleProtection($true, $false)
foreach ($id in @($sid.Value, 'S-1-5-18', 'S-1-5-32-544')) {
    $s = New-Object Security.Principal.SecurityIdentifier($id)
    $a.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
}
Set-Acl -LiteralPath $p -AclObject $a
"""
        encoded = base64.b64encode(acl.encode("utf-16le")).decode("ascii")
        secured = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
                                 input=json.dumps(str(root)).encode("ascii"), capture_output=True, timeout=30)
        if secured.returncode:
            raise RuntimeError("Windows fixture ACL setup failed")
        print("Windows resources: fixture ACL setup passed", flush=True)
        password = root / "password"
        password.write_text(secrets.token_hex(32) + "\n")
        env = {name: value for name, value in os.environ.items() if not name.upper().startswith("PG")}
        print(json.dumps({"phase": "unicode-initialization", "environmentPresent": {
            name: name in env for name in ("COMSPEC", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATH")
        }}), flush=True)
        resources.run([str(executable), "-D", str(root / "datos espa\u00f1oles"), "--username=resource_owner",
                       "--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--encoding=UTF8",
                       "--data-checksums", "--auth-local=scram-sha-256", "--auth-host=scram-sha-256",
                       "--pwfile=" + str(password)], env=env, decode_output=False)
        # Administrative status is not a UTF-8 data protocol. Completion is
        # established by the successful process and the resulting cluster version.
        if (root / "datos espa\u00f1oles/PG_VERSION").read_text().strip() != "17":
            raise RuntimeError("Windows resource initialization did not complete")
    finally:
        if marker.read_text() != token:
            raise RuntimeError("Windows resource fixture ownership mismatch; cleanup refused")
        if source_owned:
            shutil.rmtree(source)
        shutil.rmtree(root)
    if root.exists() or source.exists():
        raise RuntimeError("Windows resource fixture cleanup failed")
    print(json.dumps({"verified": True, "files": result["files"], "manifestSha256": result["manifestSha256"],
                      "reconstructed": True, "overwriteRefused": True, "tamperControls": 4,
                      "invalidArchiveRefused": True,
                      "compiledAnchorControls": True, "unicodeInitialization": True,
                      "ownedFixturesRemoved": True, "redistributionReady": False, "redistributionIssue": "D272"}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=os.environ.get("EB_POSTGRES_ARCHIVE"))
    parser.add_argument("--manifest-tool", type=Path, default=os.environ.get("EB_WINDOWS_MANIFEST_TOOL"))
    parser.add_argument("--pe-reader", type=Path, default=os.environ.get("EB_WINDOWS_PE_READER"))
    try:
        verify(parser.parse_args())
    except (OSError, RuntimeError, subprocess.SubprocessError, ValueError) as error:
        print(str(error) if isinstance(error, RuntimeError) else
              "Windows resource verification failed (" + type(error).__name__ + ")", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
