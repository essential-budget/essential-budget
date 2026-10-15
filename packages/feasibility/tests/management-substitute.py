"""Local-only driver for the shared Management API scenarios; no hosted access."""

import importlib.util
import json
from pathlib import Path
import sys
import urllib.error
import urllib.request

sys.dont_write_bytecode = True

source = Path(__file__).resolve().parents[1] / "probes" / "hosted-provisioning.py"
spec = importlib.util.spec_from_file_location("hosted_provisioning", source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
port = int(sys.argv[1])
assert 1024 <= port <= 65535


class LocalProbe(module.Probe):
    def request(self, label, method, path, body=None, headers=None, origin=None):
        assert origin is None, "Hosted runtime calls are outside this local contract"
        assert path.startswith("/") and not path.startswith("//")
        outgoing = {"Authorization": "Bearer " + self.token}
        if body is not None and not isinstance(body, bytes):
            outgoing["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        outgoing.update(headers or {})
        request = urllib.request.Request("http://127.0.0.1:" + str(port) + path,
                                         data=body, method=method, headers=outgoing)
        try:
            response = urllib.request.build_opener(module.NoRedirect).open(request, timeout=10)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            status, raw = response.code, response.read(1024 * 1024)
        self.record(label, status)
        return status, json.loads(raw) if raw else None

    def run_hosted_runtime(self):
        self.record("auth-realtime-edge-runtime", "not-run-in-local-management-contract")
        return True


probe = LocalProbe(json.load(sys.stdin), state_root=sys.argv[2])
probe.ledger["mode"] = "local-management-contract"
try:
    probe.run_scenarios()
finally:
    probe.cleanup()
print("Local Management API scenarios passed; hosted runtime evidence is separate")
