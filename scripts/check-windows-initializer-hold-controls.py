"""Portable refusal controls for the packaged initializer fixture."""
import importlib.util,json,subprocess,sys,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

class Api:
    def __init__(self):self.suspended=[];self.resumed=[];self.closed=[];self.fail_open=False;self.foreign=False
    def OpenProcess(self,*_):return 900
    def GetProcessTimes(self,handle,created,*_):created._obj.dwLowDateTime=9;return True
    def WaitForSingleObject(self,*_):return 258
    def OpenThread(self,rights,inherit,tid):return 0 if self.fail_open and tid==12 else tid
    def GetProcessIdOfThread(self,handle):return 8 if self.foreign and handle==12 else 3
    def SuspendThread(self,handle):self.suspended.append(handle);return 0
    def ResumeThread(self,handle):self.resumed.append(handle);return 1
    def CloseHandle(self,handle):self.closed.append(handle);return True

class HoldControls(unittest.TestCase):
    def fixture(self):
        hold=module.InitializerHold.__new__(module.InitializerHold);hold.child=SimpleNamespace(pid=2,poll=lambda:None)
        hold.probe=Path('synthetic-probe');hold.executable=Path('synthetic-initdb');hold.process=None;hold.threads=[];hold.api=Api()
        snapshots=iter([[(11,3)],[(11,3),(12,3)],[(11,3),(12,3)]])
        hold.snapshot=lambda processes:[(3,2,'initdb.exe')] if processes else next(snapshots)
        return hold
    def call(self,hold):
        with patch.object(module.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout=json.dumps({'verified':True,'pid':3,'creation':9}).encode())):
            hold.pause()
    def test_newly_observed_thread_is_also_held_before_progress_can_be_claimed(self):
        hold=self.fixture();self.call(hold)
        self.assertEqual(hold.api.suspended,[11,12]);hold.resume()
        self.assertEqual(hold.api.resumed,[12,11]);self.assertCountEqual(hold.api.closed,[11,12,900])
    def test_new_thread_open_failure_releases_only_previously_held_threads(self):
        hold=self.fixture();hold.api.fail_open=True
        with self.assertRaisesRegex(RuntimeError,'Owned initializer thread unavailable'):self.call(hold)
        self.assertEqual(hold.api.suspended,[11]);self.assertEqual(hold.api.resumed,[11]);self.assertCountEqual(hold.api.closed,[11,900])
    def test_foreign_thread_never_receives_suspend_or_resume(self):
        hold=self.fixture();hold.api.foreign=True
        with self.assertRaisesRegex(RuntimeError,'Initializer thread identity changed'):self.call(hold)
        self.assertEqual(hold.api.suspended,[11]);self.assertEqual(hold.api.resumed,[11]);self.assertCountEqual(hold.api.closed,[11,12,900])
    def test_lost_suspend_count_cannot_report_a_verified_resume(self):
        hold=self.fixture();self.call(hold)
        hold.api.ResumeThread=lambda handle:0
        with self.assertRaisesRegex(RuntimeError,'Owned initializer thread did not resume'):hold.resume()
        self.assertCountEqual(hold.api.closed,[11,12,900]);self.assertIsNone(hold.process)
    def test_additional_suspend_count_cannot_report_a_verified_resume(self):
        hold=self.fixture();self.call(hold)
        hold.api.ResumeThread=lambda handle:2
        with self.assertRaisesRegex(RuntimeError,'Owned initializer thread did not resume'):hold.resume()
        self.assertCountEqual(hold.api.closed,[11,12,900]);self.assertIsNone(hold.process)
    def test_failed_followup_snapshot_cannot_report_a_complete_hold(self):
        hold=self.fixture();count=0
        def snapshot(processes):
            nonlocal count
            if processes:return [(3,2,'initdb.exe')]
            count+=1
            if count==1:return [(11,3)]
            raise RuntimeError('Native snapshot ended unexpectedly')
        hold.snapshot=snapshot
        with self.assertRaisesRegex(RuntimeError,'Native snapshot ended unexpectedly'):self.call(hold)
        self.assertEqual(hold.api.resumed,[11]);self.assertCountEqual(hold.api.closed,[11,900])

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=Path(__file__).with_name('windows-initializer-hold.py'))
    args=parser.parse_args()
    spec=importlib.util.spec_from_file_location('initializer_hold',args.source)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    spec=importlib.util.spec_from_file_location('initializer_results',Path(__file__).with_name('native-test-results.py'))
    results=importlib.util.module_from_spec(spec);spec.loader.exec_module(results)
    unittest.main(argv=[__file__],testRunner=results.NativeTestRunner,verbosity=2)
