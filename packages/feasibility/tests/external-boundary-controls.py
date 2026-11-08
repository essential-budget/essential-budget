"""Offline effect-boundary controls; no credentials or external connections."""

from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parents[1] / "probes" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


public = load("public_capabilities", "public-capabilities.py")
observations = load("keep_alive", "keep-alive.py")


class Boundaries(unittest.TestCase):
    def test_public_allowlist_before_network(self):
        with patch.object(urllib.request, "build_opener", side_effect=AssertionError("network reached")):
            for url in ["http://bridge.simplefin.org/simplefin/info", "https://bridge.simplefin.org.attacker.invalid/", "https://fixture:secret@bridge.simplefin.org/", "https://127.0.0.1/", "https://fonts.gstatic.com:444/", "https://fonts.gstatic.com/#fragment"]:
                with self.assertRaises(ValueError):
                    public.request(url)
            with self.assertRaises(ValueError):
                public.request("https://fonts.gstatic.com/font", headers={"Authorization": "Basic synthetic"})

    def test_no_redirect_handler(self):
        self.assertIsNone(public.NoRedirect().redirect_request(None, None, 302, "", {}, "https://attacker.invalid/"))

    def test_body_bound(self):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *_): return None
            def read(self, limit): return b"x" * limit
        with patch.object(urllib.request.OpenerDirector, "open", return_value=Response()):
            with self.assertRaises(ValueError):
                public.request("https://fonts.gstatic.com/font")

    def test_collect_refuses_early_before_network_even_when_contaminated(self):
        probe = object.__new__(observations.Observation)
        probe.repo_root = Path(__file__).resolve().parents[3]
        probe.ledger = {"phase": "observing", "contaminated": True, "observation_started_utc": datetime.now(timezone.utc).isoformat()}
        with patch.object(probe, "owned", side_effect=AssertionError("network reached")):
            with self.assertRaisesRegex(AssertionError, "incomplete"):
                probe.collect()

    def test_self_tick_never_contacts_data_plane(self):
        probe = object.__new__(observations.Observation)
        probe.target = {"projectRef": "synthetic"}
        probe.ledger = {"phase": "observing", "arm": "self", "observation_ends_utc": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()}
        with patch.object(probe, "save"), patch.object(probe, "owned"), patch.object(probe, "guard"), patch.object(probe, "record"), patch.object(probe, "ping", side_effect=AssertionError("data-plane reached")), patch.object(probe, "request", return_value=(200, {"status": "ACTIVE_HEALTHY"})) as request:
            probe.tick()
            self.assertEqual(request.call_args.args[1:3], ("GET", "/v1/projects/synthetic"))

    def test_desktop_tick_stops_at_deadline(self):
        probe = object.__new__(observations.Observation)
        probe.target = {"projectRef": "synthetic"}
        probe.ledger = {"phase": "observing", "arm": "desktop", "observation_ends_utc": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()}
        with patch.object(probe, "owned"), patch.object(probe, "guard"), patch.object(probe, "record"), patch.object(probe, "ping", side_effect=AssertionError("data-plane reached")), patch.object(probe, "request", return_value=(200, {"status": "ACTIVE_HEALTHY"})):
            probe.tick()

    def test_desktop_tick_performs_activity_within_window(self):
        probe = object.__new__(observations.Observation)
        probe.target = {"projectRef": "synthetic"}
        probe.ledger = {"phase": "observing", "arm": "desktop", "observation_ends_utc": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()}
        with patch.object(probe, "save"), patch.object(probe, "owned"), patch.object(probe, "guard"), patch.object(probe, "record"), patch.object(probe, "ping") as ping, patch.object(probe, "request", return_value=(200, {"status": "ACTIVE_HEALTHY"})):
            probe.tick()
            ping.assert_called_once_with("desktop-activity")
            probe.tick()
            ping.assert_called_once_with("desktop-activity")

    def test_uncertain_dispatch_is_not_replayed_on_restart(self):
        probe = object.__new__(observations.Observation)
        probe.target = {"projectRef": "synthetic"}
        probe.ledger = {"phase": "observing", "arm": "desktop", "observation_ends_utc": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()}
        with patch.object(probe, "save") as save, patch.object(probe, "owned", side_effect=TimeoutError) as owned:
            with self.assertRaises(TimeoutError): probe.tick()
            save.assert_called_once()
            probe.tick()
            owned.assert_called_once()

    def test_watcher_refuses_self_and_exits_at_desktop_deadline(self):
        probe = object.__new__(observations.Observation)
        probe.ledger = {"arm": "self"}
        with self.assertRaises(AssertionError): probe.watch()
        probe.ledger = {"arm": "desktop", "observation_ends_utc": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()}
        with patch.object(probe, "tick", side_effect=AssertionError("tick reached")), patch.object(probe, "record") as record:
            probe.watch()
            record.assert_called_once_with("desktop-watcher", "deadline-stopped")

    def test_watcher_retains_failure_then_stops_without_replaying_it(self):
        end = datetime.now(timezone.utc)
        times = iter([end - timedelta(seconds=1), end + timedelta(seconds=1)])
        class Clock(datetime):
            @classmethod
            def now(cls, *_): return next(times)
        probe = object.__new__(observations.Observation)
        probe.ledger = {"arm": "desktop", "observation_ends_utc": end.isoformat()}
        with patch.object(observations, "datetime", Clock), patch.object(observations.time, "sleep") as sleep, patch.object(probe, "tick", side_effect=TimeoutError) as tick, patch.object(probe, "record") as record:
            probe.watch()
            tick.assert_called_once()
            sleep.assert_called_once_with(60)
            self.assertEqual(record.call_args_list[0].args, ("desktop-attempt-failed", "TimeoutError"))
            self.assertEqual(record.call_args_list[1].args, ("desktop-watcher", "deadline-stopped"))


if __name__ == "__main__":
    unittest.main()
