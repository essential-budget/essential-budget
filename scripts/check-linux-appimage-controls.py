"""Actual filesystem controls for AppImage tool trust and contained package entries."""

import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import types
import unittest

spec = importlib.util.spec_from_file_location("linux_appimage", Path(__file__).with_name("linux-appimage.py"))
appimage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(appimage)
result_spec = importlib.util.spec_from_file_location("appimage_results", Path(__file__).with_name("native-test-results.py"))
results = importlib.util.module_from_spec(result_spec)
result_spec.loader.exec_module(results)


class AppImageControls(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="appimage-controls-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.package = self.root / "package"
        self.package.mkdir()
        (self.package / "file").write_bytes(b"synthetic verified entry")
        self.resources = types.SimpleNamespace(
            ROOT=self.root,
            checksum=lambda path: hashlib.sha256(path.read_bytes()).hexdigest(),
            run=self.unexpected_command,
        )

    def unexpected_command(self, *args, **kwargs):
        raise AssertionError("A refused artifact must not reach command execution")

    def test_regular_file_is_inventoried(self):
        result = appimage.inventory(self.resources, self.package)
        self.assertEqual(set(result), {"file"})
        self.assertEqual(result["file"]["bytes"], 24)
        self.assertEqual(result["file"]["sha256"], hashlib.sha256(b"synthetic verified entry").hexdigest())

    def test_contained_relative_link_preserves_file(self):
        (self.package / "link").symlink_to("file")
        result = appimage.inventory(self.resources, self.package)
        self.assertEqual(result["link"], {"link": "file"})
        self.assertEqual(result["file"]["bytes"], 24)
        self.assertEqual((self.package / "file").read_bytes(), b"synthetic verified entry")

    def test_directory_permission_changes_remain_visible(self):
        directory = self.package / "directory"
        directory.mkdir(mode=0o700)
        before = appimage.inventory(self.resources, self.package)
        self.assertEqual(before["directory"]["mode"], 0o700)
        directory.chmod(0o755)
        after = appimage.inventory(self.resources, self.package)
        self.assertEqual(after["directory"]["mode"], 0o755)
        self.assertNotEqual(before, after)

    def test_dangling_link_refused(self):
        (self.package / "link").symlink_to("missing")
        with self.assertRaisesRegex(RuntimeError, "does not resolve"):
            appimage.inventory(self.resources, self.package)

    def test_relative_escape_refused_and_outside_file_preserved(self):
        outside = self.root / "outside"
        outside.write_bytes(b"keep")
        (self.package / "link").symlink_to("../outside")
        with self.assertRaisesRegex(RuntimeError, "escapes"):
            appimage.inventory(self.resources, self.package)
        self.assertEqual(outside.read_bytes(), b"keep")

    def test_absolute_internal_link_refused(self):
        (self.package / "link").symlink_to(self.package / "file")
        with self.assertRaisesRegex(RuntimeError, "escapes"):
            appimage.inventory(self.resources, self.package)

    def test_special_entry_refused(self):
        os.mkfifo(self.package / "fifo")
        with self.assertRaisesRegex(RuntimeError, "special file"):
            appimage.inventory(self.resources, self.package)

    def test_symlink_root_refused(self):
        alias = self.root / "alias"
        alias.symlink_to("package")
        with self.assertRaisesRegex(RuntimeError, "actual directory"):
            appimage.inventory(self.resources, alias)

    def preserve(self, destination, product_name="Essential Budget"):
        return appimage.preserve(self.resources, appdir=self.package,
            source=self.root / "absent-source", destination=destination,
            product_name=product_name, target="aarch64-unknown-linux-gnu",
            manifest_sha256="0" * 64, verifier=self.root / "absent-verifier",
            tools={}, environment={}, evidence=self.root)

    def test_occupied_output_preserved(self):
        destination = self.root / "existing.AppImage"
        destination.write_bytes(b"keep")
        with self.assertRaisesRegex(RuntimeError, "already exists"):
            self.preserve(destination)
        self.assertEqual(destination.read_bytes(), b"keep")

    def test_product_path_traversal_refused(self):
        with self.assertRaisesRegex(RuntimeError, "single path component"):
            self.preserve(self.root / "absent.AppImage", "../outside")
        self.assertEqual((self.package / "file").read_bytes(), b"synthetic verified entry")

    def tool_configuration(self, cli="2.12.2"):
        (self.root / "config").mkdir()
        (self.root / "apps/desktop").mkdir(parents=True)
        (self.root / "apps/desktop/package.json").write_text(json.dumps({
            "devDependencies": {"@tauri-apps/cli": cli}}))
        (self.root / "config/linux-appimage-tools.json").write_text(json.dumps({
            "tauriCliVersion": "2.12.2", "targets": {"aarch64-unknown-linux-gnu": {
                "deploy": {"file": "tool", "cacheName": "tool", "bytes": 3,
                           "sha256": hashlib.sha256(b"abc").hexdigest()}}}}))
        supplied = self.root / "supplied"
        supplied.mkdir()
        return supplied

    def test_same_size_altered_tool_rejected_before_execution(self):
        supplied = self.tool_configuration()
        (supplied / "tool").write_bytes(b"abd")
        with self.assertRaisesRegex(RuntimeError, "pinned digest"):
            appimage.stage_tools(self.resources, "aarch64-unknown-linux-gnu", supplied, self.root / "stage")

    def test_tool_symlink_rejected_before_execution(self):
        supplied = self.tool_configuration()
        (self.root / "original").write_bytes(b"abc")
        (supplied / "tool").symlink_to("../original")
        with self.assertRaisesRegex(RuntimeError, "pinned digest"):
            appimage.stage_tools(self.resources, "aarch64-unknown-linux-gnu", supplied, self.root / "stage")

    def test_changed_bundler_requires_tool_review(self):
        supplied = self.tool_configuration(cli="2.12.3")
        with self.assertRaisesRegex(RuntimeError, "require review"):
            appimage.stage_tools(self.resources, "aarch64-unknown-linux-gnu", supplied, self.root / "stage")


if __name__ == "__main__":
    unix_filesystem = {
        "test_contained_relative_link_preserves_file", "test_dangling_link_refused",
        "test_relative_escape_refused_and_outside_file_preserved", "test_absolute_internal_link_refused",
        "test_special_entry_refused", "test_symlink_root_refused", "test_tool_symlink_rejected_before_execution",
        "test_directory_permission_changes_remain_visible",
    }
    # Windows cannot package this Linux format. Its default gate still executes
    # the portable file, tool-digest, version and publication-refusal controls.
    names = [name for name in unittest.defaultTestLoader.getTestCaseNames(AppImageControls)
             if os.name == "posix" or name not in unix_filesystem]
    result = results.NativeTestRunner(verbosity=2).run(unittest.TestSuite(AppImageControls(name) for name in names))
    print(json.dumps({**result.counts(), "unixFilesystemControlsApplicable": os.name == "posix"}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
