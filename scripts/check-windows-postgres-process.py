"""Opt-in pinned Windows PostgreSQL process identity and TCP-owner observations."""

import argparse
import ctypes
from ctypes import wintypes
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("windows_process_fixture", Path(__file__).with_name("check-windows-process.py"))
processes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(processes)


def tcp_rows(port):
    class Row(ctypes.Structure):
        _fields_ = [(name, wintypes.DWORD) for name in ("state", "local", "local_port", "remote", "remote_port", "pid")]

    class Table(ctypes.Structure):
        _fields_ = [("count", wintypes.DWORD), ("rows", Row * 1)]

    query = ctypes.WinDLL("iphlpapi").GetExtendedTcpTable
    query.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.DWORD), wintypes.BOOL,
                      wintypes.ULONG, ctypes.c_int, wintypes.ULONG]
    query.restype = wintypes.DWORD
    size = wintypes.DWORD()
    if query(None, ctypes.byref(size), False, socket.AF_INET, 5, 0) != 122 or not 4 <= size.value <= 8 * 1024 * 1024:
        raise AssertionError("TCP owner table size unavailable")
    buffer = ctypes.create_string_buffer(size.value)
    if query(buffer, ctypes.byref(size), False, socket.AF_INET, 5, 0) != 0:
        raise AssertionError("TCP owner table unavailable")
    count = wintypes.DWORD.from_buffer(buffer).value
    if count > 65536 or Table.rows.offset + count * ctypes.sizeof(Row) > size.value:
        raise AssertionError("TCP owner table is invalid")
    result = []
    for index in range(count):
        row = Row.from_buffer(buffer, Table.rows.offset + index * ctypes.sizeof(Row))
        if socket.ntohs(row.local_port & 65535) == port:
            result.append({"state": row.state, "local": socket.inet_ntoa(row.local.to_bytes(4, sys.byteorder)),
                           "remote": socket.inet_ntoa(row.remote.to_bytes(4, sys.byteorder)),
                           "remotePort": socket.ntohs(row.remote_port & 65535), "pid": row.pid})
    return result


def verify(args, exercise=None):
    if os.name != "nt" or args.resources is None or not args.manifest_sha256:
        raise RuntimeError("Actual Windows and pinned resources are required")
    build = subprocess.run([
        "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
        "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools",
        "--bin", "essential-budget-process-probe", "--bin", "essential-budget-resources", "--message-format=json",
    ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
    binaries = {item["target"]["name"]: Path(item["executable"])
                for item in map(json.loads, build.stdout.splitlines())
                if item.get("reason") == "compiler-artifact" and item.get("executable")}
    binary = binaries["essential-budget-process-probe"]
    resources = args.resources.resolve(strict=True)
    environment = {key: value for key, value in os.environ.items() if not key.upper().startswith("PG")}
    subprocess.run([str(binaries["essential-budget-resources"]), "verify", "x86_64-pc-windows-msvc",
                    str(resources), args.manifest_sha256], check=True, capture_output=True, timeout=30)
    receipt = {"resourceVerified": True, "processVerified": False, "serverStopped": False}
    local = ROOT / ".local/database-baseline"
    local.mkdir(parents=True, exist_ok=True)
    report = local / ("windows-postgres-process-" + secrets.token_hex(12) + ".json")
    command_count = 0

    def run(command, timeout=45):
        nonlocal command_count
        command_count += 1
        # pg_ctl may transfer inheritable handles to a surviving Windows server.
        # File-backed output avoids keeping a parent communication pipe alive.
        with report.with_suffix(f".command-{command_count}.stdout").open("xb") as output, report.with_suffix(f".command-{command_count}.stderr").open("xb") as errors:
            value = subprocess.run(command, stdout=output, stderr=errors, timeout=timeout, env=environment)
        if value.returncode:
            raise AssertionError("Owned native command failed; private output retained")
        return value

    with processes.storage.fixture() as root:
        data = root / "base espa\u00f1ola \u6570\u636e"
        password = root / "initial-password"
        secret = secrets.token_hex(32)
        password.write_text(secret + "\n")
        try:
            run([str(resources / "bin/initdb.exe"), "-D", str(data), "--username=process_fixture",
                 "--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--encoding=UTF8",
                 "--data-checksums", "--auth-local=scram-sha-256", "--auth-host=scram-sha-256",
                 "--pwfile=" + str(password)])
        finally:
            password.unlink(missing_ok=True)
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        pid = None
        creation = None
        owner = None
        def observe(process_id, digest=args.manifest_sha256):
            return subprocess.run([str(binary), "postgres", "x86_64-pc-windows-msvc", str(resources),
                                   digest, str(process_id)], capture_output=True, timeout=30, env=environment)
        try:
            run([str(resources / "bin/pg_ctl.exe"), "-D", str(data), "-l", str(root / "server-private.log"),
                 "-w", "-t", "30", "-o", f"-c listen_addresses=127.0.0.1 -c port={port} -c fsync=on -c synchronous_commit=on -c full_page_writes=on", "start"])
            lines = (data / "postmaster.pid").read_text(encoding="utf-8").splitlines()
            pid = int(lines[0])
            if pid <= 1 or not Path(lines[1]).samefile(data) or int(lines[3]) != port:
                raise AssertionError("Owned postmaster identity does not match fixture storage")
            creation = processes.creation_time(pid)
            verified = observe(pid)
            if (verified.returncode or verified.stderr
                    or json.loads(verified.stdout) != {"verified": True, "pid": pid, "creation": creation}):
                raise AssertionError("Pinned PostgreSQL native process identity failed")
            owner = subprocess.Popen([str(binary), "postgres-hold", "x86_64-pc-windows-msvc", str(resources),
                                      args.manifest_sha256, str(pid)], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment)
            if json.loads(processes.storage.response(owner)) != json.loads(verified.stdout):
                raise AssertionError("Held production process identity differs")
            receipt["processVerified"] = True
            refused = observe(pid, "0" * 64)
            if (refused.returncode, refused.stdout, refused.stderr) != (1, b"", b"Invalid database resources\n"):
                raise AssertionError("Untrusted process resource anchor was accepted")
            with socket.create_connection(("127.0.0.1", port), timeout=5) as connection:
                local_port = connection.getsockname()[1]
                deadline = time.monotonic() + 5
                while True:
                    rows = tcp_rows(port)
                    listeners = [row for row in rows if row["state"] == 2]
                    peers = [row for row in rows if row["state"] == 5 and row["remotePort"] == local_port
                             and row["local"] == row["remote"] == "127.0.0.1"]
                    if len(listeners) == 1 and len(peers) == 1:
                        break
                    if time.monotonic() >= deadline:
                        raise AssertionError("Owned PostgreSQL TCP observations are ambiguous")
                    time.sleep(.05)
                if listeners[0]["local"] != "127.0.0.1" or listeners[0]["pid"] != pid:
                    raise AssertionError("Loopback listener belongs to another process")
                peer = observe(peers[0]["pid"])
                if peer.returncode or peer.stderr:
                    raise AssertionError("Connected TCP owner is not a verified current-user PostgreSQL process")
                receipt.update(loopbackListenerVerified=True,
                               connectedOwnerVerified=True,
                               acceptedOwnerMatchesPostmaster=peers[0]["pid"] == pid,
                               authenticationStarted=False)
            if exercise is not None:
                receipt["authenticationStarted"] = True
                receipt.update(exercise(resources=resources, root=root, pid=pid, port=port, password=secret))
        finally:
            try:
                if (data / "postmaster.pid").exists():
                    current = int((data / "postmaster.pid").read_text(encoding="utf-8").splitlines()[0])
                    if pid is not None and (current != pid or processes.creation_time(pid) != creation):
                        raise AssertionError("Owned postmaster changed; shutdown refused")
                    if observe(current).returncode:
                        raise AssertionError("Postmaster ownership is unavailable; shutdown refused")
                    run([str(resources / "bin/pg_ctl.exe"), "-D", str(data), "-w", "-t", "30", "stop", "-m", "fast"])
                    if (data / "postmaster.pid").exists():
                        raise AssertionError("Owned postmaster metadata remains")
                if owner is not None:
                    output, error = owner.communicate(b"v", timeout=10)
                    if (owner.returncode, output, error) != (1, b"", b"Local database process unavailable\n"):
                        raise AssertionError("Owned PostgreSQL process still appears live after shutdown")
                    receipt["ownedProcessSignaled"] = True
                receipt["serverStopped"] = True
                report.write_text(json.dumps(receipt, indent=2) + "\n")
            finally:
                if owner is not None:
                    if owner.poll() is None:
                        owner.kill()
                    owner.communicate(timeout=10)
    receipt["ownedStorageAbsent"] = not root.exists()
    report.write_text(json.dumps(receipt, indent=2) + "\n")
    if not receipt["ownedStorageAbsent"]:
        raise AssertionError("Owned process storage remains")
    print(json.dumps(receipt))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-process-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    verify(parser.parse_args())
