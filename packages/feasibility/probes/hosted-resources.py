"""Opt-in free-plan Edge measurements; private credentials arrive only on stdin."""

import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
from urllib.parse import urlencode
import uuid

spec = importlib.util.spec_from_file_location("hosted_provisioning", Path(__file__).with_name("hosted-provisioning.py"))
provisioning = importlib.util.module_from_spec(spec)
spec.loader.exec_module(provisioning)


class ResourceProbe(provisioning.Probe):
    def __init__(self, profile, samples):
        super().__init__(profile)
        self.samples = samples
        self.ledger["purpose"] = "00.4 hosted resource measurements"
        for name in ("hosted-resources.py", "hosted-resource-function.ts"):
            source = Path(__file__).with_name(name)
            (self.directory / name).write_bytes(source.read_bytes())
            self.ledger["source_inputs"]["packages/feasibility/probes/" + name] = hashlib.sha256(source.read_bytes()).hexdigest()
        source = Path(__file__).with_name("resource") / "dist" / "index.js"
        self.source = source.read_bytes()
        (self.directory / "resource-function.js").write_bytes(self.source)
        self.ledger["resource_bundle_sha256"] = hashlib.sha256(self.source).hexdigest()
        self.save()

    def preflight(self):
        status, seed = self.request("resource-preflight-seed", "GET", "/v1/projects/" + self.seed)
        assert status == 200 and seed["ref"] == self.seed, "Seed identity unavailable"
        organization = seed["organization_slug"]
        assert re.fullmatch(r"[\w-]{1,100}", organization), "Invalid organization"
        status, listing = self.request("resource-no-active-probe", "GET", "/v1/organizations/" + organization + "/projects?limit=100&offset=0")
        assert status == 200 and isinstance(listing, dict), "Project listing unavailable"
        assert listing["pagination"]["count"] == len(listing["projects"]) and listing["pagination"]["offset"] == 0, "Incomplete project listing"
        assert not any(project.get("name", "").startswith("eb-probe-") for project in listing["projects"]), "Previous hosted probe still present"

    def authenticate(self):
        status, keys = self.request("resource-read-keys", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "Project keys unavailable"
        public = next(key["api_key"] for key in keys if key.get("type") == "publishable")
        secret = next(key["api_key"] for key in keys if key.get("type") == "secret")
        origin = "https://" + self.target["projectRef"] + ".supabase.co"
        password = secrets.token_urlsafe(32)
        self.owned()
        status, owner = self.request("resource-bootstrap-owner", "POST", "/auth/v1/admin/users", {"email": "owner@example.invalid", "password": password, "email_confirm": True}, {"apikey": secret, "Authorization": "Bearer " + secret}, origin)
        assert status == 200 and re.fullmatch(r"[a-f0-9-]{36}", owner["id"]), "Owner bootstrap failed"
        status, session = self.request("resource-owner-signin", "POST", "/auth/v1/token?grant_type=password", {"email": "owner@example.invalid", "password": password}, {"apikey": public}, origin)
        assert status == 200 and isinstance(session.get("access_token"), str), "Owner sign-in failed"
        return origin, public, {"apikey": public, "Authorization": "Bearer " + session["access_token"]}

    def deploy_resource_function(self, slug):
        assert re.fullmatch(r"eb-resource-(control|age[48]-[1-3]|image2-[1-3])", slug), "Invalid fixture slug"
        boundary = "eb-resource-" + str(uuid.uuid4())
        metadata = json.dumps({"entrypoint_path": "index.js", "name": slug, "verify_jwt": True})
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="index.js"\r\nContent-Type: application/javascript\r\n\r\n').encode() + self.source + f'\r\n--{boundary}--\r\n'.encode()
        status, response = self.change("deploy-" + slug, "POST", "/functions/deploy?slug=" + slug, body, {"Content-Type": "multipart/form-data; boundary=" + boundary})
        (self.directory / (slug + "-deployment.json")).write_text(json.dumps(response))
        assert status == 201 and response["status"] == "ACTIVE" and response["verify_jwt"] is True, "Resource function deployment failed"

    def measure(self):
        self.preflight()
        self.run_management_setup()
        origin, public, headers = self.authenticate()
        self.deploy_resource_function("eb-resource-control")
        controls = [
            ("anonymous", "POST", {"mode": "age4"}, {"apikey": public}, 401),
            ("forged", "POST", {"mode": "age4"}, {"apikey": public, "Authorization": "Bearer invalid-fixture-token"}, 401),
            ("wrong-method", "GET", None, headers, 405),
            ("invalid-mode", "POST", {"mode": "other"}, headers, 400),
            ("malformed-json", "POST", b"{", headers, 400),
            ("oversized", "POST", b" " * 513, headers, 413),
        ]
        for label, method, body, auth, expected in controls:
            status, _ = self.request("resource-" + label, method, "/functions/v1/eb-resource-control", body, auth, origin)
            assert status == expected, "Resource authentication/input control failed"
        measured = []
        for sample in range(1, self.samples + 1):
            for mode, size in (("age4", 4194304), ("age8", 8388608), ("image2", 2097152)):
                slug = "eb-resource-" + mode + "-" + str(sample)
                self.deploy_resource_function(slug)
                self.owned()
                status, answer = self.request("measure-" + slug, "POST", "/functions/v1/" + slug, {"mode": mode}, headers, origin)
                (self.directory / (slug + "-response.json")).write_text(json.dumps(answer))
                assert status == 200 and answer["mode"] == mode and answer["bytes"] == size, "Resource measurement failed"
                assert type(answer["elapsedMs"]) in (int, float) and math.isfinite(answer["elapsedMs"]) and answer["elapsedMs"] >= 0, "Invalid elapsed measurement"
                assert type(answer["outputBytes"]) is int and answer["outputBytes"] > size, "Invalid encoded output size"
                if mode == "image2": assert answer["outputBytes"] == 2796204, "Base64 size mismatch"
                else: assert answer["outputBytes"] == size + (size // 65536) * 16 + 184, "Age size mismatch"
                assert re.fullmatch(r"[a-f0-9-]{36}", answer["executionId"]), "Missing runtime correlation"
                for boundary in ("before", "after"):
                    assert set(answer[boundary]) == {"rss", "heapTotal", "heapUsed", "external"}, "Memory observation fields changed"
                    assert all(type(value) is int and value >= 0 for value in answer[boundary].values()), "Invalid memory observation"
                answer["sample"] = sample
                measured.append(answer)
                self.record("resource-observation", {key: value for key, value in answer.items() if key != "executionId"})
                self.ledger["resource_measurements"] = measured
                self.save()
        assert len({item["executionId"] for item in measured}) == len(measured), "Measurements reused an isolate"
        self.collect_shutdowns(measured)

    def collect_shutdowns(self, measured):
        for attempt in range(16):
            query = "SELECT timestamp, event_message, log_attributes FROM logs WHERE source = 'function_logs' ORDER BY timestamp DESC LIMIT 100"
            params = urlencode({"sql": query, "iso_timestamp_start": datetime.fromisoformat(self.ledger["started_utc"]).strftime("%Y-%m-%dT%H:%M:%SZ"), "iso_timestamp_end": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
            status, logs = self.request("resource-shutdown-logs", "GET", "/v1/projects/" + self.target["projectRef"] + "/analytics/endpoints/logs?" + params)
            (self.directory / ("runtime-logs-" + str(attempt) + ".json")).write_text(json.dumps(logs))
            assert status == 200 and isinstance(logs, dict) and not logs.get("error"), "Provider resource logs unavailable; no paid usage is enabled"
            rows = logs.get("result")
            assert isinstance(rows, list) and len(rows) < 100, "Invalid or truncated log observations"
            self.record("resource-log-rows", len(rows))
            observations = []
            for measurement in measured:
                matches = [row["log_attributes"] for row in rows if isinstance(row, dict) and isinstance(row.get("log_attributes"), dict) and row["log_attributes"].get("execution_id") == measurement["executionId"] and row["log_attributes"].get("event_type") == "Shutdown"]
                assert len(matches) <= 1, "Ambiguous shutdown observation"
                if not matches: continue
                observed = matches[0]
                assert observed.get("reason") == "EarlyDrop", "Runtime did not finish normally"
                numeric = {}
                for field in ("cpu_time_used", "memory_used.total", "memory_used.heap", "memory_used.external"):
                    value = observed.get(field)
                    assert isinstance(value, str) and re.fullmatch(r"[0-9]{1,12}", value), "Missing provider resource metric"
                    numeric[field] = int(value)
                assert 0 < numeric["cpu_time_used"] < 2000, "CPU limit margin not established"
                assert 0 < numeric["memory_used.total"] < 256 * 1024 * 1024, "Memory limit margin not established"
                assert numeric["memory_used.total"] == numeric["memory_used.heap"] + numeric["memory_used.external"], "Provider memory total is inconsistent"
                observations.append({"mode": measurement["mode"], "sample": measurement["sample"], "bytes": measurement["bytes"], "elapsedMs": measurement["elapsedMs"], **numeric, "runtime": observed.get("served_by"), "reason": observed["reason"]})
            if len(observations) == len(measured):
                self.ledger["resource_observations"] = observations
                self.ledger["resource_scenarios"] = "passed"
                self.save()
                for observation in observations: self.record("provider-resource-observation", observation)
                return
            time.sleep(15)
        raise TimeoutError("Provider shutdown measurements not observed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hosted", action="store_true", required=True)
    parser.add_argument("--samples", type=int, choices=(1, 2, 3), default=3)
    args = parser.parse_args()
    os.umask(0o077)
    profile = json.load(sys.stdin)
    probe = ResourceProbe(profile, args.samples)
    failed = False
    try:
        probe.measure()
    except BaseException as error:
        failed = True
        probe.record("resource-failure", type(error).__name__)
        if isinstance(error, AssertionError): probe.record("resource-assertion", str(error))
    finally:
        try: probe.cleanup()
        except BaseException as error:
            failed = True
            probe.record("resource-cleanup-failure", type(error).__name__)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
