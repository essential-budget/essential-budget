"""Opt-in production resource preparation on a disposable Windows host."""
from contextlib import contextmanager, ExitStack
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import threading
import unittest
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fallback = load("resource_fallback", "check-windows-fallback.py")
data = load("resource_data", "check-windows-data-directory.py")
password = load("resource_password", "check-windows-password.py")
storage = fallback.storage


def response(child):
    result = queue.Queue()
    reader = threading.Thread(target=lambda: result.put(child.stdout.readline()), daemon=True)
    reader.start()
    try:
        line = result.get(timeout=120)
    except queue.Empty:
        raise AssertionError("Native resource checkpoint deadline exceeded") from None
    reader.join(timeout=1)
    if not line:
        _, error = child.communicate(timeout=10)
        raise AssertionError("Native resource response missing: " + str(child.returncode) + " " + error.decode(errors="replace"))
    return json.loads(line)


class WindowsResourcePreparationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt" or OPTIONS.resources is None or not OPTIONS.manifest_sha256:
            raise RuntimeError("Actual Windows and pinned resources are required")
        # Preserve normal traversal and PostgreSQL execution privileges while
        # independently disabling both filesystem ACL bypass privileges.
        storage.disable_fixture_privileges = data.disable_backup_restore_privileges
        fallback.WindowsFallbackTests.setUpClass()
        cls.fixture = fallback.WindowsFallbackTests()
        names = ["essential-budget-resource-preparation-probe", "essential-budget-resources"]
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe,resource-tools",
            *[part for name in names for part in ["--bin", name]], "--message-format=json",
        ], cwd=ROOT, capture_output=True, text=True, check=True, timeout=300)
        cls.binaries = {v["target"]["name"]: Path(v["executable"]) for v in map(json.loads, build.stdout.splitlines())
                        if v.get("reason") == "compiler-artifact" and v.get("executable")}
        if set(cls.binaries) != set(names):
            raise AssertionError("Resource fixture binaries are ambiguous")
        cls.binary = cls.binaries[names[0]]
        cls.resources = OPTIONS.resources.resolve(strict=True)
        cls.owned_sources = set()
        cls.observations = []
        result = subprocess.run([str(cls.binaries[names[1]]), "verify", "x86_64-pc-windows-msvc",
                                 str(cls.resources), OPTIONS.manifest_sha256], capture_output=True, check=True, timeout=120)
        if json.loads(result.stdout)["files"] != 711:
            raise AssertionError("Pinned resource inventory changed")
        cls.manifest = json.loads((cls.resources / "manifest.json").read_text(encoding="utf-8"))
        cls.first = cls.manifest["files"][0]["path"]

    @contextmanager
    def scope(self):
        with self.fixture.scope() as parent:
            yield parent

    def installation(self, parent):
        return self.fixture.installation(parent)

    def account(self, parent):
        return self.installation(parent).parent

    def generation(self, parent):
        return self.account(parent) / ("pg-" + OPTIONS.manifest_sha256)

    def journal(self, parent, pending=False):
        return self.account(parent) / ("resource-stage.pending" if pending else "resource-stage.json")

    def stage(self, parent):
        record = json.loads(self.journal(parent).read_text())
        return self.account(parent) / ("resource-stage-" + record["stage"])

    @contextmanager
    def source(self, long=False):
        with storage.fixture() as parent:
            self.owned_sources.add(parent)
            root = Path("\\\\?\\" + str(parent))
            if long:
                for _ in range(8):
                    root = root / ("source ñ " + "a" * 27)
                    root.mkdir()
            root = root / "resources"
            shutil.copytree(self.resources, root)
            if long:
                self.assertGreater(len(str(root)), 300)
            yield root

    @contextmanager
    def launch(self, parent, source=None, pause="none", count=0, digest=None):
        child = subprocess.Popen([str(self.binary), str(source or self.resources), digest or OPTIONS.manifest_sha256,
                                  str(parent), pause, str(count)], stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            yield child
        finally:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=10)

    def invoke(self, parent, source=None, digest=None):
        with self.launch(parent, source, digest=digest) as child:
            output, error = child.communicate(b"q", timeout=180)
            return child.returncode, output, error

    def prepared(self, parent, source=None):
        code, output, error = self.invoke(parent, source)
        self.assertEqual((code, error), (0, b""))
        receipt = json.loads(output)
        self.assertEqual(set(receipt), {"prepared", "root", "installationLeaseReleased"})
        self.assertTrue(receipt["prepared"] and receipt["installationLeaseReleased"])
        self.assertTrue(Path(receipt["root"]).samefile(self.generation(parent)))
        self.assertFalse(self.journal(parent).exists())
        self.assertFalse(self.journal(parent, pending=True).exists())
        self.assertFalse(list(self.account(parent).glob("resource-stage-*")))
        return receipt

    def refused(self, result):
        code, output, error = result
        self.assertEqual((code, output), (1, b""))
        self.assertIn(error, [b"Invalid Windows resource staging\n", b"Windows resource preparation unavailable\n",
                              b"Invalid database resources\n", b"Invalid local storage\n", b"Local storage unavailable\n"])

    def crash(self, parent, pause, count=0):
        with self.launch(parent, pause=pause, count=count) as child:
            self.assertEqual(response(child), {"checkpoint": pause, "count": count})
            child.kill(); child.communicate(timeout=10)
            self.assertNotEqual(child.returncode, 0)

    def verify(self, root):
        result = subprocess.run([str(self.binaries["essential-budget-resources"]), "verify", "x86_64-pc-windows-msvc",
                                 str(root), OPTIONS.manifest_sha256], capture_output=True, check=True, timeout=120)
        receipt = json.loads(result.stdout)
        self.assertTrue(receipt["verified"]); self.assertEqual(receipt["files"], 711)
        return receipt

    def test_long_unicode_source_becomes_an_exact_short_private_generation(self):
        with self.source(long=True) as source, self.scope() as parent:
            self.prepared(parent, source)
            destination = self.generation(parent)
            self.assertTrue(str(destination).isascii())
            self.assertEqual(self.verify(source), self.verify(destination))
            self.fixture.assert_private(destination)
            self.assertEqual(hashlib.sha256((destination / "manifest.json").read_bytes()).hexdigest(), OPTIONS.manifest_sha256)
            self.assertEqual(sorted(p.name for p in self.installation(parent).iterdir()), ["supervisor.lock"])
            self.observations.append({"longUnicodeSource": True, "verifiedFiles": 711, "privateAsciiGeneration": True, "databaseUntouched": True})

    def test_generation_pins_survive_installation_lock_release_and_reopening(self):
        with self.scope() as parent, self.launch(parent) as child:
            ready = response(child); self.assertTrue(ready["prepared"] and ready["installationLeaseReleased"])
            root = self.generation(parent); binary = root / "bin/initdb.exe"
            self.fixture.assert_success(self.fixture.invoke(parent), self.installation(parent))
            for path in [self.account(parent), root, root / "bin", binary]:
                with self.assertRaises(PermissionError): path.rename(path.with_name(path.name + "-moved"))
            with self.assertRaises(PermissionError): binary.write_bytes(b"untrusted replacement")
            with self.assertRaises(PermissionError): binary.unlink()
            before = (root.stat().st_ino, binary.stat().st_ino, binary.read_bytes())
            self.prepared(parent, root / "missing-source")
            self.assertEqual((root.stat().st_ino, binary.stat().st_ino, binary.read_bytes()), before)
            output, error = child.communicate(b"q", timeout=10)
            self.assertEqual((child.returncode, output, error), (0, b"", b""))

    def test_source_files_and_ancestors_are_pinned_before_copying(self):
        with self.source() as source, self.scope() as parent, self.launch(parent, source, "bound") as child:
            self.assertEqual(response(child), {"checkpoint": "bound", "count": 0})
            file = source / "bin/initdb.exe"
            with self.assertRaises(PermissionError): file.write_bytes(b"changed")
            with self.assertRaises(PermissionError): file.unlink()
            with self.assertRaises(PermissionError): source.rename(source.with_name("moved"))
            child.stdin.write(b"p"); child.stdin.flush()
            self.assertTrue(response(child)["prepared"])
            output, error = child.communicate(b"q", timeout=10)
            self.assertEqual((child.returncode, output, error), (0, b"", b""))

    def test_each_durable_interruption_resumes_without_replacing_identity(self):
        checkpoints = [("record-pending", 0), ("reserved", 0), ("empty", 0), ("record-pending", 1),
                       ("bound", 0), ("file", 1), ("verified", 712), ("published", 712)]
        for checkpoint, count in checkpoints:
            with self.subTest(checkpoint=checkpoint, count=count), self.scope() as parent:
                self.crash(parent, checkpoint, count)
                committed = self.journal(parent)
                pending = self.journal(parent, True)
                record = json.loads((pending if pending.exists() else committed).read_text())
                prior = record["directory"]
                self.prepared(parent)
                if prior is not None:
                    # Windows stat exposes the same combined native file index.
                    self.assertEqual(self.generation(parent).stat().st_ino, (prior[1] << 32) | prior[2])
                self.verify(self.generation(parent))
        self.observations.append({"durableInterruptionPoints": len(checkpoints), "allResumed": True, "boundIdentityPreserved": True})

    def test_cancellation_keeps_only_bound_partial_resources_and_can_resume(self):
        with self.scope() as parent, self.launch(parent, pause="file", count=1) as child:
            self.assertEqual(response(child), {"checkpoint": "file", "count": 1})
            output, error = child.communicate(b"c", timeout=10)
            self.assertEqual((child.returncode, output, error), (1, b"", b"Windows resource preparation cancelled\n"))
            record = json.loads(self.journal(parent).read_text()); self.assertIsNotNone(record["directory"])
            self.assertFalse(self.generation(parent).exists())
            self.prepared(parent)

    def test_known_partial_file_is_repaired_only_inside_the_bound_stage(self):
        with self.scope() as parent:
            self.crash(parent, "file", 1)
            stage = self.stage(parent); first = stage / self.first
            identity = stage.stat().st_ino; first.write_bytes(b"interrupted synthetic resource copy")
            self.prepared(parent)
            self.assertEqual(self.generation(parent).stat().st_ino, identity)
            self.assertEqual((self.generation(parent) / self.first).read_bytes(), (self.resources / self.first).read_bytes())

    def test_nonempty_unbound_stage_is_preserved_without_adoption(self):
        with self.scope() as parent:
            self.crash(parent, "empty")
            stage = self.stage(parent); sentinel = stage / "server_license.txt"
            sentinel.write_bytes(b"unowned synthetic contents"); storage.acl(sentinel, "private")
            record = self.journal(parent).read_bytes()
            self.refused(self.invoke(parent))
            self.assertEqual(sentinel.read_bytes(), b"unowned synthetic contents")
            self.assertEqual(self.journal(parent).read_bytes(), record)
            self.assertFalse(self.generation(parent).exists())

    def test_changed_bound_identity_and_reparse_substitution_are_refused(self):
        for reparse in [False, True]:
            with self.subTest(reparse=reparse), self.scope() as parent:
                self.crash(parent, "bound"); stage = self.stage(parent); original = stage.with_name(stage.name + "-original")
                stage.rename(original)
                target = parent / "outside-target"; target.mkdir(); sentinel = target / "synthetic-data"; sentinel.write_bytes(b"retained")
                if reparse:
                    result = subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(stage), str(target)], capture_output=True, timeout=15)
                    self.assertEqual(result.returncode, 0)
                else:
                    stage.mkdir(); storage.acl(stage, "private")
                    self.assertNotEqual(stage.stat().st_ino, original.stat().st_ino)
                record = self.journal(parent).read_bytes()
                self.refused(self.invoke(parent))
                self.assertEqual(sentinel.read_bytes(), b"retained")
                self.assertEqual(self.journal(parent).read_bytes(), record)
                self.assertFalse(self.generation(parent).exists())
                self.assertEqual(list(original.iterdir()), [])

    def test_unknown_bound_contents_are_preserved_without_resource_cleanup(self):
        with self.scope() as parent:
            self.crash(parent, "file", 1)
            stage = self.stage(parent); sentinel = stage / "unexpected-synthetic-data"
            sentinel.write_bytes(b"retained unknown contents")
            first = (stage / self.first).read_bytes(); record = self.journal(parent).read_bytes()
            self.refused(self.invoke(parent))
            self.assertEqual(sentinel.read_bytes(), b"retained unknown contents")
            self.assertEqual((stage / self.first).read_bytes(), first)
            self.assertEqual(self.journal(parent).read_bytes(), record)

    def test_unsafe_stage_file_and_record_permissions_are_never_repaired(self):
        for kind in ["stage", "file", "journal", "pending"]:
            with self.subTest(kind=kind), self.scope() as parent:
                self.crash(parent, "record-pending" if kind == "pending" else "file", 0 if kind == "pending" else 1)
                if kind == "pending": path = self.journal(parent, True)
                elif kind == "journal": path = self.journal(parent)
                else: path = self.stage(parent) / self.first if kind == "file" else self.stage(parent)
                storage.acl(path, "grant-read"); before = storage.acl(path, "read")
                self.refused(self.invoke(parent))
                self.assertEqual(storage.acl(path, "read"), before)
                self.assertFalse(self.generation(parent).exists())

    def test_source_tampering_is_refused_before_a_copy_intent(self):
        for kind in ["modified", "missing", "unexpected", "hardlink", "anchor"]:
            with self.subTest(kind=kind), self.source() as source, self.scope() as parent:
                path = source / "server_license.txt"
                if kind == "modified": path.write_bytes(b"modified")
                elif kind == "missing": path.unlink()
                elif kind == "unexpected": (source / "unexpected").write_bytes(b"retained")
                elif kind == "hardlink": os.link(path, source.parent / "retained-hardlink")
                result = self.invoke(parent, source, "0" * 64 if kind == "anchor" else None)
                self.refused(result)
                self.assertFalse(self.journal(parent).exists())
                self.assertFalse(self.journal(parent, True).exists())
                self.assertFalse(list(self.account(parent).glob("resource-stage-*")))

    def test_existing_generation_tampering_never_triggers_replacement(self):
        for kind in ["modified", "missing", "unexpected", "permissions", "hardlink"]:
            with self.subTest(kind=kind), self.scope() as parent:
                self.prepared(parent); root = self.generation(parent); identity = root.stat().st_ino
                path = root / "server_license.txt"
                if kind == "modified": path.write_bytes(b"retained modified contents")
                elif kind == "missing": path.unlink()
                elif kind == "unexpected": (root / "unknown").write_bytes(b"retained unknown contents")
                elif kind == "permissions": storage.acl(path, "grant-read")
                else: os.link(path, parent / "retained-resource-hardlink")
                self.refused(self.invoke(parent))
                self.assertEqual(root.stat().st_ino, identity)
                self.assertFalse(self.journal(parent).exists())
                if kind == "modified": self.assertEqual(path.read_bytes(), b"retained modified contents")
                if kind == "missing": self.assertFalse(path.exists())
                if kind == "unexpected": self.assertEqual((root / "unknown").read_bytes(), b"retained unknown contents")
                if kind == "hardlink": self.assertEqual(path.stat().st_nlink, 2)

    def test_publication_collision_preserves_both_directories(self):
        with self.scope() as parent, self.launch(parent, pause="verified", count=712) as child:
            self.assertEqual(response(child), {"checkpoint": "verified", "count": 712})
            stage = self.stage(parent); root = self.generation(parent); root.mkdir(); storage.acl(root, "private")
            sentinel = root / "retained-synthetic-generation"; sentinel.write_bytes(b"never replace")
            record = self.journal(parent).read_bytes(); identity = stage.stat().st_ino
            output, error = child.communicate(b"p", timeout=30)
            self.assertEqual((child.returncode, output, error), (1, b"", b"Windows resource preparation unavailable\n"))
            self.assertEqual(sentinel.read_bytes(), b"never replace")
            self.assertEqual(stage.stat().st_ino, identity)
            self.assertEqual(self.journal(parent).read_bytes(), record)

    def test_malformed_or_foreign_records_are_preserved(self):
        for kind in ["partial", "duplicate", "oversize", "foreign"]:
            with self.subTest(kind=kind), self.scope() as parent:
                self.crash(parent, "reserved"); path = self.journal(parent); original = path.read_bytes()
                if kind == "partial": changed = original[:20]
                elif kind == "duplicate": changed = b'{"format":1,' + original[1:]
                elif kind == "oversize": changed = b" " * 1025
                else: changed = original.replace(OPTIONS.manifest_sha256.encode(), b"0" * 64)
                self.assertNotEqual(changed, original); path.write_bytes(changed)
                self.refused(self.invoke(parent))
                self.assertEqual(path.read_bytes(), changed)
                self.assertFalse(self.generation(parent).exists())

    @classmethod
    def verify_cleanup(cls):
        if any(path.exists() for path in cls.owned_sources):
            raise AssertionError("Owned resource source fixture remains")
        return {"sourceScopes": len(cls.owned_sources), "sourcesAbsent": True,
                "fallback": fallback.WindowsFallbackTests.verify_cleanup(), "observations": cls.observations}


class PreparedInitializationTests(password.WindowsPasswordTests):
    @classmethod
    def setUpClass(cls):
        password.OPTIONS = SimpleNamespace(resources=OPTIONS.resources, manifest_sha256=OPTIONS.manifest_sha256)
        super().setUpClass()

    def complete_root(self, parent):
        return parent / "database"

    @contextmanager
    def scope(self):
        self.resource_case = WindowsResourcePreparationTests()
        with self.resource_case.source(long=True) as source, self.resource_case.scope() as parent, ExitStack() as holders:
            selected = parent / "s p"
            created = self.resource_case.fixture.invoke(selected / "scope", "fallback-nested")
            self.resource_case.fixture.assert_success(created, selected / "scope")
            self.source_resources = source
            self.resource_parent = selected
            self.resources = self.resource_case.generation(selected)
            self.assertIn("s p", str(self.resources))
            self.holders = holders
            self.resource_holders = []
            account = self.resource_case.account(selected)
            self.owned.add(account)
            try:
                yield account
            finally:
                for holder in self.resource_holders:
                    if holder.poll() is None:
                        output, error = holder.communicate(b"q", timeout=10)
                        self.assertEqual((holder.returncode, output, error), (0, b"", b""))

    @contextmanager
    def initialize(self, root, secret, digest=None):
        with self.launch(["initialize-prepared", self.source_resources, digest or OPTIONS.manifest_sha256, root, self.resource_parent], secret) as child:
            # Resource copying has its own bounded fixture checkpoint. The reused
            # initialization-start deadline and all native assertions stay intact.
            self.assertEqual(response(child), {"resourcesPrepared": True})
            yield child
        if child.returncode == 0:
            # Retain production resource pins through the reused native server,
            # authenticated client and supported-shutdown assertions as well.
            holder = self.holders.enter_context(self.resource_case.launch(self.resource_parent, self.source_resources))
            self.assertTrue(response(holder)["prepared"])
            self.resource_holders.append(holder)
            self.resource_case.verify(self.resources)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS = parser.parse_args()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(WindowsResourcePreparationTests)
    suite.addTest(PreparedInitializationTests("test_pinned_full_initialization_authentication_and_supported_shutdown"))
    result = storage.NativeTestRunner(verbosity=2).run(suite)
    receipt = (WindowsResourcePreparationTests.verify_cleanup()
               if hasattr(WindowsResourcePreparationTests, "owned_sources") and hasattr(fallback.WindowsFallbackTests, "scopes")
               else {"setupIncomplete": True})
    receipt["initialization"] = (PreparedInitializationTests.verify_cleanup()
                                 if hasattr(PreparedInitializationTests, "owned") else {"setupIncomplete": True})
    receipt["tests"] = result.counts()
    destination = ROOT / ".local/database-resource-command-resource-preparation-scopes.log"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(receipt) + "\n", encoding="utf-8")
    raise SystemExit(0 if result.wasSuccessful() else 1)
