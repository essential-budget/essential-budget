"""Exercise native credential generation without storing or printing secrets."""

import json
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


class LocalEntropyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
            "--bin", "essential-budget-secret-probe", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        artifacts = [json.loads(line) for line in build.stdout.splitlines()]
        binaries = [Path(item["executable"]) for item in artifacts
                    if item.get("reason") == "compiler-artifact" and item.get("executable")
                    and item.get("target", {}).get("name") == "essential-budget-secret-probe"]
        if len(binaries) != 1:
            raise AssertionError("Native entropy fixture executable is ambiguous")
        cls.binary = binaries[0]

    def observe(self, operation, expected):
        result = subprocess.run([str(self.binary), operation], capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, b"")
        # An exact fixed JSON object prevents credential or fingerprint output.
        self.assertEqual(json.loads(result.stdout), expected)

    def test_os_generation_returns_distinct_recoverable_credentials_without_disclosure(self):
        self.observe("entropy", {"generated": True, "distinct": True, "recovered": True})

    def test_partial_os_failure_cannot_produce_a_fallback_credential(self):
        self.observe("entropy-failure", {"unavailable": True})


if __name__ == "__main__":
    unittest.main()
