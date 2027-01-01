"""Actual Windows ACL and process tests using only a freshly owned local fixture.

Run on Windows with the pinned Rust and Python toolchains. No hosted account,
database, GUI driver or application data is used. Non-Windows execution fails.
"""

from contextlib import contextmanager, ExitStack
import base64
import ctypes
from ctypes import wintypes
import importlib.util
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("native_test_results", Path(__file__).with_name("native-test-results.py"))
results = importlib.util.module_from_spec(spec)
spec.loader.exec_module(results)
NativeTestRunner = results.NativeTestRunner


def disable_fixture_privileges():
    # Only this disposable Python process and its children are constrained.
    # Elevated backup/restore privileges must not bypass filesystem ACL cases.
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    security = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel.GetCurrentProcess.argtypes = []
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    security.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD,
                                         ctypes.POINTER(wintypes.HANDLE)]
    security.OpenProcessToken.restype = wintypes.BOOL
    security.AdjustTokenPrivileges.argtypes = [wintypes.HANDLE, wintypes.BOOL,
                                               ctypes.c_void_p, wintypes.DWORD,
                                               ctypes.c_void_p, ctypes.c_void_p]
    security.AdjustTokenPrivileges.restype = wintypes.BOOL
    token = wintypes.HANDLE()
    if not security.OpenProcessToken(kernel.GetCurrentProcess(), 0x20, ctypes.byref(token)):
        raise RuntimeError("Fixture process token unavailable")
    try:
        ctypes.set_last_error(0)
        if not security.AdjustTokenPrivileges(token, True, None, 0, None, None) or ctypes.get_last_error():
            raise RuntimeError("Fixture privileges could not be disabled")
    finally:
        if not kernel.CloseHandle(token):
            raise RuntimeError("Fixture process token cleanup failed")


def powershell(script, values):
    # Each call is a new process whose first cmdlet searches every module directory on the
    # machine. The fixtures use only PowerShell's own modules, so search only those.
    script = '$env:PSModulePath = "$PSHOME\\Modules"\n' + script
    encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
    return subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        input=json.dumps(values).encode("ascii"), capture_output=True, timeout=30,
        check=True,
    ).stdout


def acl(path, operation):
    return powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
$p = $v.path
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
# Persist only the sections this fixture modified. Set-Acl requests audit
# security as well and requires SeSecurityPrivilege on a standard account.
function Set-FixtureAcl($path, $security) {
    if ($security -is [System.Security.AccessControl.DirectorySecurity]) {
        [System.IO.Directory]::SetAccessControl($path, $security)
    } else {
        [System.IO.File]::SetAccessControl($path, $security)
    }
}
if ($v.operation -eq 'private') {
    $a = New-Object System.Security.AccessControl.DirectorySecurity
    $a.SetOwner($sid)
    $a.SetAccessRuleProtection($true, $false)
    foreach ($id in @($sid.Value, 'S-1-5-18', 'S-1-5-32-544')) {
        $s = New-Object System.Security.Principal.SecurityIdentifier($id)
        $r = New-Object System.Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
        $a.AddAccessRule($r)
    }
    Set-FixtureAcl $p $a
} elseif ($v.operation -eq 'user-owner') {
    $a = Get-Acl -LiteralPath $p
    $owner = $a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
    if ($owner -notin @($sid.Value, 'S-1-5-32-544')) { throw 'Unexpected synthetic parent owner' }
    $sections = [System.Security.AccessControl.AccessControlSections]'Access,Group'
    $before = $a.GetSecurityDescriptorSddlForm($sections)
    $protected = $a.AreAccessRulesProtected
    $a.SetOwner($sid)
    Set-FixtureAcl $p $a
    $observed = Get-Acl -LiteralPath $p
    if ($observed.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or
        $observed.GetSecurityDescriptorSddlForm($sections) -ne $before -or
        $observed.AreAccessRulesProtected -ne $protected) {
        throw 'Synthetic parent ownership setup changed its access rules'
    }
    @{
        ownerWasUser = ($owner -eq $sid.Value)
        ownerWasAdministrators = ($owner -eq 'S-1-5-32-544')
        ownerIsUser = $true
        accessAndGroupUnchanged = $true
        protectedBefore = $protected
        protectedAfter = $observed.AreAccessRulesProtected
    } | ConvertTo-Json -Compress
} elseif ($v.operation -eq 'admin-owner') {
    $a = Get-Acl -LiteralPath $p
    $s = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-544')
    $a.SetOwner($s)
    Set-FixtureAcl $p $a
    if ((Get-Acl -LiteralPath $p).GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $s.Value) {
        throw 'Administrator-owned fixture is missing'
    }
} elseif ($v.operation -in @('grant-read', 'grant-write', 'grant-installer')) {
    $a = Get-Acl -LiteralPath $p
    if ($v.operation -eq 'grant-installer') {
        $s = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
        $rights = 'FullControl'
    } else {
        $s = New-Object System.Security.Principal.SecurityIdentifier('S-1-1-0')
        $rights = if ($v.operation -eq 'grant-read') { 'ReadAndExecute' } else { 'Modify' }
    }
    $r = New-Object System.Security.AccessControl.FileSystemAccessRule($s, $rights, 'Allow')
    $a.AddAccessRule($r)
    Set-FixtureAcl $p $a
} elseif ($v.operation -eq 'inherit') {
    $a = Get-Acl -LiteralPath $p
    $a.SetAccessRuleProtection($false, $true)
    Set-FixtureAcl $p $a
} elseif ($v.operation -eq 'deny-create') {
    $a = Get-Acl -LiteralPath $p
    $r = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'CreateDirectories', 'Deny')
    $a.AddAccessRule($r)
    Set-FixtureAcl $p $a
    $observed = Get-Acl -LiteralPath $p
    $denials = @($observed.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | Where-Object {
        $_.IdentityReference.Value -eq $sid.Value -and $_.AccessControlType -eq 'Deny' -and ([int]$_.FileSystemRights -band 4) -eq 4
    })
    if ($denials.Count -ne 1) { throw 'Creation denial fixture is missing' }
} elseif ($v.operation -eq 'null-dacl') {
    $a = Get-Acl -LiteralPath $p
    $a.SetSecurityDescriptorSddlForm('D:NO_ACCESS_CONTROL', [System.Security.AccessControl.AccessControlSections]::Access)
    Set-FixtureAcl $p $a
} elseif ($v.operation -eq 'read') {
    $a = Get-Acl -LiteralPath $p
    [Console]::Write($a.Sddl)
} else { throw 'Unknown fixture ACL operation' }
""", {"path": str(path), "operation": operation})


@contextmanager
def fixture():
    parent = Path(tempfile.mkdtemp(prefix="eb-windows-storage-"))
    # Only a newly created, empty, non-reparse temporary directory may be owned.
    if parent.is_symlink() or list(parent.iterdir()):
        raise AssertionError("Fresh storage fixture is not empty")
    marker = parent / "owned-fixture.json"
    marker.write_text(json.dumps({"purpose": "windows-storage", "name": parent.name}))
    try:
        acl(parent, "private")
        yield parent
    finally:
        observed = json.loads(marker.read_text())
        if observed != {"purpose": "windows-storage", "name": parent.name} or parent.is_symlink():
            raise AssertionError("Storage fixture ownership changed; cleanup refused")
        # Every child process exits before this boundary. Python rmtree on
        # Windows removes junction entries without traversing their targets.
        # Deep children use extended paths even when the host has not opted in
        # to legacy Win32 long-path handling. Cleanup needs the same namespace.
        shutil.rmtree(Path("\\\\?\\" + str(parent)))
        if parent.exists():
            raise AssertionError("Owned storage fixture remains")


@contextmanager
def holder(binary, root, mode="create", *arguments):
    child = subprocess.Popen([str(binary), str(root), mode, *arguments], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        yield child
    finally:
        if child.poll() is None:
            child.kill()
        child.communicate(timeout=10)


def response(child):
    result = queue.Queue()
    reader = threading.Thread(target=lambda: result.put(child.stdout.readline()), daemon=True)
    reader.start()
    try:
        value = result.get(timeout=10)
    except queue.Empty:
        raise AssertionError("Native lock acquisition did not finish") from None
    reader.join(timeout=1)
    return value


class WindowsStorageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt":
            raise RuntimeError("Actual Windows execution is required")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
            "--bin", "essential-budget-storage-probe", "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        artifacts = [json.loads(line) for line in build.stdout.splitlines()]
        binaries = [Path(item["executable"]) for item in artifacts
                    if item.get("reason") == "compiler-artifact" and item.get("executable")
                    and item.get("target", {}).get("name") == "essential-budget-storage-probe"]
        if len(binaries) != 1:
            raise AssertionError("Storage executable is ambiguous")
        cls.binary = binaries[0]
        disable_fixture_privileges()

    def invoke(self, root, mode="create", release=b"q"):
        return subprocess.run([str(self.binary), str(root), mode], input=release,
                              capture_output=True, timeout=10)

    def assert_refused(self, root, mode="create"):
        result = self.invoke(root, mode)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"")
        self.assertIn(result.stderr, [b"Invalid local storage\n", b"Local storage unavailable\n"])

    def test_unicode_space_and_long_paths_reopen_with_persistent_contents(self):
        with fixture() as parent:
            parent = Path("\\\\?\\" + str(parent))
            for _ in range(8):
                parent = parent / ("synthetic-path-" + "a" * 24)
                # Explicit native ownership also applies when the test runner's
                # default token owner is Administrators instead of its user SID.
                self.assertEqual(self.invoke(parent).returncode, 0)
            root = parent / "Synthetic ñ 数据 budget"
            self.assertGreater(len(str(root)), 300)
            self.assertEqual(self.invoke(root).returncode, 0)
            lock = root / "supervisor.lock"
            lock.write_bytes(b"stale synthetic PID text")
            inode = lock.stat().st_ino
            sentinel = root / "financial-sentinel"
            sentinel.write_bytes(b"acknowledged synthetic contents")
            result = self.invoke(root, "existing")
            self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"locked\n", b""))
            self.assertEqual(lock.stat().st_ino, inode)
            self.assertEqual(lock.read_bytes(), b"stale synthetic PID text")
            self.assertEqual(sentinel.read_bytes(), b"acknowledged synthetic contents")

    def test_nested_private_storage_preserves_an_administrator_owned_os_parent(self):
        with fixture() as parent:
            acl(parent, "admin-owner")
            before = acl(parent, "read")
            self.assert_refused(parent / "direct")
            self.assertFalse((parent / "direct").exists())
            root = parent / "private coordination" / "operations"
            result = self.invoke(root, "nested")
            self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"locked\n", b""))
            self.assertEqual(acl(parent, "read"), before)
            inode = (root / "supervisor.lock").stat().st_ino
            with holder(self.binary, root, "nested") as child:
                self.assertEqual(response(child), b"locked\n")
                for mode in ["nested", "create", "existing"]:
                    refused = self.invoke(root, mode)
                    self.assertEqual((refused.returncode, refused.stdout, refused.stderr),
                                     (1, b"", b"Local storage already in use\n"))
                child.kill()
                child.wait(timeout=10)
            self.assertEqual(self.invoke(root, "nested").returncode, 0)
            self.assertEqual(self.invoke(root, "existing").returncode, 0)
            self.assertEqual((root / "supervisor.lock").stat().st_ino, inode)

    def test_both_nested_private_levels_refuse_acl_or_owner_changes_without_repair(self):
        for level, operation in [("parent", "grant-read"), ("parent", "inherit"),
                                  ("parent", "admin-owner"), ("root", "grant-read"),
                                  ("root", "inherit")]:
            with self.subTest(level=level, operation=operation), fixture() as parent:
                root = parent / "private coordination" / "operations"
                self.assertEqual(self.invoke(root, "nested").returncode, 0)
                target = root.parent if level == "parent" else root
                acl(target, operation)
                before = acl(target, "read")
                self.assert_refused(root, "nested")
                self.assertEqual(acl(target, "read"), before)

    def test_nested_private_parent_junction_cannot_redirect_creation(self):
        with fixture() as parent:
            target = parent / "untouched"
            target.mkdir()
            alias = parent / "private coordination"
            powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
New-Item -ItemType Junction -Path $v.alias -Target $v.target | Out-Null
""", {"alias": str(alias), "target": str(target)})
            self.assert_refused(alias / "operations", "nested")
            self.assertEqual(list(target.iterdir()), [])
            alias.rmdir()

    def test_long_path_fixture_is_removed_after_failure(self):
        with self.assertRaisesRegex(RuntimeError, "Synthetic fixture failure"):
            with fixture() as parent:
                nested = Path("\\\\?\\" + str(parent))
                for _ in range(8):
                    nested = nested / ("synthetic-path-" + "a" * 24)
                    nested.mkdir()
                (nested / "sentinel").write_bytes(b"synthetic cleanup control")
                raise RuntimeError("Synthetic fixture failure")
        self.assertFalse(parent.exists())

    def test_second_process_is_refused_and_clean_release_reuses_the_lock(self):
        with fixture() as parent:
            root = parent / "budget"
            with holder(self.binary, root) as first:
                self.assertEqual(response(first), b"locked\n")
                inode = (root / "supervisor.lock").stat().st_ino
                refused = self.invoke(root)
                self.assertEqual((refused.returncode, refused.stdout, refused.stderr),
                                 (1, b"", b"Local storage already in use\n"))
                first.communicate(b"q", timeout=10)
                self.assertEqual(first.returncode, 0)
            self.assertEqual(self.invoke(root, "existing").returncode, 0)
            self.assertEqual((root / "supervisor.lock").stat().st_ino, inode)

    def test_crash_and_error_unwind_release_without_replacement(self):
        with fixture() as parent:
            root = parent / "budget"
            with holder(self.binary, root) as child:
                self.assertEqual(response(child), b"locked\n")
                inode = (root / "supervisor.lock").stat().st_ino
                child.kill()
                child.wait(timeout=10)
            self.assertEqual(self.invoke(root, "existing", b"x").returncode, 1)
            self.assertEqual(self.invoke(root, "existing").returncode, 0)
            self.assertEqual((root / "supervisor.lock").stat().st_ino, inode)

    def test_concurrent_creation_elects_exactly_one_owner(self):
        for _ in range(16):
            with fixture() as parent, ExitStack() as stack:
                root = parent / "budget"
                children = [stack.enter_context(holder(self.binary, root)) for _ in range(8)]
                acquired = [child for child in children if response(child) == b"locked\n"]
                self.assertEqual(len(acquired), 1)
                for child in children:
                    if child in acquired:
                        child.communicate(b"q", timeout=10)
                        self.assertEqual(child.returncode, 0)
                    else:
                        output, error = child.communicate(timeout=10)
                        self.assertEqual((child.returncode, output, error),
                                         (1, b"", b"Local storage already in use\n"))

    def test_missing_existing_storage_or_lock_is_not_recreated(self):
        with fixture() as parent:
            root = parent / "budget"
            self.assert_refused(root, "existing")
            self.assertFalse(root.exists())
            self.assertEqual(self.invoke(root).returncode, 0)
            lock = root / "supervisor.lock"
            lock.unlink()
            self.assert_refused(root, "existing")
            self.assertFalse(lock.exists())

    def test_private_acl_grants_and_unprotected_dacl_are_refused_without_repair(self):
        for target, operation in [("root", "grant-read"), ("lock", "grant-read"),
                                  ("root", "inherit"), ("lock", "inherit"),
                                  ("parent", "grant-write"), ("root", "null-dacl"),
                                  ("lock", "null-dacl"), ("root", "grant-installer"),
                                  ("lock", "grant-installer"), ("parent", "grant-installer")]:
            with self.subTest(target=target, operation=operation), fixture() as parent:
                root = parent / "budget"
                self.assertEqual(self.invoke(root).returncode, 0)
                path = {"root": root, "lock": root / "supervisor.lock", "parent": parent}[target]
                acl(path, operation)
                before = acl(path, "read")
                self.assert_refused(root)
                self.assertEqual(acl(path, "read"), before)

    def test_creation_permission_failure_leaves_no_application_directory(self):
        with fixture() as parent:
            acl(parent, "deny-create")
            before = acl(parent, "read")
            with self.assertRaises(PermissionError):
                (parent / "independent-denial-control").mkdir()
            self.assertFalse((parent / "independent-denial-control").exists())
            self.assert_refused(parent / "budget")
            self.assertFalse((parent / "budget").exists())
            self.assertEqual(acl(parent, "read"), before)

    def test_hard_link_and_wrong_kind_lock_are_refused(self):
        with fixture() as parent:
            root = parent / "budget"
            self.assertEqual(self.invoke(root).returncode, 0)
            lock = root / "supervisor.lock"
            alias = parent / "alias"
            os.link(lock, alias)
            self.assert_refused(root)
            alias.unlink()
            lock.unlink()
            lock.mkdir()
            self.assert_refused(root)

    def test_junctions_at_root_or_ancestor_are_refused(self):
        with fixture() as parent:
            real = parent / "real"
            real.mkdir()
            alias = parent / "alias"
            powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
New-Item -ItemType Junction -Path $v.alias -Target $v.target | Out-Null
""", {"alias": str(alias), "target": str(real)})
            self.assert_refused(alias)
            self.assert_refused(alias / "budget")
            self.assertEqual(list(real.iterdir()), [])
            alias.rmdir()

    def test_held_handles_prevent_directory_and_lock_replacement(self):
        with fixture() as parent:
            root = parent / "budget"
            with holder(self.binary, root) as child:
                self.assertEqual(response(child), b"locked\n")
                for path in [parent, root, root / "supervisor.lock"]:
                    with self.assertRaises(OSError):
                        path.rename(path.with_name(path.name + "-moved"))
                child.communicate(b"q", timeout=10)
                self.assertEqual(child.returncode, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2, testRunner=NativeTestRunner)
