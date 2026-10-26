"""Opt-in Windows process identity checks using freshly owned native children."""

import argparse
from contextlib import contextmanager
import ctypes
from ctypes import wintypes
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None
spec = importlib.util.spec_from_file_location("process_storage_fixture", Path(__file__).with_name("check-windows-storage.py"))
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


def creation_time(pid):
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE, *([ctypes.POINTER(wintypes.FILETIME)] * 4)]
    kernel.GetProcessTimes.restype = wintypes.BOOL
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    handle = kernel.OpenProcess(0x1000 | 0x100000, False, pid)
    if not handle:
        raise AssertionError("Independent process handle unavailable")
    try:
        values = [wintypes.FILETIME() for _ in range(4)]
        if not kernel.GetProcessTimes(handle, *(ctypes.byref(value) for value in values)):
            raise AssertionError("Independent creation observation unavailable")
        if kernel.WaitForSingleObject(handle, 0) != 258:
            raise AssertionError("Expected fixture process is not alive")
        return (values[0].dwHighDateTime << 32) | values[0].dwLowDateTime
    finally:
        if not kernel.CloseHandle(handle):
            raise AssertionError("Independent process handle cleanup failed")


@contextmanager
def child(binary):
    # Supply lpApplicationName explicitly: command-line executable discovery is
    # limited to MAX_PATH even when the file uses an extended-length path.
    process = subprocess.Popen([str(binary), "child"], executable=str(binary), stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        if storage.response(process) != b'{"child":true}\n':
            raise AssertionError("Native fixture child did not start")
        yield process
    finally:
        if process.poll() is None:
            process.kill()
        process.communicate(timeout=10)


@contextmanager
def observation(binary, pid, expected):
    process = subprocess.Popen([str(binary), "hold", str(pid), str(expected)], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        yield process
    finally:
        if process.poll() is None:
            process.kill()
        process.communicate(timeout=10)


class WindowsProcessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt":
            raise RuntimeError("Actual Windows process execution is required")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
            "--bin", "essential-budget-process-probe", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        binaries = [Path(item["executable"]) for item in map(json.loads, build.stdout.splitlines())
                    if item.get("reason") == "compiler-artifact" and item.get("executable")
                    and item.get("target", {}).get("name") == "essential-budget-process-probe"]
        if len(binaries) != 1:
            raise AssertionError("Process fixture executable is ambiguous")
        cls.binary = binaries[0]

    def invoke(self, pid, expected=None, operation="once"):
        return subprocess.run([str(self.binary), operation, str(pid), str(expected or self.binary)],
                              capture_output=True, timeout=15)

    def accepted(self, result, pid):
        self.assertEqual((result.returncode, result.stderr), (0, b""))
        value = json.loads(result.stdout)
        self.assertEqual(value, {"verified": True, "pid": pid, "creation": creation_time(pid)})
        self.assertGreater(value["creation"], 0)
        return value

    def refused(self, result):
        self.assertEqual((result.returncode, result.stdout, result.stderr),
                         (1, b"", b"Local database process unavailable\n"))

    def test_live_child_matches_independent_creation_time(self):
        with child(self.binary) as process:
            first = self.accepted(self.invoke(process.pid), process.pid)
            self.assertEqual(self.accepted(self.invoke(process.pid), process.pid), first)

    def test_identical_bytes_at_another_file_are_not_the_executing_image(self):
        with storage.fixture() as root, child(self.binary) as process:
            copy = root / "identical-copy.exe"
            shutil.copyfile(self.binary, copy)
            self.assertEqual(copy.read_bytes(), self.binary.read_bytes())
            self.refused(self.invoke(process.pid, copy))
            self.accepted(self.invoke(process.pid), process.pid)

    def test_unicode_and_long_image_paths_preserve_native_identity(self):
        with storage.fixture() as parent:
            root = Path("\\\\?\\" + str(parent))
            for _ in range(8):
                root = root / ("imagen espa\u00f1ola \u6570\u636e " + "x" * 24)
                root.mkdir()
            binary = root / "process-fixture.exe"
            self.assertGreater(len(str(binary)), 260)
            shutil.copyfile(self.binary, binary)
            with child(binary) as process:
                self.accepted(self.invoke(process.pid, binary), process.pid)

    def test_dead_pid_and_invalid_pid_are_refused(self):
        with child(self.binary) as process:
            pid = process.pid
            process.communicate(b"q", timeout=10)
            self.assertEqual(process.returncode, 0)
            self.refused(self.invoke(pid))
        self.refused(self.invoke(0))

    def test_held_process_handle_detects_exit_without_reopening_pid(self):
        with child(self.binary) as process, observation(self.binary, process.pid, self.binary) as owner:
            value = json.loads(storage.response(owner))
            self.assertEqual(value["creation"], creation_time(process.pid))
            process.communicate(b"q", timeout=10)
            self.assertEqual(process.returncode, 0)
            output, error = owner.communicate(b"v", timeout=10)
            self.assertEqual((owner.returncode, output, error),
                             (1, b"", b"Local database process unavailable\n"))

    def test_multiple_owners_release_without_stopping_the_child(self):
        with child(self.binary) as process:
            with observation(self.binary, process.pid, self.binary) as first, observation(self.binary, process.pid, self.binary) as second:
                self.assertEqual(json.loads(storage.response(first)), json.loads(storage.response(second)))
                first.kill()
                first.communicate(timeout=10)
                self.assertIsNone(process.poll())
                output, error = second.communicate(b"v", timeout=10)
                self.assertEqual((second.returncode, error, json.loads(output)), (0, b"", {"released": True}))
                self.accepted(self.invoke(process.pid), process.pid)

    def test_repeated_observations_release_all_native_handles(self):
        with child(self.binary) as process:
            self.accepted(self.invoke(process.pid, operation="repeat"), process.pid)

    def test_held_image_cannot_be_replaced_or_modified(self):
        with storage.fixture() as root:
            binary = root / "pinned-image.exe"
            shutil.copyfile(self.binary, binary)
            with child(binary) as process, observation(self.binary, process.pid, binary) as owner:
                self.assertTrue(json.loads(storage.response(owner))["verified"])
                with self.assertRaises(PermissionError):
                    binary.unlink()
                with self.assertRaises(PermissionError):
                    with binary.open("r+b"):
                        pass
                output, error = owner.communicate(b"q", timeout=10)
                self.assertEqual((owner.returncode, error, json.loads(output)), (0, b"", {"released": True}))
            binary.unlink()
            self.assertFalse(binary.exists())

    def test_foreign_user_with_the_same_executable_is_refused(self):
        if OPTIONS is None or OPTIONS.foreign_pid is None:
            self.skipTest("Requires a separately owned foreign-user fixture process")
        creation_time(OPTIONS.foreign_pid)
        self.assertIsNotNone(OPTIONS.foreign_image)
        self.refused(self.invoke(OPTIONS.foreign_pid, OPTIONS.foreign_image))
        creation_time(OPTIONS.foreign_pid)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-process-validation", action="store_true", required=True)
    parser.add_argument("--foreign-pid", type=int)
    parser.add_argument("--foreign-image", type=Path)
    OPTIONS = parser.parse_args()
    unittest.main(argv=[__file__], verbosity=2, testRunner=storage.NativeTestRunner)
