"""Run opt-in native credentials in a private bus and disposable synthetic keyring."""
import argparse
import json
import os
from pathlib import Path
import selectors
import shutil
import signal
import subprocess
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]


def stop(process):
    if process is None:
        return
    if process.poll() is None:
        # Each process is an owned session leader. Include its fixture descendants.
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)


def run():
    if sys.platform != "linux" or os.getuid() == 0:
        raise RuntimeError("An ordinary Linux user is required")
    for program in ("dbus-daemon", "dbus-run-session", "gnome-keyring-daemon", "gdbus", "cc", "pkg-config", "cargo", "bun"):
        if shutil.which(program) is None:
            raise RuntimeError("Required native credential fixture dependency is unavailable: " + program)
    scope = Path(tempfile.mkdtemp(prefix="eb-linux-credentials-"))
    owner = uuid.uuid4().hex
    marker = scope / "owned-session.json"
    identity = None
    bus = child = None
    environment = dict(os.environ)
    for name in list(environment):
        if name.startswith(("DBUS_", "GNOME_KEYRING_", "EB_LINUX_SECRET_", "EB_SECRET_FIXTURE_")):
            del environment[name]
    for name, leaf in (("XDG_DATA_HOME", "data"), ("XDG_CONFIG_HOME", "config"), ("XDG_RUNTIME_DIR", "runtime")):
        directory = scope / leaf
        directory.mkdir(mode=0o700)
        environment[name] = str(directory)
    try:
        bus = subprocess.Popen(["dbus-daemon", "--session", "--nofork", "--nopidfile", "--print-address=1"],
                               stdout=subprocess.PIPE, env=environment, start_new_session=True)
        with selectors.DefaultSelector() as selector:
            selector.register(bus.stdout, selectors.EVENT_READ)
            if not selector.select(timeout=5):
                raise RuntimeError("Owned session bus did not become ready")
            address = bus.stdout.readline(4097).decode().strip()
        if not address.startswith("unix:") or len(address) > 4096 or bus.poll() is not None:
            raise RuntimeError("Owned session bus address is unavailable")
        identity = {"owner": owner, "bus": address}
        descriptor = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w") as output:
            json.dump(identity, output)
            output.flush()
            os.fsync(output.fileno())
        environment.update(DBUS_SESSION_BUS_ADDRESS=address, EB_LINUX_SECRET_FIXTURE="1",
                           EB_LINUX_SECRET_FIXTURE_OWNER=owner,
                           EB_SECRET_FIXTURE_COORDINATION=str(scope / "coordination"))
        child = subprocess.Popen([sys.executable, str(ROOT / "scripts/check-linux-secrets.py"),
                                  "--allow-isolated-linux-secret-service"],
                                 env=environment, start_new_session=True)
        code = child.wait(timeout=450)
        if bus.poll() is not None:
            raise RuntimeError("Owned session bus stopped before fixture completion")
        return code
    finally:
        try:
            stop(child)
        finally:
            stop(bus)
        if bus is not None:
            bus.stdout.close()
        metadata = scope.lstat()
        if scope.is_symlink() or metadata.st_uid != os.getuid() or metadata.st_mode & 0o777 != 0o700:
            raise RuntimeError("Owned credential directory identity changed; cleanup refused")
        if marker.exists() and (marker.is_symlink() or json.loads(marker.read_text()) != identity):
            raise RuntimeError("Owned credential marker changed; cleanup refused")
        shutil.rmtree(scope)
        if scope.exists():
            raise RuntimeError("Owned credential directory remains")
        print("Owned synthetic credential session directory absent", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-isolated-linux-secret-service", action="store_true")
    arguments = parser.parse_args()
    if not arguments.allow_isolated_linux_secret_service:
        raise SystemExit("Explicit isolated Linux credential validation is required")
    raise SystemExit(run())
