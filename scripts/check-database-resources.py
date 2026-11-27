"""Exercise resource publication using owned disposable filesystem fixtures."""

import importlib.util
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import zipfile

spec = importlib.util.spec_from_file_location("database_resources", Path(__file__).with_name("database-resources.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)


class PublicationTests(unittest.TestCase):
    def test_checksum_reads_empty_file(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "empty"
            path.write_bytes(b"")
            self.assertEqual(resources.checksum(path),
                             "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")

    def test_checksum_streams_complete_file_and_detects_same_size_tampering(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "synthetic resource"
            contents = bytes(range(256)) * 8193 + b"final partial block"
            path.write_bytes(contents)
            expected = hashlib.sha256(contents).hexdigest()
            self.assertEqual(resources.checksum(path), expected)
            with path.open("r+b") as changed:
                changed.seek(-1, os.SEEK_END)
                changed.write(b"X")
            self.assertEqual(path.stat().st_size, len(contents))
            self.assertNotEqual(resources.checksum(path), expected)

    def test_checksum_missing_resource_is_an_error(self):
        with tempfile.TemporaryDirectory() as temporary:
            with self.assertRaises(FileNotFoundError):
                resources.checksum(Path(temporary) / "missing")

    def test_status_output_preserves_bytes_while_text_protocols_reject_invalid_utf8(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            command = [sys.executable, "-c", "import sys; sys.stdout.buffer.write(b'\\xffsynthetic')"]
            with patch.object(resources, "ROOT", root):
                self.assertEqual(resources.run(command, cwd=root, decode_output=False), b"\xffsynthetic")
                self.assertFalse((root / ".local").exists())
                with self.assertRaisesRegex(RuntimeError, "Resource command failed"):
                    resources.run(command, cwd=root)
            logs = list((root / ".local").glob("database-resource-command-*.log"))
            self.assertEqual(len(logs), 1)
            header, raw = logs[0].read_bytes().split(b"\n", 1)
            self.assertEqual(json.loads(header), {"program": Path(sys.executable).name,
                             "returnCode": 0, "returnCodeHex": "0x00000000", "failure": "invalid-utf8-output"})
            self.assertEqual(raw, b"\xffsynthetic")

    @unittest.skipUnless(os.name == "nt", "Actual Windows staging permission control")
    def test_windows_staging_has_protected_explicit_user_permissions_inherited_by_resources(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-staging-acl-") as temporary:
            root = Path(temporary)
            # Timing for D2064: a bare PowerShell start and the security module's first load, each
            # with a generous diagnostic bound, then the staging call under its own 30-second limit.
            for label, command in [("start", "exit 0"), ("security-module", "$null = Get-Acl -LiteralPath $PWD")]:
                started = time.monotonic()
                try:
                    probe = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
                                           cwd=root, stdin=subprocess.DEVNULL, capture_output=True, timeout=180)
                    outcome = "exit " + str(probe.returncode)
                except subprocess.TimeoutExpired:
                    outcome = "timed out"
                print(f"D2064 timing: powershell {label} {time.monotonic() - started:.1f}s ({outcome})",
                      file=sys.stderr, flush=True)
            started = time.monotonic()
            try:
                resources.secure_windows_staging(root)
            finally:
                print(f"D2064 timing: secure_windows_staging {time.monotonic() - started:.1f}s",
                      file=sys.stderr, flush=True)
            child = root / "presupuesto espa\u00f1ol"
            child.mkdir()
            (child / "dato.txt").write_text("synthetic")
            script = r"""
$ErrorActionPreference = 'Stop'
$paths = [Console]::In.ReadToEnd() | ConvertFrom-Json
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
for ($index = 0; $index -lt $paths.Count; $index++) {
    $acl = Get-Acl -LiteralPath $paths[$index]
    $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
    if ($index -eq 0 -and (-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid)) {
        throw 'Staging owner or protection differs'
    }
    if (@($rules | Where-Object { $_.AccessControlType -ne 'Allow' -or $_.IdentityReference.Value -notin @($sid, 'S-1-5-18', 'S-1-5-32-544') }).Count) {
        throw 'Unexpected resource permission'
    }
    $user = @($rules | Where-Object { $_.IdentityReference.Value -eq $sid -and $_.FileSystemRights -eq 'FullControl' -and $_.IsInherited -eq ($index -ne 0) })
    if ($user.Count -ne 1) { throw 'Explicit user permission was not inherited' }
}
Write-Output 'protected-user-staging'
"""
            encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
            paths = [str(root), str(child), str(child / "dato.txt")]
            output = resources.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
                                   input_bytes=json.dumps(paths).encode("ascii"), timeout=30)
            self.assertEqual(output.strip(), "protected-user-staging")

    def test_failed_commands_retain_status_even_without_output(self):
        for status, output, decode in [(23, "", True), (24, "synthetic diagnostic", True),
                                       (23, "", False), (24, "synthetic diagnostic", False)]:
            with self.subTest(status=status, decode=decode), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                code = f"import sys; sys.stdout.write({output!r}); raise SystemExit({status})"
                with patch.object(resources, "ROOT", root):
                    with self.assertRaisesRegex(RuntimeError, "Resource command failed") as failure:
                        resources.run([sys.executable, "-c", code], cwd=root, decode_output=decode)
                self.assertNotIn(str(root), str(failure.exception))
                logs = list((root / ".local").glob("database-resource-command-*.log"))
                self.assertEqual(len(logs), 1)
                header, retained = logs[0].read_bytes().split(b"\n", 1)
                self.assertEqual(json.loads(header), {"program": Path(sys.executable).name,
                                 "returnCode": status, "returnCodeHex": f"0x{status:08x}"})
                self.assertEqual(retained, output.encode())

    def test_inspection_build_does_not_require_desktop_ui_or_http_dependencies(self):
        graph = resources.run(["cargo", "tree", "--manifest-path", str(resources.MANIFEST),
                               "--locked", "--offline", "--no-default-features", "--features", "resource-tools",
                               "--edges", "normal,build", "--prefix", "none", "--format", "{p}"])
        packages = {line.split()[0] for line in graph.splitlines()}
        self.assertTrue({"essential-budget-native", "sha2", "serde_json"}.issubset(packages))
        self.assertTrue({"tauri", "tauri-build", "reqwest", "gtk", "webkit2gtk"}.isdisjoint(packages))
        tool = resources.resource_tool()
        plan = resources.run([str(tool), "plan", "aarch64-unknown-linux-gnu"])
        self.assertIn('"target":"aarch64-unknown-linux-gnu"', plan)

    @unittest.skipUnless(os.name == "posix", "Unix resource permission regression")
    def test_preparation_normalizes_and_restores_a_group_writable_umask(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-resource-permissions-") as temporary:
            root = Path(temporary)
            previous = os.umask(0o002)
            try:
                with resources.preparation_permissions():
                    directory = root / "published"
                    directory.mkdir()
                    manifest = directory / "manifest.json"
                    manifest.write_bytes(b"synthetic")
                    self.assertEqual(directory.stat().st_mode & 0o777, 0o755)
                    self.assertEqual(manifest.stat().st_mode & 0o777, 0o644)
                self.assertEqual(os.umask(0o002), 0o002)
                with self.assertRaisesRegex(RuntimeError, "synthetic failure"):
                    with resources.preparation_permissions():
                        raise RuntimeError("synthetic failure")
                self.assertEqual(os.umask(0o002), 0o002)
            finally:
                os.umask(previous)

    def test_publishes_one_complete_directory_and_refuses_existing_destinations(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-resource-publication-") as temporary:
            root = Path(temporary)
            stage = root / "stage"
            stage.mkdir()
            (stage / "sentinel").write_bytes(b"complete")
            target = root / "published"
            resources.publish(stage, target)
            self.assertFalse(stage.exists())
            self.assertEqual((target / "sentinel").read_bytes(), b"complete")
            stage.mkdir()
            (stage / "sentinel").write_bytes(b"replacement")
            with self.assertRaises((RuntimeError, OSError)):
                resources.publish(stage, target)
            self.assertEqual((target / "sentinel").read_bytes(), b"complete")
            self.assertEqual((stage / "sentinel").read_bytes(), b"replacement")
            empty = root / "empty"
            empty.mkdir()
            with self.assertRaises((RuntimeError, OSError)):
                resources.publish(stage, empty)
            self.assertTrue(empty.is_dir())
            self.assertEqual(list(empty.iterdir()), [])

    def test_privacy_check_streams_across_chunk_boundaries(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-resource-privacy-") as temporary:
            root = Path(temporary)
            file = root / "asset"
            file.write_bytes(b"synthetic" * 20000)
            resources.audit_privacy(root, ["asset"])
            # Assemble a synthetic identifying path so the fixture itself does
            # not contain a literal home-directory identifier.
            marker = b"/" + b"Users" + b"/synthetic-owner/private/"
            file.write_bytes(b"x" * 65532 + marker)
            with self.assertRaisesRegex(RuntimeError, "private path"):
                resources.audit_privacy(root, ["asset"])
            for encoding in ("utf-16le", "utf-16be"):
                for offset in (65531, 65532):
                    file.write_bytes(b"x" * offset + marker.decode("ascii").encode(encoding))
                    with self.subTest(encoding=encoding, offset=offset), self.assertRaisesRegex(RuntimeError, "private path"):
                        resources.audit_privacy(root, ["asset"])


class WindowsResourceTests(unittest.TestCase):
    def test_windows_preflight_requires_supported_build_acquisition_and_tools(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            args = SimpleNamespace(target="x86_64-pc-windows-msvc", archive=None,
                                   manifest_tool=None, pe_reader=None, verify_existing=False,
                                   destination=root / "output")
            with (patch.object(resources, "resource_tool", return_value=Path("tool")),
                  patch.object(resources, "run", return_value=json.dumps({"platform": "windows"})),
                  patch.object(resources.sys, "platform", "win32"),
                  patch.object(resources.platform, "machine", return_value="AMD64"),
                  patch.object(resources.sys, "getwindowsversion", create=True,
                               return_value=SimpleNamespace(build=18361)) as version):
                with self.assertRaisesRegex(RuntimeError, "1903 or later"):
                    resources.prepare(args)
                version.return_value = SimpleNamespace(build=18362)
                with self.assertRaisesRegex(RuntimeError, "native HTTPS"):
                    resources.prepare(args)
                args.archive = root / "input.zip"
                with self.assertRaisesRegex(RuntimeError, "SDK manifest tool"):
                    resources.prepare(args)
                self.assertFalse(args.destination.exists())
                self.assertEqual(list(root.iterdir()), [])

    def test_exact_archive_selection_excludes_unrelated_files_and_requires_every_member(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-windows-selection-") as temporary:
            root = Path(temporary)
            archive = root / "input.zip"
            with zipfile.ZipFile(archive, "w") as source:
                source.writestr("pgsql/bin/postgres.exe", b"synthetic executable")
                source.writestr("pgsql/share/required", b"synthetic data")
                source.writestr("pgsql/share/unrelated", b"excluded")
            stage = root / "selected"
            plan = {"files": ["bin/postgres.exe", "share/required"]}
            resources.extract_windows(archive, stage, plan)
            self.assertEqual({p.relative_to(stage).as_posix() for p in stage.rglob("*") if p.is_file()},
                             {"bin/postgres.exe", "share/required"})
            self.assertEqual((stage / "share/required").read_bytes(), b"synthetic data")
            with self.assertRaises(KeyError):
                resources.extract_windows(archive, root / "missing", {"files": ["bin/postgres.exe", "share/missing"]})
            self.assertFalse((root / "missing").exists())

    def test_rejects_unsafe_unselected_archive_names_before_any_output(self):
        class WindowsNormalizedInfo(zipfile.ZipInfo):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                # Exercise the Windows reader's normalization on every host.
                self.filename = self.filename.replace("\\", "/")

        for name in ("/pgsql/absolute", "pgsql/../escape", "pgsql/./alias", "pgsql//alias", "pgsql/trailing//",
                     "pgsql/back\\slash", "pgsql/null\x00suffix", "pgsql/drive:stream", "other/file"):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                archive = root / "input.zip"
                with zipfile.ZipFile(archive, "w") as source:
                    source.writestr("pgsql/bin/postgres.exe", b"synthetic")
                    entry = zipfile.ZipInfo("placeholder")
                    # Construct the actual malformed local/central header bytes;
                    # ZipInfo(name) would sanitize this fixture on Windows.
                    entry.filename = name
                    entry.orig_filename = name
                    source.writestr(entry, b"invalid")
                self.assertEqual(archive.read_bytes().count(name.encode("utf-8")), 2)
                with patch.object(zipfile, "ZipInfo", WindowsNormalizedInfo):
                    with self.assertRaisesRegex(RuntimeError, "archive entry"):
                        resources.extract_windows(archive, root / "stage", {"files": ["bin/postgres.exe"]})
                self.assertFalse((root / "stage").exists())

    def test_rejects_case_collisions_links_and_directory_members(self):
        for kind in ("collision", "link", "directory"):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                archive = root / "input.zip"
                with zipfile.ZipFile(archive, "w") as source:
                    if kind == "collision":
                        source.writestr("pgsql/bin/postgres.exe", b"first")
                        source.writestr("pgsql/bin/POSTGRES.exe", b"second")
                    else:
                        entry = zipfile.ZipInfo("pgsql/bin/postgres.exe")
                        entry.create_system = 3
                        entry.external_attr = ((0o120777 if kind == "link" else 0o040755) << 16)
                        source.writestr(entry, b"target")
                with self.assertRaises(RuntimeError):
                    resources.extract_windows(archive, root / "stage", {"files": ["bin/postgres.exe"]})
                self.assertFalse((root / "stage").exists())

    def test_pe_audit_rejects_wrong_architecture_unreviewed_and_delayed_imports(self):
        headers = ("Format: COFF-x86-64\n  Machine: IMAGE_FILE_MACHINE_AMD64 (0x8664)\n"
                   "  Magic: 0x20B\n  Magic: MZ\n    DelayImportDescriptorSize: 0x0\n"
                   "    ImportTableSize: 0x3C\n"
                   "  MajorSubsystemVersion: 6\n  MinorSubsystemVersion: 0\n"
                   "Import {\n  Name: KERNEL32.dll\n}\nImport {\n  Name: libpq.dll\n}\n")
        plan = {"files": ["bin/postgres.exe", "bin/libpq.dll"]}
        with patch.object(resources, "run", return_value=headers):
            self.assertEqual(resources.audit_windows_native(Path("synthetic"), plan, Path("reader")), ["kernel32.dll"])
        with patch.object(resources, "run", return_value=headers.replace("\n", "\r\n")):
            self.assertEqual(resources.audit_windows_native(Path("synthetic"), plan, Path("reader")), ["kernel32.dll"])
        for damaged in (headers.replace("COFF-x86-64", "COFF-i386"),
                        headers.replace("0x8664", "0x14C"), headers.replace("0x20B", "0x10B"),
                        headers.replace("Size: 0x0", "Size: 0x20"),
                        headers.replace("MajorSubsystemVersion: 6", "MajorSubsystemVersion: 11"),
                        headers.replace("MinorSubsystemVersion: 0", "UnrecognizedVersion: 0"),
                        headers.replace("ImportTableSize: 0x3C", "ImportTableSize: 0x0"),
                        headers.replace("KERNEL32.dll", "unreviewed.dll"),
                        headers.replace("KERNEL32.dll", "api-ms-win-unreviewed-l1-1-0.dll"),
                        headers.replace("  Name: libpq.dll", "  Unexpected: libpq.dll")):
            with self.subTest(damaged=damaged), patch.object(resources, "run", return_value=damaged):
                with self.assertRaises(RuntimeError):
                    resources.audit_windows_native(Path("synthetic"), plan, Path("reader"))

if __name__ == "__main__":
    unittest.main()
