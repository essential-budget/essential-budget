"""Portable failure controls for the opt-in native receipt lifecycle."""
from contextlib import redirect_stderr
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("receipt_server", Path(__file__).with_name("check-windows-server.py"))
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class ReceiptControls(unittest.TestCase):
    def exercise(self, outcome="pass", cleanup_error=False, setup=True):
        with tempfile.TemporaryDirectory(prefix="eb-receipt-control-") as directory:
            destination = Path(directory) / "receipt.log"
            destination.write_text('{"status":"passed","run":"stale"}\n')
            current = self

            class Fixture(unittest.TestCase):
                def test_observation(self):
                    active = json.loads(destination.read_text())
                    current.assertEqual(active["status"], "running")
                    current.assertNotEqual(active["run"], "stale")
                    if outcome == "failure": self.fail("Expected synthetic failure")
                    if outcome == "error": raise RuntimeError("Expected synthetic error")
                    if outcome == "skip": self.skipTest("Expected unavailable native check")

            owner = server.locations.WindowsLocationTests
            with patch.object(owner, "verify_cleanup", side_effect=AssertionError("Expected cleanup refusal") if cleanup_error else None,
                              return_value={"originalScopesAbsent": True}), redirect_stderr(io.StringIO()):
                if setup:
                    with patch.object(owner, "original_scopes", [], create=True):
                        if cleanup_error:
                            with self.assertRaises(AssertionError): server.run_with_receipt(Fixture, destination)
                        else:
                            self.assertEqual(server.run_with_receipt(Fixture, destination), 0 if outcome == "pass" else 1)
                else:
                    with self.assertRaises(AssertionError): server.run_with_receipt(Fixture, destination)
            receipt = json.loads(destination.read_text())
            self.assertNotEqual(receipt["run"], "stale")
            self.assertEqual(receipt["status"], "passed" if outcome == "pass" and setup and not cleanup_error else "failed")
            self.assertGreaterEqual(receipt["finishedAt"], receipt["startedAt"])
            self.assertFalse(destination.with_suffix(".pending").exists())
            if cleanup_error or not setup:
                self.assertEqual(receipt["receiptErrorType"], "AssertionError")
                self.assertNotIn("originalScopesAbsent", receipt)

    def test_pass_requires_tests_and_cleanup(self): self.exercise()
    def test_assertion_failure_replaces_previous_success(self): self.exercise("failure")
    def test_test_error_replaces_previous_success(self): self.exercise("error")
    def test_skip_never_counts_as_native_success(self): self.exercise("skip")
    def test_cleanup_failure_publishes_fresh_failed_receipt(self): self.exercise(cleanup_error=True)
    def test_incomplete_setup_never_claims_absence(self): self.exercise(setup=False)


if __name__ == "__main__":
    unittest.main(verbosity=2)
