"""Opt-in verified libpq loader checks in owned native child processes."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None


class LocalLibraryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if OPTIONS.resources is None or not OPTIONS.target or not OPTIONS.manifest_sha256:
            raise RuntimeError("Verified resource path, target and trusted manifest digest are required")
        source = OPTIONS.resources.resolve(strict=True)
        if hashlib.sha256((source / "manifest.json").read_bytes()).hexdigest() != OPTIONS.manifest_sha256:
            raise RuntimeError("Fixture source manifest differs from the supplied trust anchor")
        local = ROOT / ".local"
        local.mkdir(exist_ok=True)
        cls.temporary = tempfile.TemporaryDirectory(prefix="library-fixture-", dir=local)
        cls.root = Path(cls.temporary.name).resolve()
        cls.addClassCleanup(cls.cleanup)
        cls.resources = cls.root / "biblioteca espa\u00f1ola \u6570\u636e"
        shutil.copytree(source, cls.resources)
        cls.decoys = cls.root / "unrelated libraries"
        cls.decoys.mkdir()
        cls.incomplete = cls.root / "incomplete"
        cls.incomplete.mkdir()
        if os.name == "nt":
            cls.library_name = "bin/libpq.dll"
            for library in (cls.resources / "bin").glob("*.dll"):
                shutil.copyfile(library, cls.decoys / library.name)
            shutil.copyfile(cls.resources / cls.library_name, cls.incomplete / "libpq.dll")
        else:
            cls.library_name = "lib/libpq.5.dylib" if OPTIONS.target.endswith("apple-darwin") else "lib/libpq.so.5"
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
            "--bin", "essential-budget-local-probe", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        records = [json.loads(line) for line in build.stdout.splitlines()]
        binaries = [Path(record["executable"]) for record in records
                    if record.get("reason") == "compiler-artifact" and record.get("executable")
                    and record.get("target", {}).get("name") == "essential-budget-local-probe"]
        if len(binaries) != 1:
            raise AssertionError("Native library fixture executable is ambiguous")
        cls.binary = binaries[0]

    @classmethod
    def cleanup(cls):
        cls.temporary.cleanup()
        if os.path.lexists(cls.root):
            raise AssertionError("Owned library fixture remains")
        print("Owned library fixtures removed", flush=True)

    def invoke(self, operation="version", *, digest=None, extra=(), cwd=None, path=None):
        environment = {name: value for name, value in os.environ.items() if not name.upper().startswith("PG")}
        if path is not None:
            environment["PATH"] = path
        return subprocess.run([
            str(self.binary), "library", OPTIONS.target, str(self.resources),
            digest or OPTIONS.manifest_sha256, operation, *map(str, extra),
        ], cwd=cwd or self.root, env=environment, capture_output=True, timeout=30)

    def accepted(self, result, expected):
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), expected)

    def test_actual_pinned_version_loads_from_unicode_resources(self):
        self.accepted(self.invoke(), {"version": 170011})

    def test_second_owner_remains_usable_after_first_owner_drops(self):
        self.accepted(self.invoke("lifetime"), {"retained": True})

    def test_missing_export_is_refused_without_invalidating_the_library(self):
        self.accepted(self.invoke("missing-symbol"), {"missingRefused": True, "usable": True})

    def test_untrusted_manifest_digest_is_refused_before_loading(self):
        result = self.invoke(digest="0" * 64)
        self.assertEqual((result.returncode, result.stdout, result.stderr),
                         (1, b"", b"Invalid database resources\n"))

    def test_modified_library_is_refused_before_loading(self):
        library = self.resources / self.library_name
        original = library.read_bytes()
        try:
            library.write_bytes(original + b"synthetic modified library")
            result = self.invoke()
            self.assertEqual((result.returncode, result.stdout, result.stderr),
                             (1, b"", b"Invalid database resources\n"))
        finally:
            library.write_bytes(original)

    @unittest.skipUnless(os.name == "nt", "Windows DLL search boundary")
    def test_current_directory_and_path_cannot_replace_verified_dependencies(self):
        self.accepted(self.invoke(cwd=self.decoys, path=str(self.decoys) + os.pathsep + os.environ["PATH"]),
                      {"version": 170011})

    @unittest.skipUnless(os.name == "nt", "Windows loaded-module boundary")
    def test_preloaded_client_and_dependency_from_another_tree_are_refused(self):
        for name in ("libpq.dll", "libcrypto-3-x64.dll"):
            with self.subTest(library=name):
                self.accepted(self.invoke("preloaded", extra=[self.decoys / name]),
                              {"conflictRefused": True, "recovered": True})

    @unittest.skipUnless(os.name == "nt", "Windows DLL search boundary")
    def test_missing_dependency_cannot_fall_back_to_current_directory_or_path(self):
        for cwd, path in [(self.decoys, os.environ["PATH"]),
                          (self.root, str(self.decoys) + os.pathsep + os.environ["PATH"])]:
            with self.subTest(currentDirectory=cwd == self.decoys):
                self.accepted(self.invoke("search", extra=[self.incomplete / "libpq.dll"], cwd=cwd, path=path),
                              {"fallbackRefused": True})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-local-library-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--target", default=os.environ.get("EB_DATABASE_TARGET"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS = parser.parse_args()
    unittest.main(argv=[__file__], verbosity=2)
