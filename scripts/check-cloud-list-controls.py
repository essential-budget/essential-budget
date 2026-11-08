"""Exercise the native cloud runner's real observation path without cloud access."""
import ast
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "packages/native-probe/cloud-native-probe.py"
TOKEN = "6a69b94d-4d19-4e9b-8600-6332a074762c"


class CloudListControls(unittest.TestCase):
    def exercise(self, stdout="[]", stderr="", exit_code=0, expected=None):
        # Compile the actual effect boundary without executing the controller's
        # top-level resource creation. Only the local receipt guard may execute.
        tree = ast.parse(SOURCE.read_text())
        functions = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "gcloud"]
        self.assertEqual(len(functions), 1)
        with tempfile.TemporaryDirectory(prefix="eb-cloud-list-control-") as directory:
            private = Path(directory)
            commands = []

            def run(command, **options):
                commands.append(command)
                if command[0] == "gcloud":
                    self.assertIn("--verbosity=warning", command)
                    self.assertEqual(command[1:4], ["compute", "instances", "list"])
                    options["stdout"].write(stdout)
                    options["stderr"].write(stderr)
                    return subprocess.CompletedProcess(command, exit_code)
                self.assertEqual(command, ["bun", "run", "--cwd", "packages/feasibility", "verify:cloud-list"])
                return subprocess.run(command, cwd=ROOT, **options)

            namespace = {"private": private, "sequence": 0, "token": TOKEN, "json": json,
                         "args": SimpleNamespace(project="synthetic-project"),
                         "subprocess": SimpleNamespace(run=run, TimeoutExpired=subprocess.TimeoutExpired)}
            exec(compile(ast.Module(body=functions, type_ignores=[]), SOURCE.name, "exec"), namespace)
            with redirect_stdout(io.StringIO()):
                if expected is None:
                    with self.assertRaises(RuntimeError):
                        namespace["gcloud"]("observe", ["compute", "instances", "list"])
                else:
                    self.assertEqual(namespace["gcloud"]("observe", ["compute", "instances", "list"]), expected)
            self.assertEqual((private / "01-observe.stdout").read_text(), stdout)
            self.assertEqual((private / "01-observe.stderr").read_text(), stderr)
            self.assertEqual(len(commands), 1 if exit_code else 2)
            if not exit_code and expected is None:
                self.assertEqual((private / "01-observe.guard.stdout").read_text(), "")
                self.assertIn("observation refused", (private / "01-observe.guard.stderr").read_text())

    def test_complete_empty_list_can_prove_absence(self):
        self.exercise(expected=[])

    def test_owned_identity_survives_unfiltered_list_selection(self):
        owned = {"name": "eb-native-" + TOKEN, "id": "123456789", "labels": {"synthetic": True}}
        self.exercise(stdout=json.dumps([{"name": "unrelated"}, owned]), expected=[owned])

    def test_zero_exit_permission_warning_cannot_prove_absence(self):
        self.exercise(stderr="WARNING: Some requests did not succeed.\nRequired 'compute.instances.list' permission.\n")

    def test_partial_nonempty_list_cannot_authorize_cleanup(self):
        self.exercise(stdout=json.dumps([{"name": "eb-native-" + TOKEN}]), stderr="WARNING: Partial result")

    def test_nonzero_exit_preserves_failure_without_running_guard(self):
        self.exercise(exit_code=1, stderr="Synthetic query failure")

    def test_malformed_success_is_unavailable(self):
        self.exercise(stdout="not-json")


if __name__ == "__main__":
    unittest.main(verbosity=2)
