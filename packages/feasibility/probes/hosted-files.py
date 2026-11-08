"""Opt-in private Storage and database image protocol proof on a disposable free project."""

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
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
from threading import Barrier
import time
import traceback
import urllib.error
import urllib.request
import uuid

spec = importlib.util.spec_from_file_location("hosted_images", Path(__file__).with_name("hosted-images.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
NoRedirect = module.module.module.NoRedirect


class FileProbe(module.ImageProbe):
    def rpc(self, label, name, request, token=None, service=False, expected=200):
        status, result = self.runtime(label, "POST", "/rest/v1/rpc/" + name, {"request": request}, token, service)
        if status != 200 and isinstance(result, dict):
            safe = {key: value for key, value in result.items() if
                    (key == "code" and isinstance(value, str) and re.fullmatch(r"[A-Z0-9]{5}", value)) or
                    (key == "message" and isinstance(value, str) and re.fullmatch(r"EB_[A-Z_]+", value))}
            self.record(label + "-known-error", safe)
        assert status == expected, "File RPC status differs: " + label
        return result

    def wire(self, schema, result):
        assert schema in ("imageUploadTicketSchema", "confirmedImageSchema", "imageVerificationResultSchema", "imageDownloadPinSchema", "imageCleanupClaimsSchema"), "Unknown file wire schema"
        program = "import {" + schema + "} from './packages/core/src/files.ts'; " + schema + ".parse(await Bun.stdin.json());"
        checked = subprocess.run(["bun", "--eval", program], cwd=self.repo_root, input=json.dumps(result), text=True, capture_output=True, timeout=15)
        assert checked.returncode == 0, "Hosted file result violates shared schema"

    def storage(self, label, method, path, data=None, token=None, mime=None, upsert=False, service=False):
        self.owned()
        headers = {"apikey": self.secret if service else self.publishable,
                   "Authorization": "Bearer " + (self.secret if service else token or self.image_token)}
        if mime is not None:
            headers["Content-Type"] = mime
        if upsert:
            headers["x-upsert"] = "true"
        return self.request(label, method, "/storage/v1" + path, data, headers, "https://" + self.target["projectRef"] + ".supabase.co")

    def stored_bytes(self, object_id):
        assert str(uuid.UUID(object_id)) == object_id, "Invalid object identity"
        self.owned()
        origin = "https://" + self.target["projectRef"] + ".supabase.co"
        request = urllib.request.Request(origin + "/storage/v1/object/authenticated/eb-images/" + object_id,
                                         headers={"apikey": self.secret, "Authorization": "Bearer " + self.secret})
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
            assert response.status == 200, "Stored-byte read failed"
            data = response.read(2097153)
            mime = response.headers.get("Content-Type")
        assert 0 < len(data) <= 2097152, "Stored-byte size differs"
        self.record("file-stored-bytes", {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        return data, mime

    def race_uploads(self, object_id, payloads):
        assert str(uuid.UUID(object_id)) == object_id, "Invalid race object identity"
        assert len(payloads) == 2 and payloads[0] != payloads[1], "Distinct race fixtures required"
        self.owned()
        url = "https://" + self.target["projectRef"] + ".supabase.co/storage/v1/object/eb-images/" + object_id
        start = Barrier(2, timeout=10)
        def upload(data):
            request = urllib.request.Request(url, data=data, method="POST", headers={
                "apikey": self.publishable, "Authorization": "Bearer " + self.image_token, "Content-Type": "image/png"})
            start.wait()
            try:
                response = urllib.request.build_opener(NoRedirect()).open(request, timeout=30)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                status = response.status
                assert len(response.read(65537)) <= 65536, "Upload race response exceeded bound"
            return status
        # Only HTTP calls run concurrently. Ownership and private ledger writes
        # stay outside workers so evidence is not overwritten by competing saves.
        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = list(workers.map(upload, payloads))
        self.record("file-concurrent-uploads", outcomes)
        assert outcomes.count(200) == 1 and all(value in (200, 400, 403, 409) for value in outcomes), "Concurrent uploads were not immutable"
        stored, _ = self.stored_bytes(object_id)
        assert stored == payloads[outcomes.index(200)], "Losing upload replaced the successful request's bytes"

    def confirm_stored(self, ticket, token):
        object_id = ticket["objectId"]
        status, allowed = self.runtime("file-worker-current-authorization", "POST", "/rest/v1/rpc/fn_image_upload_allowed", {"object_name": object_id}, token)
        assert status == 200 and allowed is True, "Worker lacks current upload authority"
        data, mime = self.stored_bytes(object_id)
        assert mime == ticket["metadata"]["mimeType"], "Stored MIME differs from intent"
        status, decoded = self.request("file-decode-stored-bytes", "POST", "/functions/v1/eb-image-validation", data,
                                       {"apikey": self.publishable, "Authorization": "Bearer " + token, "Content-Type": mime},
                                       "https://" + self.target["projectRef"] + ".supabase.co")
        assert status == 200 and decoded["metadata"] == ticket["metadata"], "Actual stored image differs from its intent"
        verified = self.rpc("file-worker-attestation", "fn_image_verify", {"objectId": object_id, "metadata": decoded["metadata"]}, service=True)
        self.wire("imageVerificationResultSchema", verified)
        confirmed = self.rpc("file-user-confirmation", "fn_image_confirm", {"objectId": object_id}, token)
        self.wire("confirmedImageSchema", confirmed)
        return confirmed

    def signed_bytes(self, label, path):
        # The exact relative capability was validated at issuance. No credential
        # header or redirect is allowed on this capability-bearing download.
        origin = "https://" + self.target["projectRef"] + ".supabase.co"
        self.owned()
        request = urllib.request.Request(origin + "/storage/v1" + path)
        try:
            response = urllib.request.build_opener(NoRedirect()).open(request, timeout=15)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            status = response.status
            data = response.read(2097153)
        assert len(data) <= 2097152, "Signed read exceeded image bound"
        self.record(label, {"status": status, "bytes": len(data)})
        return status, data

    def cleanup_claims(self):
        status, result = self.runtime("file-cleanup-claim", "POST", "/rest/v1/rpc/fn_image_cleanup_claim", {}, privileged=True)
        assert status == 200, "Cleanup claim failed"
        self.wire("imageCleanupClaimsSchema", result)
        return result

    def delete_claim(self, claim):
        object_id = claim["objectId"]
        status, _ = self.storage("file-worker-delete", "DELETE", "/object/eb-images", {"prefixes": [object_id]}, service=True)
        assert status == 200, "Storage worker deletion failed"
        status, _ = self.storage("file-worker-deleted-absence", "GET", "/object/authenticated/eb-images/" + object_id, service=True)
        assert status in (400, 404), "Deleted object still readable"
        assert self.rpc("file-cleanup-acknowledge", "fn_image_cleanup_finish", {**claim, "result": "deleted"}, service=True) is True, "Cleanup acknowledgement failed"

    def validate_lifecycle(self, token, users, budget_id, budget_image, prepare, data):
        object_id = budget_image["objectId"]
        pin = self.rpc("file-current-reader-pin", "fn_image_pin", {"objectId": object_id}, users["viewer"]["token"])
        self.wire("imageDownloadPinSchema", pin)
        assert pin["image"] == budget_image, "Download pin metadata differs"
        pin_expiry = datetime.fromisoformat(pin["pinExpiresAt"].replace("Z", "+00:00")).timestamp()
        assert 100 <= pin_expiry - time.time() <= 125, "Download protection interval differs"
        status, signed = self.storage("file-service-signed-read", "POST", "/object/sign/eb-images/" + object_id, {"expiresIn": 60}, service=True)
        assert status == 200 and isinstance(signed, dict), "Signed download issuance failed"
        path = signed.get("signedURL")
        assert isinstance(path, str) and len(path) < 4096 and re.fullmatch(r"/object/sign/eb-images/" + re.escape(object_id) + r"\?token=[A-Za-z0-9_.-]+", path), "Signed capability destination differs"
        encoded = path.split("?token=", 1)[1].split(".")
        assert len(encoded) == 3, "Signed capability format differs"
        # Read an expiry bound from this fixed-origin trusted service response;
        # this is not a user-token authentication decision or signature verifier.
        payload = json.loads(base64.urlsafe_b64decode(encoded[1] + "=" * (-len(encoded[1]) % 4)))
        expiry = payload.get("exp")
        assert type(expiry) is int and time.time() < expiry <= min(pin_expiry, time.time() + 65), "Signed URL outlives its download pin"
        self.record("file-signed-read-bounds", {"urlLifetimeSeconds": 60, "pinCoversUrl": True})
        status, downloaded = self.signed_bytes("file-signed-read", path)
        assert status == 200 and downloaded == data, "Signed download bytes differ"
        self.query("file-revoke-reader", "DELETE FROM public.budget_access WHERE budget_id=$1::uuid AND user_id=$2::uuid", [budget_id, users["viewer"]["id"]])
        self.rpc("file-revoked-reader-new-pin", "fn_image_pin", {"objectId": object_id}, users["viewer"]["token"], expected=403)
        status, downloaded = self.signed_bytes("file-issued-link-revocation-window", path)
        assert status == 200 and downloaded == data, "Expected bounded issued-link window differs"
        refused = self.rpc("file-live-download-blocks-retirement", "fn_image_retire", {"objectId": object_id}, token, expected=400)
        assert refused["message"] == "EB_FILE_IN_USE", "Live download pin did not protect bytes"

        # Controlled service upload after deletion models late completion. This
        # verifies real metadata reconciliation, not a paused provider worker.
        late = prepare({"kind": "personal"})
        late_id = late["objectId"]
        assert self.rpc("file-abandon-pending", "fn_image_retire", {"objectId": late_id}, token) is True
        work = self.cleanup_claims()
        assert len(work) == 1 and work[0]["objectId"] == late_id, "Unexpected cleanup claim scope"
        self.delete_claim(work[0])
        status, _ = self.storage("file-controlled-late-completion", "POST", "/object/eb-images/" + late_id, data, mime="image/png", service=True)
        assert status == 200, "Late-completion control failed"
        self.rpc("file-late-completion-unreadable", "fn_image_read", {"objectId": late_id}, token, expected=403)
        status, queued = self.runtime("file-late-completion-reconcile", "POST", "/rest/v1/rpc/fn_image_cleanup_reconcile", {}, privileged=True)
        assert status == 200 and queued == 1, "Late completion was not queued"
        work = self.cleanup_claims()
        assert len(work) == 1 and work[0]["objectId"] == late_id, "Reconciliation claim differs"
        self.delete_claim(work[0])
        assert self.rpc("file-old-cleanup-ack-refused", "fn_image_cleanup_finish", {**work[0], "result": "deleted"}, service=True) is False

        remaining = max(0, expiry - time.time() + 2)
        assert remaining <= 65, "Signed expiry wait exceeded bound"
        deadline = time.monotonic() + remaining
        while time.monotonic() < deadline:
            time.sleep(max(0, min(1, deadline - time.monotonic())))
        status, _ = self.signed_bytes("file-signed-read-expired", path)
        assert status in (400, 403), "Expired signed URL still downloads bytes"
        remaining = max(0, pin_expiry - time.time() + 1)
        assert remaining <= 125, "Pin expiry wait exceeded bound"
        self.record("file-waiting-pin-expiry", {"remainingSeconds": round(remaining, 2)})
        deadline = time.monotonic() + remaining
        while time.monotonic() < deadline:
            time.sleep(max(0, min(1, deadline - time.monotonic())))
        assert self.rpc("file-retire-after-pin-expiry", "fn_image_retire", {"objectId": object_id}, token) is True
        work = self.cleanup_claims()
        assert len(work) == 1 and work[0]["objectId"] == object_id, "Post-expiry deletion claim differs"
        self.delete_claim(work[0])
        self.rpc("file-retired-image-read", "fn_image_read", {"objectId": object_id}, token, expected=403)
        self.record("file-lifecycle", "passed; actual signed expiry and Storage deletion, controlled late completion")

    def validate_files(self):
        # Reuse the actual deployed decoder proof. No second image implementation.
        self.validate_images()
        token = self.image_token
        status, _ = self.runtime("file-provision-owner", "POST", "/rest/v1/rpc/fn_provision_first_owner", {"target_user_id": self.image_owner}, privileged=True)
        assert status == 200, "File owner provisioning failed"
        users = {}
        for role in ("editor", "viewer", "other"):
            password = secrets.token_urlsafe(32)
            status, user = self.runtime("file-create-" + role, "POST", "/auth/v1/admin/users", {"email": role + "@example.invalid", "password": password, "email_confirm": True}, privileged=True)
            assert status == 200 and str(uuid.UUID(user["id"])) == user["id"], "File participant creation failed"
            self.query("file-approve-" + role, "INSERT INTO public.instance_members(user_id,role) VALUES ($1::uuid,'member')", [user["id"]])
            status, session = self.runtime("file-signin-" + role, "POST", "/auth/v1/token?grant_type=password", {"email": role + "@example.invalid", "password": password})
            assert status == 200, "File participant sign-in failed"
            users[role] = {"id": user["id"], "token": session["access_token"]}
        budget_result = self.rpc("file-budget-create", "fn_budget_mutate", {"command": "budget.create", "requestId": str(uuid.uuid4()), "input": {"name": "Synthetic file budget", "currency": "JPY"}}, token)
        self.validate_budget_result(budget_result)
        budget_id = budget_result["entities"][0]["entity"]["id"]
        for name, role in (("editor", "edit"), ("viewer", "view")):
            self.query("file-budget-" + name, "INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ($1::uuid,$2::uuid,$3::text)", [budget_id, users[name]["id"], role])
        fixtures = self.repo_root / "packages/platform/tests/fixtures/images"
        data = (fixtures / "rgb.png").read_bytes()
        metadata = {"mimeType": "image/png", "byteSize": len(data), "sha256": hashlib.sha256(data).hexdigest(), "width": 3, "height": 2}

        def prepare(scope, acting_token=token):
            request = {"requestId": str(uuid.uuid4()), "scope": scope, "metadata": metadata}
            ticket = self.rpc("file-prepare", "fn_image_prepare", request, acting_token)
            self.wire("imageUploadTicketSchema", ticket)
            assert ticket["metadata"] == metadata and ticket["scope"] == scope, "Intent metadata differs"
            replay = self.rpc("file-prepare-replay", "fn_image_prepare", request, acting_token)
            assert replay == ticket, "Intent replay changed identity or expiry"
            return ticket

        racing = prepare({"kind": "personal"})
        self.race_uploads(racing["objectId"], (data, (fixtures / "boundary.png").read_bytes()))

        personal = prepare({"kind": "personal"})
        object_id = personal["objectId"]
        path = "/object/eb-images/" + object_id
        pending = self.rpc("file-unverified-refusal", "fn_image_confirm", {"objectId": object_id}, token, expected=400)
        assert pending["message"] == "EB_IMAGE_UNVERIFIED", "Missing attestation was not refused"
        status, _ = self.storage("file-ordinary-upload", "POST", path, data, mime="image/png")
        assert status == 200, "Ordinary owned upload failed"
        for label, method, body, upsert in [("duplicate", "POST", data, False), ("upsert", "POST", b"changed", True), ("overwrite", "PUT", b"changed", False)]:
            status, _ = self.storage("file-refuse-" + label, method, path, body, mime="image/png", upsert=upsert)
            assert status in (400, 403, 409), "Image overwrite was not refused"
        for label, operation in [("signed-upload", "/object/upload/sign/eb-images/"), ("signed-download", "/object/sign/eb-images/")]:
            body = {} if label == "signed-upload" else {"expiresIn": 60}
            sign_target = prepare({"kind": "personal"})["objectId"] if label == "signed-upload" else object_id
            # A service control proves this endpoint exists; its capability is
            # never exposed, used or persisted. Ordinary users cannot obtain it.
            status, _ = self.storage("file-service-endpoint-control-" + label, "POST", operation + sign_target, body, service=True)
            assert status == 200, "Storage signing endpoint control failed"
            status, _ = self.storage("file-refuse-" + label, "POST", operation + sign_target, body)
            assert status in (400, 403), "User obtained a signed Storage capability"
        for name, actor in [("owner", token), ("other", users["other"]["token"])]:
            status, _ = self.storage("file-pending-read-" + name, "GET", "/object/authenticated/eb-images/" + object_id, token=actor)
            assert status in (400, 403, 404), "Pending image became readable"
        stored, _ = self.stored_bytes(object_id)
        assert stored == data, "Refused overwrite altered stored bytes"
        self.rpc("file-client-attestation-denied", "fn_image_verify", {"objectId": object_id, "metadata": metadata}, token, expected=403)
        self.rpc("file-other-confirm-denied", "fn_image_confirm", {"objectId": object_id}, users["other"]["token"], expected=403)
        confirmed = self.confirm_stored(personal, token)
        assert self.rpc("file-confirm-replay", "fn_image_confirm", {"objectId": object_id}, token) == confirmed, "Confirmation replay differs"
        assert self.rpc("file-personal-read", "fn_image_read", {"objectId": object_id}, token) == confirmed, "Confirmed personal metadata differs"
        self.rpc("file-personal-isolation", "fn_image_read", {"objectId": object_id}, users["other"]["token"], expected=403)

        status, removed = self.storage("file-direct-delete-refusal", "DELETE", "/object/eb-images", {"prefixes": [object_id]})
        assert (status == 200 and removed == []) or status in (400, 403), "User deleted an immutable image"
        stored, _ = self.stored_bytes(object_id)
        assert stored == data, "Direct delete changed stored bytes"
        status, _ = self.storage("file-confirmed-direct-read", "GET", "/object/authenticated/eb-images/" + object_id)
        assert status in (400, 403, 404), "Raw confirmed image read bypassed the service boundary"

        oversized = prepare({"kind": "personal"})
        status, answer = self.storage("file-storage-byte-cap", "POST", "/object/eb-images/" + oversized["objectId"], b"x" * 2097153, mime="image/png")
        assert status == 413 or (status == 400 and isinstance(answer, dict) and str(answer.get("statusCode")) == "413"), "Storage byte cap was not enforced"
        invalid_mime = prepare({"kind": "personal"})
        status, _ = self.storage("file-storage-mime-cap", "POST", "/object/eb-images/" + invalid_mime["objectId"], b"<svg/>", mime="image/svg+xml")
        assert status in (400, 415), "Storage MIME allowlist was not enforced"

        mismatch = prepare({"kind": "personal"})
        different = (fixtures / "rgb.jpeg").read_bytes()
        status, _ = self.storage("file-store-different-valid-image", "POST", "/object/eb-images/" + mismatch["objectId"], different, mime="image/jpeg")
        assert status == 200, "Mismatch fixture upload failed"
        actual, actual_mime = self.stored_bytes(mismatch["objectId"])
        assert actual == different and actual_mime == "image/jpeg", "Mismatch stored-byte fixture differs"
        status, decoded = self.request("file-decode-different-stored-image", "POST", "/functions/v1/eb-image-validation", actual,
                                       {"apikey": self.publishable, "Authorization": "Bearer " + token, "Content-Type": actual_mime},
                                       "https://" + self.target["projectRef"] + ".supabase.co")
        assert status == 200 and decoded["metadata"]["sha256"] == hashlib.sha256(different).hexdigest(), "Mismatch actual decoder fixture failed"
        refused = self.rpc("file-actual-metadata-mismatch", "fn_image_verify", {"objectId": mismatch["objectId"], "metadata": decoded["metadata"]}, service=True, expected=400)
        assert refused["message"] == "EB_IMAGE_MISMATCH", "Different actual image was attested"
        refused = self.rpc("file-mismatch-stays-unverified", "fn_image_confirm", {"objectId": mismatch["objectId"]}, token, expected=400)
        assert refused["message"] == "EB_IMAGE_UNVERIFIED", "Mismatch became confirmed"

        budget_scope = {"kind": "budget", "budgetId": budget_id}
        self.rpc("file-view-upload-denied", "fn_image_prepare", {"requestId": str(uuid.uuid4()), "scope": budget_scope, "metadata": metadata}, users["viewer"]["token"], expected=403)
        budget_ticket = prepare(budget_scope, users["editor"]["token"])
        status, _ = self.storage("file-budget-upload", "POST", "/object/eb-images/" + budget_ticket["objectId"], data, token=users["editor"]["token"], mime="image/png")
        assert status == 200, "Budget upload failed"
        self.rpc("file-owner-cannot-adopt", "fn_image_confirm", {"objectId": budget_ticket["objectId"]}, token, expected=403)
        budget_confirmed = self.confirm_stored(budget_ticket, users["editor"]["token"])
        assert self.rpc("file-budget-view-read", "fn_image_read", {"objectId": budget_ticket["objectId"]}, users["viewer"]["token"]) == budget_confirmed, "Budget view metadata differs"
        self.rpc("file-budget-other-read", "fn_image_read", {"objectId": budget_ticket["objectId"]}, users["other"]["token"], expected=403)

        revoked = prepare(budget_scope, users["editor"]["token"])
        self.query("file-revoke-editor", "DELETE FROM public.budget_access WHERE budget_id=$1::uuid AND user_id=$2::uuid", [budget_id, users["editor"]["id"]])
        status, _ = self.storage("file-revoked-upload", "POST", "/object/eb-images/" + revoked["objectId"], data, token=users["editor"]["token"], mime="image/png")
        assert status in (400, 403), "Revoked writer uploaded bytes"
        self.rpc("file-revoked-confirm-replay", "fn_image_confirm", {"objectId": budget_ticket["objectId"]}, users["editor"]["token"], expected=403)
        self.validate_lifecycle(token, users, budget_id, budget_confirmed, prepare, data)
        status, _ = self.runtime("file-signout", "POST", "/auth/v1/logout?scope=global", token=token)
        assert status == 204, "File owner sign-out failed"
        denied = self.rpc("file-signed-out-read", "fn_image_read", {"objectId": object_id}, token, expected=403)
        assert denied["message"] == "EB_UNAUTHENTICATED", "Signed-out session remained authorized"
        self.record("file-protocol", "passed; stored bytes, pin expiry and cleanup, no UI or production transport acceptance")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = FileProbe(json.load(sys.stdin))
    probe.ledger["purpose"] = "02.4 image intents, private Storage, download pins and coordinated cleanup"
    manifest = json.loads((probe.repo_root / "supabase/migrations.json").read_text())
    inputs = [entry["file"] for entry in manifest["migrations"]]
    inputs += ["supabase/migrations.json", "supabase/access-matrix.json", "supabase/resource-inventory.json", "packages/feasibility/probes/hosted-files.py", "packages/feasibility/probes/hosted-images.py", "packages/feasibility/probes/hosted-identity.py", "packages/platform/src/server/image-validation.ts", "packages/platform/probes/image-validation.ts", "packages/platform/package.json", "packages/core/src/files.ts", "packages/core/src/images.ts", "scripts/build-image-probe.mjs"]
    inputs += [str(path.relative_to(probe.repo_root)) for path in sorted((probe.repo_root / "packages/platform/tests/fixtures/images").iterdir())]
    for relative in inputs:
        source = (probe.repo_root / relative).read_bytes()
        target = probe.directory / "source" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source)
        probe.ledger["source_inputs"][relative] = hashlib.sha256(source).hexdigest()
    probe.ledger["files_started_utc"] = datetime.now(timezone.utc).isoformat()
    probe.save()
    failed = False
    try:
        probe.setup()
        probe.migrate()
        probe.validate_files()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        failure = {"stage": "files", "type": type(error).__name__}
        failure["locations"] = [{"file": str(Path(frame.filename).relative_to(probe.repo_root)), "line": frame.lineno, "function": frame.name}
                                for frame in traceback.extract_tb(error.__traceback__) if Path(frame.filename).is_relative_to(probe.repo_root)]
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted file check failed:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
    print("Hosted file proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
