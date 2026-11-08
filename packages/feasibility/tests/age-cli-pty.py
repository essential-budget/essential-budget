"""Unix test-only age interaction. Synthetic passphrase arrives on stdin."""

import errno
import json
import os
import pty
import select
import signal
import sys
import termios
import time


config = json.load(sys.stdin)
arguments = [config["binary"], "--decrypt", "--identity", config["identity"],
             "--output", config["output"], config["input"]]
pid, terminal = pty.fork()
if pid == 0:
    os.execv(arguments[0], arguments)

status = None
prompts = 0
observed = b""
deadline = time.monotonic() + 60
try:
    while time.monotonic() < deadline:
        ready, _, _ = select.select([terminal], [], [], 0.1)
        if ready:
            try:
                chunk = os.read(terminal, 4096)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                chunk = b""
            observed = (observed + chunk)[-65536:]
            if prompts == 0 and b"passphrase" in observed.lower():
                attributes = termios.tcgetattr(terminal)
                if not attributes[3] & termios.ECHO:
                    os.write(terminal, (config["passphrase"] + "\n").encode())
                    prompts += 1
        completed, result = os.waitpid(pid, os.WNOHANG)
        if completed == pid:
            status = os.waitstatus_to_exitcode(result)
            break
    if status is None:
        raise TimeoutError("Standalone recovery deadline exceeded")
    print(json.dumps({"exit_code": status, "passphrase_prompts": prompts}))
except Exception as error:
    print(json.dumps({"fixture_error": type(error).__name__}))
    sys.exit(1)
finally:
    if status is None:
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
    os.close(terminal)
