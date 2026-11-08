"""Opt-in one-shot Windows password delivery and pinned full initialization."""
import argparse
from contextlib import contextmanager
import ctypes
from ctypes import wintypes
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None
spec = importlib.util.spec_from_file_location("password_process", Path(__file__).with_name("check-windows-initialization-process.py"))
processes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(processes)
storage = processes.storage


class WindowsPasswordTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt" or OPTIONS.resources is None or not OPTIONS.manifest_sha256:
            raise RuntimeError("Actual Windows and pinned resources are required")
        names = ["essential-budget-password-probe", "essential-budget-local-probe", "essential-budget-process-probe"]
        build = subprocess.run(["cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
                                "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools",
                                *[item for name in names for item in ["--bin", name]], "--message-format=json"],
                               cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        cls.binaries = {item["target"]["name"]: Path(item["executable"]) for item in map(json.loads, build.stdout.splitlines())
                        if item.get("reason") == "compiler-artifact" and item.get("executable")}
        if set(cls.binaries) != set(names): raise AssertionError("Password fixture binaries are ambiguous")
        cls.binary = cls.binaries[names[0]]
        cls.resources = OPTIONS.resources.resolve(strict=True)
        cls.owned = set()
        cls.observations = []

    @classmethod
    def verify_cleanup(cls):
        if any(root.exists() for root in cls.owned): raise AssertionError("Owned password fixture remains")
        return {"ownedScopes": len(cls.owned), "independentlyAbsent": True, "observations": cls.observations}

    @contextmanager
    def scope(self):
        with storage.fixture() as parent:
            self.owned.add(parent)
            yield parent

    @contextmanager
    def launch(self, arguments, secret, environment=None):
        environment = environment or {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}
        child = subprocess.Popen([str(self.binary), *map(str, arguments)], stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment)
        try:
            child.stdin.write(secret); child.stdin.flush()
            yield child
        finally:
            if child.poll() is None: child.kill()
            child.communicate(timeout=10)

    def command(self, child, command):
        child.stdin.write(command); child.stdin.flush()
        line = storage.response(child)
        self.assertTrue(line, "Password fixture ended before its response")
        return json.loads(line)

    def started(self, child):
        line = storage.response(child)
        self.assertTrue(line, "Password fixture did not start")
        result = json.loads(line); self.assertTrue(result["started"])
        return result

    def deliver(self, child):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if self.command(child, b"p")["delivered"]: return
            time.sleep(.02)
        self.fail("Owned password reader did not connect")

    def test_exact_live_reader_receives_one_newline_terminated_secret(self):
        secret = secrets.token_hex(32).encode()
        with self.scope() as root, self.launch(["channel", "reader", root / "receipt.json"], secret) as child:
            started = self.started(child)
            self.assertNotIn(secret.decode(), started["pipe"])
            with processes.held_process(started["pid"]) as handle:
                self.deliver(child)
                receipt = processes.read_report(root / "receipt.json")
                self.assertEqual(receipt, {"bytes": 65, "newline": True, "sha256": hashlib.sha256(secret + b"\n").hexdigest()})
                self.assertEqual(self.command(child, b"r"), {"repeatRefused": True})
                output, error = child.communicate(b"q", timeout=10)
                self.assertEqual((child.returncode, json.loads(output), error), (0, {"jobEmpty": True}, b""))
                self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)

    def test_unconnected_channel_stays_bounded_and_can_be_cancelled(self):
        with self.scope() as root, self.launch(["channel", "wait", root / "receipt.json"], secrets.token_hex(32).encode()) as child:
            with processes.held_process(self.started(child)["pid"]) as handle:
                start = time.monotonic()
                for _ in range(10): self.assertEqual(self.command(child, b"p"), {"delivered": False})
                self.assertLess(time.monotonic() - start, 5)
                child.communicate(b"q", timeout=10)
                self.assertEqual(child.returncode, 0)
                self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)

    def test_unrelated_local_reader_receives_no_secret(self):
        secret = secrets.token_hex(32).encode()
        with self.scope() as root, self.launch(["channel", "wait", root / "receipt.json"], secret) as child:
            started = self.started(child)
            with processes.held_process(started["pid"]) as handle:
                with open(started["pipe"], "rb", buffering=0) as impostor:
                    self.assertEqual(self.command(child, b"f"), {"refused": True})
                    import msvcrt
                    kernel = processes.kernel_api()
                    kernel.PeekNamedPipe.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD,
                        ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD)]
                    kernel.PeekNamedPipe.restype = wintypes.BOOL
                    available = wintypes.DWORD()
                    self.assertTrue(kernel.PeekNamedPipe(msvcrt.get_osfhandle(impostor.fileno()), None, 0, None, ctypes.byref(available), None))
                    self.assertEqual(available.value, 0, "Unrelated reader received password bytes")
                    output, error = child.communicate(b"q", timeout=10)
                    self.assertEqual((child.returncode, json.loads(output), error), (0, {"jobEmpty": True}, b""))
                self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)

    def test_pipe_refuses_a_second_server_instance(self):
        with self.scope() as root, self.launch(["channel", "wait", root / "receipt.json"], secrets.token_hex(32).encode()) as child:
            started = self.started(child)
            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.CreateNamedPipeW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD,
                                               wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p]
            kernel.CreateNamedPipeW.restype = wintypes.HANDLE
            for access in [2, 0x80002]:
                duplicate = kernel.CreateNamedPipeW(started["pipe"], access, 0x9, 1, 4096, 0, 0, None)
                error = ctypes.get_last_error()
                if duplicate != ctypes.c_void_p(-1).value:
                    self.assertTrue(processes.kernel_api().CloseHandle(duplicate))
                self.assertEqual(duplicate, ctypes.c_void_p(-1).value)
                self.assertEqual(error, 231)  # The one allowed instance is occupied.
            child.communicate(b"q", timeout=10); self.assertEqual(child.returncode, 0)

    def test_native_pipe_descriptor_and_access_are_private(self):
        with self.scope() as root, self.launch(["channel", "wait", root / "receipt.json"], secrets.token_hex(32).encode()) as child:
            started = self.started(child)
            kernel = processes.kernel_api()
            kernel.DuplicateHandle.argtypes = [wintypes.HANDLE, wintypes.HANDLE, wintypes.HANDLE,
                                                ctypes.POINTER(wintypes.HANDLE), wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            kernel.DuplicateHandle.restype = wintypes.BOOL
            kernel.GetNamedPipeHandleStateW.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD),
                ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD), wintypes.LPWSTR, wintypes.DWORD]
            kernel.GetNamedPipeHandleStateW.restype = wintypes.BOOL
            kernel.GetNamedPipeInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD),
                ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD)]
            kernel.GetNamedPipeInfo.restype = wintypes.BOOL
            parent = kernel.OpenProcess(0x40, False, child.pid)
            self.assertTrue(parent)
            duplicate = wintypes.HANDLE()
            security = ctypes.WinDLL("advapi32", use_last_error=True)
            security.GetSecurityInfo.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.DWORD,
                ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(ctypes.c_void_p),
                ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(ctypes.c_void_p)]
            security.GetSecurityInfo.restype = wintypes.DWORD
            security.ConvertSecurityDescriptorToStringSecurityDescriptorW.argtypes = [ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD,
                ctypes.POINTER(wintypes.LPWSTR), ctypes.POINTER(wintypes.DWORD)]
            security.ConvertSecurityDescriptorToStringSecurityDescriptorW.restype = wintypes.BOOL
            kernel.LocalFree.argtypes = [ctypes.c_void_p]; kernel.LocalFree.restype = ctypes.c_void_p
            descriptor = ctypes.c_void_p(); text = wintypes.LPWSTR()
            try:
                self.assertTrue(kernel.DuplicateHandle(parent, started["handle"], kernel.GetCurrentProcess(), ctypes.byref(duplicate), 0, False, 2))
                state = wintypes.DWORD(); flags = wintypes.DWORD(); maximum = wintypes.DWORD()
                # The production outbound handle lacks FILE_READ_ATTRIBUTES.
                # Do not broaden it just to satisfy a metadata observation.
                import msvcrt
                with open(started["pipe"], "rb", buffering=0) as reader:
                    self.assertFalse(kernel.GetNamedPipeHandleStateW(duplicate, ctypes.byref(state), None, None, None, None, 0))
                    self.assertEqual(ctypes.get_last_error(), 5)
                    self.assertTrue(kernel.GetNamedPipeInfo(msvcrt.get_osfhandle(reader.fileno()), ctypes.byref(flags), None, None, ctypes.byref(maximum)))
                    self.assertEqual((flags.value, maximum.value), (8, 1))  # Byte client, remote clients rejected, one instance.
                self.assertEqual(security.GetSecurityInfo(duplicate, 1, 5, None, None, None, None, ctypes.byref(descriptor)), 0)
                self.assertTrue(security.ConvertSecurityDescriptorToStringSecurityDescriptorW(descriptor, 1, 5, ctypes.byref(text), None))
                sddl = text.value
                owner, dacl = sddl.removeprefix("O:").split("D:", 1)
                actual_user = storage.powershell("[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value", {}).decode().strip()
                self.assertEqual(owner, actual_user)
                self.assertTrue(dacl.startswith("P("))
                entries = dacl.removeprefix("P").strip("()").split(")(")
                self.assertEqual(len(entries), 2)
                self.assertEqual({entry.split(";")[-1] for entry in entries}, {owner, "SY"})
                self.assertTrue(all(entry.split(";")[:2] == ["A", ""] for entry in entries))
                self.assertTrue(all(entry.split(";")[2] in ["GA", "FA", "0x1f01ff"] for entry in entries))
            finally:
                if text: kernel.LocalFree(text)
                if descriptor: kernel.LocalFree(descriptor)
                if duplicate: self.assertTrue(kernel.CloseHandle(duplicate))
                self.assertTrue(kernel.CloseHandle(parent))
            child.communicate(b"q", timeout=10); self.assertEqual(child.returncode, 0)

    def test_parent_drop_and_crash_stop_reader_before_and_after_delivery(self):
        for delivered, command in [(False, b"d"), (False, b"x"), (True, b"d"), (True, b"x")]:
            with self.subTest(delivered=delivered, command=command), self.scope() as root:
                with self.launch(["channel", "reader", root / "receipt.json"], secrets.token_hex(32).encode()) as child:
                    with processes.held_process(self.started(child)["pid"]) as handle:
                        if delivered: self.deliver(child); processes.read_report(root / "receipt.json")
                        child.communicate(command, timeout=10)
                        self.assertEqual(child.returncode, 91 if command == b"x" else 0)
                        self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)

    def initialize(self, root, secret, digest=None):
        return self.launch(["initialize", self.resources, digest or OPTIONS.manifest_sha256, root], secret)

    def complete_root(self, parent):
        return parent / "complete ñ 数据"

    def retain_server_storage(self, root):
        # Subclasses may retain native leases for server checks after the full
        # plaintext scan, which must also read the installation lock itself.
        pass

    def test_full_initialization_cancellation_and_lease_release(self):
        for command in [b"q", b"d", b"x"]:
            with self.subTest(command=command), self.scope() as parent:
                root = parent / "initialization ñ 数据"
                with self.initialize(root, secrets.token_hex(32).encode()) as child:
                    with processes.held_process(self.started(child)["pid"]) as handle:
                        output, error = child.communicate(command, timeout=10)
                        self.assertEqual(child.returncode, 91 if command == b"x" else 0)
                        self.assertEqual(error, b"")
                        if command == b"q": self.assertEqual(json.loads(output), {"jobEmpty": True, "cancelledPollRefused": True})
                        self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)
                root.rename(parent / "released")

    def test_full_initialization_can_be_cancelled_after_password_delivery(self):
        with self.scope() as parent, self.initialize(parent / "after-delivery", secrets.token_hex(32).encode()) as child:
            with processes.held_process(self.started(child)["pid"]) as handle:
                deadline = time.monotonic() + 10
                while time.monotonic() < deadline:
                    observation = self.command(child, b"p")
                    if observation["passwordDelivered"]: break
                    time.sleep(.02)
                else: self.fail("Pinned initialization did not receive its password")
                self.assertFalse(observation["complete"])
                self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 0), 258)
                output, error = child.communicate(b"q", timeout=10)
                self.assertEqual((child.returncode, json.loads(output), error), (0, {"jobEmpty": True, "cancelledPollRefused": True}, b""))
                self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)

    def test_existing_data_and_wrong_resource_anchor_are_refused(self):
        with self.scope() as parent:
            for existing in [False, True]:
                root = parent / ("existing" if existing else "wrong-anchor")
                if existing:
                    # First cancelled initialization leaves its owned empty/partial data.
                    with self.initialize(root, secrets.token_hex(32).encode()) as child:
                        self.started(child); child.communicate(b"q", timeout=10); self.assertEqual(child.returncode, 0)
                    sentinel = root / "data/sentinel"; sentinel.write_bytes(b"retained synthetic data")
                with self.initialize(root, secrets.token_hex(32).encode(), None if existing else "0" * 64) as child:
                    output, _ = child.communicate(timeout=45)
                    self.assertEqual((child.returncode, output), (1, b""))
                if existing: self.assertEqual(sentinel.read_bytes(), b"retained synthetic data")

    def test_pinned_full_initialization_authentication_and_supported_shutdown(self):
        secret = secrets.token_hex(32).encode()
        environment = {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}
        with self.scope() as parent:
            root = self.complete_root(parent); data = root / "data"
            with self.initialize(root, secret) as child:
                started_pid = self.started(child)["pid"]
                with processes.held_process(started_pid) as handle:
                    command = json.loads(storage.powershell(r"""
$ErrorActionPreference='Stop';$v=[Console]::In.ReadToEnd()|ConvertFrom-Json
$p=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$v.pid)
if(-not $p){throw 'Owned initialization process missing'}
@{secretAbsent=(-not $p.CommandLine.Contains($v.secret));passwordFileArgument=$p.CommandLine.Contains('--pwfile=');privateChannelArgument=$p.CommandLine.Contains('essential-budget-initialization-')}|ConvertTo-Json -Compress
""", {"pid": started_pid, "secret": secret.decode()}))
                    self.assertEqual(command, {"secretAbsent": True, "passwordFileArgument": True, "privateChannelArgument": True})
                    output, error = child.communicate(b"wd", timeout=150)
                    self.assertEqual((child.returncode, error), (0, b""))
                    self.assertEqual(json.loads(output), {"complete": True, "repeatedComplete": True})
                    self.assertEqual(processes.kernel_api().WaitForSingleObject(handle, 5000), 0)
            self.assertEqual((data / "PG_VERSION").read_text().strip(), "17")
            hba = [line.split() for line in (data / "pg_hba.conf").read_text().splitlines() if line.strip() and not line.lstrip().startswith("#")]
            self.assertTrue(hba); self.assertTrue(all(line[-1] == "scram-sha-256" for line in hba))
            for path in root.rglob("*"):
                if path.is_file(): self.assertNotIn(secret, path.read_bytes(), "Plaintext fixture password persisted")
            self.retain_server_storage(root)
            logroot = ROOT / ".local/database-baseline"; logroot.mkdir(parents=True, exist_ok=True)
            report = logroot / ("windows-password-" + secrets.token_hex(12) + ".json")
            receipt = {"initialized": True, "plaintextAbsent": True, "scramRules": True}
            count = 0
            def run(arguments):
                nonlocal count
                count += 1
                with report.with_suffix(f".command-{count}.stdout").open("xb") as output, report.with_suffix(f".command-{count}.stderr").open("xb") as errors:
                    result = subprocess.run(arguments, env=environment, stdout=output, stderr=errors, timeout=45)
                self.assertEqual(result.returncode, 0, "Owned PostgreSQL command failed; private output retained")
            control = subprocess.run([str(self.resources / "bin/pg_controldata.exe"), str(data)], capture_output=True, env=environment, timeout=15)
            self.assertEqual(control.returncode, 0)
            checksum = [line.rsplit(b":", 1)[1].strip() for line in control.stdout.splitlines() if b"Data page checksum version:" in line]
            self.assertEqual(checksum, [b"1"]); receipt["checksums"] = True
            with socket.socket() as reservation:
                reservation.bind(("127.0.0.1", 0)); port = reservation.getsockname()[1]
            owner = None
            def hold_owner():
                # Acquire exact native ownership before interpreting the UTF-8
                # record body, including when startup or later observation fails.
                record_pid = int((data / "postmaster.pid").read_bytes().splitlines()[0].decode("ascii"))
                process = subprocess.Popen([str(self.binaries["essential-budget-process-probe"]), "postgres-hold", "x86_64-pc-windows-msvc",
                                            str(self.resources), OPTIONS.manifest_sha256, str(record_pid)], stdin=subprocess.PIPE,
                                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment)
                try:
                    identity = json.loads(storage.response(process))
                    self.assertTrue(identity["verified"]); self.assertEqual(identity["pid"], record_pid)
                    return process, identity
                except BaseException:
                    if process.poll() is None: process.kill()
                    process.communicate(timeout=10)
                    raise
            try:
                run([str(self.resources / "bin/pg_ctl.exe"), "-D", str(data), "-l", str(root / "private-server.log"),
                     "-w", "-t", "30", "-o", f"-c listen_addresses=127.0.0.1 -c port={port}", "start"])
                owner, identity = hold_owner(); pid = identity["pid"]
                record = (data / "postmaster.pid").read_text(encoding="utf-8").splitlines()
                self.assertEqual(int(record[0]), pid)
                self.assertTrue(Path(record[1]).samefile(data)); self.assertEqual(int(record[3]), port)
                for password, valid in [(secret.decode(), True), (secrets.token_hex(32), False)]:
                    result = subprocess.run([str(self.binaries["essential-budget-local-probe"]), "connect", "x86_64-pc-windows-msvc",
                                             str(self.resources), OPTIONS.manifest_sha256, str(pid), str(port), "ready"],
                                            input=json.dumps({"role": "eb_supervisor", "database": "postgres", "password": password, "value": ""}).encode(),
                                            capture_output=True, env=environment, timeout=20)
                    if valid: self.assertEqual((result.returncode, json.loads(result.stdout), result.stderr), (0, {"ready": True}, b""))
                    else: self.assertEqual((result.returncode, result.stdout), (1, b""))
                receipt["correctPasswordAccepted"] = True; receipt["wrongPasswordRefused"] = True
            finally:
                if (data / "postmaster.pid").exists():
                    if owner is None: owner, identity = hold_owner()
                    self.assertEqual(int((data / "postmaster.pid").read_bytes().splitlines()[0].decode("ascii")), identity["pid"])
                    run([str(self.resources / "bin/pg_ctl.exe"), "-D", str(data), "stop", "-m", "fast", "-w", "-t", "30"])
                    output, error = owner.communicate(b"v", timeout=10)
                    self.assertEqual((owner.returncode, output, error), (1, b"", b"Local database process unavailable\n"))
                    receipt.update(serverStopped=True, ownedProcessSignaled=True)
                if owner is not None:
                    if owner.poll() is None: owner.kill()
                    owner.communicate(timeout=10)
                report.write_text(json.dumps(receipt) + "\n")
        receipt["ownedStorageAbsent"] = not parent.exists(); report.write_text(json.dumps(receipt) + "\n")
        self.assertTrue(receipt["ownedStorageAbsent"]); self.observations.append(receipt)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS, remaining = parser.parse_known_args()
    result = unittest.main(argv=[__file__, *remaining], exit=False, testRunner=storage.NativeTestRunner).result
    if hasattr(WindowsPasswordTests, "owned"):
        receipt = WindowsPasswordTests.verify_cleanup()
        receipt["tests"] = result.counts()
        (ROOT / ".local/database-resource-command-password-scopes.log").write_text(json.dumps(receipt) + "\n")
    raise SystemExit(0 if result.wasSuccessful() else 1)
