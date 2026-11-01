"""Opt-in worker, delivery and scheduler proof on one disposable free project."""
import argparse
import base64
from datetime import datetime, timezone
import fcntl
import hashlib
import importlib.util
import json
import os
import re
from pathlib import Path
import signal
import subprocess
import sys
import time
import tomllib
import traceback
import urllib.parse
import uuid

spec = importlib.util.spec_from_file_location("hosted_realtime", Path(__file__).with_name("hosted-realtime.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class WorkerProbe(module.RealtimeProbe):
    def query(self, label, sql, parameters=None, read_only=False):
        status, rows = self.change(label, "POST", "/database/query", {"query": sql, "parameters": parameters or [], "read_only": read_only})
        if status != 201:
            body = json.dumps(rows)
            codes = [value for value in ("EB_DISPATCH_RUNTIME_UNAVAILABLE", "EB_DISPATCH_GRANTS_UNAVAILABLE", "EB_SECRET_LOGGING_UNSAFE", "EB_INVALID_INPUT", "permission denied", "does not exist") if value in body]
            self.record(label + "-known-errors", codes)
        assert status == 201, "Guarded worker database query failed: " + label
        return rows

    def wire(self, name, value):
        schemas = {
            "workerSummarySchema": "packages/platform/src/server/delivery-dispatch-policy.ts",
            "jobClaimResultSchema": "packages/core/src/job-execution.ts",
            "jobRunResultSchema": "packages/core/src/job-execution.ts",
            "jobStatusSchema": "packages/core/src/jobs.ts",
            "jobCancellationResultSchema": "packages/core/src/jobs.ts",
            "searchReindexReceiptSchema": "packages/core/src/search.ts",
            "deliveryClaimResultSchema": "packages/core/src/change-delivery.ts",
            "deliveryFinishResultSchema": "packages/core/src/change-delivery.ts",
            "changeReadResultSchema": "packages/core/src/change-cursor.ts",
        }
        assert name in schemas, "Unrecognized worker response schema"
        checked = subprocess.run(["bun", "--eval", "import {" + name + "} from './" + schemas[name] + "'; " + name + ".parse(await Bun.stdin.json());"],
                                 cwd=self.repo_root, input=json.dumps(value), text=True, capture_output=True, timeout=15)
        assert checked.returncode == 0, "Worker response violates shared schema: " + name

    def rpc(self, label, name, request, schema, privileged=False, token=None):
        self.owned()
        headers = {"apikey": self.secret if privileged else self.publishable}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        started = time.monotonic()
        status, value = self.request(label, "POST", "/rest/v1/rpc/" + name, {"request": request}, headers,
                                     "https://" + self.target["projectRef"] + ".supabase.co")
        elapsed = round((time.monotonic() - started) * 1000)
        assert status == 200, "Worker RPC failed: " + label
        self.wire(schema, value)
        self.record(label + "-duration", {"elapsedMs": elapsed})
        return value

    def deploy(self):
        slug = "eb-job-dispatch"
        config = tomllib.loads((self.repo_root / "supabase/config.toml").read_text())
        assert config["functions"][slug] == {"entrypoint": "../packages/platform/edge/dist/job-dispatch.js", "verify_jwt": False}, "Worker deployment configuration differs"
        source = (self.repo_root / "packages/platform/edge/dist/job-dispatch.js").read_bytes()
        self.bundle_hash = hashlib.sha256(source).hexdigest()
        self.ledger["service_bundle_sha256"] = {slug: self.bundle_hash}
        (self.directory / "job-dispatch.js").write_bytes(source)
        boundary = "eb-worker-" + str(uuid.uuid4())
        metadata = json.dumps({"entrypoint_path": "index.js", "name": slug, "verify_jwt": False})
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="index.js"\r\nContent-Type: application/javascript\r\n\r\n').encode() + source + f'\r\n--{boundary}--\r\n'.encode()
        status, deployed = self.change("worker-deploy", "POST", "/functions/deploy?slug=" + slug, body, {"Content-Type": "multipart/form-data; boundary=" + boundary})
        assert status == 201 and deployed["verify_jwt"] is False and deployed["status"] == "ACTIVE", "Worker deployment failed"
        self.function_id = str(uuid.UUID(deployed["id"]))

    def invoke(self, label, key=None, bearer=None, body=None, expected=200, method="POST", gateway_denial=False, basic=False):
        self.owned()
        headers = {"Content-Type": "application/json"}
        if key is not None:
            headers["apikey"] = key
        if bearer is not None:
            headers["Authorization"] = "Basic " + base64.b64encode(("eb-job-dispatch:" + bearer).encode()).decode() if basic else "Bearer " + bearer
        started = time.monotonic()
        status, value = self.request(label, method, "/functions/v1/eb-job-dispatch", {} if body is None else body, headers,
                                     "https://" + self.target["projectRef"] + ".supabase.co")
        elapsed = round((time.monotonic() - started) * 1000)
        assert status == expected, "Worker HTTP status differs: " + label
        if expected == 200:
            self.wire("workerSummarySchema", value)
            assert elapsed < 60000, "Worker exceeded its absolute deadline"
            self.record(label + "-summary", {**value, "elapsedMs": elapsed})
        elif gateway_denial:
            assert expected == 401, "Only gateway authentication refusal may use its provider error contract"
            self.record(label + "-boundary", "HTTP 401; gateway error body is outside the worker contract")
        else:
            assert isinstance(value, dict) and value.get("error") in ("unauthenticated", "invalid_input"), "Unexpected worker denial"
        return value

    def credentials(self):
        self.tokens = {}
        for name, user in self.users.items():
            status, session = self.runtime("worker-signin-" + name, "POST", "/auth/v1/token?grant_type=password", {"email": user["email"], "password": user["password"]})
            assert status == 200 and isinstance(session.get("access_token"), str), "Worker account sign-in failed"
            self.tokens[name] = session["access_token"]
        self.owner_token = self.tokens["owner"]

    def authentication(self):
        self.invoke("worker-direct-key", self.secret)
        self.invoke("worker-scheduler-pair", self.publishable, self.secret, basic=True)
        for label, key, token in [("anonymous", None, None), ("public", self.publishable, None),
                                  ("user", self.publishable, self.owner_token)]:
            self.invoke("worker-refuse-" + label, key, token, expected=401)
        # The managed gateway validates modern key-shaped credentials before
        # invoking the function. Both invalid-key cases retain exact HTTP 401;
        # their bodies belong to the provider, not the shared handler schema.
        self.invoke("worker-refuse-wrong-bearer", self.publishable, "sb_secret_" + "x" * 32, expected=401, gateway_denial=True)
        self.invoke("worker-refuse-wrong-basic", self.publishable, "sb_secret_" + "x" * 32, expected=401, basic=True)
        self.invoke("worker-refuse-wrong-public-key", "sb_publishable_" + "x" * 32, self.secret, expected=401, gateway_denial=True)
        self.invoke("worker-refuse-body", self.secret, body={"actorId": str(uuid.uuid4())}, expected=400)
        self.invoke("worker-refuse-method", self.secret, expected=405, method="PUT")

    def seed_history(self):
        status, result = self.runtime("worker-create-budget", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": {
            "command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic worker budget", "currency": "USD"}}}, self.owner_token)
        assert status == 200, "Worker budget creation failed"
        self.validate_budget_result(result)
        self.budget_id = result["entities"][0]["entity"]["id"]
        self.query("worker-seed-ten-years", (Path(__file__).with_name("worker-history.sql")).read_text(), [self.budget_id])
        rows = self.query("worker-dataset-readback", """SELECT count(*)::integer AS rows,
          min(due_date)::text AS first,max(due_date)::text AS last FROM public.history WHERE budget_id=$1::uuid""", [self.budget_id], True)
        assert rows == [{"rows": 3653, "first": "2016-01-01", "last": "2025-12-31"}], "Ten-year dataset differs"
        self.record("worker-ten-year-dataset", rows[0])

    def enqueue(self, label, language="es", token=None):
        request = {"requestId": str(uuid.uuid4()), "scope": {"kind": "budget", "budgetId": self.budget_id}, "resource": "history", "language": language}
        result = self.rpc(label, "fn_search_reindex", request, "searchReindexReceiptSchema", token=token or self.owner_token)
        return result["jobId"]

    def read_job(self, label, job):
        return self.rpc(label, "fn_job_read", {"jobId": job}, "jobStatusSchema", token=self.owner_token)

    def job_faults(self):
        job = self.enqueue("worker-enqueue-lost-claim")
        claim = self.rpc("worker-claim-before-loss", "fn_job_claim", {}, "jobClaimResultSchema", privileged=True)
        assert claim["state"] == "claimed" and claim["jobId"] == job, "Expected isolated job claim"
        # Model a terminated caller by abandoning its claim, then advance only
        # this owned fixture's lease. No elapsed-time or process-kill claim.
        self.query("worker-expire-abandoned-lease", (Path(__file__).with_name("worker-expire-job.sql")).read_text(), [job, claim["claimToken"]])
        assert self.invoke("worker-settle-expired", self.secret)["job"]["state"] == "settled", "Expired job did not settle"
        old = {name: claim[name] for name in ("jobId", "claimToken", "claimFence")}
        stale = self.rpc("worker-stale-completion", "fn_job_run", {**old, "batchSize": 200}, "jobRunResultSchema", privileged=True)
        assert stale == {"state": "lease-lost"}, "Stale job claim wrote after expiry"
        self.query("worker-due-retry", "UPDATE public.jobs SET next_run_at=clock_timestamp() WHERE id=$1::uuid AND state='retry-wait'", [job])
        for attempt in range(6):
            self.invoke("worker-resume-" + str(attempt), self.secret)
            state = self.read_job("worker-progress-" + str(attempt), job)
            if state["state"] == "succeeded":
                break
            assert state["state"] == "queued", "Worker made no safe continuation"
        assert state["state"] == "succeeded" and state["progressDone"] == 3653, "Worker did not complete ten-year history"
        rows = self.query("worker-index-readback", "SELECT count(*)::integer AS rows FROM public.history WHERE budget_id=$1::uuid AND search_language='spanish' AND search_vector IS NOT NULL", [self.budget_id], True)
        assert rows == [{"rows": 3653}], "Worker acknowledged unindexed rows"
        cancelled = self.enqueue("worker-enqueue-cancel", "en")
        status = self.read_job("worker-before-cancel", cancelled)
        result = self.rpc("worker-cancel", "fn_job_cancel", {"jobId": cancelled, "requestId": str(uuid.uuid4()), "expectedVersion": status["version"]}, "jobCancellationResultSchema", token=self.owner_token)
        assert result["job"]["state"] == "cancelled", "Queued cancellation failed"
        self.invoke("worker-after-cancel", self.secret)
        assert self.read_job("worker-cancel-readback", cancelled)["state"] == "cancelled", "Worker ran cancelled work"
        self.query("worker-add-second-owner", "INSERT INTO public.budget_access(budget_id,user_id,role) VALUES($1::uuid,$2::uuid,'owner')", [self.budget_id, self.users["viewer"]["id"]])
        revoked = self.enqueue("worker-enqueue-before-revoke", "en", self.tokens["viewer"])
        self.query("worker-revoke-second-owner", "DELETE FROM public.budget_access WHERE budget_id=$1::uuid AND user_id=$2::uuid", [self.budget_id, self.users["viewer"]["id"]])
        assert self.invoke("worker-execute-after-revoke", self.secret)["job"]["state"] == "settled", "Revoked job was executed"
        rows = self.query("worker-revocation-readback", "SELECT state,error_code,progress_done::integer AS done FROM public.jobs WHERE id=$1::uuid", [revoked], True)
        assert rows == [{"state": "failed", "error_code": "denied", "done": 0}], "Current job authorization was not enforced"

    def delivery(self):
        # Suppress only the best-effort initial path in this isolated fixture.
        # Actual HTTP publication must supply the acknowledgement under test.
        self.query("worker-disable-initial-hints", "ALTER TABLE public.change_delivery DISABLE TRIGGER tr_change_delivery_broadcast")
        try:
            status, result = self.runtime("worker-delivery-mutation", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": {
                "command": "budget.update", "requestId": str(uuid.uuid4()), "budgetId": self.budget_id,
                "expectedVersion": 1, "patch": {"name": "Synthetic acknowledged budget"}}}, self.owner_token)
            assert status == 200, "Delivery fixture mutation failed"
            self.validate_budget_result(result)
        finally:
            self.query("worker-enable-initial-hints", "ALTER TABLE public.change_delivery ENABLE TRIGGER tr_change_delivery_broadcast")
        before = self.query("worker-unacknowledged-count", "SELECT count(*)::integer AS pending FROM public.change_delivery WHERE delivered_at IS NULL", read_only=True)
        assert before[0]["pending"] > 0, "Delivery fixture has no pending revision"
        abandoned = self.rpc("worker-delivery-abandoned-claim", "fn_change_delivery_claim", {}, "deliveryClaimResultSchema", privileged=True)
        assert abandoned["state"] == "claimed", "Expected delivery claim before simulated caller loss"
        references = [{key: claim[key] for key in ("scope", "revision", "claimToken", "claimFence")} for claim in abandoned["claims"]]
        for claim in references:
            self.query("worker-delivery-expire-claim", """UPDATE public.change_delivery SET lease_expires_at=clock_timestamp()-interval '1 second',
              next_attempt_at=clock_timestamp() WHERE scope_kind=$1::text AND scope_id=$2::uuid AND revision=$3::bigint AND claim_token=$4::uuid""",
                       [claim["scope"]["kind"], claim["scope"]["id"], claim["revision"], claim["claimToken"]])
        value = self.invoke("worker-deliver", self.secret)
        assert value["delivery"]["accepted"] > 0 and value["delivery"]["state"] in ("idle", "bounded"), "HTTP publication was not acknowledged"
        rows = self.query("worker-delivery-readback", "SELECT count(*)::integer AS pending FROM public.change_delivery WHERE delivered_at IS NULL", read_only=True)
        assert rows == [{"pending": 0}], "Actual publisher left pending revisions"
        stale = self.rpc("worker-delivery-stale-finish", "fn_change_delivery_finish", {"claims": references, "outcome": "accepted"}, "deliveryFinishResultSchema", privileged=True)
        assert stale == {"accepted": 0, "retrying": 0, "leaseLost": len(references)}, "Stale delivery claim settled newer work"
        self.record("worker-delivery-acknowledgement", "passed; initial hint path suppressed for the tested mutation")

    def retention(self):
        before = self.query("worker-retention-before", "SELECT (SELECT count(*)::integer FROM public.history) AS history,(SELECT count(*)::integer FROM public.mutation_receipts) AS receipts", read_only=True)
        self.query("worker-age-acknowledged-fixture", "UPDATE public.change_delivery SET delivered_at=clock_timestamp()-interval '8 days' WHERE scope_kind='budget' AND scope_id=$1::uuid AND delivered_at IS NOT NULL", [self.budget_id])
        result = self.invoke("worker-retention", self.secret)
        assert result["maintenance"]["state"] == "complete" and result["maintenance"]["revisions"] > 0, "Worker did not prune acknowledged history"
        cursor = self.rpc("worker-pruned-cursor", "fn_changes_read", {"scope": {"kind": "budget", "id": self.budget_id}, "afterRevision": 0}, "changeReadResultSchema", token=self.owner_token)
        assert cursor["state"] == "resync" and cursor["reason"] == "history-pruned", "Pruned cursor did not require a snapshot"
        after = self.query("worker-retention-after", "SELECT (SELECT count(*)::integer FROM public.history) AS history,(SELECT count(*)::integer FROM public.mutation_receipts) AS receipts", read_only=True)
        assert before == after, "Hint retention deleted financial data or receipts"
        self.record("worker-retention-boundary", "passed; cursor requests full resync and financial rows/receipts survive")

    def redirect_controls(self):
        self.query("worker-enable-scheduler-extensions", "CREATE EXTENSION IF NOT EXISTS pg_cron; CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;")
        surface = self.query("worker-scheduler-surface", """SELECT
          to_regprocedure('cron.schedule(text,text)') IS NOT NULL AS schedule,
          to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') IS NOT NULL AS alter_job,
          to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NOT NULL AS post,
          to_regclass('cron.job') IS NOT NULL AS jobs,to_regclass('cron.job_run_details') IS NOT NULL AS history,
          to_regclass('net.http_request_queue') IS NOT NULL AS queue,to_regclass('net._http_response') IS NOT NULL AS responses""", read_only=True)
        assert len(surface) == 1 and all(type(value) is bool for value in surface[0].values()), "Unexpected scheduler surface observation"
        self.record("worker-scheduler-surface-observed", surface[0])
        assert all(surface[0].values()), "Installed scheduler surface is incomplete"
        self.query("worker-unconfigured-network-refused", """DO $control$ BEGIN
          BEGIN PERFORM eb_private.fn_hosted_dispatch_runtime();
          EXCEPTION WHEN SQLSTATE '55000' THEN
            IF SQLERRM='EB_DISPATCH_GRANTS_UNAVAILABLE' THEN RETURN; END IF; RAISE;
          END;
          RAISE EXCEPTION 'Expected unconfigured networking refusal';
        END $control$;""")
        status, config = self.change("worker-restrict-data-api", "PATCH", "/postgrest",
                                     {"db_schema": "public", "db_extra_search_path": "public,extensions"})
        assert status == 200 and config.get("db_schema") == "public" and config.get("db_extra_search_path") == "public,extensions", "Restricted Data API configuration differs"
        self.query("worker-harden-network", (self.repo_root / "supabase/hosted-dispatch-setup.sql").read_text())
        self.query("worker-scheduler-runtime", "SELECT eb_private.fn_hosted_dispatch_runtime()")
        self.private_network_denials()
        # These are public echo services. Only random synthetic markers leave
        # the project; real credentials must never be inputs to these probes.
        marker = "Basic " + base64.b64encode(("eb-job-dispatch:synthetic-" + str(uuid.uuid4())).encode()).decode()
        public = "synthetic-public-" + str(uuid.uuid4())
        cases = [
            ("same-origin", "https://httpbingo.org", "https://httpbingo.org/anything", True),
            ("explicit-default-port", "https://httpbingo.org", "https://httpbingo.org:443/anything", True),
            ("different-host", "https://httpbin.org", "https://www.httpbin.org/anything", False),
            ("scheme-and-port", "https://httpbingo.org", "http://httpbingo.org:80/anything", False),
        ]
        for label, origin, destination, present in cases:
            # Positive direct destination control prevents a proxy stripping
            # all Authorization headers from producing a false negative.
            self.echo("worker-direct-" + label, destination, marker, public, True)
            address = origin + "/redirect-to?" + urllib.parse.urlencode({"url": destination, "status_code": 307})
            self.echo("worker-redirect-" + label, address, marker, public, present)
        self.record("worker-redirect-controls", "passed; host change and combined HTTPS:443 to HTTP:80 change, with direct and same-origin positives")

    def private_network_denials(self):
        for principal, token in (("anonymous", None), ("user", self.tokens["viewer"])):
            for label, method, path, body, profile in (
                ("queue", "GET", "/rest/v1/http_request_queue?select=headers&limit=1", None, "Accept-Profile"),
                ("response", "GET", "/rest/v1/_http_response?select=content&limit=1", None, "Accept-Profile"),
                ("post", "POST", "/rest/v1/rpc/http_post", {"url": "https://httpbingo.org/anything"}, "Content-Profile"),
                ("collect", "POST", "/rest/v1/rpc/_http_collect_response", {"request_id": 1}, "Content-Profile"),
            ):
                self.owned()
                headers = {"apikey": self.publishable, profile: "net"}
                if token:
                    headers["Authorization"] = "Bearer " + token
                status, result = self.request("worker-network-deny-" + principal + "-" + label, method, path, body, headers,
                                              "https://" + self.target["projectRef"] + ".supabase.co")
                assert status == 406 and isinstance(result, dict) and result.get("code") == "PGRST106", "Expected private networking schema refusal"
                self.record("worker-network-denial-" + principal + "-" + label, {"status": status, "code": result["code"]})

    def echo(self, label, address, marker, public, present):
        rows = self.query(label + "-enqueue", "SELECT net.http_post(url=>$1::text,body=>'{}',headers=>$2::jsonb,timeout_milliseconds=>10000) AS id",
                          [address, json.dumps({"Authorization": marker, "apikey": public, "Content-Type": "application/json"})])
        request_id = rows[0]["id"]
        assert type(request_id) is int and request_id > 0, "Synthetic request was not queued"
        for _ in range(20):
            rows = self.query(label + "-observe", "SELECT status_code,timed_out,error_msg IS NOT NULL AS errored,content FROM net._http_response WHERE id=$1::bigint", [request_id], True)
            if rows:
                break
            time.sleep(.5)
        self.record(label + "-transport", [{key: row[key] for key in ("status_code", "timed_out", "errored")} for row in rows])
        assert len(rows) == 1 and rows[0]["status_code"] == 200 and not rows[0]["timed_out"] and not rows[0]["errored"], "Synthetic redirect request failed: " + label
        value = json.loads(rows[0]["content"])
        headers = {key.lower(): item if isinstance(item, list) else [item] for key, item in value["headers"].items()}
        assert headers.get("apikey") == [public], "Synthetic public-header positive control failed"
        assert headers.get("authorization", []) == ([marker] if present else []), "Synthetic credential redirect boundary failed: " + label
        self.record(label, {"authorizationPresent": present})
        self.query(label + "-cleanup", "DELETE FROM net._http_response WHERE id=$1::bigint", [request_id])

    def scheduler(self):
        # This separate credential-free preflight must pass before sending
        # credential parameters to the configuration RPC.
        rows = self.query("worker-scheduler-log-preflight", "SELECT eb_private.fn_secret_logging_safe() AS safe")
        if rows != [{"safe": True}]:
            settings = self.query("worker-scheduler-log-settings", """SELECT current_setting('log_parameter_max_length_on_error') AS error_parameters,
              current_setting('log_statement') AS statements,current_setting('log_min_duration_statement') AS duration,
              current_setting('log_min_duration_sample') AS sample,current_setting('log_transaction_sample_rate') AS transaction_sample,
              current_setting('pgaudit.log',true) AS audit,current_setting('pgaudit.log_parameter',true) AS audit_parameters,
              current_setting('auto_explain.log_min_duration',true) AS explain""")
            self.record("worker-scheduler-log-settings-observed", settings)
        assert rows == [{"safe": True}], "Scheduler connection logging is unsafe"
        self.query("worker-configure-scheduler", "SELECT eb_private.fn_hosted_dispatch_configure($1::text,$2::text,$3::text)", [self.target["projectRef"], self.publishable, self.secret])
        job = self.enqueue("worker-enqueue-scheduled", "en")
        try:
            self.query("worker-activate-scheduler", "SELECT eb_private.fn_hosted_dispatch_schedule(true)")
            for _ in range(45):
                rows = self.query("worker-scheduled-progress", "SELECT state,progress_done::integer AS done FROM public.jobs WHERE id=$1::uuid", [job], True)
                if rows == [{"state": "succeeded", "done": 3653}]:
                    break
                time.sleep(2)
            assert rows == [{"state": "succeeded", "done": 3653}], "Actual cron did not complete the queued job"
            rows = self.query("worker-cron-readback", "SELECT count(*)::integer AS succeeded FROM cron.job_run_details WHERE jobid=(SELECT cron_job_id FROM eb_private.hosted_dispatch) AND status='succeeded'", read_only=True)
            assert rows[0]["succeeded"] > 0, "No actual scheduler executions observed"
            self.record("worker-actual-cron", "passed; scheduled worker completed the ten-year reindex")
        finally:
            self.query("worker-deactivate-scheduler", "SELECT eb_private.fn_hosted_dispatch_schedule(false)")

    def metrics(self):
        sql = """SELECT log_attributes['cpu_time_used'] AS cpu,
          log_attributes['memory_used.total'] AS memory,
          log_attributes['reason'] AS reason FROM logs WHERE source='function_logs'
          AND log_attributes['function_id']='""" + self.function_id + "' AND log_attributes['event_type']='Shutdown' LIMIT 100"
        for _ in range(12):
            parameters = urllib.parse.urlencode({"sql": sql, "iso_timestamp_start": datetime.fromisoformat(self.ledger["worker_started_utc"]).strftime("%Y-%m-%dT%H:%M:%SZ"), "iso_timestamp_end": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
            status, value = self.request("worker-runtime-metrics", "GET", "/v1/projects/" + self.target["projectRef"] + "/analytics/endpoints/logs?" + parameters)
            assert status == 200 and isinstance(value, dict) and not value.get("error"), "Runtime metrics query failed"
            rows = value.get("result")
            assert isinstance(rows, list) and len(rows) < 100, "Runtime metrics response differs or is truncated"
            if rows:
                break
            time.sleep(5)
        assert rows, "Runtime shutdown metrics unavailable within the bounded observation"
        metrics = []
        for row in rows:
            assert isinstance(row, dict) and set(row) == {"cpu", "memory", "reason"}, "Unexpected runtime metric fields"
            assert all(isinstance(row[field], str) and re.fullmatch(r"[0-9]{1,12}", row[field]) for field in ("cpu", "memory")), "Malformed runtime measurement"
            cpu, memory = int(row["cpu"]), int(row["memory"])
            assert 0 <= cpu < 2000 and 0 < memory < 256 * 1024 * 1024, "Worker runtime budget exceeded"
            assert row["reason"] in ("EarlyDrop", "EventLoopCompleted"), "Unexpected runtime shutdown reason"
            metrics.append({"cpuMs": cpu, "memoryBytes": memory, "reason": row["reason"]})
        self.record("worker-runtime-budgets", metrics)

    def scenarios(self):
        self.credentials()
        self.deploy()
        self.authentication()
        self.seed_history()
        self.job_faults()
        self.delivery()
        self.retention()
        self.redirect_controls()
        self.scheduler()
        self.metrics()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    subprocess.run([sys.executable, str(Path(__file__).with_name("worker-controls.py"))], stdin=subprocess.DEVNULL, check=True, timeout=15)
    common = Path(subprocess.check_output(["git", "rev-parse", "--git-common-dir"], text=True).strip())
    with (common / "hosted-validation.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        probe = WorkerProbe(json.load(sys.stdin))
        paths = sorted(set(subprocess.check_output(["git", "ls-files", "-c", "-o", "--exclude-standard", "-z"], cwd=probe.repo_root).decode().split("\0")) - {""})
        for relative in paths:
            path = probe.repo_root / relative
            if relative.startswith("docs/") or not path.is_file():
                continue
            source = path.read_bytes()
            target = probe.directory / "source" / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(source)
            probe.ledger["source_inputs"][relative] = hashlib.sha256(source).hexdigest()
        probe.ledger["worker_started_utc"] = datetime.now(timezone.utc).isoformat()
        probe.save()
        failed = False

        def interrupted(_signum, _frame):
            raise KeyboardInterrupt

        signal.signal(signal.SIGTERM, interrupted)
        try:
            probe.prepare()
            probe.scenarios()
            for relative, digest in probe.ledger["source_inputs"].items():
                assert hashlib.sha256((probe.repo_root / relative).read_bytes()).hexdigest() == digest, "Source changed during worker verification"
            assert hashlib.sha256((probe.repo_root / "packages/platform/edge/dist/job-dispatch.js").read_bytes()).hexdigest() == probe.bundle_hash, "Worker bundle changed during verification"
        except (Exception, KeyboardInterrupt) as error:
            failed = True
            failure = {"stage": "worker", "type": type(error).__name__}
            failure["locations"] = [{"file": str(Path(frame.filename).relative_to(probe.repo_root)), "line": frame.lineno, "function": frame.name}
                                    for frame in traceback.extract_tb(error.__traceback__) if Path(frame.filename).is_relative_to(probe.repo_root)]
            if type(error) is AssertionError:
                failure["reason"] = str(error)
            probe.ledger.setdefault("failures", []).append(failure)
            probe.save()
            print("Hosted worker check failed:", json.dumps(failure), flush=True)
        try:
            probe.cleanup()
        except (Exception, KeyboardInterrupt) as error:
            failed = True
            probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
            probe.save()
            print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
        print("Hosted worker proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
        sys.exit(1 if failed else 0)
