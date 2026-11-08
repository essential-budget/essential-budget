"""Opt-in ten-day observations. Profile on stdin; private receipts in Git metadata."""

import argparse
from datetime import datetime, timedelta, timezone
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import uuid

spec = importlib.util.spec_from_file_location("hosted_probe", Path(__file__).with_name("hosted-provisioning.py"))
hosted = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hosted)


class Observation(hosted.Probe):
    def __init__(self, profile, run=None):
        if run is None:
            super().__init__(profile)
            self.ledger["experiment"] = "keep-alive"
            for relative in ("packages/feasibility/probes/keep-alive.py", "packages/feasibility/probes/keep-alive.sql", "packages/feasibility/probes/keep-alive-self.sql", "packages/feasibility/observation-guard.ts", "packages/feasibility/src/observation-window.ts"):
                source = self.repo_root / relative
                target = self.directory / "source" / relative
                target.write_bytes(source.read_bytes())
                self.ledger["source_inputs"][relative] = hashlib.sha256(source.read_bytes()).hexdigest()
            self.save()
            return
        if str(uuid.UUID(run)) != run:
            raise ValueError("Invalid observation ID")
        self.repo_root = Path(__file__).resolve().parents[3]
        root = subprocess.check_output(["git", "rev-parse", "--git-path", "hosted-runs"], text=True, cwd=self.repo_root).strip()
        self.directory = self.repo_root / root / run
        self.ledger = json.loads((self.directory / "ledger.json").read_text())
        if self.ledger.get("experiment") != "keep-alive" or self.ledger["run"] != run:
            raise ValueError("Not an observation receipt")
        self.profile, self.token, self.seed = profile, profile["management_access_token"], profile["project_ref"]
        if not isinstance(self.token, str) or not self.token.startswith("sbp_fc"):
            raise ValueError("Scoped credential required")
        self.run, self.name = run, self.ledger["name"]
        self.target = self.ledger.get("target")
        self.organization = self.ledger.get("organization")
        self.creation_attempted = self.ledger.get("creation_attempted", False)
        if self.target is not None and self.target["seedProjectRef"] != self.seed:
            raise ValueError("Different validation profile")

    def sql(self, label, query, parameters=None):
        body = {"query": query}
        if parameters is not None:
            body["parameters"] = parameters
        status, rows = self.change(label, "POST", "/database/query", body)
        if status != 201:
            raise ValueError("Observation SQL failed")
        return rows

    def start(self, arm):
        self.ledger["arm"] = arm
        status, seed = self.request("read-seed", "GET", "/v1/projects/" + self.seed)
        assert status == 200 and seed["ref"] == self.seed, "Seed identity failed"
        self.organization = seed["organization_slug"]
        assert re.fullmatch(r"[\w-]{1,100}", self.organization), "Invalid organization"
        status, organization = self.request("read-free-plan", "GET", "/v1/organizations/" + self.organization)
        assert status == 200, "Cannot verify free plan"
        self.guard({"kind": "free", "observation": organization})
        status, projects = self.request("free-slot-inventory", "GET", "/v1/projects")
        assert status == 200 and isinstance(projects, list), "Cannot verify free slot"
        assert len([p for p in projects if p.get("status") != "INACTIVE"]) < 2, "No free project slot"
        self.creation_attempted = True
        self.ledger.update(organization=self.organization, creation_attempted=True)
        self.save()
        status, project = self.request("create-observation", "POST", "/v1/projects", {
            "name": self.name, "organization_slug": self.organization,
            "db_pass": secrets.token_urlsafe(36),
            "region_selection": {"type": "specific", "code": "us-east-1"},
        })
        assert status == 201, "Observation creation failed"
        self.adopt(project)
        self.wait_healthy("observation-health")
        self.wait_services()
        status, _ = self.change("disable-signup", "PATCH", "/config/auth", {"disable_signup": True})
        assert status == 200, "Signup configuration failed"
        status, _ = self.change("private-realtime", "PATCH", "/config/realtime", {"private_only": True})
        assert status == 204, "Realtime configuration failed"
        status, keys = self.request("observation-publishable-key", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "Key lookup failed"
        publishable = next(k["api_key"] for k in keys if k.get("type") == "publishable")
        assert publishable.startswith("sb_publishable_"), "Publishable key unavailable"
        self.sql("observation-schema", Path(__file__).with_name("keep-alive.sql").read_text())
        self.sql("reload-observation-schema", "NOTIFY pgrst, 'reload schema'")
        self.ledger.update(publishable_key=publishable, capability=str(uuid.uuid4()))
        self.save()
        # Preflight has its own window; no preflight activity counts toward ten days.
        self.sql("preflight-settings", "INSERT INTO eb_observation.settings VALUES (true, $1, clock_timestamp(), clock_timestamp() + interval '1 hour', $2::uuid, $3, $4)",
                 [arm, self.ledger["capability"], "https://" + self.target["projectRef"] + ".supabase.co", publishable])
        for attempt in range(12):
            try:
                self.ping("preflight-valid")
                break
            except AssertionError:
                if attempt == 11:
                    raise
                time.sleep(5)
        self.ping("preflight-forbidden", str(uuid.uuid4()), 401)
        if arm == "self":
            self.sql("self-scheduler", Path(__file__).with_name("keep-alive-self.sql").read_text())
            for _ in range(12):
                rows = self.sql("self-delivery-readback", "SELECT count(*)::integer AS count FROM eb_observation.receipts")
                if rows == [{"count": 2}]:
                    break
                time.sleep(5)
            else:
                raise TimeoutError("Self delivery not observed")
        now = datetime.now(timezone.utc)
        end = now + timedelta(days=10)
        self.sql("begin-isolated-window", "WITH configured AS (UPDATE eb_observation.settings SET starts_at = $1::timestamptz, ends_at = $2::timestamptz RETURNING singleton) DELETE FROM eb_observation.receipts WHERE EXISTS (SELECT 1 FROM configured)",
                 [now.isoformat(), end.isoformat()])
        self.ledger.update(observation_started_utc=now.isoformat(), observation_ends_utc=end.isoformat(), phase="observing", contaminated=False)
        self.save()
        if arm == "desktop":
            self.tick()
        print("Observation started", arm, now.isoformat(), "until", end.isoformat(), flush=True)

    def ping(self, label, capability=None, expected=200):
        status, result = self.request(label, "POST", "/rest/v1/rpc/fn_eb_observation_ping",
                                      {"capability": capability or self.ledger["capability"]},
                                      {"apikey": self.ledger["publishable_key"]},
                                      "https://" + self.target["projectRef"] + ".supabase.co")
        assert status == expected, "Ping status mismatch"
        if expected == 200:
            assert result is True, "Ping response mismatch"

    def tick(self):
        assert self.ledger["phase"] == "observing", "Observation is not running"
        now = datetime.now(timezone.utc)
        if now >= datetime.fromisoformat(self.ledger["observation_ends_utc"]):
            self.record("activity-deadline", "stopped")
            return
        prior = self.ledger.get("last_attempt_utc")
        if prior is not None:
            elapsed = (now - datetime.fromisoformat(prior)).total_seconds()
            assert elapsed >= 0, "Observation clock moved backward"
            if elapsed < 6 * 60 * 60:
                return
        # Persist before dispatch; an uncertain request is never replayed immediately.
        self.ledger["last_attempt_utc"] = now.isoformat()
        self.save()
        # Control-plane metadata only. Never poll SQL/service health on the self arm.
        self.owned()
        status, project = self.request("observe-lifecycle", "GET", "/v1/projects/" + self.target["projectRef"])
        assert status == 200, "Cannot observe lifecycle"
        self.guard({"kind": "project", "observation": project, "expected": self.target})
        self.record("lifecycle-state", project["status"] if project["status"] in ("ACTIVE_HEALTHY", "INACTIVE", "GOING_DOWN", "COMING_UP", "ACTIVE_UNHEALTHY", "RESTORING") else "unknown")
        if self.ledger["arm"] == "desktop":
            self.ping("desktop-activity")

    def watch(self):
        assert self.ledger["arm"] == "desktop", "Only the desktop arm uses a native watcher"
        while datetime.now(timezone.utc) < datetime.fromisoformat(self.ledger["observation_ends_utc"]):
            try:
                self.tick()
            except Exception as error:
                self.record("desktop-attempt-failed", type(error).__name__)
            time.sleep(60)
        self.record("desktop-watcher", "deadline-stopped")

    def collect(self):
        assert self.ledger["phase"] == "observing", "Observation is not running"
        now = datetime.now(timezone.utc)
        evidence = {"startedMs": int(datetime.fromisoformat(self.ledger["observation_started_utc"]).timestamp() * 1000), "observedMs": int(now.timestamp() * 1000),
                    "activityMs": [], "contaminated": False, "paused": False, "healthy": False}
        initial = subprocess.run(["bun", "packages/feasibility/observation-guard.ts"], input=json.dumps(evidence), text=True, capture_output=True, timeout=10, cwd=self.repo_root)
        assert initial.returncode == 0 and initial.stdout.strip() == "inconclusive", "Ten-day window is incomplete or invalid"
        # Record status before touching the project database. Never resume a paused arm.
        self.owned()
        status, project = self.request("final-control-plane-state", "GET", "/v1/projects/" + self.target["projectRef"])
        assert status == 200, "Cannot observe final state"
        self.ledger["final_state"] = project["status"]
        self.ledger["collected_utc"] = now.isoformat()
        if project["status"] == "ACTIVE_HEALTHY":
            self.ledger["activity_receipts"] = self.sql("final-activity-receipts", "SELECT received_at FROM eb_observation.receipts ORDER BY received_at")
        evidence.update(contaminated=self.ledger["contaminated"], healthy=project["status"] == "ACTIVE_HEALTHY", paused=project["status"] == "INACTIVE" or any(c["check"] == "lifecycle-state" and c["status"] == "INACTIVE" for c in self.ledger["checks"]))
        evidence["activityMs"] = [int(datetime.fromisoformat(r["received_at"]).timestamp() * 1000) for r in self.ledger.get("activity_receipts", [])]
        result = subprocess.run(["bun", "packages/feasibility/observation-guard.ts"], input=json.dumps(evidence), text=True, capture_output=True, timeout=10, cwd=self.repo_root)
        assert result.returncode == 0, "Observation evidence rejected"
        self.ledger["assessment"] = result.stdout.strip()
        self.ledger["phase"] = "collected"
        self.save()
        print("Window assessment:", self.ledger["assessment"], "; review contamination and lifecycle evidence before a product conclusion.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-observation", action="store_true", required=True)
    parser.add_argument("--action", choices=["start", "tick", "watch", "collect", "cleanup"], required=True)
    parser.add_argument("--arm", choices=["self", "desktop"])
    parser.add_argument("--run")
    args = parser.parse_args()
    if (args.action == "start" and (args.arm is None or args.run is not None)) or (args.action != "start" and (args.run is None or args.arm is not None)):
        parser.error("Start requires arm only; other actions require run only")
    os.umask(0o077)
    root = Path(subprocess.check_output(["git", "rev-parse", "--git-path", "hosted-runs"], text=True).strip())
    root.mkdir(mode=0o700, exist_ok=True)
    # Serialize local observation mutations, including restart/uncertain dispatch.
    # This POSIX controller is a desktop-origin fixture, not a product scheduler.
    lock = (root / "observation.lock").open("a")
    try:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("An observation controller is already active")
        sys.exit(1)
    probe = Observation(json.load(sys.stdin), args.run)
    try:
        if args.action == "start":
            probe.start(args.arm)
        else:
            getattr(probe, args.action)()
    except (Exception, KeyboardInterrupt) as error:
        probe.ledger.setdefault("failures", []).append({"action": args.action, "type": type(error).__name__})
        probe.save()
        print("Observation action failed; private receipt retained:", type(error).__name__, flush=True)
        if args.action == "start":
            probe.cleanup()
        sys.exit(1)
