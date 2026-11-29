"""Prove native process exclusion and crash release in owned disposable storage."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import selectors
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def holder(binary, root, *arguments):
    child = subprocess.Popen([str(binary), str(root), *arguments], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        yield child
    finally:
        if child.poll() is None:
            child.kill()
        child.communicate(timeout=10)


@contextmanager
def socket_namespace():
    name = "eb-pg-" + secrets.token_hex(16)
    namespace = Path("/tmp").resolve() / name
    if namespace.exists() or namespace.is_symlink():
        raise AssertionError("Fresh synthetic socket namespace already exists")
    receipts = ROOT / ".local/database-baseline"
    receipts.mkdir(parents=True, exist_ok=True)
    descriptor, ledger = tempfile.mkstemp(prefix="socket-owned-", suffix=".json", dir=receipts)
    with os.fdopen(descriptor, "w") as output:
        json.dump({"namespace": name, "purpose": "synthetic socket process fixture"}, output)
        output.flush()
        os.fsync(output.fileno())
    parent = os.open(receipts, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(parent)
    finally:
        os.close(parent)
    try:
        yield namespace, name
    finally:
        # These cases start only owned holder processes and synthetic sockets,
        # never PostgreSQL. All children/listeners close before this exact cleanup.
        if namespace.exists():
            metadata = namespace.lstat()
            if metadata.st_uid != os.geteuid() or namespace.is_symlink():
                raise AssertionError("Owned socket fixture identity changed")
            shutil.rmtree(namespace)
        if namespace.exists() or namespace.is_symlink():
            raise AssertionError("Owned socket fixture remains after cleanup")
        print("Owned socket namespace absent: " + name, flush=True)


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
            raise RuntimeError("Unix storage process cases require a POSIX system")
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

    def test_socket_survives_holder_crash_and_reopens_its_original_lock(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-socket-crash-") as directory:
            with socket_namespace() as (namespace, name):
                root = Path(directory).resolve() / "budget"
                with holder(self.binary, root, "socket-create", name) as first:
                    self.assertEqual(response(first), b"locked\n")
                    lock = namespace / "socket/supervisor.lock"
                    inode = lock.stat().st_ino
                    lock.write_bytes(b"stale synthetic PID text")
                    path = namespace / "socket/.s.PGSQL.5432"
                    with socket.socket(socket.AF_UNIX) as listener:
                        listener.bind(str(path))
                        listener.listen(1)
                        listener.settimeout(5)
                        first.kill()
                        first.wait(timeout=10)
                        self.assertLess(first.returncode, 0)
                        with socket.socket(socket.AF_UNIX) as client:
                            client.connect(str(path))
                            accepted, _ = listener.accept()
                            accepted.close()
                        with holder(self.binary, root, "socket-reopen", name) as second:
                            self.assertEqual(response(second), b"locked\n")
                            self.assertEqual(lock.stat().st_ino, inode)
                            self.assertEqual(lock.read_bytes(), b"stale synthetic PID text")
                            self.assertTrue(path.exists())
                            second.communicate(b"q", timeout=10)
                            self.assertEqual(second.returncode, 0)
                    self.assertTrue(path.exists())

    def test_concurrent_socket_creation_has_one_owner_and_never_adopts_a_collision(self):
        from contextlib import ExitStack
        with tempfile.TemporaryDirectory(prefix="essential-budget-socket-race-") as directory:
            with socket_namespace() as (namespace, name):
                with ExitStack() as stack:
                    # Different durable leases isolate the socket creation race.
                    roots = [Path(directory).resolve() / f"budget-{index}" for index in range(8)]
                    children = [stack.enter_context(holder(self.binary, root, "socket-create", name))
                                for root in roots]
                    acquired = [child for child in children if response(child) == b"locked\n"]
                    self.assertEqual(len(acquired), 1)
                    for child in children:
                        if child in acquired:
                            child.communicate(b"q", timeout=10)
                            self.assertEqual(child.returncode, 0)
                        else:
                            output, error = child.communicate(timeout=10)
                            self.assertEqual((child.returncode, output, error),
                                             (1, b"", b"Local socket namespace already exists\n"))
                self.assertTrue((namespace / "socket/supervisor.lock").is_file())

    def test_reopen_does_not_replace_a_missing_socket_lock_or_namespace(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-socket-missing-") as directory:
            with socket_namespace() as (namespace, name):
                root = Path(directory).resolve() / "budget"
                result = subprocess.run([str(self.binary), str(root), "socket-reopen", name],
                                        input=b"q", capture_output=True, timeout=10)
                self.assertEqual(result.returncode, 1)
                self.assertFalse(namespace.exists())
                with holder(self.binary, root, "socket-create", name) as first:
                    self.assertEqual(response(first), b"locked\n")
                    first.communicate(b"q", timeout=10)
                    self.assertEqual(first.returncode, 0)
                lock = namespace / "socket/supervisor.lock"
                lock.unlink()  # Only this test's released synthetic lock.
                result = subprocess.run([str(self.binary), str(root), "socket-reopen", name],
                                        input=b"q", capture_output=True, timeout=10)
                self.assertEqual(result.returncode, 1)
                self.assertFalse(lock.exists())

    def test_committed_installation_survives_process_death_with_unchanged_scope(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-state-committed-") as directory:
            root = Path(directory).resolve() / "budget"
            identity = "019eea3b-04f0-7000-8000-000000000001"
            name = "eb-pg-" + secrets.token_hex(16)
            with holder(self.binary, root, "installation-write", identity, name) as first:
                self.assertEqual(response(first), b"locked\n")
                before = (root / "installation.json").read_bytes()
                first.kill()
                first.wait(timeout=10)
            result = subprocess.run([str(self.binary), str(root), "installation-read", identity, name],
                                    input=b"q", capture_output=True, timeout=10)
            self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"locked\n", b""))
            self.assertEqual((root / "installation.json").read_bytes(), before)
            self.assertFalse((root / "installation.pending").exists())

    def test_interrupted_installation_publication_recovers_the_exact_staged_record(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-state-pending-") as directory:
            root = Path(directory).resolve() / "budget"
            identity = "019eea3b-04f0-7000-8000-000000000001"
            name = "eb-pg-" + secrets.token_hex(16)
            with holder(self.binary, root, "installation-stage", identity, name) as first:
                self.assertEqual(response(first), b"locked\n")
                before = (root / "installation.pending").read_bytes()
                self.assertFalse((root / "installation.json").exists())
                first.kill()
                first.wait(timeout=10)
            result = subprocess.run([str(self.binary), str(root), "installation-recover", identity, name],
                                    input=b"q", capture_output=True, timeout=10)
            self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"locked\n", b""))
            self.assertEqual((root / "installation.json").read_bytes(), before)
            self.assertFalse((root / "installation.pending").exists())

    def test_file_size_write_failure_never_acknowledges_or_replaces_partial_state(self):
        import resource

        def limit_file_size():
            resource.setrlimit(resource.RLIMIT_FSIZE, (64, 64))

        with tempfile.TemporaryDirectory(prefix="essential-budget-state-write-limit-") as directory:
            root = Path(directory).resolve() / "budget"
            identity = "019eea3b-04f0-7000-8000-000000000001"
            name = "eb-pg-" + secrets.token_hex(16)
            result = subprocess.run([str(self.binary), str(root), "installation-write", identity, name],
                                    input=b"q", capture_output=True, timeout=10, preexec_fn=limit_file_size)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b"")
            self.assertFalse((root / "installation.json").exists())
            pending = root / "installation.pending"
            before = pending.read_bytes()
            self.assertLessEqual(len(before), 64)
            result = subprocess.run([str(self.binary), str(root), "installation-recover", identity, name],
                                    input=b"q", capture_output=True, timeout=10)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, b"")
            self.assertEqual(pending.read_bytes(), before)
            self.assertFalse((root / "installation.json").exists())


# Windows runs its own storage cases (03.3): ACLs, process exclusion, crash and error
# release, concurrent creation and installation records, each on actual Win32 handles.
# Its PostgreSQL listens on loopback TCP with no socket directory, so the Unix socket
# namespace cases above have no Windows form.
WINDOWS_CASES = ("check-windows-storage.py", "check-windows-installation.py")


def run_platform_cases(name=os.name, run=subprocess.run, unix=unittest.main):
    if name == "posix":
        unix()
        return 0
    if name != "nt":
        raise SystemExit("Local storage cases have no form for this platform: " + name)
    codes = [run([sys.executable, str(Path(__file__).with_name(script))], cwd=ROOT).returncode
             for script in WINDOWS_CASES]
    failed = [script for script, code in zip(WINDOWS_CASES, codes) if code != 0]
    if failed:
        raise SystemExit("Windows storage cases failed: " + ", ".join(failed))
    return 0


if __name__ == "__main__":
    run_platform_cases()
