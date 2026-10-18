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

ROOT = Path(__file__).resolve().parents[1]


class LocalKeychainTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if sys.platform != "darwin":
            raise RuntimeError("This credential fixture requires the macOS keychain")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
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
    def invoke(cls, operation, installation, purpose="supervisor"):
        child = subprocess.Popen([str(cls.binary), operation, installation, purpose],
                                 stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-keychain-validation", action="store_true", required=True)
    parser.parse_args()
    unittest.main(argv=[__file__], verbosity=2)
