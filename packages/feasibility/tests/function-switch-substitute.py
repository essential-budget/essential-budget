"""Local-only driver for the function switch measurement against a loopback substitute; no hosted access."""

import importlib.util
import json
from pathlib import Path
import sys
import urllib.error
import urllib.request

sys.dont_write_bytecode = True

source = Path(__file__).resolve().parents[1] / "probes" / "hosted-function-switch.py"
spec = importlib.util.spec_from_file_location("hosted_function_switch", source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
port = int(sys.argv[1])
assert 1024 <= port <= 65535
local = "http://127.0.0.1:" + str(port)


def open_local(request):
    try:
        response = urllib.request.build_opener(module.module.module.NoRedirect).open(request, timeout=10)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        return response.code, response.read(1024 * 1024)


class LocalSwitchProbe(module.SwitchProbe):
    def request(self, label, method, path, body=None, headers=None, origin=None):
        assert origin is None, "Only Management API calls go through request here"
        assert path.startswith("/") and not path.startswith("//")
        outgoing = {"Accept": "application/json", "Authorization": "Bearer " + self.token}
        if body is not None and not isinstance(body, bytes):
            outgoing["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        outgoing.update(headers or {})
        status, raw = open_local(urllib.request.Request(local + path, data=body, method=method, headers=outgoing))
        self.record(label, status)
        return status, json.loads(raw) if raw else None

    def runtime_get(self, path):
        assert path.startswith("/functions/v1/eb-switch-")
        return open_local(urllib.request.Request(local + "/__runtime" + path, method="GET", headers={
            "Accept": "application/json", "Cache-Control": "no-store", "apikey": self.publishable}))


probe = LocalSwitchProbe(json.load(sys.stdin), state_root=sys.argv[2])
probe.ledger["mode"] = "local-function-switch-rehearsal"
probe.save()
sys.exit(module.run(probe, int(sys.argv[3]), int(sys.argv[4])))
