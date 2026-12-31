"""Opt-in measurement of the bulk Edge Function switch and of stale writers on one disposable free
project. Credentials arrive only on stdin. The run records what the provider did; it fails only when
the measurement or its cleanup could not complete, never because of which outcome it observed."""

import argparse
import concurrent.futures
from datetime import datetime, timezone
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
import uuid

spec = importlib.util.spec_from_file_location("hosted_identity", Path(__file__).with_name("hosted-identity.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

# Ten functions, as many as the product's catalog, named for this probe only.
SLUGS = tuple("eb-switch-" + str(index) for index in range(10))
# The baseline; writer A's earlier staged set; writer B's later set; a set newer than B's for S5;
# writer A's late upload; the two racing writers of S9. Sets that make the probe whole again after a
# changed step are named "mend" plus a letter.
BASE, STALE, NEXT, FRESH, LATE, LEFT, RIGHT = "base", "stale", "next", "fresh", "late", "left", "right"
PLACEHOLDER = "__EB_SWITCH_MARKER__"
# Bounds the run's own function calls, not any expectation about the provider.
MAX_PLANNED_SAMPLES = 100_000
OBSERVATIONS = 14


def summarize_rounds(rounds, old, new):
    """Classify sampled rounds; each maps every slug to the marker it served, or None if unread."""
    mixed, straddled, seen_new, reverted = [], [], set(), set()
    unread = other = new_samples = 0
    first_all_new = None
    for index, sampled in enumerate(rounds):
        served = sampled["served"]
        unread += sum(marker is None for marker in served.values())
        other += sum(marker not in (None, old, new) for marker in served.values())
        new_samples += sum(marker == new for marker in served.values())
        present = {marker for marker in served.values() if marker is not None}
        if old in present and new in present:
            # A round is ten requests, so a whole switch that lands inside one also shows both sets.
            # Only a round between a whole old one and a whole new one can be that; it proves neither.
            around = [set(rounds[at]["served"].values()) for at in (index - 1, index + 1) if 0 <= at < len(rounds)]
            inside = present == {old, new} == set(served.values()) and around in ([{old}, {new}], [{new}, {old}])
            (straddled if inside else mixed).append(sampled["offset_ms"])
        for slug, marker in served.items():
            if marker == new:
                seen_new.add(slug)
            elif marker == old and slug in seen_new:
                reverted.add(slug)
        if first_all_new is None and served and all(marker == new for marker in served.values()):
            first_all_new = sampled["offset_ms"]
    final = rounds[-1]["served"] if rounds else {}
    return {"rounds": len(rounds), "unread": unread, "other_markers": other, "new_samples": new_samples,
            "mixed_rounds": len(mixed), "first_mixed_ms": mixed[0] if mixed else None,
            "last_mixed_ms": mixed[-1] if mixed else None, "first_all_new_ms": first_all_new,
            "straddled_rounds": len(straddled), "first_straddled_ms": straddled[0] if straddled else None,
            "reverted_functions": len(reverted),
            "rounds_after_action": sum(bool(sampled.get("after_action")) for sampled in rounds),
            "longest_round_ms": max((sampled["end_ms"] - sampled["offset_ms"] for sampled in rounds), default=None),
            "final_new": sum(marker == new for marker in final.values()),
            "final_old": sum(marker == old for marker in final.values())}


def listed_versions(listing):
    """The listed version of each probe function, or nothing for an unreadable listing."""
    versions = {}
    if isinstance(listing, list):
        for entry in listing:
            if isinstance(entry, dict) and entry.get("slug") in SLUGS and type(entry.get("version")) is int:
                versions[entry["slug"]] = entry["version"]
    return versions


def listed_ids(listing):
    ids = {}
    if isinstance(listing, list):
        for entry in listing:
            if isinstance(entry, dict) and entry.get("slug") in SLUGS and isinstance(entry.get("id"), str):
                ids[entry["slug"]] = entry["id"]
    return ids


def compare_versions(observed, expected):
    matching = sum(observed.get(slug) == version for slug, version in expected.items())
    missing = sum(slug not in observed for slug in expected)
    return {"matching": matching, "differing": len(expected) - matching - missing, "missing": missing}


def all_at(observed, expected):
    return compare_versions(observed, expected)["matching"] == len(expected)


def served_changed(summary):
    """Any sample of the new set, or of anything else, at any point in the window."""
    return summary["new_samples"] > 0 or summary["other_markers"] > 0


def measured(summary):
    return summary["unread"] == 0 and summary["rounds"] > 0


def unchanged(summary, listed, current):
    return not served_changed(summary) and all_at(listed, current)


def staging_outcome(summary, listed, baseline):
    if served_changed(summary):
        return "served-changed"
    if not all_at(listed, baseline):
        return "listed-changed"
    return "inert" if measured(summary) else "unmeasured"


def receipt_outcome(baseline_ids, staged, listed, ids):
    if any(ids.get(slug) != staged[slug]["id"] for slug in SLUGS):
        return "listed-ids-differ"
    if any(staged[slug]["id"] != baseline_ids[slug] for slug in SLUGS):
        return "function-ids-changed"
    if not all_at(listed, {slug: staged[slug]["version"] for slug in SLUGS}):
        return "receipts-differ"
    return "receipts-name-published-version"


def switch_outcome(status, reply_versions, listed, expected):
    if not 200 <= status < 300:
        return "switch-refused"
    if not all_at(listed, expected):
        return "listed-partial"
    return "listed-together" if all_at(reply_versions, expected) else "reply-differs"


def serving_outcome(summary):
    if summary["mixed_rounds"]:
        return "mixed"
    if summary["reverted_functions"]:
        return "reverted"
    if not measured(summary):
        return "unmeasured"
    if summary["final_new"] != len(SLUGS) or summary["other_markers"]:
        return "unconverged"
    if summary["straddled_rounds"]:
        return "switched-inside-a-round"
    return "no-mixed-round-seen"


def refusal_outcome(status, summary, listed, current, target=None, expected_new=len(SLUGS)):
    """For a switch that a safe provider refuses: a partial switch or a stale writer's late switch."""
    accepted = 200 <= status < 300
    if unchanged(summary, listed, current):
        if not measured(summary):
            return "unmeasured"
        return "accepted-no-effect" if accepted else "refused"
    if not accepted:
        return "refused-partial"
    applied = target is not None and all_at(listed, target) and summary["final_new"] == expected_new
    return "accepted-applied" if applied else "accepted-partial"


def resend_outcome(status, summary, listed, current):
    if not 200 <= status < 300:
        return "resend-refused"
    if not unchanged(summary, listed, current):
        return "changed"
    return "harmless" if measured(summary) else "unmeasured"


def late_upload_outcome(status, summary, listed, current):
    if not 200 <= status < 300:
        return "upload-refused"
    if served_changed(summary):
        return "served-changed"
    if not all_at(listed, current):
        return "listed-changed"
    return "harmless" if measured(summary) else "unmeasured"


def concurrent_outcome(statuses, listed, left, right, summary, final):
    """Whose whole set the list shows, whether every function serves that set at the end, and whether
    any round served both sets together on the way. One set replacing the other whole is serial."""
    if not any(200 <= status < 300 for status in statuses):
        return "both-refused"
    marker = LEFT if all_at(listed, left) else RIGHT if all_at(listed, right) else None
    if marker is None:
        return "mixed-sets"
    if any(served not in (None, marker) for served in final.values()):
        return "served-mixed"
    if summary["mixed_rounds"]:
        return "mixed-then-whole"
    if not measured(summary):
        return "unmeasured"
    return "switched-inside-a-round" if summary["straddled_rounds"] else "one-whole-set"


def partial_outcome(status, summary, listed, current, staged):
    """S5: a provider that ignores the version it is sent publishes the whole newer staged set."""
    if 200 <= status < 300 and all_at(listed, staged):
        return "version-ignored"
    return refusal_outcome(status, summary, listed, current)


def upload_body(boundary, slug, marker):
    source = Path(__file__).with_name("switch-function.js").read_text()
    assert source.count(PLACEHOLDER) == 1, "Switch fixture must carry one marker placeholder"
    metadata = json.dumps({"entrypoint_path": "index.js", "name": slug, "verify_jwt": False})
    return (f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="index.js"\r\nContent-Type: application/javascript\r\n\r\n').encode() \
        + source.replace(PLACEHOLDER, marker).encode() + f'\r\n--{boundary}--\r\n'.encode()


def switch_entry(reply):
    """The bulk entry the product's publisher sends for one staged receipt."""
    entry = {"id": reply["id"], "slug": reply["slug"], "name": reply["slug"], "status": "ACTIVE",
             "version": reply["version"], "verify_jwt": False, "entrypoint_path": reply["entrypoint_path"],
             "import_map": reply["import_map"], "ezbr_sha256": reply.get("ezbr_sha256")}
    if reply["import_map"]:
        entry["import_map_path"] = reply["import_map_path"]
    created = reply.get("created_at")
    if type(created) is int:
        entry["created_at"] = created
    elif isinstance(created, str):
        instant = datetime.fromisoformat(created.replace("Z", "+00:00"))
        if instant.tzinfo is None:
            instant = instant.replace(tzinfo=timezone.utc)
        entry["created_at"] = int(instant.timestamp() * 1000)
    return entry


def planned_samples(interval_ms, window_seconds):
    # Each observation samples for at most a window while its action runs and a window after it.
    return OBSERVATIONS * len(SLUGS) * (2 * (window_seconds * 1000 // interval_ms + 1) + 1)


class SwitchProbe(module.IdentityProbe):
    # Sampling and S9's two writers run in their own threads.
    ledger_lock = threading.RLock()

    def save(self):
        with self.ledger_lock:
            super().save()

    def record(self, label, status):
        with self.ledger_lock:
            super().record(label, status)

    def configure(self, interval_ms, window_seconds):
        assert type(interval_ms) is int and 100 <= interval_ms <= 10_000, "Sampling interval out of range"
        assert type(window_seconds) is int and 1 <= window_seconds <= 600, "Observation window out of range"
        planned = planned_samples(interval_ms, window_seconds)
        assert planned <= MAX_PLANNED_SAMPLES, "Planned samples exceed the probe's invocation bound"
        self.interval, self.window = interval_ms / 1000, window_seconds
        self.limited, self.mends, self.markers = False, 0, {BASE, STALE, NEXT, FRESH, LATE, LEFT, RIGHT}
        self.ledger["parameters"] = {"interval_ms": interval_ms, "window_seconds": window_seconds,
                                     "planned_samples": planned}
        self.ledger["outcomes"], self.ledger["timelines"], self.ledger["versions"] = {}, {}, {}
        self.save()

    def runtime_get(self, path):
        assert re.fullmatch(r"[a-z]{20}", self.target["projectRef"]) and re.fullmatch(r"/functions/v1/eb-switch-[0-9]", path)
        request = urllib.request.Request("https://" + self.target["projectRef"] + ".supabase.co" + path, method="GET", headers={
            "Accept": "application/json", "Cache-Control": "no-store", "apikey": self.publishable})
        try:
            response = urllib.request.build_opener(module.module.NoRedirect).open(request, timeout=30)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.code, response.read(64 * 1024)

    def served(self, slug):
        """The marker one function served, or None with the reply's status (None if no reply)."""
        try:
            status, raw = self.runtime_get("/functions/v1/" + slug)
            body = json.loads(raw) if status == 200 else None
        except Exception:
            return None, None
        if status == 429:
            self.limited = True
        if not isinstance(body, dict):
            return None, status
        return (body.get("marker") if body.get("marker") in self.markers else "other"), status

    def observe(self, label, old, new, action=None):
        """Sample every function in rounds: up to a window while the action runs, then a full window
        after it returns, so the last rounds always follow the action's reply."""
        rounds, started = [], time.monotonic()
        first, done = threading.Event(), threading.Event()
        if action is None:
            done.set()

        def sample_round(pool):
            after = done.is_set()
            begin = time.monotonic()
            replies = dict(zip(SLUGS, pool.map(self.served, SLUGS)))
            rounds.append({"offset_ms": round((begin - started) * 1000), "end_ms": round((time.monotonic() - started) * 1000),
                           "after_action": after, "served": {slug: marker for slug, (marker, _) in replies.items()},
                           "unread_statuses": {slug: status for slug, (marker, status) in replies.items() if marker is None}})

        def sample():
            with concurrent.futures.ThreadPoolExecutor(len(SLUGS)) as pool:
                sample_round(pool)
                first.set()
                while not done.is_set() and time.monotonic() - started < self.window:
                    time.sleep(self.interval)
                    sample_round(pool)
                done.wait()
                settled = time.monotonic()
                while time.monotonic() - settled < self.window:
                    time.sleep(self.interval)
                    sample_round(pool)

        sampler = threading.Thread(target=sample, daemon=True)
        sampler.start()
        result = None
        try:
            if action is not None:
                assert first.wait(60), "The first sampling round did not finish"
                self.ledger["timelines"][label + "-action-ms"] = round((time.monotonic() - started) * 1000)
                result = action()
                self.ledger["timelines"][label + "-reply-ms"] = round((time.monotonic() - started) * 1000)
        finally:
            done.set()
            sampler.join()
        summary = summarize_rounds(rounds, old, new)
        self.ledger["timelines"][label] = rounds
        self.record(label + "-summary", summary)
        return summary, result, rounds[-1]["served"] if rounds else {}

    def managed(self, label, method, suffix, body=None, headers=None):
        status, value = self.change(label, method, suffix, body, headers)
        if status == 429:
            self.limited = True
        return status, value

    def functions(self, label):
        status, listing = self.request(label, "GET", "/v1/projects/" + self.target["projectRef"] + "/functions")
        if status == 429:
            self.limited = True
            return {}
        assert status == 200, "Function list unavailable"
        self.listed_ids = listed_ids(listing)
        return listed_versions(listing)

    def upload(self, label, slug, marker, bundle_only):
        boundary = "eb-switch-" + str(uuid.uuid4())
        suffix = "/functions/deploy?slug=" + slug + ("&bundleOnly=1" if bundle_only else "")
        return self.managed(label, "POST", suffix, upload_body(boundary, slug, marker),
                            {"Content-Type": "multipart/form-data; boundary=" + boundary})

    def stage(self, writer, marker, bundle_only=True):
        self.markers.add(marker)
        replies = {}
        for slug in SLUGS:
            status, reply = self.upload(writer + "-upload", slug, marker, bundle_only)
            assert 200 <= status < 300 and isinstance(reply, dict) and reply.get("slug") == slug, "Function upload failed"
            assert type(reply.get("version")) is int and isinstance(reply.get("id"), str), "Upload reply lacks identity"
            for field in ("entrypoint_path", "import_map"):
                assert reply.get(field) is not None, "Upload reply lacks switch metadata"
            assert not reply["import_map"] or reply.get("import_map_path") is not None, "Upload reply lacks switch metadata"
            replies[slug] = reply
        self.ledger["versions"][writer] = {slug: {"id": reply["id"], "version": reply["version"]} for slug, reply in replies.items()}
        self.save()
        return replies

    def switch(self, label, entries):
        status, reply = self.managed(label, "PUT", "/functions", entries)
        listed = self.functions(label + "-list")
        reply_versions = listed_versions(reply.get("functions")) if isinstance(reply, dict) else {}
        return status, reply_versions, listed

    def begin(self):
        self.limited = False

    def settle(self, outcomes):
        """Settle every question one step answers; a rate limit anywhere in the step leaves all unmeasured."""
        for question, outcome in outcomes:
            if self.limited:
                outcome = "rate-limited"
            self.ledger["outcomes"][question] = outcome
            self.record(question + "-outcome", outcome)
        self.limited = False

    def adopt_set(self, marker, replies):
        self.marker = marker
        self.entries = [switch_entry(replies[slug]) for slug in SLUGS]
        self.current = {slug: reply["version"] for slug, reply in replies.items()}

    def mend(self):
        """Make the probe whole again after a step changed it, by switching forward to a newly staged
        set: newer than anything earlier, so a provider that orders versions accepts it too."""
        marker = "mend" + "abcdefgh"[self.mends]
        self.mends += 1
        replies = self.stage("writer-" + marker, marker)
        versions = {slug: reply["version"] for slug, reply in replies.items()}
        summary, (status, _, listed), _ = self.observe(marker, self.marker, marker,
                                                       lambda: self.switch(marker + "-switch", [switch_entry(replies[slug]) for slug in SLUGS]))
        assert 200 <= status < 300 and all_at(listed, versions) and summary["final_new"] == len(SLUGS), "The probe set could not be made whole"
        self.adopt_set(marker, replies)
        self.limited = False

    def race(self, left, right):
        """Send both writers' complete switches together, after one ownership check."""
        self.owned()
        barrier, started = threading.Barrier(2), time.monotonic()
        path = "/v1/projects/" + self.target["projectRef"] + "/functions"

        def send(name, entries):
            barrier.wait(30)
            begin = round((time.monotonic() - started) * 1000)
            status, _ = self.request("s9-switch-" + name, "PUT", path, entries)
            if status == 429:
                self.limited = True
            return {"writer": name, "status": status, "start_ms": begin, "end_ms": round((time.monotonic() - started) * 1000)}

        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            return list(pool.map(send, ("left", "right"), (left, right)))

    def measure(self):
        self.setup()
        status, keys = self.request("switch-read-api-keys", "GET", "/v1/projects/" + self.target["projectRef"] + "/api-keys?reveal=true")
        assert status == 200 and isinstance(keys, list), "API key retrieval failed"
        self.publishable = next(value["api_key"] for value in keys if value.get("type") == "publishable")
        del keys

        base = self.stage("baseline", BASE, bundle_only=False)
        baseline = {slug: reply["version"] for slug, reply in base.items()}
        summary, _, _ = self.observe("baseline-served", STALE, BASE)
        assert summary["final_new"] == len(SLUGS), "The baseline never served on every function"

        stale = self.stage("writer-a", STALE)
        later = self.stage("writer-b", NEXT)
        self.begin()
        summary, _, _ = self.observe("s1-after-staging", BASE, NEXT)
        self.settle([("S1", staging_outcome(summary, self.functions("s1-list"), baseline))])

        self.adopt_set(NEXT, later)
        self.begin()
        summary, (status, reply_versions, listed), _ = self.observe(
            "s4-switch", BASE, NEXT, lambda: self.switch("s3-switch", self.entries))
        receipts = receipt_outcome({slug: reply["id"] for slug, reply in base.items()}, later,
                                   self.functions("s2-list"), self.listed_ids)
        self.settle([("S3", switch_outcome(status, reply_versions, listed, self.current)),
                     ("S4", serving_outcome(summary)), ("S2", receipts)])
        assert all_at(self.functions("s4-list"), self.current), "Writer B's switch never listed"
        if summary["final_new"] != len(SLUGS) or summary["other_markers"]:
            self.mend()

        self.begin()
        summary, (status, _, listed), _ = self.observe("s6-resend", NEXT, STALE, lambda: self.switch("s6-resend", self.entries))
        self.settle([("S6", resend_outcome(status, summary, listed, self.current))])
        if not unchanged(summary, listed, self.current):
            self.mend()

        # Nine versions newer than the published set, which a provider would accept on their own,
        # and one version that was never staged.
        fresh = self.stage("writer-c", FRESH)
        entries = [switch_entry(fresh[slug]) for slug in SLUGS]
        unknown = dict(entries[-1], version=max(reply["version"] for reply in fresh.values()) + 1000)
        self.begin()
        summary, (status, _, listed), _ = self.observe("s5-partial", self.marker, FRESH,
                                                       lambda: self.switch("s5-partial", entries[:-1] + [unknown]))
        self.settle([("S5", partial_outcome(status, summary, listed, self.current,
                                            {slug: reply["version"] for slug, reply in fresh.items()}))])
        if not unchanged(summary, listed, self.current):
            self.mend()

        stale_entries = [switch_entry(stale[slug]) for slug in SLUGS]
        self.begin()
        summary, (status, _, listed), _ = self.observe("s7-late-switch", self.marker, STALE,
                                                       lambda: self.switch("s7-late-switch", stale_entries))
        self.settle([("S7", refusal_outcome(status, summary, listed, self.current,
                                            {slug: reply["version"] for slug, reply in stale.items()}))])
        if not unchanged(summary, listed, self.current):
            self.mend()

        # Writer A uploads one function again after the switch, then switches naming that upload,
        # which is newer than anything published, so version ordering alone cannot refuse it.
        self.markers.add(LATE)
        self.begin()
        summary, (status, reply), _ = self.observe("s8-late-upload", self.marker, LATE,
                                                   lambda: self.upload("s8-late-upload", SLUGS[0], LATE, True))
        listed = self.functions("s8-list")
        self.ledger["versions"]["late-upload"] = {"status": status, "version": reply.get("version") if isinstance(reply, dict) else None}
        self.settle([("S8", late_upload_outcome(status, summary, listed, self.current))])
        changed = not unchanged(summary, listed, self.current)
        if changed:
            # The late upload already changed the running set, so a switch after it cannot be told
            # apart from the upload; S8's outcome already requires the timing rule.
            self.settle([("S10", "not-separable")])
        elif 200 <= status < 300 and isinstance(reply, dict) and type(reply.get("version")) is int:
            late_entries = [switch_entry(reply)] + self.entries[1:]
            target = dict(self.current, **{SLUGS[0]: reply["version"]})
            self.begin()
            summary, (status, _, listed), _ = self.observe("s10-late-newer-switch", self.marker, LATE,
                                                           lambda: self.switch("s10-late-newer-switch", late_entries))
            self.settle([("S10", refusal_outcome(status, summary, listed, self.current, target, expected_new=1))])
            changed = changed or not unchanged(summary, listed, self.current)
        else:
            self.settle([("S10", "unmeasured")])
        if changed:
            self.mend()

        left, right = self.stage("writer-left", LEFT), self.stage("writer-right", RIGHT)
        versions = {name: {slug: reply["version"] for slug, reply in replies.items()} for name, replies in (("left", left), ("right", right))}
        self.begin()
        summary, writes, final = self.observe("s9-concurrent", LEFT, RIGHT, lambda: self.race(
            [switch_entry(left[slug]) for slug in SLUGS], [switch_entry(right[slug]) for slug in SLUGS]))
        self.ledger["versions"]["concurrent"] = {"writes": writes,
                                                 "start_skew_ms": abs(writes[0]["start_ms"] - writes[1]["start_ms"])}
        self.settle([("S9", concurrent_outcome([write["status"] for write in writes], self.functions("s9-list"),
                                               versions["left"], versions["right"], summary, final))])
        self.ledger["measurement"] = "complete"
        self.save()


def run(probe, interval_ms, window_seconds):
    """Measure, then always clean up; the exit code reports only completion."""
    failed = False
    try:
        probe.configure(interval_ms, window_seconds)
        probe.measure()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        failure = {"stage": "measurement", "type": type(error).__name__}
        failure["locations"] = [{"file": str(Path(frame.filename).relative_to(probe.repo_root)), "line": frame.lineno, "function": frame.name}
                                for frame in traceback.extract_tb(error.__traceback__) if Path(frame.filename).is_relative_to(probe.repo_root)]
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Function switch measurement incomplete:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Cleanup incomplete; private ownership receipt retained.", flush=True)
    print("Function switch measurement and cleanup " + ("incomplete." if failed else "complete."), flush=True)
    return 1 if failed else 0


INPUTS = ("packages/feasibility/probes/hosted-function-switch.py", "packages/feasibility/probes/switch-function.js",
          "packages/feasibility/probes/hosted-identity.py", "packages/feasibility/probes/hosted-provisioning.py",
          "packages/feasibility/hosted-guard.ts", "packages/feasibility/src/hosted-target.ts",
          "packages/feasibility/src/disposable-target.ts", "bun.lock")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.add_argument("--interval-ms", type=int, required=True)
    parser.add_argument("--window-seconds", type=int, required=True)
    arguments = parser.parse_args()
    os.umask(0o077)
    # The offline controls pass before any credential is read.
    subprocess.run([sys.executable, str(Path(__file__).resolve().parents[1] / "tests" / "function-switch-controls.py")],
                   stdin=subprocess.DEVNULL, check=True, timeout=30, capture_output=True)
    # The run is attributable only to committed sources: each input tracked and unchanged from HEAD.
    root = Path(__file__).resolve().parents[3]
    subprocess.run(["git", "ls-files", "--error-unmatch", "--", *INPUTS], cwd=root, check=True, capture_output=True)
    subprocess.run(["git", "diff", "--quiet", "HEAD", "--", *INPUTS], cwd=root, check=True)
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    common = Path(subprocess.check_output(["git", "rev-parse", "--git-common-dir"], text=True).strip())
    with (common / "hosted-validation.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        probe = SwitchProbe(json.load(sys.stdin))
        for relative in INPUTS:
            source = probe.repo_root / relative
            target = probe.directory / "source" / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(source.read_bytes())
            probe.ledger["source_inputs"][relative] = hashlib.sha256(source.read_bytes()).hexdigest()
        probe.ledger["source_commit"] = head
        probe.ledger["switch_started_utc"] = datetime.now(timezone.utc).isoformat()
        probe.save()

        def interrupted(_signum, _frame):
            raise KeyboardInterrupt

        signal.signal(signal.SIGTERM, interrupted)
        signal.signal(signal.SIGHUP, interrupted)
        code = run(probe, arguments.interval_ms, arguments.window_seconds)
        changed = [relative for relative in INPUTS
                   if hashlib.sha256((probe.repo_root / relative).read_bytes()).hexdigest() != probe.ledger["source_inputs"][relative]]
        if changed:
            probe.ledger.setdefault("failures", []).append({"stage": "sources", "changed": changed})
            probe.save()
            print("Probe sources changed during the run; results are not attributable.", flush=True)
            code = 1
        sys.exit(code)
