"""Opt-in concrete data adapter proof on one guarded disposable free project."""

import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import traceback
import uuid

spec = importlib.util.spec_from_file_location("hosted_image_services", Path(__file__).with_name("hosted-image-services.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DataAdapterProbe(module.ImageServiceProbe):
    def validate_adapter(self):
        password = secrets.token_urlsafe(32)
        status, user = self.runtime("adapter-create-user", "POST", "/auth/v1/admin/users", {
            "email": "adapter@example.invalid", "password": password, "email_confirm": True}, privileged=True)
        assert status == 200 and str(uuid.UUID(user["id"])) == user["id"], "Adapter identity creation failed"
        status, session = self.runtime("adapter-signin", "POST", "/auth/v1/token?grant_type=password", {
            "email": "adapter@example.invalid", "password": password})
        assert status == 200 and isinstance(session.get("access_token"), str), "Adapter sign-in failed"
        token = session["access_token"]

        def execute(stage):
            self.owned()
            checked = subprocess.run(["bun", "packages/platform/probes/hosted-data.ts", "--allow-hosted-validation"],
                cwd=self.repo_root, input=json.dumps({"projectReference": self.target["projectRef"],
                    "publishableKey": self.publishable, "userId": user["id"], "accessToken": token, "stage": stage}),
                capture_output=True, text=True, timeout=180)
            assert checked.returncode == 0, "Concrete adapter scenario failed: " + stage
            result = json.loads(checked.stdout)
            assert result["stage"] == stage and result["passed"] is True, "Adapter completion receipt differs"
            self.record("adapter-" + stage, {key: value for key, value in result.items() if key not in ("budgetId", "accountId", "flowId")})
            return result

        execute("membership-required")
        self.query("adapter-approve-member", "INSERT INTO public.instance_members(user_id,role) VALUES ($1::uuid,'member')", [user["id"]])
        result = execute("active")
        rows = self.query("adapter-independent-commit", """
          SELECT (SELECT balance FROM public.accounts WHERE id=$1::uuid) AS balance,
            (SELECT version FROM public.flows WHERE id=$2::uuid) AS flow_version,
            (SELECT count(*)::integer FROM public.history WHERE budget_id=$3::uuid) AS history,
            (SELECT count(*)::integer FROM public.transactions WHERE budget_id=$3::uuid) AS transactions
        """, [result["accountId"], result["flowId"], result["budgetId"]], read_only=True)
        assert rows == [{"balance": 1000, "flow_version": 6, "history": 0, "transactions": 0}], "Adapter committed financial readback differs"
        status, _ = self.runtime("adapter-signout", "POST", "/auth/v1/logout?scope=global", token=token)
        assert status == 204, "Adapter sign-out failed"
        execute("revoked")
        self.record("adapter-boundary", "passed; all eight real HTTP operations, seven mutation families, committed financial readback, three idempotent replays, two exact errors and revoked-session refusal; native and packaged evidence remain pending")

    def validate_lifecycle(self, token, users, budget_id, budget_image, prepare, data):
        self.validate_adapter()
        super().validate_lifecycle(token, users, budget_id, budget_image, prepare, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = DataAdapterProbe(json.load(sys.stdin))
    probe.ledger["purpose"] = "03.1 shared hosted data adapter and image response-reader regression"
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
    probe.ledger["services_started_utc"] = datetime.now(timezone.utc).isoformat()
    probe.save()
    failed = False
    try:
        probe.setup()
        probe.migrate()
        probe.validate_services()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        failure = {"stage": "data-adapter", "type": type(error).__name__}
        failure["locations"] = [{"file": str(Path(frame.filename).relative_to(probe.repo_root)), "line": frame.lineno, "function": frame.name}
                                for frame in traceback.extract_tb(error.__traceback__) if Path(frame.filename).is_relative_to(probe.repo_root)]
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted adapter check failed:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
    print("Hosted adapter proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
