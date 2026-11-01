"""Credential-free rejection controls for the opt-in worker proof controller."""
import importlib.util
import json
from pathlib import Path

spec = importlib.util.spec_from_file_location("hosted_worker", Path(__file__).with_name("hosted-worker.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def echo_control(headers, present, succeeds, status=200, timed_out=False, errored=False):
    probe = object.__new__(module.WorkerProbe)
    calls, records = [], []
    marker, public = "Bearer synthetic-control", "synthetic-public-control"

    def query(label, sql, parameters=None, read_only=False):
        calls.append((label, sql, parameters, read_only))
        if label.endswith("-enqueue"):
            assert parameters[0] == "https://httpbingo.org/anything"
            assert json.loads(parameters[1]) == {"Authorization": marker, "apikey": public, "Content-Type": "application/json"}
            return [{"id": 12}]
        if label.endswith("-observe"):
            assert parameters == [12] and read_only
            return [{"status_code": status, "timed_out": timed_out, "errored": errored, "content": json.dumps({"headers": headers})}]
        assert label.endswith("-cleanup") and parameters == [12]

    probe.query = query
    probe.record = lambda *values: records.append(values)
    failed = False
    try:
        probe.echo("worker-control", "https://httpbingo.org/anything", marker, public, present)
    except AssertionError:
        failed = True
    assert failed is not succeeds
    assert not any("synthetic-control" in json.dumps(value) for value in records)
    assert len(calls) == (3 if succeeds else 2)


positive = {"Authorization": ["Bearer synthetic-control"], "Apikey": ["synthetic-public-control"]}
negative = {"Apikey": "synthetic-public-control"}
echo_control(positive, True, True)
echo_control(negative, False, True)
echo_control(positive, False, False)
echo_control(negative, True, False)
echo_control({}, False, False)
echo_control({**positive, "Apikey": "wrong-control"}, True, False)
echo_control(positive, True, False, status=307)
echo_control(positive, True, False, timed_out=True)
echo_control(positive, True, False, errored=True)

# A failed redirect proof must prevent configuration or activation.
probe = object.__new__(module.WorkerProbe)
probe.seed = "synthetic-protected-project-reference"
order = []
for method in ("credentials", "deploy", "authentication", "seed_history", "job_faults", "delivery", "retention", "scheduler", "metrics"):
    setattr(probe, method, lambda name=method: order.append(name))


def refuse_redirect():
    raise AssertionError("synthetic-redirect-refusal")


probe.redirect_controls = refuse_redirect
try:
    probe.scenarios()
except AssertionError as error:
    assert str(error) == "synthetic-redirect-refusal"
assert order == ["credentials", "deploy", "authentication", "seed_history", "job_faults", "delivery", "retention"]
assert probe.seed == "synthetic-protected-project-reference"

# No credential parameter may be sent before a successful separate logging check.
probe = object.__new__(module.WorkerProbe)
queries = []


def unsafe_query(*args, **kwargs):
    queries.append((args, kwargs))
    return [{"safe": False}] if len(queries) == 1 else []


probe.query = unsafe_query
probe.record = lambda *_args: None
try:
    probe.scheduler()
except AssertionError as error:
    assert str(error) == "Scheduler connection logging is unsafe"
assert len(queries) == 2 and all(len(args) == 2 and kwargs == {} for args, kwargs in queries)
# A networking denial must be the exact schema refusal for every endpoint and
# principal; an arbitrary gateway error does not establish the boundary.
for status, body, succeeds in ((406, {"code": "PGRST106"}, True),
                               (200, {"code": "PGRST106"}, False),
                               (406, {"code": "PGRST202"}, False), (406, None, False)):
    probe = object.__new__(module.WorkerProbe)
    probe.publishable = "synthetic-public-control"
    probe.target = {"projectRef": "abcdefghijklmnopqrst"}
    probe.tokens = {"viewer": "synthetic-user-control"}
    probe.owned = lambda: None
    probe.record = lambda *_args: None
    calls = []

    def request(label, method, path, data, headers, origin):
        calls.append(label)
        assert headers.get("Accept-Profile", headers.get("Content-Profile")) == "net"
        assert ("Authorization" in headers) == ("-user-" in label)
        return status, body

    probe.request = request
    failed = False
    try:
        probe.private_network_denials()
    except AssertionError:
        failed = True
    assert failed is not succeeds and len(calls) == (8 if succeeds else 1)


# Runtime evidence must reject invalid or incomplete measurements. Reuse the
# supported UTC-Z wire format; query success alone is not a resource-budget pass.
metric_controls = 0
valid = {"cpu": "12", "memory": "4096", "reason": "EarlyDrop"}
for status, body, succeeds in (
    (200, {"result": [valid]}, True),
    (200, {"result": [{"cpu": "1999", "memory": "268435455", "reason": "EventLoopCompleted"}]}, True),
    (400, {"result": [valid]}, False),
    (200, {"error": "synthetic-error", "result": [valid]}, False),
    (200, {"result": None}, False),
    (200, {"result": []}, False),
    (200, {"result": [valid] * 100}, False),
    (200, {"result": [None]}, False),
    (200, {"result": [{**valid, "extra": "unexpected"}]}, False),
    (200, {"result": [{**valid, "cpu": 12}]}, False),
    (200, {"result": [{**valid, "cpu": "-1"}]}, False),
    (200, {"result": [{**valid, "memory": "1.5"}]}, False),
    (200, {"result": [{**valid, "cpu": "2000"}]}, False),
    (200, {"result": [{**valid, "memory": "268435456"}]}, False),
    (200, {"result": [{**valid, "memory": "0"}]}, False),
    (200, {"result": [{**valid, "reason": "WallClockTime"}]}, False),
    (200, {"result": [{**valid, "reason": "TerminationRequested"}]}, False),
):
    probe = object.__new__(module.WorkerProbe)
    probe.function_id = "00000000-0000-4000-8000-000000000001"
    probe.target = {"projectRef": "abcdefghijklmnopqrst"}
    probe.ledger = {"worker_started_utc": "2026-01-02T03:04:05.123456+00:00"}
    records, calls = [], []
    probe.record = lambda *values: records.append(values)

    def metric_request(label, method, path):
        calls.append(label)
        assert method == "GET"
        query = module.urllib.parse.parse_qs(module.urllib.parse.urlsplit(path).query)
        assert query["iso_timestamp_start"] == ["2026-01-02T03:04:05Z"]
        assert module.re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", query["iso_timestamp_end"][0])
        return status, body

    probe.request = metric_request
    sleep = module.time.sleep
    module.time.sleep = lambda _seconds: None
    failed = False
    try:
        probe.metrics()
    except AssertionError:
        failed = True
    finally:
        module.time.sleep = sleep
    assert failed is not succeeds
    assert bool(records) is succeeds
    assert len(calls) == (12 if body.get("result") == [] else 1)
    metric_controls += 1

print(f"Managed worker controller: {15 + metric_controls} local rejection/positive controls pass; no network or credentials loaded.")
