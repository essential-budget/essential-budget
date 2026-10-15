"""Exercise prepared-resource integrity using disposable copies of the real archive."""

import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--archive", type=Path, required=True)
parser.add_argument("--manifest-tool", type=Path, required=True)
args = parser.parse_args()
package = Path(__file__).resolve().parent
command = [sys.executable, str(package / "prepare-postgres-windows.py"),
    "--archive", str(args.archive), "--manifest-tool", str(args.manifest_tool)]
resources = package / "src-tauri/resources/postgres"
# Regenerate independently before testing corrupt copies; no trusted hash receipt.
subprocess.run([*command, "--verify-existing"], check=True, timeout=180)
with tempfile.TemporaryDirectory(prefix="eb resource controls ") as directory:
    copied = Path(directory) / "resources"
    shutil.copytree(resources, copied)
    executable = copied / "bin/initdb.exe"
    original = executable.read_bytes()
    for failure in ("modified executable", "unexpected file", "missing file"):
        if failure == "modified executable":
            executable.write_bytes(original + b"synthetic-tamper")
            message = "Existing Windows resource content mismatch."
        elif failure == "unexpected file":
            (copied / "unexpected.txt").write_text("synthetic")
            message = "Existing Windows resource inventory mismatch."
        else:
            executable.unlink()
            message = "Existing Windows resource inventory mismatch."
        result = subprocess.run([*command, "--verify-existing", "--output", str(copied)],
            capture_output=True, text=True, timeout=180)
        if result.returncode == 0 or message not in result.stderr:
            raise SystemExit("Prepared-resource rejection control failed: " + failure)
        executable.write_bytes(original)
        (copied / "unexpected.txt").unlink(missing_ok=True)
        print("Prepared-resource rejection passed: " + failure)
print("Prepared Windows resource integrity and all three rejection controls passed.")
