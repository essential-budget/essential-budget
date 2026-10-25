"""Opt-in authenticated Windows adoption, preserving every refused survivor."""
from contextlib import contextmanager
import argparse
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("created_windows_server", Path(__file__).with_name("check-windows-server.py"))
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)
OPTIONS = None


class WindowsAdoptionTests(server.WindowsServerTests):
    @classmethod
    def setUpClass(cls):
        server.OPTIONS = OPTIONS
        super().setUpClass()
        names = ["essential-budget-server-probe", "essential-budget-local-probe", "essential-budget-adoption-probe"]
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools,local-baseline",
            *[p for name in names for p in ["--bin", name]], "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        cls.binaries = {v["target"]["name"]: Path(v["executable"]) for v in map(json.loads, build.stdout.splitlines())
                        if v.get("reason") == "compiler-artifact" and v.get("executable")}
        if set(cls.binaries) != set(names): raise AssertionError("Adoption binaries are ambiguous")
        cls.admissions = []
        cls.refusals = []
        cls.paths = []

    def advance(self, original, fallback, stage, identity=None, pending=False):
        value = server.locations.metadata.record(stage, identity=identity)
        result = self.fixture.invoke(original, fallback, "pending" if pending else "reserve", value)
        self.assertEqual((result.returncode, result.stderr), (0, b""))
        observed = json.loads(result.stdout)
        target = self.fixture.selected(result, original, fallback, observed["location"])
        self.assertEqual((target / ("installation.pending" if pending else "installation.json")).read_text(), value)

    @contextmanager
    def survivor(self, kind="short", schema=True, ready=True):
        with self.scope(kind) as (original, fallback, _):
            secret = secrets.token_hex(32).encode()
            with self.launch(original, fallback, secret) as (creator, initialized, port):
                started = self.command(creator, b"s")
                with self.held(started["pid"], initialized["resources"], initialized["data"]) as handle:
                    self.ready(handle, started["pid"], initialized, port, secret, settings=True)
                    identity = None
                    if schema:
                        identity = self.command(creator, b"i" + secret + secrets.token_hex(32).encode())
                        self.assertEqual(set(identity), {"instance", "user"})
                    output, error = creator.communicate(b"x", timeout=10)
                    self.assertEqual((creator.returncode, output, error), (91, b"", b""))
                    for stage in ["credentials-ready", "cluster-initializing", "cluster-ready"]:
                        self.advance(original, fallback, stage)
                    if schema and ready:
                        for stage in ["schema-ready", "ready"]: self.advance(original, fallback, stage, identity)
                    yield original, fallback, initialized, port, secret, started, handle, identity

    def arguments(self, original, fallback, operation="adopt", path=None):
        return [str(self.binaries["essential-budget-adoption-probe"]), str(original), str(fallback),
                str(self.resources), OPTIONS.manifest_sha256, operation, *([str(path)] if path is not None else [])]

    @contextmanager
    def adopter(self, original, fallback, secret):
        child = subprocess.Popen(self.arguments(original, fallback), stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 env={k: v for k, v in os.environ.items() if not k.upper().startswith("PG")})
        try:
            child.stdin.write(secret); child.stdin.flush()
            admitted = self.response(child)
            self.assertTrue(admitted["adopted"])
            self.admissions.append(admitted)
            yield child, admitted
        finally:
            if child.poll() is None: child.kill()
            child.communicate(timeout=10)

    def refused_adoption(self, fixture, secret=None, expected=None):
        original, fallback, initialized, port, password, started, handle, _ = fixture
        record = Path(initialized["data"]) / "postmaster.pid"
        before = record.read_bytes() if record.exists() else None
        result = subprocess.run(self.arguments(original, fallback), input=(password if secret is None else secret) + b"x",
                                capture_output=True, timeout=30)
        self.assertEqual((result.returncode, result.stdout), (1, b""))
        if expected is not None: self.assertEqual(result.stderr, expected.encode() + b"\n")
        else: self.assertIn(result.stderr, [b"Local database unavailable\n", b"Local database process unavailable\n",
                                           b"Local database server unavailable\n", b"Invalid local storage\n",
                                           b"Local storage unavailable\n", b"Invalid Windows database fallback\n",
                                           b"Invalid local database process state\n"])
        self.assertEqual(server.processes.kernel_api().WaitForSingleObject(handle, 0), 258)
        self.assertEqual(record.read_bytes() if record.exists() else None, before)
        self.refusals.append({"survivorLive": True, "recordUnchanged": True, "error": result.stderr.decode().strip()})

    def sql(self, fixture, sql):
        _, _, initialized, port, password, _, _, _ = fixture
        environment = {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}
        environment["PGPASSWORD"] = password.decode()
        result = subprocess.run([str(Path(initialized["resources"]) / "bin/psql.exe"), "-X", "-w", "-At",
                                 "-h", "127.0.0.1", "-p", str(port), "-U", "eb_supervisor", "-d", "postgres",
                                 "-v", "ON_ERROR_STOP=1"], input=sql.encode(), env=environment,
                                capture_output=True, timeout=20)
        self.assertEqual((result.returncode, result.stderr), (0, b""))
        return result.stdout

    def test_adoption_original_and_fallback_authenticates_identity_and_retains_both_leases(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.survivor(kind) as fixture:
                original, fallback, initialized, _, secret, started, handle, identity = fixture
                with self.adopter(original, fallback, secret) as (child, admitted):
                    self.assertEqual({k: admitted[k] for k in identity}, identity)
                    self.assertEqual(admitted["pid"], started["pid"])
                    self.assertEqual(admitted["creation"], started["creation"])
                    self.fixture.refused(self.fixture.invoke(original, fallback), "Local storage already in use")
                    for path in [Path(initialized["data"]), Path(initialized["resources"]) / "bin/pg_ctl.exe"]:
                        with self.assertRaises(OSError): path.rename(path.with_name(path.name + "-moved"))
                    output, error = child.communicate(b"q", timeout=70)
                    self.assertEqual((child.returncode, error), (0, b""))
                    self.assertEqual(json.loads(output), {"stopped": True, "repeatedStop": True, "recordAbsent": True})
                    self.assertEqual(server.processes.kernel_api().WaitForSingleObject(handle, 0), 0)

    def test_adopted_owner_crash_survives_and_following_drop_stops_same_process(self):
        with self.survivor(ready=False) as fixture:
            original, fallback, _, _, secret, started, handle, identity = fixture
            for command in [b"x", b"d"]:
                with self.adopter(original, fallback, secret) as (child, admitted):
                    self.assertEqual(admitted["pid"], started["pid"])
                    self.assertEqual({k: admitted[k] for k in identity}, identity)
                    output, error = child.communicate(command, timeout=70)
                    self.assertEqual((child.returncode, output, error), (91 if command == b"x" else 0, b"", b""))
                    self.assertEqual(server.processes.kernel_api().WaitForSingleObject(handle, 0), 258 if command == b"x" else 0)

    def test_adoption_never_grants_authority_without_authenticated_installation_marker(self):
        with self.survivor(schema=False) as fixture:
            self.refused_adoption(fixture, expected="Local database unavailable")

    def test_adoption_refuses_credentials_physical_and_logical_identity_and_pending_metadata(self):
        with self.survivor(ready=False) as fixture:
            original, fallback, initialized, _, _, _, _, identity = fixture
            self.refused_adoption(fixture, secret=secrets.token_hex(32).encode(), expected="Local database unavailable")
            metadata = Path(initialized["data"]).parent / "installation.json"
            before = metadata.read_bytes()
            value = json.loads(before)
            try:
                value["installation"] = "019eea3b-04f0-7000-8000-000000000099"
                metadata.write_text(json.dumps(value, sort_keys=True, separators=(",", ":")), encoding="utf-8")
                self.refused_adoption(fixture, expected="Local database unavailable")
                value = json.loads(before); value["stage"] = "ready"
                value["identity"] = {**identity, "user": "019eea3b-04f0-7000-8000-000000000099"}
                metadata.write_text(json.dumps(value, sort_keys=True, separators=(",", ":")), encoding="utf-8")
                self.refused_adoption(fixture, expected="Local database server unavailable")
            finally: metadata.write_bytes(before)
            self.advance(original, fallback, "schema-ready", identity, pending=True)
            self.refused_adoption(fixture, expected="Invalid local storage")

    def test_adoption_refuses_missing_partial_changed_and_foreign_process_observations(self):
        with self.survivor() as fixture:
            _, _, initialized, _, _, _, _, _ = fixture
            record = Path(initialized["data"]) / "postmaster.pid"
            before = record.read_bytes(); fields = before.split(b"\n")
            with socket.socket() as reservation:
                reservation.bind(("127.0.0.1", 0)); unused_port = reservation.getsockname()[1]
                cases = [b"", b"bad\n", b"1\n", b"\n".join(fields[:3]) + b"\n"]
                for index, value in [(0, str(os.getpid()).encode()), (1, b"C:/Windows"),
                                     (3, str(unused_port).encode()), (7, b"starting"), (7, b"stopping")]:
                    changed = fields.copy(); changed[index] = value; cases.append(b"\n".join(changed))
                try:
                    for content in cases:
                        with self.subTest(content=content[:40]):
                            record.write_bytes(content)
                            self.refused_adoption(fixture)
                    held_record = record.with_name("postmaster.fixture-held")
                    record.rename(held_record)
                    try: self.refused_adoption(fixture, expected="Local database server unavailable")
                    finally: held_record.rename(record)
                finally: record.write_bytes(before)

    def test_adoption_checks_authenticated_durability_secret_policy_and_hba_rules(self):
        with self.survivor() as fixture:
            for setting, value in [("synchronous_commit", "off"), ("password_encryption", "md5")]:
                with self.subTest(setting=setting):
                    self.sql(fixture, f"ALTER ROLE eb_supervisor SET {setting} = '{value}';")
                    try: self.refused_adoption(fixture, expected="Local database unavailable")
                    finally: self.sql(fixture, f"ALTER ROLE eb_supervisor RESET {setting};")
            hba = Path(fixture[2]["data"]) / "pg_hba.conf"; before = hba.read_bytes()
            try:
                hba.write_bytes(before + b"\nhost all all 127.0.0.1/32 trust\n")
                self.refused_adoption(fixture, expected="Local database unavailable")
            finally: hba.write_bytes(before)

    def test_changed_observations_after_authentication_never_gain_shutdown_authority(self):
        with self.survivor() as fixture:
            original, fallback, initialized, _, secret, _, handle, _ = fixture
            for name in ["postmaster.pid", "installation.json"]:
                with self.subTest(name=name):
                    path = Path(initialized["data"]) / name if name == "postmaster.pid" else Path(initialized["data"]).parent / name
                    before = path.read_bytes()
                    child = subprocess.Popen(self.arguments(original, fallback, "adopt-checkpoint"), stdin=subprocess.PIPE,
                                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                    try:
                        child.stdin.write(secret); child.stdin.flush()
                        self.assertEqual(self.response(child), {"authenticatedBeforeFinalObservation": True})
                        if name == "postmaster.pid":
                            fields = before.split(b"\n"); fields[2] = str(int(fields[2]) + 1).encode()
                            changed = b"\n".join(fields)
                        else:
                            value = json.loads(before); value["installation"] = "019eea3b-04f0-7000-8000-000000000099"
                            changed = json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
                        path.write_bytes(changed)
                        output, error = child.communicate(b"cx", timeout=30)
                        self.assertEqual((child.returncode, output, error), (1, b"", b"Local database server unavailable\n"))
                        self.assertEqual(server.processes.kernel_api().WaitForSingleObject(handle, 0), 258)
                        self.assertEqual(path.read_bytes(), changed)
                        self.refusals.append({"survivorLive": True, "recordUnchanged": True, "changedAfterAuthentication": name})
                    finally:
                        if child.poll() is None: child.kill()
                        child.communicate(timeout=10)
                        path.write_bytes(before)

    def test_physical_data_identity_accepts_spelling_variants_and_refuses_another_directory(self):
        with self.survivor() as fixture:
            original, fallback, initialized, _, _, _, _, _ = fixture
            data = str(Path(initialized["data"]))
            for path in [data, data.swapcase(), data.replace("\\", "/"), data.removeprefix("\\\\?\\")]:
                result = subprocess.run(self.arguments(original, fallback, "verify-path", path), input=b"",
                                        capture_output=True, timeout=20)
                self.assertEqual((result.returncode, result.stderr), (0, b""))
                self.assertEqual(json.loads(result.stdout), {"physicalDirectoryVerified": True})
                self.paths.append({"sameDirectoryVerified": True})
            for path in [str(Path(data).parent), "relative", "//server/share", str(Path(data) / "missing")]:
                result = subprocess.run(self.arguments(original, fallback, "verify-path", path), input=b"",
                                        capture_output=True, timeout=20)
                self.assertEqual((result.returncode, result.stdout), (1, b""))
                self.paths.append({"foreignOrInvalidDirectoryRefused": True})

    def test_same_physical_data_through_junction_ancestors_and_leaf_is_refused(self):
        for kind in ["short", "long"]:
            with self.subTest(kind=kind), self.survivor(kind) as fixture:
                original, fallback, initialized, port, secret, started, handle, _ = fixture
                data = Path(initialized["data"])
                alias = data.parent.parent / "observed-junction"
                alias.mkdir()
                server.storage.acl(alias, "private")
                self.assertEqual(list(alias.iterdir()), [], "Junction fixture must start empty")
                record = data / "postmaster.pid"
                before = record.read_bytes()
                try:
                    with server.locations.resources.fallback.reparse_writer(alias) as change:
                        for target, observed in [(data.parent, alias / "data"), (data, alias)]:
                            self.assertTrue(change(Path(str(target).removeprefix("\\\\?\\")))[0], "Owned junction setup failed")
                            self.assertTrue(observed.samefile(data), "Junction must reach the same physical data")
                            result = subprocess.run(self.arguments(original, fallback, "verify-path", observed),
                                                    input=b"", capture_output=True, timeout=20)
                            self.assertEqual((result.returncode, result.stdout), (1, b""),
                                             "Same-identity junction observation was accepted")
                            self.assertIn(result.stderr, [b"Invalid local storage\n", b"Local storage unavailable\n"])
                            fields = before.split(b"\n"); fields[1] = str(observed).encode("utf-8")
                            record.write_bytes(b"\n".join(fields))
                            try: self.refused_adoption(fixture)
                            finally: record.write_bytes(before)
                            self.paths.append({"samePhysicalJunctionRefused": True, "location": kind,
                                               "ancestor": observed != alias})
                            self.assertTrue(change()[0], "Owned junction reset failed")
                finally:
                    record.write_bytes(before)
                self.ready(handle, started["pid"], initialized, port, secret)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS = parser.parse_args()
    raise SystemExit(server.run_with_receipt(WindowsAdoptionTests, ROOT / ".local/database-resource-command-adoption-scopes.log"))
