"""Credential-free controls for the function switch controller's classification and run bounds."""

import importlib.util
import os
from pathlib import Path
import re
import sys
import time
import unittest

sys.dont_write_bytecode = True

source = Path(__file__).resolve().parents[1] / "probes" / "hosted-function-switch.py"
spec = importlib.util.spec_from_file_location("hosted_function_switch", source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
SLUGS = module.SLUGS
OLD, NEW = module.NEXT, module.STALE


def sampled(offset, markers):
    return {"offset_ms": offset, "end_ms": offset + 10, "served": dict(zip(SLUGS, markers))}


def uniform(offset, marker):
    return sampled(offset, [marker] * len(SLUGS))


def versions(value):
    return {slug: value for slug in SLUGS}


class Rounds(unittest.TestCase):
    def test_a_clean_switch_has_no_mixed_round(self):
        summary = module.summarize_rounds([uniform(0, OLD), uniform(100, NEW), uniform(200, NEW)], OLD, NEW)
        self.assertEqual((summary["mixed_rounds"], summary["first_all_new_ms"]), (0, 100))
        self.assertEqual(module.serving_outcome(summary), "no-mixed-round-seen")

    def test_a_rolling_switch_is_mixed_and_reports_its_span(self):
        rounds = [uniform(0, OLD), sampled(100, [NEW] + [OLD] * 9), sampled(200, [NEW] * 9 + [OLD]), uniform(300, NEW)]
        summary = module.summarize_rounds(rounds, OLD, NEW)
        self.assertEqual((summary["mixed_rounds"], summary["first_mixed_ms"], summary["last_mixed_ms"]), (2, 100, 200))
        self.assertEqual(module.serving_outcome(summary), "mixed")

    def test_a_switch_inside_one_round_is_neither_mixed_nor_clean(self):
        half = sampled(100, [NEW] * 5 + [OLD] * 5)
        summary = module.summarize_rounds([uniform(0, OLD), half, uniform(200, NEW)], OLD, NEW)
        self.assertEqual((summary["mixed_rounds"], summary["straddled_rounds"], summary["first_straddled_ms"]), (0, 1, 100))
        self.assertEqual(module.serving_outcome(summary), "switched-inside-a-round")
        # A whole switch cannot span two rounds, start or end a window half done, go back to the set
        # before it, or hide an unread or unknown sample.
        for rounds in ([uniform(0, OLD), half, sampled(200, [NEW] * 9 + [OLD]), uniform(300, NEW)],
                       [half, uniform(200, NEW)], [uniform(0, OLD), half],
                       [uniform(0, OLD), half, uniform(200, OLD)],
                       [uniform(0, OLD), sampled(100, [NEW] * 5 + [OLD] * 4 + [None]), uniform(200, NEW)],
                       [uniform(0, OLD), sampled(100, [NEW] * 5 + [OLD] * 4 + ["other"]), uniform(200, NEW)]):
            summary = module.summarize_rounds(rounds, OLD, NEW)
            self.assertEqual(summary["straddled_rounds"], 0)
            self.assertEqual(module.serving_outcome(summary), "mixed")

    def test_a_whole_set_that_flaps_back_is_a_reversion_not_a_clean_switch(self):
        summary = module.summarize_rounds([uniform(0, NEW), uniform(100, OLD), uniform(200, NEW)], OLD, NEW)
        self.assertEqual((summary["mixed_rounds"], summary["reverted_functions"]), (0, 10))
        self.assertEqual(module.serving_outcome(summary), "reverted")

    def test_an_unread_sample_is_unmeasured_never_either_set(self):
        rounds = [sampled(0, [None] + [OLD] * 9), sampled(100, [None] + [NEW] * 9)]
        summary = module.summarize_rounds(rounds, OLD, NEW)
        self.assertEqual((summary["unread"], summary["other_markers"], summary["mixed_rounds"]), (2, 0, 0))
        self.assertIsNone(summary["first_all_new_ms"])
        self.assertEqual(module.serving_outcome(summary), "unmeasured")

    def test_an_unknown_marker_leaves_the_switch_unconverged(self):
        summary = module.summarize_rounds([sampled(0, ["other"] + [NEW] * 9)], OLD, NEW)
        self.assertEqual(module.serving_outcome(summary), "unconverged")

    def test_no_rounds_is_unmeasured(self):
        summary = module.summarize_rounds([], OLD, NEW)
        self.assertEqual((summary["rounds"], summary["longest_round_ms"]), (0, None))
        self.assertEqual(module.serving_outcome(summary), "unmeasured")

    def test_rounds_after_the_action_and_their_length_are_reported(self):
        rounds = [dict(uniform(0, OLD), end_ms=40, after_action=False), dict(uniform(100, NEW), end_ms=250, after_action=True)]
        summary = module.summarize_rounds(rounds, OLD, NEW)
        self.assertEqual((summary["rounds_after_action"], summary["longest_round_ms"]), (1, 150))


class Listings(unittest.TestCase):
    def test_only_probe_functions_with_integer_versions_and_string_ids_are_read(self):
        listing = [{"slug": SLUGS[0], "version": 3, "id": "a"}, {"slug": "unrelated", "version": 9, "id": "b"},
                   {"slug": SLUGS[1], "version": "4", "id": 5}, "malformed"]
        self.assertEqual(module.listed_versions(listing), {SLUGS[0]: 3})
        self.assertEqual(module.listed_ids(listing), {SLUGS[0]: "a"})
        self.assertEqual((module.listed_versions({"functions": []}), module.listed_ids(None)), ({}, {}))

    def test_a_comparison_separates_matching_differing_and_missing(self):
        observed = dict(versions(2), **{SLUGS[0]: 1})
        del observed[SLUGS[1]]
        self.assertEqual(module.compare_versions(observed, versions(2)), {"matching": 8, "differing": 1, "missing": 1})


class Outcomes(unittest.TestCase):
    still = module.summarize_rounds([uniform(0, OLD)], OLD, NEW)
    applied = module.summarize_rounds([uniform(0, NEW)], OLD, NEW)
    partial = module.summarize_rounds([sampled(0, [NEW] * 9 + [OLD])], OLD, NEW)
    # The new set served for a while and went back before the window ended.
    flapped = module.summarize_rounds([uniform(0, NEW), uniform(100, OLD)], OLD, NEW)
    unread = module.summarize_rounds([sampled(0, [None] + [OLD] * 9)], OLD, NEW)

    def test_staging(self):
        base = module.BASE
        inert = module.summarize_rounds([uniform(0, base)], base, module.NEXT)
        self.assertEqual(module.staging_outcome(inert, versions(1), versions(1)), "inert")
        self.assertEqual(module.staging_outcome(inert, versions(2), versions(1)), "listed-changed")
        for rounds in ([sampled(0, [module.STALE] + [base] * 9)], [uniform(0, base), uniform(100, module.NEXT), uniform(200, base)]):
            self.assertEqual(module.staging_outcome(module.summarize_rounds(rounds, base, module.NEXT), versions(1), versions(1)), "served-changed")
        unread = module.summarize_rounds([sampled(0, [None] + [base] * 9)], base, module.NEXT)
        self.assertEqual(module.staging_outcome(unread, versions(1), versions(1)), "unmeasured")

    def test_receipts(self):
        staged = {slug: {"id": "f" + slug, "version": 3} for slug in SLUGS}
        ids = {slug: "f" + slug for slug in SLUGS}
        self.assertEqual(module.receipt_outcome(ids, staged, versions(3), ids), "receipts-name-published-version")
        self.assertEqual(module.receipt_outcome(ids, staged, versions(4), ids), "receipts-differ")
        self.assertEqual(module.receipt_outcome(dict(ids, **{SLUGS[0]: "other"}), staged, versions(3), ids), "function-ids-changed")
        self.assertEqual(module.receipt_outcome(ids, staged, versions(3), dict(ids, **{SLUGS[0]: "other"})), "listed-ids-differ")

    def test_switch(self):
        self.assertEqual(module.switch_outcome(200, versions(3), versions(3), versions(3)), "listed-together")
        self.assertEqual(module.switch_outcome(200, {}, versions(3), versions(3)), "reply-differs")
        self.assertEqual(module.switch_outcome(200, versions(3), versions(2), versions(3)), "listed-partial")
        self.assertEqual(module.switch_outcome(400, versions(3), versions(3), versions(3)), "switch-refused")

    def test_refusals(self):
        current, target = versions(3), versions(2)
        self.assertEqual(module.refusal_outcome(409, self.still, current, current), "refused")
        self.assertEqual(module.refusal_outcome(200, self.still, current, current), "accepted-no-effect")
        self.assertEqual(module.refusal_outcome(409, self.unread, current, current), "unmeasured")
        self.assertEqual(module.refusal_outcome(200, self.applied, target, current, target), "accepted-applied")
        self.assertEqual(module.refusal_outcome(200, self.applied, target, current), "accepted-partial")
        self.assertEqual(module.refusal_outcome(200, self.partial, target, current, target), "accepted-partial")
        self.assertEqual(module.refusal_outcome(400, self.partial, target, current), "refused-partial")
        # A change only in the list, or one that served and went back, is still a change.
        self.assertEqual(module.refusal_outcome(400, self.still, target, current), "refused-partial")
        self.assertEqual(module.refusal_outcome(409, self.flapped, current, current), "refused-partial")
        self.assertEqual(module.refusal_outcome(200, self.flapped, current, current, target), "accepted-partial")
        one = module.summarize_rounds([sampled(0, [NEW] + [OLD] * 9)], OLD, NEW)
        late = dict(current, **{SLUGS[0]: 9})
        self.assertEqual(module.refusal_outcome(200, one, late, current, late, expected_new=1), "accepted-applied")

    def test_resend(self):
        self.assertEqual(module.resend_outcome(200, self.still, versions(3), versions(3)), "harmless")
        self.assertEqual(module.resend_outcome(200, self.still, versions(4), versions(3)), "changed")
        self.assertEqual(module.resend_outcome(200, self.flapped, versions(3), versions(3)), "changed")
        self.assertEqual(module.resend_outcome(200, self.unread, versions(3), versions(3)), "unmeasured")
        self.assertEqual(module.resend_outcome(409, self.still, versions(3), versions(3)), "resend-refused")

    def test_late_upload(self):
        self.assertEqual(module.late_upload_outcome(201, self.still, versions(3), versions(3)), "harmless")
        self.assertEqual(module.late_upload_outcome(201, self.still, dict(versions(3), **{SLUGS[0]: 5}), versions(3)), "listed-changed")
        self.assertEqual(module.late_upload_outcome(201, self.flapped, versions(3), versions(3)), "served-changed")
        self.assertEqual(module.late_upload_outcome(201, self.unread, versions(3), versions(3)), "unmeasured")
        self.assertEqual(module.late_upload_outcome(500, self.still, versions(3), versions(3)), "upload-refused")

    def test_concurrent(self):
        left, right, both = versions(4), versions(5), [200, 200]
        racing = module.summarize_rounds([uniform(0, module.LEFT)], module.LEFT, module.RIGHT)
        whole = {slug: module.RIGHT for slug in SLUGS}
        self.assertEqual(module.concurrent_outcome(both, right, left, right, racing, whole), "one-whole-set")
        self.assertEqual(module.concurrent_outcome([200, 409], left, left, right, racing, {slug: module.LEFT for slug in SLUGS}), "one-whole-set")
        # One set replacing the other whole is serial, not a mix.
        serial = module.summarize_rounds([uniform(0, module.RIGHT), uniform(100, module.LEFT)], module.LEFT, module.RIGHT)
        self.assertEqual(module.concurrent_outcome(both, left, left, right, serial, {slug: module.LEFT for slug in SLUGS}), "one-whole-set")
        self.assertEqual(module.concurrent_outcome(both, dict(right, **{SLUGS[0]: 4}), left, right, racing, whole), "mixed-sets")
        # The list shows one writer's set while a function still serves the other's.
        self.assertEqual(module.concurrent_outcome(both, right, left, right, racing, dict(whole, **{SLUGS[0]: module.LEFT})), "served-mixed")
        # A round that served both sets together, even though the end is whole.
        converged = module.summarize_rounds([sampled(0, [module.LEFT] * 5 + [module.RIGHT] * 5), uniform(100, module.RIGHT)],
                                            module.LEFT, module.RIGHT)
        self.assertEqual(module.concurrent_outcome(both, right, left, right, converged, whole), "mixed-then-whole")
        # Both refused: the list still shows the earlier set, which is no mix.
        self.assertEqual(module.concurrent_outcome([409, 400], versions(3), left, right, racing, whole), "both-refused")
        unread = module.summarize_rounds([sampled(0, [None] + [module.RIGHT] * 9)], module.LEFT, module.RIGHT)
        self.assertEqual(module.concurrent_outcome(both, right, left, right, unread, dict(whole, **{SLUGS[0]: None})), "unmeasured")

    def test_a_partial_switch_whose_version_is_ignored(self):
        current, fresh = versions(3), versions(5)
        self.assertEqual(module.partial_outcome(200, self.applied, fresh, current, fresh), "version-ignored")
        self.assertEqual(module.partial_outcome(400, self.still, current, current, fresh), "refused")
        self.assertEqual(module.partial_outcome(200, self.partial, dict(fresh, **{SLUGS[9]: 3}), current, fresh), "accepted-partial")


class Bounds(unittest.TestCase):
    def probe(self):
        probe = object.__new__(module.SwitchProbe)
        probe.ledger, probe.records = {}, []
        probe.save = lambda: None
        probe.record = lambda *values: probe.records.append(values)
        return probe

    def test_run_parameters_are_bounded_and_recorded(self):
        probe = self.probe()
        probe.configure(250, 60)
        self.assertEqual(probe.ledger["parameters"], {"interval_ms": 250, "window_seconds": 60, "planned_samples": 14 * 10 * (2 * 241 + 1)})
        for interval, window in ((99, 60), (10_001, 60), (250, 0), (250, 601), (100, 600), ("250", 60)):
            with self.assertRaises(AssertionError):
                self.probe().configure(interval, window)

    def test_a_rate_limit_leaves_every_question_of_its_step_unmeasured(self):
        probe = self.probe()
        probe.configure(250, 60)
        probe.begin()
        probe.limited = True
        probe.settle([("S3", "listed-together"), ("S4", "mixed"), ("S2", "receipts-differ")])
        probe.settle([("S5", "refused")])
        self.assertEqual(probe.ledger["outcomes"], {"S3": "rate-limited", "S4": "rate-limited", "S2": "rate-limited", "S5": "refused"})

    def test_bulk_entries_match_the_product_publisher(self):
        reply = {"id": "f", "slug": SLUGS[0], "version": 3, "entrypoint_path": "file:///index.js", "import_map": False,
                 "ezbr_sha256": "0" * 64, "created_at": "2026-11-28T00:00:00Z", "unrelated": True}
        self.assertEqual(module.switch_entry(reply), {
            "id": "f", "slug": SLUGS[0], "name": SLUGS[0], "status": "ACTIVE", "version": 3, "verify_jwt": False,
            "entrypoint_path": "file:///index.js", "import_map": False, "ezbr_sha256": "0" * 64,
            "created_at": 1_795_824_000_000})
        # A time without a zone is read as UTC, whatever the machine's zone. The zone is set here,
        # because under TZ=UTC, as CI runs, local time and UTC agree and the check would prove nothing.
        saved = os.environ.get("TZ")
        os.environ["TZ"] = "America/Los_Angeles"
        time.tzset()
        try:
            self.assertEqual(module.switch_entry(dict(reply, created_at="2026-11-28T00:00:00"))["created_at"], 1_795_824_000_000)
        finally:
            if saved is None:
                os.environ.pop("TZ")
            else:
                os.environ["TZ"] = saved
            time.tzset()
        # A reply without a bundle hash sends null, as the product's publisher does.
        hashless = dict(reply)
        del hashless["ezbr_sha256"]
        self.assertIsNone(module.switch_entry(hashless)["ezbr_sha256"])
        mapped = module.switch_entry(dict(reply, import_map=True, import_map_path="deno.json", created_at=7))
        self.assertEqual((mapped["import_map_path"], mapped["created_at"]), ("deno.json", 7))
        self.assertNotIn("created_at", module.switch_entry(dict(reply, created_at=None)))

    def test_each_upload_carries_one_marker_and_no_gateway_check(self):
        body = module.upload_body("boundary", SLUGS[0], module.LATE)
        self.assertEqual(body.count(b'marker: "late"'), 1)
        self.assertNotIn(module.PLACEHOLDER.encode(), body)
        self.assertIn(b'"verify_jwt": false', body)

    def test_recorded_inputs_cover_every_local_import_of_the_guard(self):
        root = Path(__file__).resolve().parents[3]
        self.assertTrue(all((root / relative).is_file() for relative in module.INPUTS))
        pending, seen = ["packages/feasibility/hosted-guard.ts"], set()
        while pending:
            relative = pending.pop()
            seen.add(relative)
            for target in re.findall(r'from "(\./[^"]+)\.js"', (root / relative).read_text()):
                found = str((root / relative).parent.joinpath(target + ".ts").resolve().relative_to(root))
                if found not in seen:
                    pending.append(found)
        self.assertGreaterEqual(len(seen), 3, "The guard's import chain stopped matching")
        self.assertLessEqual(seen | {"bun.lock"}, set(module.INPUTS))

    def test_a_runtime_reply_keeps_its_status_when_unread(self):
        probe = self.probe()
        probe.configure(250, 60)
        replies = iter([(200, b'{"marker": "next"}'), (200, b'{"marker": "elsewhere"}'), (503, b"unavailable"),
                        (429, b""), (200, b"not json")])
        probe.runtime_get = lambda path: next(replies)
        self.assertEqual(probe.served(SLUGS[0]), (module.NEXT, 200))
        self.assertEqual(probe.served(SLUGS[0]), ("other", 200))
        self.assertEqual(probe.served(SLUGS[0]), (None, 503))
        self.assertFalse(probe.limited)
        self.assertEqual(probe.served(SLUGS[0]), (None, 429))
        self.assertTrue(probe.limited)
        self.assertEqual(probe.served(SLUGS[0]), (None, None))

    def test_runtime_samples_reach_only_this_project_and_probe_functions(self):
        probe = self.probe()
        probe.target, probe.publishable = {"projectRef": "abcdefghijklmnopqrst"}, "synthetic"
        for path in ("/functions/v1/other", "//evil.example/functions/v1/eb-switch-0", "/functions/v1/eb-switch-10"):
            with self.assertRaises(AssertionError):
                probe.runtime_get(path)
        probe.target = {"projectRef": "evil.example/x"}
        with self.assertRaises(AssertionError):
            probe.runtime_get("/functions/v1/eb-switch-0")


if __name__ == "__main__":
    unittest.main()
