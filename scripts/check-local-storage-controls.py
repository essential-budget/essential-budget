"""Portable controls for which storage cases check-local-storage.py runs on each platform."""
import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

spec = importlib.util.spec_from_file_location("local_storage_cases", Path(__file__).with_name("check-local-storage.py"))
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


# Named here, not read from the module, so dropping a script from it fails these controls.
EXPECTED = ["check-windows-storage.py", "check-windows-installation.py"]


class Recorder:
    def __init__(self, failing=()):
        self.calls = []
        self.failing = failing

    def __call__(self, command, cwd):
        self.calls.append((command, cwd))
        return SimpleNamespace(returncode=1 if Path(command[1]).name in self.failing else 0)


class PlatformStorageCases(unittest.TestCase):
    def test_posix_runs_the_unix_cases_and_no_windows_script(self):
        run, unix = Recorder(), []
        self.assertEqual(storage.run_platform_cases("posix", run, lambda: unix.append(True)), 0)
        self.assertEqual((run.calls, unix), ([], [True]))

    def test_windows_runs_both_windows_scripts_with_this_interpreter(self):
        run = Recorder()
        self.assertEqual(storage.run_platform_cases("nt", run, self.fail), 0)
        self.assertEqual([Path(command[1]).name for command, _ in run.calls], EXPECTED)
        for command, cwd in run.calls:
            self.assertEqual(command[0], sys.executable)
            self.assertTrue(Path(command[1]).is_file(), command[1])
            self.assertEqual(cwd, storage.ROOT)

    def test_a_failing_windows_script_fails_after_both_run(self):
        for failing in EXPECTED:
            with self.subTest(failing=failing):
                run = Recorder(failing=(failing,))
                with self.assertRaises(SystemExit) as raised:
                    storage.run_platform_cases("nt", run, self.fail)
                self.assertEqual(str(raised.exception), "Windows storage cases failed: " + failing)
                self.assertEqual(len(run.calls), len(EXPECTED))

    def test_another_platform_fails_instead_of_passing_empty(self):
        run = Recorder()
        with self.assertRaises(SystemExit) as raised:
            storage.run_platform_cases("java", run, self.fail)
        self.assertIn("no form for this platform: java", str(raised.exception))
        self.assertEqual(run.calls, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
