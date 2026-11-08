"""Opt-in protected Windows data ownership with fresh disposable PostgreSQL storage."""

import argparse
import ctypes
from ctypes import wintypes
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None
spec = importlib.util.spec_from_file_location("windows_data_storage", Path(__file__).with_name("check-windows-storage.py"))
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


def disable_backup_restore_privileges():
    # ACL cases must not gain backup/restore bypasses. Preserve normal traversal
    # and other token privileges needed by the real PostgreSQL child process.
    class Luid(ctypes.Structure):
        _fields_ = [("low", wintypes.DWORD), ("high", wintypes.LONG)]

    class Entry(ctypes.Structure):
        _fields_ = [("luid", Luid), ("attributes", wintypes.DWORD)]

    class Changes(ctypes.Structure):
        _fields_ = [("count", wintypes.DWORD), ("entries", Entry * 2)]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    security = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    security.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    security.OpenProcessToken.restype = wintypes.BOOL
    security.GetTokenInformation.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p,
                                             wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    security.GetTokenInformation.restype = wintypes.BOOL
    security.LookupPrivilegeValueW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.POINTER(Luid)]
    security.LookupPrivilegeValueW.restype = wintypes.BOOL
    security.AdjustTokenPrivileges.argtypes = [wintypes.HANDLE, wintypes.BOOL, ctypes.c_void_p,
                                               wintypes.DWORD, ctypes.c_void_p, ctypes.c_void_p]
    security.AdjustTokenPrivileges.restype = wintypes.BOOL
    token = wintypes.HANDLE()
    if not security.OpenProcessToken(kernel.GetCurrentProcess(), 0x28, ctypes.byref(token)):
        raise AssertionError("Fixture process token unavailable")

    def observe():
        size = wintypes.DWORD()
        security.GetTokenInformation(token, 3, None, 0, ctypes.byref(size))
        if not 4 <= size.value <= 65536:
            raise AssertionError("Fixture privilege observation is unbounded")
        buffer = ctypes.create_string_buffer(size.value)
        if not security.GetTokenInformation(token, 3, buffer, size, ctypes.byref(size)):
            raise AssertionError("Fixture privilege observation failed")
        count = ctypes.cast(buffer, ctypes.POINTER(wintypes.DWORD)).contents.value
        if 4 + count * ctypes.sizeof(Entry) > size.value:
            raise AssertionError("Fixture privilege observation is malformed")
        entries = (Entry * count).from_buffer(buffer, 4)
        return {(item.luid.low, item.luid.high): item.attributes for item in entries}

    try:
        before = observe()
        changes = Changes()
        selected = set()
        for name in ["SeBackupPrivilege", "SeRestorePrivilege"]:
            luid = Luid()
            if not security.LookupPrivilegeValueW(None, name, ctypes.byref(luid)):
                raise AssertionError("Fixture privilege identifier unavailable")
            key = (luid.low, luid.high)
            selected.add(key)
            if key in before:
                changes.entries[changes.count] = Entry(luid, 0)
                changes.count += 1
        ctypes.set_last_error(0)
        if not security.AdjustTokenPrivileges(token, False, ctypes.byref(changes), 0, None, None) or ctypes.get_last_error():
            raise AssertionError("Fixture backup/restore privileges could not be disabled")
        after = observe()
        if set(after) != set(before) or any(
            (value & 2 != 0) if key in selected else value != before[key]
            for key, value in after.items()
        ):
            raise AssertionError("Fixture changed an unrelated privilege")
    finally:
        if not kernel.CloseHandle(token):
            raise AssertionError("Fixture process token cleanup failed")


def inherited_file(path, content):
    path.write_bytes(content)
    storage.powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
$a = Get-Acl -LiteralPath $v.path
$a.SetOwner([System.Security.Principal.WindowsIdentity]::GetCurrent().User)
$a.SetAccessRuleProtection($false, $true)
Set-Acl -LiteralPath $v.path -AclObject $a
""", {"path": str(path)})


class WindowsDataDirectoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt" or OPTIONS.resources is None or not OPTIONS.manifest_sha256:
            raise RuntimeError("Actual Windows and pinned resources are required")
        names = ["essential-budget-data-probe", "essential-budget-storage-probe",
                 "essential-budget-process-probe", "essential-budget-resources"]
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "resource-tools,runtime-probe",
            *[part for name in names for part in ["--bin", name]], "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        artifacts = [json.loads(line) for line in build.stdout.splitlines()]
        cls.binaries = {item["target"]["name"]: Path(item["executable"]) for item in artifacts
                        if item.get("reason") == "compiler-artifact" and item.get("executable")}
        if set(cls.binaries) != set(names):
            raise AssertionError("Native data fixture executables are ambiguous")
        cls.binary = cls.binaries[names[0]]
        cls.resources = OPTIONS.resources.resolve(strict=True)
        subprocess.run([str(cls.binaries["essential-budget-resources"]), "verify", "x86_64-pc-windows-msvc",
                        str(cls.resources), OPTIONS.manifest_sha256], capture_output=True, check=True, timeout=30)
        cls.owned_parents = set()
        disable_backup_restore_privileges()

    @classmethod
    def verify_cleanup(cls):
        if any(path.exists() for path in cls.owned_parents):
            raise AssertionError("Owned data-directory fixture remains")
        return {"ownedScopes": len(cls.owned_parents), "independentlyAbsent": True}

    def root(self, parent):
        self.owned_parents.add(parent)
        root = parent / "instalación 数据"
        result = subprocess.run([str(self.binaries["essential-budget-storage-probe"]), str(root), "create"],
                                input=b"q", capture_output=True, timeout=10)
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"locked\n", b""))
        return root

    def invoke(self, root, mode="reopen", commands=b"rq"):
        return subprocess.run([str(self.binary), str(root), mode], input=commands,
                              capture_output=True, timeout=15)

    def create(self, root):
        result = self.invoke(root, "create", b"q")
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"held\n", b""))

    def assert_refused(self, result, held=False):
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"held\n" if held else b"")
        self.assertIn(result.stderr, [b"Invalid local storage\n", b"Local storage unavailable\n"])

    def read(self, child):
        child.stdin.write(b"r")
        child.stdin.flush()
        return json.loads(storage.response(child))

    def expected(self, content):
        return {"present": True, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}

    def test_create_refuses_every_existing_data_entry_without_changes(self):
        for kind in ["empty", "populated", "file"]:
            with self.subTest(kind=kind), storage.fixture() as parent:
                root = self.root(parent)
                data = root / "data"
                if kind == "file":
                    data.write_bytes(b"synthetic existing file")
                else:
                    self.create(root)
                    if kind == "populated":
                        (data / "sentinel").write_bytes(b"synthetic acknowledged data")
                before = data.stat().st_ino
                self.assert_refused(self.invoke(root, "create"))
                self.assertEqual(data.stat().st_ino, before)
                if kind == "populated":
                    self.assertEqual((data / "sentinel").read_bytes(), b"synthetic acknowledged data")
                if kind == "file":
                    self.assertEqual(data.read_bytes(), b"synthetic existing file")

    def test_missing_data_is_refused_without_creation(self):
        with storage.fixture() as parent:
            root = self.root(parent)
            self.assert_refused(self.invoke(root))
            self.assertFalse((root / "data").exists())

    def test_creation_denial_does_not_repair_permissions_or_leave_data(self):
        with storage.fixture() as parent:
            root = self.root(parent)
            storage.acl(root, "deny-create")
            before = storage.acl(root, "read")
            self.assert_refused(self.invoke(root, "create"))
            self.assertFalse((root / "data").exists())
            self.assertEqual(storage.acl(root, "read"), before)

    def test_unicode_long_paths_and_directory_pins_survive_reopening(self):
        with storage.fixture() as parent:
            root = Path("\\\\?\\" + str(parent))
            for _ in range(8):
                root = root / ("synthetic-" + "a" * 30)
                result = subprocess.run([str(self.binaries["essential-budget-storage-probe"]), str(root), "create"],
                                        input=b"q", capture_output=True, timeout=10)
                self.assertEqual(result.returncode, 0)
            root = self.root(root)
            self.assertGreater(len(str(root)), 300)
            self.create(root)
            data = root / "data"
            before = data.stat().st_ino
            with storage.holder(self.binary, root, "reopen") as child:
                self.assertEqual(storage.response(child), b"held\n")
                with self.assertRaises(PermissionError):
                    data.rename(root / "renamed")
                self.assertEqual(self.read(child), {"present": False})
                output, error = child.communicate(b"q", timeout=10)
                self.assertEqual((child.returncode, output, error), (0, b"", b""))
            self.assertEqual(data.stat().st_ino, before)
            data.rename(root / "renamed")
            (root / "renamed").rename(data)
            self.assertEqual(self.invoke(root).returncode, 0)

    def test_data_acl_and_owner_changes_are_refused_without_repair(self):
        for operation in ["grant-read", "inherit", "admin-owner", "null-dacl"]:
            with self.subTest(operation=operation), storage.fixture() as parent:
                root = self.root(parent)
                self.create(root)
                data = root / "data"
                storage.acl(data, operation)
                before = storage.acl(data, "read")
                self.assert_refused(self.invoke(root))
                self.assertEqual(storage.acl(data, "read"), before)

    def test_data_junction_is_refused_and_target_preserved(self):
        with storage.fixture() as parent:
            root = self.root(parent)
            target = parent / "untouched"
            target.mkdir()
            sentinel = target / "sentinel"
            sentinel.write_bytes(b"untouched synthetic data")
            subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(root / "data"), str(target)],
                           capture_output=True, check=True, timeout=10)
            self.assert_refused(self.invoke(root))
            self.assert_refused(self.invoke(root, "create"))
            self.assertEqual(sentinel.read_bytes(), b"untouched synthetic data")

    def test_inherited_record_is_bounded_and_releases_its_file_handle(self):
        with storage.fixture() as parent:
            root = self.root(parent)
            self.create(root)
            record = root / "data/postmaster.pid"
            with storage.holder(self.binary, root, "reopen") as child:
                self.assertEqual(storage.response(child), b"held\n")
                self.assertEqual(self.read(child), {"present": False})
                for content in [b"", b"synthetic stale process record\n", b"x" * 16384]:
                    inherited_file(record, content)
                    self.assertEqual(self.read(child), self.expected(content))
                    record.unlink()
                    self.assertEqual(self.read(child), {"present": False})
                child.communicate(b"q", timeout=10)
                self.assertEqual(child.returncode, 0)
            inherited_file(record, b"x" * 16385)
            self.assert_refused(self.invoke(root), held=True)

    def test_record_acl_and_owner_failures_are_distinct_from_missing(self):
        for operation in ["grant-read", "grant-write", "admin-owner", "null-dacl"]:
            with self.subTest(operation=operation), storage.fixture() as parent:
                root = self.root(parent)
                self.create(root)
                record = root / "data/postmaster.pid"
                inherited_file(record, b"synthetic private record")
                storage.acl(record, operation)
                before = storage.acl(record, "read")
                self.assert_refused(self.invoke(root), held=True)
                self.assertEqual(storage.acl(record, "read"), before)

    def test_record_read_denial_is_not_reported_as_missing(self):
        with storage.fixture() as parent:
            root = self.root(parent)
            self.create(root)
            record = root / "data/postmaster.pid"
            inherited_file(record, b"synthetic private record")
            storage.powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
$a = Get-Acl -LiteralPath $v.path
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$a.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'ReadData', 'Deny')))
Set-Acl -LiteralPath $v.path -AclObject $a
""", {"path": str(record)})
            self.assert_refused(self.invoke(root), held=True)

    def test_record_hardlink_directory_and_junction_are_refused(self):
        for kind in ["hardlink", "directory", "junction"]:
            with self.subTest(kind=kind), storage.fixture() as parent:
                root = self.root(parent)
                self.create(root)
                record = root / "data/postmaster.pid"
                target = root / "synthetic-target"
                if kind == "hardlink":
                    inherited_file(target, b"untouched synthetic target")
                    os.link(target, record)
                elif kind == "directory":
                    record.mkdir()
                else:
                    target.mkdir()
                    subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(record), str(target)],
                                   capture_output=True, check=True, timeout=10)
                self.assert_refused(self.invoke(root), held=True)
                if kind == "hardlink":
                    self.assertEqual(target.read_bytes(), b"untouched synthetic target")

    def test_held_data_acl_is_rechecked_before_record_observation(self):
        with storage.fixture() as parent:
            root = self.root(parent)
            self.create(root)
            with storage.holder(self.binary, root, "reopen") as child:
                self.assertEqual(storage.response(child), b"held\n")
                storage.acl(root / "data", "grant-read")
                output, error = child.communicate(b"r", timeout=10)
                self.assertEqual((child.returncode, output, error), (1, b"", b"Invalid local storage\n"))

    def test_pinned_postgres_inherits_private_storage_and_removes_live_record(self):
        environment = {key: value for key, value in os.environ.items() if not key.upper().startswith("PG")}
        report_root = ROOT / ".local/database-baseline"
        report_root.mkdir(parents=True, exist_ok=True)
        report = report_root / ("windows-data-directory-" + secrets.token_hex(12) + ".json")
        receipt = {"resourceVerified": True, "serverStopped": False}
        count = 0

        def run(arguments):
            nonlocal count
            count += 1
            with report.with_suffix(f".command-{count}.stdout").open("xb") as output, report.with_suffix(f".command-{count}.stderr").open("xb") as errors:
                result = subprocess.run(arguments, env=environment, stdout=output, stderr=errors, timeout=45)
            self.assertEqual(result.returncode, 0, "Owned PostgreSQL command failed; private output retained")

        with storage.fixture() as parent:
            root = self.root(parent)
            data = root / "data"
            password = root / "synthetic-initial-password"
            with storage.holder(self.binary, root, "create") as child:
                self.assertEqual(storage.response(child), b"held\n")
                before = storage.acl(data, "read")
                password.write_text(secrets.token_hex(32) + "\n")
                try:
                    run([str(self.resources / "bin/initdb.exe"), "-D", str(data), "--username=data_fixture",
                         "--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--encoding=UTF8",
                         "--data-checksums", "--auth-local=scram-sha-256", "--auth-host=scram-sha-256",
                         "--no-clean", "--pwfile=" + str(password)])
                finally:
                    password.unlink(missing_ok=True)
                self.assertEqual(storage.acl(data, "read"), before)
                self.assertEqual(self.read(child), {"present": False})
                with socket.socket() as reservation:
                    reservation.bind(("127.0.0.1", 0))
                    port = reservation.getsockname()[1]
                owner = None
                identity = None

                def hold_owner():
                    record = (data / "postmaster.pid").read_text(encoding="utf-8").splitlines()
                    self.assertGreater(int(record[0]), 1)
                    self.assertTrue(Path(record[1]).samefile(data))
                    self.assertEqual(int(record[3]), port)
                    process = subprocess.Popen([str(self.binaries["essential-budget-process-probe"]), "postgres-hold",
                                                "x86_64-pc-windows-msvc", str(self.resources), OPTIONS.manifest_sha256,
                                                record[0]], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                               stderr=subprocess.PIPE, env=environment)
                    try:
                        observed = json.loads(storage.response(process))
                        self.assertTrue(observed["verified"])
                        self.assertEqual(observed["pid"], int(record[0]))
                        return process, observed
                    except BaseException:
                        process.kill()
                        process.communicate(timeout=10)
                        raise

                try:
                    run([str(self.resources / "bin/pg_ctl.exe"), "-D", str(data), "-l", str(root / "private-server.log"),
                         "-w", "-t", "30", "-o", f"-c listen_addresses=127.0.0.1 -c port={port}", "start"])
                    owner, identity = hold_owner()
                    content = (data / "postmaster.pid").read_bytes()
                    self.assertEqual(self.read(child), self.expected(content))
                    observed = json.loads(storage.powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
$a = Get-Acl -LiteralPath $v.path
@{protected=$a.AreAccessRulesProtected; userOwned=($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)} | ConvertTo-Json -Compress
""", {"path": str(data / "postmaster.pid")}))
                    self.assertEqual(observed, {"protected": False, "userOwned": True})
                    receipt.update(inheritedRecordVerified=True, dataAclPreserved=True)
                finally:
                    try:
                        if (data / "postmaster.pid").exists():
                            if owner is None:
                                owner, identity = hold_owner()
                            current = int((data / "postmaster.pid").read_text(encoding="utf-8").splitlines()[0])
                            self.assertEqual(current, identity["pid"], "Owned postmaster changed; shutdown refused")
                            run([str(self.resources / "bin/pg_ctl.exe"), "-D", str(data), "stop", "-m", "fast", "-w", "-t", "30"])
                        if owner is not None:
                            output, error = owner.communicate(b"v", timeout=10)
                            self.assertEqual((owner.returncode, output, error),
                                             (1, b"", b"Local database process unavailable\n"))
                            receipt["ownedProcessSignaled"] = True
                        self.assertEqual(self.read(child), {"present": False})
                        receipt["serverStopped"] = True
                        report.write_text(json.dumps(receipt, indent=2) + "\n")
                    finally:
                        if owner is not None:
                            if owner.poll() is None:
                                owner.kill()
                            owner.communicate(timeout=10)
                output, error = child.communicate(b"q", timeout=10)
                self.assertEqual((child.returncode, output, error), (0, b"", b""))
        receipt["ownedStorageAbsent"] = not parent.exists()
        report.write_text(json.dumps(receipt, indent=2) + "\n")
        self.assertTrue(receipt["ownedStorageAbsent"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS, remaining = parser.parse_known_args()
    result = unittest.main(argv=[__file__, *remaining], exit=False, testRunner=storage.NativeTestRunner).result
    if hasattr(WindowsDataDirectoryTests, "owned_parents"):
        receipt = WindowsDataDirectoryTests.verify_cleanup()
        receipt["tests"] = result.counts()
        (ROOT / ".local/database-resource-command-data-scopes.log").write_text(json.dumps(receipt) + "\n")
    sys.exit(0 if result.wasSuccessful() else 1)
