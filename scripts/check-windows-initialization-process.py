"""Opt-in restricted Windows initialization jobs using owned synthetic children."""
import argparse
from contextlib import contextmanager
import ctypes
from ctypes import wintypes
import importlib.util
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None
spec = importlib.util.spec_from_file_location("initialization_storage", Path(__file__).with_name("check-windows-storage.py"))
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


def kernel_api():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    for name, arguments, result in [
        ("OpenProcess", [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD], wintypes.HANDLE),
        ("CloseHandle", [wintypes.HANDLE], wintypes.BOOL),
        ("WaitForSingleObject", [wintypes.HANDLE, wintypes.DWORD], wintypes.DWORD),
        ("TerminateProcess", [wintypes.HANDLE, wintypes.UINT], wintypes.BOOL),
        ("GetCurrentProcess", [], wintypes.HANDLE),
    ]:
        function = getattr(kernel, name); function.argtypes = arguments; function.restype = result
    return kernel


@contextmanager
def held_process(pid):
    kernel = kernel_api()
    handle = kernel.OpenProcess(0x100000 | 0x1000 | 1, False, pid)
    if not handle:
        raise AssertionError("Independent owned-process observation unavailable")
    try:
        yield handle
    finally:
        if kernel.WaitForSingleObject(handle, 0) == 258:
            # This handle was acquired from the freshly launched fixture receipt.
            # Failure controls can deliberately remove the normal job cleanup.
            if not kernel.TerminateProcess(handle, 1) or kernel.WaitForSingleObject(handle, 5000) != 0:
                raise AssertionError("Exact owned-process fallback cleanup failed")
        if not kernel.CloseHandle(handle):
            raise AssertionError("Owned process handle cleanup failed")


def token_observation(handle):
    class Luid(ctypes.Structure):
        _fields_ = [("low", wintypes.DWORD), ("high", wintypes.LONG)]
    class Privilege(ctypes.Structure):
        _fields_ = [("luid", Luid), ("attributes", wintypes.DWORD)]
    class SidEntry(ctypes.Structure):
        _fields_ = [("sid", ctypes.c_void_p), ("attributes", wintypes.DWORD)]
    class Groups(ctypes.Structure):
        _fields_ = [("count", wintypes.DWORD), ("entries", SidEntry * 1)]
    security = ctypes.WinDLL("advapi32", use_last_error=True)
    signatures = [
        ("OpenProcessToken", [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)], wintypes.BOOL),
        ("GetTokenInformation", [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)], wintypes.BOOL),
        ("EqualSid", [ctypes.c_void_p, ctypes.c_void_p], wintypes.BOOL),
        ("GetLengthSid", [ctypes.c_void_p], wintypes.DWORD),
        ("IsWellKnownSid", [ctypes.c_void_p, ctypes.c_int], wintypes.BOOL),
        ("LookupPrivilegeValueW", [wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.POINTER(Luid)], wintypes.BOOL),
    ]
    for name, arguments, result in signatures:
        function = getattr(security, name); function.argtypes = arguments; function.restype = result
    token = wintypes.HANDLE()
    if not security.OpenProcessToken(handle, 8, ctypes.byref(token)):
        raise AssertionError("Independent child token unavailable")
    def information(kind):
        size = wintypes.DWORD()
        security.GetTokenInformation(token, kind, None, 0, ctypes.byref(size))
        if not 4 <= size.value <= 65536:
            raise AssertionError("Unbounded token observation")
        buffer = ctypes.create_string_buffer(size.value)
        if not security.GetTokenInformation(token, kind, buffer, size, ctypes.byref(size)):
            raise AssertionError("Native token observation failed")
        return buffer
    try:
        user = information(1); owner = information(4)
        user_sid = ctypes.cast(user, ctypes.POINTER(ctypes.c_void_p)).contents.value
        owner_sid = ctypes.cast(owner, ctypes.POINTER(ctypes.c_void_p)).contents.value
        groups = information(2)
        count = ctypes.cast(groups, ctypes.POINTER(wintypes.DWORD)).contents.value
        if Groups.entries.offset + count * ctypes.sizeof(SidEntry) > ctypes.sizeof(groups):
            raise AssertionError("Malformed token groups")
        items = (SidEntry * count).from_buffer(groups, Groups.entries.offset)
        privileged = [item.attributes for item in items if security.IsWellKnownSid(item.sid, 26) or security.IsWellKnownSid(item.sid, 29)]
        privileges = information(3)
        count = ctypes.cast(privileges, ctypes.POINTER(wintypes.DWORD)).contents.value
        if 4 + count * ctypes.sizeof(Privilege) > ctypes.sizeof(privileges):
            raise AssertionError("Malformed token privileges")
        values = (Privilege * count).from_buffer(privileges, 4)
        notify = Luid()
        if not security.LookupPrivilegeValueW(None, "SeChangeNotifyPrivilege", ctypes.byref(notify)):
            raise AssertionError("Traversal privilege identifier unavailable")
        enabled = [(value.luid.low, value.luid.high) for value in values if value.attributes & 2]
        stable = bytearray()
        def append_sid(sid):
            length = security.GetLengthSid(sid)
            if not 8 <= length <= 68:
                raise AssertionError("Unexpected SID size")
            stable.extend(ctypes.string_at(sid, length))
        append_sid(user_sid); append_sid(owner_sid)
        for group in items:
            append_sid(group.sid)
            stable.extend(group.attributes.to_bytes(4, "little"))
        for privilege in values:
            stable.extend(privilege.luid.low.to_bytes(4, "little"))
            stable.extend(privilege.luid.high.to_bytes(4, "little", signed=True))
            stable.extend(privilege.attributes.to_bytes(4, "little"))
        default_dacl = information(6)
        acl = ctypes.cast(default_dacl, ctypes.POINTER(ctypes.c_void_p)).contents.value
        if acl:
            size = ctypes.c_ushort.from_address(acl + 2).value
            if not 8 <= size <= 65536 or not ctypes.addressof(default_dacl) <= acl <= ctypes.addressof(default_dacl) + ctypes.sizeof(default_dacl) - size:
                raise AssertionError("Malformed default DACL")
            stable.extend(ctypes.string_at(acl, size))
        return {"tokenDigest": hashlib.sha256(stable).hexdigest(),
                "userOwned": bool(security.EqualSid(user_sid, owner_sid)),
                "privilegedGroups": privileged,
                "onlyTraversalEnabled": all(value == (notify.low, notify.high) for value in enabled)}
    finally:
        if not kernel_api().CloseHandle(token):
            raise AssertionError("Token observation cleanup failed")


def read_report(path):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if path.is_file():
            try:
                return json.loads(path.read_bytes())
            except json.JSONDecodeError:
                pass
        time.sleep(.02)
    raise AssertionError("Owned child report unavailable")


class WindowsInitializationProcessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt" or OPTIONS.resources is None or not OPTIONS.manifest_sha256:
            raise RuntimeError("Actual Windows and pinned resources are required")
        build = subprocess.run(["cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
                                "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools",
                                "--bin", "essential-budget-initialization-probe", "--message-format=json"],
                               cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        binaries = [Path(value["executable"]) for value in map(json.loads, build.stdout.splitlines())
                    if value.get("reason") == "compiler-artifact" and value.get("executable")
                    and value["target"]["name"] == "essential-budget-initialization-probe"]
        if len(binaries) != 1:
            raise AssertionError("Initialization fixture executable is ambiguous")
        cls.binary = binaries[0]
        cls.resources = OPTIONS.resources.resolve(strict=True)
        cls.owned = set()
        cls.observations = {}

    @classmethod
    def verify_cleanup(cls):
        if any(path.exists() for path in cls.owned):
            raise AssertionError("Owned initialization fixture remains")
        return {"ownedScopes": len(cls.owned), "independentlyAbsent": True, "observations": cls.observations}

    @contextmanager
    def scope(self):
        with storage.fixture() as root:
            self.owned.add(root)
            yield root

    @contextmanager
    def launch(self, application, arguments, mode="run", environment=None):
        process = subprocess.Popen([str(self.binary), mode, str(application), *map(str, arguments)],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment)
        try:
            yield process
        finally:
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=10)

    def started(self, process):
        line = storage.response(process)
        self.assertTrue(line, "Owned initialization child did not start")
        value = json.loads(line)
        self.assertTrue(value["started"])
        self.assertTrue(value["parentEnvironmentSealed"])
        self.assertTrue(value["parentEnvironmentUnchanged"])
        return value["pid"]

    def stopped(self, handle):
        self.assertEqual(kernel_api().WaitForSingleObject(handle, 5000), 0)

    def test_arguments_round_trip_unicode_quotes_empty_and_trailing_slashes(self):
        arguments = ["", "ordinary", "spaces ñ 数据", 'embedded"quote', 'slash\\"quote', "trailing\\", "\\\\", "💰"]
        with self.scope() as root, self.launch(self.binary, ["child", root / "report.json", *arguments]) as process:
            pid = self.started(process)
            with held_process(pid) as handle:
                report = read_report(root / "report.json")
                expected = [[int.from_bytes(value.encode("utf-16-le")[n:n+2], "little")
                             for n in range(0, len(value.encode("utf-16-le")), 2)] for value in arguments]
                self.assertEqual(report["arguments"], expected)
                self.assertTrue(report["restrictedEnvironment"])
                self.assertEqual(report["postgresVariables"], 1)
                process.communicate(b"q", timeout=10)
                self.assertEqual(process.returncode, 0)
                self.stopped(handle)

    def test_child_token_restriction_is_independently_observed(self):
        with self.scope() as root, self.launch(self.binary, ["child", root / "report.json"], "inspect-parent") as process:
            self.assertEqual(json.loads(storage.response(process)), {"parentReady": True})
            with held_process(process.pid) as parent:
                before = token_observation(parent)
                process.stdin.write(b"s"); process.stdin.flush()
                with held_process(self.started(process)) as handle:
                    read_report(root / "report.json")
                    observed = token_observation(handle)
                    self.assertTrue(observed["userOwned"])
                    self.assertTrue(observed["onlyTraversalEnabled"])
                    self.assertTrue(all(value & 0x10 and not value & 6 for value in observed["privilegedGroups"]))
                    self.assertEqual(token_observation(parent), before)
                    self.observations["launcherTokenUnchanged"] = True
                    output, error = process.communicate(b"c", timeout=10)
                    self.assertEqual((process.returncode, json.loads(output), error), (0, {"cancelled": True, "jobEmpty": True}, b""))
                    self.stopped(handle)
                self.stopped(parent)

    def test_cancel_and_drop_stop_all_owned_descendants(self):
        for command in [b"c", b"q"]:
            with self.subTest(command=command), self.scope() as root, self.launch(self.binary, ["tree", root / "report.json"]) as process:
                with held_process(self.started(process)) as handle:
                    report = read_report(root / "report.json")
                    with held_process(report["descendant"]) as descendant:
                        process.communicate(command, timeout=10)
                        self.assertEqual(process.returncode, 0)
                        self.stopped(handle); self.stopped(descendant)

    def test_parent_crash_before_resume_leaves_no_suspended_orphan(self):
        for action in ["exit", "kill"]:
            with self.subTest(action=action), self.scope() as root, self.launch(self.binary, ["child", root / "report.json"], "crash") as process:
                observed = json.loads(storage.response(process))
                self.assertTrue(observed["suspended"])
                with held_process(observed["pid"]) as handle:
                    self.assertFalse((root / "report.json").exists())
                    if action == "kill": process.kill()
                    process.communicate(b"x" if action == "exit" else None, timeout=10)
                    self.assertEqual(process.returncode, 91 if action == "exit" else 1)
                    self.stopped(handle)
                    self.assertFalse((root / "report.json").exists())

    def test_restricted_caller_can_launch_another_owned_restricted_child(self):
        with self.scope() as root, self.launch(self.binary, ["nested", root / "report.json"]) as process:
            with held_process(self.started(process)) as handle:
                report = read_report(root / "report.json")
                nested = read_report(root / "report.nested.json")
                with held_process(report["descendant"]) as middle, held_process(nested["pid"]) as descendant:
                    self.assertTrue(token_observation(descendant)["onlyTraversalEnabled"])
                    process.communicate(b"c", timeout=10)
                    self.assertEqual(process.returncode, 0)
                    for owned in [handle, middle, descendant]: self.stopped(owned)

    def test_unlisted_inheritable_handle_is_not_exposed_to_child(self):
        with self.scope() as root, self.launch(self.binary, ["handle", root / "report.json"], "inheritance") as process:
            with held_process(self.started(process)) as handle:
                report = read_report(root / "report.json")
                self.assertTrue(report["candidateSignalAttempted"])
                process.communicate(b"q", timeout=10)
                self.assertEqual(process.returncode, 0)
                self.stopped(handle)
                self.observations["handleIsolation"] = {"candidateHandleValid": report["candidateHandleValid"],
                    "candidateSignalSucceeded": report["candidateSignalSucceeded"], "originalEventUnsignaled": True}

    def test_exit_status_is_observed_from_the_held_child(self):
        with self.scope() as root, self.launch(self.binary, ["exit-seven", root / "report.json"]) as process:
            self.started(process)
            output, error = process.communicate(b"w", timeout=10)
            self.assertEqual((process.returncode, json.loads(output), error), (0, {"exit": 7, "jobEmpty": True}, b""))
            self.assertTrue((root / "report.json").exists())

    def test_missing_or_relative_executables_are_refused(self):
        with self.scope() as root:
            for application in [root / "missing.exe", Path("relative.exe")]:
                with self.subTest(application=application.name), self.launch(application, []) as process:
                    output, error = process.communicate(timeout=10)
                    self.assertEqual((process.returncode, output, error), (1, b"", b"Local initialization process unavailable\n"))

    def test_long_unicode_explicit_executable_path(self):
        with self.scope() as root:
            directory = Path("\\\\?\\" + str(root))
            for _ in range(8):
                directory /= "synthetic-" + "a" * 30
                directory.mkdir()
            executable = directory / "initialization ñ 数据.exe"
            shutil.copyfile(self.binary, executable)
            self.assertGreater(len(str(executable)), 300)
            with self.launch(executable, ["child", root / "report.json"]) as process:
                with held_process(self.started(process)) as handle:
                    read_report(root / "report.json")
                    with self.assertRaises(PermissionError): executable.rename(directory / "renamed.exe")
                    process.communicate(b"q", timeout=10)
                    self.assertEqual(process.returncode, 0); self.stopped(handle)
            executable.rename(directory / "renamed.exe")

    def test_child_directory_and_library_path_ignore_inherited_overrides(self):
        environment = {**os.environ, "PATH": "C:\\synthetic-untrusted", "SystemRoot": "C:\\synthetic-untrusted", "WINDIR": "C:\\synthetic-untrusted", "COMSPEC": "C:\\synthetic-untrusted\\cmd.exe", "OPENSSL_CONF": "C:\\synthetic-untrusted\\crypto.conf", "OPENSSL_MODULES": "C:\\synthetic-untrusted", "EB_SYNTHETIC_INHERITED": "refuse"}
        kernel = kernel_api()
        expected = []
        for name in ["GetSystemDirectoryW", "GetWindowsDirectoryW"]:
            function = getattr(kernel, name); function.argtypes = [wintypes.LPWSTR, wintypes.UINT]; function.restype = wintypes.UINT
            buffer = ctypes.create_unicode_buffer(32768)
            self.assertGreater(function(buffer, len(buffer)), 0)
            expected.append(buffer.value)
        with self.scope() as root, self.launch(self.binary, ["child", root / "report.json"], environment=environment) as process:
            with held_process(self.started(process)) as handle:
                report = read_report(root / "report.json")
                self.assertEqual({name.upper() for name in report["environmentNames"]}, {"COMSPEC", "PATH", "SYSTEMROOT", "WINDIR", "PG_RESTRICT_EXEC"})
                self.assertEqual(Path(report["commandProcessor"]), Path(expected[0]) / "cmd.exe")
                self.assertEqual(report["path"].casefold(), expected[0].casefold())
                self.assertEqual(report["systemRoot"].casefold(), expected[1].casefold())
                self.assertEqual(report["windowsDirectory"].casefold(), expected[1].casefold())
                self.assertTrue(Path(report["workingDirectory"]).samefile(expected[0]))
                process.communicate(b"q", timeout=10)
                self.assertEqual(process.returncode, 0)
                self.stopped(handle)

    def test_pinned_initdb_version_and_manifest_anchor(self):
        for digest, accepted in [(OPTIONS.manifest_sha256, True), ("0" * 64, False)]:
            result = subprocess.run([str(self.binary), "version", "x86_64-pc-windows-msvc", str(self.resources), digest],
                                    capture_output=True, timeout=45)
            if accepted:
                self.assertEqual((result.returncode, result.stderr), (0, b""))
                lines = [json.loads(line) for line in result.stdout.splitlines()]
                self.assertEqual(len(lines), 2); self.assertTrue(lines[0]["started"])
                self.assertEqual(lines[1], {"exit": 0, "jobEmpty": True})
            else:
                self.assertEqual((result.returncode, result.stdout), (1, b""))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-process-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS, remaining = parser.parse_known_args()
    result = unittest.main(argv=[__file__, *remaining], exit=False, testRunner=storage.NativeTestRunner).result
    if hasattr(WindowsInitializationProcessTests, "owned"):
        receipt = WindowsInitializationProcessTests.verify_cleanup()
        receipt["tests"] = result.counts()
        (ROOT / ".local/database-resource-command-initialization-scopes.log").write_text(json.dumps(receipt) + "\n")
    raise SystemExit(0 if result.wasSuccessful() else 1)
