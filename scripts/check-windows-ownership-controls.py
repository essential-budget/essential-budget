"""Portable false-positive controls for Windows compiler ownership evidence."""
import copy
import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest

spec = importlib.util.spec_from_file_location("ownership_gate", Path(__file__).with_name("check-windows-ownership.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class OwnershipEvidenceControls(unittest.TestCase):
    def diagnostic(self):
        return [{"reason": "compiler-message", "message": {
            "level": "error", "code": {"code": "E0505"}, "spans": [{
                "is_primary": True, "file_name": gate.PROBE,
                "text": [{"text": "    drop(data);"}],
            }],
        }}]

    def reject(self, messages, returncode=1, expected="E0505", statement="drop(data);"):
        with self.assertRaises(AssertionError):
            gate.check_diagnostics(messages, returncode, expected, statement)

    def test_exact_rejection_and_valid_artifact_are_accepted(self):
        gate.check_diagnostics(self.diagnostic(), 101, "E0505", "drop(data);")
        gate.check_diagnostics([{"reason": "compiler-artifact", "target": {"name": "ownership-check"}}], 0, None, "")

    def test_other_borrow_errors_do_not_substitute_for_the_required_one(self):
        messages = self.diagnostic()
        messages[0]["message"]["code"]["code"] = "E0502"
        self.reject(messages)

    def test_dependency_error_and_wrong_statement_cannot_pass(self):
        messages = self.diagnostic()
        messages[0]["message"]["spans"][0]["file_name"] = "src/windows_server_process.rs"
        self.reject(messages)
        self.reject(self.diagnostic(), statement="drop(resources);")

    def test_secondary_span_cannot_substitute_for_the_primary_error(self):
        messages = self.diagnostic()
        span = messages[0]["message"]["spans"][0]
        unrelated = copy.deepcopy(span)
        unrelated["text"] = [{"text": "    drop(resources);"}]
        span["is_primary"] = False
        messages[0]["message"]["spans"].append(unrelated)
        self.reject(messages)

    def test_extra_error_or_missing_target_refuses_expected_rejection(self):
        self.reject(self.diagnostic() + self.diagnostic())
        self.reject([])

    def test_exit_status_must_agree_with_expected_outcome(self):
        self.reject(self.diagnostic(), returncode=0)
        self.reject([{"reason": "compiler-artifact", "target": {"name": "ownership-check"}}], expected=None)

    def test_success_requires_the_fixture_artifact(self):
        self.reject([], returncode=0, expected=None)
        self.reject([{"reason": "compiler-artifact", "target": {"name": "unrelated"}}], returncode=0, expected=None)

    def test_disabled_python_assertions_cannot_report_success(self):
        result = subprocess.run([sys.executable, "-O", str(Path(gate.__file__)), "--help"],
                                capture_output=True, text=True, timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Ownership controls require Python assertions", result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
