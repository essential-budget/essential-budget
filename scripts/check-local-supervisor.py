"""Opt-in lifecycle checks against verified PostgreSQL and owned disposable storage."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import queue
import re
import resource
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None


def environment():
    return {name: value for name, value in os.environ.items() if not name.upper().startswith("PG")}


class Driver:
    def __init__(self, arguments, file_limit=None):
        self.child = subprocess.Popen(arguments, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, env=environment(), text=True,
                                      preexec_fn=(lambda: resource.setrlimit(resource.RLIMIT_FSIZE, (file_limit, file_limit))) if file_limit else None)
        self.events = queue.Queue()
        self.output = []

        def read():
            for line in self.child.stdout:
                self.output.append(line)
                self.events.put(json.loads(line))
            self.events.put({"exit": True})
        self.reader = threading.Thread(target=read, daemon=True)
        self.reader.start()

    def until(self, field):
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            event = self.events.get(timeout=max(0.1, deadline - time.monotonic()))
            if field in event:
                return event
            if "exit" in event:
                raise AssertionError("Supervisor exited: " + self.child.stderr.read())
        raise AssertionError("Supervisor fixture deadline expired")

    def command(self, command):
        self.child.stdin.write(command + "\n")
        self.child.stdin.flush()

    def finish(self, command="stop"):
        if self.child.poll() is None:
            self.command(command)
        self.child.wait(timeout=65)
        self.reader.join(timeout=2)
        error = self.child.stderr.read()
        return self.child.returncode, error


class LocalSupervisorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.resources = OPTIONS.resources.resolve(strict=True)
        if hashlib.sha256((cls.resources / "manifest.json").read_bytes()).hexdigest() != OPTIONS.manifest_sha256:
            raise AssertionError("Resource trust anchor mismatch")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,local-baseline",
            "--bin", "essential-budget-supervisor-probe", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        binaries = {item["target"]["name"]: Path(item["executable"]) for item in map(json.loads, build.stdout.splitlines())
                    if item.get("reason") == "compiler-artifact" and item.get("executable")}
        cls.binary = binaries["essential-budget-supervisor-probe"]

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="eb-supervisor-", dir="/tmp")).resolve()
        self.marker = secrets.token_hex(24)
        (self.root / "owned-fixture").write_text(self.marker)
        (self.root / "credentials").mkdir(mode=0o700)
        self.installation = self.root / "Synthetic installation ñ 数据"
        self.data = self.installation / "data"
        self.drivers = []
        self.namespaces = set()
        self.addCleanup(self.cleanup)

    def record(self):
        record = json.loads((self.installation / "installation.json").read_text())
        name = record["socket"]
        if not re.fullmatch(r"eb-pg-[a-f0-9]{32}", name):
            raise AssertionError("Invalid owned fixture socket name")
        namespace = Path("/tmp").resolve() / name
        self.namespaces.add(namespace)
        return record, namespace / "socket"

    def start(self, mode=None, file_limit=None):
        driver = Driver([str(self.binary), OPTIONS.target, str(self.resources), OPTIONS.manifest_sha256,
                         str(self.root), self.marker] + ([mode] if mode else []), file_limit)
        self.drivers.append(driver)
        return driver

    def ready(self):
        driver = self.start()
        result = driver.until("ready")
        self.record()
        return driver, result

    def sql(self, sql, role="eb_supervisor", check=True):
        _, socket = self.record()
        env = environment()
        purpose = "supervisor" if role == "eb_supervisor" else "application"
        env["PGPASSWORD"] = (self.root / "credentials" / purpose).read_text()
        return subprocess.run([str(self.resources / "bin/psql"), "-X", "-w", "-At", "-h", str(socket),
                               "-p", "5432", "-U", role, "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
                              input=sql, env=env, capture_output=True, text=True, check=check, timeout=15)

    def refused(self, expected="Local supervisor unavailable\n"):
        driver = self.start()
        driver.child.wait(timeout=30)
        driver.reader.join(timeout=2)
        self.assertEqual(driver.child.returncode, 1)
        self.assertEqual(driver.child.stderr.read(), expected)
        self.assertFalse(any('"ready":true' in line for line in driver.output))

    def lose_stopped_socket_namespace(self):
        self.assertEqual((self.root / "owned-fixture").read_text(), self.marker)
        record, socket = self.record()
        self.assertEqual(record["stage"], "ready")
        pid_file = self.data / "postmaster.pid"
        if pid_file.exists():
            lines = pid_file.read_text().splitlines()
            self.assertEqual(Path(lines[1]), self.data)
            with self.assertRaises(ProcessLookupError):
                os.kill(int(lines[0]), 0)
        shutil.rmtree(socket.parent)
        self.assertFalse(socket.parent.exists())
        return socket.parent

    def cleanup(self):
        if (self.root / "owned-fixture").read_text() != self.marker or self.data.parent != self.installation:
            raise AssertionError("Disposable supervisor ownership mismatch; cleanup refused")
        for driver in self.drivers:
            if driver.child.poll() is None:
                driver.child.kill()
            driver.child.wait(timeout=10)
            driver.reader.join(timeout=2)
            driver.child.stdin.close()
            driver.child.stdout.close()
            driver.child.stderr.close()
        if (self.installation / "installation.json").exists():
            self.record()
        pid_file = self.data / "postmaster.pid"
        if pid_file.exists():
            lines = pid_file.read_text().splitlines()
            if len(lines) < 2 or Path(lines[1]) != self.data or (self.data / "PG_VERSION").read_text().strip() != "17":
                raise AssertionError("Disposable database identity mismatch; cleanup refused")
            stopped = subprocess.run([str(self.resources / "bin/pg_ctl"), "-D", str(self.data), "stop", "-m", "fast", "-w", "-t", "30"],
                                     env=environment(), capture_output=True, timeout=35)
            if stopped.returncode != 0 and pid_file.exists():
                raise AssertionError("Owned database remains active; fixture retained")
        for namespace in self.namespaces:
            if (namespace / "socket/.s.PGSQL.5432").exists():
                raise AssertionError("Owned socket remains active; fixture retained")
            if namespace.exists():
                shutil.rmtree(namespace)
            self.assertFalse(namespace.exists())
        ledger = self.root / "keychain-owned.jsonl"
        if ledger.exists():
            owned = [json.loads(line) for line in ledger.read_text().splitlines()]
            record, _ = self.record()
            for scope in owned:
                self.assertEqual(str(uuid.UUID(scope["installation"])), record["installation"])
                self.assertIn(scope["purpose"], ["supervisor", "application"])
                self.assertTrue(scope["observedAbsent"])
            for purpose in sorted({scope["purpose"] for scope in owned}):
                self.secret("delete", record["installation"], purpose)
                self.assertEqual(self.secret("read", record["installation"], purpose), {"missing":True})
            receipt = ROOT / ".local/database-baseline" / ("supervisor-keychain-" + self.marker + ".json")
            receipt.write_text(json.dumps({"owned":owned,"allRemovedAndIndependentlyAbsent":True}) + "\n")
        shutil.rmtree(self.root)
        self.assertFalse(self.root.exists())

    def secret(self, operation, installation, purpose):
        self.assertEqual(self.record()[0]["installation"], installation)
        result = subprocess.run([str(self.binary),OPTIONS.target,str(self.resources),OPTIONS.manifest_sha256,str(self.root),self.marker,"keychain-"+operation+"-"+purpose],env=environment(),capture_output=True,text=True,check=True,timeout=20)
        self.assertEqual(result.stderr, "")
        return json.loads(result.stdout)

    def worker_bootstrap(self, driver):
        scope = "019eea3b-04f0-7000-8000-000000000042"
        driver.command(json.dumps({"protocolVersion": 1, "callId": scope, "operation": "bootstrap",
                                   "context": {"mode": "local", "connectionId": scope, "generation": 1}, "request": None}))
        return driver.until("status")

    def test_fresh_initialization_relaunch_and_restricted_application_identity(self):
        driver, identity = self.ready()
        record, _ = self.record()
        self.assertEqual(record["stage"], "ready")
        self.assertEqual(record["identity"], {"instance": identity["instance"], "user": identity["user"]})
        self.assertNotEqual(record["installation"], identity["instance"])
        ledger = self.sql("SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m").stdout
        self.assertEqual(self.sql("SELECT count(*) FROM public.budgets").stdout.strip(), "0")
        self.assertEqual(self.sql("SET ROLE eb_local_app; SELECT public.fn_session_bootstrap()->>'localRecoveryRequired'", "eb_local_login").stdout.splitlines()[-1], "true")
        self.assertNotEqual(self.sql("SET ROLE eb_supervisor", "eb_local_login", check=False).returncode, 0)
        self.assertNotEqual(self.sql("SET ROLE eb_local_app; INSERT INTO public.users DEFAULT VALUES", "eb_local_login", check=False).returncode, 0)
        denied = self.sql("SET ROLE eb_local_app; SELECT public.fn_budget_mutate('{\"command\":\"budget.create\",\"requestId\":\"019eea3b-04f0-7000-8000-000000000042\",\"input\":{\"name\":\"Synthetic forbidden budget\",\"currency\":\"USD\"}}'::jsonb)", "eb_local_login", check=False)
        self.assertNotEqual(denied.returncode, 0)
        self.assertIn("EB_RECOVERY_REQUIRED", denied.stderr)
        credentials = {path.name: path.read_bytes() for path in (self.root / "credentials").iterdir()}
        driver.command("check")
        self.assertEqual(driver.until("checked"), {"checked": True})
        self.assertEqual(driver.finish(), (0, ""))
        self.assertFalse((self.data / "postmaster.pid").exists())
        second, replay = self.ready()
        self.assertEqual(replay, identity)
        self.assertEqual(self.sql("SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m").stdout, ledger)
        self.assertEqual(credentials, {path.name: path.read_bytes() for path in (self.root / "credentials").iterdir()})
        self.assertEqual(second.finish(), (0, ""))

    def test_second_launch_is_excluded_and_surviving_server_is_authenticated_then_adopted(self):
        driver, identity = self.ready()
        pid = (self.data / "postmaster.pid").read_text().splitlines()[0]
        self.refused("Local storage already in use\n")
        driver.command("check")
        driver.until("checked")
        driver.child.kill()
        driver.child.wait(timeout=10)
        second, adopted = self.ready()
        self.assertEqual(adopted, identity)
        self.assertEqual((self.data / "postmaster.pid").read_text().splitlines()[0], pid)
        self.assertEqual(second.finish(), (0, ""))

    def relocation_resources(self):
        original = self.root / "mounted resources A ñ 数据"
        replacement = self.root / "mounted resources B ñ 数据"
        shutil.copytree(self.resources, original)
        shutil.copytree(self.resources, replacement)
        self.resources = original
        return original, replacement

    if sys.platform == "linux":
        def test_resource_location_api_distinguishes_relocation_from_version_incompatibility(self):
            driver, identity = self.ready()
            pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
            driver.child.kill()
            driver.child.wait(timeout=10)
            (self.root / "resource-location-control").mkdir(mode=0o700)
            control = self.start("resource-location-controls")
            self.assertEqual(control.until("resourceLocationVerified"),
                             {"resourceLocationVerified": True, "versionMismatchRefused": True})
            control.child.wait(timeout=10)
            control.reader.join(timeout=2)
            self.assertEqual(control.child.returncode, 0)
            self.assertEqual(control.child.stderr.read(), "")
            os.kill(pid, 0)
            second, adopted = self.ready()
            self.assertEqual(adopted, identity)
            self.assertEqual(int((self.data / "postmaster.pid").read_text().splitlines()[0]), pid)
            self.assertEqual(second.finish(), (0, ""))

        def test_relocated_resources_restart_authenticated_server_and_preserve_identity(self):
            original, replacement = self.relocation_resources()
            driver, identity = self.ready()
            pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
            metadata = (self.installation / "installation.json").read_bytes()
            credentials = {p.name: p.read_bytes() for p in (self.root / "credentials").iterdir()}
            self.assertEqual(self.sql("SELECT extensions.similarity('same', 'same')").stdout.strip(), "1")
            driver.child.kill()
            driver.child.wait(timeout=10)
            original.rename(self.root / "retained original resources")
            self.resources = replacement
            second, recovered = self.ready()
            self.assertEqual(recovered, identity)
            self.assertNotEqual(int((self.data / "postmaster.pid").read_text().splitlines()[0]), pid)
            self.assertEqual((self.installation / "installation.json").read_bytes(), metadata)
            self.assertEqual({p.name: p.read_bytes() for p in (self.root / "credentials").iterdir()}, credentials)
            self.assertEqual(self.sql("SELECT extensions.similarity('same', 'same')").stdout.strip(), "1")
            self.assertEqual(self.sql("SET ROLE eb_local_app; SELECT public.fn_session_bootstrap()->>'localRecoveryRequired'",
                                      "eb_local_login").stdout.splitlines()[-1], "true")
            self.assertEqual(second.finish(), (0, ""))

        def test_relocation_never_stops_a_foreign_installation(self):
            original, replacement = self.relocation_resources()
            driver, _ = self.ready()
            pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
            self.sql("UPDATE eb_private.native_installation SET installation_id='019eea3b-04f0-7000-8000-000000000099'")
            driver.child.kill()
            driver.child.wait(timeout=10)
            original.rename(self.root / "retained original resources")
            self.resources = replacement
            self.refused("Local database unavailable\n")
            os.kill(pid, 0)
            self.assertEqual(int((self.data / "postmaster.pid").read_text().splitlines()[0]), pid)
            self.assertEqual(self.sql("SELECT 1").stdout.strip(), "1")

        def test_relocation_refuses_damaged_resources_before_stopping_the_server(self):
            original, replacement = self.relocation_resources()
            driver, _ = self.ready()
            pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
            driver.child.kill()
            driver.child.wait(timeout=10)
            original.rename(self.root / "retained original resources")
            self.resources = replacement
            notice = replacement / "THIRD-PARTY-NOTICES"
            original_notice = notice.read_bytes()
            notice.write_bytes(original_notice + b"synthetic tamper")
            try:
                self.refused("Invalid database resources\n")
                os.kill(pid, 0)
                self.assertEqual(int((self.data / "postmaster.pid").read_text().splitlines()[0]), pid)
                self.assertEqual(self.sql("SELECT 1").stdout.strip(), "1")
            finally:
                notice.write_bytes(original_notice)

    def test_missing_existing_credential_is_never_replaced(self):
        driver, _ = self.ready()
        self.assertEqual(driver.finish(), (0, ""))
        namespace = self.lose_stopped_socket_namespace()
        metadata = (self.installation / "installation.json").read_bytes()
        path = self.root / "credentials/supervisor"
        path.unlink()
        self.refused()
        self.assertFalse(path.exists())
        self.assertEqual((self.installation / "installation.json").read_bytes(), metadata)
        self.assertFalse((self.data / "postmaster.pid").exists())
        self.assertFalse(namespace.exists())

    def test_lost_socket_namespace_is_recreated_after_clean_shutdown(self):
        driver, identity = self.ready()
        self.assertEqual(driver.finish(), (0, ""))
        metadata = (self.installation / "installation.json").read_bytes()
        credentials = {path.name: path.read_bytes() for path in (self.root / "credentials").iterdir()}
        namespace = self.lose_stopped_socket_namespace()
        second, recovered = self.ready()
        self.assertEqual(recovered, identity)
        self.assertEqual(self.record()[1].parent, namespace)
        self.assertEqual((self.installation / "installation.json").read_bytes(), metadata)
        self.assertEqual(credentials, {path.name: path.read_bytes() for path in (self.root / "credentials").iterdir()})
        self.assertEqual(namespace.stat().st_mode & 0o777, 0o700)
        self.assertEqual(second.finish(), (0, ""))

    def test_lost_namespace_with_live_postmaster_is_not_recreated_or_stopped(self):
        driver, _ = self.ready()
        pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
        _, socket = self.record()
        driver.child.kill()
        driver.child.wait(timeout=10)
        held = self.root / "held-live-socket"
        socket.parent.rename(held)
        try:
            self.refused("Invalid local storage\n")
            os.kill(pid, 0)
            self.assertFalse(socket.parent.exists())
            self.assertTrue((held / "socket/.s.PGSQL.5432").exists())
        finally:
            held.rename(socket.parent)

    def test_lost_namespace_with_reused_live_pid_is_not_recreated_or_signalled(self):
        driver, _ = self.ready()
        pid_file = self.data / "postmaster.pid"
        stale = pid_file.read_text().splitlines()
        self.assertEqual(driver.finish(), (0, ""))
        namespace = self.lose_stopped_socket_namespace()
        unrelated = subprocess.Popen(["sleep", "60"])
        try:
            stale[0] = str(unrelated.pid)
            with open(pid_file, "x", opener=lambda name, flags: os.open(name, flags, 0o600)) as output:
                output.write("\n".join(stale) + "\n")
            self.refused("Invalid local storage\n")
            self.assertIsNone(unrelated.poll())
            self.assertFalse(namespace.exists())
            self.assertEqual(pid_file.read_text(), "\n".join(stale) + "\n")
        finally:
            pid_file.unlink()
            unrelated.terminate()
            unrelated.wait(timeout=10)

    def test_incomplete_existing_namespace_is_never_repaired(self):
        driver, _ = self.ready()
        self.assertEqual(driver.finish(), (0, ""))
        _, socket = self.record()
        lock = socket / "supervisor.lock"
        lock.unlink()
        self.refused("Invalid local storage\n")
        self.assertFalse(lock.exists())
        self.assertTrue(socket.is_dir())
        self.assertFalse((self.data / "postmaster.pid").exists())

    def test_unknown_storage_is_preserved_without_initialization(self):
        self.installation.mkdir(mode=0o700)
        self.data.mkdir(mode=0o700)
        (self.data / "unknown").write_bytes(b"synthetic-unknown-data")
        self.refused("Invalid local installation state\n")
        self.assertEqual((self.data / "unknown").read_bytes(), b"synthetic-unknown-data")
        self.assertEqual(list((self.root / "credentials").iterdir()), [])

    def test_foreign_installation_identity_is_not_adopted_or_stopped(self):
        driver, _ = self.ready()
        pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
        self.sql("UPDATE eb_private.native_installation SET installation_id='019eea3b-04f0-7000-8000-000000000099'")
        driver.child.kill()
        driver.child.wait(timeout=10)
        self.refused("Local database unavailable\n")
        os.kill(pid, 0)
        self.assertEqual(int((self.data / "postmaster.pid").read_text().splitlines()[0]), pid)

    def test_worker_is_lazy_correlates_committed_bootstrap_and_shuts_down(self):
        driver = self.start("worker")
        driver.until("worker")
        self.assertFalse(self.installation.exists())
        driver.command("{")
        self.assertEqual(driver.until("status")["error"]["code"], "invalid_input")
        self.assertFalse(self.installation.exists())
        scope = "019eea3b-04f0-7000-8000-000000000042"
        request = {"protocolVersion": 1, "callId": scope, "operation": "bootstrap",
                   "context": {"mode": "local", "connectionId": scope, "generation": 1}, "request": None}
        driver.command(json.dumps(request))
        response = driver.until("status")
        self.assertEqual(response["status"], "ok", response)
        self.assertEqual(response["callId"], scope)
        self.assertTrue(response["value"]["localRecoveryRequired"])
        self.assertEqual(response["value"]["budgets"], [])
        record, _ = self.record()
        self.assertEqual(record["identity"]["instance"], response["value"]["instanceId"])
        for generation in [2, 3, 4]:
            request["context"]["generation"] = generation
            driver.command(json.dumps(request))
        for _ in range(3):
            self.assertEqual(driver.until("status"), response)
        self.assertEqual(driver.finish(), (0, ""))
        self.assertFalse((self.data / "postmaster.pid").exists())

    def test_worker_retries_missing_credentials_without_replacing_them(self):
        driver, _ = self.ready()
        self.assertEqual(driver.finish(), (0, ""))
        path = self.root / "credentials/application"
        original = path.read_bytes()
        path.unlink()
        worker = self.start("worker")
        worker.until("worker")
        scope = "019eea3b-04f0-7000-8000-000000000042"
        request = {"protocolVersion":1,"callId":scope,"operation":"bootstrap","context":{"mode":"local","connectionId":scope,"generation":1},"request":None}
        worker.command(json.dumps(request))
        self.assertEqual(worker.until("status")["error"]["code"], "retry_later")
        self.assertFalse(path.exists())
        with open(path, "x", opener=lambda name, flags: os.open(name, flags, 0o600)) as restored:
            restored.write(original.decode())
        worker.command(json.dumps(request))
        self.assertEqual(worker.until("status")["status"], "ok")
        self.assertEqual(worker.finish(), (0, ""))

    def test_running_worker_recovers_committed_identity_after_repeated_postmaster_crashes(self):
        worker = self.start("worker")
        worker.until("worker")
        first = self.worker_bootstrap(worker)
        self.assertEqual(first["status"], "ok")
        self.record()
        metadata = (self.installation / "installation.json").read_bytes()
        credentials = {path.name: path.read_bytes() for path in (self.root / "credentials").iterdir()}
        for _ in range(2):
            pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
            os.kill(pid, signal.SIGKILL)
            self.assertEqual(self.worker_bootstrap(worker)["error"]["code"], "retry_later")
            self.assertEqual(self.worker_bootstrap(worker), first)
            self.assertNotEqual(int((self.data / "postmaster.pid").read_text().splitlines()[0]), pid)
            self.assertEqual((self.installation / "installation.json").read_bytes(), metadata)
            self.assertEqual(credentials, {path.name: path.read_bytes() for path in (self.root / "credentials").iterdir()})
        self.assertEqual(worker.finish(), (0, ""))
        self.assertFalse((self.data / "postmaster.pid").exists())

    def test_running_worker_retires_failed_connection_and_reloads_restored_credentials(self):
        worker = self.start("worker")
        worker.until("worker")
        first = self.worker_bootstrap(worker)
        self.assertEqual(first["status"], "ok")
        self.record()
        self.sql("ALTER ROLE eb_local_login PASSWORD '" + "0" * 64 + "'")
        self.assertEqual(self.worker_bootstrap(worker)["error"]["code"], "retry_later")
        deadline = time.monotonic() + 10
        while (self.data / "postmaster.pid").exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertFalse((self.data / "postmaster.pid").exists())
        (self.root / "credentials/application").write_bytes(b"0" * 64)
        self.assertEqual(self.worker_bootstrap(worker), first)
        self.assertEqual(worker.finish(), (0, ""))

    def test_initialization_failure_preserves_staging_and_refuses_reinitialization(self):
        driver = self.start(file_limit=1024)
        driver.child.wait(timeout=30)
        driver.reader.join(timeout=2)
        self.assertEqual(driver.child.returncode, 1)
        self.assertEqual(driver.child.stderr.read(), "Local cluster initialization interrupted\n")
        record, _ = self.record()
        self.assertEqual(record["stage"], "cluster-initializing")
        before = {str(path.relative_to(self.data)): hashlib.sha256(path.read_bytes()).hexdigest()
                  for path in self.data.rglob("*") if path.is_file()}
        self.assertTrue(before)
        self.refused("Local cluster initialization interrupted\n")
        self.assertEqual(before, {str(path.relative_to(self.data)): hashlib.sha256(path.read_bytes()).hexdigest()
                                 for path in self.data.rglob("*") if path.is_file()})

    def test_dangling_postmaster_link_is_refused_without_touching_its_target(self):
        driver, _ = self.ready()
        self.assertEqual(driver.finish(), (0, ""))
        namespace = self.lose_stopped_socket_namespace()
        pid_file = self.data / "postmaster.pid"
        target = self.root / "absent-pid-target"
        pid_file.symlink_to(target)
        try:
            self.refused("Invalid local storage\n")
            self.assertFalse(target.exists())
            self.assertTrue(pid_file.is_symlink())
            self.assertFalse(namespace.exists())
        finally:
            pid_file.unlink()

    def test_postmaster_crash_recovers_the_acknowledged_identity(self):
        driver, identity = self.ready()
        pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
        os.kill(pid, signal.SIGKILL)
        driver.command("check")
        driver.child.wait(timeout=30)
        driver.reader.join(timeout=2)
        self.assertEqual(driver.child.returncode, 1)
        self.assertEqual(driver.child.stderr.read(), "Local database unavailable\n")
        second, recovered = self.ready()
        self.assertEqual(recovered, identity)
        self.assertEqual(second.finish(), (0, ""))

    def test_postmaster_crash_with_lost_socket_namespace_recovers_committed_identity(self):
        driver, identity = self.ready()
        pid = int((self.data / "postmaster.pid").read_text().splitlines()[0])
        os.kill(pid, signal.SIGKILL)
        driver.command("check")
        driver.child.wait(timeout=30)
        driver.reader.join(timeout=2)
        self.assertEqual(driver.child.returncode, 1)
        self.assertEqual(driver.child.stderr.read(), "Local database unavailable\n")
        namespace = self.lose_stopped_socket_namespace()
        second, recovered = self.ready()
        self.assertEqual(recovered, identity)
        self.assertEqual(self.record()[1].parent, namespace)
        self.assertEqual(second.finish(), (0, ""))

    def test_keychain_credentials_initialize_and_relaunch_without_replacement(self):
        driver = self.start("keychain")
        identity = driver.until("ready")
        record, _ = self.record()
        fingerprints = {purpose:self.secret("read",record["installation"],purpose) for purpose in ["supervisor","application"]}
        self.assertTrue(all("fingerprint" in value for value in fingerprints.values()))
        self.assertEqual(driver.finish(), (0, ""))
        second = self.start("keychain")
        self.assertEqual(second.until("ready"), identity)
        for purpose in ["supervisor","application"]:
            self.assertEqual(self.secret("read",record["installation"],purpose),fingerprints[purpose])
        self.assertEqual(second.finish(), (0, ""))

    def test_changed_application_password_is_not_silently_rotated_on_replay(self):
        driver, _ = self.ready()
        self.assertEqual(driver.finish(), (0, ""))
        path = self.root / "credentials/application"
        original = path.read_bytes()
        path.write_bytes(b"0" * 64)
        metadata = (self.installation / "installation.json").read_bytes()
        self.refused("Local database unavailable\n")
        self.assertEqual(path.read_bytes(), b"0" * 64)
        self.assertEqual((self.installation / "installation.json").read_bytes(), metadata)
        self.assertFalse((self.data / "postmaster.pid").exists())
        path.write_bytes(original)
        second, _ = self.ready()
        self.assertEqual(second.finish(), (0, ""))

    def test_trust_authentication_configuration_is_refused_and_owned_start_is_stopped(self):
        driver, _ = self.ready()
        self.assertEqual(driver.finish(), (0, ""))
        hba = self.data / "pg_hba.conf"
        original = hba.read_text()
        hba.write_text(original.replace("scram-sha-256", "trust"))
        self.refused("Local database unavailable\n")
        self.assertFalse((self.data / "postmaster.pid").exists())
        hba.write_text(original)
        second, _ = self.ready()
        self.assertEqual(second.finish(), (0, ""))

    def test_worker_shutdown_cancels_initialization_and_joins_without_an_admission_deadlock(self):
        driver = self.start("worker")
        driver.until("worker")
        scope = "019eea3b-04f0-7000-8000-000000000042"
        driver.command(json.dumps({"protocolVersion":1,"callId":scope,"operation":"bootstrap","context":{"mode":"local","connectionId":scope,"generation":1},"request":None}))
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            driver.command("progress")
            progress = driver.until("progress")["progress"]
            if progress == "Initializing":
                break
            self.assertNotEqual(progress, "RecoveryRequired", "Initialization cancellation was not observed")
            time.sleep(0.01)
        else:
            self.fail("Initialization progress was not observed")
        started = time.monotonic()
        self.assertEqual(driver.finish(), (0, ""))
        self.assertLess(time.monotonic() - started, 10)
        record, _ = self.record()
        self.assertEqual(record["stage"], "cluster-initializing")
        self.assertFalse((self.data / "postmaster.pid").exists())
        self.refused("Local cluster initialization interrupted\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--allow-local-keychain-validation", action="store_true")
    OPTIONS = parser.parse_args()
    if not OPTIONS.allow_local_keychain_validation:
        del LocalSupervisorTests.test_keychain_credentials_initialize_and_relaunch_without_replacement
    unittest.main(argv=[__file__], verbosity=2)
