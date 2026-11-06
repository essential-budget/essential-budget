"""Kernel-backed initializer identity for the opt-in Linux lifecycle fixture."""
import os
from pathlib import Path
import stat
import subprocess


def matches(pid, parent, executable, target, *, allow_emulated_x64=False):
    if pid <= 1 or parent <= 1:
        return False
    try:
        process = Path(f"/proc/{pid}")
        identity = subprocess.run(["ps", "-p", str(pid), "-o", "ppid=,pgid="],
                                  capture_output=True, text=True, timeout=5)
        if (identity.returncode or identity.stdout.split() != [str(parent), str(pid)]
                or process.stat().st_uid != os.getuid()):
            return False
        actual = process / "exe"
        if actual.samefile(executable):
            return True
        if not allow_emulated_x64 or target != "x86_64-unknown-linux-gnu":
            return False
        # Only the observed host translation runtime is supported. Its host
        # path is outside the container, so inspect the kernel's live magic
        # link. The ordinary fixture user cannot replace this root-owned file.
        interpreter = actual.stat()
        if (actual.readlink() != Path("/run/rosetta/rosetta")
                or interpreter.st_uid != 0 or interpreter.st_mode & 0o022
                or not stat.S_ISREG(interpreter.st_mode)):
            return False
        with actual.open("rb") as stream:
            interpreter_header = stream.read(20)
        with executable.open("rb") as stream:
            guest_header = stream.read(20)
        if (interpreter_header[:6] != b"\x7fELF\x02\x01"
                or interpreter_header[18:20] != b"\xb7\x00"
                or guest_header[:6] != b"\x7fELF\x02\x01"
                or guest_header[18:20] != b"\x3e\x00"):
            return False
        if (process / "cmdline").read_bytes().split(b"\0", 1)[0] != os.fsencode(executable):
            return False
        expected = executable.stat()
        if not stat.S_ISREG(expected.st_mode):
            return False
        # argv is only a consistency check. The kernel must also identify
        # executable private mappings of the exact verified resource inode.
        for line in (process / "maps").read_text().splitlines():
            fields = line.split(maxsplit=5)
            if len(fields) != 6 or fields[1] != "r-xp" or fields[5] != str(executable):
                continue
            major, minor = (int(value, 16) for value in fields[3].split(":"))
            if (int(fields[4]) == expected.st_ino
                    and (major, minor) == (os.major(expected.st_dev), os.minor(expected.st_dev))):
                return True
        return False
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
