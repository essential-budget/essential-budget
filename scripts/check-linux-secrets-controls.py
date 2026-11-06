"""Portable refusal and completeness controls; never contact a credential service."""
import ast
from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


native = load("linux_credential_controls", "check-linux-secrets.py")
isolated = load("linux_isolation_controls", "run-linux-secrets.py")


def entry(module):
    tree = ast.parse(Path(module.__file__).read_text())
    entries = [node for node in tree.body if isinstance(node, ast.If) and
               ast.unparse(node.test) == "__name__ == '__main__'"]
    if len(entries) != 1:
        raise AssertionError("Exactly one native command entry is required")
    return compile(ast.Module(body=entries[0].body, type_ignores=[]), module.__file__, "exec")


class LinuxCredentialControls(unittest.TestCase):
    def test_each_entry_requires_explicit_opt_in_before_native_effects(self):
        for module in (native, isolated):
            with self.subTest(entry=Path(module.__file__).name), patch.object(sys, "argv", [module.__file__]), self.assertRaises(SystemExit) as stopped:
                exec(entry(module), dict(module.__dict__))
            self.assertEqual(str(stopped.exception), "Explicit isolated Linux credential validation is required")

    def test_isolation_refuses_root_or_missing_dependencies_before_creating_storage(self):
        with patch.object(isolated.sys, "platform", "linux"), patch.object(isolated.tempfile, "mkdtemp") as created:
            with patch.object(isolated.os, "getuid", return_value=0, create=True), self.assertRaisesRegex(RuntimeError, "ordinary Linux"):
                isolated.run()
            with patch.object(isolated.os, "getuid", return_value=1000, create=True), patch.object(isolated.shutil, "which", return_value=None), self.assertRaisesRegex(RuntimeError, "dependency is unavailable"):
                isolated.run()
            created.assert_not_called()

    def test_native_entry_refuses_incomplete_results_and_preserves_each_receipt(self):
        with tempfile.TemporaryDirectory(prefix="eb-linux-result-control-") as directory:
            root = Path(directory)
            preserved = {}
            for outcome in ("pass", "skip", "expected-failure", "unexpected-success", "empty", "failure", "error", "pass"):
                def observation(case):
                    if outcome == "skip": case.skipTest("Synthetic unavailable case")
                    if outcome in ("failure", "expected-failure"): case.fail("Synthetic failed case")
                    if outcome == "error": raise RuntimeError("Synthetic execution error")
                if outcome in ("expected-failure", "unexpected-success"):
                    observation = unittest.expectedFailure(observation)
                case = type("SyntheticCredentialCase", (unittest.TestCase,), {} if outcome == "empty" else {"test_observation": observation})
                namespace = {**native.__dict__, "ROOT": root, "LinuxSecretTests": case}
                with self.subTest(outcome=outcome), patch.object(sys, "argv", [native.__file__, "--allow-isolated-linux-secret-service"]), redirect_stderr(io.StringIO()), redirect_stdout(io.StringIO()), self.assertRaises(SystemExit) as stopped:
                    exec(entry(native), namespace)
                self.assertEqual(stopped.exception.code, 0 if outcome == "pass" else 1)
                receipts = list(root.rglob("linux-secrets-result-*.json"))
                self.assertEqual(len(receipts), len(preserved) + 1)
                for filename, content in preserved.items():
                    self.assertEqual(filename.read_bytes(), content)
                new = next(filename for filename in receipts if filename not in preserved)
                result = json.loads(new.read_text())
                self.assertEqual(result["status"], "passed" if outcome == "pass" else "failed")
                self.assertEqual(result["expected"], 0 if outcome == "empty" else 1)
                self.assertEqual(result["run"], result["expected"])
                preserved[new] = new.read_bytes()


if __name__ == "__main__":
    unittest.main(verbosity=2)
