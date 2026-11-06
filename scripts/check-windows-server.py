"""Opt-in persistent native Windows servers in exact owned synthetic scopes."""
from contextlib import contextmanager
import argparse
import ctypes
from ctypes import wintypes
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None
spec = importlib.util.spec_from_file_location("server_locations", Path(__file__).with_name("check-windows-locations.py"))
locations = importlib.util.module_from_spec(spec)
spec.loader.exec_module(locations)
processes = locations.resources.password.processes
storage = locations.storage


def run_with_receipt(case, destination, suite=None):
    """Replace stale success before execution; preserve cleanup failure as failure."""
    receipt = {"run": secrets.token_hex(16), "startedAt": time.time(), "status": "running"}
    destination.parent.mkdir(parents=True, exist_ok=True)

    def publish():
        temporary = destination.with_suffix(".pending")
        with temporary.open("w", encoding="utf-8") as output:
            output.write(json.dumps(receipt) + "\n")
            output.flush()
            os.fsync(output.fileno())
        temporary.replace(destination)

    publish()
    result = None
    try:
        selected = suite if suite is not None else unittest.defaultTestLoader.loadTestsFromTestCase(case)
        expected = selected.countTestCases()
        result = storage.NativeTestRunner(verbosity=2).run(selected)
        receipt["tests"] = result.counts()
        if receipt["tests"]["expected"] != expected:
            raise AssertionError("Native suite admission count changed")
        if not hasattr(locations.WindowsLocationTests, "original_scopes"):
            raise AssertionError("Fixture setup did not establish owned scopes")
        receipt.update(locations.WindowsLocationTests.verify_cleanup())
        receipt["status"] = "passed" if result.wasSuccessful() else "failed"
    except BaseException as error:
        receipt["status"] = "failed"
        receipt["receiptErrorType"] = type(error).__name__
        raise
    finally:
        for key in ["observations", "record_owners", "admissions", "refusals", "paths"]:
            receipt[key] = getattr(case, key, [])
        receipt["finishedAt"] = time.time()
        publish()
    return 0 if receipt["status"] == "passed" else 1


class WindowsServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt" or OPTIONS.resources is None or not OPTIONS.manifest_sha256:
            raise RuntimeError("Actual Windows and pinned resources are required")
        locations.WindowsLocationTests.setUpClass()
        cls.fixture = locations.WindowsLocationTests()
        names = ["essential-budget-server-probe", "essential-budget-local-probe"]
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools",
            *[p for name in names for p in ["--bin", name]], "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        cls.binaries = {v["target"]["name"]: Path(v["executable"]) for v in map(json.loads, build.stdout.splitlines())
                        if v.get("reason") == "compiler-artifact" and v.get("executable")}
        if set(cls.binaries) != set(names): raise AssertionError("Server fixture binaries are ambiguous")
        cls.resources = OPTIONS.resources.resolve(strict=True)
        cls.observations = []
        cls.owned_processes = []
        cls.record_owners = []

    @contextmanager
    def scope(self, kind="short"):
        with self.fixture.scope(kind) as (original, fallback, parent):
            expected = "fallback" if kind == "long" else "original"
            self.fixture.seed(original, fallback, expected)
            yield original, fallback, parent

    @contextmanager
    def launch(self, original, fallback, secret, phase="none", port=None, existing=False):
        if port is None:
            with socket.socket() as reservation:
                reservation.bind(("127.0.0.1", 0)); port = reservation.getsockname()[1]
        child = subprocess.Popen([str(self.binaries["essential-budget-server-probe"]), str(original), str(fallback),
                                  str(self.resources), OPTIONS.manifest_sha256, str(port), phase,
                                  "existing" if existing else "initialize"],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 env={k: v for k, v in os.environ.items() if not k.upper().startswith("PG")})
        try:
            if not existing: child.stdin.write(secret); child.stdin.flush()
            initialized = self.response(child)
            self.assertTrue(initialized["initialized"])
            yield child, initialized, port
        finally:
            if child.poll() is None: child.kill()
            child.communicate(timeout=10)

    def response(self, child):
        return locations.resources.response(child)

    def command(self, child, command):
        child.stdin.write(command); child.stdin.flush()
        return self.response(child)

    @contextmanager
    def held(self, pid, resources, data, *, expected_creation=None):
        # Retain this exact process object before crash or shutdown controls.
        # Cleanup uses PostgreSQL signaling, never forced postmaster termination.
        kernel = processes.kernel_api()
        handle = kernel.OpenProcess(0x100000 | 0x1000, False, pid)
        self.assertTrue(handle)
        admitted = False
        try:
            if expected_creation is not None:
                kernel.GetProcessTimes.argtypes = [wintypes.HANDLE, *([ctypes.POINTER(wintypes.FILETIME)] * 4)]
                kernel.GetProcessTimes.restype = wintypes.BOOL
                times = [wintypes.FILETIME() for _ in range(4)]
                self.assertTrue(kernel.GetProcessTimes(handle, *(ctypes.byref(value) for value in times)),
                                "Owned server creation evidence unavailable")
                self.assertEqual((times[0].dwHighDateTime << 32) | times[0].dwLowDateTime,
                                 expected_creation, "Owned server creation identity changed")
                self.assertEqual(kernel.WaitForSingleObject(handle, 0), 258,
                                 "Owned server exited before cleanup admission")
            self.owned_processes.append(pid)
            admitted = True
            yield handle
        finally:
            try:
                if admitted:
                    if kernel.WaitForSingleObject(handle, 0) == 258:
                        deadline = time.monotonic() + 60
                        while kernel.WaitForSingleObject(handle, 0) == 258:
                            self.assertLess(time.monotonic(), deadline, "Exact owned server cleanup exceeded its deadline")
                            subprocess.run([str(Path(resources) / "bin/pg_ctl.exe"), "kill", "INT", str(pid)],
                                           capture_output=True, timeout=5)
                            kernel.WaitForSingleObject(handle, 100)
                    self.assertEqual(kernel.WaitForSingleObject(handle, 0), 0)
            finally:
                self.assertTrue(kernel.CloseHandle(handle))
            if admitted:
                self.assertFalse((Path(data) / "postmaster.pid").exists(), "Supported server cleanup left its record")
                self.observations.append({"heldProcessExited": True, "recordAbsent": True})

    def ready(self, handle, pid, initialized, port, secret, settings=False):
        deadline = time.monotonic() + 40
        record = Path(initialized["data"]) / "postmaster.pid"
        while time.monotonic() < deadline:
            self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 0), 258)
            if record.exists():
                lines = record.read_bytes().splitlines()
                if len(lines) == 8 and lines[7] == b"ready   ": break
            time.sleep(.02)
        else: self.fail("Owned server readiness deadline exceeded")
        self.assertEqual(int(lines[0]), pid)
        self.assertEqual(int(lines[3]), port)
        self.assertTrue(Path(lines[1].decode("utf-8")).samefile(initialized["data"]))
        result = self.connect(pid, initialized, port, secret, "server-settings" if settings else "ready")
        self.assertEqual((result.returncode, result.stderr), (0, b""))
        if not settings:
            self.assertEqual(json.loads(result.stdout), {"ready": True})
            return
        observed = json.loads(json.loads(result.stdout)["value"])
        self.assertTrue(Path(observed.pop("data")).samefile(initialized["data"]))
        self.assertEqual(observed, {"listen": "127.0.0.1", "socket": "", "fsync": "on", "sync": "on",
                                   "fullPages": "on", "password": "scram-sha-256", "statements": "none",
                                   "errors": "panic", "parameters": "0", "checksums": 1,
                                   "role": "eb_supervisor", "database": "postgres"})

    def connect(self, pid, initialized, port, secret, operation):
        return subprocess.run([str(self.binaries["essential-budget-local-probe"]), "connect", "x86_64-pc-windows-msvc",
                               initialized["resources"], OPTIONS.manifest_sha256, str(pid), str(port), operation],
                              input=json.dumps({"role": "eb_supervisor", "database": "postgres",
                                                "password": secret.decode(), "value": ""}).encode(),
                              capture_output=True, timeout=20)

    def test_original_and_fallback_authentication_durability_and_supported_stop(self):
        for kind in ["unicode", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as (original, fallback, _):
                secret = secrets.token_hex(32).encode()
                with self.launch(original, fallback, secret) as (child, initialized, port):
                    started = self.command(child, b"s"); self.assertTrue(started["started"])
                    with self.held(started["pid"], initialized["resources"], initialized["data"]) as handle:
                        self.ready(handle, started["pid"], initialized, port, secret, settings=True)
                        bad = self.connect(started["pid"], initialized, port, secrets.token_hex(32).encode(), "ready")
                        self.assertEqual((bad.returncode, bad.stdout), (1, b""))
                        self.fixture.refused(self.fixture.invoke(original, fallback), "Local storage already in use")
                        token = processes.token_observation(handle)
                        self.assertTrue(token["userOwned"] and token["onlyTraversalEnabled"])
                        self.assertTrue(all(v & 0x10 and not v & 4 for v in token["privilegedGroups"]))
                        for path in [Path(initialized["data"]), Path(initialized["resources"]) / "bin/pg_ctl.exe"]:
                            with self.assertRaises(OSError): path.rename(path.with_name(path.name + "-moved"))
                        output, error = child.communicate(b"q", timeout=70)
                        self.assertEqual((child.returncode, error), (0, b""))
                        self.assertEqual(json.loads(output), {"stopped": True, "repeatedStop": True, "recordAbsent": True})
                        self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 0), 0)

    def test_immediate_drop_uses_supported_shutdown_and_preserves_data(self):
        with self.scope() as (original, fallback, _):
            with self.launch(original, fallback, secrets.token_hex(32).encode()) as (child, initialized, _):
                started = self.command(child, b"s")
                with self.held(started["pid"], initialized["resources"], initialized["data"]) as handle:
                    output, error = child.communicate(b"d", timeout=70)
                    self.assertEqual((child.returncode, output, error), (0, b"", b""))
                    self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 0), 0)
                    self.assertEqual((Path(initialized["data"]) / "PG_VERSION").read_text().strip(), "17")

    def test_crash_before_persistence_cancels_the_exact_child(self):
        for phase in ["suspended", "resumed"]:
            with self.subTest(phase=phase), self.scope() as (original, fallback, _):
                with self.launch(original, fallback, secrets.token_hex(32).encode(), phase) as (child, initialized, _):
                    checkpoint = self.command(child, b"s"); self.assertEqual(checkpoint["checkpoint"], phase)
                    with processes.held_process(checkpoint["pid"]) as handle:
                        before = locations.resources.fallback.cleanup_snapshot(fallback)
                        output, error = child.communicate(b"x", timeout=10)
                        self.assertEqual((child.returncode, output, error), (91, b"", b""))
                        self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)
                    # Cancellation can leave a partial startup record. It is
                    # preserved with this disposable data, never called clean.
                    self.observations.append({"phase": phase, "guardedChildExited": True,
                                              "beforeCrash": before})

    def test_crash_after_persistence_preserves_the_authentic_server(self):
        with self.scope() as (original, fallback, _):
            secret = secrets.token_hex(32).encode()
            with self.launch(original, fallback, secret, "persistent") as (child, initialized, port):
                checkpoint = self.command(child, b"s"); self.assertEqual(checkpoint["checkpoint"], "persistent")
                with self.held(checkpoint["pid"], initialized["resources"], initialized["data"]) as handle:
                    output, error = child.communicate(b"x", timeout=10)
                    self.assertEqual((child.returncode, output, error), (91, b"", b""))
                    self.ready(handle, checkpoint["pid"], initialized, port, secret, settings=True)
                    before = (Path(initialized["data"]) / "postmaster.pid").read_bytes()
                    with self.launch(original, fallback, secret, port=port, existing=True) as (second, _, _):
                        output, error = second.communicate(b"s", timeout=20)
                        self.assertEqual((second.returncode, output, error), (1, b"", b"Local database server unavailable\n"))
                    self.assertEqual((Path(initialized["data"]) / "postmaster.pid").read_bytes(), before)
                    self.ready(handle, checkpoint["pid"], initialized, port, secret)

    def test_existing_record_and_zero_port_are_refused_without_overwrite(self):
        for content, port in [(b"invalid\n", None), (b"", None), (b"999999\n", None), (None, 0)]:
            with self.subTest(content=content, port=port), self.scope() as (original, fallback, _):
                with self.launch(original, fallback, secrets.token_hex(32).encode(), port=port) as (child, initialized, _):
                    record = Path(initialized["data"]) / "postmaster.pid"
                    if content is not None:
                        with record.open("xb") as output_file: output_file.write(content)
                        observed = json.loads(storage.powershell(r"""
$ErrorActionPreference='Stop';$v=[Console]::In.ReadToEnd()|ConvertFrom-Json
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$a=[IO.File]::GetAccessControl($v.path)
$before=$a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq $sid.Value
$a.SetOwner($sid)
[IO.File]::SetAccessControl($v.path,$a)
$a=[IO.File]::GetAccessControl($v.path)
@{ownerBeforeMatched=$before;ownerAfterMatched=($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq $sid.Value);inherited=(-not $a.AreAccessRulesProtected)}|ConvertTo-Json -Compress
""", {"path": str(record)}))
                        self.assertTrue(observed["ownerAfterMatched"] and observed["inherited"])
                        self.assertEqual(record.read_bytes(), content)
                        self.record_owners.append(observed)
                    output, error = child.communicate(b"s", timeout=20)
                    self.assertEqual((child.returncode, output, error), (1, b"", b"Local database server unavailable\n"))
                    if content is None: self.assertFalse(record.exists())
                    else: self.assertEqual(record.read_bytes(), content)

    def test_clean_server_can_restart_without_reinitializing(self):
        with self.scope() as (original, fallback, _):
            secret = secrets.token_hex(32).encode()
            for existing in [False, True]:
                with self.launch(original, fallback, secret, existing=existing) as (child, initialized, port):
                    started = self.command(child, b"s")
                    with self.held(started["pid"], initialized["resources"], initialized["data"]) as handle:
                        self.ready(handle, started["pid"], initialized, port, secret)
                        output, error = child.communicate(b"q", timeout=70)
                        self.assertEqual((child.returncode, error), (0, b""))
                        self.assertTrue(json.loads(output)["stopped"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS = parser.parse_args()
    raise SystemExit(run_with_receipt(WindowsServerTests, ROOT / ".local/database-resource-command-server-scopes.log"))
