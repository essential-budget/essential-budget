"""Opt-in native libpq checks using verified resources and owned synthetic peers."""

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import signal
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None


def environment():
    return {name: value for name, value in os.environ.items() if not name.upper().startswith("PG")}


def packet(kind, value):
    return kind + struct.pack("!I", len(value) + 4) + value


def receive_exact(connection, count):
    value = bytearray()
    while len(value) < count:
        part = connection.recv(count - len(value))
        if not part:
            raise AssertionError("Synthetic peer received an incomplete startup")
        value.extend(part)
    return bytes(value)


@contextmanager
def synthetic_peer(root, response, expect_startup=True, loopback=False):
    if loopback:
        listener = socket.socket(socket.AF_INET)
        listener.bind(("127.0.0.1", 0))
        directory = (os.getpid(), listener.getsockname()[1], Path(sys.executable))
        path = None
    else:
        directory = root / ("peer-" + secrets.token_hex(4))
        directory.mkdir(mode=0o700)
        path = directory / ".s.PGSQL.5432"
        listener = socket.socket(socket.AF_UNIX)
        listener.bind(str(path))
    listener.settimeout(10)
    listener.listen(1)
    observed = {"startup": None, "after": bytearray(), "closed": False, "errors": []}

    def serve():
        try:
            with listener.accept()[0] as connection:
                connection.settimeout(10)
                if not expect_startup:
                    observed["after"].extend(connection.recv(65536))
                    observed["closed"] = not observed["after"]
                    return
                length = struct.unpack("!I", receive_exact(connection, 4))[0]
                if not 8 <= length <= 65536:
                    raise AssertionError("Synthetic peer received an invalid startup size")
                observed["startup"] = receive_exact(connection, length - 4)
                if response:
                    connection.sendall(response)
                while True:
                    try:
                        part = connection.recv(65536)
                    except ConnectionResetError:
                        part = b""
                    if not part:
                        observed["closed"] = True
                        break
                    observed["after"].extend(part)
                    if len(observed["after"]) > 65536:
                        raise AssertionError("Unexpected large synthetic client response")
        except Exception as error:
            observed["errors"].append(type(error).__name__)

    worker = threading.Thread(target=serve, daemon=True)
    worker.start()
    try:
        yield directory, observed
    finally:
        worker.join(timeout=12)
        listener.close()
        if worker.is_alive() or observed["errors"]:
            raise AssertionError("Synthetic peer did not finish cleanly: " + repr(observed["errors"]))
        if path is not None:
            path.unlink()


class LocalDatabaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "posix":
            raise RuntimeError("Windows authenticated local connections remain unavailable")
        cls.resources = OPTIONS.resources.resolve(strict=True)
        manifest = cls.resources / "manifest.json"
        if hashlib.sha256(manifest.read_bytes()).hexdigest() != OPTIONS.manifest_sha256:
            raise AssertionError("Resource trust anchor mismatch")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools" + (",local-baseline" if OPTIONS.with_local_baseline else ""),
            "--bin", "essential-budget-local-probe", "--bin", "essential-budget-resources", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        binaries = {item["target"]["name"]: Path(item["executable"])
                    for item in map(json.loads, build.stdout.splitlines())
                    if item.get("reason") == "compiler-artifact" and item.get("executable")}
        cls.binary = binaries["essential-budget-local-probe"]
        subprocess.run([str(binaries["essential-budget-resources"]), "verify", OPTIONS.target,
                        str(cls.resources), OPTIONS.manifest_sha256], check=True, capture_output=True, timeout=30)
        # A short private socket path is independent of arbitrarily long app data.
        cls.root = Path(tempfile.mkdtemp(prefix="eb-conn-", dir="/tmp")).resolve()
        cls.marker = secrets.token_hex(16)
        (cls.root / "owned-fixture").write_text(cls.marker)
        cls.data = cls.root / "Synthetic data ñ 数据"
        cls.socket = cls.root / "socket ñ"
        cls.socket.mkdir(mode=0o700)
        cls.password = secrets.token_urlsafe(32)
        cls.server = None
        cls.log = None
        cls.addClassCleanup(cls.cleanup)
        password_file = cls.root / "initial-password"
        with open(password_file, "x", opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
            output.write(cls.password)
        try:
            subprocess.run([str(cls.resources / "bin/initdb"), "-D", str(cls.data), "-U", "eb_fixture",
                            "--pwfile=" + str(password_file), "--auth-local=scram-sha-256",
                            "--auth-host=reject", "--encoding=UTF8", "--locale=C", "--data-checksums"],
                           check=True, capture_output=True, env=environment(), timeout=45)
        finally:
            password_file.unlink(missing_ok=True)
        cls.log = (cls.root / "server-private.log").open("xb")
        cls.server = subprocess.Popen([
            str(cls.resources / "bin/postgres"), "-D", str(cls.data),
            "-c", "listen_addresses=", "-c", "unix_socket_directories=" + str(cls.socket),
            "-c", "unix_socket_permissions=0700", "-c", "fsync=on", "-c", "synchronous_commit=on",
            "-c", "full_page_writes=on",
        ], env=environment(), stdin=subprocess.DEVNULL, stdout=cls.log, stderr=cls.log)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if cls.server.poll() is not None:
                raise AssertionError("Owned PostgreSQL fixture exited during startup")
            ready = cls.invoke()
            if ready.returncode == 0:
                break
            time.sleep(0.05)
        else:
            raise AssertionError("Owned PostgreSQL fixture did not become ready")
        sql_environment = environment()
        sql_environment["PGPASSWORD"] = cls.password
        subprocess.run([str(cls.resources / "bin/psql"), "-X", "-w", "-h", str(cls.socket), "-p", "5432",
                        "-U", "eb_fixture", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
                       input=b"CREATE FUNCTION public.synthetic_notice(text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE '%', $1; RETURN 'ready'; END $$;",
                       env=sql_environment, capture_output=True, check=True, timeout=10)

    @classmethod
    def cleanup(cls):
        if (cls.root / "owned-fixture").read_text() != cls.marker:
            raise AssertionError("Disposable database ownership marker changed")
        if cls.server is not None and cls.server.poll() is None:
            pid_file = cls.data / "postmaster.pid"
            if (cls.data / "PG_VERSION").read_text().strip() != "17" or (pid_file.exists() and int(pid_file.read_text().splitlines()[0]) != cls.server.pid):
                raise AssertionError("Disposable PostgreSQL identity changed; cleanup refused")
            stopped = subprocess.run([str(cls.resources / "bin/pg_ctl"), "-D", str(cls.data),
                                      "stop", "-m", "fast", "-w", "-t", "15"],
                                     env=environment(), capture_output=True, timeout=20)
            if stopped.returncode != 0 and cls.server.poll() is None:
                cls.server.send_signal(signal.SIGINT)
            cls.server.wait(timeout=15)
        if cls.server is not None and cls.server.returncode != 0:
            raise AssertionError("Owned PostgreSQL fixture did not shut down cleanly")
        if (cls.socket / ".s.PGSQL.5432").exists() or (cls.data / "postmaster.pid").exists():
            raise AssertionError("Owned PostgreSQL fixture retained live server markers")
        if cls.log is not None:
            cls.log.close()
        shutil.rmtree(cls.root)
        if cls.root.exists():
            raise AssertionError("Owned database directory was not removed")
        print("Owned authenticated database stopped; socket, PID marker and fixture directory are absent.")

    @classmethod
    def invoke(cls, operation="ready", directory=None, password=None, value="", extra_environment=None, digest=None):
        configuration = {"role": "eb_fixture", "database": "postgres", "password": cls.password if password is None else password,
                         "value": value}
        child_environment = environment()
        child_environment.update(extra_environment or {})
        return subprocess.run([
            str(cls.binary), "connect", OPTIONS.target, str(cls.resources),
            digest or OPTIONS.manifest_sha256, str(directory or cls.socket), operation,
        ], input=json.dumps(configuration).encode(), env=child_environment, capture_output=True, timeout=100)

    @classmethod
    def sql(cls, sql):
        env = environment()
        env["PGPASSWORD"] = cls.password
        result = subprocess.run([str(cls.resources / "bin/psql"), "-X", "-w", "-At", "-h", str(cls.socket),
                                 "-p", "5432", "-U", "eb_fixture", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
                                input=sql.encode(), env=env, capture_output=True, check=True, timeout=20)
        return result.stdout.decode().strip()

    def test_batch_errors_rollbacks_and_uncommitted_results_close_without_success(self):
        for operation in ["batch-error", "batch-open", "batch-rollback"]:
            with self.subTest(operation=operation):
                result = self.invoke(operation)
                self.assertEqual(result.returncode, 0)
                self.assertEqual(result.stderr, b"")
                self.assertEqual(json.loads(result.stdout), {"refused": True, "closed": True})
                self.assertEqual(self.sql("SELECT to_regclass('public.synthetic_batch_failure') IS NULL"), "t")

    def test_z_compiled_baseline_commits_identity_and_refuses_unsafe_replay(self):
        self.assert_refused(self.invoke("identity"))
        result = self.invoke("schema")
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertEqual(result.stderr, b"")
        identity = json.loads(result.stdout)
        self.assertNotEqual(identity["instance"], identity["user"])
        self.assertEqual(json.loads(self.invoke("identity").stdout), identity)
        ledger = self.sql("SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m")
        self.assertEqual(json.loads(self.invoke("schema").stdout), identity)
        self.assertEqual(self.sql("SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m"), ledger)
        self.assertEqual(self.sql("SELECT count(*) FROM public.budgets"), "0")
        self.assertEqual(self.sql("SELECT public.fn_session_bootstrap()->>'localRecoveryRequired'"), "true")
        self.assertEqual(self.sql("SELECT rolcanlogin OR rolsuper OR rolbypassrls FROM pg_roles WHERE rolname='eb_local_app'"), "f")
        first = json.loads(ledger)[0]
        self.sql("UPDATE eb_private.schema_migrations SET checksum=repeat('0',64) WHERE ordinal=1")
        try:
            self.assert_refused(self.invoke("schema"))
            self.assertEqual(json.loads(self.invoke("identity").stdout), identity)
        finally:
            self.sql("UPDATE eb_private.schema_migrations SET checksum='" + first["checksum"] + "' WHERE ordinal=1")
        last = json.loads(ledger)[-1]
        self.sql("DELETE FROM eb_private.schema_migrations WHERE ordinal=" + str(last["ordinal"]))
        try:
            self.assert_refused(self.invoke("schema"))
            self.assertEqual(json.loads(self.invoke("identity").stdout), identity)
        finally:
            self.sql("INSERT INTO eb_private.schema_migrations SELECT * FROM jsonb_populate_record(NULL::eb_private.schema_migrations, '" + json.dumps(last) + "')")
        self.assertEqual(self.sql("SELECT jsonb_agg(to_jsonb(m) ORDER BY ordinal) FROM eb_private.schema_migrations m"), ledger)

    def synthetic_peer(self, response, expect_startup=True):
        return synthetic_peer(self.root, response, expect_startup)

    def assert_refused(self, result):
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(result.stderr, b"Local database unavailable\n")
        self.assertNotIn(self.password.encode(), result.stdout + result.stderr)

    def test_authenticated_connection_and_parameterized_unicode_roundtrip(self):
        self.assertEqual(json.loads(self.invoke().stdout), {"ready": True})
        value = "Synthetic ñ 数据 ' ; SELECT 'not SQL'; -- \\ newline\n"
        result = self.invoke("echo", value=value)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), {"value": value})
        self.assertEqual(json.loads(self.invoke().stdout), {"ready": True})

    def test_wrong_password_is_refused_without_secret_or_database_diagnostics(self):
        self.assert_refused(self.invoke(password="synthetic-wrong-password-never-print"))

    def test_wrong_os_peer_expectation_is_refused_before_startup_or_credentials(self):
        with self.synthetic_peer(b"", expect_startup=False) as (directory, observed):
            self.assert_refused(self.invoke("wrong-peer", directory=directory))
        self.assertIsNone(observed["startup"])
        self.assertTrue(observed["closed"])

    def test_hostile_environment_cannot_redirect_real_authenticated_connection(self):
        result = self.invoke(extra_environment={
            "PGHOSTADDR": "127.0.0.1", "PGPORT": "1", "PGSERVICE": "synthetic-missing",
            "PGSERVICEFILE": "synthetic-missing", "PGREQUIREAUTH": "none", "PGOPTIONS": "invalid synthetic options",
        })
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), {"ready": True})

    def test_sql_error_closes_connection_and_does_not_return_partial_success(self):
        result = self.invoke("error", value="synthetic-private-error-never-print")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), {"refused": True, "closed": True})

    def test_query_deadline_closes_stalled_connection(self):
        started = time.monotonic()
        result = self.invoke("stall")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), {"refused": True, "closed": True})
        self.assertLess(time.monotonic() - started, 10)

    def test_untrusted_manifest_is_refused_before_connecting(self):
        result = self.invoke(digest="0" * 64)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(result.stderr, b"Invalid database resources\n")

    def test_downgraded_authentication_is_refused_before_password_or_query(self):
        responses = [
            packet(b"R", struct.pack("!I", 3)),  # cleartext password request
            packet(b"R", struct.pack("!I", 5) + b"salt"),  # MD5 password request
            packet(b"R", struct.pack("!I", 0)) + packet(b"S", b"server_version\x0017.11\0") + packet(b"Z", b"I"),
        ]
        for response in responses:
            with self.subTest(challenge=response[:9]):
                with self.synthetic_peer(response) as (directory, observed):
                    result = self.invoke(directory=directory)
                    self.assert_refused(result)
                self.assertEqual(observed["startup"][:4], struct.pack("!I", 196608))
                self.assertTrue(observed["closed"])
                self.assertTrue(bytes(observed["after"]) in [b"", b"X\x00\x00\x00\x04"],
                                "Peer received a password or query before approved authentication")

    def test_authenticated_server_notices_do_not_expose_private_values(self):
        result = self.invoke("notice", value="synthetic-private-notice-never-print")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), {"value": "ready"})

    def test_stalled_handshake_is_bounded_and_closes_socket(self):
        started = time.monotonic()
        with self.synthetic_peer(b"") as (directory, observed):
            self.assert_refused(self.invoke(directory=directory))
        self.assertTrue(observed["closed"])
        self.assertLess(time.monotonic() - started, 8)

    def test_disconnected_handshake_is_private_and_releases_transport(self):
        # A malformed startup message must not leak the server-provided text.
        with self.synthetic_peer(b"?\x00\x00\x00\x04") as (directory, observed):
            self.assert_refused(self.invoke(directory=directory))
        self.assertTrue(observed["closed"])
        # A new attempt must not retain the previous client transport.
        self.assert_refused(self.invoke(directory=directory))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--with-local-baseline", action="store_true")
    OPTIONS = parser.parse_args()
    if not OPTIONS.with_local_baseline:
        # Standalone connection replays do not require the baseline emitter/Bun.
        # The explicitly selected initialization suite owns that additional case.
        del LocalDatabaseTests.test_z_compiled_baseline_commits_identity_and_refuses_unsafe_replay
    unittest.main(argv=[__file__], verbosity=2)
