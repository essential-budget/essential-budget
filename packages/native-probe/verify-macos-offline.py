"""Run the native fixture only while macOS reports no IPv4 or IPv6 network state."""

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
import uuid

if sys.platform != "darwin":
    raise SystemExit("The disconnected-host check requires macOS.")
os.chdir(Path(__file__).resolve().parent)


def disconnected():
    # Read only. The operator controls network interfaces; this script never
    # changes host connectivity or records interface addresses in its output.
    result = subprocess.run(["/usr/sbin/scutil", "--nwi"],
        capture_output=True, text=True, timeout=5)
    return result.returncode == 0 and all(
        re.search(r"^\s*No IPv" + version + r" states found\s*$", result.stdout, re.M)
        for version in ("4", "6")
    )


if not disconnected():
    raise SystemExit("Host still has network state; disconnected-host proof refused.")
print("Disconnected-host preflight passed; monitoring through both launches.", flush=True)
connected_during_test = False
started = time.monotonic()
checks = 1
evidence = Path("../../.local/offline-host")
evidence.mkdir(parents=True, exist_ok=True)
run = str(uuid.uuid4())
receipt = {"started_utc": datetime.now(timezone.utc).isoformat(), "status": "pending"}
for name, path in {
    "app_sha256": Path("src-tauri/target/debug/bundle/macos/Essential Budget Native Probe.app/Contents/MacOS/essential-budget-native-probe"),
    "scenario_sha256": Path("tests/packaged.native.test.ts"),
}.items():
    with path.open("rb") as source:
        receipt[name] = hashlib.file_digest(source, "sha256").hexdigest()
(evidence / (run + ".json")).write_text(json.dumps(receipt, indent=2))
with (evidence / (run + ".log")).open("w") as log:
    with subprocess.Popen(["bun", "run", "probe:native"], stdout=log,
            stderr=subprocess.STDOUT, start_new_session=True) as child:
        while child.poll() is None:
            if not disconnected():
                # Let normal fixture cleanup finish, but invalidate the proof.
                connected_during_test = True
            checks += 1
            if time.monotonic() - started > 90:
                # This group was created just for the owned native scenario.
                os.killpg(child.pid, signal.SIGTERM)
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(child.pid, signal.SIGKILL)
                raise SystemExit("Disconnected-host scenario timed out; inspect retained fixture diagnostics.")
            time.sleep(0.5)
        status = child.returncode
if connected_during_test or not disconnected():
    raise SystemExit("Host network state appeared during the scenario; offline proof failed.")
if status:
    raise SystemExit(status)
receipt.update(status="passed", network_observations=checks + 1,
    duration_seconds=round(time.monotonic() - started, 3))
(evidence / (run + ".json")).write_text(json.dumps(receipt, indent=2))
print("Packaged Mac lifecycle passed while host network state remained disconnected.")
print("Native output and artifact/scenario hashes retained in .local/offline-host.")
