"""Opt-in dual-installation ownership and selected initialization on Windows."""
from contextlib import contextmanager, ExitStack
import argparse
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None
spec = importlib.util.spec_from_file_location("location_resources", Path(__file__).with_name("check-windows-resource-preparation.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)
storage = resources.storage
metadata = resources.load("location_metadata", "check-windows-installation.py")


class WindowsLocationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt":
            raise RuntimeError("Actual Windows execution is required")
        storage.disable_fixture_privileges = resources.data.disable_backup_restore_privileges
        resources.fallback.WindowsFallbackTests.setUpClass()
        cls.fallback = resources.fallback.WindowsFallbackTests()
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools",
            "--bin", "essential-budget-location-probe", "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        binaries = [Path(item["executable"]) for item in map(json.loads, build.stdout.splitlines())
                    if item.get("reason") == "compiler-artifact" and item.get("executable")]
        if len(binaries) != 1:
            raise AssertionError("Location probe is ambiguous")
        cls.binary = binaries[0]
        cls.original_scopes = []
        cls.framework_parent_observations = []

    @contextmanager
    def scope(self, kind="short"):
        with storage.fixture() as parent, self.fallback.scope() as fallback:
            self.original_scopes.append(parent)
            original = parent / "o" / ("complete ñ 数据" if kind == "unicode" else "db")
            if kind == "long":
                ancestor = parent
                for _ in range(8):
                    ancestor /= "synthetic-path-" + "a" * 24
                    result = subprocess.run([str(self.fallback.binary), str(ancestor), "create"],
                                            input=b"q", capture_output=True, timeout=10)
                    self.assertEqual((result.returncode, result.stderr), (0, b""))
                original = Path("\\\\?\\" + str(ancestor / "o" / "db"))
                self.assertGreater(len(str(original)), 300)
            elif kind == "shell":
                original = parent / "o" / "db%PATH%"
            elif kind in ("short", "unicode"):
                self.assertLessEqual(len(str(original).encode("utf-8")), 120,
                                     "Owned fixture needs a qualified short original root")
            yield original, fallback, parent

    def invoke(self, original, fallback, *operation):
        return subprocess.run([str(self.binary), str(original), str(fallback), *operation],
                              input=b"q", capture_output=True, timeout=15)

    @contextmanager
    def held(self, original, fallback, *operation):
        child = subprocess.Popen([str(self.binary), str(original), str(fallback), *operation],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            yield child
        finally:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=10)

    def selected(self, result, original, fallback, expected):
        self.assertEqual((result.returncode, result.stderr), (0, b""))
        return self.selection(json.loads(result.stdout), original, fallback, expected)

    def selection(self, receipt, original, fallback, expected):
        self.assertEqual(receipt["location"], expected)
        target = original if expected == "original" else self.fallback.installation(fallback)
        self.assertTrue(Path(receipt["directory"]).samefile(target))
        self.assertTrue(Path(receipt["resourceDirectory"]).samefile(self.fallback.installation(fallback)))
        return target

    def seed(self, original, fallback, side, pending=False, stage="reserved"):
        result = self.invoke(original, fallback, ("stage-" if pending else "seed-") + side, metadata.record(stage))
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b'{"seeded":true}\n', b""))

    def refused(self, result, expected=None):
        self.assertEqual((result.returncode, result.stdout), (1, b""))
        allowed = [b"Invalid local storage\n", b"Local storage unavailable\n",
                   b"Invalid local installation state\n", b"Invalid local installation metadata\n",
                   b"Local installation storage unavailable\n", b"Local storage already in use\n",
                   b"Ambiguous local database installations\n",
                   b"Existing local database requires verified recovery\n"]
        if expected is None:
            self.assertIn(result.stderr, allowed)
        else:
            self.assertEqual(result.stderr, expected.encode() + b"\n")

    def test_two_vacant_roots_choose_the_qualified_original_without_initializing(self):
        for kind in ["short", "unicode"]:
            with self.subTest(kind=kind), self.scope(kind) as (original, fallback, _):
                self.selected(self.invoke(original, fallback), original, fallback, "original")
                for root in [original, self.fallback.installation(fallback)]:
                    self.assertEqual({p.name for p in root.iterdir()}, {"supervisor.lock"})

    def framework_parent(self, original, fallback):
        original.parent.mkdir()
        before = storage.acl(original.parent, "read")
        administrator_owned = before.startswith(b"O:BA")
        if administrator_owned:
            # An elevated fixture can default to the Administrators owner;
            # the measured ordinary application parent belongs to its user.
            self.refused(self.invoke(original, fallback, "app-parent"), "Invalid local storage")
            self.assertFalse(original.exists())
            self.assertEqual(storage.acl(original.parent, "read"), before)
        observed = json.loads(storage.acl(original.parent, "user-owner"))
        self.assertEqual(observed, {
            "ownerWasUser": not administrator_owned,
            "ownerWasAdministrators": administrator_owned,
            "ownerIsUser": True, "accessAndGroupUnchanged": True,
            "protectedBefore": False, "protectedAfter": False,
        })
        observed["administratorOwnerRefusedBeforeCreation"] = administrator_owned
        self.framework_parent_observations.append(observed)

    def test_framework_parent_keeps_inherited_security_and_webview_contents(self):
        with self.scope("unicode") as (original, fallback, _):
            self.framework_parent(original, fallback)
            webview = original.parent / "EBWebView"
            webview.mkdir()
            sentinel = webview / "synthetic-browser-state"
            sentinel.write_bytes(b"preserve browser state")
            before = storage.acl(original.parent, "read"), sentinel.stat().st_ino
            self.assertNotIn(b"D:P", before[0])
            # The old nested boundary must reproduce the actual startup refusal.
            self.refused(self.invoke(original, fallback), "Invalid local storage")
            self.assertFalse(original.exists())
            with self.held(original, fallback, "app-parent") as child:
                self.selection(json.loads(storage.response(child)), original, fallback, "original")
                self.assertIn(b"D:P", storage.acl(original, "read"))
                self.refused(self.invoke(original, fallback, "app-parent"), "Local storage already in use")
                self.refused(self.fallback.invoke(fallback), "Local storage already in use")
                with self.assertRaises(PermissionError):
                    original.parent.rename(original.parent.with_name("moved-app-parent"))
                output, error = child.communicate(b"q", timeout=10)
                self.assertEqual((child.returncode, output, error), (0, b"", b""))
            self.assertEqual((storage.acl(original.parent, "read"), sentinel.stat().st_ino), before)
            self.assertEqual(sentinel.read_bytes(), b"preserve browser state")
            self.assertEqual({p.name for p in original.iterdir()}, {"supervisor.lock"})

    def test_framework_parent_foreign_write_refuses_creation_without_acl_repair(self):
        with self.scope() as (original, fallback, _):
            self.framework_parent(original, fallback)
            storage.acl(original.parent, "grant-write")
            before = storage.acl(original.parent, "read")
            self.refused(self.invoke(original, fallback, "app-parent"), "Invalid local storage")
            self.assertFalse(original.exists())
            self.assertEqual(storage.acl(original.parent, "read"), before)

    def test_framework_parent_does_not_relax_database_or_fallback_leaf_security(self):
        for side in ["original", "fallback", "fallback-parent"]:
            with self.subTest(side=side), self.scope() as (original, fallback, _):
                self.framework_parent(original, fallback)
                self.selected(self.invoke(original, fallback, "app-parent"), original, fallback, "original")
                target = original if side == "original" else self.fallback.installation(fallback)
                if side == "fallback-parent":
                    target = target.parent
                storage.acl(target, "inherit")
                before = storage.acl(target, "read")
                self.refused(self.invoke(original, fallback, "app-parent"), "Invalid local storage")
                self.assertEqual(storage.acl(target, "read"), before)

    def test_long_or_unqualified_vacant_original_uses_the_private_fallback(self):
        for kind in ["long", "shell"]:
            with self.subTest(kind=kind), self.scope(kind) as (original, fallback, _):
                self.selected(self.invoke(original, fallback), original, fallback, "fallback")
                for root in [original, self.fallback.installation(fallback)]:
                    self.assertEqual({p.name for p in root.iterdir()}, {"supervisor.lock"})

    def test_recorded_original_is_preserved_through_every_committed_stage(self):
        with self.scope("unicode") as (original, fallback, _):
            for stage in metadata.STAGES:
                with self.subTest(stage=stage):
                    self.seed(original, fallback, "original", stage=stage)
                    record = original / "installation.json"
                    before = record.read_bytes(), record.stat().st_ino
                    self.selected(self.invoke(original, fallback), original, fallback, "original")
                    self.assertEqual((record.read_bytes(), record.stat().st_ino), before)
                    self.assertFalse((self.fallback.installation(fallback) / "installation.json").exists())

    def test_recorded_fallback_wins_even_when_original_is_now_qualified(self):
        for kind in ["short", "long"]:
            with self.subTest(kind=kind), self.scope(kind) as (original, fallback, _):
                self.seed(original, fallback, "fallback")
                root = self.fallback.installation(fallback)
                (root / "data").mkdir()
                sentinel = root / "data/synthetic-existing-data"
                sentinel.write_bytes(b"preserve recorded installation")
                before = (root / "installation.json").read_bytes(), sentinel.stat().st_ino
                self.selected(self.invoke(original, fallback), original, fallback, "fallback")
                self.assertEqual(((root / "installation.json").read_bytes(), sentinel.stat().st_ino), before)
                self.assertEqual(sentinel.read_bytes(), b"preserve recorded installation")
                self.assertFalse((original / "installation.json").exists())

    def test_two_recorded_roots_are_ambiguous_even_with_an_incompatible_original(self):
        for kind, pending in [("short", False), ("long", False), ("short", True)]:
            with self.subTest(kind=kind, pending=pending), self.scope(kind) as (original, fallback, _):
                for side in ["original", "fallback"]:
                    self.seed(original, fallback, side, pending=pending)
                roots = [original, self.fallback.installation(fallback)]
                filename = "installation.pending" if pending else "installation.json"
                before = [(r / filename).read_bytes() for r in roots]
                self.refused(self.invoke(original, fallback), "Ambiguous local database installations")
                self.assertEqual([(r / filename).read_bytes() for r in roots], before)

    def test_recorded_long_original_requires_recovery_and_is_never_relocated(self):
        with self.scope("long") as (original, fallback, _):
            self.seed(original, fallback, "original")
            (original / "data").mkdir()
            sentinel = original / "data/synthetic-existing-data"
            sentinel.write_bytes(b"do not relocate")
            before = (original / "installation.json").read_bytes(), sentinel.stat().st_ino
            self.refused(self.invoke(original, fallback), "Existing local database requires verified recovery")
            self.assertEqual(((original / "installation.json").read_bytes(), sentinel.stat().st_ino), before)
            self.assertEqual(sentinel.read_bytes(), b"do not relocate")
            self.assertFalse((self.fallback.installation(fallback) / "data").exists())

    def test_pending_first_and_next_reservations_are_recorded_without_recovery_writes(self):
        for side in ["original", "fallback"]:
            for predecessor in [False, True]:
                with self.subTest(side=side, predecessor=predecessor), self.scope() as (original, fallback, _):
                    if predecessor:
                        self.seed(original, fallback, side)
                    self.seed(original, fallback, side, pending=True,
                              stage="credentials-ready" if predecessor else "reserved")
                    root = original if side == "original" else self.fallback.installation(fallback)
                    pending = root / "installation.pending"
                    before = pending.read_bytes(), pending.stat().st_ino
                    self.selected(self.invoke(original, fallback), original, fallback, side)
                    self.assertEqual((pending.read_bytes(), pending.stat().st_ino), before)
                    self.assertEqual((root / "installation.json").exists(), predecessor)

    def test_unknown_contents_and_invalid_records_in_either_root_never_mean_vacant(self):
        for side in ["original", "fallback"]:
            for kind in ["unknown", "empty-data", "malformed", "oversized", "invalid-pending"]:
                with self.subTest(side=side, kind=kind), self.scope() as (original, fallback, _):
                    self.selected(self.invoke(original, fallback), original, fallback, "original")
                    root = original if side == "original" else self.fallback.installation(fallback)
                    if kind in ["malformed", "oversized", "invalid-pending"]:
                        self.seed(original, fallback, side, pending=kind == "invalid-pending")
                        path = root / ("installation.pending" if kind == "invalid-pending" else "installation.json")
                        path.write_bytes(b"x" * 10000 if kind == "oversized" else b"{}")
                    elif kind == "empty-data":
                        path = root / "data"; path.mkdir()
                    else:
                        path = root / "unknown-content"; path.write_bytes(b"preserved unknown content")
                    before = path.stat().st_ino, path.read_bytes() if path.is_file() else None
                    self.refused(self.invoke(original, fallback))
                    self.assertEqual((path.stat().st_ino, path.read_bytes() if path.is_file() else None), before)

    def test_both_locks_and_ancestors_remain_held_and_survive_owner_crash(self):
        with self.scope() as (original, fallback, _):
            with self.held(original, fallback) as child:
                self.selection(json.loads(storage.response(child)), original, fallback, "original")
                self.refused(self.invoke(original, fallback), "Local storage already in use")
                other = subprocess.run([str(self.fallback.binary), str(original), "existing"],
                                       input=b"q", capture_output=True, timeout=10)
                self.refused(other, "Local storage already in use")
                self.refused(self.fallback.invoke(fallback), "Local storage already in use")
                roots = [original, self.fallback.installation(fallback)]
                before = [(r / "supervisor.lock").stat().st_ino for r in roots]
                for root in roots:
                    for path in [root, root.parent]:
                        with self.assertRaises(PermissionError):
                            path.rename(path.with_name(path.name + "-moved"))
                child.kill(); child.communicate(timeout=10)
            self.selected(self.invoke(original, fallback), original, fallback, "original")
            self.assertEqual([(r / "supervisor.lock").stat().st_ino for r in roots], before)

    def test_unsafe_ownership_in_either_root_refuses_selection_without_acl_repair(self):
        for side in ["original", "fallback"]:
            with self.subTest(side=side), self.scope() as (original, fallback, _):
                self.selected(self.invoke(original, fallback), original, fallback, "original")
                root = original if side == "original" else self.fallback.installation(fallback)
                storage.acl(root, "grant-write")
                before = storage.acl(root, "read")
                self.refused(self.invoke(original, fallback))
                self.assertEqual(storage.acl(root, "read"), before)
                storage.acl(root, "private")
                self.selected(self.invoke(original, fallback), original, fallback, "original")

    def test_original_creation_denial_is_not_permission_to_select_fallback(self):
        with self.scope() as (original, fallback, parent):
            storage.acl(parent, "deny-create")
            before = storage.acl(parent, "read")
            try:
                self.refused(self.invoke(original, fallback))
                self.assertFalse(original.exists())
                self.assertEqual(storage.acl(parent, "read"), before)
            finally:
                storage.acl(parent, "private")
            self.selected(self.invoke(original, fallback), original, fallback, "original")

    def test_invalid_original_syntax_is_rejected_before_fallback_creation(self):
        with self.scope() as (_, fallback, _):
            for original in ["relative", "Q:", "Q:\\Data\\.."]:
                self.refused(self.invoke(original, fallback), "Invalid local storage")
                self.assertFalse(self.fallback.installation(fallback).exists())

    def test_unique_writer_publishes_each_stage_with_data_and_both_roots_pinned(self):
        for kind, side in [("unicode", "original"), ("long", "fallback")]:
            with self.subTest(side=side), self.scope(kind) as (original, fallback, _):
                for index, stage in enumerate(metadata.STAGES):
                    value = metadata.record(stage)
                    with self.held(original, fallback, "writer-write", value) as child:
                        receipt = json.loads(storage.response(child))
                        root = self.selection(receipt, original, fallback, side)
                        self.assertTrue(receipt["writer"])
                        self.assertEqual(receipt["dataPinned"], index > 0)
                        self.assertEqual((root / "installation.json").read_bytes(), value.encode())
                        self.assertFalse((root / "installation.pending").exists())
                        self.refused(self.invoke(original, fallback), "Local storage already in use")
                        self.refused(self.fallback.invoke(fallback), "Local storage already in use")
                        if index:
                            data = root / "data"
                            with self.assertRaises(PermissionError): data.rename(root / "moved-data")
                        output, error = child.communicate(b"q", timeout=10)
                        self.assertEqual((child.returncode, output, error), (0, b"", b""))
                self.selected(self.invoke(original, fallback), original, fallback, side)
                self.assertEqual((root / "installation.json").read_bytes(), metadata.record("ready").encode())

    def test_unique_writer_recovers_exact_initial_and_next_records_after_owner_crash(self):
        for kind, side in [("unicode", "original"), ("long", "fallback")]:
            with self.subTest(side=side), self.scope(kind) as (original, fallback, _):
                for index, stage in enumerate(metadata.STAGES[:2]):
                    value = metadata.record(stage)
                    with self.held(original, fallback, "writer-stage", value) as child:
                        receipt = json.loads(storage.response(child))
                        root = self.selection(receipt, original, fallback, side)
                        self.assertTrue(receipt["writer"])
                        self.assertEqual(receipt["dataPinned"], index > 0)
                        self.assertEqual((root / "installation.pending").read_bytes(), value.encode())
                        self.refused(self.invoke(original, fallback), "Local storage already in use")
                        output, error = child.communicate(b"x", timeout=10)
                        self.assertEqual((child.returncode, output, error), (91, b"", b""))
                    self.assertEqual((root / "installation.json").exists(), index > 0)
                    if index:
                        self.assertEqual((root / "installation.json").read_bytes(), metadata.record().encode())
                    self.refused(self.invoke(original, fallback, "writer-write", value), "Local installation write interrupted")
                    wrong = metadata.record(stage, installation="019eea3b-04f0-7000-8000-000000000004")
                    self.refused(self.invoke(original, fallback, "writer-recover", wrong))
                    self.assertEqual((root / "installation.pending").read_bytes(), value.encode())
                    self.selected(self.invoke(original, fallback, "writer-recover", value), original, fallback, side)
                    self.assertFalse((root / "installation.pending").exists())
                    self.assertEqual((root / "installation.json").read_bytes(), value.encode())

    def test_unique_writer_preserves_colliding_initial_and_committed_records(self):
        for kind, side in [("unicode", "original"), ("long", "fallback")]:
            for predecessor in [False, True]:
                with self.subTest(side=side, predecessor=predecessor), self.scope(kind) as (original, fallback, _):
                    if predecessor:
                        self.selected(self.invoke(original, fallback, "writer-write", metadata.record()), original, fallback, side)
                    expected = metadata.record("credentials-ready" if predecessor else "reserved")
                    with self.held(original, fallback, "writer-stage", expected) as child:
                        receipt = json.loads(storage.response(child))
                        root = self.selection(receipt, original, fallback, side)
                        self.assertEqual(receipt["dataPinned"], predecessor)
                        pending, committed = root / "installation.pending", root / "installation.json"
                        self.assertEqual(pending.read_bytes(), expected.encode())
                        committed.write_bytes(metadata.record(installation="019eea3b-04f0-7000-8000-000000000004").encode())
                        if not predecessor:
                            storage.powershell(r"""
$ErrorActionPreference = 'Stop'
$v = [Console]::In.ReadToEnd() | ConvertFrom-Json
$sections = [System.Security.AccessControl.AccessControlSections]'Access,Owner'
$source = [IO.File]::GetAccessControl($v.source, $sections)
$expected = $source.GetSecurityDescriptorSddlForm($sections)
$a = New-Object System.Security.AccessControl.FileSecurity
$a.SetSecurityDescriptorSddlForm($expected, $sections)
[IO.File]::SetAccessControl($v.destination, $a)
$actual = [IO.File]::GetAccessControl($v.destination, $sections).GetSecurityDescriptorSddlForm($sections)
function Comparable-Security($text) {
    $descriptor = New-Object System.Security.AccessControl.RawSecurityDescriptor($text)
    $protected = [System.Security.AccessControl.ControlFlags]::DiscretionaryAclProtected
    if (($descriptor.ControlFlags -band $protected) -eq 0) { return 'unprotected' }
    # Windows may record automatic-inheritance processing while retaining a
    # protected DACL and the exact same explicit ACEs. Preserve every other bit.
    $history = [System.Security.AccessControl.ControlFlags]::DiscretionaryAclAutoInherited
    $descriptor.SetFlags($descriptor.ControlFlags -band (-bnot $history))
    $bytes = New-Object byte[] $descriptor.BinaryLength
    $descriptor.GetBinaryForm($bytes, 0)
    return [Convert]::ToBase64String($bytes)
}
$required = Comparable-Security $expected
if ($required -eq 'unprotected' -or (Comparable-Security $actual) -ne $required) {
    throw 'Collision file security differs'
}
$changed = New-Object System.Security.AccessControl.RawSecurityDescriptor($actual)
$changed.SetFlags($changed.ControlFlags -band (-bnot [System.Security.AccessControl.ControlFlags]::DiscretionaryAclProtected))
if ((Comparable-Security ($changed.GetSddlForm($sections))) -eq $required) { throw 'Unprotected descriptor accepted' }
$changed = New-Object System.Security.AccessControl.RawSecurityDescriptor($actual)
$changed.Owner = New-Object System.Security.Principal.SecurityIdentifier('S-1-1-0')
if ((Comparable-Security ($changed.GetSddlForm($sections))) -eq $required) { throw 'Foreign owner accepted' }
if ((Comparable-Security ($actual + '(A;;FA;;;WD)')) -eq $required) { throw 'Foreign grant accepted' }
""", {"source": str(pending), "destination": str(committed)})
                        before = committed.read_bytes(), pending.read_bytes(), committed.stat().st_ino, pending.stat().st_ino
                        output, error = child.communicate(b"f", timeout=10)
                        self.assertEqual((child.returncode, output, error), (1, b"", b"Invalid local installation state\n"))
                        self.assertEqual((committed.read_bytes(), pending.read_bytes(), committed.stat().st_ino, pending.stat().st_ino), before)

    @classmethod
    def verify_cleanup(cls):
        if any(p.exists() or p.is_symlink() for p in cls.original_scopes):
            raise AssertionError("Owned original storage fixture remains")
        return {"originalScopes": len(cls.original_scopes), "originalScopesAbsent": True,
                "fallback": resources.fallback.WindowsFallbackTests.verify_cleanup(),
                "frameworkParentObservations": cls.framework_parent_observations}


class SelectedInitializationTests(resources.PreparedInitializationTests):
    original_kind = "unicode"

    def complete_root(self, parent):
        return self.selected_root

    @contextmanager
    def scope(self):
        self.location_case = WindowsLocationTests()
        self.resource_case = resources.WindowsResourcePreparationTests()
        with self.location_case.scope(self.original_kind) as (original, fallback, owned), self.resource_case.source(long=True) as source, ExitStack() as holders:
            self.original_root, self.resource_parent = original, fallback
            self.expected_location = "fallback" if self.original_kind == "long" else "original"
            self.location_case.seed(original, fallback, self.expected_location)
            self.selected_root = original if self.expected_location == "original" else self.location_case.fallback.installation(fallback)
            self.source_resources = source
            self.resources = self.resource_case.generation(fallback)
            self.owned.add(owned)
            self.holders = holders
            self.retained = []
            try:
                yield owned
            finally:
                for child in reversed(self.retained):
                    if child.poll() is None:
                        output, error = child.communicate(b"q", timeout=10)
                        self.assertEqual((child.returncode, output, error), (0, b"", b""))

    @contextmanager
    def initialize(self, root, secret, digest=None):
        with self.launch(["initialize-selected", self.source_resources, digest or OPTIONS.manifest_sha256,
                          root, self.original_root, self.resource_parent], secret) as child:
            self.assertEqual(resources.response(child), {"resourcesPrepared": True})
            self.location_case.refused(self.location_case.invoke(self.original_root, self.resource_parent), "Local storage already in use")
            yield child
        if child.returncode == 0:
            resource_owner = self.holders.enter_context(self.resource_case.launch(self.resource_parent, self.source_resources))
            self.assertTrue(resources.response(resource_owner)["prepared"])
            self.retained.append(resource_owner)
            self.resource_case.verify(self.resources)

    def retain_server_storage(self, root):
        self.assertTrue(root.samefile(self.selected_root))
        location_owner = self.holders.enter_context(self.location_case.held(self.original_root, self.resource_parent))
        self.location_case.selection(json.loads(storage.response(location_owner)), self.original_root, self.resource_parent, self.expected_location)
        self.retained.append(location_owner)


class FallbackSelectedInitializationTests(SelectedInitializationTests):
    original_kind = "long"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS = parser.parse_args()
    resources.OPTIONS = OPTIONS
    resources.WindowsResourcePreparationTests.setUpClass()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(WindowsLocationTests)
    method = "test_pinned_full_initialization_authentication_and_supported_shutdown"
    suite.addTest(SelectedInitializationTests(method))
    suite.addTest(FallbackSelectedInitializationTests(method))
    result = storage.NativeTestRunner(verbosity=2).run(suite)
    receipt = WindowsLocationTests.verify_cleanup() if hasattr(WindowsLocationTests, "original_scopes") else {"setupIncomplete": True}
    receipt["tests"] = result.counts()
    receipt["resources"] = resources.WindowsResourcePreparationTests.verify_cleanup()
    receipt["originalInitialization"] = SelectedInitializationTests.verify_cleanup() if hasattr(SelectedInitializationTests, "owned") else {"setupIncomplete": True}
    receipt["fallbackInitialization"] = FallbackSelectedInitializationTests.verify_cleanup() if hasattr(FallbackSelectedInitializationTests, "owned") else {"setupIncomplete": True}
    destination = ROOT / ".local/database-resource-command-location-scopes.log"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(receipt) + "\n", encoding="utf-8")
    raise SystemExit(0 if result.wasSuccessful() else 1)
