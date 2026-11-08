"""Opt-in real keychain checks; access only fresh, explicitly owned synthetic items."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import uuid
import time

ROOT = Path(__file__).resolve().parents[1]


class LocalKeychainTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if sys.platform not in ("darwin", "linux") and os.name != "nt":
            raise RuntimeError("This credential fixture requires a supported OS credential store")
        if sys.platform == "linux":
            if os.environ.get("EB_LINUX_SECRET_FIXTURE") != "1":
                raise RuntimeError("Linux credential checks require an isolated native fixture")
            coordination = Path(os.environ["EB_SECRET_FIXTURE_COORDINATION"])
            marker = coordination.parent / "owned-session.json"
            identity = json.loads(marker.read_text())
            if (not coordination.is_absolute() or marker.is_symlink() or
                    marker.stat().st_uid != os.getuid() or marker.stat().st_mode & 0o777 != 0o600 or
                    identity != {"owner": os.environ["EB_LINUX_SECRET_FIXTURE_OWNER"],
                                 "bus": os.environ["DBUS_SESSION_BUS_ADDRESS"]}):
                raise RuntimeError("Isolated native credential ownership is unavailable")
            for name, leaf in [("XDG_DATA_HOME", "data"), ("XDG_CONFIG_HOME", "config"), ("XDG_RUNTIME_DIR", "runtime")]:
                directory = Path(os.environ[name])
                if (directory != coordination.parent / leaf or directory.is_symlink() or
                        directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o777 != 0o700):
                    raise RuntimeError("Isolated native keyring storage is unavailable")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features",
            "runtime-probe,local-baseline" if sys.platform == "linux" else "runtime-probe",
            "--bin", "essential-budget-secret-probe", "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        binaries = [Path(item["executable"]) for item in map(json.loads, build.stdout.splitlines())
                    if item.get("reason") == "compiler-artifact" and item.get("executable")
                    and item.get("target", {}).get("name") == "essential-budget-secret-probe"]
        if len(binaries) != 1:
            raise AssertionError("Native credential executable is ambiguous")
        cls.binary = binaries[0]
        cls.owned = []
        receipts = ROOT / ".local/database-baseline"
        receipts.mkdir(parents=True, exist_ok=True)
        descriptor, filename = tempfile.mkstemp(prefix="local-secrets-owned-", suffix=".jsonl", dir=receipts)
        cls.ledger = Path(filename)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
        if os.name == "nt":
            # Publish the flushed ledger with the native write-through boundary
            # before any item mutation. Append fsync then protects each record.
            import ctypes
            from ctypes import wintypes
            move = ctypes.WinDLL("kernel32", use_last_error=True).MoveFileExW
            move.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD]
            move.restype = wintypes.BOOL
            published = cls.ledger.with_suffix(".owned.jsonl")
            if not move(str(cls.ledger), str(published), 8):
                raise RuntimeError("Owned credential ledger publication failed")
            cls.ledger = published
        else:
            parent = os.open(receipts, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(parent)
            finally:
                os.close(parent)
        print("Owned keychain ledger: " + cls.ledger.relative_to(ROOT).as_posix(), flush=True)

    @classmethod
    def tearDownClass(cls):
        for installation, purpose in cls.owned:
            code, output, error = cls.invoke("read", installation, purpose)
            if code != 0 or error or json.loads(output) != {"missing": True}:
                raise AssertionError("Independent owned keychain absence check failed")
        print(f"All {len(cls.owned)} exact owned keychain scopes are independently absent.", flush=True)

    @classmethod
    def invoke(cls, operation, installation, purpose="supervisor", environment=None):
        child = subprocess.Popen([str(cls.binary), operation, installation, purpose],
                                 stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment)
        try:
            output, error = child.communicate(timeout=20)
            return child.returncode, output, error
        finally:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=10)

    def success(self, operation, installation, purpose="supervisor"):
        code, output, error = self.invoke(operation, installation, purpose)
        self.assertEqual(error, b"")
        self.assertEqual(code, 0)
        return json.loads(output)

    def own(self, purpose="supervisor"):
        installation = str(uuid.uuid4())
        # Never delete or modify an item unless this exact fresh namespace was
        # observed absent before any create was attempted by this fixture.
        self.assertEqual(self.success("read", installation, purpose), {"missing": True})
        self.register_owned(installation, purpose)
        return installation

    def register_owned(self, installation, purpose):
        # Append and durably flush before any mutation. An interrupted fixture
        # leaves exact synthetic scopes available for guarded cleanup.
        with self.ledger.open("a") as ledger:
            ledger.write(json.dumps({"installation": installation, "purpose": purpose}) + "\n")
            ledger.flush()
            os.fsync(ledger.fileno())
        self.owned.append((installation, purpose))
        self.addCleanup(self.remove_owned, installation, purpose)

    def remove_owned(self, installation, purpose):
        code, output, error = self.invoke("delete", installation, purpose)
        self.assertTrue((code == 0 and error == b"" and json.loads(output) == {"removed": True})
                        or (code == 1 and output == b"" and error == b"Missing\n"),
                        "Owned keychain item cleanup did not complete")
        self.assertEqual(self.success("read", installation, purpose), {"missing": True})

    def test_create_survives_process_exit_and_duplicate_creation_cannot_replace_it(self):
        installation = self.own()
        created = self.success("create", installation)
        self.assertTrue(created["created"])
        self.assertRegex(created["fingerprint"], r"^[0-9a-f]{64}$")
        self.assertEqual(self.success("read", installation), {"fingerprint": created["fingerprint"]})
        self.assertEqual(self.invoke("create", installation), (1, b"", b"AlreadyExists\n"))
        self.assertEqual(self.success("read", installation), {"fingerprint": created["fingerprint"]})

    def test_installations_and_purposes_do_not_share_credentials(self):
        first = self.own()
        second = self.own()
        self.assertEqual(self.success("read", first, "application"), {"missing": True})
        self.register_owned(first, "application")
        supervisor = self.success("create", first)["fingerprint"]
        application = self.success("create", first, "application")["fingerprint"]
        another = self.success("create", second)["fingerprint"]
        self.assertEqual(len({supervisor, application, another}), 3)
        self.assertEqual(self.success("delete", first), {"removed": True})
        self.assertEqual(self.success("read", first), {"missing": True})
        self.assertEqual(self.success("read", first, "application"), {"fingerprint": application})
        self.assertEqual(self.success("read", second), {"fingerprint": another})

    def test_concurrent_creation_preserves_exactly_one_winning_value(self):
        installation = self.own()
        with ThreadPoolExecutor(max_workers=8) as workers:
            results = list(workers.map(lambda _: self.invoke("create", installation), range(8)))
        winners = [json.loads(output) for code, output, error in results if code == 0 and error == b""]
        self.assertEqual(len(winners), 1)
        for code, output, error in results:
            if code != 0:
                self.assertEqual((code, output, error), (1, b"", b"AlreadyExists\n"))
        self.assertEqual(self.success("read", installation), {"fingerprint": winners[0]["fingerprint"]})

    def test_malformed_existing_value_is_refused_and_never_regenerated(self):
        installation = self.own()
        self.assertEqual(self.success("malformed", installation), {"created": True})
        self.assertEqual(self.invoke("read", installation), (1, b"", b"InvalidValue\n"))
        self.assertEqual(self.invoke("create", installation), (1, b"", b"AlreadyExists\n"))
        self.assertEqual(self.invoke("read", installation), (1, b"", b"InvalidValue\n"))

    def test_invalid_scope_is_refused_before_accessing_a_keychain_item(self):
        for installation, purpose in [("invalid", "supervisor"), (str(uuid.uuid4()), "unscoped")]:
            self.assertEqual(self.invoke("create", installation, purpose), (1, b"", b"InvalidScope\n"))

    @unittest.skipUnless(os.name == "nt", "Windows credential coordination")
    def test_busy_coordination_is_bounded_and_releases_after_process_exit(self):
        installation = self.own()
        child = subprocess.Popen([str(self.binary), "hold-coordination", installation, "supervisor"],
                                 stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            with ThreadPoolExecutor(max_workers=1) as worker:
                ready = worker.submit(child.stdout.readline)
                try:
                    self.assertEqual(ready.result(timeout=10), b'{"held":true}\n')
                except BaseException:
                    child.kill()
                    raise
            start = time.monotonic()
            self.assertEqual(self.invoke("read", installation), (1, b"", b"Unavailable\n"))
            self.assertLess(time.monotonic() - start, 5)
            output, error = child.communicate(timeout=10)
            self.assertEqual((child.returncode, error), (0, b""))
            self.assertEqual(json.loads(output), {"released": True})
        finally:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=10)
        self.assertEqual(self.success("read", installation), {"missing": True})

    @unittest.skipUnless(os.name == "nt", "Windows OS-known profile")
    def test_profile_environment_cannot_select_another_coordination_namespace(self):
        installation = self.own()
        created = self.success("create", installation)
        with tempfile.TemporaryDirectory(prefix="credential-profile-decoy-") as decoy:
            names = ("LOCALAPPDATA", "APPDATA", "USERPROFILE")
            for selected in [(name,) for name in names] + [names]:
                environment = {**os.environ, **dict.fromkeys(selected, decoy)}
                code, output, error = self.invoke("create", installation, environment=environment)
                self.assertEqual((code, output, error), (1, b"", b"AlreadyExists\n"), selected)
                self.assertEqual(self.invoke("read", installation, environment=environment),
                                 (0, json.dumps({"fingerprint": created["fingerprint"]}, separators=(",", ":")).encode(), b""), selected)
                self.assertEqual(list(Path(decoy).iterdir()), [], selected)
        self.assertEqual(self.success("read", installation), {"fingerprint": created["fingerprint"]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-keychain-validation", action="store_true", required=True)
    parser.parse_args()
    unittest.main(argv=[__file__], verbosity=2)
