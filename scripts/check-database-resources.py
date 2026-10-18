"""Exercise resource publication using owned disposable filesystem fixtures."""

import importlib.util
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("database_resources", Path(__file__).with_name("database-resources.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)


class PublicationTests(unittest.TestCase):
    def test_inspection_build_does_not_require_desktop_ui_or_http_dependencies(self):
        graph = resources.run(["cargo", "tree", "--manifest-path", str(resources.MANIFEST),
                               "--locked", "--offline", "--no-default-features", "--features", "resource-tools",
                               "--edges", "normal,build", "--prefix", "none", "--format", "{p}"])
        packages = {line.split()[0] for line in graph.splitlines()}
        self.assertTrue({"essential-budget-native", "sha2", "serde_json"}.issubset(packages))
        self.assertTrue({"tauri", "tauri-build", "reqwest", "gtk", "webkit2gtk"}.isdisjoint(packages))
        tool = resources.resource_tool()
        plan = resources.run([str(tool), "plan", "aarch64-unknown-linux-gnu"])
        self.assertIn('"target":"aarch64-unknown-linux-gnu"', plan)

    @unittest.skipUnless(os.name == "posix", "Unix resource permission regression")
    def test_preparation_normalizes_and_restores_a_group_writable_umask(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-resource-permissions-") as temporary:
            root = Path(temporary)
            previous = os.umask(0o002)
            try:
                with resources.preparation_permissions():
                    directory = root / "published"
                    directory.mkdir()
                    manifest = directory / "manifest.json"
                    manifest.write_bytes(b"synthetic")
                    self.assertEqual(directory.stat().st_mode & 0o777, 0o755)
                    self.assertEqual(manifest.stat().st_mode & 0o777, 0o644)
                self.assertEqual(os.umask(0o002), 0o002)
                with self.assertRaisesRegex(RuntimeError, "synthetic failure"):
                    with resources.preparation_permissions():
                        raise RuntimeError("synthetic failure")
                self.assertEqual(os.umask(0o002), 0o002)
            finally:
                os.umask(previous)

    def test_publishes_one_complete_directory_and_refuses_existing_destinations(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-resource-publication-") as temporary:
            root = Path(temporary)
            stage = root / "stage"
            stage.mkdir()
            (stage / "sentinel").write_bytes(b"complete")
            target = root / "published"
            resources.publish(stage, target)
            self.assertFalse(stage.exists())
            self.assertEqual((target / "sentinel").read_bytes(), b"complete")
            stage.mkdir()
            (stage / "sentinel").write_bytes(b"replacement")
            with self.assertRaises((RuntimeError, OSError)):
                resources.publish(stage, target)
            self.assertEqual((target / "sentinel").read_bytes(), b"complete")
            self.assertEqual((stage / "sentinel").read_bytes(), b"replacement")
            empty = root / "empty"
            empty.mkdir()
            with self.assertRaises((RuntimeError, OSError)):
                resources.publish(stage, empty)
            self.assertTrue(empty.is_dir())
            self.assertEqual(list(empty.iterdir()), [])

    def test_privacy_check_streams_across_chunk_boundaries(self):
        with tempfile.TemporaryDirectory(prefix="essential-budget-resource-privacy-") as temporary:
            root = Path(temporary)
            file = root / "asset"
            file.write_bytes(b"synthetic" * 20000)
            resources.audit_privacy(root, ["asset"])
            # Assemble a synthetic identifying path so the fixture itself does
            # not contain a literal home-directory identifier.
            marker = b"/" + b"Users" + b"/synthetic-owner/private/"
            file.write_bytes(b"x" * 65532 + marker)
            with self.assertRaisesRegex(RuntimeError, "private path"):
                resources.audit_privacy(root, ["asset"])

if __name__ == "__main__":
    unittest.main()
