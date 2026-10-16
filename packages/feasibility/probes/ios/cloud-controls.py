"""Offline cloud-boundary controls. Provider effects are replaced at the process/HTTP seam."""

import importlib.util
import json
import pathlib
import tempfile
import types
import unittest
from unittest import mock

source = pathlib.Path(__file__).with_name("cloud.py")
specification = importlib.util.spec_from_file_location("safari_cloud", source)
module = importlib.util.module_from_spec(specification)
specification.loader.exec_module(module)


class CloudControls(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.run = module.Run.__new__(module.Run)
        self.run.path = pathlib.Path(self.scratch.name) / "ledger.json"
        self.run.ledger = {"bucket": "eb-safari-probe-synthetic", "bucketCreated": True,
                           "bucketObservation": {"name": "eb-safari-probe-synthetic", "generation": "1", "creation_time": "synthetic"}}
        self.run.terminal = True
        self.run.submitted = True
        self.run.uploads = {}
        self.run.env = {}
        self.commands = []
        self.observation = dict(self.run.ledger["bucketObservation"])
        self.remaining = []

        def command(label, args):
            self.commands.append((label, args))
            value = self.observation if label == "bucket-before-delete" else self.remaining if label == "independent-bucket-list" else {}
            return types.SimpleNamespace(stdout=json.dumps(value).encode())

        self.run.command = command

    def test_exact_owned_bucket_and_independent_absence(self):
        self.run.cleanup()
        self.assertTrue(self.run.ledger["bucketAbsenceAudited"])
        self.assertEqual([x[0] for x in self.commands], ["bucket-before-delete", "delete-bucket", "independent-bucket-list"])

    def test_changed_or_missing_identity_refuses_deletion(self):
        for field in ["name", "generation", "creation_time"]:
            with self.subTest(field=field):
                self.commands.clear()
                self.observation = {**self.run.ledger["bucketObservation"], field: "foreign"}
                with self.assertRaisesRegex(ValueError, "ownership"):
                    self.run.cleanup()
                self.assertEqual(len(self.commands), 1)
        self.run.ledger.pop("bucketObservation")
        with self.assertRaisesRegex(ValueError, "ownership"):
            self.run.cleanup()

    def test_failed_independent_absence_is_not_a_pass(self):
        self.remaining = [{"name": self.run.ledger["bucket"]}]
        with self.assertRaisesRegex(RuntimeError, "absence"):
            self.run.cleanup()
        self.assertNotIn("bucketAbsenceAudited", self.run.ledger)

    def test_unknown_submission_identity_retains_resources(self):
        self.run.terminal = False
        self.run.cleanup()
        self.assertEqual(self.commands, [])

    def test_failed_diagnostic_collection_retains_bucket(self):
        self.run.ledger["artifactCollectionPending"] = True
        self.run.cleanup()
        self.assertEqual(self.commands, [])
        self.assertNotIn("bucketAbsenceAudited", self.run.ledger)

    def test_failed_listing_retains_terminal_run_diagnostics(self):
        self.run.args = types.SimpleNamespace(transport="device-run", device="synthetic", xcode="26.2")
        self.run.prepare_uploads = lambda: None
        self.run.package = lambda: pathlib.Path(self.scratch.name) / "synthetic.zip"
        self.run.observe = lambda: {}
        observation = {**self.observation, "public_access_prevention": "enforced",
                       "uniform_bucket_level_access": True}

        def command(label, args, **kwargs):
            self.commands.append((label, args))
            if label == "list-artifacts":
                raise RuntimeError("Synthetic listing failure")
            return types.SimpleNamespace(returncode=0, stdout=json.dumps(observation).encode(),
                                         stderr=b"Creating session [session-synthetic]")

        self.run.command = command
        with self.assertRaisesRegex(RuntimeError, "Synthetic listing failure"):
            self.run.execute()
        persisted = json.loads(self.run.path.read_text())
        self.assertTrue(persisted["artifactCollectionPending"])
        self.run.cleanup()
        self.assertFalse(any(label == "delete-bucket" for label, _ in self.commands))
        self.assertNotIn("bucketAbsenceAudited", self.run.ledger)

    def completed_upload(self):
        item = {"bucket": self.run.ledger["bucket"], "name": "export/download.zip", "generation": "2", "size": 1234}
        self.run.ledger.update(artifacts=[item], awaitingArchiveVerification=True)
        self.run.uploads = {"EB_FIXTURE_EXPORT_ARCHIVE": "synthetic-session-capability"}
        return {**item, "size": "1234"}

    def test_finalized_upload_normalizes_size_and_retains_integrity_input(self):
        metadata = self.completed_upload()
        self.run.api = lambda *args, **kwargs: (200, {}, json.dumps(metadata).encode())
        self.run.cleanup()
        self.assertEqual(self.run.ledger["uploadSessionCancellationStatuses"], [200])
        self.assertEqual(self.commands, [])

    def test_finalized_upload_identity_and_size_changes_refuse_cleanup(self):
        metadata = self.completed_upload()
        for field, value in [("bucket", "foreign"), ("name", "foreign"), ("generation", "3"), ("size", "1235"), ("size", 1234)]:
            with self.subTest(field=field, value=value):
                changed = {**metadata, field: value}
                self.run.api = lambda *args, **kwargs: (200, {}, json.dumps(changed).encode())
                with self.assertRaisesRegex(ValueError, "identity mismatch"):
                    self.run.cleanup()
                self.assertEqual(self.commands, [])

    def test_unconfirmed_upload_cancellation_refuses_cleanup(self):
        self.completed_upload()
        self.run.api = lambda *args, **kwargs: (403, {}, b"")
        with self.assertRaisesRegex(RuntimeError, "unconfirmed"):
            self.run.cleanup()
        self.assertEqual(self.commands, [])

    def test_completed_cancellation_retains_archive_for_independent_check(self):
        self.completed_upload()
        self.run.api = lambda *args, **kwargs: (499, {}, b"")
        self.run.cleanup()
        self.assertEqual(self.run.ledger["uploadSessionCancellationStatuses"], [499])
        self.assertEqual(self.commands, [])

    def test_untrusted_api_destinations_fail_before_credential_access(self):
        for url in ["http://storage.googleapis.com/", "https://example.invalid/", "https://user@storage.googleapis.com/",
                    "https://storage.googleapis.com:443/", "https://storage.googleapis.com/#fragment"]:
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, "destination"):
                self.run.api("GET", url)

    def test_redirects_are_never_followed(self):
        self.assertIsNone(module.NoRedirect().redirect_request(None, None, 307, None, {}, "https://example.invalid/"))

    def test_log_tail_is_bounded_and_generation_pinned(self):
        item = {"name": "device/system.log", "size": 25165824, "generation": "42"}
        output = pathlib.Path(self.scratch.name) / "tail.log"
        response = mock.MagicMock()
        response.status = 206
        response.headers = {"Content-Range": "bytes 16777216-25165823/25165824"}
        response.read.return_value = b"x" * 8388608
        response.__enter__.return_value = response
        opener = mock.Mock()
        opener.open.return_value = response
        credential = types.SimpleNamespace(returncode=0, stdout=b"synthetic-credential")
        with mock.patch.object(module.subprocess, "run", return_value=credential), \
                mock.patch.object(module.urllib.request, "build_opener", return_value=opener):
            self.run.collect_log_tail(item, output)
        self.assertEqual(output.stat().st_size, 8388608)
        response.read.assert_called_once_with(8388609)
        request = opener.open.call_args.args[0]
        self.assertEqual(request.full_url,
                         "https://storage.googleapis.com/storage/v1/b/eb-safari-probe-synthetic/o/device%2Fsystem.log?alt=media&generation=42")
        self.assertEqual(request.headers["Range"], "bytes=16777216-25165823")

    def test_invalid_or_truncated_log_response_is_not_saved(self):
        item = {"name": "system.log", "size": 25165824, "generation": "42"}
        for status, content_range, body in [
            (200, "bytes 16777216-25165823/25165824", b""),
            (206, "bytes 0-7/8", b""),
            (206, "bytes 16777216-25165823/25165824", b"truncated"),
            (206, "bytes 16777216-25165823/25165824", b"x" * 8388609),
        ]:
            with self.subTest(status=status, bytes=len(body)):
                output = pathlib.Path(self.scratch.name) / "refused.log"
                response = mock.MagicMock()
                response.status = status
                response.headers = {"Content-Range": content_range}
                response.read.return_value = body
                response.__enter__.return_value = response
                opener = mock.Mock()
                opener.open.return_value = response
                credential = types.SimpleNamespace(returncode=0, stdout=b"synthetic-credential")
                with mock.patch.object(module.subprocess, "run", return_value=credential), \
                        mock.patch.object(module.urllib.request, "build_opener", return_value=opener), \
                        self.assertRaisesRegex(RuntimeError, "Device log range"):
                    self.run.collect_log_tail(item, output)
                self.assertFalse(output.exists())

    def test_missing_log_credential_fails_before_network_access(self):
        credential = types.SimpleNamespace(returncode=0, stdout=b"")
        with mock.patch.object(module.subprocess, "run", return_value=credential), \
                mock.patch.object(module.urllib.request, "build_opener") as network, \
                self.assertRaisesRegex(RuntimeError, "credential retrieval"):
            self.run.collect_log_tail({"name": "system.log", "size": 25165824, "generation": "42"},
                                      pathlib.Path(self.scratch.name) / "refused.log")
        network.assert_not_called()


if __name__ == "__main__":
    unittest.main()
