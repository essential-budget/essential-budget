"""Opt-in actual image HTTP services on one guarded disposable free project."""

import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import tomllib
import traceback
import uuid

spec = importlib.util.spec_from_file_location("hosted_files", Path(__file__).with_name("hosted-files.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ImageServiceProbe(module.FileProbe):
    def service_wire(self, schema, result):
        sources = {"signedImageReadSchema": "file-access", "fileServiceErrorSchema": "file-service", "imageCleanupResultSchema": "file-service"}
        assert schema in sources, "Unknown service wire schema"
        program = "import {" + schema + "} from './packages/core/src/" + sources[schema] + ".ts'; " + schema + ".parse(await Bun.stdin.json());"
        checked = subprocess.run(["bun", "--eval", program], cwd=self.repo_root, input=json.dumps(result), text=True, capture_output=True, timeout=15)
        assert checked.returncode == 0, "Hosted service result violates shared schema"

    def service(self, label, body, token=None, expected=200, cleanup=False, key=None, method="POST", code=None):
        self.owned()
        headers = {"Content-Type": "application/json"}
        if key is not None:
            headers["apikey"] = key
        elif not cleanup:
            headers["apikey"] = self.publishable
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        slug = "eb-image-cleanup" if cleanup else "eb-images"
        status, result = self.request(label, method, "/functions/v1/" + slug, body, headers, "https://" + self.target["projectRef"] + ".supabase.co")
        # Only validated product error fields are retained, never arbitrary
        # provider diagnostics, credentials, response bodies or signed links.
        if isinstance(result, dict) and set(result) == {"code", "parameters", "retryable"}:
            self.service_wire("fileServiceErrorSchema", result)
            self.record(label + "-error", result)
        assert status == expected, "Image service status differs: " + label
        if code is not None:
            self.service_wire("fileServiceErrorSchema", result)
            assert result["code"] == code, "Image service error differs: " + label
        return result

    def validate_images(self):
        super().validate_images()
        config = tomllib.loads((self.repo_root / "supabase/config.toml").read_text())
        for slug, name, verify in [("eb-images", "images", True), ("eb-image-cleanup", "image-cleanup", False)]:
            entry = config["functions"][slug]
            assert entry == {"entrypoint": "../packages/platform/edge/dist/" + name + ".js", "verify_jwt": verify}, "Service deployment configuration differs"
            source = (self.repo_root / "packages/platform/edge/dist" / (name + ".js")).read_bytes()
            self.ledger.setdefault("service_bundle_sha256", {})[slug] = hashlib.sha256(source).hexdigest()
            (self.directory / (name + ".js")).write_bytes(source)
            boundary = "eb-service-" + str(uuid.uuid4())
            metadata = json.dumps({"entrypoint_path": "index.js", "name": slug, "verify_jwt": verify})
            body = (f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n'
                    f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="index.js"\r\nContent-Type: application/javascript\r\n\r\n').encode() + source + f'\r\n--{boundary}--\r\n'.encode()
            status, deployed = self.change("service-deploy-" + name, "POST", "/functions/deploy?slug=" + slug, body, {"Content-Type": "multipart/form-data; boundary=" + boundary})
            assert status == 201 and deployed["verify_jwt"] is verify and deployed["status"] == "ACTIVE", "Service deployment failed"
        command = {"operation": "read", "objectId": str(uuid.uuid4())}
        self.service("service-anonymous", command, expected=401)
        self.service("service-forged", command, "invalid-fixture-token", expected=401)
        self.service("service-secret-is-not-user", command, self.secret, expected=401)
        self.service("service-method", None, self.image_token, method="GET", expected=405, code="invalid_input")
        self.service("service-preflight", None, method="OPTIONS", expected=204)
        self.service("service-strict-request", {**command, "actorId": self.image_owner}, self.image_token, expected=400, code="invalid_input")
        self.service("service-invalid-json", b"{", self.image_token, expected=400, code="invalid_input")
        self.service("service-request-size", b" " * 2049, self.image_token, expected=400, code="invalid_input")
        for label, key, token in [("anonymous", None, None), ("publishable", self.publishable, None), ("user", self.publishable, self.image_token)]:
            self.service("cleanup-refuse-" + label, {}, token, cleanup=True, key=key, expected=401, code="unauthenticated")
        self.service("cleanup-method", None, cleanup=True, key=self.secret, method="GET", expected=405, code="invalid_input")
        self.service("cleanup-caller-scope", {"objectId": command["objectId"]}, cleanup=True, key=self.secret, expected=400, code="invalid_input")

    def confirm_stored(self, ticket, token):
        command = {"operation": "confirm", "objectId": ticket["objectId"]}
        result = self.service("service-confirm-stored", command, token)
        self.wire("confirmedImageSchema", result)
        assert result["objectId"] == ticket["objectId"] and result["metadata"] == ticket["metadata"], "Service confirmation differs from actual stored image"
        assert self.service("service-confirm-replay", command, token) == result, "Service confirmation replay differs"
        return result

    def cleanup_one(self, object_id):
        result = self.service("service-cleanup", {}, cleanup=True, key=self.secret)
        self.service_wire("imageCleanupResultSchema", result)
        assert result == {"claimed": 1, "removed": 1, "retrying": 0}, "Service cleanup did not acknowledge exactly one removal"
        rows = self.query("service-cleanup-independent-absence", "SELECT count(*)::integer AS remaining FROM storage.objects WHERE bucket_id='eb-images' AND name=$1::text", [object_id], read_only=True)
        assert rows == [{"remaining": 0}], "Removed Storage metadata remains"

    def validate_lifecycle(self, token, users, budget_id, budget_image, prepare, data):
        object_id = budget_image["objectId"]
        self.final_object_id = object_id
        command = {"operation": "read", "objectId": object_id}
        self.service("service-other-budget-denied", command, users["other"]["token"], expected=403, code="denied")
        signed = self.service("service-current-viewer-read", command, users["viewer"]["token"])
        self.service_wire("signedImageReadSchema", signed)
        assert signed["image"] == budget_image, "Service read metadata differs"
        origin = "https://" + self.target["projectRef"] + ".supabase.co/storage/v1"
        assert signed["url"].startswith(origin), "Service signed origin differs"
        path = signed["url"][len(origin):]
        assert re.fullmatch(r"/object/sign/eb-images/" + re.escape(object_id) + r"\?token=[A-Za-z0-9_.-]+", path), "Service signed destination differs"
        expiry = datetime.fromisoformat(signed["expiresAt"].replace("Z", "+00:00")).timestamp()
        rows = self.query("service-independent-pin", "SELECT extract(epoch FROM expires_at)::double precision AS expiry FROM public.object_pins WHERE object_id=$1::uuid AND kind='download'", [object_id], read_only=True)
        assert len(rows) == 1, "Service must create exactly one download pin"
        pin_expiry = rows[0]["expiry"]
        assert time.time() < expiry <= min(pin_expiry, time.time() + 60), "Service URL expiry exceeds bound"
        status, downloaded = self.signed_bytes("service-signed-bytes", path)
        assert status == 200 and downloaded == data, "Service signed bytes differ"
        self.query("service-revoke-reader", "DELETE FROM public.budget_access WHERE budget_id=$1::uuid AND user_id=$2::uuid", [budget_id, users["viewer"]["id"]])
        self.service("service-revoked-new-read", command, users["viewer"]["token"], expected=403, code="denied")
        status, downloaded = self.signed_bytes("service-issued-revocation-window", path)
        assert status == 200 and downloaded == data, "Issued service link window differs"
        refused = self.rpc("service-pin-blocks-retirement", "fn_image_retire", {"objectId": object_id}, token, expected=400)
        assert refused["message"] == "EB_FILE_IN_USE", "Service download pin did not protect bytes"

        # Actual handler failure after decoding different valid stored bytes.
        mismatch = prepare({"kind": "personal"})
        different = (self.repo_root / "packages/platform/tests/fixtures/images/rgb.jpeg").read_bytes()
        status, _ = self.storage("service-mismatch-upload", "POST", "/object/eb-images/" + mismatch["objectId"], different, mime="image/jpeg")
        assert status == 200, "Service mismatch fixture failed"
        self.service("service-mismatch-confirm", {"operation": "confirm", "objectId": mismatch["objectId"]}, token, expected=400, code="image_mismatch")
        self.service("service-personal-isolation", {"operation": "read", "objectId": mismatch["objectId"]}, users["other"]["token"], expected=403, code="denied")
        corrupt = prepare({"kind": "personal"})
        status, _ = self.storage("service-corrupt-upload", "POST", "/object/eb-images/" + corrupt["objectId"], b"not an image", mime="image/png")
        assert status == 200, "Service corrupt fixture failed"
        self.service("service-corrupt-confirm", {"operation": "confirm", "objectId": corrupt["objectId"]}, token, expected=400, code="invalid_image")

        late = prepare({"kind": "personal"})
        late_id = late["objectId"]
        assert self.rpc("service-abandon-pending", "fn_image_retire", {"objectId": late_id}, token) is True
        self.cleanup_one(late_id)
        status, _ = self.storage("service-controlled-late-upload", "POST", "/object/eb-images/" + late_id, data, mime="image/png", service=True)
        assert status == 200, "Service late completion fixture failed"
        self.service("service-late-upload-unreadable", {"operation": "read", "objectId": late_id}, token, expected=403, code="denied")
        self.cleanup_one(late_id)

        for label, deadline, limit in [("signed", expiry + 2, 65), ("pin", pin_expiry + 1, 125)]:
            remaining = max(0, deadline - time.time())
            assert remaining <= limit, "Service expiry wait exceeded bound"
            self.record("service-wait-" + label, {"remainingSeconds": round(remaining, 2)})
            end = time.monotonic() + remaining
            while time.monotonic() < end:
                time.sleep(max(0, min(1, end - time.monotonic())))
            if label == "signed":
                status, _ = self.signed_bytes("service-expired-link", path)
                assert status in (400, 403), "Expired service link still delivers bytes"
        assert self.rpc("service-retire-after-pin", "fn_image_retire", {"objectId": object_id}, token) is True
        self.cleanup_one(object_id)
        self.service("service-retired-read", command, token, expected=403, code="denied")
        self.record("service-lifecycle", "passed; actual handlers, signed expiry, cleanup and controlled late completion")

    def validate_services(self):
        self.validate_files()
        status, result = self.runtime("service-signed-out-auth", "GET", "/auth/v1/user", token=self.image_token)
        assert status == 403 and isinstance(result, dict), "Signed-out Auth status differs"
        # Recognize only the documented code, never retaining raw diagnostics.
        assert result.get("code") == "session_not_found" or result.get("error_code") == "session_not_found", "Signed-out Auth code differs"
        self.record("service-signed-out-auth-code", "session_not_found")
        self.service("service-signed-out-read", {"operation": "read", "objectId": self.final_object_id}, self.image_token, expected=401, code="unauthenticated")
        self.record("service-http-boundary", "passed; built user and service entries, no UI or production acceptance")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = ImageServiceProbe(json.load(sys.stdin))
    probe.ledger["purpose"] = "02.4 production image HTTP services on disposable test hosting"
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
        failure = {"stage": "image-services", "type": type(error).__name__}
        failure["locations"] = [{"file": str(Path(frame.filename).relative_to(probe.repo_root)), "line": frame.lineno, "function": frame.name}
                                for frame in traceback.extract_tb(error.__traceback__) if Path(frame.filename).is_relative_to(probe.repo_root)]
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted service check failed:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
    print("Hosted service proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
