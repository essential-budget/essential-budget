"""Portable controls for complete native execution and the actual location entry."""
import ast
from contextlib import redirect_stderr
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
from types import ModuleType
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("complete_location_cases", Path(__file__).with_name("check-windows-locations.py"))
locations = importlib.util.module_from_spec(spec)
spec.loader.exec_module(locations)
results = locations.storage.results


def fixture(outcome):
    def observation(self):
        if outcome == "skip": self.skipTest("Synthetic unavailable native method")
        if outcome in ("failure", "expected-failure"): self.fail("Synthetic assertion failure")
        if outcome == "error": raise RuntimeError("Synthetic method error")
    if outcome in ("expected-failure", "unexpected-success"):
        observation = unittest.expectedFailure(observation)
    return type("SyntheticNativeCase", (unittest.TestCase,), {"test_observation": observation})


def selected(outcome):
    if outcome == "empty": return unittest.TestSuite()
    class ShortSuite(unittest.TestSuite):
        def countTestCases(self): return super().countTestCases() + 1
    case = fixture(outcome)("test_observation")
    return ShortSuite([case]) if outcome == "short-run" else unittest.TestSuite([case])


class CompleteNativeResults(unittest.TestCase):
    def test_only_complete_success_is_accepted(self):
        for outcome in ["pass", "skip", "expected-failure", "unexpected-success", "empty", "short-run", "failure", "error"]:
            with self.subTest(outcome=outcome):
                suite = selected(outcome)
                expected = suite.countTestCases()
                result = results.NativeTestRunner(stream=io.StringIO()).run(suite)
                self.assertEqual(result.wasSuccessful(), outcome == "pass")
                counts = result.counts()
                self.assertEqual(counts["expected"], expected)
                self.assertEqual(counts["run"], 0 if outcome == "empty" else 1)
                for key, cause in [("failures", "failure"), ("errors", "error"), ("skipped", "skip"),
                                   ("expectedFailures", "expected-failure"), ("unexpectedSuccesses", "unexpected-success")]:
                    self.assertEqual(counts[key], int(outcome == cause))

    def test_invalid_admission_counts_cannot_equal_a_successful_run(self):
        for invalid in [True, False, -1, "1", None]:
            with self.subTest(count=invalid):
                class InvalidSuite(unittest.TestSuite):
                    def countTestCases(self): return invalid
                result = results.NativeTestRunner(stream=io.StringIO()).run(InvalidSuite([fixture("pass")("test_observation")]))
                self.assertFalse(result.wasSuccessful())

    def test_default_unconfigured_result_cannot_report_success(self):
        result = results.NativeTestResult(io.StringIO(), True, 1)
        result.testsRun = 1
        self.assertFalse(result.wasSuccessful())
        result.expected_count = 1
        result.testsRun = True
        self.assertFalse(result.wasSuccessful())

    def test_result_customization_cannot_remove_completeness(self):
        with self.assertRaisesRegex(TypeError, "complete result accounting"):
            results.NativeTestRunner(stream=io.StringIO(), resultclass=unittest.TextTestResult).run(selected("pass"))

    def test_standard_program_entry_uses_the_same_complete_result(self):
        for outcome in ["pass", "skip", "expected-failure", "unexpected-success", "failure", "error"]:
            with self.subTest(outcome=outcome), redirect_stderr(io.StringIO()):
                module = ModuleType("synthetic_native_program")
                module.Cases = fixture(outcome)
                program = unittest.main(module=module, argv=["native-result-control"], exit=False,
                                        testRunner=results.NativeTestRunner)
                self.assertEqual(program.result.wasSuccessful(), outcome == "pass")
                self.assertEqual(program.result.counts()["expected"], 1)

    def test_location_entry_refuses_every_incomplete_outcome_and_keeps_cleanup(self):
        path = Path(locations.__file__)
        tree = ast.parse(path.read_text(encoding="utf-8"))
        entries = [node for node in tree.body if isinstance(node, ast.If) and
                   ast.unparse(node.test) == "__name__ == '__main__'"]
        self.assertEqual(len(entries), 1)
        # Execute the unchanged entry block; replace only native test/setup effects.
        code = compile(ast.Module(body=entries[0].body, type_ignores=[]), str(path), "exec")
        for outcome in ["pass", "skip", "expected-failure", "unexpected-success", "empty", "short-run", "failure", "error"]:
            with self.subTest(outcome=outcome), tempfile.TemporaryDirectory(prefix="eb-native-result-") as directory:
                class Owner:
                    original_scopes = []
                    @classmethod
                    def verify_cleanup(cls): return {"ownedScopes": 0, "independentlyAbsent": True}
                class Initialization:
                    owned = []
                    def __new__(cls, _): return selected(outcome)
                    @classmethod
                    def verify_cleanup(cls): return {"ownedScopes": 0, "independentlyAbsent": True}
                namespace = {**locations.__dict__, "ROOT": Path(directory), "WindowsLocationTests": Owner,
                             "SelectedInitializationTests": Initialization, "FallbackSelectedInitializationTests": Initialization}
                preparation = locations.resources.WindowsResourcePreparationTests
                with patch.object(sys, "argv", [str(path), "--allow-local-database-validation"]), patch.object(
                    preparation, "setUpClass",
                ) as setup, patch.object(
                    preparation, "verify_cleanup", return_value={"sourceScopes": 0, "sourcesAbsent": True},
                ) as cleanup, patch.object(
                    unittest.defaultTestLoader, "loadTestsFromTestCase", side_effect=lambda _: selected(outcome),
                ), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as exited:
                    exec(code, namespace)
                self.assertEqual(exited.exception.code, 0 if outcome == "pass" else 1)
                setup.assert_called_once_with()
                cleanup.assert_called_once_with()
                receipt = json.loads((Path(directory) / ".local/database-resource-command-location-scopes.log").read_text())
                self.assertTrue(receipt["independentlyAbsent"])
                self.assertTrue(receipt["resources"]["sourcesAbsent"])
                counts = receipt["tests"]
                self.assertEqual(counts["run"], 0 if outcome == "empty" else 3)
                self.assertEqual(counts["expected"], 0 if outcome == "empty" else 6 if outcome == "short-run" else 3)
                self.assertEqual(counts["skipped"], 3 if outcome == "skip" else 0)
                self.assertEqual(counts["expectedFailures"], 3 if outcome == "expected-failure" else 0)

    def test_windows_entry_points_do_not_bypass_the_shared_runner(self):
        portable_controls = {"check-windows-receipt-controls.py", "check-windows-ownership-controls.py"}
        inspected = 0
        for path in sorted(Path(__file__).parent.glob("check-windows-*.py")):
            if path.name in portable_controls: continue
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
                if not isinstance(node, ast.Call): continue
                call = ast.unparse(node.func)
                self.assertNotEqual(call, "unittest.TextTestRunner", path.name)
                if call == "unittest.main":
                    runner = [keyword.value for keyword in node.keywords if keyword.arg == "testRunner"]
                    self.assertEqual(len(runner), 1, path.name)
                    self.assertTrue(ast.unparse(runner[0]).endswith("NativeTestRunner"), path.name)
                    inspected += 1
                elif call.endswith("NativeTestRunner"):
                    inspected += 1
        self.assertEqual(inspected, 14)


if __name__ == "__main__":
    unittest.main(verbosity=2)
