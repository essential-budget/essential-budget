"""Exercise native local connection isolation in owned child processes."""

import json
import os
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


class LocalEnvironmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name not in ("posix", "nt"):
            raise RuntimeError("Native local connection isolation is unsupported")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
            "--bin", "essential-budget-local-probe", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        artifacts = [json.loads(line) for line in build.stdout.splitlines()]
        binaries = [Path(item["executable"]) for item in artifacts
                    if item.get("reason") == "compiler-artifact" and item.get("executable")
                    and item.get("target", {}).get("name") == "essential-budget-local-probe"]
        if len(binaries) != 1:
            raise AssertionError("Native local connection fixture executable is ambiguous")
        cls.binary = binaries[0]

    def clean_environment(self):
        return {key: value for key, value in os.environ.items() if not key.upper().startswith("PG")}

    def observe(self, environment, operation="environment"):
        child = subprocess.Popen([str(self.binary), operation, "Synthetic argument ñ 数据"],
                                 env=environment, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            output, error = child.communicate(timeout=10)
            return child.pid, child.returncode, output, error
        finally:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=10)

    def test_clean_start_preserves_the_same_process_arguments_and_unrelated_settings(self):
        environment = self.clean_environment()
        environment["EB_SYNTHETIC_SETTING"] = "preserved"
        pid, code, output, error = self.observe(environment)
        self.assertEqual(code, 0)
        self.assertEqual(error, b"")
        self.assertEqual(json.loads(output), {
            "isolated": True, "pid": pid, "argument": "Synthetic argument ñ 数据",
            "unrelatedSetting": "preserved",
        })

    def test_startup_discards_hostile_connection_defaults_without_printing_their_values(self):
        environment = self.clean_environment()
        environment.update({
            "PGHOST": "127.0.0.1", "PGHOSTADDR": "127.0.0.1", "PGPORT": "1",
            "PGSERVICE": "synthetic-service", "PGSERVICEFILE": "synthetic-service-file",
            "PGSYSCONFDIR": "synthetic-directory", "PGREQUIREAUTH": "none",
            "PGPASSWORD": "synthetic-secret-never-print", "pgoptions": "synthetic-options",
            "pGFutureOption": "synthetic-future-setting", "PG\u6570\u636e": "synthetic-unicode-setting",
            "EB_SYNTHETIC_SETTING": "preserved",
        })
        pid, code, output, error = self.observe(environment)
        self.assertEqual(code, 0)
        self.assertEqual(error, b"")
        observed = json.loads(output)
        if os.name == "nt":
            self.assertNotEqual(observed["pid"], pid)
        else:
            self.assertEqual(observed["pid"], pid)
        self.assertEqual(observed, {
            "isolated": True, "pid": observed["pid"], "argument": "Synthetic argument ñ 数据",
            "unrelatedSetting": "preserved",
        })
        self.assertNotIn(b"synthetic-secret", output + error)

    def test_non_utf8_environment_names_cannot_bypass_isolation_or_break_enumeration(self):
        if os.name == "nt":
            # Windows permits unpaired UTF-16 units in environment names. Rust
            # must classify the ASCII prefix without requiring Unicode decoding.
            environment = self.clean_environment()
            environment["PG\udcff"] = "synthetic-secret-never-print"
        else:
            environment = {os.fsencode(key): os.fsencode(value) for key, value in self.clean_environment().items()}
            environment[b"PG\xff"] = b"synthetic-secret-never-print"
        pid, code, output, error = self.observe(environment)
        self.assertEqual(code, 0)
        self.assertEqual(error, b"")
        if os.name == "nt":
            self.assertNotEqual(json.loads(output)["pid"], pid)
        else:
            self.assertEqual(json.loads(output)["pid"], pid)
        self.assertTrue(json.loads(output)["isolated"])

    def test_filtered_startup_preserves_nonzero_exit_status_without_diagnostics(self):
        environment = self.clean_environment()
        environment["PGPASSWORD"] = "synthetic-secret-never-print"
        _, code, output, error = self.observe(environment, "exit-status")
        self.assertEqual((code, output, error), (23, b"", b""))

    @unittest.skipUnless(os.name == "nt", "Windows native-runtime environment control")
    def test_os_only_removal_is_rejected_by_the_independent_native_runtime_view(self):
        environment = self.clean_environment()
        environment["PGHOSTADDR"] = "synthetic-secret-never-print"
        _, code, output, error = self.observe(environment, "os-only-environment")
        self.assertEqual((code, output, error), (1, b"", b"Invalid native runtime environment\n"))

    def test_connection_verification_refuses_settings_reintroduced_after_startup(self):
        _, code, output, error = self.observe(self.clean_environment(), "reintroduced-environment")
        self.assertEqual(code, 1)
        self.assertEqual(output, b"")
        self.assertEqual(error, b"Invalid local environment\n")


if __name__ == "__main__":
    unittest.main()
