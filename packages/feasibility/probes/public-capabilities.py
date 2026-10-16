"""Explicit public endpoint checks; never reads hosted profiles or personal data."""

import argparse
import base64
from datetime import datetime, timezone
import hashlib
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request(url, method="GET", headers=None):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname not in ("bridge.simplefin.org", "beta-bridge.simplefin.org", "fonts.googleapis.com", "fonts.gstatic.com") or parsed.username or parsed.password or parsed.port not in (None, 443) or parsed.fragment:
        raise ValueError("Unapproved public endpoint")
    outgoing = {"User-Agent": "Mozilla/5.0", **(headers or {})}
    if "Authorization" in outgoing and parsed.hostname not in ("bridge.simplefin.org", "beta-bridge.simplefin.org"):
        raise ValueError("Demo credential destination refused")
    req = urllib.request.Request(url, method=method, data=b"" if method == "POST" else None, headers=outgoing)
    try:
        response = urllib.request.build_opener(NoRedirect).open(req, timeout=20)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        raw = response.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            raise ValueError("Public response too large")
        return response.status, raw


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-public-network", action="store_true", required=True)
    parser.add_argument("--simplefin-channel", choices=["production", "beta-demo"], default="production")
    args = parser.parse_args()
    report = {"observed_utc": datetime.now(timezone.utc).isoformat(), "simplefin_channel": args.simplefin_channel, "checks": []}
    failed = False
    try:
        host = "bridge.simplefin.org" if args.simplefin_channel == "production" else "beta-bridge.simplefin.org"
        origin = "https://" + host
        status, raw = request(origin + "/simplefin/info")
        report["checks"].append({"check": "simplefin-info-http", "status": status})
        assert status == 200
        info = json.loads(raw)
        assert status == 200 and isinstance(info.get("versions"), list)
        assert all(isinstance(v, str) and re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,2}", v) for v in info["versions"])
        report["checks"].append({"check": "simplefin-info", "status": status, "versions": info["versions"]})
        # Official reusable demo only. No user-supplied token or account is accepted.
        claim = origin + "/simplefin/claim/demo"
        if args.simplefin_channel == "beta-demo":
            status, guide = request(origin + "/info/developers")
            assert status == 200
            match = re.search(r"SETUP_TOKEN='([A-Za-z0-9+/=]+)'", guide.decode())
            assert match
            claim = base64.b64decode(match[1], validate=True).decode()
            target = urllib.parse.urlsplit(claim)
            assert target.scheme == "https" and target.netloc == host and re.fullmatch(r"/simplefin/claim/DEMO-v2-[A-Za-z0-9]+", target.path)
            assert not target.query and not target.fragment
        status, raw = request(claim, "POST")
        report["checks"].append({"check": "simplefin-demo-claim", "status": status})
        assert status == 200
        access = urllib.parse.urlsplit(raw.decode())
        assert access.scheme == "https" and access.hostname == host and access.port in (None, 443)
        assert access.path == "/simplefin" and not access.query and not access.fragment
        assert access.username and access.password
        auth = base64.b64encode((urllib.parse.unquote(access.username) + ":" + urllib.parse.unquote(access.password)).encode()).decode()
        for version in ("1", "2"):
            if not any(v.split(".")[0] == version for v in info["versions"]):
                continue
            status, raw = request(origin + "/simplefin/accounts?version=" + version, headers={"Authorization": "Basic " + auth})
            body = json.loads(raw)
            assert status == 200 and isinstance(body.get("accounts"), list)
            report["checks"].append({"check": "simplefin-demo-accounts", "version": version, "status": status,
                                      "has_legacy_errors": isinstance(body.get("errors"), list), "has_structured_errors": isinstance(body.get("errlist"), list),
                                      "has_connections": isinstance(body.get("connections"), list), "accounts": len(body["accounts"]),
                                      "all_accounts_have_connection": all(isinstance(a.get("conn_id"), str) for a in body["accounts"])})
    except Exception as error:
        failed = True
        report["checks"].append({"check": "simplefin", "failure_type": type(error).__name__})
    try:
        status, raw = request("https://fonts.googleapis.com/css2?family=Noto+Sans&text=Budget%20Presupuesto&display=swap")
        assert status == 200
        urls = re.findall(r"url\((https://fonts\.gstatic\.com/[^)]+)\)", raw.decode())
        assert urls
        report["checks"].append({"check": "font-css-without-key", "status": status, "font_urls": len(urls)})
        for url in urls:
            status, raw = request(url)
            assert status == 200 and raw[:4] in (b"wOF2", b"wOFF", b"\x00\x01\x00\x00")
            report["checks"].append({"check": "font-delivery", "status": status, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()})
    except Exception as error:
        failed = True
        report["checks"].append({"check": "fonts", "failure_type": type(error).__name__})
    print(json.dumps(report, indent=2))
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
