"""Portable controls for native fixture exit observation and pipe cleanup."""
from contextlib import contextmanager
import errno
import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("supervisor_io", ROOT / "scripts/check-windows-supervisor.py")
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


class ClosedPipe:
    def __init__(self, error):
        self.error = error

    def write(self, value):
        return len(value)

    def flush(self):
        raise OSError(self.error, "Synthetic native pipe error")


class SupervisorIoControls(unittest.TestCase):
    @contextmanager
    def child(self, close_output=False):
        program = "import os,sys,time; "
        if close_output:
            program += "os.close(1); "
        program += "sys.stderr.write('synthetic child exit\\n'); sys.stderr.flush(); time.sleep(1); os._exit(7)"
        driver = fixture.Driver([sys.executable, "-c", program])
        original = driver.child.stdin
        try:
            yield driver
        finally:
            driver.child.stdin = original
            driver.child.wait(timeout=10)
            driver.reader.join(timeout=2)
            self.assertFalse(driver.reader.is_alive())
            for stream in [original, driver.child.stdout, driver.child.stderr]:
                stream.close()

    def test_output_eof_confirms_exit_before_reporting_unavailable_response(self):
        with self.child(close_output=True) as driver:
            with self.assertRaisesRegex(AssertionError, "^Supervisor response unavailable$"):
                driver.until("ready")
            self.assertEqual(driver.child.poll(), 7)
            self.assertEqual(driver.finish(b""), (7, b"synthetic child exit\n"))

    def test_native_closed_pipe_preserves_confirmed_failure_code_and_stderr(self):
        with self.child() as driver:
            driver.child.stdin = ClosedPipe(errno.EINVAL)
            self.assertEqual(driver.finish(), (7, b"synthetic child exit\n"))
            self.assertEqual(driver.child.poll(), 7)

    def test_closed_pipe_cannot_hide_unconfirmed_process_exit(self):
        with self.child() as driver:
            driver.child.stdin = ClosedPipe(errno.EINVAL)
            with patch.object(driver.child, "wait", side_effect=subprocess.TimeoutExpired("synthetic child", 75)):
                with self.assertRaises(subprocess.TimeoutExpired):
                    driver.finish()

    def test_unrelated_pipe_errors_are_not_ignored(self):
        with self.child() as driver:
            driver.child.stdin = ClosedPipe(errno.EACCES)
            with self.assertRaises(OSError) as observed:
                driver.finish()
            self.assertEqual(observed.exception.errno, errno.EACCES)


if __name__ == "__main__":
    unittest.main(testRunner=fixture.server.storage.NativeTestRunner, verbosity=2)
