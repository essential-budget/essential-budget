"""Opt-in physical Android recovery proof on an authorized disposable cloud host."""

import argparse
import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class DeviceProbe:
    def __init__(self, profile):
        self.root = Path(__file__).resolve().parents[3]
        self.token = profile["access_token"]
        if not isinstance(self.token, str) or not 20 <= len(self.token) <= 4096:
            raise ValueError("Invalid short-lived credential")
        self.expected = {"project": profile["project"], "projectNumber": profile["project_number"],
                         "token": str(uuid.uuid4()), "model": "shiba", "api": "36",
                         "expireTime": (datetime.now(timezone.utc) + timedelta(seconds=660)).strftime("%Y-%m-%dT%H:%M:%SZ")}
        self.target = None
        self.attempted = False
        self.sequence = 0
        self.guard("request")
        # Large archive pulls must stay on the approved cloud project's host.
        metadata = urllib.request.Request("http://169.254.169.254/computeMetadata/v1/project/project-id",
                                          headers={"Metadata-Flavor": "Google"})
        with urllib.request.build_opener(NoRedirect).open(metadata, timeout=5) as response:
            if response.headers.get("Metadata-Flavor") != "Google" or response.read(128).decode() != self.expected["project"]:
                raise ValueError("Cloud host project mismatch")
        if sys.platform != "linux" or shutil.disk_usage(self.root).free < 3 * 1024**3:
            raise ValueError("Use a Linux cloud host with at least 3 GiB free")
        self.directory = self.root / ".local/device-runs" / self.expected["token"]
        self.directory.mkdir(parents=True, mode=0o700)
        self.ledger = {"request": self.expected, "checks": [], "cleanup": "not-created"}
        self.save()

    def save(self):
        (self.directory / "ledger.json").write_text(json.dumps(self.ledger, indent=2))

    def record(self, label, value):
        self.ledger["checks"].append({"check": label, "result": value})
        self.save()
        print(label, json.dumps(value), flush=True)

    def guard(self, operation, observation=None):
        expected = {**self.expected, "name": self.target} if operation == "observe" else self.expected
        message = {"operation": operation, "expected": expected}
        if operation != "request": message["observation"] = observation
        result = subprocess.run(["bun", "run", "--cwd", str(self.root / "packages/feasibility"), "verify:device-target"],
                                input=json.dumps(message),
                                text=True, capture_output=True, timeout=30)
        if result.returncode: raise ValueError("Device ownership guard rejected observation")
        return json.loads(result.stdout)

    def request(self, method, path, body=None):
        self.sequence += 1
        request = urllib.request.Request("https://devicestreaming.googleapis.com/v1/" + path,
            data=None if body is None else json.dumps(body).encode(), method=method,
            headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json"})
        try: response = urllib.request.build_opener(NoRedirect).open(request, timeout=30)
        except urllib.error.HTTPError as error: response = error
        with response:
            raw = response.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024: raise ValueError("Oversized device response")
            value = json.loads(raw) if raw else {}
            (self.directory / f"api-response-{self.sequence:03d}.json").write_text(json.dumps({"status": response.code, "body": value}))
            self.record("api-response", {"method": method, "status": response.code})
            if response.code != 200: raise RuntimeError("Device API request failed")
            return value

    def reconcile(self):
        receipt = self.directory / "create-response.json"
        if not receipt.is_file() or receipt.is_symlink():
            raise RuntimeError("Create outcome unknown; do not guess a target or retry creation")
        target = self.guard("created", json.loads(receipt.read_text()))
        self.target = target["name"]
        self.ledger["resource"] = self.target
        self.save()

    def helper(self):
        source = self.root / ".local/device-transport/demo_adb_forwarder.py"
        source.parent.mkdir(parents=True, exist_ok=True)
        if source.is_symlink(): raise ValueError("Transport source must not be a symlink")
        if not source.exists():
            url = "https://raw.githubusercontent.com/google/skills/main/skills/cloud/developer-device-platform-basics/scripts/demo_adb_forwarder.py"
            with urllib.request.build_opener(NoRedirect).open(url, timeout=30) as response:
                content = response.read(32769)
            if len(content) > 32768: raise ValueError("Oversized transport source")
        else: content = source.read_bytes()
        if hashlib.sha256(content).hexdigest() != "a211e917b8ee7e916371aeeccfbfede762f04276685a1756b92ffee551e1ffdf":
            raise ValueError("Provider transport checksum mismatch")
        if not source.exists(): source.write_bytes(content)
        spec = importlib.util.spec_from_file_location("device_transport", source)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module.AdbForwarder

    async def browser(self, forwarder_class):
        forwarder = forwarder_class(self.target, access_token=self.token, timeout=600)
        process = None
        try:
            await asyncio.wait_for(forwarder.start(), timeout=60)
            environment = {**os.environ, "EB_ANDROID_DISPOSABLE": "1", "EB_ANDROID_MODEL": self.expected["model"],
                           "EB_ANDROID_API": self.expected["api"], "EB_ANDROID_SERIAL": "localhost:" + str(forwarder.port)}
            with (self.directory / "browser.log").open("wb", buffering=0) as log:
                process = await asyncio.create_subprocess_exec("bun", "run", "probe:android-recovery",
                    cwd=self.root, env=environment, stdout=log, stderr=asyncio.subprocess.STDOUT, start_new_session=True)
                await asyncio.wait_for(process.wait(), timeout=480)
            self.record("browser-exit", process.returncode)
            if process.returncode != 0: raise RuntimeError("Physical browser suite failed")
        finally:
            if process is not None and process.returncode is None:
                os.killpg(process.pid, signal.SIGKILL)
                await process.wait()
            await asyncio.wait_for(forwarder.stop(), timeout=20)

    def run(self, recover_receipt):
        transport = self.helper()
        body = {"expireTime": self.expected["expireTime"],
                "clientInfo": {"client": "essential-budget-recovery-fixture", "version": self.expected["token"]},
                "androidDevice": {"androidModelId": self.expected["model"], "androidVersionId": self.expected["api"],
                                  "locale": "en_US", "orientation": "portrait"}}
        self.attempted = True
        self.ledger["cleanup"] = "required"
        self.save()
        observed = self.request("POST", "projects/" + self.expected["project"] + "/deviceSessions", body)
        (self.directory / "create-response.json").write_text(json.dumps(observed))
        if recover_receipt:
            self.reconcile()
            self.record("persisted-receipt-reconciled", True)
        else:
            target = self.guard("created", observed)
            self.target = target["name"]
            self.ledger["resource"] = self.target
            self.save()
        for _ in range(30):
            current = self.guard("observe", self.request("GET", self.target))
            if current["state"] == "ACTIVE": break
            if current["state"] not in ("REQUESTED", "PENDING"): raise RuntimeError("Device unavailable")
            time.sleep(2)
        else: raise TimeoutError("Device allocation deadline")
        asyncio.run(self.browser(transport))

    def cleanup(self):
        if not self.attempted: return
        if self.target is None: self.reconcile()
        current = self.guard("observe", self.request("GET", self.target))
        if current["state"] in ("REQUESTED", "PENDING", "ACTIVE"):
            self.request("POST", self.target + ":cancel", {})
        for _ in range(15):
            current = self.guard("observe", self.request("GET", self.target))
            if current["state"] in ("FINISHED", "EXPIRED", "UNAVAILABLE", "ERROR"):
                self.ledger["cleanup"] = current["state"]
                self.record("cleanup", current["state"])
                return
            time.sleep(2)
        raise TimeoutError("Device cleanup deadline")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cloud-hosted", action="store_true", required=True)
    parser.add_argument("--exercise-receipt-recovery", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    raw = sys.stdin.read(16385)
    if len(raw) > 16384: raise ValueError("Oversized credential profile")
    probe = DeviceProbe(json.loads(raw))
    failed = False
    try: probe.run(args.exercise_receipt_recovery)
    except BaseException as error:
        failed = True
        probe.record("failure", type(error).__name__)
    finally:
        try: probe.cleanup()
        except BaseException as error:
            failed = True
            probe.record("cleanup-failure", type(error).__name__)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
