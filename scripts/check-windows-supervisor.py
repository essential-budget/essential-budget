"""Opt-in durable Windows lifecycle with real profile-scoped credentials."""
from contextlib import contextmanager, ExitStack
import ctypes
from ctypes import wintypes
import argparse
import errno
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import queue
import secrets
import subprocess
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None
spec = importlib.util.spec_from_file_location("supervisor_server", Path(__file__).with_name("check-windows-server.py"))
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class Driver:
    def __init__(self, arguments):
        self.child = subprocess.Popen(arguments, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE,
                                      env={k: v for k, v in os.environ.items() if not k.upper().startswith("PG")})
        self.events = queue.Queue()
        self.output = []

        def read():
            for line in self.child.stdout:
                self.output.append(line)
                try:
                    self.events.put(json.loads(line))
                except (ValueError, UnicodeError):
                    self.events.put({"invalidOutput": True})
            self.events.put({"exit": True})
        self.reader = threading.Thread(target=read, daemon=True)
        self.reader.start()

    def until(self, field):
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            event = self.events.get(timeout=max(.1, deadline - time.monotonic()))
            if field in event:
                return event
            if "exit" in event:
                # Pipe EOF can precede process exit on Windows. Confirm exit
                # before failure cleanup considers sending another command.
                self.child.wait(timeout=10)
                raise AssertionError("Supervisor response unavailable")
            if "invalidOutput" in event:
                raise AssertionError("Supervisor response unavailable")
        raise AssertionError("Supervisor fixture deadline exceeded")

    def command(self, value):
        self.child.stdin.write(value)
        self.child.stdin.flush()

    def finish(self, command=b"cq"):
        if self.child.poll() is None and command:
            try:
                self.command(command)
            except OSError as error:
                if error.errno not in (errno.EPIPE, errno.EINVAL):
                    raise
                # A closed native pipe is tolerable only after independent
                # confirmation that the child exited within the normal bound.
                self.child.wait(timeout=75)
        self.child.wait(timeout=75)
        self.reader.join(timeout=2)
        if self.reader.is_alive():
            raise AssertionError("Supervisor output reader remains")
        return self.child.returncode, self.child.stderr.read()


class WindowsSupervisorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt" or OPTIONS.resources is None or not OPTIONS.manifest_sha256:
            raise RuntimeError("Actual Windows, authenticated profile and pinned resources are required")
        server.locations.WindowsLocationTests.setUpClass()
        cls.fixture = server.locations.WindowsLocationTests()
        names = ["essential-budget-windows-supervisor-probe", "essential-budget-server-probe", "essential-budget-process-probe"]
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools,local-baseline",
            *[arg for name in names for arg in ["--bin", name]], "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        binaries = {v["target"]["name"]: Path(v["executable"]) for v in map(json.loads, build.stdout.splitlines())
                    if v.get("reason") == "compiler-artifact" and v.get("executable")}
        if set(binaries) != set(names):
            raise AssertionError("Supervisor binary is ambiguous")
        cls.binary = binaries[names[0]]
        cls.restart_binary = binaries[names[1]]
        cls.process_binary = binaries[names[2]]
        cls.resources = OPTIONS.resources.resolve(strict=True)
        cls.observations = []
        cls.guard = server.WindowsServerTests()
        cls.guard.observations = cls.observations
        cls.guard.owned_processes = []

    def arguments(self, scope, operation):
        original, fallback, parent, token = scope
        return [str(self.binary), str(original), str(fallback), str(self.resources),
                OPTIONS.manifest_sha256, operation, str(parent), token]

    def selected(self, scope):
        original, fallback, _, _ = scope
        return self.fixture.fallback.installation(fallback) if len(str(original)) > 300 else original

    @contextmanager
    def scope(self, kind="unicode"):
        with self.fixture.scope(kind) as (original, fallback, parent):
            token = secrets.token_hex(24)
            (parent / "owned-fixture").write_text(token)
            scope = original, fallback, parent, token
            try:
                yield scope
            finally:
                self.assertEqual((parent / "owned-fixture").read_text(), token)
                result = subprocess.run(self.arguments(scope, "cleanup-credentials"),
                                        capture_output=True, timeout=30)
                self.assertEqual((result.returncode, result.stderr), (0, b""))
                self.assertEqual(json.loads(result.stdout), {"ownedCredentialsAbsent": True})
                self.observations.append({"ownedCredentialsAbsent": True})

    @contextmanager
    def driver(self, scope, operation="start"):
        driver = Driver(self.arguments(scope, operation))
        try:
            yield driver
        finally:
            if driver.child.poll() is None:
                code, error = driver.finish()
                self.assertIn(code, [0, 1])
                self.assertIn(error, [b"", b"Local startup cancelled\n"])
            else:
                driver.finish(b"")

    @contextmanager
    def running(self, scope, operation="start"):
        with self.driver(scope, operation) as driver:
            ready = driver.until("ready")
            self.assertTrue(ready["ready"])
            self.assertTrue(Path(ready["directory"]).samefile(self.selected(scope)))
            with self.guard.held(ready["pid"], ready["resources"], ready["data"]) as handle:
                try:
                    yield driver, ready, handle
                finally:
                    if driver.child.poll() is None:
                        self.assertEqual(driver.finish(b"q"), (0, b""))

    def own_record(self, path):
        observed = json.loads(server.storage.powershell(r"""
$ErrorActionPreference='Stop';$v=[Console]::In.ReadToEnd()|ConvertFrom-Json
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$a=[IO.File]::GetAccessControl($v.path)
$a.SetOwner($sid)
[IO.File]::SetAccessControl($v.path,$a)
$a=[IO.File]::GetAccessControl($v.path)
@{ownerAfterMatched=($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq $sid.Value);inherited=(-not $a.AreAccessRulesProtected)}|ConvertTo-Json -Compress
""", {"path": str(path)}))
        self.assertEqual(observed, {"ownerAfterMatched": True, "inherited": True})
        self.observations.append({"recordOwnerVerified": True})

    def record(self, scope):
        return self.selected(scope) / "installation.json"

    def refuse(self, scope, expected=None, operation="start"):
        with self.driver(scope, operation) as driver:
            code, error = driver.finish(b"")
            self.assertEqual(code, 1)
            if expected is not None:
                self.assertEqual(error, expected.encode() + b"\n")
            else:
                self.assertIn(error, [b"Local database process unavailable\n", b"Local database server unavailable\n",
                                      b"Invalid local storage\n", b"Invalid local database process state\n"])
            self.assertFalse(any(json.loads(line).get("ready") for line in driver.output))
        self.observations.append({"startupRefused": True, "error": error.decode().strip()})

    def test_complete_initialization_bootstrap_and_relaunch_keep_identity_in_both_locations(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as scope:
                with self.running(scope) as (driver, ready, _):
                    driver.command(b"b")
                    bootstrap = driver.until("instanceId")
                    self.assertEqual(bootstrap["instanceId"], ready["instance"])
                    self.assertEqual(bootstrap["user"]["id"], ready["user"])
                    self.assertTrue(bootstrap["localRecoveryRequired"])
                    self.assertEqual((bootstrap["state"], bootstrap["mode"], bootstrap["budgets"]), ("ready", "local", []))
                    self.fixture.refused(self.fixture.invoke(scope[0], scope[1]), "Local storage already in use")
                    metadata = self.record(scope).read_bytes()
                    self.assertEqual(json.loads(metadata)["stage"], "ready")
                    stages = [json.loads(line)["progress"] for line in driver.output if "progress" in json.loads(line)]
                    self.assertEqual(stages, ["Preparing", "Credentials", "Initializing", "Recovering", "Schema", "RecoveryRequired"])
                with self.running(scope) as (_, relaunched, _):
                    self.assertEqual({k: ready[k] for k in ["instance", "user"]},
                                     {k: relaunched[k] for k in ["instance", "user"]})
                    self.assertEqual(self.record(scope).read_bytes(), metadata)

    def test_crashed_owner_is_adopted_with_same_process_and_committed_identity(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as scope:
                with self.running(scope) as (creator, ready, handle):
                    self.assertEqual(creator.finish(b"x"), (91, b""))
                    self.assertEqual(server.processes.kernel_api().WaitForSingleObject(handle, 0), 258)
                    with self.running(scope) as (_, adopted, _):
                        self.assertEqual({k: ready[k] for k in ["pid", "creation", "instance", "user"]},
                                         {k: adopted[k] for k in ["pid", "creation", "instance", "user"]})

    def test_starting_observation_retains_identity_and_refuses_changes_before_adoption(self):
        with self.scope() as scope:
            with self.running(scope) as (creator, ready, handle):
                self.assertEqual(creator.finish(b"x"), (91, b""))
                path = Path(ready["data"]) / "postmaster.pid"
                original = path.read_bytes()
                metadata = self.record(scope).read_bytes()
                for mutation in ["pid", "port", "started", "installation"]:
                    with self.subTest(mutation=mutation):
                        starting = original.split(b"\n")
                        starting[7] = b"starting"
                        path.write_bytes(b"\n".join(starting))
                        try:
                            with self.driver(scope, "observe-starting") as observer:
                                self.assertEqual(observer.until("observing"), {"observing": True})
                                changed = original.split(b"\n")
                                if mutation == "pid": changed[0] = str(os.getpid()).encode()
                                elif mutation == "port": changed[3] = b"1" if changed[3] != b"1" else b"2"
                                elif mutation == "started": changed[2] = str(int(changed[2]) + 1).encode()
                                else:
                                    value = json.loads(metadata)
                                    value["installation"] = "019eea3b-04f0-7000-8000-000000000001"
                                    self.assertNotEqual(value["installation"], json.loads(metadata)["installation"])
                                    self.record(scope).write_text(json.dumps(value, separators=(",", ":"), sort_keys=True))
                                path.write_bytes(b"\n".join(changed))
                                expected = path.read_bytes(), self.record(scope).read_bytes()
                                observer.command(b"r")
                                code, error = observer.finish(b"")
                                self.assertEqual(code, 1)
                                self.assertIn(error, [b"Local supervisor unavailable\n", b"Local database server unavailable\n"])
                                self.assertEqual(server.processes.kernel_api().WaitForSingleObject(handle, 0), 258)
                                self.assertEqual((path.read_bytes(), self.record(scope).read_bytes()), expected)
                                self.observations.append({"startingChangeRefused": mutation, "survivorLive": True})
                        finally:
                            path.write_bytes(original)
                            self.record(scope).write_bytes(metadata)
                with self.running(scope) as (_, adopted, _):
                    self.assertEqual((adopted["pid"], adopted["creation"]), (ready["pid"], ready["creation"]))

    def test_fresh_schema_crash_retires_its_job_then_recovers_the_same_installation(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as scope:
                with self.driver(scope, "hold-schema") as driver:
                    event = driver.until("schema")
                    metadata = self.record(scope).read_bytes()
                    self.assertEqual(json.loads(metadata)["stage"], "cluster-ready")
                    self.assertIsNone(json.loads(metadata)["identity"])
                    resources = self.fixture.fallback.installation(scope[1]).parent / ("pg-" + OPTIONS.manifest_sha256)
                    with self.guard.held(event["pid"], str(resources), event["data"]) as handle:
                        self.assertEqual(driver.finish(b"x"), (91, b""))
                        self.assertEqual(server.processes.kernel_api().WaitForSingleObject(handle, 5000), 0,
                                         "Fresh pre-schema server survived its owner")
                        self.assertEqual(self.record(scope).read_bytes(), metadata)
                        with self.running(scope) as (_, recovered, _):
                            self.assertEqual(json.loads(self.record(scope).read_bytes())["installation"],
                                             json.loads(metadata)["installation"])
                            self.assertEqual(json.loads(self.record(scope).read_bytes())["identity"],
                                             {"instance": recovered["instance"], "user": recovered["user"]})
                        self.observations.append({"preSchemaProcessExited": True, "sameInstallationRecovered": True})

    def test_completed_initialization_needs_no_redundant_keychain_read(self):
        with self.scope() as scope, self.running(scope, "refuse-redundant-read"):
            self.assertEqual(json.loads(self.record(scope).read_bytes())["stage"], "ready")

    def test_cancellation_preserves_exact_durable_stage_and_refuses_uncertain_initialization(self):
        for operation, stage in [("cancel-credentials", "reserved"),
                                 ("cancel-initializing", "cluster-initializing"),
                                 ("cancel-schema", "cluster-ready")]:
            with self.subTest(operation=operation), self.scope() as scope:
                self.refuse(scope, "Local startup cancelled", operation)
                record = self.record(scope).read_bytes()
                self.assertEqual(json.loads(record)["stage"], stage)
                data = self.selected(scope) / "data"
                self.assertFalse((data / "postmaster.pid").exists())
                if stage == "cluster-initializing":
                    before = sorted(path.relative_to(data).as_posix() for path in data.rglob("*"))
                    self.refuse(scope, "Local cluster initialization interrupted")
                    self.assertEqual(self.record(scope).read_bytes(), record)
                    self.assertEqual(sorted(path.relative_to(data).as_posix() for path in data.rglob("*")), before)
                else:
                    with self.running(scope):
                        self.assertEqual(json.loads(self.record(scope).read_bytes())["stage"], "ready")

    def test_postgresql_recovers_stale_record_only_after_exact_old_process_exit(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as scope:
                with self.running(scope) as (_, ready, _):
                    path = Path(ready["data"]) / "postmaster.pid"
                    stale = path.read_bytes()
                    metadata = self.record(scope).read_bytes()
                self.assertFalse(path.exists())
                # The exact server exited under the retained handle above. Keep
                # its old record as a controlled stale input; PostgreSQL owns
                # replacement and independently checks its startup lock.
                path.write_bytes(stale)
                self.own_record(path)
                with self.running(scope) as (_, restarted, _):
                    self.assertNotEqual((restarted["pid"], restarted["creation"]), (ready["pid"], ready["creation"]))
                    self.assertEqual(self.record(scope).read_bytes(), metadata)
                    self.assertEqual(restarted["instance"], ready["instance"])

    def test_restarted_owner_retains_exact_predecessor_bytes_for_only_one_observation(self):
        with self.scope() as scope:
            with self.running(scope) as (_, ready, _):
                path = Path(ready["data"]) / "postmaster.pid"
                stale = path.read_bytes()
                metadata = self.record(scope).read_bytes()
            self.assertFalse(path.exists())
            path.write_bytes(stale)
            self.own_record(path)
            with server.socket.socket() as reservation:
                reservation.bind(("127.0.0.1", 0))
                port = reservation.getsockname()[1]
            driver = Driver([str(self.restart_binary), str(scope[0]), str(scope[1]),
                             str(self.resources), OPTIONS.manifest_sha256, str(port), "none", "existing"])
            try:
                self.assertTrue(driver.until("initialized")["initialized"])
                driver.command(b"r")
                started = driver.until("started")
                with self.guard.held(started["pid"], ready["resources"], ready["data"],
                                     expected_creation=started["creation"]):
                    driver.command(b"p")
                    self.assertEqual(driver.until("predecessorSha256"),
                                     {"predecessorSha256": hashlib.sha256(stale).hexdigest()})
                    driver.command(b"p")
                    self.assertEqual(driver.until("predecessorSha256"), {"predecessorSha256": None})
                    self.assertEqual(driver.finish(b"q"), (0, b""))
            finally:
                driver.finish(b"q")
            self.assertEqual(self.record(scope).read_bytes(), metadata)
            self.assertFalse(path.exists())
            self.observations.append({"verifiedPredecessorBytesRetained": True,
                                      "predecessorObservationConsumedOnce": True,
                                      "committedIdentityPreserved": True})

    def test_live_foreign_pid_and_foreign_data_are_refused_without_record_replacement(self):
        with self.scope() as scope:
            with self.running(scope) as (_, ready, _):
                path = Path(ready["data"]) / "postmaster.pid"
                before = path.read_bytes()
            for kind in ["foreign-pid", "foreign-data", "malformed"]:
                with self.subTest(kind=kind):
                    fields = before.split(b"\n")
                    if kind == "foreign-pid": fields[0] = str(os.getpid()).encode()
                    elif kind == "foreign-data": fields[1] = str(self.selected(scope)).encode()
                    else: fields[0] = b"not-a-process"
                    changed = b"\n".join(fields)
                    path.write_bytes(changed)
                    self.own_record(path)
                    try:
                        # Observe the lower restart boundary before a child can
                        # run. PostgreSQL's own lock refusal cannot substitute
                        # for the application's positive absence requirement.
                        result = subprocess.run([str(self.restart_binary), str(scope[0]), str(scope[1]),
                                                 str(self.resources), OPTIONS.manifest_sha256, "54321",
                                                 "suspended", "existing"], input=b"r", capture_output=True, timeout=30)
                        self.assertEqual(result.returncode, 1)
                        events = [json.loads(line) for line in result.stdout.splitlines()]
                        self.assertEqual(len(events), 1, "Refused restart created a child")
                        self.assertTrue(events[0]["initialized"])
                        self.refuse(scope)
                        self.assertEqual(path.read_bytes(), changed)
                    finally:
                        self.assertEqual(path.read_bytes(), changed)
                        path.unlink()
            with self.running(scope) as (_, restarted, _):
                self.assertEqual(restarted["instance"], ready["instance"])

    def test_partial_record_wait_is_cancellable_and_preserves_bytes(self):
        with self.scope() as scope:
            with self.running(scope) as (_, ready, _):
                path = Path(ready["data"]) / "postmaster.pid"
            partial = str(os.getpid()).encode() + b"\n"
            path.write_bytes(partial)
            self.own_record(path)
            try:
                with self.driver(scope, "observe-starting") as driver:
                    self.assertEqual(driver.until("observing"), {"observing": True})
                    self.assertIsNone(driver.child.poll())
                    self.assertEqual(driver.finish(b"cr"), (1, b"Local startup cancelled\n"))
                    self.assertEqual(path.read_bytes(), partial)
            finally:
                self.assertEqual(path.read_bytes(), partial)
                path.unlink()


    @contextmanager
    def worker(self, scope):
        driver = Driver(self.arguments(scope, "worker"))
        try:
            self.assertEqual(driver.until("worker"), {"worker": True})
            yield driver
        finally:
            self.assertEqual(driver.finish(b"stop\n"), (0, b""))

    def worker_bootstrap(self, driver, generation=1, wait=True):
        identifier = "019eea3b-04f0-7000-8000-000000000042"
        request = {"protocolVersion": 1, "callId": identifier, "operation": "bootstrap",
                   "context": {"mode": "local", "connectionId": identifier, "generation": generation},
                   "request": None}
        driver.command(json.dumps(request).encode() + b"\n")
        return driver.until("status") if wait else None

    def worker_guard(self, scope):
        data = self.selected(scope) / "data"
        pid = int((data / "postmaster.pid").read_bytes().split(b"\n")[0])
        resources = self.fixture.fallback.installation(scope[1]).parent / ("pg-" + OPTIONS.manifest_sha256)
        return self.guard.held(pid, str(resources), str(data))

    def test_worker_bootstrap_queue_and_relaunch_keep_committed_identity_in_both_locations(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as scope:
                with self.worker(scope) as driver:
                    self.assertFalse(self.record(scope).exists())
                    driver.command(b"{\n")
                    self.assertEqual(driver.until("status")["error"]["code"], "invalid_input")
                    self.assertFalse(self.record(scope).exists())
                    reply = self.worker_bootstrap(driver)
                    self.assertEqual(reply["status"], "ok", reply)
                    self.assertTrue(reply["value"]["localRecoveryRequired"])
                    self.assertEqual(reply["value"]["budgets"], [])
                    metadata = self.record(scope).read_bytes()
                    self.assertEqual(json.loads(metadata)["identity"]["instance"], reply["value"]["instanceId"])
                    with self.worker_guard(scope):
                        driver.command(b"progress\n")
                        self.assertEqual(driver.until("progress"), {"progress": "RecoveryRequired"})
                        for generation in [2, 3, 4]:
                            self.worker_bootstrap(driver, generation, wait=False)
                        for _ in range(3):
                            self.assertEqual(driver.until("status"), reply)
                        self.assertEqual(driver.finish(b"stop\n"), (0, b""))
                with self.worker(scope) as driver:
                    self.assertEqual(self.worker_bootstrap(driver), reply)
                    self.assertEqual(self.record(scope).read_bytes(), metadata)
                    with self.worker_guard(scope):
                        self.assertEqual(driver.finish(b"stop\n"), (0, b""))
                self.observations.append({"workerIdentityRetained": True, "location": kind})

    def test_worker_retries_held_locations_without_replacing_storage(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as scope, self.worker(scope) as driver:
                with self.fixture.held(scope[0], scope[1]) as holder:
                    selection = json.loads(server.storage.response(holder))
                    self.assertTrue(Path(selection["directory"]).samefile(self.selected(scope)))
                    self.assertEqual(self.worker_bootstrap(driver)["error"]["code"], "retry_later")
                    driver.command(b"progress\n")
                    self.assertEqual(driver.until("progress"), {"progress": "Failed"})
                    self.assertFalse(self.record(scope).exists())
                reply = self.worker_bootstrap(driver, 2)
                self.assertEqual(reply["status"], "ok", reply)
                with self.worker_guard(scope):
                    self.assertEqual(driver.finish(b"stop\n"), (0, b""))
                self.observations.append({"workerLockRetryVerified": True, "location": kind})

    def test_worker_recovers_same_identity_after_exact_owned_postmaster_crashes(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as scope, self.worker(scope) as driver, ExitStack() as held:
                first = self.worker_bootstrap(driver)
                self.assertEqual(first["status"], "ok", first)
                metadata = self.record(scope).read_bytes()
                data = self.selected(scope) / "data"
                resources = self.fixture.fallback.installation(scope[1]).parent / ("pg-" + OPTIONS.manifest_sha256)
                for _ in range(2):
                    pid = int((data / "postmaster.pid").read_bytes().split(b"\n")[0])
                    held.enter_context(self.guard.held(pid, str(resources), str(data)))
                    # Verify the product's native image/account boundary before
                    # opening termination rights for this freshly owned fixture.
                    verified = subprocess.run([str(self.process_binary), "postgres", "x86_64-pc-windows-msvc",
                                               str(resources), OPTIONS.manifest_sha256, str(pid)],
                                              capture_output=True, timeout=30)
                    self.assertEqual((verified.returncode, verified.stderr), (0, b""))
                    identity = json.loads(verified.stdout)
                    self.assertTrue(identity["verified"])
                    self.assertEqual(identity["pid"], pid)
                    kernel = server.processes.kernel_api()
                    handle = kernel.OpenProcess(0x100000 | 0x1000 | 1, False, pid)
                    self.assertTrue(handle)
                    try:
                        kernel.GetProcessTimes.argtypes = [wintypes.HANDLE, *([ctypes.POINTER(wintypes.FILETIME)] * 4)]
                        kernel.GetProcessTimes.restype = wintypes.BOOL
                        values = [wintypes.FILETIME() for _ in range(4)]
                        self.assertTrue(kernel.GetProcessTimes(handle, *(ctypes.byref(value) for value in values)))
                        self.assertEqual((values[0].dwHighDateTime << 32) | values[0].dwLowDateTime, identity["creation"])
                        self.assertEqual(kernel.WaitForSingleObject(handle, 0), 258)
                        self.assertTrue(kernel.TerminateProcess(handle, 91))
                        self.assertEqual(kernel.WaitForSingleObject(handle, 5000), 0)
                    finally:
                        self.assertTrue(kernel.CloseHandle(handle))
                    self.assertEqual(self.worker_bootstrap(driver)["error"]["code"], "retry_later")
                    self.assertEqual(self.worker_bootstrap(driver), first)
                    self.assertEqual(self.record(scope).read_bytes(), metadata)
                    self.assertNotEqual(int((data / "postmaster.pid").read_bytes().split(b"\n")[0]), pid)
                    self.observations.append({"workerPostmasterCrashRecovered": True, "location": kind})
                held.enter_context(self.worker_guard(scope))
                self.assertEqual(driver.finish(b"stop\n"), (0, b""))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS = parser.parse_args()
    raise SystemExit(server.run_with_receipt(WindowsSupervisorTests, ROOT / ".local/database-resource-command-supervisor-scopes.log"))
