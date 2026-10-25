"""Opt-in private fallback storage proof on a disposable Windows host."""
from contextlib import contextmanager
import argparse
import base64
import ctypes
from ctypes import wintypes
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import struct
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("fallback_storage", ROOT / "scripts/check-windows-storage.py")
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


def cleanup_snapshot(owned, failed=None):
    """Read-only observations of one positively owned disposable scope."""
    return json.loads(storage.powershell(r"""
$ErrorActionPreference='Stop';$v=[Console]::In.ReadToEnd()|ConvertFrom-Json
$root=[IO.Path]::GetFullPath($v.root).TrimEnd('\')+'\'
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$processes=@(Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)
} | ForEach-Object {
    @{pid=$_.ProcessId;parent=$_.ParentProcessId;created=$_.CreationDate.ToUniversalTime().ToString('o');image=$_.ExecutablePath.Substring($root.Length)}
})
if($processes.Count -gt 128){throw 'Unbounded fixture process observations'}
$file=$null
if($v.failed){
    $path=[IO.Path]::GetFullPath($v.failed)
    if(-not $path.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){throw 'Failure path is outside owned scope'}
    if(Test-Path -LiteralPath $path){
        $item=Get-Item -LiteralPath $path -Force
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Failure path is a reparse point'}
        $acl=Get-Acl -LiteralPath $path
        $rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]) | ForEach-Object {
            $principal=if($_.IdentityReference.Value -eq $sid.Value){'user'}elseif($_.IdentityReference.Value -eq 'S-1-5-18'){'system'}elseif($_.IdentityReference.Value -eq 'S-1-5-32-544'){'administrators'}else{'other'}
            @{principal=$principal;rights=[int]$_.FileSystemRights;type=[int]$_.AccessControlType;inherited=$_.IsInherited}
        })
        $file=@{present=$true;relative=$path.Substring($root.Length);attributes=[int]$item.Attributes;ownerIsUser=($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq $sid.Value);protected=$acl.AreAccessRulesProtected;rules=$rules}
    }else{$file=@{present=$false;relative=$path.Substring($root.Length)}}
}
@{processes=$processes;file=$file}|ConvertTo-Json -Depth 5 -Compress
""", {"root": str(owned), "failed": str(failed) if failed else None}))


def preserve_cleanup_failure(owned, marker, error):
    # Capture the verified marker before rmtree: it may already have removed it
    # when a later image deletion fails. Never retry, change ACLs or kill a process.
    receipt = {"observedAt": time.time(), "marker": marker, "markerVerifiedBeforeRemoval": True,
               "privateNonreparseScopeVerified": True, "winerror": getattr(error, "winerror", None),
               "errorType": type(error).__name__}
    try:
        receipt["snapshot"] = cleanup_snapshot(owned, error.filename)
    except Exception as diagnostic:
        receipt["diagnosticErrorType"] = type(diagnostic).__name__
    destination = ROOT / ".local/database-resource-command-fallback-cleanup-failures.log"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("a", encoding="utf-8") as output:
        output.write(json.dumps(receipt) + "\n")
        output.flush()
        os.fsync(output.fileno())


@contextmanager
def reparse_writer(path):
    """Only WRITE_ATTRIBUTES, matching the common-folder permission boundary."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    kernel.CreateFileW.restype = wintypes.HANDLE
    kernel.DeviceIoControl.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
    kernel.DeviceIoControl.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    handle = kernel.CreateFileW(str(path), 0x100, 3, None, 3, 0x02200000, None)
    if handle == ctypes.c_void_p(-1).value:
        raise AssertionError("Fixture attribute writer unavailable")

    def change(target=None):
        if target is None:
            code, payload = 0x000900ac, struct.pack("<IHH", 0xa0000003, 0, 0)
        else:
            substitute = ("\\??\\" + str(target)).encode("utf-16le")
            display = str(target).encode("utf-16le")
            body = substitute + b"\0\0" + display + b"\0\0"
            code = 0x000900a4
            payload = struct.pack("<IHHHHHH", 0xa0000003, 8 + len(body), 0, 0, len(substitute), len(substitute) + 2, len(display)) + body
        buffer, returned = ctypes.create_string_buffer(payload), wintypes.DWORD()
        success = bool(kernel.DeviceIoControl(handle, code, buffer, len(payload), None, 0, ctypes.byref(returned), None))
        return success, None if success else ctypes.get_last_error()

    try:
        yield change
    finally:
        try:
            if path.stat(follow_symlinks=False).st_file_attributes & 0x400 and not change()[0]:
                raise AssertionError("Owned fixture reparse cleanup failed")
        finally:
            if not kernel.CloseHandle(handle):
                raise AssertionError("Fixture attribute handle cleanup failed")


class WindowsFallbackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        storage.WindowsStorageTests.setUpClass()
        cls.binary = storage.WindowsStorageTests.binary
        # Base64 transports native UTF-16 without relying on the console code page.
        observed = json.loads(storage.powershell(r"""
$ErrorActionPreference='Stop'
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$path=[Environment]::GetFolderPath([Environment+SpecialFolder]::CommonApplicationData)
@{sid=$sid;folder=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($path))}|ConvertTo-Json -Compress
""", {}))
        cls.common = Path(base64.b64decode(observed["folder"], validate=True).decode("utf-16le"))
        cls.namespace = hashlib.sha256(b"essential-budget/windows-fallback/v1\0" + observed["sid"].encode("ascii")).hexdigest()
        cls.scopes = []
        cls.observations = []
        if not cls.common.is_absolute() or not str(cls.common).isascii():
            raise AssertionError("Disposable host requires an ordinary ASCII common application-data folder")

    def installation(self, parent):
        return parent / ("eb-" + self.namespace) / "database"

    def invoke(self, parent, mode="fallback-parent", environment=None):
        return subprocess.run([str(self.binary), str(parent), mode], input=b"q", capture_output=True,
                              timeout=15, env=environment)

    def assert_private(self, path):
        receipt = json.loads(storage.powershell(r"""
$ErrorActionPreference='Stop';$v=[Console]::In.ReadToEnd()|ConvertFrom-Json
$a=Get-Acl -LiteralPath $v.path;$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$rules=@($a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
$bad=@($rules|Where-Object {$_.AccessControlType -ne 'Allow' -or $_.IdentityReference.Value -notin @($sid,'S-1-5-18','S-1-5-32-544') -or $_.FileSystemRights -ne 'FullControl'})
@{ownerIsUser=($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq $sid);protected=$a.AreAccessRulesProtected;threeRules=($rules.Count -eq 3);onlyExpectedFullAccess=($bad.Count -eq 0)}|ConvertTo-Json -Compress
""", {"path": str(path)}))
        self.assertEqual(receipt, {"ownerIsUser": True, "protected": True, "threeRules": True, "onlyExpectedFullAccess": True})

    @contextmanager
    def scope(self, default=False):
        token = secrets.token_hex(6)
        parent = self.common if default else self.common / ("ebf-" + token)
        owned = self.installation(parent).parent if default else parent
        self.assertFalse(owned.exists(), "Fresh fallback scope already exists; refused")
        self.assertFalse(owned.is_symlink())
        if default:
            result = self.invoke(parent, "fallback-default")
            self.assert_success(result, self.installation(parent))
        else:
            result = self.invoke(parent / "scope", "fallback-nested")
            self.assert_success(result, parent / "scope")
        self.assert_private(owned)
        marker = owned / "fallback-fixture.json"
        receipt = {"purpose": "windows-fallback", "token": token, "name": owned.name}
        marker.write_text(json.dumps(receipt), encoding="utf-8")
        self.scopes.append(owned)
        try:
            yield parent
        finally:
            self.assertEqual(json.loads(marker.read_text(encoding="utf-8")), receipt)
            self.assertEqual(owned.stat(follow_symlinks=False).st_file_attributes & 0x400, 0)
            self.assert_private(owned)
            # Only the positively identified fresh fixture is removed. Windows
            # rmtree removes junction entries without following their targets.
            try:
                shutil.rmtree(owned)
            except OSError as error:
                preserve_cleanup_failure(owned, receipt, error)
                raise
            self.assertFalse(owned.exists())

    def assert_success(self, result, expected):
        self.assertEqual((result.returncode, result.stderr), (0, b""))
        lines = result.stdout.splitlines()
        self.assertEqual(len(lines), 2)
        self.assertEqual(lines[1], b"locked")
        self.assertTrue(Path(json.loads(lines[0])["directory"]).samefile(expected))

    def assert_refused(self, parent):
        result = self.invoke(parent)
        self.assertEqual((result.returncode, result.stdout), (1, b""))
        self.assertIn(result.stderr, [b"Invalid Windows database fallback\n", b"Invalid local storage\n", b"Local storage unavailable\n"])

    @contextmanager
    def held(self, parent, mode="fallback-parent"):
        with storage.holder(self.binary, parent, mode) as process:
            observation = json.loads(storage.response(process))
            self.assertTrue(Path(observation["directory"]).samefile(self.installation(parent)))
            self.assertEqual(storage.response(process), b"locked\n")
            yield process

    def test_native_default_is_private_stable_and_preserves_existing_contents(self):
        before = storage.acl(self.common, "read")
        with self.scope(default=True) as parent:
            root = self.installation(parent)
            self.assertLessEqual(len(str(root)), 120)
            self.assert_private(root.parent); self.assert_private(root)
            data = root / "data"; data.mkdir()
            sentinel = data / "existing-financial-data"
            sentinel.write_bytes(b"synthetic acknowledged data must remain")
            lock = root / "supervisor.lock"
            lock.write_bytes(b"stale synthetic process record")
            inode = lock.stat().st_ino
            self.assert_success(self.invoke(parent, "fallback-default"), root)
            self.assertEqual(sentinel.read_bytes(), b"synthetic acknowledged data must remain")
            self.assertFalse((data / "PG_VERSION").exists())
            self.assertEqual(lock.stat().st_ino, inode)
            self.assertEqual(lock.read_bytes(), b"stale synthetic process record")
            self.assertEqual(storage.acl(self.common, "read"), before)
            self.observations.append({"nativeDefault": True, "privateAccountDirectory": True, "stableDiscovery": True, "existingContentsPreserved": True, "commonAclUnchanged": True})

    def test_environment_overrides_do_not_redirect_native_discovery(self):
        with self.scope(default=True) as parent:
            environment = {**os.environ, **{name: r"Q:\synthetic-untrusted" for name in ["ProgramData", "ALLUSERSPROFILE", "LOCALAPPDATA", "APPDATA", "USERPROFILE"]}}
            self.assert_success(self.invoke(parent, "fallback-default", environment), self.installation(parent))

    def test_competing_process_and_crash_preserve_the_persistent_lock(self):
        with self.scope() as parent:
            with self.held(parent) as process:
                root = self.installation(parent)
                inode = (root / "supervisor.lock").stat().st_ino
                refused = self.invoke(parent)
                self.assertEqual((refused.returncode, refused.stdout, refused.stderr), (1, b"", b"Local storage already in use\n"))
                process.kill(); process.communicate(timeout=10)
            self.assert_success(self.invoke(parent), root)
            self.assertEqual((root / "supervisor.lock").stat().st_ino, inode)

    def test_all_owned_ancestor_directories_remain_pinned(self):
        with self.scope() as parent:
            with self.held(parent) as process:
                root = self.installation(parent)
                for path in [parent, root.parent, root]:
                    with self.assertRaises(PermissionError):
                        path.rename(path.with_name(path.name + "-substituted"))
                output, error = process.communicate(b"q", timeout=10)
                self.assertEqual((process.returncode, output, error), (0, b"", b""))

    def test_unsafe_existing_private_acl_is_refused_without_repair(self):
        for level in ["account", "installation"]:
            with self.subTest(level=level), self.scope() as parent:
                root = self.installation(parent)
                self.assert_success(self.invoke(parent), root)
                changed = root.parent if level == "account" else root
                storage.acl(changed, "grant-read")
                before = storage.acl(changed, "read")
                self.assert_refused(parent)
                self.assertEqual(storage.acl(changed, "read"), before)

    def test_reparse_account_is_refused_without_following_its_target(self):
        with self.scope() as parent:
            target = parent / "outside"
            target.mkdir()
            sentinel = target / "sentinel"; sentinel.write_bytes(b"retained external synthetic contents")
            link = self.installation(parent).parent
            result = subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(link), str(target)], capture_output=True, timeout=15)
            self.assertEqual(result.returncode, 0, "Fixture junction could not be created")
            self.assertNotEqual(link.stat(follow_symlinks=False).st_file_attributes & 0x400, 0)
            self.assert_refused(parent)
            self.assertEqual(sentinel.read_bytes(), b"retained external synthetic contents")
            self.assertFalse((target / "database").exists())

    def test_incompatible_parent_is_refused_before_application_creation(self):
        with self.scope() as parent:
            for name in ["Unicode-ñ", "expand%PATH%", "shell&name", "a" * 44]:
                candidate = parent / name
                candidate.mkdir()
                self.assert_refused(candidate)
                self.assertEqual(list(candidate.iterdir()), [])

    def test_relative_parent_change_cannot_redirect_creation(self):
        with self.scope() as scope:
            target = scope / "outside-target"
            target.mkdir()
            parent = scope / "changed-parent"
            with storage.holder(self.binary, parent, "relative-parent") as process:
                self.assertEqual(storage.response(process), b"parent-held\n")
                with reparse_writer(parent) as change:
                    self.assertEqual(change(target), (True, None))
                    output, error = process.communicate(b"cq", timeout=10)
                    self.assertEqual((process.returncode, output, error), (1, b"", b"Local storage unavailable\n"))
                    self.assertFalse((target / "guard").exists())
            parent = scope / "pinned-parent"
            with storage.holder(self.binary, parent, "relative-parent") as process:
                self.assertEqual(storage.response(process), b"parent-held\n")
                process.stdin.write(b"c"); process.stdin.flush()
                self.assertEqual(storage.response(process), b"child-held\n")
                with self.assertRaises(PermissionError):
                    (parent / "guard").rmdir()
                with self.assertRaises(PermissionError):
                    (parent / "guard").rename(parent / "moved")
                with reparse_writer(parent) as change:
                    self.assertEqual(change(target), (False, 145))
                output, error = process.communicate(b"q", timeout=10)
                self.assertEqual((process.returncode, output, error), (0, b"", b""))
            self.assertEqual(list(target.iterdir()), [])
            self.observations.append({"changedParentRefused": True, "targetUntouched": True, "pinnedChildPreventsReparse": True})

    @classmethod
    def verify_cleanup(cls):
        if any(path.exists() for path in cls.scopes):
            raise AssertionError("Owned fallback scope remains")
        return {"ownedScopes": len(cls.scopes), "independentlyAbsent": True, "observations": cls.observations}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-storage-validation", action="store_true")
    args = parser.parse_args()
    if not args.allow_storage_validation:
        parser.error("Explicit disposable Windows storage validation is required")
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(WindowsFallbackTests))
    receipt = WindowsFallbackTests.verify_cleanup()
    destination = ROOT / ".local/database-resource-command-fallback-scopes.log"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(receipt) + "\n", encoding="utf-8")
    raise SystemExit(0 if result.wasSuccessful() else 1)
