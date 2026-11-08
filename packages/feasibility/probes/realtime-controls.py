"""Local subprocess controls for the opt-in managed Realtime controller."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

spec = importlib.util.spec_from_file_location("hosted_realtime", Path(__file__).with_name("hosted-realtime.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def run(program, succeeds, expected_queries=0, timeout=2):
    probe = object.__new__(module.RealtimeProbe)
    probe.ledger = {}
    checks = []
    queries = []
    probe.query = lambda *args: queries.append(args)
    probe.record = lambda *args: checks.append(args)
    probe.save = lambda: None
    child = subprocess.Popen([sys.executable, "-c", program], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
    failed = False
    try:
        probe.runtime_protocol(child, "synthetic-budget", {"viewer": {"userId": "synthetic-viewer"}}, timeout)
    except (AssertionError, json.JSONDecodeError):
        failed = True
    finally:
        if child.poll() is None:
            child.kill()
        child.wait(timeout=5)
        child.stdin.close()
        child.stdout.close()
        child.stderr.close()
    assert failed is not succeeds
    assert len(queries) == expected_queries
    assert "PRIVATE_DIAGNOSTIC" not in json.dumps(checks) + json.dumps(probe.ledger)
    if succeeds:
        assert probe.ledger["scenarios"] == "passed"
        assert queries[0][2] == ["synthetic-budget", "synthetic-viewer"]
    return probe.ledger


prefix = "import os,sys,json,time; "
valid = json.dumps({"kind": "check", "check": "realtime-control", "elapsedMs": 1}) + "\n" + json.dumps({"kind": "revoke-viewer"}) + "\n"
finish = "assert json.loads(sys.stdin.readline())=={'revoked':True}; print(json.dumps({'kind':'complete'}),flush=True)"
ledger = run(prefix + "os.write(2,b'PRIVATE_DIAGNOSTIC'); os.write(1," + repr(valid.encode()) + "); " + finish, True, 1)
assert ledger["runtime_diagnostics"]["bytes"] == len("PRIVATE_DIAGNOSTIC")
run(prefix + "os.write(1," + repr(valid[:10].encode()) + "); time.sleep(.03); os.write(1," + repr(valid[10:].encode()) + "); " + finish, True, 1)
run(prefix + "print(json.dumps({'kind':'check','check':'realtime-control','credential':'PRIVATE_DIAGNOSTIC'}),flush=True)", False)
run(prefix + "print(json.dumps({'kind':'check','check':'realtime-control','elapsedMs':True}),flush=True)", False)
run(prefix + "os.write(1," + repr((valid + json.dumps({"kind": "revoke-viewer"}) + "\n").encode()) + "); sys.stdin.readline(); time.sleep(1)", False, 1)
run(prefix + "os.write(1,b'{\"kind\":\"complete\"}')", False)
run(prefix + "os.write(1,b'x'*200000); time.sleep(1)", False)
run(prefix + "print(json.dumps({'kind':'failed'}),flush=True)", False)
run(prefix + "time.sleep(2)", False, timeout=.1)
print("Managed Realtime controller: nine local subprocess controls pass; no network or credentials loaded.")
