"""Prove a compiled package trust anchor rejects a self-consistent substituted manifest."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile


def check(arguments, expected_success):
    result = subprocess.run(arguments, capture_output=True, text=True, timeout=30)
    if (result.returncode == 0) != expected_success:
        raise RuntimeError("Packaged resource trust control returned an unexpected result")
    if not expected_success and result.stderr.strip() != "Invalid database resources":
        raise RuntimeError("Packaged resource refusal was not the expected integrity failure")


def verify(args):
    check([str(args.verifier), "verify-packaged", str(args.resources)], True)
    with tempfile.TemporaryDirectory(prefix="essential-budget-resource-control-") as temporary:
        root = Path(temporary) / "postgres"
        shutil.copytree(args.resources, root)
        target = json.loads((root / "manifest.json").read_text())["target"]
        notice = root / ("commandlinetools_3rd_party_licenses.txt" if target == "x86_64-pc-windows-msvc"
                         else "THIRD-PARTY-NOTICES")
        notice_bytes = notice.read_bytes()
        notice.unlink()
        check([str(args.verifier), "verify-packaged", str(root)], False)
        notice.write_bytes(notice_bytes)
        notice.chmod(0o644)
        check([str(args.verifier), "verify-packaged", str(root)], True)
        manifest = root / "manifest.json"
        payload = json.loads(manifest.read_text())
        program = next(item for item in payload["files"] if item["path"].startswith("bin/"))
        file = root / program["path"]
        file.write_bytes(file.read_bytes() + b"synthetic-tamper-control")
        check([str(args.verifier), "verify-packaged", str(root)], False)
        # A replacement manifest can describe the changed bytes correctly, but
        # cannot change the trust anchor already compiled into the application.
        program["bytes"] = file.stat().st_size
        program["sha256"] = hashlib.sha256(file.read_bytes()).hexdigest()
        manifest.write_text(json.dumps(payload, separators=(",", ":")))
        replacement = hashlib.sha256(manifest.read_bytes()).hexdigest()
        check([str(args.verifier), "verify", payload["target"], str(root), replacement], True)
        check([str(args.verifier), "verify-packaged", str(root)], False)
    print("Compiled resource anchor rejects a missing notice, changed files and a self-consistent replacement manifest; owned fixture removed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verifier", type=Path, required=True)
    parser.add_argument("--resources", type=Path, required=True)
    try:
        verify(parser.parse_args())
    except (OSError, RuntimeError, subprocess.SubprocessError, ValueError) as error:
        raise SystemExit(str(error) if isinstance(error, RuntimeError) else "Packaged resource trust control failed") from None


if __name__ == "__main__":
    main()
