"""Opt-in Linux credentials on a separately owned session bus and synthetic keyring."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import selectors
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[1]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = load("shared_native_credentials", "check-local-secrets.py")
results = load("complete_linux_credentials", "native-test-results.py")
isolation = load("owned_linux_session", "run-linux-secrets.py")


def line(process, expected):
    with selectors.DefaultSelector() as selector:
        selector.register(process.stdout, selectors.EVENT_READ)
        if not selector.select(timeout=5) or process.stdout.readline() != expected:
            raise AssertionError("Owned native fault service observation failed")


def fault_case(mode, binary, service):
    """Runs only inside a newly created disposable session bus; never creates items."""
    fake = subprocess.Popen([str(service), "denied" if mode == "denied" else "stalled"],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    child = None
    try:
        line(fake, b"ready\n")
        operation = "runtime-cancel-read" if mode == "worker" else "cancel-read" if mode == "cancel" else "read"
        started = time.monotonic()
        child = subprocess.Popen([str(binary), operation, str(uuid.uuid4()), "supervisor"],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        line(fake, b"request-observed\n")
        if mode == "loss":
            fake.kill()
            fake.wait(timeout=5)
        output, error = child.communicate(input=b"cancel\n" if mode in ("cancel", "worker") else b"",
                                          timeout=35 if mode == "deadline" else 5)
        elapsed = time.monotonic() - started
        if mode == "worker":
            assert (child.returncode, json.loads(output), error) == (0, {"cancelled": True, "workerJoined": True}, b"")
            assert elapsed < 3
        elif mode == "cancel":
            result = json.loads(output)
            assert child.returncode == 0 and error == b"" and result["cancelled"] is True
            assert result["observerJoined"] is True and elapsed < 3
        else:
            expected = b"Denied\n" if mode == "denied" else b"Unavailable\n"
            assert (child.returncode, output, error) == (1, b"", expected)
            if mode == "deadline":
                # GDBus may reach its default request timeout before the 30-second owner deadline.
                assert 20 <= elapsed < 35
        print(json.dumps({"mode": mode, "requestObserved": True, "passed": True}))
    finally:
        for process in [child, fake]:
            if process is not None:
                if process.poll() is None:
                    process.kill()
                process.communicate(timeout=5)


class LinuxSecretTests(common.LocalKeychainTests):
    @classmethod
    def setUpClass(cls):
        if sys.platform != "linux":
            raise RuntimeError("Actual Linux execution is required")
        super().setUpClass()
        cls.coordination = Path(os.environ["EB_SECRET_FIXTURE_COORDINATION"])
        cls.service = cls.coordination.parent / "fault-service"
        flags = subprocess.check_output(["pkg-config", "--cflags", "--libs", "gio-2.0"], text=True).split()
        subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
                        str(ROOT / "packages/native-probe/linux-secret-service.c"), *flags,
                        "-o", str(cls.service)], check=True, timeout=60)
        observed = subprocess.run(["gdbus", "call", "--session", "--dest", "org.freedesktop.DBus",
                                   "--object-path", "/org/freedesktop/DBus", "--method",
                                   "org.freedesktop.DBus.NameHasOwner", "org.freedesktop.secrets"],
                                  capture_output=True, check=True, timeout=5)
        if observed.stdout.strip() != b"(false,)" or observed.stderr:
            raise RuntimeError("Refusing an existing credential service")
        cls.daemon = None
        cls.daemon_output = None
        cls.sequence = 0
        cls.scope = uuid.uuid4().hex
        cls.passphrase = uuid.uuid4().hex.encode()
        cls.addClassCleanup(cls.stop_daemon)
        cls.start_daemon()

    @classmethod
    def start_daemon(cls):
        if cls.daemon is not None:
            raise RuntimeError("An owned credential daemon is already present")
        cls.sequence += 1
        cls.daemon_output = (ROOT / f".local/database-baseline/linux-keyring-{cls.scope}-{cls.sequence:03d}.log").open("xb")
        cls.daemon = subprocess.Popen(["gnome-keyring-daemon", "--foreground", "--components=secrets", "--unlock"],
                                      stdin=subprocess.PIPE, stdout=cls.daemon_output, stderr=subprocess.STDOUT)
        cls.daemon.stdin.write(cls.passphrase)
        cls.daemon.stdin.close()
        subprocess.run(["gdbus", "wait", "--session", "--timeout", "10", "org.freedesktop.secrets"],
                       check=True, timeout=15, capture_output=True)
        if cls.daemon.poll() is not None:
            raise RuntimeError("Owned credential daemon stopped during startup")

    @classmethod
    def stop_daemon(cls):
        try:
            if cls.daemon is not None:
                if cls.daemon.poll() is None:
                    cls.daemon.terminate()
                try:
                    code = cls.daemon.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    cls.daemon.kill()
                    cls.daemon.wait(timeout=5)
                    raise
                if code not in (0, -15):
                    raise RuntimeError("Owned credential daemon exit was unexpected")
        finally:
            cls.daemon = None
            if cls.daemon_output is not None:
                cls.daemon_output.close()
                cls.daemon_output = None

    def test_daemon_restart_and_actual_collection_lock_preserve_credentials(self):
        installation = self.own()
        fingerprint = self.success("create", installation)["fingerprint"]
        self.stop_daemon()
        self.start_daemon()
        self.assertEqual(self.success("read", installation), {"fingerprint": fingerprint})
        try:
            self.assertEqual(self.success("lock-collection", installation), {"locked": True})
            self.assertEqual(self.invoke("read", installation), (1, b"", b"InteractionRequired\n"))
            self.assertEqual(self.invoke("create", installation), (1, b"", b"AlreadyExists\n"))
            self.assertEqual(self.invoke("delete", installation), (1, b"", b"InteractionRequired\n"))
        finally:
            self.stop_daemon()
            self.start_daemon()
        self.assertEqual(self.success("read", installation), {"fingerprint": fingerprint})

    def test_duplicate_native_items_are_observed_and_preserved(self):
        installation = self.own()
        self.addCleanup(self.success, "cleanup-fixture-items", installation)
        self.assertEqual(self.success("duplicate", installation), {"duplicatesPresent": True})
        self.assertEqual(self.invoke("read", installation), (1, b"", b"Unavailable\n"))
        self.assertEqual(self.invoke("create", installation), (1, b"", b"AlreadyExists\n"))
        self.assertEqual(self.invoke("delete", installation), (1, b"", b"Unavailable\n"))
        self.assertEqual(self.invoke("read", installation), (1, b"", b"Unavailable\n"))

    def test_normalized_storage_metadata_retains_native_value_refusals(self):
        installation = self.own()
        self.assertEqual(self.success("alternate-content-type", installation), {"alternateContentTypeRequested": True})
        self.assertEqual(self.success("observe-content-type", installation), {"contentType": "text/plain"})
        expected = {"fingerprint": hashlib.sha256(b"a" * 64).hexdigest()}
        self.assertEqual(self.success("read", installation), expected)
        self.assertEqual(self.success("native-value-controls", installation),
                         {"invalidNativeValuesRefused": 5, "validNativeValueAccepted": True})
        self.assertEqual(self.invoke("create", installation), (1, b"", b"AlreadyExists\n"))
        self.assertEqual(self.success("read", installation), expected)

    def test_busy_unix_coordination_is_bounded_and_owner_only(self):
        import fcntl
        installation = self.own()
        self.assertEqual(self.coordination.stat().st_mode & 0o777, 0o700)
        lock = self.coordination / "supervisor.lock"
        self.assertEqual(lock.stat().st_mode & 0o777, 0o600)
        with lock.open("r+b") as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            started = time.monotonic()
            self.assertEqual(self.invoke("read", installation), (1, b"", b"Unavailable\n"))
            self.assertGreater(time.monotonic() - started, 2)
            self.assertLess(time.monotonic() - started, 5)
        self.assertEqual(self.success("read", installation), {"missing": True})

    def test_unsafe_coordination_is_refused_without_repair_or_credential_mutation(self):
        installation = self.own()
        with tempfile.TemporaryDirectory(dir=self.coordination.parent, prefix="guarded-coordination-") as directory:
            root = Path(directory)
            foreign = root / "foreign"
            foreign.mkdir(mode=0o700)
            link = root / "link"
            link.symlink_to(foreign, target_is_directory=True)
            unsafe = root / "unsafe"
            unsafe.mkdir(mode=0o755)
            unsafe.chmod(0o755)
            for candidate in (link, unsafe):
                environment = {**os.environ, "EB_SECRET_FIXTURE_COORDINATION": str(candidate)}
                self.assertEqual(self.invoke("create", installation, environment=environment), (1, b"", b"Unavailable\n"))
            self.assertEqual(list(foreign.iterdir()), [])
            self.assertEqual(unsafe.stat().st_mode & 0o777, 0o755)
        self.assertEqual(self.success("read", installation), {"missing": True})

    def test_cancelled_entry_never_creates_coordination_or_credentials(self):
        installation = self.own()
        candidate = self.coordination.parent / ("cancelled-" + uuid.uuid4().hex)
        environment = {**os.environ, "EB_SECRET_FIXTURE_COORDINATION": str(candidate)}
        self.assertEqual(self.invoke("cancelled-read", installation, environment=environment), (1, b"", b"Unavailable\n"))
        self.assertFalse(candidate.exists())
        self.assertEqual(self.success("read", installation), {"missing": True})

    def test_stalled_native_calls_cancel_join_and_classify_denial_or_loss(self):
        for mode in ("cancel", "worker", "denied", "loss", "deadline"):
            with self.subTest(mode=mode):
                result = subprocess.run(["dbus-run-session", "--", sys.executable, __file__,
                                         "--fault-case", mode, "--binary", str(self.binary),
                                         "--service", str(self.service)],
                                        capture_output=True, timeout=45)
                self.assertEqual((result.returncode, result.stderr), (0, b""))
                self.assertEqual(json.loads(result.stdout), {"mode": mode, "requestObserved": True, "passed": True})

    def test_owned_command_failure_preserves_session_until_verified_cleanup(self):
        with tempfile.TemporaryDirectory(dir=self.coordination.parent, prefix="session-retention-") as directory:
            observation = Path(directory) / "observed.json"
            command = [sys.executable, "-c",
                       "import os,json,sys;from pathlib import Path;"
                       "scope=Path(os.environ['XDG_DATA_HOME']).parent;"
                       "(scope/'synthetic-retention-control').write_text('owned synthetic control');"
                       "Path(sys.argv[1]).write_text(json.dumps({'scope':str(scope),'identity':json.loads((scope/'owned-session.json').read_text())}));"
                       "raise SystemExit(int(sys.argv[2]))", str(observation)]
            self.assertEqual(isolation.run([*command, "7"]), 7)
            observed = json.loads(observation.read_text())
            scope = Path(observed["scope"])
            marker = scope / "owned-session.json"
            self.assertFalse(scope.is_symlink())
            self.assertEqual(scope.stat().st_uid, os.getuid())
            self.assertEqual(scope.stat().st_mode & 0o777, 0o700)
            self.assertEqual(json.loads(marker.read_text()), observed["identity"])
            self.assertEqual((scope / "synthetic-retention-control").read_text(), "owned synthetic control")
            pointer = ROOT / ".local/database-baseline" / ("retained-linux-session-" + observed["identity"]["owner"] + ".json")
            self.assertEqual(json.loads(pointer.read_text()), {**observed, "nativeCleanupRequired": True})
            # This exact owned command starts only Python; no database or keyring
            # daemon was started. Retain the pointer while verifying its cleanup.
            shutil.rmtree(scope)
            self.assertFalse(scope.exists())
            pointer.with_suffix(".cleanup.json").write_text(json.dumps({"verified": True, "syntheticProcessOnly": True}) + "\n")
            self.assertEqual(isolation.run([*command, "0"]), 0)
            self.assertFalse(Path(json.loads(observation.read_text())["scope"]).exists())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-isolated-linux-secret-service", action="store_true")
    parser.add_argument("--fault-case", choices=("cancel", "worker", "denied", "loss", "deadline"))
    parser.add_argument("--binary", type=Path)
    parser.add_argument("--service", type=Path)
    args = parser.parse_args()
    if args.fault_case:
        if os.environ.get("EB_LINUX_SECRET_FIXTURE") != "1" or not args.binary or not args.service:
            raise SystemExit("An owned isolated Linux fixture is required")
        fault_case(args.fault_case, args.binary, args.service)
    else:
        if not args.allow_isolated_linux_secret_service:
            raise SystemExit("Explicit isolated Linux credential validation is required")
        windows_only = {"test_busy_coordination_is_bounded_and_releases_after_process_exit",
                        "test_profile_environment_cannot_select_another_coordination_namespace"}
        names = [name for name in unittest.defaultTestLoader.getTestCaseNames(LinuxSecretTests) if name not in windows_only]
        suite = unittest.TestSuite(LinuxSecretTests(name) for name in names)
        result = results.NativeTestRunner(verbosity=2).run(suite)
        receipt = ROOT / f".local/database-baseline/linux-secrets-result-{uuid.uuid4().hex}.json"
        receipt.parent.mkdir(parents=True, exist_ok=True)
        with receipt.open("x") as output:
            output.write(json.dumps({"status": "passed" if result.wasSuccessful() else "failed", **result.counts()}, indent=2) + "\n")
        print("Linux credential receipt: " + receipt.relative_to(ROOT).as_posix(), flush=True)
        raise SystemExit(0 if result.wasSuccessful() else 1)
