"""Opt-in real packaged WebView/database lifecycle with disposable keychain scopes."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
SERVICE = "org.essentialbudget.desktop.local-postgres"
PRODUCT = "Essential Budget Lifecycle Check"

PROGRESS_TRANSPORT_OBSERVER = r"""
window.__ebProgressNative = null;
window.__ebDataPending = 0;
window.__ebObservedInvoke = (command, args) => {
  const progress = command === 'local_startup_progress';
  if (!progress) window.__ebDataPending++;
  const started = performance.now();
  const record = {state:'pending', started, dataPending:window.__ebDataPending};
  if (progress) window.__ebProgressNative = record;
  const rejected = error => {
    if (!progress) window.__ebDataPending--;
    record.state = 'rejected'; record.elapsedMs = performance.now() - started;
    record.code = ['retry_later','cancelled','invalid_input','capability_unavailable'].includes(error?.code) ? error.code : 'unclassified';
    throw error;
  };
  let invocation;
  try { invocation = window.__TAURI_INTERNALS__.invoke(command, args); }
  catch (error) { return rejected(error); }
  return invocation.then(value => {
    if (!progress) window.__ebDataPending--;
    record.state = 'fulfilled'; record.elapsedMs = performance.now() - started;
    if (progress) {
      record.stringReply = typeof value === 'string';
      try {
        const reply = JSON.parse(value);
        record.jsonReply = true;
        record.correlated = reply?.callId === JSON.parse(args.payload).callId;
        record.protocolMatched = reply?.protocolVersion === 1;
        record.status = ['ok','error'].includes(reply?.status) ? reply.status : 'unclassified';
        const stage = reply?.value?.stage;
        record.stage = ['waiting','preparing','credentials','initializing','recovering','schema','recovery-required','failed'].includes(stage) ? stage : 'unclassified';
        record.code = ['retry_later','cancelled','invalid_input','capability_unavailable'].includes(reply?.error?.code) ? reply.error.code : 'unclassified';
      } catch { record.jsonReply = false; }
    }
    return value;
  }, rejected);
};
"""


def adapter_injection_script(adapter_probe):
    # Driver evaluation can bypass CSP synchronously. Initialize on an ordinary
    # event turn so schema code generation detects the same policy as the app.
    return ("const done = arguments[arguments.length - 1]; setTimeout(() => { try {\n"
            + adapter_probe + "\n" + PROGRESS_TRANSPORT_OBSERVER
            + "\nwindow.__ebLifecycleProbe = window.__EB_LOCAL_BOOTSTRAP_PROBE__({callId: () => crypto.randomUUID(), invoke: window.__ebObservedInvoke}); done(true);\n"
            + "} catch { done(false); } }, 0);")


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def environment():
    return {key: value for key, value in os.environ.items() if not key.upper().startswith("PG")}


def keychain(operation, installation, purpose):
    result = subprocess.run(["security", operation + "-generic-password", "-s", SERVICE,
                             "-a", f"v1/{installation}/{purpose}"],
                            capture_output=True, timeout=20)
    if result.returncode not in (0, 44):
        raise RuntimeError("Scoped fixture keychain operation failed")
    return result.returncode == 0


class Fixture:
    def __init__(self, args):
        self.args = args
        self.work = Path(tempfile.mkdtemp(prefix="packaged-lifecycle-", dir=ROOT / ".local/database-baseline"))
        self.token = secrets.token_hex(24)
        (self.work / "owned-fixture").write_text(self.token)
        self.installation = str(uuid.uuid4())
        self.identifier = "org.essentialbudget.lifecycle." + self.installation
        self.namespace = Path("/tmp").resolve() / ("eb-pg-" + secrets.token_hex(16))
        self.storage = Path.home() / "Library/Application Support" / self.identifier
        self.system_paths = [self.storage,
                             Path.home() / "Library/WebKit" / self.identifier,
                             Path.home() / "Library/Caches" / self.identifier,
                             Path.home() / "Library/Preferences" / (self.identifier + ".plist"),
                             Path.home() / "Library/Saved Application State" / (self.identifier + ".savedState")]
        self.child = None
        self.session = None
        self.package = None
        self.owned = False
        self.log = (self.work / "application.log").open("w")
        self.port = None
        self.paused_initializer = None
        self.ledger = self.work / "ownership.json"

    def keychain(self, operation, purpose):
        return keychain(operation, self.installation, purpose)

    def preflight(self):
        if any(os.path.lexists(path) for path in [*self.system_paths, self.namespace]):
            raise RuntimeError("Disposable application scope already exists")
        for purpose in ["supervisor", "application"]:
            if self.keychain("find", purpose):
                raise RuntimeError("Disposable keychain scope already exists")
        self.ledger.write_text(json.dumps({"installation": self.installation,
                                          "identifier": self.identifier,
                                          "socket": self.namespace.name,
                                          "systemPathsObservedAbsent": True,
                                          "keychainScopesObservedAbsent": ["supervisor", "application"]}) + "\n")
        self.owned = True

    def build(self):
        probe = self.work / "local-bootstrap.js"
        subprocess.run(["bun", "build", "packages/platform/probes/local-bootstrap.ts",
                        "--target", "browser", "--format", "iife", "--outfile", str(probe)],
                       cwd=ROOT, capture_output=True, check=True, timeout=60)
        self.adapter_probe = probe.read_text()
        config = json.loads((ROOT / "apps/desktop/src-tauri/tauri.database.conf.json").read_text())
        config.update(identifier=self.identifier, productName=PRODUCT)
        config["build"]["features"].append("native-lifecycle-test")
        path = self.work / "tauri.fixture.json"
        path.write_text(json.dumps(config) + "\n")
        builder = load("desktop_resources", "build-desktop-resources.py")
        self.package = builder.build(self.args, config=str(path), product_name=PRODUCT, instrumented_fixture=True)
        with (self.package / "Contents/Info.plist").open("rb") as source:
            info = plistlib.load(source)
        if info["CFBundleIdentifier"] != self.identifier:
            raise RuntimeError("Packaged fixture identifier mismatch")
        self.resources = self.package / "Contents/Resources/postgres"
        self.executable = self.package / "Contents/MacOS/essential-budget-desktop"

    def request(self, path, body=None, method=None, timeout=70):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}" + path, data=data,
                                         headers={"Content-Type": "application/json"},
                                         method=method or ("GET" if data is None else "POST"))
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                result = json.load(response)
        except urllib.error.HTTPError as error:
            with (self.work / "driver-errors.jsonl").open("a") as diagnostic:
                diagnostic.write(json.dumps({"path": path, "status": error.code,
                                             "body": error.read(16384).decode("utf-8", errors="replace")}) + "\n")
            raise
        return result["value"]

    def launch(self, expect_refusal=False):
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            self.port = reservation.getsockname()[1]
        diagnostic_start = self.log.tell()
        self.child = subprocess.Popen([str(self.executable)],
                                      env={**environment(), "EB_LIFECYCLE_DRIVER_PORT": str(self.port),
                                           "PGHOST": "unused.invalid", "PGPASSWORD": "synthetic-invalid-inherited-password"},
                                      stdin=subprocess.DEVNULL, stdout=self.log, stderr=self.log)
        if expect_refusal:
            self.child.wait(timeout=30)
            if self.child.returncode == 0 or (self.storage / "data").exists():
                raise RuntimeError("Unreserved packaged fixture was not refused")
            self.log.flush()
            with (self.work / "application.log").open() as diagnostic:
                diagnostic.seek(diagnostic_start)
                if "Invalid packaged lifecycle fixture" not in diagnostic.read():
                    raise RuntimeError("Packaged fixture refusal had an unexpected cause")
            self.child = None
            return
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if self.child.poll() is not None:
                raise RuntimeError("Packaged fixture exited before driver readiness")
            try:
                if self.request("/status", timeout=1)["ready"]:
                    break
            except (OSError, ValueError, KeyError):
                pass
            time.sleep(0.1)
        else:
            raise RuntimeError("Packaged fixture readiness deadline expired")
        self.session = self.request("/session", {"capabilities": {"alwaysMatch": {}}})["sessionId"]
        self.request(f"/session/{self.session}/timeouts", {"script": 60000})
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            try:
                element = self.request(f"/session/{self.session}/element", {
                    "using": "css selector", "value": 'h1, [role="heading"][aria-level="1"]'})["element-6066-11e4-a52e-4f735466cecf"]
                if self.request(f"/session/{self.session}/element/{element}/text") == "Essential Budget":
                    return
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    raise
            time.sleep(0.1)
        raise RuntimeError("Packaged shared UI did not render")

    def reserve(self):
        result = subprocess.run(["cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
                                 "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
                                 "--bin", "essential-budget-storage-probe", "--message-format=json"],
                                cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        binaries = [Path(item["executable"]) for item in map(json.loads, result.stdout.splitlines())
                    if item.get("reason") == "compiler-artifact" and item.get("executable")]
        if len(binaries) != 1:
            raise RuntimeError("Storage reservation fixture is ambiguous")
        subprocess.run([str(binaries[0]), str(self.storage), "installation-write", self.installation, self.namespace.name],
                       input="q", text=True, capture_output=True, check=True, timeout=10)

    def execute(self, payload):
        try:
            result = self.request(f"/session/{self.session}/execute/async", {
                "script": "const done = arguments[arguments.length - 1]; document.documentElement.dataset.lifecycleRequest = 'native-pending'; window.__TAURI_INTERNALS__.invoke('data_execute', {payload: arguments[0]}).then(value => { document.documentElement.dataset.lifecycleRequest = 'native-replied'; done({reply: JSON.parse(value)}); document.documentElement.dataset.lifecycleRequest = 'callback-called'; }).catch(() => { document.documentElement.dataset.lifecycleRequest = 'native-rejected'; done({failed: true}); });",
                "args": [payload]})
        except (OSError, ValueError):
            self.record_execute_failure()
            raise
        if "reply" not in result:
            raise RuntimeError("Packaged data command failed")
        return result["reply"]

    def record_execute_failure(self):
        observation = {"applicationAlive": self.child is not None and self.child.poll() is None,
                       "driverReady": None, "callbackState": None}
        try:
            observation["driverReady"] = self.request("/status", timeout=3)["ready"] is True
            element = self.request(f"/session/{self.session}/element", {
                "using": "css selector", "value": "html"}, timeout=3)["element-6066-11e4-a52e-4f735466cecf"]
            state = self.request(f"/session/{self.session}/element/{element}/attribute/data-lifecycle-request", timeout=3)
            if state in ("native-pending", "native-replied", "callback-called", "native-rejected"):
                observation["callbackState"] = state
        except (OSError, ValueError, KeyError):
            # Diagnostic failure must not replace the original failed scenario.
            pass
        (self.work / "execute-failure.json").write_text(json.dumps(observation) + "\n")

    def probe(self, expression, timeout=70):
        return self.request(f"/session/{self.session}/execute/async", {
            "script": "const done = arguments[arguments.length - 1]; done(" + expression + ");",
            "args": []}, timeout=timeout)

    def initializer_process(self, pid):
        result = subprocess.run(["ps", "-p", str(pid), "-o", "ppid=,pgid=,comm="],
                                capture_output=True, text=True, timeout=5)
        fields = result.stdout.strip().split(maxsplit=2)
        return (result.returncode == 0 and len(fields) == 3 and self.child is not None
                and fields[:2] == [str(self.child.pid), str(pid)]
                and fields[2] == str(self.resources / "bin/initdb"))

    def pause_initializer(self):
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            children = subprocess.run(["pgrep", "-P", str(self.child.pid)], capture_output=True,
                                      text=True, timeout=5)
            for candidate in children.stdout.split():
                pid = int(candidate)
                if self.initializer_process(pid):
                    # This fresh process group belongs to this exact app child.
                    # Pausing also holds initdb's bootstrap child, if present.
                    os.killpg(pid, signal.SIGSTOP)
                    self.paused_initializer = pid
                    return
            time.sleep(0.02)
        raise RuntimeError("Owned initializer was not observed for slow startup proof")

    def resume_initializer(self):
        if self.paused_initializer is not None:
            if not self.initializer_process(self.paused_initializer):
                raise RuntimeError("Paused initializer ownership changed; signal refused")
            os.killpg(self.paused_initializer, signal.SIGCONT)
            self.paused_initializer = None

    def startup_progress(self, unrelated=False):
        method = "unrelatedProgress" if unrelated else "progress"
        started = time.monotonic()
        result = self.request(f"/session/{self.session}/execute/async", {
            "script": "const done = arguments[arguments.length - 1]; window.__ebLifecycleProbe." + method + "().then(done, error => done({failed:true, code:['retry_later','cancelled','invalid_input','capability_unavailable'].includes(error?.code) ? error.code : 'unclassified'}));",
            "args": []})
        # Retain only recognized protocol values, never arbitrary native errors.
        stages = {"waiting", "preparing", "credentials", "initializing", "recovering", "schema", "recovery-required", "failed"}
        codes = {"retry_later", "cancelled", "invalid_input", "capability_unavailable", "unclassified"}
        observation = {"unrelated": unrelated, "recognized": False, "seconds": round(time.monotonic() - started, 3)}
        if isinstance(result, dict):
            if set(result) == {"stage"} and isinstance(result["stage"], str) and result["stage"] in stages:
                observation.update(recognized=True, stage=result["stage"])
            elif set(result) == {"failed", "code"} and result["failed"] is True and isinstance(result["code"], str) and result["code"] in codes:
                observation.update(recognized=True, failed=True, code=result["code"])
        try:
            native = self.probe("window.__ebProgressNative && ({...window.__ebProgressNative, elapsedMs: window.__ebProgressNative.elapsedMs ?? performance.now() - window.__ebProgressNative.started})", timeout=5)
            if isinstance(native, dict) and native.get("state") in ("pending", "fulfilled", "rejected"):
                bounded = {"state": native["state"]}
                for key in ["stringReply", "jsonReply", "correlated", "protocolMatched"]:
                    if type(native.get(key)) is bool: bounded[key] = native[key]
                for key, allowed in [("status", {"ok", "error", "unclassified"}), ("stage", stages | {"unclassified"}), ("code", codes)]:
                    if isinstance(native.get(key), str) and native[key] in allowed: bounded[key] = native[key]
                if type(native.get("dataPending")) is int and 0 <= native["dataPending"] <= 8:
                    bounded["dataPending"] = native["dataPending"]
                elapsed = native.get("elapsedMs")
                if type(elapsed) in (int, float) and 0 <= elapsed <= 120000:
                    bounded["elapsedMs"] = round(elapsed, 3)
                observation["native"] = bounded
        except (OSError, ValueError, KeyError):
            observation["nativeObservationUnavailable"] = True
        with (self.work / "startup-progress-observations.jsonl").open("a") as stream:
            stream.write(json.dumps(observation) + "\n")
        return result

    def initialize_probe(self):
        initialized = self.request(f"/session/{self.session}/execute/async", {
            "script": adapter_injection_script(self.adapter_probe), "args": []})
        if initialized is not True:
            raise RuntimeError("Shared adapter probe initialization failed")

    def slow_bootstrap(self):
        self.initialize_probe()
        if self.probe("window.__ebLifecycleProbe.start()") != 0:
            raise RuntimeError("Unexpected adapter probe state")
        self.pause_initializer()
        try:
            started = time.monotonic()
            # Exceed both the ordinary default and maximum request deadline.
            while time.monotonic() - started < 35:
                if self.probe("window.__ebLifecycleProbe.read(0)") != {"state": "pending"}:
                    raise RuntimeError("Shared adapter abandoned slow local startup")
                time.sleep(0.5)
            for index in range(1, 4):
                if self.probe("window.__ebLifecycleProbe.start()") != index:
                    raise RuntimeError("Unexpected concurrent adapter probe state")
            # Waiters can cancel without terminating the native-owned lifecycle.
            for index in range(1, 4):
                self.probe(f"(window.__ebLifecycleProbe.cancel({index}), true)")
                self.wait_probe(index, {"state": "failed", "code": "cancelled"})
            if self.probe("window.__ebLifecycleProbe.start()") != 4:
                raise RuntimeError("Unexpected bounded-admission probe state")
            self.wait_probe(4, {"state": "failed", "code": "retry_later"})
            if self.probe("window.__ebLifecycleProbe.read(0)") != {"state": "pending"}:
                raise RuntimeError("Cancellation affected the independent startup waiter")
            if self.startup_progress() != {"stage": "initializing"}:
                raise RuntimeError("Progress unavailable while startup admission is occupied")
            if self.startup_progress(unrelated=True) != {"stage": "waiting"}:
                raise RuntimeError("Native progress leaked across connection generations")
            if self.startup_progress() != {"stage": "initializing"}:
                raise RuntimeError("Unrelated progress read changed native startup")
            elapsed = time.monotonic() - started
        finally:
            self.resume_initializer()
        first = self.wait_probe(0)
        if first.get("state") != "ready":
            raise RuntimeError("Slow local startup did not complete through the shared adapter")
        # A real new native request must be admitted after held commands settle.
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            index = self.probe("window.__ebLifecycleProbe.start()")
            retried = self.wait_probe(index)
            if retried == first:
                break
            if retried != {"state": "failed", "code": "retry_later"}:
                raise RuntimeError("Post-cancellation bootstrap returned an unexpected result")
            time.sleep(0.1)
        else:
            raise RuntimeError("Native admission was not released after startup completion")
        for index in range(1, 4):
            self.wait_probe(index, {"state": "failed", "code": "cancelled"})
        if self.startup_progress() != {"stage": "recovery-required"}:
            raise RuntimeError("Committed startup progress did not preserve recovery enrollment")
        (self.work / "slow-bootstrap.json").write_text(json.dumps({
            "verified": True, "heldSeconds": round(elapsed, 3),
            "realSharedAdapter": True, "cancelledWaiters": 3,
            "nativeAdmissionRefusedWhileHeld": True,
            "progressAvailableWhileHeld": True, "progressConnectionIsolated": True,
            "retryIdentityUnchanged": True}) + "\n")
        return first["value"]

    def wait_probe(self, index, expected=None):
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            result = self.probe(f"window.__ebLifecycleProbe.read({index})")
            if result != {"state": "pending"}:
                if expected is not None and result != expected:
                    raise RuntimeError("Shared adapter probe returned an unexpected state")
                return result
            time.sleep(0.05)
        raise RuntimeError("Shared adapter fixture wait expired")

    def bootstrap(self):
        scope = "019eea3b-04f0-7000-8000-000000000042"
        reply = self.execute(json.dumps({"protocolVersion": 1, "callId": scope, "operation": "bootstrap",
                                         "context": {"mode": "local", "connectionId": scope, "generation": 1}, "request": None}))
        record = json.loads((self.storage / "installation.json").read_text())
        stage = record.get("stage")
        if stage not in ("reserved", "credentials-ready", "cluster-initializing", "cluster-ready", "schema-ready", "ready"):
            raise RuntimeError("Unexpected packaged installation stage")
        # Retain only bounded synthetic observations, never credentials, row
        # values, paths or native diagnostics from a failed request.
        with (self.work / "bootstrap-observations.jsonl").open("a") as diagnostic:
            diagnostic.write(json.dumps({"statusOk": reply.get("status") == "ok",
                                         "retryLater": reply.get("error", {}).get("code") == "retry_later",
                                         "recoveryRequired": reply.get("value", {}).get("localRecoveryRequired") is True,
                                         "emptyBudgets": reply.get("value", {}).get("budgets") == [],
                                         "stage": stage,
                                         "databaseDirectoryPresent": (self.storage / "data").is_dir(),
                                         "keychainScopesPresent": [purpose for purpose in ["supervisor", "application"]
                                                                   if self.keychain("find", purpose)]}) + "\n")
        return reply

    def postmaster(self):
        data = self.storage / "data"
        lines = (data / "postmaster.pid").read_text().splitlines()
        if Path(lines[1]) != data or Path(lines[4]) != self.namespace / "socket" or (data / "PG_VERSION").read_text().strip() != "17":
            raise RuntimeError("Owned packaged database identity mismatch")
        return int(lines[0])

    def quit(self):
        try:
            self.request(f"/session/{self.session}/window", method="DELETE")
        except (OSError, ValueError):
            # Closing the final native window may finish the HTTP process before
            # its response. The actual process and database exit are the proof.
            pass
        self.child.wait(timeout=65)
        if self.child.returncode != 0:
            raise RuntimeError("Packaged application exit failed")
        self.child = None
        self.session = None
        if (self.storage / "data/postmaster.pid").exists() or (self.namespace / "socket/.s.PGSQL.5432").exists():
            raise RuntimeError("Packaged exit left the owned database running")

    def scenario(self):
        self.launch(expect_refusal=True)
        self.reserve()
        self.launch()
        if self.execute("{")["error"]["code"] != "invalid_input" or (self.storage / "data").exists():
            raise RuntimeError("Invalid WebView request initialized financial storage")
        slow = self.slow_bootstrap()
        first = self.bootstrap()
        if first["status"] != "ok" or not first["value"]["localRecoveryRequired"] or first["value"]["budgets"]:
            raise RuntimeError("Unexpected packaged recovery-required bootstrap")
        if slow != first["value"]:
            raise RuntimeError("Shared adapter and native bootstrap identities differ")
        record = json.loads((self.storage / "installation.json").read_text())
        if record["installation"] != self.installation or record["identity"] != {"instance": first["value"]["instanceId"], "user": first["value"]["user"]["id"]}:
            raise RuntimeError("Packaged bootstrap identity was not committed")
        for purpose in ["supervisor", "application"]:
            if not self.keychain("find", purpose):
                raise RuntimeError("Packaged credential was not stored in the OS keychain")
        self.quit()
        self.launch()
        if self.bootstrap() != first:
            raise RuntimeError("Packaged relaunch changed committed identity")
        pid = self.postmaster()
        self.child.kill()
        self.child.wait(timeout=10)
        self.child = None
        self.launch()
        if self.bootstrap() != first or self.postmaster() != pid:
            raise RuntimeError("Packaged relaunch did not authenticate the surviving database")
        os.kill(pid, signal.SIGKILL)
        if self.bootstrap()["error"]["code"] != "retry_later" or self.bootstrap() != first:
            raise RuntimeError("Packaged running-worker recovery failed")
        self.quit()

    def cleanup(self):
        if not self.owned:
            self.log.close()
            return
        if (self.work / "owned-fixture").read_text() != self.token:
            raise RuntimeError("Packaged fixture ownership mismatch; cleanup refused")
        owned = json.loads(self.ledger.read_text())
        if owned["installation"] != self.installation or owned["socket"] != self.namespace.name or not owned["systemPathsObservedAbsent"]:
            raise RuntimeError("Packaged fixture ledger mismatch; cleanup refused")
        self.resume_initializer()
        if self.child is not None and self.child.poll() is None:
            self.child.kill()
            self.child.wait(timeout=10)
        data = self.storage / "data"
        if (data / "postmaster.pid").exists():
            self.postmaster()
            subprocess.run([str(self.resources / "bin/pg_ctl"), "-D", str(data), "stop", "-m", "fast", "-w", "-t", "30"],
                           env=environment(), capture_output=True, check=True, timeout=35)
        if (self.namespace / "socket/.s.PGSQL.5432").exists():
            raise RuntimeError("Owned packaged socket remains active; fixture retained")
        for purpose in owned["keychainScopesObservedAbsent"]:
            if purpose not in ("supervisor", "application"):
                raise RuntimeError("Invalid owned keychain purpose")
            if self.keychain("find", purpose):
                if not self.keychain("delete", purpose):
                    raise RuntimeError("Owned keychain cleanup failed")
            if self.keychain("find", purpose):
                raise RuntimeError("Owned keychain remains present")
        for path in [*self.system_paths, self.namespace]:
            if path.is_symlink():
                raise RuntimeError("Linked packaged fixture scope; cleanup refused")
            if path.is_dir():
                shutil.rmtree(path)
            elif path.exists():
                path.unlink()
            if os.path.lexists(path):
                raise RuntimeError("Packaged fixture scope remains present")
        self.log.close()
        (self.work / "cleanup.json").write_text(json.dumps({"verified": True, "ownedKeychainScopesAbsent": 2,
                                                           "databaseAndSocketAbsent": True, "ownedSystemPathsAbsent": True}) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--allow-local-keychain-validation", action="store_true", required=True)
    parser.add_argument("--target", choices=["aarch64-apple-darwin", "x86_64-apple-darwin"], required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--mode", choices=["debug", "release"], default="debug")
    args = parser.parse_args()
    if sys.platform != "darwin":
        raise RuntimeError("Packaged local lifecycle currently requires macOS")
    fixture = Fixture(args)
    passed = False
    try:
        fixture.preflight()
        fixture.build()
        fixture.scenario()
        passed = True
    finally:
        fixture.cleanup()
        (fixture.work / "result.json").write_text(json.dumps({"verified": passed, "target": args.target,
                                                            "mode": args.mode, "instrumentedPackage": True}) + "\n")
    print(json.dumps({"verified": True, "target": args.target, "mode": args.mode,
                      "packagedWebViewLifecycle": True, "ownedResourcesRemoved": True}))


if __name__ == "__main__":
    main()
