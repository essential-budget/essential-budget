"""Prove native process exclusion and crash release in owned disposable storage."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import selectors
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def holder(binary, root):
    child = subprocess.Popen([str(binary), str(root)], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        yield child
    finally:
        if child.poll() is None:
            child.kill()
        child.communicate(timeout=10)


def response(child):
    with selectors.DefaultSelector() as selector:
        selector.register(child.stdout, selectors.EVENT_READ)
        if not selector.select(timeout=10):
            raise AssertionError("Native lock acquisition did not finish")
        return child.stdout.readline()


class StorageProcessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "posix":
            raise RuntimeError("Native Windows storage ACL implementation remains unavailable")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
            "--bin", "essential-budget-storage-probe", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        artifacts = [json.loads(line) for line in build.stdout.splitlines()]
        binaries = [Path(item["executable"]) for item in artifacts
                    if item.get("reason") == "compiler-artifact" and item.get("executable")
                    and item.get("target", {}).get("name") == "essential-budget-storage-probe"]
        if len(binaries) != 1:
            raise AssertionError("Native storage fixture executable is ambiguous")
        cls.binary = binaries[0]

    def test_second_process_is_refused_and_clean_release_reuses_the_persistent_inode(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-storage-process-") as directory:
            root = Path(directory).resolve() / "Synthetic budget ñ 数据"
            with holder(self.binary, root) as first:
                self.assertEqual(response(first), b"locked\n")
                lock = root / "supervisor.lock"
                inode = lock.stat().st_ino
                sentinel = root / "financial-sentinel"
                sentinel.write_bytes(b"existing synthetic contents")
                refused = subprocess.run([str(self.binary), str(root)], input=b"q", capture_output=True, timeout=10)
                self.assertEqual(refused.returncode, 1)
                self.assertEqual(refused.stdout, b"")
                self.assertEqual(refused.stderr, b"Local storage already in use\n")
                first.communicate(b"q", timeout=10)
                self.assertEqual(first.returncode, 0)
            with holder(self.binary, root) as second:
                self.assertEqual(response(second), b"locked\n")
                self.assertEqual(lock.stat().st_ino, inode)
                self.assertEqual(sentinel.read_bytes(), b"existing synthetic contents")
                second.communicate(b"q", timeout=10)
                self.assertEqual(second.returncode, 0)

    def test_forced_process_exit_releases_the_lock_without_pid_cleanup_or_data_replacement(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-storage-crash-") as directory:
            root = Path(directory).resolve() / "budget"
            with holder(self.binary, root) as first:
                self.assertEqual(response(first), b"locked\n")
                lock = root / "supervisor.lock"
                inode = lock.stat().st_ino
                lock.write_bytes(b"stale synthetic PID text")
                sentinel = root / "financial-sentinel"
                sentinel.write_bytes(b"acknowledged synthetic contents")
                first.kill()
                first.wait(timeout=10)
                self.assertLess(first.returncode, 0)
            with holder(self.binary, root) as second:
                self.assertEqual(response(second), b"locked\n")
                self.assertEqual(lock.stat().st_ino, inode)
                self.assertEqual(lock.read_bytes(), b"stale synthetic PID text")
                self.assertEqual(sentinel.read_bytes(), b"acknowledged synthetic contents")
                second.communicate(b"q", timeout=10)
                self.assertEqual(second.returncode, 0)

    def test_concurrent_first_launches_elect_exactly_one_lock_owner(self):
        from contextlib import ExitStack
        # Exercise enough simultaneous creations to retain the observed macOS
        # first-create race. This repeats the test, never the production operation.
        for attempt in range(32):
            with self.subTest(attempt=attempt):
                with tempfile.TemporaryDirectory(prefix="essential-budget-storage-race-") as directory:
                    root = Path(directory).resolve() / "budget"
                    with ExitStack() as stack:
                        children = [stack.enter_context(holder(self.binary, root)) for _ in range(8)]
                        acquired = [child for child in children if response(child) == b"locked\n"]
                        self.assertEqual(len(acquired), 1)
                        for child in children:
                            if child in acquired:
                                child.communicate(b"q", timeout=10)
                                self.assertEqual(child.returncode, 0)
                            else:
                                output, error = child.communicate(timeout=10)
                                self.assertEqual(child.returncode, 1)
                                self.assertEqual(output, b"")
                                self.assertEqual(error, b"Local storage already in use\n")
                        self.assertEqual(sorted(path.name for path in root.iterdir()), ["supervisor.lock"])

    def test_error_unwind_releases_the_held_lock(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-storage-error-") as directory:
            root = Path(directory).resolve() / "budget"
            with holder(self.binary, root) as first:
                self.assertEqual(response(first), b"locked\n")
                _, error = first.communicate(b"x", timeout=10)
                self.assertEqual(first.returncode, 1)
                self.assertEqual(error, b"Invalid fixture release\n")
            with holder(self.binary, root) as second:
                self.assertEqual(response(second), b"locked\n")
                second.communicate(b"q", timeout=10)
                self.assertEqual(second.returncode, 0)


if __name__ == "__main__":
    unittest.main()
