"""Opt-in identity and command validation on one guarded free-plan project."""

import argparse
from datetime import datetime, timezone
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

spec = importlib.util.spec_from_file_location("hosted_provisioning", Path(__file__).with_name("hosted-provisioning.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class IdentityProbe(module.Probe):
    def setup(self):
        status, seed = self.request("identity-read-seed", "GET", "/v1/projects/" + self.seed)
        assert status == 200 and seed["ref"] == self.seed, "Seed identity failed"
        self.organization = seed["organization_slug"]
        assert re.fullmatch(r"[\w-]{1,100}", self.organization), "Invalid organization"
        status, organization = self.request("identity-free-organization", "GET", "/v1/organizations/" + self.organization)
        assert status == 200, "Organization read failed"
        self.guard({"kind": "free", "observation": organization})
        status, listing = self.request("identity-capacity", "GET", "/v1/organizations/" + self.organization + "/projects?limit=100&offset=0")
        assert status == 200 and listing["pagination"]["count"] == len(listing["projects"]) < 2, "No verified free disposable capacity"
        self.creation_attempted = True
        self.ledger["organization"] = self.organization
        self.save()
        status, project = self.request("identity-create-project", "POST", "/v1/projects", {
            "name": self.name, "organization_slug": self.organization, "db_pass": secrets.token_urlsafe(36),
            "region_selection": {"type": "specific", "code": "us-east-1"},
        })
        assert status == 201, "Project creation failed"
        self.adopt(project)
        self.wait_healthy("identity-creation-health")
        self.wait_services()
        status, _ = self.change("identity-disable-signup", "PATCH", "/config/auth", {"disable_signup": True})
        assert status == 200, "Signup configuration failed"
        status, config = self.request("identity-signup-readback", "GET", "/v1/projects/" + self.target["projectRef"] + "/config/auth")
        assert status == 200 and config["disable_signup"] is True, "Signup is not disabled"

    def migrate(self):
        compilation = subprocess.run(["bun", "--eval", "import { readMigrations } from './scripts/database-inputs.ts'; import { migrationTransaction } from './scripts/policy/migrations.ts'; const {manifest,sources} = readMigrations(process.cwd()); process.stdout.write(migrationTransaction(manifest, 'hosted', sources));"],
            cwd=self.repo_root, capture_output=True, text=True, timeout=30)
        assert compilation.returncode == 0, "Build-owned migration selection failed"
        self.ledger["migration_transaction_sha256"] = hashlib.sha256(compilation.stdout.encode()).hexdigest()
        self.save()
        status, response = self.change("identity-apply-baseline", "POST", "/database/migrations",
            {"name": "eb_identity_baseline", "query": compilation.stdout}, {"Idempotency-Key": str(uuid.uuid4())})
        if status != 200:
            # Record only known stable failure codes; never echo hosted response text.
            known = [code for code in ("EB_UNSUPPORTED_DATABASE_MAJOR", "EB_AUTH_RECONCILIATION_REQUIRED", "EB_MIGRATION_BACKUP_REQUIRED", "EB_HOSTED_AUTH_REQUIRED") if code in json.dumps(response)]
            self.record("identity-migration-known-errors", known)
        assert status == 200, "Hosted baseline migration failed"
        rows = self.query("identity-ledger", "SELECT id, scope, checksum FROM eb_private.schema_migrations ORDER BY ordinal", read_only=True)
        manifest = json.loads((self.repo_root / "supabase/migrations.json").read_text())
        expected = [{"id": entry["id"], "scope": entry["scope"], "checksum": entry["sha256"]} for entry in manifest["migrations"]]
        assert rows == expected, "Hosted ledger differs from selected baseline"
        self.privileges()
        self.query("identity-reload-schema", "NOTIFY pgrst, 'reload schema'")

    def privileges(self):
        rows = self.query("identity-schema-privileges", """
          SELECT role_name,
            has_database_privilege(role_name, current_database(), 'CREATE') AS database_create,
            has_schema_privilege(role_name, 'public', 'CREATE') AS public_create,
            has_schema_privilege(role_name, 'extensions', 'CREATE') AS extensions_create,
            has_schema_privilege(role_name, 'eb_private', 'USAGE,CREATE') AS private_access
          FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS role_name ORDER BY role_name
        """, read_only=True)
        assert rows == [{"role_name": role, "database_create": False, "public_create": False, "extensions_create": False, "private_access": False}
                        for role in ("anon", "authenticated", "service_role")], "Hosted schema privileges differ"
        rows = self.query("identity-table-privileges", """
          SELECT count(*)::integer AS exposed FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) AS role_name
          WHERE n.nspname IN ('public', 'eb_private') AND c.relkind = 'r'
            AND (has_table_privilege(role_name, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              OR has_any_column_privilege(role_name, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
        """, read_only=True)
        assert rows == [{"exposed": 0}], "Hosted application table grants differ"
        rows = self.query("identity-routine-privileges", """
          SELECT n.nspname || '.' || p.proname AS name, role_name AS role
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) AS role_name
          WHERE n.nspname IN ('public', 'eb_private') AND has_function_privilege(role_name, p.oid, 'EXECUTE')
          ORDER BY name, role
        """, read_only=True)
        inventory = json.loads((self.repo_root / "supabase/resource-inventory.json").read_text())
        expected = sorted([{"name": entry["name"], "role": role} for entry in inventory["functions"] for role in entry["hostedExecute"]], key=lambda entry: (entry["name"], entry["role"]))
        assert rows == expected, "Hosted routine grants differ"
        rows = self.query("identity-rls-coverage", "SELECT count(*)::integer AS unprotected FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity", read_only=True)
        assert rows == [{"unprotected": 0}], "Hosted application table lacks RLS"
        self.record("identity-privilege-matrix", "passed")

    def query(self, label, sql, parameters=None, read_only=False):
        status, rows = self.change(label, "POST", "/database/query", {"query": sql, "parameters": parameters or [], "read_only": read_only})
        assert status == 201, "Guarded identity database query failed"
        return rows

    def runtime(self, label, method, path, body=None, token=None, privileged=False):
        if method != "GET":
            self.owned()
        headers = {"apikey": self.secret if privileged else self.publishable}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        elif privileged:
            headers["Authorization"] = "Bearer " + self.secret
        return self.request(label, method, path, body, headers, "https://" + self.target["projectRef"] + ".supabase.co")

    def validate_bootstrap(self, response, expected):
        result = subprocess.run(["bun", "--eval", "import {bootstrapSchema} from './packages/core/src/bootstrap.ts'; const input=await Bun.stdin.json(); bootstrapSchema.parse(input);"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0 and response["state"] == expected, "Live bootstrap contract failed"

    def validate_budget_result(self, response):
        result = subprocess.run(["bun", "--eval", "import {budgetMutationResultSchema} from './packages/core/src/budgets.ts'; budgetMutationResultSchema.parse(await Bun.stdin.json());"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0, "Live budget mutation result contract failed"

    def budget_mutations(self, token, owner_id):
        endpoint = "/rest/v1/rpc/fn_budget_mutate"
        create = {"command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": " Synthetic command budget ", "currency": "JPY"}}
        status, created = self.runtime("budget-create", "POST", endpoint, {"request": create}, token)
        assert status == 200, "Live budget creation failed"
        self.validate_budget_result(created)
        entity = created["entities"][0]["entity"]
        budget_id = entity["id"]
        assert entity["name"] == "Synthetic command budget" and entity["currency"] == "JPY" and entity["permission"] == "owner" and entity["version"] == 1 and created["scopeRevision"] == 1, "Created budget differs"
        rows = self.query("budget-owner-commit", "SELECT (SELECT count(*)::integer FROM public.budgets WHERE id = $1::uuid) AS budgets, (SELECT count(*)::integer FROM public.budget_access WHERE budget_id = $1::uuid AND user_id = $2::uuid AND role = 'owner') AS owners", [budget_id, owner_id], True)
        assert rows == [{"budgets": 1, "owners": 1}], "Budget and owner did not commit together"
        status, replay = self.runtime("budget-create-replay", "POST", endpoint, {"request": create}, token)
        assert status == 200 and replay == created, "Create replay changed its receipt"
        status, denial = self.runtime("budget-request-mismatch", "POST", endpoint, {"request": {**create, "input": {"name": "Synthetic changed request", "currency": "JPY"}}}, token)
        assert status == 400 and denial.get("message") == "EB_DUPLICATE_REQUEST_MISMATCH", "Different input reused a request ID"
        update = {"command": "budget.update", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "expectedVersion": 1, "patch": {"name": "Synthetic renamed command budget", "receiptsFirst": True}}
        status, updated = self.runtime("budget-update", "POST", endpoint, {"request": update}, token)
        assert status == 200, "Live budget update failed"
        self.validate_budget_result(updated)
        assert updated["scopeRevision"] == 2 and updated["entities"][0]["entity"]["version"] == 2 and updated["entities"][0]["entity"]["receiptsFirst"] is True, "Update version or flags differ"
        conflict_started = time.monotonic()
        status, denial = self.runtime("budget-stale-version", "POST", endpoint, {"request": {**update, "requestId": str(uuid.uuid4())}}, token)
        assert status == 400 and denial.get("code") == "P0001" and denial.get("message") == "EB_VERSION_CONFLICT", "Stale budget version did not return a permanent application conflict"
        self.record("budget-conflict-response-ms", round((time.monotonic() - conflict_started) * 1000))
        status, denial = self.runtime("budget-forged-actor", "POST", endpoint, {"request": {**create, "actorId": owner_id}}, token)
        assert status == 400 and denial.get("message") == "EB_INVALID_INPUT", "Claimed mutation actor was accepted"
        status, _ = self.runtime("budget-direct-write-denied", "PATCH", "/rest/v1/budgets?id=eq." + budget_id, {"name": "Synthetic bypass"}, token)
        assert status == 403, "Direct financial table write was allowed"
        status, _ = self.runtime("budget-service-write-denied", "POST", endpoint, {"request": create}, privileged=True)
        assert status == 403, "Service credential executed a user mutation"
        status, _ = self.runtime("budget-anonymous-write-denied", "POST", endpoint, {"request": create})
        assert status in (401, 403), "Anonymous mutation was allowed"
        delete = {"command": "budget.delete", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "expectedVersion": 2}
        status, deleted = self.runtime("budget-delete", "POST", endpoint, {"request": delete}, token)
        assert status == 200, "Live empty-budget deletion failed"
        self.validate_budget_result(deleted)
        assert deleted == {"requestId": delete["requestId"], "entities": [], "deleted": [{"kind": "budget", "id": budget_id, "version": 3}], "scopeRevision": 3}, "Deletion tombstone differs"
        status, replay = self.runtime("budget-delete-replay", "POST", endpoint, {"request": delete}, token)
        assert status == 200 and replay == deleted, "Deletion receipt could not be replayed"
        status, denial = self.runtime("budget-old-entity-replay-denied", "POST", endpoint, {"request": update}, token)
        assert status == 403 and denial.get("message") == "EB_DENIED", "Deleted budget exposed an old entity receipt"
        rows = self.query("budget-final-commit", "SELECT (SELECT count(*)::integer FROM public.budgets WHERE id = $1::uuid) AS budgets, (SELECT count(*)::integer FROM public.budget_access WHERE budget_id = $1::uuid) AS owners, (SELECT count(*)::integer FROM public.mutation_receipts WHERE scope_kind = 'budget' AND scope_id = $1::uuid) AS receipts, (SELECT count(*)::integer FROM public.scope_changes WHERE scope_kind = 'budget' AND scope_id = $1::uuid) AS changes, (SELECT revision FROM public.scope_revisions WHERE kind = 'budget' AND id = $1::uuid) AS revision", [budget_id], True)
        assert rows == [{"budgets": 0, "owners": 0, "receipts": 3, "changes": 3, "revision": 3}], "Mutation commit, deduplication or deletion persistence differs"
        self.ledger["budget_mutations"] = "passed"
        self.save()

    def validate_account_result(self, response):
        result = subprocess.run(["bun", "--eval", "import {accountMutationResultSchema} from './packages/core/src/accounts.ts'; accountMutationResultSchema.parse(await Bun.stdin.json());"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0, "Live account mutation result contract failed"

    def account_mutations(self, token, owner_id):
        status, created_budget = self.runtime("account-create-budget", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": {
            "command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic account budget", "currency": "BHD"}}}, token)
        assert status == 200, "Account scenario budget failed"
        self.validate_budget_result(created_budget)
        budget_id = created_budget["entities"][0]["entity"]["id"]
        endpoint = "/rest/v1/rpc/fn_account_mutate"
        rank = "0." + "0" * 59 + "1"
        create = {"command": "account.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id,
                  "input": {"name": " Synthetic ÁRBOL ", "balance": 100, "sortOrder": rank}}
        status, created = self.runtime("account-create", "POST", endpoint, {"request": create}, token)
        assert status == 200, "Account creation failed"
        self.validate_account_result(created)
        entity = created["entities"][0]["entity"]
        account_id = entity["id"]
        assert entity["balance"] == 100 and entity["sortOrder"] == rank and entity["lastModifiedBy"] == owner_id and entity["version"] == 1, "Committed account fields differ"
        rows = self.query("account-create-commit", "SELECT count(*)::integer AS accounts FROM public.accounts WHERE id=$1::uuid AND budget_id=$2::uuid AND balance=100 AND last_modified_by=$3::uuid", [account_id, budget_id, owner_id], True)
        assert rows == [{"accounts": 1}], "Account response preceded an actual committed row"
        status, replay = self.runtime("account-create-replay", "POST", endpoint, {"request": create}, token)
        assert status == 200 and replay == created, "Account replay changed the committed result"
        status, denial = self.runtime("account-duplicate-name", "POST", endpoint, {"request": {**create, "requestId": str(uuid.uuid4()), "input": {"name": "synthetic árbol", "balance": 0}}}, token)
        assert status == 409 and denial.get("message") == "EB_DUPLICATE_NAME", "Account name uniqueness failed"
        update = {"command": "account.update", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "accountId": account_id, "expectedVersion": 1, "patch": {"description": None, "iconName": "custom:synthetic"}}
        status, updated = self.runtime("account-update", "POST", endpoint, {"request": update}, token)
        assert status == 200, "Account metadata update failed"
        self.validate_account_result(updated)
        assert updated["entities"][0]["entity"]["description"] is None and updated["entities"][0]["entity"]["version"] == 2, "Nullable account metadata differs"
        adjust = {"command": "account.adjustBalance", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "accountId": account_id, "expectedVersion": 2, "input": {"balance": 9007199254740991}}
        status, adjusted = self.runtime("account-adjust-balance", "POST", endpoint, {"request": adjust}, token)
        assert status == 200, "Account balance adjustment failed"
        self.validate_account_result(adjusted)
        assert adjusted["entities"][0]["entity"]["balance"] == 9007199254740991 and adjusted["entities"][0]["entity"]["version"] == 3, "Safe-limit balance did not round-trip exactly"
        conflict_started = time.monotonic()
        status, denial = self.runtime("account-stale-version", "POST", endpoint, {"request": {**update, "requestId": str(uuid.uuid4())}}, token)
        assert status == 400 and denial.get("code") == "P0001" and denial.get("message") == "EB_VERSION_CONFLICT", "Account conflict did not return a permanent exception"
        self.record("account-conflict-response-ms", round((time.monotonic() - conflict_started) * 1000))
        for label, request, expected in [
            ("account-aggregate-overflow", {**create, "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic overflow", "balance": 1}}, "EB_AMOUNT_OVERFLOW"),
            ("account-fractional-money", {**create, "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic fraction", "balance": 0.5}}, "EB_FRACTIONAL_MINOR_UNITS"),
            ("account-forged-actor", {**create, "actorId": owner_id}, "EB_INVALID_INPUT"),
            ("account-metadata-balance-denied", {**update, "requestId": str(uuid.uuid4()), "patch": {"balance": 5}}, "EB_INVALID_INPUT"),
        ]:
            status, denial = self.runtime(label, "POST", endpoint, {"request": request}, token)
            assert status == 400 and denial.get("message") == expected, "Account invalid-input or aggregate boundary failed"
        status, denial = self.runtime("account-currency-lock", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": {"command": "budget.update", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "expectedVersion": 1, "patch": {"currency": "JPY"}}}, token)
        assert status == 400 and denial.get("message") == "EB_CURRENCY_LOCKED", "Financial account did not lock budget currency"
        password = secrets.token_urlsafe(32)
        status, editor = self.runtime("account-create-editor", "POST", "/auth/v1/admin/users", {"email": "account-editor@example.invalid", "password": password, "email_confirm": True}, privileged=True)
        assert status == 200 and re.fullmatch(r"[a-f0-9-]{36}", editor["id"]), "Account editor fixture failed"
        editor_id = editor["id"]
        self.query("account-grant-editor", "WITH member AS (INSERT INTO public.instance_members(user_id,role) VALUES ($1::uuid,'member')) INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ($2::uuid,$1::uuid,'edit')", [editor_id, budget_id])
        status, session = self.runtime("account-editor-signin", "POST", "/auth/v1/token?grant_type=password", {"email": "account-editor@example.invalid", "password": password})
        assert status == 200 and isinstance(session.get("access_token"), str), "Account editor sign-in failed"
        edit = {**update, "requestId": str(uuid.uuid4()), "expectedVersion": 3, "patch": {"name": "Synthetic editor name"}}
        status, edited = self.runtime("account-editor-update", "POST", endpoint, {"request": edit}, session["access_token"])
        assert status == 200, "Authorized editor mutation failed"
        self.validate_account_result(edited)
        assert edited["entities"][0]["entity"]["lastModifiedBy"] == editor_id and edited["entities"][0]["entity"]["version"] == 4, "Editor attribution/version differs"
        self.query("account-revoke-editor", "UPDATE public.budget_access SET role='view' WHERE budget_id=$1::uuid AND user_id=$2::uuid", [budget_id, editor_id])
        status, denial = self.runtime("account-revoked-replay-denied", "POST", endpoint, {"request": edit}, session["access_token"])
        assert status == 403 and denial.get("message") == "EB_DENIED", "Revoked editor replay exposed an account receipt"
        status, _ = self.runtime("account-direct-write-denied", "PATCH", "/rest/v1/accounts?id=eq." + account_id, {"balance": 0}, token)
        assert status == 403, "Direct account balance write was allowed"
        status, _ = self.runtime("account-service-write-denied", "POST", endpoint, {"request": create}, privileged=True)
        assert status == 403, "Service credential executed an account command"
        rows = self.query("account-final-commit", "SELECT (SELECT count(*)::integer FROM public.accounts WHERE budget_id=$1::uuid) AS accounts, (SELECT sum(balance)::text FROM public.accounts WHERE budget_id=$1::uuid) AS total, (SELECT max(version) FROM public.accounts WHERE budget_id=$1::uuid) AS version, (SELECT count(*)::integer FROM public.mutation_receipts WHERE scope_kind='budget' AND scope_id=$1::uuid) AS receipts, (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=$1::uuid) AS revision", [budget_id], True)
        assert rows == [{"accounts": 1, "total": "9007199254740991", "version": 4, "receipts": 5, "revision": 5}], "Account rollback, deduplication or aggregate state differs"
        self.ledger["account_mutations"] = "passed"
        self.save()
        return editor_id, session["access_token"]

    def validate_category_result(self, response):
        result = subprocess.run(["bun", "--eval", "import {categoryMutationResultSchema} from './packages/core/src/categories.ts'; categoryMutationResultSchema.parse(await Bun.stdin.json());"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0, "Live category mutation result contract failed"

    def category_mutations(self, token, editor_id, editor_token):
        status, created_budget = self.runtime("category-create-budget", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": {
            "command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic category budget", "currency": "JPY"}}}, token)
        assert status == 200, "Category scenario budget failed"
        self.validate_budget_result(created_budget)
        budget_id = created_budget["entities"][0]["entity"]["id"]
        endpoint = "/rest/v1/rpc/fn_category_mutate"
        create = {"command": "category.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "input": {"name": " Synthetic ÁRBOL ", "type": "expense"}}
        status, created = self.runtime("category-create-parent", "POST", endpoint, {"request": create}, token)
        assert status == 200, "Category parent creation failed"
        self.validate_category_result(created)
        parent_id = created["entities"][0]["entity"]["id"]
        assert created["entities"][0]["entity"]["parentId"] is None and created["entities"][0]["entity"]["sortOrder"] == "1", "Root category defaults differ"
        status, replay = self.runtime("category-create-replay", "POST", endpoint, {"request": create}, token)
        assert status == 200 and replay == created, "Category replay changed its receipt"
        child_request = {**create, "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic child", "type": "expense", "parentId": parent_id}}
        status, child = self.runtime("category-create-child", "POST", endpoint, {"request": child_request}, token)
        assert status == 200, "Category child creation failed"
        self.validate_category_result(child)
        child_id = child["entities"][0]["entity"]["id"]
        assert child["entities"][0]["entity"]["parentId"] == parent_id and child["entities"][0]["entity"]["sortOrder"] == "1", "Child category placement differs"
        status, other = self.runtime("category-create-other-root", "POST", endpoint, {"request": {**create, "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic other root", "type": "expense"}}}, token)
        assert status == 200, "Second category root failed"
        self.validate_category_result(other)
        other_id = other["entities"][0]["entity"]["id"]
        update = {"command": "category.update", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "categoryId": child_id, "expectedVersion": 1, "patch": {"parentId": other_id, "description": None, "iconName": "custom:synthetic"}}
        status, moved = self.runtime("category-reparent-child", "POST", endpoint, {"request": update}, token)
        assert status == 200, "Child category reparent failed"
        self.validate_category_result(moved)
        assert moved["entities"][0]["entity"]["parentId"] == other_id and moved["entities"][0]["entity"]["version"] == 2, "Reparent commit differs"
        conflict_started = time.monotonic()
        status, denial = self.runtime("category-stale-version", "POST", endpoint, {"request": {**update, "requestId": str(uuid.uuid4())}}, token)
        assert status == 400 and denial.get("code") == "P0001" and denial.get("message") == "EB_VERSION_CONFLICT", "Category conflict did not return a permanent exception"
        self.record("category-conflict-response-ms", round((time.monotonic() - conflict_started) * 1000))
        for label, request, expected_status, expected_code in [
            ("category-duplicate-unicode-name", {**create, "requestId": str(uuid.uuid4()), "input": {"name": "synthetic árbol", "type": "income"}}, 409, "EB_DUPLICATE_NAME"),
            ("category-third-level-denied", {**create, "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic grandchild", "type": "expense", "parentId": child_id}}, 400, "EB_CATEGORY_DEPTH"),
            ("category-type-mismatch-denied", {**create, "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic mismatch", "type": "income", "parentId": parent_id}}, 400, "EB_CATEGORY_TYPE_MISMATCH"),
            ("category-self-cycle-denied", {**update, "requestId": str(uuid.uuid4()), "categoryId": other_id, "patch": {"parentId": other_id}}, 400, "EB_CATEGORY_CYCLE"),
            ("category-forged-children-denied", {**create, "input": {**create["input"], "children": []}}, 400, "EB_INVALID_INPUT"),
        ]:
            status, denial = self.runtime(label, "POST", endpoint, {"request": request}, token)
            assert status == expected_status and denial.get("message") == expected_code, "Category structure/input boundary failed"
        self.query("category-grant-editor", "INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ($1::uuid,$2::uuid,'edit')", [budget_id, editor_id])
        edit = {**update, "requestId": str(uuid.uuid4()), "categoryId": other_id, "patch": {"name": "Synthetic editor category"}}
        status, edited = self.runtime("category-editor-update", "POST", endpoint, {"request": edit}, editor_token)
        assert status == 200, "Category editor update failed"
        self.validate_category_result(edited)
        assert edited["entities"][0]["entity"]["version"] == 2, "Category editor version differs"
        self.query("category-revoke-editor", "UPDATE public.budget_access SET role='view' WHERE budget_id=$1::uuid AND user_id=$2::uuid", [budget_id, editor_id])
        status, denial = self.runtime("category-revoked-replay-denied", "POST", endpoint, {"request": edit}, editor_token)
        assert status == 403 and denial.get("message") == "EB_DENIED", "Revoked category writer replayed a receipt"
        status, changed_currency = self.runtime("category-only-currency-change", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": {"command": "budget.update", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "expectedVersion": 1, "patch": {"currency": "BHD"}}}, token)
        assert status == 200, "Nonfinancial categories locked budget currency"
        self.validate_budget_result(changed_currency)
        assert changed_currency["entities"][0]["entity"]["currency"] == "BHD", "Nonfinancial currency change differs"
        status, _ = self.runtime("category-direct-write-denied", "PATCH", "/rest/v1/categories?id=eq." + child_id, {"parent_id": child_id}, token)
        assert status == 403, "Direct category structure write was allowed"
        status, _ = self.runtime("category-service-write-denied", "POST", endpoint, {"request": create}, privileged=True)
        assert status == 403, "Service credential executed a category command"
        rows = self.query("category-final-commit", "SELECT (SELECT count(*)::integer FROM public.categories WHERE budget_id=$1::uuid) AS categories, (SELECT parent_id=$3::uuid AND version=2 FROM public.categories WHERE budget_id=$1::uuid AND id=$2::uuid) AS child_moved, (SELECT count(*)::integer FROM public.mutation_receipts WHERE scope_kind='budget' AND scope_id=$1::uuid) AS receipts, (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=$1::uuid) AS revision", [budget_id, child_id, other_id], True)
        assert rows == [{"categories": 3, "child_moved": True, "receipts": 7, "revision": 7}], "Category commit, replay or structural rollback differs"
        self.ledger["category_mutations"] = "passed"
        self.save()

    def validate_flow_result(self, response):
        result = subprocess.run(["bun", "--eval", "import {flowMutationResultSchema} from './packages/core/src/flows.ts'; flowMutationResultSchema.parse(await Bun.stdin.json());"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0, "Live flow mutation result contract failed"

    def flow_mutations(self, token, editor_id, editor_token):
        status, budget = self.runtime("flow-create-budget", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": {
            "command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic flow budget", "currency": "BHD"}}}, token)
        assert status == 200, "Flow scenario budget failed"
        self.validate_budget_result(budget)
        budget_id = budget["entities"][0]["entity"]["id"]
        accounts = []
        for name in ["Synthetic checking", "Synthetic destination"]:
            status, account = self.runtime("flow-create-account", "POST", "/rest/v1/rpc/fn_account_mutate", {"request": {
                "command": "account.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "input": {"name": name, "balance": 0}}}, token)
            assert status == 200, "Flow account prerequisite failed"
            self.validate_account_result(account)
            accounts.append(account["entities"][0]["entity"]["id"])
        categories = {}
        for kind in ["expense", "transfer"]:
            status, category = self.runtime("flow-create-category", "POST", "/rest/v1/rpc/fn_category_mutate", {"request": {
                "command": "category.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "input": {"name": "Synthetic " + kind, "type": kind}}}, token)
            assert status == 200, "Flow category prerequisite failed"
            self.validate_category_result(category)
            categories[kind] = category["entities"][0]["entity"]["id"]
        timing = {"kind": "weekly", "startDate": "2024-03-10", "endDate": None, "startingPosition": 1, "intervalEvery": 2, "weekdays": [7, 1]}
        create = {"command": "flow.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id,
            "input": {"name": " Synthetic ÁRBOL ", "accountId": accounts[0], "categoryId": categories["transfer"], "transferToAccountId": accounts[1], "schedules": [{"amount": 1234, "timing": timing}]}}
        endpoint = "/rest/v1/rpc/fn_flow_mutate"
        status, created = self.runtime("flow-create-transfer", "POST", endpoint, {"request": create}, token)
        assert status == 200, "Live transfer definition failed"
        self.validate_flow_result(created)
        flow = created["entities"][0]["entity"]
        flow_id = flow["id"]
        schedule_id = flow["schedules"][0]["id"]
        assert flow["schedules"][0]["weekdays"] == [1, 7] and flow["schedules"][0]["resolvedPositions"] == [] and created["scopeRevision"] == 6, "Flow child normalization differs"
        status, replay = self.runtime("flow-create-replay", "POST", endpoint, {"request": {**create, "input": {**create["input"], "schedules": [{"amount": 1234, "timing": {**timing, "weekdays": [1, 7]}}]}}}, token)
        assert status == 200 and replay == created, "Flow normalized replay changed its receipt"
        revised = {"id": schedule_id, "amount": 2345, "timing": {**timing, "weekdays": [2, 6]}}
        update = {"command": "flow.update", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "flowId": flow_id, "expectedVersion": 1,
            "patch": {"schedules": [revised], "description": None, "showProgress": True}}
        status, edited = self.runtime("flow-update-schedule", "POST", endpoint, {"request": update}, token)
        assert status == 200, "Unused schedule edit failed"
        self.validate_flow_result(edited)
        assert edited["entities"][0]["entity"]["schedules"][0]["version"] == 2 and edited["entities"][0]["entity"]["schedules"][0]["amount"] == 2345 and edited["scopeRevision"] == 7, "Committed schedule version or amount differs"
        conflict_started = time.monotonic()
        status, denial = self.runtime("flow-stale-version", "POST", endpoint, {"request": {**update, "requestId": str(uuid.uuid4())}}, token)
        assert status == 400 and denial.get("code") == "P0001" and denial.get("message") == "EB_VERSION_CONFLICT", "Flow conflict was not permanent"
        self.record("flow-conflict-response-ms", round((time.monotonic() - conflict_started) * 1000))
        for label, request, expected_status, expected_code in [
            ("flow-duplicate-unicode-name", {**create, "requestId": str(uuid.uuid4()), "input": {**create["input"], "name": "synthetic árbol"}}, 409, "EB_DUPLICATE_NAME"),
            ("flow-fractional-money", {**create, "requestId": str(uuid.uuid4()), "input": {**create["input"], "name": "Synthetic fraction", "schedules": [{"amount": 0.5, "timing": timing}]}}, 400, "EB_FRACTIONAL_MINOR_UNITS"),
            ("flow-forged-resolution", {**create, "input": {**create["input"], "schedules": [{"amount": 1234, "timing": timing, "resolvedPositions": [1]}]}}, 400, "EB_INVALID_INPUT"),
            ("flow-transfer-context-denied", {**update, "requestId": str(uuid.uuid4()), "expectedVersion": 2, "patch": {"categoryId": categories["expense"]}}, 400, "EB_TRANSFER_CATEGORY"),
        ]:
            status, denial = self.runtime(label, "POST", endpoint, {"request": request}, token)
            assert status == expected_status and denial.get("message") == expected_code, "Flow input/structure denial failed"
        self.query("flow-seed-dependent-transaction", "INSERT INTO public.transactions(budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ($1::uuid,$2::uuid,$3::uuid,$3::uuid,1,'2024-03-11',123,'manual','inert')", [budget_id, flow_id, schedule_id])
        for label, patch in [("flow-dependent-remove-denied", {"schedules": []}), ("flow-dependent-retime-denied", {"schedules": [{**revised, "amount": 999}]}), ("flow-dependent-context-denied", {"accountId": accounts[1], "transferToAccountId": accounts[0]})]:
            status, denial = self.runtime(label, "POST", endpoint, {"request": {**update, "requestId": str(uuid.uuid4()), "expectedVersion": 2, "patch": patch}}, token)
            assert status == 409 and denial.get("message") == "EB_DEPENDENCY_CONFLICT", "Dependent flow edit did not roll back"
        self.query("flow-grant-editor", "INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ($1::uuid,$2::uuid,'edit')", [budget_id, editor_id])
        editor_update = {**update, "requestId": str(uuid.uuid4()), "expectedVersion": 2, "patch": {"name": "Synthetic editor flow", "schedules": [revised]}}
        status, renamed = self.runtime("flow-editor-safe-update", "POST", endpoint, {"request": editor_update}, editor_token)
        assert status == 200, "Safe editor metadata update failed"
        self.validate_flow_result(renamed)
        assert renamed["entities"][0]["entity"]["version"] == 3 and renamed["entities"][0]["entity"]["schedules"][0]["version"] == 2, "Unchanged child metadata advanced"
        self.query("flow-revoke-editor", "UPDATE public.budget_access SET role='view' WHERE budget_id=$1::uuid AND user_id=$2::uuid", [budget_id, editor_id])
        status, denial = self.runtime("flow-revoked-replay-denied", "POST", endpoint, {"request": editor_update}, editor_token)
        assert status == 403 and denial.get("message") == "EB_DENIED", "Revoked flow writer replayed a receipt"
        status, _ = self.runtime("flow-direct-child-write-denied", "PATCH", "/rest/v1/schedules?id=eq." + schedule_id, {"amount": 0}, token)
        assert status == 403, "Direct schedule write was allowed"
        status, _ = self.runtime("flow-service-write-denied", "POST", endpoint, {"request": create}, privileged=True)
        assert status == 403, "Service credential executed a flow command"
        rows = self.query("flow-final-commit", "SELECT (SELECT count(*)::integer FROM public.flows WHERE budget_id=$1::uuid) AS flows, (SELECT count(*)::integer FROM public.schedules WHERE budget_id=$1::uuid) AS schedules, (SELECT sum(balance)::text FROM public.accounts WHERE budget_id=$1::uuid) AS balance, (SELECT count(*)::integer FROM public.transactions WHERE budget_id=$1::uuid AND schedule_id=$2::uuid AND amount=123 AND balance_state='inert') AS retained_transactions, (SELECT count(*)::integer FROM public.mutation_receipts WHERE scope_kind='budget' AND scope_id=$1::uuid) AS receipts, (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=$1::uuid) AS revision", [budget_id, schedule_id], True)
        assert rows == [{"flows": 1, "schedules": 1, "balance": "0", "retained_transactions": 1, "receipts": 8, "revision": 8}], "Flow rollback, child identity or balance preservation differs"
        self.ledger["flow_mutations"] = "passed"
        self.save()
        return {"budgetId": budget_id, "accountId": accounts[0], "categoryId": categories["expense"], "destinationAccountId": accounts[1], "transferCategoryId": categories["transfer"]}

    def calendar_validation(self, token, context):
        date_only = "2011-12-30"
        base = {"endDate": date_only, "startingPosition": 1}
        definitions = [
            {"amount": 123, "timing": {**base, "kind": "one-time", "oneTimeDate": date_only}},
            {"amount": 321, "timing": {**base, "kind": "weekly", "startDate": date_only, "intervalEvery": 1, "weekdays": [6]}},
            {"amount": 456, "timing": {**base, "kind": "monthly", "startDate": date_only, "intervalEvery": 1, "monthDays": [30]}},
        ]
        endpoint = "/rest/v1/rpc/fn_flow_mutate"
        status, created = self.runtime("calendar-create-flow", "POST", endpoint, {"request": {
            "command": "flow.create", "requestId": str(uuid.uuid4()), "budgetId": context["budgetId"],
            "input": {"name": "Synthetic calendar flow", "accountId": context["accountId"], "categoryId": context["categoryId"], "schedules": definitions}}}, token)
        assert status == 200, "Calendar flow creation failed"
        self.validate_flow_result(created)
        flow = created["entities"][0]["entity"]
        children = {child["kind"]: child for child in flow["schedules"]}
        schedule_id = children["one-time"]["id"]
        history_id = str(uuid.uuid4())
        self.query("calendar-seed-history", """
          INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,paid_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot)
          VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$4::uuid,1,'resolved',DATE '2011-12-30',DATE '2011-12-30',DATE '2011-12-30','Synthetic calendar history',-123,$5::jsonb,$6::jsonb,$7::jsonb)
        """, [history_id, context["budgetId"], flow["id"], schedule_id,
            json.dumps({"id": context["accountId"], "name": "Synthetic checking", "type": "checking", "iconName": None}),
            json.dumps({"id": context["categoryId"], "name": "Synthetic expense", "type": "expense", "iconName": None, "parent": None, "paletteIndex": None}),
            json.dumps({"id": schedule_id, "flowId": flow["id"], **definitions[0]})])
        # Transaction-local settings prove the SQL calendar boundary separately
        # from the authenticated HTTP calls, without changing hosted configuration.
        rows = self.query("calendar-skipped-zone-mappers", """
          WITH configured AS MATERIALIZED (
            SELECT set_config('TimeZone','Pacific/Apia',true),set_config('DateStyle','SQL, DMY',true)
          )
          SELECT current_setting('TimeZone') AS zone,
            eb_private.fn_flow_json($1::uuid,$2::uuid) AS flow,
            eb_private.fn_history_json($1::uuid,$3::uuid) AS history,
            (SELECT jsonb_agg(eb_private.fn_schedule_definition($1::uuid,id) ORDER BY kind) FROM public.schedules WHERE budget_id=$1::uuid AND flow_id=$2::uuid) AS definitions,
            eb_private.fn_schedule_occurrence_date($4::jsonb,'1'::jsonb)=DATE '2011-12-30' AS native_matches,
            eb_private.fn_date_only_text(DATE '2011-12-30') AS date_text,
            eb_private.fn_date_only_text(NULL::date) AS null_date
          FROM configured
        """, [context["budgetId"], flow["id"], history_id, json.dumps(definitions[0]["timing"])])
        assert len(rows) == 1, "Calendar mapper query returned an unexpected count"
        result = rows[0]
        parsed = subprocess.run(["bun", "--eval", "import {flowEntitySchema} from './packages/core/src/flows.ts'; import {historyEntitySchema} from './packages/core/src/history.ts'; const input=await Bun.stdin.json(); flowEntitySchema.parse(input.flow); historyEntitySchema.parse(input.history);"],
            cwd=self.repo_root, input=json.dumps(result), capture_output=True, text=True, timeout=15)
        assert parsed.returncode == 0, "Calendar complete entity contract failed"
        assert result["zone"] == "Pacific/Apia" and result["native_matches"] and result["date_text"] == date_only and result["null_date"] is None, "Calendar native date or zone differs"
        assert all(result["history"][key] == date_only for key in ["dueDate", "payOnDate", "paidDate"]), "Calendar history shifted its date"
        for child in result["flow"]["schedules"]:
            assert (child["oneTimeDate"] or child["startDate"]) == date_only and child["endDate"] == date_only, "Calendar flow shifted its date"
        for definition in result["definitions"]:
            timing = definition["timing"]
            assert timing.get("oneTimeDate", timing.get("startDate")) == date_only and timing["endDate"] == date_only, "Calendar canonical definition shifted its date"
        status, edited = self.runtime("calendar-update-used-flow", "POST", endpoint, {"request": {
            "command": "flow.update", "requestId": str(uuid.uuid4()), "budgetId": context["budgetId"], "flowId": flow["id"], "expectedVersion": 1,
            "patch": {"name": "Synthetic calendar rename", "schedules": [{"id": children[entry["timing"]["kind"]]["id"], **entry} for entry in definitions]}}}, token)
        assert status == 200, "Calendar unchanged used schedule update failed"
        self.validate_flow_result(edited)
        updated = edited["entities"][0]["entity"]
        assert updated["version"] == 2 and len(updated["schedules"]) == 3 and all(child["version"] == 1 and (child["oneTimeDate"] or child["startDate"]) == date_only for child in updated["schedules"]), "Calendar update changed child versions or dates"
        self.ledger["calendar_validation"] = "passed"
        self.save()

    def validate_transaction_result(self, response):
        result = subprocess.run(["bun", "--eval", "import {transactionMutationResultSchema} from './packages/core/src/transactions.ts'; transactionMutationResultSchema.parse(await Bun.stdin.json());"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0, "Live transaction mutation result contract failed"

    def transaction_mutations(self, token, context):
        budget_id = context["budgetId"]
        endpoint = "/rest/v1/rpc/fn_transaction_mutate"
        status, category = self.runtime("transaction-create-override-category", "POST", "/rest/v1/rpc/fn_category_mutate", {"request": {
            "command": "category.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "input": {"name": "Synthetic override income", "type": "income"}}}, token)
        assert status == 200, "Transaction override category failed"
        self.validate_category_result(category)
        category_id = category["entities"][0]["entity"]["id"]
        status, created_flow = self.runtime("transaction-create-flow", "POST", "/rest/v1/rpc/fn_flow_mutate", {"request": {
            "command": "flow.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id,
            "input": {"name": "Synthetic transaction flow", "accountId": context["accountId"], "categoryId": context["categoryId"],
                "schedules": [{"amount": 50, "timing": {"kind": "one-time", "oneTimeDate": "2011-12-30", "startingPosition": 1, "endDate": None}}]}}}, token)
        assert status == 200, "Transaction flow failed"
        self.validate_flow_result(created_flow)
        flow = created_flow["entities"][0]["entity"]
        schedule_id = flow["schedules"][0]["id"]
        self.query("transaction-seed-override", "INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ($1::uuid,$2::uuid,$3::uuid,1,jsonb_build_object('categoryId',$4::text))", [budget_id, flow["id"], schedule_id, category_id])
        target = {"budgetId": budget_id, "flowId": flow["id"], "scheduleId": schedule_id, "position": 1}
        create = {**target, "command": "transaction.create", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 1, "input": {"date": "2011-12-30", "amount": 23}}
        status, created = self.runtime("transaction-post-override-income", "POST", endpoint, {"request": create}, token)
        assert status == 200, "Manual transaction posting failed"
        self.validate_transaction_result(created)
        transaction = next(entry["entity"] for entry in created["entities"] if entry["kind"] == "transaction")
        account = next(entry["entity"] for entry in created["entities"] if entry["kind"] == "account")
        assert account["balance"] == 23 and transaction["amount"] == 23 and transaction["date"] == "2011-12-30" and transaction["balanceState"] == "applied", "Stored override financial effect differs"
        status, replay = self.runtime("transaction-canonical-replay", "POST", endpoint, {"request": {**create, "input": {**create["input"], "amount": 23.0, "description": None}}}, token)
        assert status == 200 and replay == created, "Manual transaction replay repeated posting"
        update = {**target, "command": "transaction.update", "requestId": str(uuid.uuid4()), "transactionId": transaction["id"], "expectedVersion": 1, "expectedFlowVersion": 2, "patch": {"amount": 31, "description": None}}
        status, edited = self.runtime("transaction-update-difference", "POST", endpoint, {"request": update}, token)
        assert status == 200, "Manual transaction amount update failed"
        self.validate_transaction_result(edited)
        assert next(entry["entity"]["balance"] for entry in edited["entities"] if entry["kind"] == "account") == 31 and next(entry["entity"]["version"] for entry in edited["entities"] if entry["kind"] == "transaction") == 2, "Manual transaction update reapplied its full amount"
        started = time.monotonic()
        status, denial = self.runtime("transaction-stale-version", "POST", endpoint, {"request": {**update, "requestId": str(uuid.uuid4())}}, token)
        assert status == 400 and denial.get("code") == "P0001" and denial.get("message") == "EB_VERSION_CONFLICT", "Transaction conflict was not permanent"
        self.record("transaction-conflict-response-ms", round((time.monotonic() - started) * 1000))
        status, denial = self.runtime("transaction-override-retype-denied", "POST", "/rest/v1/rpc/fn_category_mutate", {"request": {
            "command": "category.update", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "categoryId": category_id, "expectedVersion": 1, "patch": {"type": "expense"}}}, token)
        assert status == 409 and denial.get("message") == "EB_DEPENDENCY_CONFLICT", "Occurrence-only category changed reversal direction"
        for label, patch, message in [("transaction-fractional-money", {"amount": 0.5}, "EB_FRACTIONAL_MINOR_UNITS"), ("transaction-forged-origin", {"source": "receipt"}, "EB_INVALID_INPUT")]:
            status, denial = self.runtime(label, "POST", endpoint, {"request": {**create, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 3, "input": {**create["input"], **patch}}}, token)
            assert status == 400 and denial.get("message") == message, "Transaction untrusted input denial differs"
        receipt_id, protected_id = str(uuid.uuid4()), str(uuid.uuid4())
        self.query("transaction-seed-protected-receipt", "WITH receipt AS (INSERT INTO public.receipts(id,budget_id,currency) VALUES ($1::uuid,$2::uuid,'BHD') RETURNING id) INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,receipt_id,balance_state) SELECT $3::uuid,$2::uuid,$4::uuid,$5::uuid,$5::uuid,1,DATE '2011-12-30',2,'receipt',receipt.id,'deferred' FROM receipt", [receipt_id, budget_id, protected_id, flow["id"], schedule_id])
        status, denial = self.runtime("transaction-receipt-edit-denied", "POST", endpoint, {"request": {**update, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 3, "transactionId": protected_id}}, token)
        assert status == 403 and denial.get("message") == "EB_TRANSACTION_PROTECTED", "Receipt row accepted an ordinary manual edit"
        status, _ = self.runtime("transaction-direct-write-denied", "PATCH", "/rest/v1/transactions?id=eq." + transaction["id"], {"amount": 0}, token)
        assert status == 403, "Direct transaction write was allowed"
        status, _ = self.runtime("transaction-service-write-denied", "POST", endpoint, {"request": create}, privileged=True)
        assert status == 403, "Service credential executed a transaction command"
        remove = {**target, "command": "transaction.delete", "requestId": str(uuid.uuid4()), "transactionId": transaction["id"], "expectedVersion": 2, "expectedFlowVersion": 3}
        status, removed = self.runtime("transaction-reverse-manual", "POST", endpoint, {"request": remove}, token)
        assert status == 200, "Manual transaction reversal failed"
        self.validate_transaction_result(removed)
        assert removed["deleted"] == [{"kind": "transaction", "id": transaction["id"], "version": 3}] and next(entry["entity"]["balance"] for entry in removed["entities"] if entry["kind"] == "account") == 0, "Manual reversal did not restore balance and tombstone"
        status, replay = self.runtime("transaction-delete-replay", "POST", endpoint, {"request": remove}, token)
        assert status == 200 and replay == removed, "Manual reversal replay changed its receipt"
        rows = self.query("transaction-final-commit", "SELECT (SELECT balance::text FROM public.accounts WHERE budget_id=$1::uuid AND id=$2::uuid) AS balance, (SELECT count(*)::integer FROM public.transactions WHERE budget_id=$1::uuid AND schedule_id=$3::uuid AND id=$4::uuid AND source='receipt' AND balance_state='deferred' AND amount=2) AS protected_rows, (SELECT count(*)::integer FROM public.mutation_receipts WHERE scope_kind='budget' AND scope_id=$1::uuid AND command LIKE 'transaction.%') AS receipts, (SELECT count(*)::integer FROM public.scope_changes WHERE scope_kind='budget' AND scope_id=$1::uuid AND request_id IN ($5::uuid,$6::uuid,$7::uuid)) AS changes, (SELECT version FROM public.flows WHERE budget_id=$1::uuid AND id=$8::uuid) AS flow_version", [budget_id, context["accountId"], schedule_id, protected_id, create["requestId"], update["requestId"], remove["requestId"], flow["id"]], True)
        assert rows == [{"balance": "0", "protected_rows": 1, "receipts": 3, "changes": 9, "flow_version": 4}], "Transaction atomic readback differs"
        status, transfer_flow = self.runtime("transaction-create-transfer-flow", "POST", "/rest/v1/rpc/fn_flow_mutate", {"request": {
            "command": "flow.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id, "input": {"name": "Synthetic transaction transfer", "accountId": context["accountId"], "categoryId": context["transferCategoryId"], "transferToAccountId": context["destinationAccountId"], "schedules": [{"amount": 7, "timing": {"kind": "one-time", "oneTimeDate": "2024-02-29", "startingPosition": 1, "endDate": None}}]}}}, token)
        assert status == 200, "Transaction transfer flow failed"
        self.validate_flow_result(transfer_flow)
        transfer_flow = transfer_flow["entities"][0]["entity"]
        transfer_target = {"budgetId": budget_id, "flowId": transfer_flow["id"], "scheduleId": transfer_flow["schedules"][0]["id"], "position": 1}
        status, posted = self.runtime("transaction-post-transfer", "POST", endpoint, {"request": {**transfer_target, "command": "transaction.create", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 1, "input": {"date": "2024-02-29", "amount": 7}}}, token)
        assert status == 200, "Transfer transaction failed"
        self.validate_transaction_result(posted)
        assert {entry["entity"]["id"]: entry["entity"]["balance"] for entry in posted["entities"] if entry["kind"] == "account"} == {context["accountId"]: -7, context["destinationAccountId"]: 7}, "Transfer did not post both exact sides"
        transfer_transaction = next(entry["entity"] for entry in posted["entities"] if entry["kind"] == "transaction")
        status, reversed_result = self.runtime("transaction-reverse-transfer", "POST", endpoint, {"request": {**transfer_target, "command": "transaction.delete", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 2, "transactionId": transfer_transaction["id"], "expectedVersion": 1}}, token)
        assert status == 200, "Transfer reversal failed"
        self.validate_transaction_result(reversed_result)
        assert len([entry for entry in reversed_result["entities"] if entry["kind"] == "account"]) == 2 and all(entry["entity"]["balance"] == 0 for entry in reversed_result["entities"] if entry["kind"] == "account"), "Transfer reversal did not restore both accounts"
        self.ledger["transaction_mutations"] = "passed"
        self.save()

    def validate_occurrence_result(self, response):
        result = subprocess.run(["bun", "--eval", "import {occurrenceMutationResultSchema} from './packages/core/src/occurrence-changes.ts'; occurrenceMutationResultSchema.parse(await Bun.stdin.json());"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0, "Live occurrence mutation result contract failed"

    def occurrence_mutations(self, token, context):
        budget_id = context["budgetId"]
        endpoint = "/rest/v1/rpc/fn_occurrence_mutate"
        status, created_flow = self.runtime("occurrence-create-flow", "POST", "/rest/v1/rpc/fn_flow_mutate", {"request": {
            "command": "flow.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id,
            "input": {"name": "Synthetic occurrence flow", "accountId": context["accountId"], "categoryId": context["categoryId"],
                "schedules": [{"amount": 50, "timing": {"kind": "one-time", "oneTimeDate": "2011-12-30", "startingPosition": 1, "endDate": None}}]}}}, token)
        assert status == 200, "Occurrence flow prerequisite failed"
        self.validate_flow_result(created_flow)
        flow = created_flow["entities"][0]["entity"]
        target = {"budgetId": budget_id, "flowId": flow["id"], "scheduleId": flow["schedules"][0]["id"], "position": 1}
        status, posted = self.runtime("occurrence-post-manual", "POST", "/rest/v1/rpc/fn_transaction_mutate", {"request": {
            **target, "command": "transaction.create", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 1, "input": {"date": "2011-12-30", "amount": 23}}}, token)
        assert status == 200, "Occurrence payment prerequisite failed"
        self.validate_transaction_result(posted)
        transaction = next(entry["entity"] for entry in posted["entities"] if entry["kind"] == "transaction")
        change_request = {**target, "command": "occurrence.update", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 2, "expectedVersion": None,
            "patch": {"accountId": {"operation": "set", "value": context["destinationAccountId"]}, "description": {"operation": "set", "value": None}, "name": {"operation": "set", "value": " Synthetic override "}, "payOnDate": {"operation": "set", "value": "2011-12-30"}}}
        status, changed = self.runtime("occurrence-reassign-payment", "POST", endpoint, {"request": change_request}, token)
        assert status == 200, "Occurrence reassignment failed"
        self.validate_occurrence_result(changed)
        change = next(entry["entity"] for entry in changed["entities"] if entry["kind"] == "occurrence-change")
        assert change["description"] is None and change["name"] == "Synthetic override" and change["payOnDate"] == "2011-12-30" and change["version"] == 1, "Occurrence override mapping differs"
        assert {entry["entity"]["id"]: entry["entity"]["balance"] for entry in changed["entities"] if entry["kind"] == "account"} == {context["accountId"]: 0, context["destinationAccountId"]: -23}, "Occurrence reassignment did not reverse and repost"
        status, replay = self.runtime("occurrence-normalized-replay", "POST", endpoint, {"request": {**change_request, "patch": {**change_request["patch"], "name": {"operation": "set", "value": "Synthetic override"}}}}, token)
        assert status == 200 and replay == changed, "Occurrence replay repeated balances or versions"
        started = time.monotonic()
        status, denial = self.runtime("occurrence-stale-version", "POST", endpoint, {"request": {**change_request, "requestId": str(uuid.uuid4())}}, token)
        assert status == 400 and denial.get("code") == "P0001" and denial.get("message") == "EB_VERSION_CONFLICT", "Occurrence conflict was not permanent"
        self.record("occurrence-conflict-response-ms", round((time.monotonic() - started) * 1000))
        inherit_request = {**change_request, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 3, "expectedVersion": 1, "patch": {"description": {"operation": "inherit"}, "paidDate": {"operation": "set", "value": None}}}
        status, inherited = self.runtime("occurrence-inherit-description", "POST", endpoint, {"request": inherit_request}, token)
        assert status == 200, "Occurrence inheritance failed"
        self.validate_occurrence_result(inherited)
        inherited_change = next(entry["entity"] for entry in inherited["entities"] if entry["kind"] == "occurrence-change")
        assert "description" not in inherited_change and inherited_change["paidDate"] is None and inherited_change["version"] == 2 and not any(entry["kind"] == "account" for entry in inherited["entities"]), "Inheritance erased other overrides or changed balances"
        for label, patch, message in [("occurrence-forged-derived-state", {"status": {"operation": "set", "value": "resolved"}}, "EB_INVALID_INPUT"), ("occurrence-fractional-amount", {"amount": {"operation": "set", "value": 0.5}}, "EB_FRACTIONAL_MINOR_UNITS")]:
            status, denial = self.runtime(label, "POST", endpoint, {"request": {**change_request, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 4, "expectedVersion": 2, "patch": patch}}, token)
            assert status == 400 and denial.get("message") == message, "Occurrence input boundary differs"
        status, _ = self.runtime("occurrence-direct-write-denied", "PATCH", "/rest/v1/occurrence_changes?id=eq." + change["id"], {"patch": {}}, token)
        assert status == 403, "Direct occurrence write was allowed"
        status, _ = self.runtime("occurrence-service-write-denied", "POST", endpoint, {"request": change_request}, privileged=True)
        assert status == 403, "Service credential executed an occurrence command"
        reset_request = {**target, "command": "occurrence.reset", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 4, "expectedVersion": 2}
        status, reset = self.runtime("occurrence-reset-reposts", "POST", endpoint, {"request": reset_request}, token)
        assert status == 200, "Occurrence reset failed"
        self.validate_occurrence_result(reset)
        assert reset["deleted"] == [{"kind": "occurrence-change", "id": change["id"], "version": 3}] and {entry["entity"]["id"]: entry["entity"]["balance"] for entry in reset["entities"] if entry["kind"] == "account"} == {context["accountId"]: -23, context["destinationAccountId"]: 0}, "Occurrence reset lost its tombstone or reversal"
        status, replay = self.runtime("occurrence-reset-replay", "POST", endpoint, {"request": reset_request}, token)
        assert status == 200 and replay == reset, "Occurrence reset replay repeated a reversal"
        status, removed = self.runtime("occurrence-delete-payment", "POST", "/rest/v1/rpc/fn_transaction_mutate", {"request": {
            **target, "command": "transaction.delete", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 5, "expectedVersion": 1, "transactionId": transaction["id"]}}, token)
        assert status == 200, "Occurrence reset changed payment identity or version"
        self.validate_transaction_result(removed)
        rows = self.query("occurrence-final-commit", "SELECT (SELECT count(*)::integer FROM public.accounts WHERE budget_id=$1::uuid AND balance<>0) AS nonzero_accounts, (SELECT count(*)::integer FROM public.occurrence_changes WHERE budget_id=$1::uuid AND schedule_id=$2::uuid) AS changes, (SELECT count(*)::integer FROM public.transactions WHERE budget_id=$1::uuid AND schedule_id=$2::uuid) AS transactions, (SELECT count(*)::integer FROM public.mutation_receipts WHERE scope_id=$1::uuid AND command LIKE 'occurrence.%') AS receipts, (SELECT count(*)::integer FROM public.scope_changes WHERE scope_id=$1::uuid AND request_id IN ($3::uuid,$4::uuid,$5::uuid)) AS events, (SELECT version FROM public.flows WHERE id=$6::uuid) AS flow_version", [budget_id, target["scheduleId"], change_request["requestId"], inherit_request["requestId"], reset_request["requestId"], flow["id"]], True)
        assert rows == [{"nonzero_accounts": 0, "changes": 0, "transactions": 0, "receipts": 3, "events": 10, "flow_version": 6}], "Occurrence atomic readback differs"
        self.query("occurrence-seed-attached-receipt", "INSERT INTO public.receipts(budget_id,currency,schedule_id,live_schedule_id,position) VALUES ($1::uuid,'BHD',$2::uuid,$2::uuid,1)", [budget_id, target["scheduleId"]])
        status, denial = self.runtime("occurrence-receipt-context-protected", "POST", endpoint, {"request": {**change_request, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 6}}, token)
        assert status == 409 and denial.get("message") == "EB_DEPENDENCY_CONFLICT", "Attached receipt accepted financial reassignment"
        self.ledger["occurrence_mutations"] = "passed"
        self.save()

    def validate_resolution_result(self, response):
        result = subprocess.run(["bun", "--eval", "import {resolutionMutationResultSchema} from './packages/core/src/resolutions.ts'; resolutionMutationResultSchema.parse(await Bun.stdin.json());"],
            cwd=self.repo_root, input=json.dumps(response), capture_output=True, text=True, timeout=15)
        assert result.returncode == 0, "Live resolution mutation result contract failed"

    def resolution_mutations(self, token, context):
        budget_id = context["budgetId"]
        endpoint = "/rest/v1/rpc/fn_resolution_mutate"
        status, response = self.runtime("resolution-create-flow", "POST", "/rest/v1/rpc/fn_flow_mutate", {"request": {
            "command": "flow.create", "requestId": str(uuid.uuid4()), "budgetId": budget_id,
            "input": {"name": "Synthetic resolution flow", "accountId": context["accountId"], "categoryId": context["categoryId"],
                "schedules": [{"amount": amount, "timing": {"kind": "one-time", "oneTimeDate": "2011-12-30", "startingPosition": 1, "endDate": None}} for amount in [50, 80]]}}}, token)
        assert status == 200, "Resolution flow prerequisite failed"
        self.validate_flow_result(response)
        flow = response["entities"][0]["entity"]
        # UUID ordering is independent of the insertion order; identify children
        # through their distinct stored amounts before testing equal positions.
        schedules = {schedule["amount"]: schedule["id"] for schedule in flow["schedules"]}
        target = {"budgetId": budget_id, "flowId": flow["id"], "scheduleId": schedules[50], "position": 1}
        transactions = []
        for index, planned in enumerate([50, 80]):
            status, posted = self.runtime("resolution-post-manual", "POST", "/rest/v1/rpc/fn_transaction_mutate", {"request": {
                **target, "scheduleId": schedules[planned], "command": "transaction.create", "requestId": str(uuid.uuid4()), "expectedFlowVersion": index + 1,
                "input": {"date": "2011-12-30", "amount": 10 * (index + 1)}}}, token)
            assert status == 200, "Resolution payment prerequisite failed"
            self.validate_transaction_result(posted)
            transactions.append(next(entry["entity"] for entry in posted["entities"] if entry["kind"] == "transaction"))
        resolve = {**target, "command": "occurrence.resolve", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 3, "paidDate": "2024-02-29"}
        status, resolved = self.runtime("resolution-archive-first-schedule", "POST", endpoint, {"request": resolve}, token)
        assert status == 200, "Resolution archival failed"
        self.validate_resolution_result(resolved)
        history = next(entry["entity"] for entry in resolved["entities"] if entry["kind"] == "history")
        assert history["amount"] == -10 and history["budgetedAmount"] == 50 and history["transactionIds"] == [transactions[0]["id"]] and history["paidDate"] == "2024-02-29", "Resolution trusted an unrelated payment or lost stored snapshots"
        assert not any(entry["kind"] == "account" for entry in resolved["entities"]), "Resolution reapplied an existing manual payment"
        rows = self.query("resolution-other-schedule-unchanged", "SELECT version,history_id IS NULL AS open,amount::text AS amount FROM public.transactions WHERE budget_id=$1::uuid AND id=$2::uuid", [budget_id, transactions[1]["id"]], True)
        assert rows == [{"version": 1, "open": True, "amount": "20"}], "Equal-position transaction from another schedule was archived"
        status, replay = self.runtime("resolution-canonical-replay", "POST", endpoint, {"request": {**resolve, "position": 1.0}}, token)
        assert status == 200 and replay == resolved, "Resolution replay changed its committed result"
        started = time.monotonic()
        status, denial = self.runtime("resolution-stale-version", "POST", endpoint, {"request": {**resolve, "requestId": str(uuid.uuid4())}}, token)
        assert status == 400 and denial.get("code") == "P0001" and denial.get("message") == "EB_VERSION_CONFLICT", "Resolution conflict was not permanent"
        self.record("resolution-conflict-response-ms", round((time.monotonic() - started) * 1000))
        undo = {**target, "command": "occurrence.unresolve", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 4, "historyId": history["id"], "expectedVersion": 1, "reverseBalance": True}
        status, restored = self.runtime("resolution-restore-manual", "POST", endpoint, {"request": undo}, token)
        assert status == 200, "Manual history restoration failed"
        self.validate_resolution_result(restored)
        restored_payment = next(entry["entity"] for entry in restored["entities"] if entry["kind"] == "transaction")
        assert restored_payment["id"] == transactions[0]["id"] and restored_payment["version"] == 3 and restored_payment["historyId"] is None and not any(entry["kind"] == "account" for entry in restored["entities"]), "Restoration replaced or reversed an applied payment"
        status, replay = self.runtime("resolution-undo-replay", "POST", endpoint, {"request": undo}, token)
        assert status == 200 and replay == restored, "Undo replay repeated its changes"
        status, removed = self.runtime("resolution-delete-first-payment", "POST", "/rest/v1/rpc/fn_transaction_mutate", {"request": {
            **target, "command": "transaction.delete", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 5, "transactionId": transactions[0]["id"], "expectedVersion": 3}}, token)
        assert status == 200, "Restored payment deletion failed"
        self.validate_transaction_result(removed)
        second_target = {**target, "scheduleId": schedules[80]}
        status, skipped = self.runtime("resolution-skip-second-schedule", "POST", endpoint, {"request": {**second_target, "command": "occurrence.skip", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 6}}, token)
        assert status == 200, "Occurrence skip failed"
        self.validate_resolution_result(skipped)
        skipped_history = next(entry["entity"] for entry in skipped["entities"] if entry["kind"] == "history")
        assert skipped_history["status"] == "deleted" and skipped_history["amount"] == -20 and not any(entry["kind"] == "account" for entry in skipped["entities"]), "Skip changed balances or lost actuals"
        status, restored = self.runtime("resolution-restore-skipped", "POST", endpoint, {"request": {**undo, **second_target, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 7, "historyId": skipped_history["id"], "reverseBalance": False}}, token)
        assert status == 200, "Skipped occurrence restoration failed"
        self.validate_resolution_result(restored)
        status, removed = self.runtime("resolution-delete-second-payment", "POST", "/rest/v1/rpc/fn_transaction_mutate", {"request": {
            **second_target, "command": "transaction.delete", "requestId": str(uuid.uuid4()), "expectedFlowVersion": 8, "transactionId": transactions[1]["id"], "expectedVersion": 3}}, token)
        assert status == 200, "Restored second payment deletion failed"
        self.validate_transaction_result(removed)
        status, paid = self.runtime("resolution-mark-paid-without-payments", "POST", endpoint, {"request": {**resolve, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 9, "paidDate": None}}, token)
        assert status == 200, "No-payment resolution failed"
        self.validate_resolution_result(paid)
        paid_history = next(entry["entity"] for entry in paid["entities"] if entry["kind"] == "history")
        assert paid_history["amount"] == -50 and paid_history["transactionIds"] == [] and next(entry["entity"]["balance"] for entry in paid["entities"] if entry["kind"] == "account") == -50, "No-payment resolution did not apply the stored plan once"
        status, reversed_result = self.runtime("resolution-reverse-mark-paid", "POST", endpoint, {"request": {**undo, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 10, "historyId": paid_history["id"]}}, token)
        assert status == 200, "Mark-paid reversal failed"
        self.validate_resolution_result(reversed_result)
        assert next(entry["entity"]["balance"] for entry in reversed_result["entities"] if entry["kind"] == "account") == 0, "Mark-paid reversal did not restore the balance"
        for label, payload in [("resolution-forged-actuals", {**resolve, "actualAmount": 999}), ("resolution-forged-snapshot", {**resolve, "accountSnapshot": {}})]:
            status, denial = self.runtime(label, "POST", endpoint, {"request": {**payload, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 11}}, token)
            assert status == 400 and denial.get("message") == "EB_INVALID_INPUT", "Resolution accepted client financial state"
        status, _ = self.runtime("resolution-direct-history-write-denied", "PATCH", "/rest/v1/history?id=eq." + paid_history["id"], {"amount": 0}, token)
        assert status == 403, "Direct history write was allowed"
        status, _ = self.runtime("resolution-service-write-denied", "POST", endpoint, {"request": resolve}, privileged=True)
        assert status == 403, "Service credential executed resolution"
        rows = self.query("resolution-final-commit", "SELECT (SELECT count(*)::integer FROM public.accounts WHERE budget_id=$1::uuid AND balance<>0) AS nonzero_accounts, (SELECT count(*)::integer FROM public.history WHERE budget_id=$1::uuid AND flow_id=$2::uuid) AS history, (SELECT count(*)::integer FROM public.transactions WHERE budget_id=$1::uuid AND flow_id=$2::uuid) AS transactions, (SELECT count(*)::integer FROM public.schedule_positions WHERE budget_id=$1::uuid AND schedule_id IN ($3::uuid,$4::uuid)) AS positions, (SELECT version FROM public.flows WHERE id=$2::uuid) AS flow_version, (SELECT count(*)::integer FROM public.mutation_receipts WHERE scope_id=$1::uuid AND command IN ('occurrence.resolve','occurrence.skip','occurrence.unresolve')) AS receipts", [budget_id, flow["id"], schedules[50], schedules[80]], True)
        assert rows == [{"nonzero_accounts": 0, "history": 0, "transactions": 0, "positions": 0, "flow_version": 11, "receipts": 6}], "Resolution final atomic readback differs"
        self.query("resolution-seed-attached-receipt", "INSERT INTO public.receipts(budget_id,currency,schedule_id,live_schedule_id,position) VALUES ($1::uuid,'BHD',$2::uuid,$2::uuid,1)", [budget_id, target["scheduleId"]])
        status, denial = self.runtime("resolution-protected-receipt-denied", "POST", endpoint, {"request": {**resolve, "requestId": str(uuid.uuid4()), "expectedFlowVersion": 11}}, token)
        assert status == 409 and denial.get("message") == "EB_DEPENDENCY_CONFLICT", "Resolution accepted protected receipt context"
        self.ledger["resolution_mutations"] = "passed"
        self.save()

    def scenarios(self):
        status, keys = self.request("identity-read-api-keys", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "Key retrieval failed"
        self.publishable = next(k["api_key"] for k in keys if k.get("type") == "publishable")
        self.secret = next(k["api_key"] for k in keys if k.get("type") == "secret")
        status, denial = self.runtime("identity-signup-denied", "POST", "/auth/v1/signup", {"email": "signup@example.invalid", "password": secrets.token_urlsafe(32)})
        assert status == 422 and denial.get("error_code") == "signup_disabled", "Public signup was not denied"
        password = secrets.token_urlsafe(32)
        status, owner = self.runtime("identity-create-auth-user", "POST", "/auth/v1/admin/users",
            {"email": "owner@example.invalid", "password": password, "email_confirm": True,
             "user_metadata": {"role": "administrator", "is_admin": True, "first_owner": True}}, privileged=True)
        assert status == 200 and re.fullmatch(r"[a-f0-9-]{36}", owner["id"]), "Auth user creation failed"
        owner_id = owner["id"]
        rows = self.query("identity-hook-readback", "SELECT (SELECT count(*)::integer FROM public.users WHERE id = $1::uuid) AS users, (SELECT count(*)::integer FROM public.user_settings WHERE user_id = $1::uuid) AS settings, (SELECT count(*)::integer FROM public.instance_members) AS members", [owner_id], True)
        assert rows == [{"users": 1, "settings": 1, "members": 0}], "Auth hook granted unintended authority"
        status, session = self.runtime("identity-password-signin", "POST", "/auth/v1/token?grant_type=password", {"email": "owner@example.invalid", "password": password})
        assert status == 200 and isinstance(session.get("access_token"), str), "Password sign-in failed"
        token = session["access_token"]
        for attempt in range(20):
            status, response = self.runtime("identity-preowner-bootstrap", "POST", "/rest/v1/rpc/fn_session_bootstrap", {}, token)
            if status == 200: break
            if not (status == 404 and response.get("code") == "PGRST202"): break
            time.sleep(1)
        assert status == 200, "Authenticated bootstrap failed"
        self.validate_bootstrap(response, "membership-required")
        status, denial = self.runtime("budget-unapproved-write-denied", "POST", "/rest/v1/rpc/fn_budget_mutate",
            {"request": {"command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic unapproved", "currency": "JPY"}}}, token)
        assert status == 403 and denial.get("message") == "EB_MEMBERSHIP_REQUIRED", "Unapproved identity created a budget"
        status, _ = self.runtime("identity-self-promotion-denied", "POST", "/rest/v1/rpc/fn_provision_first_owner", {"target_user_id": owner_id}, token)
        assert status == 403, "An ordinary user could provision the owner"
        for label in ("identity-provision-owner", "identity-replay-owner"):
            status, result = self.runtime(label, "POST", "/rest/v1/rpc/fn_provision_first_owner", {"target_user_id": owner_id}, privileged=True)
            assert status == 200 and result == owner_id, "Deliberate owner provisioning failed"
        status, response = self.runtime("identity-ready-bootstrap", "POST", "/rest/v1/rpc/fn_session_bootstrap", {}, token)
        assert status == 200, "Provisioned bootstrap failed"
        self.validate_bootstrap(response, "ready")
        assert response["user"]["id"] == owner_id and response["instanceRole"] == "administrator" and response["budgets"] == [], "Provisioned identity differs"
        self.budget_mutations(token, owner_id)
        status, _ = self.runtime("identity-anonymous-denied", "POST", "/rest/v1/rpc/fn_session_bootstrap", {})
        assert status in (401, 403), "Anonymous bootstrap was allowed"
        sections = token.split(".")
        sections[2] = ("a" if sections[2][0] != "a" else "b") + sections[2][1:]
        status, _ = self.runtime("identity-forged-token-denied", "POST", "/rest/v1/rpc/fn_session_bootstrap", {}, ".".join(sections))
        assert status == 401, "Invalid JWT signature was accepted"
        status, _ = self.runtime("identity-direct-table-denied", "GET", "/rest/v1/users?select=id", token=token)
        assert status == 403, "Direct identity table access was allowed"
        status, _ = self.runtime("identity-final-owner-ban-denied", "PUT", "/auth/v1/admin/users/" + owner_id, {"ban_duration": "1h"}, privileged=True)
        assert 400 <= status < 600, "Final administrator ban was allowed"
        status, _ = self.runtime("identity-final-owner-soft-delete-denied", "DELETE", "/auth/v1/admin/users/" + owner_id, {"should_soft_delete": True}, privileged=True)
        assert 400 <= status < 600, "Final administrator soft deletion was allowed"
        status, _ = self.runtime("identity-final-owner-delete-denied", "DELETE", "/auth/v1/admin/users/" + owner_id, privileged=True)
        assert 400 <= status < 600, "Final administrator deletion was allowed"
        rows = self.query("identity-owner-retained", "SELECT count(*)::integer AS active FROM public.instance_members m JOIN auth.users a ON a.id = m.user_id WHERE m.user_id = $1::uuid AND m.role = 'administrator' AND a.banned_until IS NULL AND a.deleted_at IS NULL", [owner_id], True)
        assert rows == [{"active": 1}], "Refused lifecycle change mutated the owner"
        status, member = self.runtime("identity-create-coowner", "POST", "/auth/v1/admin/users",
            {"email": "coowner@example.invalid", "password": secrets.token_urlsafe(32), "email_confirm": True}, privileged=True)
        assert status == 200 and re.fullmatch(r"[a-f0-9-]{36}", member["id"]), "Co-owner creation failed"
        member_id = member["id"]
        self.query("identity-share-budget", "WITH membership AS (INSERT INTO public.instance_members(user_id, role) VALUES ($1::uuid, 'administrator')), budget AS (INSERT INTO public.budgets(id, name, currency) VALUES ('00000000-0000-4000-8000-000000000010', 'Synthetic shared budget', 'JPY') RETURNING id) INSERT INTO public.budget_access(budget_id, user_id, role) SELECT budget.id, member.id, 'owner' FROM budget CROSS JOIN (VALUES ($1::uuid), ($2::uuid)) AS member(id)", [member_id, owner_id])
        status, _ = self.runtime("identity-coowner-ban-allowed", "PUT", "/auth/v1/admin/users/" + member_id, {"ban_duration": "1h"}, privileged=True)
        assert status == 200, "Co-owner ban positive control failed"
        status, _ = self.runtime("identity-coowner-unban-allowed", "PUT", "/auth/v1/admin/users/" + member_id, {"ban_duration": "none"}, privileged=True)
        assert status == 200, "Co-owner unban positive control failed"
        status, _ = self.runtime("identity-coowner-delete-allowed", "DELETE", "/auth/v1/admin/users/" + member_id, privileged=True)
        assert status == 200, "Co-owner deletion positive control failed"
        rows = self.query("identity-coowned-budget-retained", "SELECT (SELECT count(*)::integer FROM public.budgets) AS budgets, (SELECT count(*)::integer FROM public.budget_access WHERE user_id = $1::uuid AND role = 'owner') AS owners, (SELECT count(*)::integer FROM public.users WHERE id = $2::uuid) AS deleted_users", [owner_id, member_id], True)
        assert rows == [{"budgets": 1, "owners": 1, "deleted_users": 0}], "Co-owner deletion damaged shared data"
        soft_password = secrets.token_urlsafe(32)
        status, member = self.runtime("identity-create-soft-delete-control", "POST", "/auth/v1/admin/users",
            {"email": "soft-delete@example.invalid", "password": soft_password, "email_confirm": True}, privileged=True)
        assert status == 200 and re.fullmatch(r"[a-f0-9-]{36}", member["id"]), "Soft-delete control creation failed"
        status, soft_session = self.runtime("identity-soft-delete-signin", "POST", "/auth/v1/token?grant_type=password", {"email": "soft-delete@example.invalid", "password": soft_password})
        assert status == 200 and isinstance(soft_session.get("access_token"), str), "Soft-delete control sign-in failed"
        status, _ = self.runtime("identity-member-soft-delete-allowed", "DELETE", "/auth/v1/admin/users/" + member["id"], {"should_soft_delete": True}, privileged=True)
        assert status == 200, "Soft deletion positive control failed"
        status, denial = self.change("identity-readonly-helper-denied", "POST", "/database/query", {"query": "SELECT eb_private.fn_identity_active($1::uuid)", "parameters": [member["id"]], "read_only": True})
        assert status == 400 and "permission denied for function fn_identity_active" in json.dumps(denial), "Read-only helper failure was not explained by execute privileges"
        self.record("identity-readonly-helper-reason", "private-function-execute-denied")
        rows = self.query("identity-soft-delete-readback", "SELECT a.deleted_at IS NOT NULL AS deleted, u.email IS NULL AS email_cleared FROM auth.users a JOIN public.users u ON u.id = a.id WHERE a.id = $1::uuid", [member["id"]], True)
        assert rows == [{"deleted": True, "email_cleared": True}], "Soft deletion projection failed"
        status, denial = self.runtime("identity-soft-deleted-session-denied", "POST", "/rest/v1/rpc/fn_session_bootstrap", {}, soft_session["access_token"])
        assert status == 403 and denial.get("message") == "EB_UNAUTHENTICATED", "Soft-deleted account retained session access"
        editor_id, editor_token = self.account_mutations(token, owner_id)
        self.category_mutations(token, editor_id, editor_token)
        flow_context = self.flow_mutations(token, editor_id, editor_token)
        self.calendar_validation(token, flow_context)
        self.transaction_mutations(token, flow_context)
        self.occurrence_mutations(token, flow_context)
        self.resolution_mutations(token, flow_context)
        status, _ = self.runtime("identity-signout", "POST", "/auth/v1/logout?scope=global", token=token)
        assert status == 204, "Sign-out failed"
        status, denial = self.runtime("identity-signed-out-token-denied", "POST", "/rest/v1/rpc/fn_session_bootstrap", {}, token)
        assert status == 403 and denial.get("message") == "EB_UNAUTHENTICATED", "Signed-out token retained application access"
        self.ledger["scenarios"] = "passed"
        self.save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = IdentityProbe(json.load(sys.stdin))
    manifest = json.loads((probe.repo_root / "supabase/migrations.json").read_text())
    inputs = ["packages/feasibility/probes/hosted-identity.py", "supabase/migrations.json", "supabase/resource-inventory.json", "scripts/database-inputs.ts", "scripts/policy/migrations.ts", *[str(path.relative_to(probe.repo_root)) for path in sorted((probe.repo_root / "packages/core/src").glob("*.ts"))], *[entry["file"] for entry in manifest["migrations"]]]
    for relative in inputs:
        source = (probe.repo_root / relative).read_bytes()
        target = probe.directory / "source" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source)
        probe.ledger["source_inputs"][relative] = hashlib.sha256(source).hexdigest()
    probe.ledger["identity_started_utc"] = datetime.now(timezone.utc).isoformat()
    probe.save()
    failed = False
    try:
        probe.setup()
        probe.migrate()
        probe.scenarios()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        failure = {"stage": "identity", "type": type(error).__name__}
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted identity check failed:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
    print("Hosted identity proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
