"""Opt-in credential persistence across two actual interactive Windows boots."""

import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
RECEIPT = ROOT / ".local/database-baseline/windows-credential-relogon.json"


def interactive_boot():
    if os.name != "nt":
        raise RuntimeError("This fixture requires an interactive Windows desktop")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    user = ctypes.WinDLL("user32", use_last_error=True)
    session = wintypes.DWORD()
    session_id = kernel.ProcessIdToSessionId
    session_id.argtypes = [wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    session_id.restype = wintypes.BOOL
    station = user.GetProcessWindowStation
    station.argtypes = []
    station.restype = wintypes.HANDLE

    class Flags(ctypes.Structure):
        _fields_ = [("inherit", wintypes.BOOL), ("reserved", wintypes.BOOL), ("flags", wintypes.DWORD)]

    information = user.GetUserObjectInformationW
    information.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p,
                            wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    information.restype = wintypes.BOOL
    flags = Flags()
    required = wintypes.DWORD()
    if (not session_id(os.getpid(), ctypes.byref(session)) or not session.value
            or not information(station(), 1, ctypes.byref(flags), ctypes.sizeof(flags), ctypes.byref(required))
            or required.value != ctypes.sizeof(flags) or not flags.flags & 1):
        raise RuntimeError("A visible interactive window station is required")
    boot = subprocess.check_output([
        "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
        "(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o')",
    ], timeout=30, text=True).strip()
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z", boot):
        raise RuntimeError("Windows boot identity is unavailable")
    return {"boot": boot, "session": session.value}


def publish_new(value):
    descriptor, name = tempfile.mkstemp(prefix="credential-relogon-", dir=RECEIPT.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as output:
            json.dump(value, output)
            output.flush()
            os.fsync(output.fileno())
        move = ctypes.WinDLL("kernel32", use_last_error=True).MoveFileExW
        move.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD]
        move.restype = wintypes.BOOL
        if not move(name, str(RECEIPT), 8):  # WRITE_THROUGH, never replace a prior run
            raise RuntimeError("Credential restart receipt publication failed")
    finally:
        if os.path.exists(name):
            os.unlink(name)


def main(stage):
    observation = interactive_boot()
    suite = runpy.run_path(str(ROOT / "scripts/check-local-secrets.py"))["LocalKeychainTests"]
    suite.setUpClass()
    check = suite()
    if stage == "prepare":
        if RECEIPT.exists():
            raise RuntimeError("Credential restart receipt must be fresh")
        try:
            first = check.own()
            second = check.own("application")
            control = check.own()
            # All three exact scopes are durably recorded as owned before mutation.
            # The cleanup callbacks intentionally wait for the second desktop boot.
            values = [check.success("create", first)["fingerprint"],
                      check.success("create", second, "application")["fingerprint"]]
            check.assertNotEqual(*values)
            check.assertEqual(check.success("session-control", control), {"sessionControlPresent": True})
            publish_new({"schemaVersion": 1, "observation": observation,
                         "ledger": suite.ledger.relative_to(ROOT).as_posix(),
                         "persistent": [{"installation": first, "purpose": "supervisor", "fingerprint": values[0]},
                                        {"installation": second, "purpose": "application", "fingerprint": values[1]}],
                         "sessionControl": control})
            print(json.dumps({"prepared": True, "persistentItems": 2, "sessionControlPresent": True}))
        except BaseException:
            check.doCleanups()
            suite.tearDownClass()
            raise
        return
    receipt = json.loads(RECEIPT.read_text(encoding="utf-8"))
    if receipt.get("schemaVersion") != 1 or receipt["observation"]["boot"] == observation["boot"]:
        raise RuntimeError("Credential persistence requires a second actual Windows boot")
    if not re.fullmatch(r"\.local/database-baseline/local-secrets-owned-[a-z0-9_]+\.owned\.jsonl", receipt["ledger"]):
        raise RuntimeError("Credential restart ownership ledger is invalid")
    ledger = ROOT / receipt["ledger"]
    items = [json.loads(line) for line in ledger.read_text().splitlines()]
    expected = [{"installation": item["installation"], "purpose": item["purpose"]}
                for item in receipt["persistent"]]
    expected.append({"installation": receipt["sessionControl"], "purpose": "supervisor"})
    if len(expected) != 3 or len(receipt["persistent"]) != 2 or items != expected:
        raise RuntimeError("Credential restart ownership does not match the recorded scopes")
    for item in items:
        if str(uuid.UUID(item["installation"])) != item["installation"] or item["purpose"] not in ("supervisor", "application"):
            raise RuntimeError("Invalid credential restart scope")
    suite.owned = [(item["installation"], item["purpose"]) for item in items]
    try:
        for item in receipt["persistent"]:
            check.assertRegex(item["fingerprint"], r"^[0-9a-f]{64}$")
            check.assertEqual(check.success("read", item["installation"], item["purpose"]),
                              {"fingerprint": item["fingerprint"]})
            check.assertEqual(check.invoke("create", item["installation"], item["purpose"]),
                              (1, b"", b"AlreadyExists\n"))
        check.assertEqual(check.success("read", receipt["sessionControl"]), {"missing": True})
    finally:
        for installation, purpose in suite.owned:
            check.remove_owned(installation, purpose)
        suite.tearDownClass()
    print(json.dumps({"rebootPersistence": True, "interactive": True,
                      "sessionControlAbsent": True, "ownedScopesAbsent": 3}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-keychain-validation", action="store_true", required=True)
    parser.add_argument("--stage", choices=("prepare", "verify"), required=True)
    main(parser.parse_args().stage)
