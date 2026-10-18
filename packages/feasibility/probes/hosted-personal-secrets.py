"""Opt-in actual Vault ownership, encryption and logging on disposable hosting."""

import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
import re
from pathlib import Path
import secrets
import subprocess
import sys
import time
import urllib.parse
import uuid

spec = importlib.util.spec_from_file_location("hosted_identity", Path(__file__).with_name("hosted-identity.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SecretProbe(module.IdentityProbe):
    def request(self, label, method, path, body=None, headers=None, origin=None):
        status, result = super().request(label, method, path, body, headers, origin)
        if label == "secret-log-observation" and status != 200:
            (self.directory / "log-query-failure.json").write_text(json.dumps(result))
        return status, result

    def change(self, label, method, suffix, body=None, headers=None):
        status, result = super().change(label, method, suffix, body, headers)
        if label in ("identity-apply-baseline", "secret-instrument-owned-fixture") and status not in (200, 201):
            # These static statements contain no identities or probe values.
            # Retain their diagnostic only in the private run directory;
            # stdout and portable evidence contain no raw hosted response.
            (self.directory / (label + "-failure.json")).write_text(json.dumps(result))
        return status, result

    def wire(self, name, result):
        assert name in ("personalSecretStatusSchema", "personalSecretAuthorizationSchema"), "Unknown secret schema"
        program = "import {" + name + "} from './packages/core/src/personal-secrets.ts'; " + name + ".parse(await Bun.stdin.json());"
        checked = subprocess.run(["bun", "--eval", program], cwd=self.repo_root, input=json.dumps(result), text=True, capture_output=True, timeout=15)
        assert checked.returncode == 0, "Actual secret response violates shared schema"

    def rpc(self, label, name, request=None, token=None, privileged=False, expected=200, code=None):
        status, result = self.runtime(label, "POST", "/rest/v1/rpc/" + name, {} if request is None else {"request": request}, token, privileged)
        assert status == expected, "Secret RPC status differs: " + label
        if not (name == "fn_personal_secret_use" and privileged and expected == 200):
            assert all(value not in json.dumps(result) for value in getattr(self, "synthetic_secrets", [])), "Outward secret metadata or diagnostics exposed a value"
        if code is not None:
            assert isinstance(result, dict) and result.get("message") == code, "Secret RPC error differs: " + label
        return result

    def ready(self, expected=True):
        for attempt in range(10):
            status, result = self.runtime("secret-service-readiness", "POST", "/rest/v1/rpc/fn_secret_service_ready", {}, privileged=True)
            if status == 200 and result is expected:
                return
            time.sleep(1)
        self.query("secret-readiness-diagnostic-create", """
          CREATE OR REPLACE FUNCTION public.eb_secret_probe_profile() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $body$
            SELECT jsonb_build_object('errorParameters',current_setting('log_parameter_max_length_on_error'),
              'statements',current_setting('log_statement'),'duration',current_setting('log_min_duration_statement'),
              'sample',current_setting('log_min_duration_sample'),'transactionSample',current_setting('log_transaction_sample_rate'),
              'audit',current_setting('pgaudit.log',true),'auditParameters',current_setting('pgaudit.log_parameter',true),
              'explain',current_setting('auto_explain.log_min_duration',true));
          $body$;
          REVOKE ALL ON FUNCTION public.eb_secret_probe_profile() FROM PUBLIC,anon,authenticated;
          GRANT EXECUTE ON FUNCTION public.eb_secret_probe_profile() TO service_role;
          NOTIFY pgrst,'reload schema';
        """)
        for attempt in range(10):
            status, profile = self.runtime("secret-readiness-diagnostic", "POST", "/rest/v1/rpc/eb_secret_probe_profile", {}, privileged=True)
            if status == 200:
                assert isinstance(profile, dict) and set(profile) == {"errorParameters", "statements", "duration", "sample", "transactionSample", "audit", "auditParameters", "explain"}, "Unexpected logging diagnostic"
                self.record("secret-effective-logging-profile", profile)
                break
            time.sleep(1)
        raise AssertionError("Actual service logging readiness differs")

    def authorize(self, token, provider, operation):
        result = self.rpc("secret-authorize-" + operation, "fn_personal_secret_authorize", {"provider": provider, "operation": operation}, token)
        self.wire("personalSecretAuthorizationSchema", result)
        assert result["provider"] == provider and result["operation"] == operation, "Secret authorization scope differs"
        return {"authorizationId": result["authorizationId"]}

    def status(self, token, provider, configured):
        result = self.rpc("secret-personal-status", "fn_personal_secret_status", {"provider": provider}, token)
        self.wire("personalSecretStatusSchema", result)
        assert result["provider"] == provider and result["configured"] is configured, "Personal secret status differs"
        return result

    def put(self, token, provider, value, expected=200, code=None):
        ticket = self.authorize(token, provider, "store")
        # A credential never crosses this transport until a separate service
        # request has verified the effective logging profile. SQL rechecks it.
        self.ready()
        result = self.rpc("secret-store", "fn_personal_secret_store", {**ticket, "value": value}, privileged=True, expected=expected, code=code)
        if expected == 200:
            self.wire("personalSecretStatusSchema", result)
            assert result["provider"] == provider and result["configured"] is True, "Stored status differs"
        return ticket

    def use(self, token, provider, expected_value):
        ticket = self.authorize(token, provider, "use")
        self.ready()
        result = self.rpc("secret-use", "fn_personal_secret_use", ticket, privileged=True)
        assert result == expected_value, "Service-only decrypted value differs"
        self.rpc("secret-use-replay", "fn_personal_secret_use", ticket, privileged=True, expected=403, code="EB_SECRET_AUTHORIZATION")

    def inspect_vault(self):
        extension = self.query("secret-vault-version", "SELECT extversion FROM pg_extension WHERE extname='supabase_vault'", read_only=True)
        assert extension == [{"extversion": "0.3.1"}], "Installed Vault version requires renewed review"
        rows = self.query("secret-vault-installed-helpers", "SELECT p.proname,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='vault' AND p.proname IN ('create_secret','update_secret') ORDER BY p.proname", read_only=True)
        observed = {row["proname"]: hashlib.sha256(row["definition"].encode()).hexdigest() for row in rows}
        assert observed == {
            "create_secret": "cd921f1ec31bb6cfd83dde4b41ad2fbe4e5fa331858743de0cea635926c8c1d0",
            "update_secret": "9ab4c94a4ed480064303a497a6132ba2318cdc5899477a8354916da0481754c5",
        }, "Installed Vault helper definitions require renewed review"
        self.record("secret-reviewed-helper-hashes", observed)
        wrapper = self.query("secret-installed-store-body", "SELECT prosrc FROM pg_proc WHERE oid='public.fn_personal_secret_store(jsonb)'::regprocedure", read_only=True)
        migration = (self.repo_root / "supabase/migrations/0037_hosted_personal_secrets.sql").read_text()
        expected = re.search(r"CREATE FUNCTION public\.fn_personal_secret_store\(request jsonb\).*?AS \$function\$(.*?)\$function\$;", migration, re.S)
        assert expected is not None and wrapper == [{"prosrc": expected.group(1)}], "Installed store body differs from reviewed migration"
        self.record("secret-installed-store-body-sha256", hashlib.sha256(expected.group(1).encode()).hexdigest())

        # Materialize the small managed schema before evaluating privilege
        # functions. Keep the exact role/object assertions independent of plans
        # for unrelated catalog entries on the managed service.
        rows = self.query("secret-raw-vault-grants", """
          WITH relations AS MATERIALIZED (
            SELECT oid FROM pg_class WHERE relnamespace='vault'::regnamespace AND relkind IN ('r','v')
          ), routines AS MATERIALIZED (
            SELECT oid FROM pg_proc WHERE pronamespace='vault'::regnamespace
          )
          SELECT role_name,has_schema_privilege(role_name,'vault','USAGE') AS schema_usage,
            (SELECT count(*)::integer FROM relations WHERE has_table_privilege(role_name,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS relations,
            (SELECT count(*)::integer FROM routines WHERE has_function_privilege(role_name,oid,'EXECUTE')) AS routines
          FROM unnest(ARRAY['anon','authenticated','service_role']) AS role_name ORDER BY role_name
        """, read_only=True)
        assert rows == [
            {"role_name": "anon", "schema_usage": False, "relations": 0, "routines": 0},
            {"role_name": "authenticated", "schema_usage": False, "relations": 0, "routines": 0},
            {"role_name": "service_role", "schema_usage": True, "relations": 2, "routines": 3},
        ], "Managed Vault role boundary differs"
        self.record("secret-raw-vault-grants-result", rows)
        for role in ("anon", "authenticated"):
            self.query("secret-raw-browser-role-denial", "BEGIN; SET LOCAL ROLE " + role + "; DO $body$ BEGIN BEGIN PERFORM 1 FROM vault.decrypted_secrets LIMIT 0; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Raw browser Vault access remains'; END $body$; ROLLBACK;")
        self.record("secret-raw-browser-denial", "passed; trusted service retains managed Vault access")

    def refresh_empty_rest_pool(self):
        settings = self.query("secret-login-role-config", """
          SELECT r.rolname,ARRAY(SELECT setting FROM unnest(s.setconfig) AS setting
            WHERE setting LIKE 'auto_explain.log_min_duration=%' OR setting LIKE 'log_parameter_max_length_on_error=%'
            ORDER BY setting) AS settings
          FROM pg_db_role_setting s JOIN pg_roles r ON r.oid=s.setrole
          WHERE r.rolname IN ('authenticator','service_role') ORDER BY r.rolname
        """)
        assert settings == [
            {"rolname": "authenticator", "settings": ["auto_explain.log_min_duration=-1"]},
            {"rolname": "service_role", "settings": ["auto_explain.log_min_duration=-1", "log_parameter_max_length_on_error=0"]},
        ], "Persisted logging role settings differ"
        self.record("secret-login-role-settings-result", settings)
        # Test-only connection refresh: owned project guard plus an empty,
        # migrated application. Production rollout uses its automated workflow.
        migration_count = len(json.loads((self.repo_root / "supabase/migrations.json").read_text())["migrations"])
        assert migration_count > 0, "Empty migration manifest"
        self.query("secret-empty-disposable-rest-refresh", f"""
          DO $guard$ BEGIN
            IF (SELECT mode FROM eb_private.installation WHERE singleton) IS DISTINCT FROM 'hosted'
              OR (SELECT count(*) FROM eb_private.schema_migrations)<>{migration_count}
              OR EXISTS(SELECT 1 FROM public.users) THEN
              RAISE EXCEPTION 'Fresh disposable database guard failed'; END IF;
          END $guard$;
          SELECT pg_terminate_backend(pid) AS terminated FROM pg_stat_activity
          WHERE datname=current_database() AND usename='authenticator'
            AND backend_type='client backend' AND pid<>pg_backend_pid();
        """)

    def instrument(self, values):
        self.query("secret-instrument-owned-fixture", """
          CREATE SCHEMA eb_secret_probe;
          REVOKE ALL ON SCHEMA eb_secret_probe FROM PUBLIC,anon,authenticated,service_role;
          CREATE TABLE eb_secret_probe.forbidden (hash text PRIMARY KEY);
          CREATE TABLE eb_secret_probe.writes (operation text NOT NULL, placeholder boolean NOT NULL);
          CREATE TABLE eb_secret_probe.control (fail boolean NOT NULL);
          INSERT INTO eb_secret_probe.control VALUES(false);
          CREATE FUNCTION eb_secret_probe.observe_write() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $body$
          DECLARE stored text; decrypted text;
          BEGIN
            SELECT secret INTO STRICT stored FROM vault.secrets WHERE id=NEW.vault_id;
            SELECT decrypted_secret INTO STRICT decrypted FROM vault.decrypted_secrets WHERE id=NEW.vault_id;
            IF EXISTS(SELECT 1 FROM eb_secret_probe.forbidden WHERE hash=encode(sha256(convert_to(stored,'UTF8')),'hex')) THEN
              RAISE EXCEPTION 'Synthetic plaintext persisted'; END IF;
            IF NOT EXISTS(SELECT 1 FROM eb_secret_probe.forbidden WHERE hash=encode(sha256(convert_to(decrypted,'UTF8')),'hex')) THEN
              RAISE EXCEPTION 'Actual Vault decryption differs'; END IF;
            IF (SELECT fail FROM eb_secret_probe.control) THEN
              RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000'; END IF;
            INSERT INTO eb_secret_probe.writes VALUES(TG_OP,false);
            RETURN NEW;
          END $body$;
          REVOKE ALL ON ALL TABLES IN SCHEMA eb_secret_probe FROM PUBLIC,anon,authenticated,service_role;
          REVOKE ALL ON ALL FUNCTIONS IN SCHEMA eb_secret_probe FROM PUBLIC,anon,authenticated,service_role;
          CREATE TRIGGER synthetic_observe_secret AFTER INSERT OR UPDATE ON eb_private.personal_secret_bindings FOR EACH ROW EXECUTE FUNCTION eb_secret_probe.observe_write();
        """)
        hashes = [hashlib.sha256(value.encode()).hexdigest() for value in values]
        self.query("secret-instrument-hash-only", "INSERT INTO eb_secret_probe.forbidden(hash) SELECT jsonb_array_elements_text($1::jsonb)", [json.dumps(hashes)])

    def check_logs(self, start, sensitive):
        marker = "synthetic-vault-log-control-" + str(uuid.uuid4())
        # Only the deliberately nonsecret marker enters SQL text. Probe values
        # are searched in memory, never interpolated into a logs URL or query.
        self.query("secret-log-positive-control", "DO $body$ BEGIN RAISE LOG '" + marker + "'; END $body$;")
        for attempt in range(24):
            query = urllib.parse.urlencode({
                "sql": "SELECT timestamp,id,source,severity_text,event_message,log_attributes FROM logs WHERE source IN ('postgres_logs','postgrest_logs','edge_logs','auth_logs') ORDER BY timestamp ASC LIMIT 2000",
                "iso_timestamp_start": start,
                "iso_timestamp_end": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            })
            status, result = self.request("secret-log-observation", "GET", "/v1/projects/" + self.target["projectRef"] + "/analytics/endpoints/logs?" + query)
            assert status == 200 and isinstance(result, dict) and not result.get("error"), "Hosted logs query failed"
            rows = result.get("result")
            assert isinstance(rows, list) and len(rows) < 2000, "Hosted logs result absent or truncated"
            serialized = json.dumps(rows)
            assert all(value not in serialized for value in sensitive), "Secret material found in hosted logs"
            positive = any(row.get("source") == "postgres_logs" and row.get("event_message") == marker for row in rows)
            error_control = any(row.get("source") == "postgres_logs" and row.get("severity_text", "").upper() == "ERROR"
                and "EB_INVALID_INPUT" in row.get("event_message", "") and "fn_personal_secret_store" in json.dumps(row) for row in rows)
            if positive and error_control:
                self.record("secret-log-check", {"rows": len(rows), "positive_control": True, "secret_request_error_control": True, "sensitive_matches": 0})
                return
            self.record("secret-log-ingestion-progress", {"rows": len(rows), "positive_control": positive, "secret_request_error_control": error_control})
            time.sleep(5)
        raise AssertionError("Hosted logs did not contain both positive controls within the bound")

    def validate_secrets(self):
        status, keys = self.request("secret-read-api-keys", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "Modern keys unavailable"
        self.publishable = next(key["api_key"] for key in keys if key.get("type") == "publishable")
        self.secret = next(key["api_key"] for key in keys if key.get("type") == "secret")
        self.inspect_vault()
        self.refresh_empty_rest_pool()
        self.ready()
        # Verify refusal without transmitting any credential in the unsafe state.
        self.query("secret-unsafe-error-profile", "ALTER ROLE service_role SET log_parameter_max_length_on_error=-1; NOTIFY pgrst,'reload config';")
        self.ready(False)
        self.query("secret-restore-error-profile", "ALTER ROLE service_role SET log_parameter_max_length_on_error=0; NOTIFY pgrst,'reload config';")
        self.ready()
        values = ["synthetic-vault-" + secrets.token_urlsafe(32) for _ in range(4)]
        self.synthetic_secrets = values
        self.instrument(values)
        started = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        sensitive = [*values, self.secret]
        people = []
        for index in range(2):
            password = secrets.token_urlsafe(32)
            email = "secret-person-" + str(index) + "@example.invalid"
            status, user = self.runtime("secret-create-person", "POST", "/auth/v1/admin/users", {"email": email, "password": password, "email_confirm": True}, privileged=True)
            assert status == 200 and isinstance(user.get("id"), str), "Synthetic user creation failed"
            if index == 0:
                status, _ = self.runtime("secret-provision-owner", "POST", "/rest/v1/rpc/fn_provision_first_owner", {"target_user_id": user["id"]}, privileged=True)
                assert status == 200, "Owner provisioning failed"
            else:
                self.query("secret-enroll-member", "INSERT INTO public.instance_members(user_id,role) VALUES($1::uuid,'member')", [user["id"]])
            status, session = self.runtime("secret-signin", "POST", "/auth/v1/token?grant_type=password", {"email": email, "password": password})
            assert status == 200 and isinstance(session.get("access_token"), str), "Synthetic sign-in failed"
            people.append((user["id"], session["access_token"]))
            sensitive.extend([password, session["access_token"], session["refresh_token"]])
        owner_id, owner = people[0]
        member_id, member = people[1]
        self.status(owner, "openai", False)
        first = self.put(owner, "openai", values[0])
        self.rpc("secret-store-replay", "fn_personal_secret_store", {**first, "value": values[0]}, privileged=True, expected=403, code="EB_SECRET_AUTHORIZATION")
        self.use(owner, "openai", values[0])
        self.status(member, "openai", False)
        foreign = self.authorize(member, "openai", "use")
        self.rpc("secret-no-owner-fallback", "fn_personal_secret_use", foreign, privileged=True, expected=400, code="EB_SECRET_REQUIRED")
        self.put(member, "openai", values[1])
        self.put(owner, "anthropic", values[2])
        before = self.query("secret-binding-before-rotation", "SELECT vault_id FROM eb_private.personal_secret_bindings WHERE owner_user_id=$1::uuid AND provider='openai'", [owner_id], True)
        self.put(owner, "openai", values[3])
        after = self.query("secret-binding-after-rotation", "SELECT vault_id FROM eb_private.personal_secret_bindings WHERE owner_user_id=$1::uuid AND provider='openai'", [owner_id], True)
        assert len(before) == 1 and before == after, "Rotation changed its Vault identity"
        self.use(owner, "openai", values[3])
        self.use(owner, "anthropic", values[2])
        self.use(member, "openai", values[1])
        for name, request in [("fn_personal_secret_use", foreign), ("fn_personal_secret_store", {**first, "value": values[0]}), ("fn_personal_secret_remove", foreign)]:
            self.rpc("secret-browser-denied", name, request, owner, expected=403)
        self.rpc("secret-forged-owner-denied", "fn_personal_secret_authorize", {"provider": "openai", "operation": "use", "actorId": owner_id}, member, expected=400, code="EB_INVALID_INPUT")
        # Validation failures and post-Vault transaction rollback must not
        # expose the input value.
        invalid = self.authorize(owner, "openai", "store")
        self.ready()
        failure = self.rpc("secret-invalid-value", "fn_personal_secret_store", {**invalid, "value": values[0] + " "}, privileged=True, expected=400, code="EB_INVALID_INPUT")
        assert all(value not in json.dumps(failure) for value in values), "Validation diagnostics exposed a value"
        self.query("secret-enable-write-failure", "UPDATE eb_secret_probe.control SET fail=true")
        self.put(owner, "gemini", values[0], 500, "EB_SECRET_UNAVAILABLE")
        self.put(owner, "openai", values[0], 500, "EB_SECRET_UNAVAILABLE")
        self.query("secret-disable-write-failure", "UPDATE eb_secret_probe.control SET fail=false")
        self.status(owner, "gemini", False)
        self.use(owner, "openai", values[3])
        rows = self.query("secret-observed-ciphertext-writes", "SELECT (SELECT count(*)::integer FROM vault.secrets) AS stored,(SELECT count(*)::integer FROM eb_secret_probe.writes WHERE operation='INSERT' AND NOT placeholder) AS inserts,(SELECT count(*)::integer FROM eb_secret_probe.writes WHERE operation='UPDATE' AND NOT placeholder) AS rotations", read_only=True)
        assert rows == [{"stored": 3, "inserts": 3, "rotations": 1}], "Observed ciphertext binding or rollback counts differ"
        self.record("secret-ciphertext-binding-instrumentation", rows)
        # The managed table denies direct ciphertext mutation. Preserve the
        # negative control and verify no change; do not claim a corrupt-helper
        # injection that this trusted migration role cannot perform.
        original = self.query("secret-ciphertext-before-denied-write", "SELECT s.secret FROM vault.secrets s JOIN eb_private.personal_secret_bindings b ON b.vault_id=s.id WHERE b.owner_user_id=$1::uuid AND b.provider='openai'", [owner_id], True)
        assert len(original) == 1 and isinstance(original[0]["secret"], str), "Ciphertext control row missing"
        status, denial = self.change("secret-direct-ciphertext-write-denied", "POST", "/database/query", {
            "query": "UPDATE vault.secrets s SET secret='synthetic-invalid-ciphertext' FROM eb_private.personal_secret_bindings b WHERE b.vault_id=s.id AND b.owner_user_id=$1::uuid AND b.provider='openai'",
            "parameters": [owner_id], "read_only": False,
        })
        assert status == 400 and isinstance(denial, dict) and "permission denied for table secrets" in denial.get("message", ""), "Direct managed ciphertext mutation was not denied by table privileges"
        after = self.query("secret-ciphertext-after-denied-write", "SELECT s.secret FROM vault.secrets s JOIN eb_private.personal_secret_bindings b ON b.vault_id=s.id WHERE b.owner_user_id=$1::uuid AND b.provider='openai'", [owner_id], True)
        assert original == after, "Denied direct write changed ciphertext"
        self.record("secret-direct-ciphertext-mutation", "denied; unchanged ciphertext; managed corrupt-helper fault injection unavailable")
        self.use(owner, "openai", values[3])
        expired = self.authorize(member, "openai", "use")
        self.query("secret-expire-authorization", "UPDATE eb_private.personal_secret_authorizations SET expires_at=clock_timestamp() WHERE id=$1::uuid", [expired["authorizationId"]])
        self.rpc("secret-expired-denied", "fn_personal_secret_use", expired, privileged=True, expected=403, code="EB_SECRET_AUTHORIZATION")
        revoked = self.authorize(member, "openai", "use")
        status, _ = self.runtime("secret-signout", "POST", "/auth/v1/logout", {}, member)
        assert status == 204, "Synthetic sign-out failed"
        self.rpc("secret-revoked-session-denied", "fn_personal_secret_use", revoked, privileged=True, expected=403, code="EB_SECRET_AUTHORIZATION")
        self.rpc("secret-signed-out-status", "fn_personal_secret_status", {"provider": "openai"}, member, expected=403, code="EB_UNAUTHENTICATED")
        remove = self.authorize(owner, "openai", "remove")
        self.wire("personalSecretStatusSchema", self.rpc("secret-remove", "fn_personal_secret_remove", remove, privileged=True))
        self.status(owner, "openai", False)
        self.status(owner, "anthropic", True)
        self.query("secret-delete-synthetic-member", "DELETE FROM auth.users WHERE id=$1::uuid", [member_id])
        assert self.query("secret-cascade-readback", "SELECT count(*)::integer AS remaining FROM vault.secrets", read_only=True) == [{"remaining": 1}], "User removal retained an owned Vault row"
        self.check_logs(started, sensitive)
        self.record("secret-hosted-boundary", "passed; actual Vault encryption, private ownership, live session, rollback and observed logs; no provider request or client UI")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = SecretProbe(json.load(sys.stdin))
    probe.ledger["purpose"] = "02.4 personal Vault boundary on disposable test hosting"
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
    probe.save()
    failed = False
    try:
        probe.setup()
        probe.migrate()
        probe.validate_secrets()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        failure = {"stage": "personal-secrets", "type": type(error).__name__}
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted secret check incomplete:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Guarded secret cleanup incomplete; private receipt retained.", flush=True)
    print("Hosted secret proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
