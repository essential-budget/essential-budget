"""Opt-in actual RPC error mapping and deployed image-service regression."""

import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import traceback
import uuid

spec = importlib.util.spec_from_file_location("hosted_image_services", Path(__file__).with_name("hosted-image-services.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

EXPECTED = {
    "error-membership-required": "membership_required",
    "budget-request-mismatch": "duplicate_request_mismatch",
    "budget-stale-version": "version_conflict",
    "budget-forged-actor": "invalid_input",
    "budget-direct-write-denied": "denied",
    "budget-service-write-denied": "capability_unavailable",
    "budget-old-entity-replay-denied": "denied",
    "file-unverified-refusal": "image_unverified",
    "file-other-confirm-denied": "denied",
    "file-actual-metadata-mismatch": "image_mismatch",
    "file-view-upload-denied": "denied",
    "file-signed-out-read": "unauthenticated",
}


class ErrorProbe(module.ImageServiceProbe):
    def runtime(self, label, method, path, body=None, token=None, privileged=False):
        status, result = super().runtime(label, method, path, body, token, privileged)
        if label in EXPECTED:
            assert status >= 400, "Expected actual rejected operation: " + label
            context = {"authority": "service" if privileged else "user", "operation": "mutation"}
            request_id = body.get("request", {}).get("requestId") if isinstance(body, dict) else None
            if request_id is not None:
                context["requestId"] = request_id
            # Credentials and raw diagnostics stay out of argv, output and the
            # receipt. Only the validated portable result may be recorded.
            program = """
              import assert from 'node:assert/strict';
              import {databaseFailure} from './packages/platform/src/database-errors.ts';
              import {platformErrorSchema} from './packages/core/src/errors.ts';
              const input=await Bun.stdin.json();
              const result=platformErrorSchema.parse(databaseFailure(input.body,input.context));
              assert.equal(result.code,input.expected);
              assert.deepEqual(result.parameters,{});
              assert.equal(result.requestId,input.context.requestId);
              process.stdout.write(JSON.stringify(result));
            """
            checked = subprocess.run(["bun", "--eval", program], cwd=self.repo_root,
                input=json.dumps({"body": result, "context": context, "expected": EXPECTED[label]}),
                text=True, capture_output=True, timeout=15)
            assert checked.returncode == 0, "Actual RPC error mapping differs: " + label
            self.record("error-mapped-" + label, json.loads(checked.stdout))
            self.error_labels.add(label)
        return status, result

    def validate_images(self):
        self.error_labels = set()
        super().validate_images()
        request = {"command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic unapproved", "currency": "JPY"}}
        status, _ = self.runtime("error-membership-required", "POST", "/rest/v1/rpc/fn_budget_mutate", {"request": request}, self.image_token)
        assert status == 403, "Unapproved mutation status differs"
        status, _ = self.runtime("error-provision-owner", "POST", "/rest/v1/rpc/fn_provision_first_owner", {"target_user_id": self.image_owner}, privileged=True)
        assert status == 200, "Synthetic owner provisioning failed"
        self.budget_mutations(self.image_token, self.image_owner)

    def validate_services(self):
        super().validate_services()
        assert self.error_labels == set(EXPECTED), "Actual error controls are incomplete"
        self.record("error-boundary", "passed; twelve actual RPC error mappings, exact correlation and sanitized parameters, plus deployed image-service regression; native bridge and runtime reconciliation remain pending")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = ErrorProbe(json.load(sys.stdin))
    probe.ledger["purpose"] = "02.5 exact error mapping and image HTTP regression on disposable test hosting"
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
        failure = {"stage": "translated-errors", "type": type(error).__name__}
        failure["locations"] = [{"file": str(Path(frame.filename).relative_to(probe.repo_root)), "line": frame.lineno, "function": frame.name}
                                for frame in traceback.extract_tb(error.__traceback__) if Path(frame.filename).is_relative_to(probe.repo_root)]
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted error check failed:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
    print("Hosted error proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
