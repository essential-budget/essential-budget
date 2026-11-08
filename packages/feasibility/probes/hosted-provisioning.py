"""Opt-in, free-plan-only hosted feasibility. Credentials arrive only on stdin."""

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Probe:
    def __init__(self, profile, state_root=None):
        self.repo_root = Path(__file__).resolve().parents[3]
        self.profile = profile
        self.token = profile["management_access_token"]
        self.seed = profile["project_ref"]
        if not isinstance(self.token, str) or not self.token.startswith("sbp_fc"):
            raise ValueError("A scoped Management API token is required")
        if not re.fullmatch(r"[a-z]{20}", self.seed):
            raise ValueError("Invalid seed reference")
        self.run = str(uuid.uuid4())
        self.name = "eb-probe-" + self.run
        root = subprocess.check_output(
            ["git", "rev-parse", "--git-path", "hosted-runs"], text=True
        ).strip()
        self.directory = Path(state_root or root) / self.run
        self.directory.mkdir(parents=True, mode=0o700)
        self.ledger = {"run": self.run, "started_utc": datetime.now(timezone.utc).isoformat(),
                       "name": self.name, "mode": "hosted", "checks": [], "cleanup": "not-created"}
        self.target = None
        self.organization = None
        self.creation_attempted = False
        inputs = ["packages/feasibility/probes/hosted-provisioning.py", "packages/feasibility/probes/realtime.ts", "packages/feasibility/probes/authenticated-function.js", "packages/feasibility/src/hosted-target.ts", "packages/feasibility/src/realtime-reply.ts", "packages/feasibility/src/disposable-target.ts", "packages/feasibility/hosted-guard.ts", "bun.lock"]
        self.ledger["source_inputs"] = {}
        for relative in inputs:
            source = self.repo_root / relative
            target = self.directory / "source" / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            self.ledger["source_inputs"][relative] = hashlib.sha256(source.read_bytes()).hexdigest()
        self.save()

    def save(self):
        path = self.directory / "ledger.json"
        path.write_text(json.dumps(self.ledger, indent=2))
        path.chmod(0o600)

    def record(self, label, status):
        self.ledger["checks"].append({"check": label, "status": status, "at_utc": datetime.now(timezone.utc).isoformat()})
        self.save()
        print(label, status, flush=True)

    def request(self, label, method, path, body=None, headers=None, origin=None):
        origin = origin or "https://api.supabase.com"
        if origin != "https://api.supabase.com" and (
            self.target is None or origin != "https://" + self.target["projectRef"] + ".supabase.co"
        ):
            raise ValueError("Unapproved request origin")
        if not path.startswith("/") or path.startswith("//"):
            raise ValueError("Invalid request path")
        outgoing = {"Accept": "application/json"}
        if origin == "https://api.supabase.com":
            outgoing["Authorization"] = "Bearer " + self.token
        if body is not None and not isinstance(body, bytes):
            outgoing["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        outgoing.update(headers or {})
        request = urllib.request.Request(origin + path, data=body, method=method, headers=outgoing)
        try:
            response = urllib.request.build_opener(NoRedirect).open(request, timeout=30)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            status = response.code
            raw = response.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            raise ValueError("Response exceeds probe bound")
        self.record(label, status)
        if not raw:
            return status, None
        try:
            return status, json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            return status, None

    def guard(self, body):
        result = subprocess.run(["bun", "packages/feasibility/hosted-guard.ts"],
                                input=json.dumps(body), text=True, capture_output=True, timeout=10, cwd=self.repo_root)
        if result.returncode:
            diagnostic = {"kind": body.get("kind"), "exit_code": result.returncode,
                          "stdout_sha256": hashlib.sha256(result.stdout.encode()).hexdigest(),
                          "stderr_sha256": hashlib.sha256(result.stderr.encode()).hexdigest()}
            if body.get("kind") == "project" and isinstance(body.get("observation"), dict):
                observed, expected = body["observation"], body["expected"]
                diagnostic["identity_matches"] = {
                    "id": observed.get("id") == expected["projectId"],
                    "ref": observed.get("ref") == expected["projectRef"],
                    "organization": observed.get("organization_slug") == expected["organizationSlug"],
                    "name": observed.get("name") == "eb-probe-" + expected["runToken"],
                }
            if body.get("kind") == "absent" and isinstance(body.get("observation"), dict):
                listing = body["observation"]
                projects = listing.get("projects")
                pagination = listing.get("pagination")
                diagnostic["listing_shape"] = {"projects_array": isinstance(projects, list), "pagination_object": isinstance(pagination, dict)}
                if isinstance(projects, list):
                    diagnostic["listing_shape"].update(length=len(projects), target_present=any(isinstance(p, dict) and p.get("ref") == body["expectedRef"] for p in projects))
                if isinstance(pagination, dict):
                    for field in ("offset", "count", "limit"):
                        value = pagination.get(field)
                        diagnostic["listing_shape"][field] = value if type(value) is int else "invalid"
            self.ledger.setdefault("guard_failures", []).append(diagnostic)
            self.save()
            print("Hosted guard rejection", json.dumps(diagnostic), flush=True)
            raise ValueError("Hosted ownership or free-plan guard rejected the input")

    def owned(self):
        for attempt in range(3):
            status, project = self.request("observe-owned-project", "GET", "/v1/projects/" + self.target["projectRef"])
            if status != 200:
                raise ValueError("Cannot observe disposable project")
            try:
                self.guard({"kind": "project", "observation": project, "expected": self.target})
                return
            except ValueError:
                if attempt == 2: raise
                self.record("ownership-reconciliation", "retry")
                time.sleep(5)

    def change(self, label, method, suffix, body=None, headers=None):
        self.owned()
        return self.request(label, method, "/v1/projects/" + self.target["projectRef"] + suffix, body, headers)

    def adopt(self, project):
        target = {"runToken": self.run, "projectId": project["id"], "projectRef": project["ref"],
                  "seedProjectRef": self.seed, "organizationSlug": self.organization}
        self.guard({"kind": "project", "observation": project, "expected": target})
        self.target = target
        self.ledger.update(target=target, cleanup="required")
        self.save()

    def wait_healthy(self, label):
        for _ in range(60):
            status, body = self.request(label, "GET", "/v1/projects/" + self.target["projectRef"])
            if status == 200:
                state = body.get("status")
                self.record(label + "-state", state if state in ("ACTIVE_HEALTHY", "COMING_UP", "RESTORING", "INACTIVE", "ACTIVE_UNHEALTHY") else "unrecognized")
            if status == 200 and body.get("status") == "ACTIVE_HEALTHY":
                return
            time.sleep(5)
        raise TimeoutError("Project health deadline exceeded")

    def wait_services(self):
        for _ in range(40):
            status, services = self.request("individual-service-health", "GET", "/v1/projects/" + self.target["projectRef"] + "/health?services=auth&services=db&services=rest&services=realtime")
            if status in (400, 401, 403):
                self.record("service-health-rejection-fields", [field for field in ("services", "timeout_ms", "permission", "integer", "array") if field in json.dumps(services).lower()])
                raise ValueError("Service health request rejected")
            if status == 200:
                result = subprocess.run(["bun", "packages/feasibility/hosted-guard.ts"], input=json.dumps({"kind": "services", "observation": services}), text=True, capture_output=True, timeout=10, cwd=self.repo_root)
                if result.returncode == 0: return
            time.sleep(5)
        raise TimeoutError("Individual service health deadline exceeded")

    def run_management_setup(self):
        status, seed = self.request("read-seed", "GET", "/v1/projects/" + self.seed)
        assert status == 200 and seed["ref"] == self.seed, "Seed identity failed"
        self.organization = seed["organization_slug"]
        assert re.fullmatch(r"[\w-]{1,100}", self.organization), "Invalid organization"
        status, organization = self.request("read-free-organization", "GET", "/v1/organizations/" + self.organization)
        assert status == 200, "Organization read failed"
        self.guard({"kind": "free", "observation": organization})
        status, regions = self.request("available-regions", "GET", "/v1/projects/available-regions?organization_slug=" + self.organization)
        assert status == 200 and any(r["code"] == "us-east-1" for r in regions["all"]["specific"]), "Region unavailable"
        self.creation_attempted = True
        self.ledger["organization"] = self.organization
        self.save()
        status, project = self.request("create-project", "POST", "/v1/projects", {
            "name": self.name, "organization_slug": self.organization,
            "db_pass": secrets.token_urlsafe(36),
            "region_selection": {"type": "specific", "code": "us-east-1"},
        })
        assert status == 201, "Project creation failed"
        self.adopt(project)
        self.wait_healthy("creation-health")
        for label, query in [
            ("health-comma", "services=auth,db,rest,realtime"),
            ("health-comma-timeout", "services=auth,db,rest,realtime&timeout_ms=10000"),
            ("health-array-timeout", "services=auth&services=db&services=rest&services=realtime&timeout_ms=10000"),
        ]:
            status, body = self.request(label, "GET", "/v1/projects/" + self.target["projectRef"] + "/health?" + query)
            if status == 400:
                self.record(label + "-validation-fields", [field for field in ("services", "timeout_ms", "integer", "array") if field in json.dumps(body).lower()])
        self.wait_services()
        status, _ = self.change("disable-signup", "PATCH", "/config/auth", {"disable_signup": True})
        assert status == 200, "Signup configuration failed"
        status, _ = self.change("private-realtime", "PATCH", "/config/realtime", {"private_only": True})
        assert status == 204, "Realtime configuration failed"
        for suffix, key in [("/config/auth", "disable_signup"), ("/config/realtime", "private_only")]:
            status, config = self.request("verify-" + key, "GET", "/v1/projects/" + self.target["projectRef"] + suffix)
            assert status == 200 and config[key] is True, "Configuration readback failed"

        migration_key = str(uuid.uuid4())
        bad_sql = "CREATE TABLE public.eb_failed_migration(id integer); SELECT 1/0;"
        status, _ = self.change("failed-migration", "POST", "/database/migrations", {"query": bad_sql, "name": "eb_failure"}, {"Idempotency-Key": migration_key})
        assert status >= 400, "Deliberately invalid migration unexpectedly passed"
        status, rows = self.change("verify-migration-rollback", "POST", "/database/query", {
            "query": "SELECT to_regclass('public.eb_failed_migration') IS NULL AS rolled_back;", "read_only": True})
        assert status == 201 and rows == [{"rolled_back": True}], "Failed migration was not atomic"
        migration = {"query": "CREATE TABLE public.eb_probe_marker(id integer PRIMARY KEY); ALTER TABLE public.eb_probe_marker ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.eb_probe_marker FROM anon, authenticated; INSERT INTO public.eb_probe_marker VALUES (1);", "name": "eb_success"}
        status, _ = self.change("retry-migration", "POST", "/database/migrations", migration, {"Idempotency-Key": migration_key})
        assert status == 200, "Migration retry failed"
        status, replay_error = self.change("repeat-non-idempotent-migration", "POST", "/database/migrations", migration, {"Idempotency-Key": migration_key})
        assert status == 400, "Observed non-idempotent replay contract changed"
        assert "already exists" in json.dumps(replay_error).lower(), "Replay error requires investigation"
        self.record("migration-replay-error", "duplicate-object")
        status, rows = self.change("verify-one-write", "POST", "/database/query", {"query": "SELECT count(*)::integer AS count FROM public.eb_probe_marker;", "read_only": True})
        assert status == 201 and rows == [{"count": 1}], "Migration duplicated the write"
        status, history = self.request("migration-history", "GET", "/v1/projects/" + self.target["projectRef"] + "/database/migrations")
        assert status == 200 and sum(m.get("name") == "eb_success" for m in history) == 1, "Migration history was duplicated"

    def run_permission_scenario(self):
        restricted = self.profile.get("management_read_only_token")
        if restricted is None:
            self.record("restricted-token-permission", "pending-credential")
            return False
        assert isinstance(restricted, str) and restricted.startswith("sbp_fc") and restricted != self.token, "Separate restricted token required"
        headers = {"Authorization": "Bearer " + restricted}
        prefix = "/v1/projects/" + self.target["projectRef"]
        status, project = self.request("restricted-token-project-read", "GET", prefix, headers=headers)
        assert status == 200, "Restricted token must first prove valid project access"
        self.guard({"kind": "project", "observation": project, "expected": self.target})
        self.owned()
        status, _ = self.request("restricted-token-write-denied", "PATCH", prefix + "/config/auth", {"disable_signup": True}, headers)
        assert status == 403, "Restricted credential write was not forbidden"
        status, config = self.request("verify-denied-write-state", "GET", prefix + "/config/auth")
        assert status == 200 and config["disable_signup"] is True, "Configuration changed after denied write"
        self.record("restricted-token-permission", "passed")
        return True

    def run_hosted_runtime(self):
        status, keys = self.request("read-api-keys", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "Key retrieval failed"
        publishable = next(k["api_key"] for k in keys if k.get("type") == "publishable")
        secret = next(k["api_key"] for k in keys if k.get("type") == "secret")
        origin = "https://" + self.target["projectRef"] + ".supabase.co"
        status, denial = self.request("reject-public-signup", "POST", "/auth/v1/signup", {"email": "signup@example.invalid", "password": secrets.token_urlsafe(32)}, {"apikey": publishable}, origin)
        assert status == 422 and isinstance(denial, dict) and denial.get("error_code") == "signup_disabled", "Signup-disabled error was not established"
        self.record("public-signup-denial", "signup_disabled")
        password = secrets.token_urlsafe(32)
        self.owned()
        status, owner = self.request("bootstrap-owner", "POST", "/auth/v1/admin/users", {"email": "owner@example.invalid", "password": password, "email_confirm": True}, {"apikey": secret, "Authorization": "Bearer " + secret}, origin)
        assert status == 200 and re.fullmatch(r"[a-f0-9-]{36}", owner["id"]), "Owner bootstrap failed"
        status, _ = self.change("owner-schema", "POST", "/database/migrations", {"name": "eb_owner", "query": "CREATE TABLE public.eb_probe_owner(user_id uuid PRIMARY KEY REFERENCES auth.users(id)); ALTER TABLE public.eb_probe_owner ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.eb_probe_owner FROM anon, authenticated; GRANT SELECT ON public.eb_probe_owner TO authenticated; CREATE POLICY own_identity ON public.eb_probe_owner FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));"}, {"Idempotency-Key": str(uuid.uuid4())})
        assert status == 200, "Owner schema failed"
        status, _ = self.change("owner-role", "POST", "/database/query", {"query": "INSERT INTO public.eb_probe_owner(user_id) VALUES ($1::uuid);", "parameters": [owner["id"]]})
        assert status == 201, "Owner role failed"
        status, session = self.request("owner-signin", "POST", "/auth/v1/token?grant_type=password", {"email": "owner@example.invalid", "password": password}, {"apikey": publishable}, origin)
        assert status == 200 and isinstance(session.get("access_token"), str), "Owner sign-in failed"
        status, rows = self.request("owner-role-readback", "GET", "/rest/v1/eb_probe_owner?select=user_id", headers={"apikey": publishable, "Authorization": "Bearer " + session["access_token"]}, origin=origin)
        assert status == 200 and rows == [{"user_id": owner["id"]}], "Owner role readback failed"
        status, _ = self.change("realtime-owner-policy", "POST", "/database/migrations", {"name": "eb_realtime", "query": "CREATE POLICY eb_probe_broadcast_read ON realtime.messages FOR SELECT TO authenticated USING (extension = 'broadcast' AND (SELECT realtime.topic()) = 'eb-probe' AND EXISTS (SELECT 1 FROM public.eb_probe_owner WHERE user_id = (SELECT auth.uid())));"}, {"Idempotency-Key": str(uuid.uuid4())})
        assert status == 200, "Realtime authorization policy failed"
        self.wait_services()
        status, state = self.change("realtime-partition-observation", "POST", "/database/query", {"query": "SELECT CURRENT_DATE::text AS database_date, count(*)::integer AS partition_count FROM pg_inherits WHERE inhparent = 'realtime.messages'::regclass;", "read_only": True})
        assert status == 201 and isinstance(state, list) and len(state) == 1, "Realtime partition observation failed"
        observation = state[0]
        assert re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", observation["database_date"]), "Invalid database date observation"
        assert type(observation["partition_count"]) is int and 0 <= observation["partition_count"] <= 10000, "Invalid partition count observation"
        self.record("realtime-partition-state", {"database_date": observation["database_date"], "partition_count": observation["partition_count"]})
        for attempt in range(6):
            realtime = subprocess.run(["bun", "packages/feasibility/probes/realtime.ts"], input=json.dumps({"projectRef": self.target["projectRef"], "publishableKey": publishable, "accessToken": session["access_token"]}), text=True, capture_output=True, timeout=60, cwd=self.repo_root)
            print(realtime.stdout, end="", flush=True)
            print(realtime.stderr, end="", flush=True)
            if realtime.returncode != 2: break
            time.sleep(min(30, 5 * (attempt + 1)))
        self.record("realtime-protocol", "passed" if realtime.returncode == 0 else "failed")
        for label, authorization, expected in [("function-anonymous", None, 401), ("function-forged", "Bearer invalid-fixture-token", 401), ("function-owner", "Bearer " + session["access_token"], 200)]:
            headers = {"apikey": publishable}
            if authorization: headers["Authorization"] = authorization
            status, body = self.request(label, "POST", "/functions/v1/eb-probe", {}, headers, origin)
            assert status == expected, "Function authentication contract failed"
            if expected == 200: assert body == {"authenticated": True, "fixture": "essential-budget"}
        return realtime.returncode == 0

    def run_management_lifecycle(self):
        status, _ = self.change("pause-project", "POST", "/pause")
        assert status == 200, "Pause failed"
        for _ in range(60):
            status, state = self.request("pause-health", "GET", "/v1/projects/" + self.target["projectRef"])
            if status == 200 and state["status"] == "INACTIVE": break
            time.sleep(5)
        else: raise TimeoutError("Pause deadline exceeded")
        status, _ = self.change("resume-project", "POST", "/restore")
        assert status == 200, "Resume failed"
        self.wait_healthy("resume-health")

    def run_scenarios(self):
        self.run_management_setup()
        permissions_passed = self.run_permission_scenario()
        self.deploy_function()
        runtime_passed = self.run_hosted_runtime()
        self.run_management_lifecycle()
        assert runtime_passed, "Realtime protocol scenario failed"
        assert permissions_passed, "Restricted-token permission scenario pending"
        self.ledger["scenarios"] = "passed"
        self.save()

    def deploy_function(self):
        boundary = "eb-probe-" + self.run
        source = Path(__file__).with_name("authenticated-function.js").read_bytes()
        metadata = json.dumps({"entrypoint_path": "index.js", "name": "eb-probe", "verify_jwt": True})
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="index.js"\r\nContent-Type: application/javascript\r\n\r\n').encode() + source + f'\r\n--{boundary}--\r\n'.encode()
        status, deployed = self.change("deploy-authenticated-function", "POST", "/functions/deploy?slug=eb-probe", body, {"Content-Type": "multipart/form-data; boundary=" + boundary})
        assert status == 201 and deployed["verify_jwt"] is True and deployed["status"] == "ACTIVE", "Function deployment failed"

    def cleanup(self):
        if self.target is None and self.creation_attempted:
            status, listing = self.request("reconcile-creation", "GET", "/v1/organizations/" + self.organization + "/projects")
            assert status == 200 and isinstance(listing, dict), "Creation reconciliation unavailable"
            projects = listing["projects"]
            assert listing["pagination"]["count"] == len(projects), "Incomplete creation reconciliation"
            matches = [p for p in projects if p.get("name") == self.name]
            assert len(matches) <= 1, "Ambiguous creation; cleanup refused"
            if matches:
                ref = matches[0]["ref"]
                assert re.fullmatch(r"[a-z]{20}", ref), "Invalid reconciled reference"
                status, project = self.request("reconcile-project-identity", "GET", "/v1/projects/" + ref)
                assert status == 200, "Cannot reconcile project identity"
                self.adopt(project)
        if self.target is not None:
            status, _ = self.change("delete-disposable-project", "DELETE", "")
            assert status == 200, "Project cleanup failed"
            for attempt in range(12):
                status, listing = self.request("verify-project-absent", "GET", "/v1/organizations/" + self.organization + "/projects?limit=100&offset=0")
                assert status == 200, "Organization project list unavailable"
                try:
                    self.guard({"kind": "absent", "observation": listing, "expectedRef": self.target["projectRef"]})
                    break
                except ValueError:
                    if attempt == 11: raise
                    self.record("absence-reconciliation", "retry")
                    time.sleep(5)
        self.ledger["cleanup"] = "complete"
        self.save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-provisioning", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = Probe(json.load(sys.stdin))
    probe.ledger["source_sha256"] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    probe.save()
    failed = False
    for stage, action in [("scenarios", probe.run_scenarios), ("cleanup", probe.cleanup)]:
        try:
            action()
        except (Exception, KeyboardInterrupt) as error:
            failed = True
            failure = {"stage": stage, "type": type(error).__name__}
            safe_messages = {"Hosted ownership or free-plan guard rejected the input", "Unapproved request origin", "Invalid request path", "Response exceeds probe bound", "Service health request rejected", "Project health deadline exceeded", "Pause deadline exceeded", "Individual service health deadline exceeded"}
            if str(error) in safe_messages or type(error) is AssertionError:
                failure["reason"] = str(error)
            probe.ledger.setdefault("failures", []).append(failure)
            probe.save()
            print("Hosted stage failed:", json.dumps(failure), flush=True)
    if failed:
        print("Hosted proof incomplete; private receipt retained.")
        sys.exit(1)
    print("Hosted proof and guarded cleanup passed.")
