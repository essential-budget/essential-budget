"""Opt-in private-channel validation on one guarded free-plan project."""
import argparse
import base64
import fcntl
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import selectors
import signal
import subprocess
import sys
import time
import uuid

spec = importlib.util.spec_from_file_location("hosted_identity", Path(__file__).with_name("hosted-identity.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class RealtimeProbe(module.IdentityProbe):
    def prepare(self):
        self.setup()
        status, _ = self.change("realtime-private-only", "PATCH", "/config/realtime", {"private_only": True})
        assert status == 204, "Private-only configuration failed"
        status, config = self.request("realtime-private-readback", "GET", "/v1/projects/" + self.target["projectRef"] + "/config/realtime")
        assert status == 200 and config["private_only"] is True, "Public channels are not disabled"
        self.migrate()
        status, keys = self.request("realtime-read-api-keys", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "API key retrieval failed"
        self.publishable = next(value["api_key"] for value in keys if value.get("type") == "publishable")
        self.secret = next(value["api_key"] for value in keys if value.get("type") == "secret")
        self.users = {}
        for name in ("owner", "viewer", "unrelated"):
            password = secrets.token_urlsafe(32)
            email = name + "@example.invalid"
            status, user = self.runtime("realtime-create-" + name, "POST", "/auth/v1/admin/users", {"email": email, "password": password, "email_confirm": True}, privileged=True)
            assert status == 200 and str(uuid.UUID(user["id"])) == user["id"], "Synthetic account creation failed"
            self.users[name] = {"id": user["id"], "email": email, "password": password}
        owner = self.users["owner"]["id"]
        status, result = self.runtime("realtime-provision-owner", "POST", "/rest/v1/rpc/fn_provision_first_owner", {"target_user_id": owner}, privileged=True)
        assert status == 200 and result == owner, "Owner provisioning failed"
        self.query("realtime-memberships", "INSERT INTO public.instance_members(user_id,role) VALUES($1::uuid,'member'),($2::uuid,'member')", [self.users["viewer"]["id"], self.users["unrelated"]["id"]])

    def sessions(self):
        result = {}
        for name in ("owner", "unrelated", "viewer"):
            if name == "viewer":
                # A short expiry is confined to this disposable project. Owner controls retain normal tokens.
                status, _ = self.change("realtime-short-test-expiry", "PATCH", "/config/auth", {"jwt_exp": 180})
                assert status == 200, "Test token expiry configuration failed"
                status, config = self.request("realtime-expiry-readback", "GET", "/v1/projects/" + self.target["projectRef"] + "/config/auth")
                assert status == 200 and config["jwt_exp"] == 180, "Test token expiry differs"
            user = self.users[name]
            for attempt in range(6):
                status, session = self.runtime("realtime-signin-" + name, "POST", "/auth/v1/token?grant_type=password", {"email": user["email"], "password": user["password"]})
                assert status == 200 and isinstance(session.get("access_token"), str), "Synthetic sign-in failed"
                encoded = session["access_token"].split(".")[1]
                claims = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
                assert type(claims.get("exp")) is int and type(claims.get("iat")) is int, "Missing issued token timing"
                duration = claims["exp"] - claims["iat"]
                remaining = claims["exp"] - int(time.time())
                self.record("realtime-issued-token-timing-" + name, {"durationSeconds": duration, "remainingSeconds": remaining, "issuedClockDeltaSeconds": claims["iat"] - int(time.time())})
                if name != "viewer":
                    assert remaining > 600, "Positive-control token is too short"
                    break
                if duration == 180:
                    assert 120 <= remaining <= 210, "Issued short token does not match the test clock"
                    break
                if attempt == 5:
                    raise AssertionError("Auth has not issued the configured short token within the bounded wait")
                time.sleep(5)
            result[name] = {"userId": user["id"], "accessToken": session["access_token"]}
        return result

    def scenarios(self):
        sessions = self.sessions()
        owner = sessions["owner"]
        request = {"command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Private synthetic budget", "currency": "USD"}}
        status, receipt = self.runtime("realtime-create-budget", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": request}, owner["accessToken"])
        assert status == 200, "Synthetic budget creation failed"
        self.validate_budget_result(receipt)
        budget_id = receipt["entities"][0]["entity"]["id"]
        self.query("realtime-share-viewer", "INSERT INTO public.budget_access(budget_id,user_id,role) VALUES($1::uuid,$2::uuid,'view')", [budget_id, sessions["viewer"]["userId"]])
        status, bootstrap = self.runtime("realtime-owner-bootstrap", "POST", "/rest/v1/rpc/fn_session_bootstrap", {}, owner["accessToken"])
        assert status == 200, "Owner bootstrap failed"
        self.validate_bootstrap(bootstrap, "ready")
        payload = {"projectReference": self.target["projectRef"], "publishableKey": self.publishable, "sessions": sessions, "budgetId": budget_id}
        # The runtime probe must report a sanitized control request before the privileged revocation.
        child = subprocess.Popen(["bun", "packages/platform/probes/hosted-realtime.ts"], cwd=self.repo_root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
        try:
            child.stdin.write((json.dumps(payload) + "\n").encode())
            child.stdin.flush()
            self.runtime_protocol(child, budget_id, sessions)
        finally:
            if child.poll() is None:
                child.terminate()
                try: child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=10)
            child.stdin.close()
            child.stdout.close()
            child.stderr.close()

    def runtime_protocol(self, child, budget_id, sessions, timeout=300):
        selector = selectors.DefaultSelector()
        selector.register(child.stdout, selectors.EVENT_READ, "stdout")
        selector.register(child.stderr, selectors.EVENT_READ, "stderr")
        deadline = time.monotonic() + timeout
        complete = False
        revoked = False
        pending = b""
        stderr_digest = hashlib.sha256()
        stderr_bytes = 0
        try:
            while selector.get_map() and time.monotonic() < deadline:
                for key, _ in selector.select(timeout=min(1, timeout)):
                    chunk = os.read(key.fileobj.fileno(), 65536)
                    if not chunk:
                        selector.unregister(key.fileobj)
                        continue
                    if key.data == "stderr":
                        stderr_bytes += len(chunk)
                        stderr_digest.update(chunk)
                        assert stderr_bytes <= 262144, "Runtime diagnostics exceed bound"
                        continue
                    pending += chunk
                    assert len(pending) <= 131072, "Runtime output exceeds bound"
                    while b"\n" in pending:
                        line, pending = pending.split(b"\n", 1)
                        assert len(line) <= 65536, "Runtime line exceeds bound"
                        event = json.loads(line)
                        assert isinstance(event, dict), "Malformed runtime protocol"
                        if event.get("kind") == "revoke-viewer":
                            assert event == {"kind": "revoke-viewer"} and not revoked, "Duplicate revocation request"
                            self.query("realtime-revoke-viewer", "DELETE FROM public.budget_access WHERE budget_id=$1::uuid AND user_id=$2::uuid", [budget_id, sessions["viewer"]["userId"]])
                            revoked = True
                            child.stdin.write((json.dumps({"revoked": True}) + "\n").encode())
                            child.stdin.flush()
                        elif event.get("kind") == "check":
                            assert set(event) <= {"kind", "check", "elapsedMs", "remainingSeconds"}, "Unexpected runtime fields"
                            label = event.get("check")
                            assert isinstance(label, str) and re.fullmatch(r"realtime-[a-z-]{1,70}", label), "Unknown runtime check"
                            details = {name: event[name] for name in ("elapsedMs", "remainingSeconds") if name in event}
                            assert all(type(value) is int and 0 <= value <= 300000 for value in details.values()), "Invalid runtime metric"
                            self.record(label, details or "passed")
                        elif event == {"kind": "complete"}:
                            assert revoked, "Revocation scenario not executed"
                            complete = True
                        elif set(event) == {"kind", "code"} and event["kind"] == "failed":
                            assert isinstance(event["code"], str) and re.fullmatch(r"[a-z-]{1,64}", event["code"]), "Invalid runtime failure code"
                            raise AssertionError("Managed realtime runtime failed: " + event["code"])
                        else:
                            raise AssertionError("Managed realtime runtime failed")
            assert time.monotonic() < deadline and complete and not pending, "Managed realtime runtime did not complete"
            assert child.wait(timeout=10) == 0, "Managed realtime runtime exited unsuccessfully"
            self.ledger["runtime_diagnostics"] = {"bytes": stderr_bytes, "sha256": stderr_digest.hexdigest()}
            self.ledger["scenarios"] = "passed"
            self.save()
        finally:
            selector.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    subprocess.run([sys.executable, str(Path(__file__).with_name("realtime-controls.py"))], stdin=subprocess.DEVNULL, check=True, timeout=15)
    common = Path(subprocess.check_output(["git", "rev-parse", "--git-common-dir"], text=True).strip())
    with (common / "hosted-validation.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        probe = RealtimeProbe(json.load(sys.stdin))
        manifest = json.loads((probe.repo_root / "supabase/migrations.json").read_text())
        inputs = ["packages/feasibility/probes/hosted-realtime.py", "packages/feasibility/probes/realtime-controls.py", "packages/feasibility/probes/hosted-identity.py", "packages/platform/probes/hosted-realtime.ts", "supabase/migrations.json", "supabase/resource-inventory.json", "scripts/database-inputs.ts", "scripts/policy/migrations.ts", *[str(path.relative_to(probe.repo_root)) for directory in ("packages/core/src", "packages/platform/src") for path in sorted((probe.repo_root / directory).glob("*.ts"))], *[entry["file"] for entry in manifest["migrations"]]]
        for relative in inputs:
            data = (probe.repo_root / relative).read_bytes()
            destination = probe.directory / "source" / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
            probe.ledger["source_inputs"][relative] = hashlib.sha256(data).hexdigest()
        probe.ledger["realtime_started_utc"] = datetime.now(timezone.utc).isoformat()
        probe.save()
        failed = False
        def interrupted(_signum, _frame):
            raise KeyboardInterrupt
        signal.signal(signal.SIGTERM, interrupted)
        try:
            probe.prepare()
            probe.scenarios()
            for relative, digest in probe.ledger["source_inputs"].items():
                assert hashlib.sha256((probe.repo_root / relative).read_bytes()).hexdigest() == digest, "Runtime source changed during verification"
        except (Exception, KeyboardInterrupt) as error:
            failed = True
            failure = {"stage": "realtime", "type": type(error).__name__}
            if type(error) is AssertionError:
                failure["reason"] = str(error)
            probe.ledger.setdefault("failures", []).append(failure)
            probe.save()
            print("Hosted realtime check failed:", json.dumps(failure), flush=True)
        try:
            probe.cleanup()
        except (Exception, KeyboardInterrupt) as error:
            failed = True
            probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
            probe.save()
            print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
        print("Hosted realtime proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
        sys.exit(1 if failed else 0)
