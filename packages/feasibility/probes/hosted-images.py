"""Opt-in trusted image decoder proof on one guarded disposable free project."""

import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import secrets
import sys
import uuid

spec = importlib.util.spec_from_file_location("hosted_identity", Path(__file__).with_name("hosted-identity.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ImageProbe(module.IdentityProbe):
    def validate_images(self):
        status, keys = self.request("image-read-keys", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "Image project keys unavailable"
        self.publishable = next(key["api_key"] for key in keys if key.get("type") == "publishable")
        self.secret = next(key["api_key"] for key in keys if key.get("type") == "secret")
        password = secrets.token_urlsafe(32)
        status, owner = self.runtime("image-create-owner", "POST", "/auth/v1/admin/users", {"email": "owner@example.invalid", "password": password, "email_confirm": True}, privileged=True)
        assert status == 200 and str(uuid.UUID(owner["id"])) == owner["id"], "Image test owner creation failed"
        self.image_owner = owner["id"]
        status, session = self.runtime("image-signin", "POST", "/auth/v1/token?grant_type=password", {"email": "owner@example.invalid", "password": password})
        assert status == 200 and isinstance(session.get("access_token"), str), "Image sign-in failed"
        token = session["access_token"]
        self.image_token = token
        source = (self.repo_root / "packages/platform/probes/dist/image-validation.js").read_bytes()
        self.ledger["image_bundle_sha256"] = hashlib.sha256(source).hexdigest()
        (self.directory / "image-function.js").write_bytes(source)
        boundary = "eb-image-" + str(uuid.uuid4())
        metadata = json.dumps({"entrypoint_path": "index.js", "name": "eb-image-validation", "verify_jwt": True})
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="index.js"\r\nContent-Type: application/javascript\r\n\r\n').encode() + source + f'\r\n--{boundary}--\r\n'.encode()
        status, deployed = self.change("image-deploy", "POST", "/functions/deploy?slug=eb-image-validation", body, {"Content-Type": "multipart/form-data; boundary=" + boundary})
        assert status == 201 and deployed["verify_jwt"] is True and deployed["status"] == "ACTIVE", "Image function deployment failed"
        origin = "https://" + self.target["projectRef"] + ".supabase.co"
        fixtures = self.repo_root / "packages/platform/tests/fixtures/images"

        def call(label, data, mime, expected, authorization=token, method="POST"):
            self.owned()
            headers = {"apikey": self.publishable, "Content-Type": mime}
            if authorization is not None:
                headers["Authorization"] = "Bearer " + authorization
            status, answer = self.request("image-" + label, method, "/functions/v1/eb-image-validation", data, headers, origin)
            assert status == expected, "Image runtime scenario failed: " + label
            return answer

        png = (fixtures / "rgb.png").read_bytes()
        call("anonymous", png, "image/png", 401, None)
        call("forged", png, "image/png", 401, "invalid-fixture-token")
        call("secret-is-not-user", png, "image/png", 401, self.secret)
        call("method", None, "image/png", 405, method="GET")
        for name, mime, width, height in [("rgb.png", "image/png", 3, 2), ("rgb.jpeg", "image/jpeg", 3, 2), ("rgb.webp", "image/webp", 3, 2), ("boundary.png", "image/png", 4096, 4096)]:
            data = (fixtures / name).read_bytes()
            answer = call(name, data, mime, 200)
            assert answer["metadata"] == {"mimeType": mime, "byteSize": len(data), "width": width, "height": height, "sha256": hashlib.sha256(data).hexdigest()}, "Hosted decoded metadata differs"
            assert type(answer["elapsedMs"]) in (int, float) and math.isfinite(answer["elapsedMs"]) and answer["elapsedMs"] >= 0, "Invalid image measurement"
            assert set(answer["memory"]) == {"rss", "heapTotal", "heapUsed", "external"}, "Invalid memory observation fields"
            assert all(type(value) is int and value >= 0 for value in answer["memory"].values()), "Invalid memory observation values"
            self.ledger.setdefault("image_observations", []).append({"fixture": name, **answer})
            self.save()
            self.record("image-observation", {"fixture": name, **answer})
        call("wrong-mime", png, "image/jpeg", 400)
        call("empty", b"", "image/png", 400)
        call("oversize", b"x" * 2097153, "image/png", 413)
        call("over-area", (fixtures / "over-area.png").read_bytes(), "image/png", 400)
        call("over-width", (fixtures / "over-width.png").read_bytes(), "image/png", 400)
        call("animated", (fixtures / "animated.webp").read_bytes(), "image/webp", 400)
        call("animated-png", (fixtures / "animated.png").read_bytes(), "image/png", 400)
        corrupt = bytearray(png)
        corrupt[20:-12] = b"\0" * (len(corrupt) - 32)
        call("corrupt", bytes(corrupt), "image/png", 400)
        call("retry-after-failures", png, "image/png", 200)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = ImageProbe(json.load(sys.stdin))
    probe.ledger["purpose"] = "02.4 trusted image decoder boundary"
    inputs = ["packages/feasibility/probes/hosted-images.py", "packages/platform/src/server/image-validation.ts", "packages/platform/probes/image-validation.ts", "packages/platform/package.json", "packages/core/src/images.ts", "scripts/build-image-probe.mjs", "bun.lock"]
    inputs.extend(str(path.relative_to(probe.repo_root)) for path in sorted((probe.repo_root / "packages/platform/tests/fixtures/images").iterdir()))
    for relative in inputs:
        source = (probe.repo_root / relative).read_bytes()
        target = probe.directory / "source" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source)
        probe.ledger["source_inputs"][relative] = hashlib.sha256(source).hexdigest()
    probe.ledger["image_started_utc"] = datetime.now(timezone.utc).isoformat()
    probe.save()
    failed = False
    try:
        probe.setup()
        probe.validate_images()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        failure = {"stage": "images", "type": type(error).__name__}
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted image check failed:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Hosted cleanup incomplete; private ownership receipt retained.", flush=True)
    print("Hosted image proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
