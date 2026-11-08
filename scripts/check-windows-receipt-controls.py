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
    def test_incomplete_execution_cannot_publish_success(self):
        for outcome in ["empty", "expected-failure", "short-run"]:
            with self.subTest(outcome=outcome), tempfile.TemporaryDirectory(prefix="eb-receipt-control-") as directory:
                destination = Path(directory) / "receipt.log"
                destination.write_text('{"status":"passed","run":"stale"}\n')

                class Fixture(unittest.TestCase):
                    def test_observation(self): pass

                    @unittest.expectedFailure
                    def test_expected_failure(self): self.fail("Expected failure is not native acceptance")

                class IncompleteSuite(unittest.TestSuite):
                    def countTestCases(self): return 2

                suite = {
                    "empty": unittest.TestSuite(),
                    "expected-failure": unittest.TestSuite([Fixture("test_expected_failure")]),
                    "short-run": IncompleteSuite([Fixture("test_observation")]),
                }[outcome]
                owner = server.locations.WindowsLocationTests
                with patch.object(owner, "original_scopes", [], create=True), patch.object(
                    owner, "verify_cleanup", return_value={"originalScopesAbsent": True},
                ) as cleanup, redirect_stderr(io.StringIO()):
                    status = server.run_with_receipt(Fixture, destination, suite=suite)
                receipt = json.loads(destination.read_text())
                cleanup.assert_called_once_with()
                self.assertEqual(status, 1, "Incomplete native execution must fail")
                self.assertEqual(receipt["status"], "failed")
                self.assertNotEqual(receipt["run"], "stale")
                self.assertTrue(receipt["originalScopesAbsent"])
                expected, run, failures = {
                    "empty": (0, 0, 0), "expected-failure": (1, 1, 1), "short-run": (2, 1, 0),
                }[outcome]
                self.assertEqual(receipt["tests"], {
                    "expected": expected, "run": run, "failures": 0, "errors": 0,
                    "skipped": 0, "expectedFailures": failures, "unexpectedSuccesses": 0,
                })
                self.assertFalse(destination.with_suffix(".pending").exists())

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
            self.assertEqual(receipt["tests"]["expected"], 1)
            self.assertEqual(receipt["tests"]["run"], 1)
            self.assertEqual(receipt["tests"]["expectedFailures"], 0)
            self.assertEqual(receipt["tests"]["unexpectedSuccesses"], 0)
            if cleanup_error or not setup:
                self.assertEqual(receipt["receiptErrorType"], "AssertionError")
                self.assertNotIn("originalScopesAbsent", receipt)

    def test_pass_requires_tests_and_cleanup(self): self.exercise()
    def test_assertion_failure_replaces_previous_success(self): self.exercise("failure")
    def test_test_error_replaces_previous_success(self): self.exercise("error")
    def test_skip_never_counts_as_native_success(self): self.exercise("skip")
    def test_cleanup_failure_publishes_fresh_failed_receipt(self): self.exercise(cleanup_error=True)
    def test_incomplete_setup_never_claims_absence(self): self.exercise(setup=False)


class CleanupDiagnosticControls(unittest.TestCase):
    def exercise(self, snapshot_error=False, users_error=False):
        fallback = server.locations.resources.fallback
        with tempfile.TemporaryDirectory(prefix="eb-cleanup-receipt-") as directory:
            root = Path(directory)
            log = root / ".local/database-resource-command-fallback-cleanup-failures.log"
            log.parent.mkdir()
            log.write_text('{"previousFailure":true}\n')
            marker = {"purpose": "windows-fallback", "token": "synthetic", "name": "owned"}
            error = PermissionError(13, "Synthetic denial", str(root / "owned/postgres.exe"))
            error.winerror = 5
            snapshot = {"processes": [], "file": {"present": True}}
            users = {"status": "observed", "processes": [{"pid": 42}], "referenceAbsenceProven": False}
            with patch.object(fallback, "ROOT", root), patch.object(
                fallback, "cleanup_snapshot", return_value=snapshot,
                side_effect=RuntimeError("Synthetic observation failure") if snapshot_error else None,
            ), patch.object(
                fallback, "file_users_snapshot", return_value=users,
                side_effect=TimeoutError("Synthetic observation deadline") if users_error else None,
            ):
                fallback.preserve_cleanup_failure(root / "owned", marker, error)
            previous, current = map(json.loads, log.read_text().splitlines())
            self.assertEqual(previous, {"previousFailure": True})
            self.assertEqual(current["marker"], marker)
            self.assertEqual((current["winerror"], current["errorType"]), (5, "PermissionError"))
            if snapshot_error:
                self.assertEqual(current["diagnosticErrorType"], "RuntimeError")
            else:
                self.assertEqual(current["snapshot"], snapshot)
            if users_error:
                self.assertEqual(current["fileUsersErrorType"], "TimeoutError")
            else:
                self.assertEqual(current["fileUsers"], users)

    def test_resource_users_survive_failed_process_snapshot(self): self.exercise(snapshot_error=True)
    def test_user_query_timeout_preserves_original_error_and_snapshot(self): self.exercise(users_error=True)
    def test_both_diagnostic_failures_preserve_original_error(self): self.exercise(True, True)


    def test_unverified_mapping_failure_never_retries_scope_removal(self):
        from contextlib import contextmanager
        from types import SimpleNamespace
        from unittest.mock import Mock
        fallback = server.locations.resources.fallback
        fixture = fallback.WindowsFallbackTests()
        with tempfile.TemporaryDirectory(prefix="eb-mapping-guard-") as directory:
            root = Path(directory)

            class ScopePath(type(root)):
                def stat(self, *args, **kwargs):
                    observed = super().stat(*args, **kwargs)
                    if self.name == "owned":
                        return SimpleNamespace(st_dev=observed.st_dev, st_ino=observed.st_ino, st_file_attributes=0)
                    return observed

            owned = ScopePath(root / "owned"); owned.mkdir()
            (owned / "fallback-fixture.json").write_text('{"purpose":"synthetic-early-failure"}')

            @contextmanager
            def scope():
                yield owned

            kernel = Mock()
            kernel.CreateFileW.return_value = fallback.ctypes.c_void_p(-1).value
            with patch.object(fallback, "ROOT", root), patch.object(fixture, "scope", scope), patch.object(
                fallback.ctypes, "WinDLL", return_value=kernel, create=True,
            ), patch.object(fixture, "assert_private"), patch.object(fallback.shutil, "rmtree") as removal:
                with self.assertRaises(AssertionError) as rejected:
                    fixture.test_mapped_image_denial_keeps_fresh_diagnostics_until_exact_release()
                self.assertEqual(removal.call_count, 0, "Unverified failure must not retry scope removal")
                self.assertIn("Unverified mapping denial", str(rejected.exception))
            self.assertTrue(owned.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
