"""Opt-in physical Safari scenarios. Private ledgers retain exact ownership and failures."""

import argparse
import hashlib
import json
import os
import pathlib
import plistlib
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Run:
    def __init__(self, args):
        self.args = args
        self.repository = pathlib.Path(__file__).resolve().parents[4]
        self.work = self.repository / ".local" / "ios-cloud" / uuid.uuid4().hex
        self.work.mkdir(parents=True, mode=0o700)
        self.path = self.work / "ledger.json"
        self.sequence = 0
        self.env = dict(os.environ, CLOUDSDK_PYTHON=sys.executable)
        self.ledger = {
            "project": args.project, "bucket": "eb-safari-probe-" + self.work.name,
            "purpose": "safari-recovery", "transport": args.transport, "device": args.device,
            "os": args.os, "xcode": args.xcode, "package": json.loads(args.package.with_name("package-receipt.json").read_text()),
        }
        package = self.ledger["package"]
        if args.package.stat().st_size > 100 * 1024 * 1024 or hashlib.sha256(args.package.read_bytes()).hexdigest() != package["sha256"]:
            raise ValueError("Package digest or size check failed")
        self.expected = package["tests"]
        if not self.expected or len(set(self.expected)) != len(self.expected) or not set(self.expected) <= {
            "testSafariArchiveDownload", "testSafariDownloadCancellation", "testSafariPhysicalStoragePressure",
        }:
            raise ValueError("Unknown or empty scenario selection")
        self.terminal = False
        self.submitted = False
        self.uploads = {}
        self.save()
        print("Private run ledger: " + str(self.path.relative_to(self.repository)), flush=True)

    def save(self):
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.ledger, indent=2))
        temporary.replace(self.path)

    def command(self, label, args, check=True, timeout=180):
        self.sequence += 1
        prefix = self.work / f"{self.sequence:03d}-{label}"
        result = subprocess.run(["gcloud", *args, "--project=" + self.args.project, "--quiet"],
                                capture_output=True, env=self.env, timeout=timeout)
        prefix.with_suffix(".stdout").write_bytes(result.stdout)
        prefix.with_suffix(".stderr").write_bytes(result.stderr)
        if check and result.returncode:
            raise RuntimeError(label + " failed; private logs retained")
        return result

    def api(self, method, url, data=None, authenticated=True):
        parsed = urllib.parse.urlsplit(url)
        if (parsed.scheme != "https" or parsed.netloc not in {"storage.googleapis.com", "testing.googleapis.com"}
                or parsed.fragment):
            raise ValueError("Cloud API destination refused")
        headers = {"Content-Type": "application/json"}
        if authenticated:
            credential = subprocess.run(["gcloud", "auth", "print-access-token"],
                                        capture_output=True, env=self.env, timeout=30)
            if credential.returncode or not credential.stdout.strip():
                raise RuntimeError("Cloud credential retrieval failed")
            headers["Authorization"] = "Bearer " + credential.stdout.decode().strip()
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.build_opener(NoRedirect).open(request, timeout=45) as response:
                return response.status, dict(response.headers), response.read(1024 * 1024)
        except urllib.error.HTTPError as error:
            return error.code, {}, b""
        except (urllib.error.URLError, TimeoutError):
            raise RuntimeError("Cloud API transport failed; no destination or credential logged") from None

    def prepare_uploads(self):
        if "testSafariArchiveDownload" not in self.expected:
            return
        for key, name in [("EB_FIXTURE_EXPORT_ARCHIVE", "download.zip"),
                          ("EB_FIXTURE_EXPORT_RECEIPT", "download-receipt.json")]:
            url = "https://storage.googleapis.com/upload/storage/v1/b/" + self.ledger["bucket"] + "/o?uploadType=resumable&ifGenerationMatch=0"
            status, headers, _ = self.api("POST", url, json.dumps({"name": "export/" + name}).encode())
            location = next((v for k, v in headers.items() if k.lower() == "location"), None)
            if status != 200 or not location:
                raise RuntimeError("Could not initialize isolated synthetic upload")
            parsed = urllib.parse.urlsplit(location)
            if (parsed.scheme != "https" or parsed.netloc != "storage.googleapis.com" or parsed.fragment or
                    parsed.path != "/upload/storage/v1/b/" + self.ledger["bucket"] + "/o" or
                    not urllib.parse.parse_qs(parsed.query).get("upload_id")):
                raise ValueError("Upload destination identity refused")
            self.uploads[key] = location
            (self.work / "upload-sessions.json").write_text(json.dumps(self.uploads))

    def package(self):
        destination = self.work / "submitted.zip"
        manifests = 0
        with zipfile.ZipFile(self.args.package) as source, zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as output:
            for item in source.infolist():
                if item.file_size > 100 * 1024 * 1024 or item.filename.startswith("/") or ".." in pathlib.PurePosixPath(item.filename).parts:
                    raise ValueError("Unsafe test package entry")
                data = source.read(item)
                if item.filename.endswith(".xctestrun"):
                    manifests += 1
                    manifest = plistlib.loads(data)
                    target = manifest["SafariAccessTests"]
                    if target["OnlyTestIdentifiers"] != ["SafariAccessTests/" + name for name in self.expected]:
                        raise ValueError("Test selection differs from signed-package receipt")
                    target.setdefault("EnvironmentVariables", {}).update(self.uploads)
                    data = plistlib.dumps(manifest)
                output.writestr(item, data)
        if manifests != 1:
            raise ValueError("Expected one test manifest")
        self.ledger["submittedSha256"] = hashlib.sha256(destination.read_bytes()).hexdigest()
        self.save()
        return destination

    def observe(self, cancel=False):
        if self.args.transport == "device-run":
            identity = self.ledger["sessionId"]
            if cancel:
                self.command("cancel", ["alpha", "device-run", "sessions", "cancel", identity])
            result = json.loads(self.command("observe", ["alpha", "device-run", "sessions", "describe", identity, "--full", "--format=json"]).stdout)
            if result.get("name", "").split("/")[-1] != identity:
                raise ValueError("Device session identity changed")
            self.terminal = result.get("sessionReport", {}).get("status", {}).get("statusType") in {"DONE", "CANCELLED", "CANCELED"}
        else:
            identity = self.ledger["matrixId"]
            url = "https://testing.googleapis.com/v1/projects/" + self.args.project + "/testMatrices/" + identity
            if cancel:
                status, _, _ = self.api("POST", url + ":cancel", b"{}")
                if status != 200:
                    raise RuntimeError("Matrix cancellation failed")
            status, _, body = self.api("GET", url)
            if status != 200:
                raise RuntimeError("Matrix observation failed")
            result = json.loads(body)
            if result.get("testMatrixId") != identity or result.get("projectId") != self.args.project:
                raise ValueError("Matrix identity changed")
            self.terminal = result.get("state") in {"FINISHED", "ERROR", "INVALID", "INCONCLUSIVE", "CANCELLED"}
        self.ledger["latestObservation"] = result
        if self.terminal:
            self.ledger["terminalObservation"] = result
        self.save()
        return result

    def collect_log_tail(self, item, output):
        # Large device logs remain in cloud storage; retain only a bounded final
        # segment with the actual failure hierarchy, pinned to the listed generation.
        size = int(item["size"])
        limit = 8 * 1024 * 1024
        start = max(0, size - limit)
        credential = subprocess.run(["gcloud", "auth", "print-access-token"],
                                    capture_output=True, env=self.env, timeout=30)
        if credential.returncode or not credential.stdout.strip():
            raise RuntimeError("Log credential retrieval failed")
        url = ("https://storage.googleapis.com/storage/v1/b/" +
               urllib.parse.quote(self.ledger["bucket"], safe="") + "/o/" +
               urllib.parse.quote(item["name"], safe="") + "?alt=media&generation=" +
               urllib.parse.quote(str(item["generation"]), safe=""))
        request = urllib.request.Request(url, headers={
            "Authorization": "Bearer " + credential.stdout.decode().strip(),
            "Range": f"bytes={start}-{size - 1}",
        })
        try:
            with urllib.request.build_opener(NoRedirect).open(request, timeout=60) as response:
                expected = f"bytes {start}-{size - 1}/{size}"
                if response.status != 206 or response.headers.get("Content-Range") != expected:
                    raise RuntimeError("Device log range identity refused")
                body = response.read(limit + 1)
                if len(body) != size - start:
                    raise RuntimeError("Device log range size refused")
                output.write_bytes(body)
        except (urllib.error.URLError, TimeoutError):
            raise RuntimeError("Device log collection failed; private bucket retained") from None

    def execute(self):
        bucket = self.ledger["bucket"]
        self.command("create-bucket", ["storage", "buckets", "create", "gs://" + bucket, "--location=us-central1",
                                      "--uniform-bucket-level-access", "--public-access-prevention", "--soft-delete-duration=0"])
        self.ledger["bucketCreated"] = True
        self.save()
        observation = json.loads(self.command("observe-bucket", ["storage", "buckets", "describe", "gs://" + bucket, "--format=json"]).stdout)
        if (observation.get("name") != bucket or observation.get("public_access_prevention") != "enforced" or
                observation.get("uniform_bucket_level_access") is not True or
                not observation.get("generation") or not observation.get("creation_time")):
            raise ValueError("Private bucket ownership or access policy missing")
        self.ledger["bucketObservation"] = observation
        self.save()
        self.prepare_uploads()
        package = self.package()
        self.submitted = True
        self.ledger["submissionAttempted"] = True
        self.save()
        if self.args.transport == "device-run":
            command = ["alpha", "device-run", "sessions", "submit", "xctest", "--device=" + self.args.device,
                       "--test=" + str(package), "--bucket-name=" + bucket, "--xcode-version=" + self.args.xcode,
                       "--xctest-timeout=20m", "--flaky-test-attempts=1", "--locale=en-US", "--async", "--format=json"]
        else:
            command = ["beta", "firebase", "test", "ios", "run", "--test=" + str(package),
                       "--device=model=" + self.args.device + ",version=" + self.args.os + ",locale=en_US,orientation=portrait",
                       "--xcode-version=" + self.args.xcode, "--timeout=20m", "--num-flaky-test-attempts=0",
                       "--no-record-video", "--results-bucket=" + bucket, "--results-dir=fixture", "--async", "--format=json"]
        result = self.command("submit", command, check=False, timeout=240)
        self.ledger["submitExitCode"] = result.returncode
        if self.args.transport == "device-run":
            match = re.search(r"Creating session \[(session-[a-z0-9-]+)\]", result.stderr.decode())
            if match:
                self.ledger["sessionId"] = match.group(1)
        else:
            try:
                value = json.loads(result.stdout)
                if isinstance(value, dict) and re.fullmatch(r"matrix-[a-z0-9]+", value.get("testMatrixId", "")):
                    self.ledger["matrixId"] = value["testMatrixId"]
            except ValueError:
                pass
            if not self.ledger.get("matrixId"):
                match = re.search(r"\b(matrix-[a-z0-9]+)\b", result.stderr.decode())
                if match:
                    self.ledger["matrixId"] = match.group(1)
        self.save()
        if result.returncode or not (self.ledger.get("sessionId") or self.ledger.get("matrixId")):
            raise RuntimeError("Submission incomplete; exact identity must be reconciled before cleanup")
        print("Physical Safari test submitted", flush=True)
        deadline = time.monotonic() + 2400
        while time.monotonic() < deadline:
            result = self.observe()
            if self.terminal:
                break
            time.sleep(20)
        if not self.terminal:
            raise RuntimeError("Device test exceeded bounded wait")
        self.ledger["artifactCollectionPending"] = True
        self.save()
        items = json.loads(self.command("list-artifacts", ["storage", "objects", "list", "gs://" + bucket + "/**", "--format=json"]).stdout)
        self.ledger["artifacts"] = items
        self.ledger["hasArchiveOutput"] = all(any(x["name"] == "export/" + name for x in items)
                                               for name in ["download.zip", "download-receipt.json"])
        self.ledger["awaitingArchiveVerification"] = self.ledger["hasArchiveOutput"]
        self.save()
        receipts = []
        for index, item in enumerate(items):
            if item["bucket"] != bucket:
                raise ValueError("Artifact bucket identity changed")
            name = item["name"]
            if not name.endswith((".xml", "/system.log", "/syslog.txt", "/xcodebuild_output.log")):
                continue
            output = self.work / (f"output-{index}.xml" if name.endswith(".xml") else f"output-{index}.log")
            if int(item["size"]) > 20 * 1024 * 1024:
                if name.endswith(".xml"):
                    raise ValueError("Oversized JUnit result; private bucket retained")
                output = output.with_suffix(".tail.log")
                self.collect_log_tail(item, output)
                self.ledger.setdefault("diagnosticTails", []).append({"artifactIndex": index, "bytes": output.stat().st_size,
                                                                      "sha256": hashlib.sha256(output.read_bytes()).hexdigest()})
            else:
                self.command("fetch-artifact", ["storage", "cp", "gs://" + bucket + "/" + name, str(output)])
            if name.endswith(".xml"):
                document = ET.parse(output)
                receipts.append({"testNames": [x.get("name") for x in document.findall(".//testcase")],
                                 "failures": len(document.findall(".//failure")) + len(document.findall(".//error")),
                                 "skipped": len(document.findall(".//skipped")), "sha256": hashlib.sha256(output.read_bytes()).hexdigest()})
        self.ledger["junitReceipts"] = receipts
        self.ledger["artifactCollectionPending"] = False
        provider_pass = (result.get("sessionReport", {}).get("result", {}).get("resultType") == "PASSED" if
                         self.args.transport == "device-run" else result.get("state") == "FINISHED" and result.get("outcomeSummary") == "SUCCESS")
        self.ledger["verifiedScenarios"] = bool(provider_pass and receipts and all(
            sorted(r["testNames"]) == sorted(self.expected) and r["failures"] == 0 and r["skipped"] == 0 for r in receipts))
        self.save()
        if not self.ledger["verifiedScenarios"] or (self.uploads and not self.ledger["hasArchiveOutput"]):
            raise RuntimeError("Required scenario or archive export failed; private evidence retained")
        print("Selected native scenarios passed; archive integrity is a separate required check", flush=True)

    def cleanup(self):
        if (self.ledger.get("sessionId") or self.ledger.get("matrixId")) and not self.terminal:
            self.observe(cancel=True)
            for _ in range(18):
                if self.terminal:
                    break
                time.sleep(10)
                self.observe()
        if self.submitted and not self.terminal:
            print("Submission identity or terminal state requires reconciliation; resources retained", flush=True)
            return
        cancellations = []
        for key, url in self.uploads.items():
            status, _, body = self.api("DELETE", url, b"", authenticated=False)
            if status in {200, 201}:
                # A finalized session returns the completed object, including to DELETE.
                # It must match the exact independently listed generation before proceeding.
                metadata = json.loads(body)
                name = "export/" + ("download.zip" if key == "EB_FIXTURE_EXPORT_ARCHIVE" else "download-receipt.json")
                matches = [item for item in self.ledger.get("artifacts", []) if item.get("name") == name]
                if (len(matches) != 1 or any(not matches[0].get(field) or metadata.get(field) != matches[0][field]
                                            for field in ["bucket", "name", "generation"]) or
                        not isinstance(metadata.get("size"), str) or not metadata["size"].isdigit() or
                        int(metadata["size"]) != matches[0].get("size")):
                    raise ValueError("Completed upload identity mismatch; bucket retained")
            elif status not in {204, 404, 410, 499}:
                raise RuntimeError("Upload capability cancellation unconfirmed; private ledger retained")
            cancellations.append(status)
        self.ledger["uploadSessionCancellationStatuses"] = cancellations
        self.save()
        if self.ledger.get("artifactCollectionPending"):
            print("Private bucket retained until required diagnostic collection completes", flush=True)
            return
        if self.ledger.get("awaitingArchiveVerification"):
            print("Private synthetic archive retained for independent cloud integrity verification", flush=True)
            return
        if self.ledger.get("bucketCreated"):
            expected = self.ledger.get("bucketObservation")
            current = json.loads(self.command("bucket-before-delete", ["storage", "buckets", "describe", "gs://" + self.ledger["bucket"], "--format=json"]).stdout)
            if not expected or any(not expected.get(k) or current.get(k) != expected[k] for k in ["name", "generation", "creation_time"]):
                raise ValueError("Bucket cleanup ownership refused")
            self.command("delete-bucket", ["storage", "rm", "--recursive", "gs://" + self.ledger["bucket"]])
            listing = json.loads(self.command("independent-bucket-list", ["storage", "buckets", "list", "--format=json"]).stdout)
            if any(x.get("name") == self.ledger["bucket"] for x in listing):
                raise RuntimeError("Bucket absence not established")
            self.ledger["bucketAbsenceAudited"] = True
            self.save()
            print("Test bucket independently absent", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--package", type=pathlib.Path, required=True)
    parser.add_argument("--transport", choices=["device-run", "test-lab"], required=True)
    parser.add_argument("--device", required=True)
    parser.add_argument("--os", default="")
    parser.add_argument("--xcode", default="26.2")
    args = parser.parse_args()
    if not re.fullmatch(r"(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{6,20})", args.project):
        parser.error("Invalid project identifier")
    if not re.fullmatch(r"[a-z0-9-]+", args.device) or not re.fullmatch(r"[0-9.]+", args.xcode):
        parser.error("Invalid device or Xcode selection")
    if args.transport == "test-lab" and not re.fullmatch(r"[0-9.]+", args.os):
        parser.error("Test Lab requires an OS version")
    os.umask(0o077)
    run = Run(args)
    try:
        run.execute()
    finally:
        run.cleanup()


if __name__ == "__main__":
    main()
