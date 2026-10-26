"""Actual Windows setup-record and inherited storage cases on owned fixtures."""

import importlib.util
import json
import os
from pathlib import Path
import subprocess
import unittest

spec = importlib.util.spec_from_file_location(
    "windows_storage_fixture", Path(__file__).with_name("check-windows-storage.py"))
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)

INSTALLATION = "019eea3b-04f0-7000-8000-000000000001"
SOCKET = "eb-pg-0123456789abcdef0123456789abcdef"
STAGES = ["reserved", "credentials-ready", "cluster-initializing", "cluster-ready",
          "schema-ready", "ready"]


def record(stage="reserved", **changes):
    value = {"format": 1, "installation": INSTALLATION, "socket": SOCKET,
             "stage": stage, "identity": None}
    if stage in ("schema-ready", "ready"):
        value["identity"] = {"instance": "019eea3b-04f0-7000-8000-000000000002",
                             "user": "019eea3b-04f0-7000-8000-000000000003"}
    value.update(changes)
    return json.dumps(value, separators=(",", ":"), sort_keys=True)


def change_acl(path, rights=None, restore=None):
    storage.powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
$a = Get-Acl -LiteralPath $v.path
if ($v.restore) {
    $a.SetSecurityDescriptorSddlForm($v.restore)
} else {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, $v.rights, 'Deny')
    $a.AddAccessRule($rule)
}
Set-Acl -LiteralPath $v.path -AclObject $a
""", {"path": str(path), "rights": rights, "restore": restore})


class WindowsInstallationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Reuse the owned probe build and constrained process setup. The parent
        # task runs the eleven storage methods separately, without duplication.
        storage.WindowsStorageTests.setUpClass()
        cls.binary = storage.WindowsStorageTests.binary

    def state(self, root, operation, value=None):
        command = [str(self.binary), str(root), "installation-" + operation]
        if value is not None:
            command.append(value)
        return subprocess.run(command, input=b"q", capture_output=True, timeout=10)

    def succeeds(self, root, operation, value=None):
        result = self.state(root, operation, value)
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"locked\n", b""))

    def refused_state(self, root, operation, value=None):
        result = self.state(root, operation, value)
        self.assertEqual((result.returncode, result.stdout), (1, b""))
        self.assertIn(result.stderr, [b"Invalid local storage\n", b"Local storage unavailable\n",
                                     b"Local installation storage unavailable\n",
                                     b"Invalid local installation state\n",
                                     b"Invalid local installation metadata\n",
                                     b"Local installation write interrupted\n"])

    def test_each_stage_reopens_exact_identity_at_unicode_and_long_paths(self):
        for extended in [False, True]:
            with self.subTest(extended=extended), storage.fixture() as parent:
                if extended:
                    parent = Path("\\\\?\\" + str(parent))
                    for _ in range(8):
                        parent = parent / ("synthetic-path-" + "a" * 24)
                        result = subprocess.run([str(self.binary), str(parent), "create"],
                                                input=b"q", capture_output=True, timeout=10)
                        self.assertEqual(result.returncode, 0)
                    self.assertGreater(len(str(parent)), 300)
                root = parent / "presupuesto espa\u00f1ol"
                self.succeeds(root, "vacant")
                lock = (root / "supervisor.lock").stat().st_ino
                for stage in STAGES:
                    with self.subTest(stage=stage):
                        value = record(stage)
                        self.succeeds(root, "write", value)
                        self.succeeds(root, "read", value)
                        self.assertEqual((root / "installation.json").read_bytes(), value.encode())
                        self.assertIn(b"D:P", storage.acl(root / "installation.json", "read"))
                        self.assertFalse((root / "installation.pending").exists())
                        self.assertEqual((root / "supervisor.lock").stat().st_ino, lock)

    def test_process_crash_preserves_initial_and_next_pending_records(self):
        with storage.fixture() as parent:
            root = parent / "budget"
            for stage in STAGES[:2]:
                value = record(stage)
                with storage.holder(self.binary, root, "installation-stage", value) as child:
                    self.assertEqual(storage.response(child), b"locked\n")
                    busy = self.state(root, "write", value)
                    self.assertEqual((busy.returncode, busy.stderr),
                                     (1, b"Local storage already in use\n"))
                    child.kill()
                    child.communicate(timeout=10)
                self.assertEqual((root / "installation.pending").read_bytes(), value.encode())
                self.succeeds(root, "pending", value)
                self.refused_state(root, "write", value)
                wrong = record(stage, installation="019eea3b-04f0-7000-8000-000000000004")
                self.refused_state(root, "recover", wrong)
                self.assertEqual((root / "installation.pending").read_bytes(), value.encode())
                self.succeeds(root, "recover", value)
                self.succeeds(root, "read", value)

    def test_foreign_entries_and_stale_or_out_of_order_updates_are_preserved(self):
        with storage.fixture() as parent:
            root = parent / "budget"
            self.succeeds(root, "vacant")
            for directory in [False, True]:
                foreign = root / "foreign"
                if directory:
                    foreign.mkdir()
                else:
                    foreign.write_bytes(b"synthetic existing data")
                self.refused_state(root, "write", record())
                self.assertTrue(foreign.exists())
                self.assertFalse((root / "installation.pending").exists())
                foreign.rmdir() if directory else foreign.unlink()
            self.refused_state(root, "write", record("credentials-ready"))
            self.succeeds(root, "write", record())
            for value in [record(), record("cluster-ready"),
                          record("credentials-ready", socket="eb-pg-" + "f" * 32),
                          record("credentials-ready", installation="019eea3b-04f0-7000-8000-000000000004")]:
                self.refused_state(root, "write", value)
                self.assertEqual((root / "installation.json").read_bytes(), record().encode())
                self.assertFalse((root / "installation.pending").exists())

    def test_corrupt_or_oversized_records_are_never_replaced(self):
        for leaf in ["installation.json", "installation.pending"]:
            for contents in [b"", b"{", b"x" * 1025, record().encode() + b"\n"]:
                with self.subTest(leaf=leaf, size=len(contents)), storage.fixture() as parent:
                    root = parent / "budget"
                    self.succeeds(root, "write" if leaf.endswith("json") else "stage", record())
                    path = root / leaf
                    path.write_bytes(contents)
                    self.refused_state(root, "write", record("credentials-ready"))
                    self.assertEqual(path.read_bytes(), contents)

    def test_metadata_acl_hard_links_directories_and_junctions_are_refused(self):
        for leaf in ["installation.json", "installation.pending"]:
            for operation in ["grant-read", "inherit", "null-dacl", "hard-link", "directory", "junction"]:
                with self.subTest(leaf=leaf, operation=operation), storage.fixture() as parent:
                    root = parent / "budget"
                    self.succeeds(root, "write" if leaf.endswith("json") else "stage", record())
                    path = root / leaf
                    if operation in ["grant-read", "inherit", "null-dacl"]:
                        storage.acl(path, operation)
                        before = storage.acl(path, "read")
                    elif operation == "hard-link":
                        os.link(path, parent / "alias")
                    else:
                        path.unlink()
                        if operation == "directory":
                            path.mkdir()
                        else:
                            target = parent / "target"
                            target.mkdir()
                            (target / "sentinel").write_bytes(b"synthetic unrelated data")
                            storage.powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
New-Item -ItemType Junction -Path $v.path -Target $v.target | Out-Null
""", {"path": str(path), "target": str(target)})
                    self.refused_state(root, "write", record("credentials-ready"))
                    if operation in ["grant-read", "inherit", "null-dacl"]:
                        self.assertEqual(storage.acl(path, "read"), before)
                        self.assertEqual(path.read_bytes(), record().encode())
                    elif operation == "hard-link":
                        self.assertEqual((parent / "alias").read_bytes(), record().encode())
                    elif operation == "junction":
                        self.assertEqual((target / "sentinel").read_bytes(), b"synthetic unrelated data")
                        path.rmdir()

    def test_creation_denial_is_observed_and_does_not_create_pending_metadata(self):
        with storage.fixture() as parent:
            root = parent / "budget"
            self.succeeds(root, "write", record())
            before = storage.acl(root, "read").decode()
            try:
                change_acl(root, "CreateFiles")
                with self.assertRaises(PermissionError):
                    with (root / "denial-control").open("xb"):
                        pass
                self.refused_state(root, "write", record("credentials-ready"))
                self.assertEqual((root / "installation.json").read_bytes(), record().encode())
                self.assertFalse((root / "installation.pending").exists())
            finally:
                change_acl(root, restore=before)

    def test_publication_denial_retains_both_records_for_exact_retry(self):
        with storage.fixture() as parent:
            root = parent / "budget"
            self.succeeds(root, "write", record())
            next_record = record("credentials-ready")
            self.succeeds(root, "stage", next_record)
            pending = root / "installation.pending"
            before_root = storage.acl(root, "read").decode()
            before_pending = storage.acl(pending, "read").decode()
            try:
                change_acl(root, "DeleteSubdirectoriesAndFiles")
                change_acl(pending, "Delete")
                with self.assertRaises(PermissionError):
                    pending.rename(root / "denial-control")
                self.refused_state(root, "recover", next_record)
                self.assertEqual(pending.read_bytes(), next_record.encode())
                self.assertEqual((root / "installation.json").read_bytes(), record().encode())
            finally:
                change_acl(root, restore=before_root)
                change_acl(pending, restore=before_pending)
            self.succeeds(root, "recover", next_record)
            self.succeeds(root, "read", next_record)

    def test_first_publication_never_replaces_an_unexpected_committed_record(self):
        with storage.fixture() as parent:
            root = parent / "budget"
            self.succeeds(root, "stage", record())
            # Preserve a valid, protected record while creating the conflicting
            # committed entry without going through normal publication.
            pending = root / "installation.pending"
            committed = root / "installation.json"
            pending.rename(committed)
            self.succeeds(root, "stage", record("credentials-ready"))
            pending.write_bytes(record().encode())
            self.refused_state(root, "recover", record())
            self.assertEqual(committed.read_bytes(), record().encode())
            self.assertEqual(pending.read_bytes(), record().encode())


if __name__ == "__main__":
    unittest.main(verbosity=2, testRunner=storage.NativeTestRunner)
