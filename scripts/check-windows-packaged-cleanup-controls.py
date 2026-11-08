"""Portable effect controls for retaining cleanup after an earlier owned failure."""
from pathlib import Path
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import MagicMock,patch
import importlib.util,json,subprocess,tempfile,unittest

class DiagnosticControls(unittest.TestCase):
    def test_native_control_rejects_failed_shared_probe_before_bootstrap(self):
        session=module.WindowsSession.__new__(module.WindowsSession)
        session.session='synthetic-session';session.adapter_probe='synthetic-probe'
        session.request=MagicMock(return_value=False);session.launch=MagicMock();session.probe=MagicMock()
        control=control_module.NativeControl.__new__(control_module.NativeControl)
        control.prepare=MagicMock();control.scope=SimpleNamespace(reserve=MagicMock());control.session=session
        with self.assertRaisesRegex(RuntimeError,'probe initialization failed'):
            control.start()
        session.probe.assert_not_called()

    def test_native_control_uses_shared_scheduled_initialization_before_bootstrap(self):
        session=module.WindowsSession.__new__(module.WindowsSession)
        session.session='synthetic-session';session.adapter_probe='synthetic-probe';observed=[]
        def request(_path,body):
            observed.append('initialized')
            self.assertEqual(body['script'],module.common.adapter_injection_script(session.adapter_probe))
            return True
        def probe(_expression):
            self.assertEqual(observed,['initialized']);observed.append('started');return 0
        session.request=request;session.launch=MagicMock();session.probe=probe
        control=control_module.NativeControl.__new__(control_module.NativeControl)
        control.prepare=MagicMock();control.scope=SimpleNamespace(reserve=MagicMock());control.session=session
        control.start();self.assertEqual(observed,['initialized','started'])

    def test_probe_initialization_failure_precedes_native_start_and_hold(self):
        fixture=module.common.Fixture.__new__(module.common.Fixture)
        fixture.session='synthetic-session';fixture.adapter_probe='synthetic-probe'
        fixture.request=MagicMock(return_value=False)
        fixture.probe=MagicMock();fixture.pause_initializer=MagicMock()
        with self.assertRaisesRegex(RuntimeError,'probe initialization failed'):
            fixture.slow_bootstrap()
        fixture.probe.assert_not_called();fixture.pause_initializer.assert_not_called()

    def test_progress_observation_keeps_protocol_values_but_omits_unknown_data(self):
        values=[{'stage':'initializing'},{'failed':True,'code':'retry_later'},
                {'stage':'private-value'},{'stage':['private-value']},{'failed':True,'code':'private-value'}]
        with tempfile.TemporaryDirectory() as directory:
            fixture=module.common.Fixture.__new__(module.common.Fixture)
            fixture.work=Path(directory);fixture.session='synthetic-session'
            for value in values:
                fixture.request=lambda *_args,**_kwargs:value
                self.assertIs(fixture.startup_progress(unrelated=True),value)
            body=(fixture.work/'startup-progress-observations.jsonl').read_text()
            observations=[json.loads(line) for line in body.splitlines()]
            self.assertNotIn('private-value',body)
            for observation in observations:self.assertGreaterEqual(observation.pop('seconds'),0)
            self.assertEqual(observations[0],{'unrelated':True,'recognized':True,'stage':'initializing'})
            self.assertEqual(observations[1],{'unrelated':True,'recognized':True,'failed':True,'code':'retry_later'})
            self.assertTrue(all(v=={'unrelated':True,'recognized':False} for v in observations[2:]))

    def test_native_transport_observation_preserves_results_errors_and_pending_calls(self):
        script="import assert from 'node:assert/strict'; globalThis.window={};\n"+module.common.PROGRESS_TRANSPORT_OBSERVER+r"""
const args={payload:JSON.stringify({callId:'synthetic-call'})};
let resolve;
const held=new Promise(done=>{resolve=done;});
window.__TAURI_INTERNALS__={invoke:()=>held};
const data=Array.from({length:4},()=>window.__ebObservedInvoke('data_execute',args));
const progress=window.__ebObservedInvoke('local_startup_progress',args);
assert.equal(window.__ebProgressNative.state,'pending');
assert.equal(window.__ebProgressNative.dataPending,4);
const reply=JSON.stringify({protocolVersion:1,callId:'synthetic-call',status:'ok',value:{stage:'initializing',private:'do-not-retain'}});
resolve(reply);assert.equal(await progress,reply);await Promise.all(data);
assert.equal(window.__ebDataPending,0);
assert.equal(window.__ebProgressNative.state,'fulfilled');
assert.equal(window.__ebProgressNative.stage,'initializing');
assert.equal(window.__ebProgressNative.correlated,true);
assert.equal(window.__ebProgressNative.protocolMatched,true);
assert.equal(JSON.stringify(window.__ebProgressNative).includes('do-not-retain'),false);
for(const raw of ['do-not-retain',JSON.stringify({callId:'foreign',status:'do-not-retain',value:{stage:'do-not-retain'}})]){
 window.__TAURI_INTERNALS__.invoke=()=>Promise.resolve(raw);
 assert.equal(await window.__ebObservedInvoke('local_startup_progress',args),raw);
 assert.equal(JSON.stringify(window.__ebProgressNative).includes('do-not-retain'),false);
}
for(const synchronous of [false,true]){
 const error={code:'retry_later',message:'do-not-retain'};
 window.__TAURI_INTERNALS__.invoke=()=>{if(synchronous)throw error;return Promise.reject(error);};
 try {await window.__ebObservedInvoke('local_startup_progress',args);assert.fail('Rejection lost');}
 catch(observed){assert.equal(observed,error);}
 assert.equal(window.__ebProgressNative.state,'rejected');
 assert.equal(window.__ebProgressNative.code,'retry_later');
 assert.equal(JSON.stringify(window.__ebProgressNative).includes('do-not-retain'),false);
}
"""
        result=subprocess.run(['node','--input-type=module'],input=script,text=True,capture_output=True,timeout=15)
        self.assertEqual(result.returncode,0,result.stderr)

    def test_native_progress_metadata_is_bounded_and_unknown_fields_are_omitted(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture=module.common.Fixture.__new__(module.common.Fixture);fixture.work=Path(directory);fixture.session='synthetic'
            fixture.request=lambda *_args,**_kwargs:{'failed':True,'code':'retry_later'}
            def probe(_expression,timeout):
                self.assertEqual(timeout,5)
                return {'state':'pending','dataPending':4,'elapsedMs':10001.5,'private':'do-not-retain','started':77,'status':'do-not-retain'}
            fixture.probe=probe;fixture.startup_progress()
            value=json.loads((fixture.work/'startup-progress-observations.jsonl').read_text())
            self.assertEqual(value['native'],{'state':'pending','dataPending':4,'elapsedMs':10001.5})
            self.assertNotIn('do-not-retain',json.dumps(value))

    def test_unavailable_native_diagnostic_does_not_replace_progress_result(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture=module.common.Fixture.__new__(module.common.Fixture);fixture.work=Path(directory);fixture.session='synthetic'
            result={'failed':True,'code':'retry_later'}
            fixture.request=lambda *_args,**_kwargs:result
            fixture.probe=MagicMock(side_effect=OSError('do-not-retain'))
            self.assertIs(fixture.startup_progress(),result)
            value=json.loads((fixture.work/'startup-progress-observations.jsonl').read_text())
            self.assertTrue(value['nativeObservationUnavailable']);self.assertNotIn('do-not-retain',json.dumps(value))

    def test_removal_failure_records_attributes_without_retry_or_permission_change(self):
        with tempfile.TemporaryDirectory() as directory:
            scope=scope_module.WindowsScope.__new__(scope_module.WindowsScope);scope.work=Path(directory)
            scope.paths=[scope.work]
            failure=PermissionError('synthetic original denial');failure.winerror=5
            entry=SimpleNamespace(st_file_attributes=scope_module.stat.FILE_ATTRIBUTE_READONLY)
            users={'status':'observed','referenceAbsenceProven':False,'processes':[]}
            with patch.object(Path,'lstat',return_value=entry),patch.object(scope_module.shutil,'rmtree') as removal,patch.object(Path,'chmod') as chmod,patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot',return_value=users) as snapshot:
                with self.assertRaises(PermissionError) as observed:
                    scope.removal_failure(scope_module.os.unlink,scope.work/'private-value',failure)
                self.assertIs(observed.exception,failure);removal.assert_not_called();chmod.assert_not_called()
                snapshot.assert_called_once_with(scope.work,scope.work/'private-value')
            body=(scope.work/'system-cleanup-failures.jsonl').read_text()
            self.assertNotIn('private-value',body)
            self.assertEqual(json.loads(body),{'operation':'unlink','accessDenied':True,'winerror':5,'attributesAvailable':True,'readOnly':True,'reparsePoint':False,'directory':False,'fileUsers':users})

    def test_unavailable_attributes_preserve_original_removal_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            scope=scope_module.WindowsScope.__new__(scope_module.WindowsScope);scope.work=Path(directory)
            failure=PermissionError('synthetic original denial')
            with patch.object(Path,'lstat',side_effect=OSError('synthetic unavailable attributes')):
                with self.assertRaises(PermissionError) as observed:scope.removal_failure(scope_module.os.unlink,'private-value',failure)
                self.assertIs(observed.exception,failure)
            self.assertFalse(json.loads((scope.work/'system-cleanup-failures.jsonl').read_text())['attributesAvailable'])

    def test_unavailable_file_users_do_not_replace_original_removal_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            scope=scope_module.WindowsScope.__new__(scope_module.WindowsScope);scope.work=Path(directory);scope.paths=[scope.work]
            failure=PermissionError('synthetic original denial');entry=SimpleNamespace(st_file_attributes=0)
            with patch.object(Path,'lstat',return_value=entry),patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot',side_effect=RuntimeError('do-not-retain')):
                with self.assertRaises(PermissionError) as observed:scope.removal_failure(scope_module.os.unlink,scope.work/'private-file',failure)
                self.assertIs(observed.exception,failure)
            value=json.loads((scope.work/'system-cleanup-failures.jsonl').read_text())
            self.assertTrue(value['fileUsersUnavailable']);self.assertNotIn('do-not-retain',json.dumps(value))

class ReservationControls(unittest.TestCase):
    def exercise(self, existing=False, owned=True):
        with tempfile.TemporaryDirectory() as directory:
            scope=scope_module.WindowsScope.__new__(scope_module.WindowsScope)
            scope.app_directory=Path(directory)/'synthetic-app'
            scope.storage=scope.app_directory/'database'
            scope.installation='019eea3b-04f0-7000-8000-000000000042';scope.socket='synthetic-socket'
            scope.binaries={'essential-budget-storage-probe':Path('synthetic-storage-probe')}
            self.calls=[]
            def verify():
                if not owned:raise RuntimeError('Synthetic ownership refusal')
            scope.verify_ownership=verify
            if existing:
                scope.app_directory.mkdir();(scope.app_directory/'EBWebView').mkdir()
                sentinel=scope.app_directory/'EBWebView'/'state';sentinel.write_bytes(b'preserve')
                before=sentinel.stat().st_ino
            def reserve(command,**_):
                self.calls.append(command)
                self.assertTrue(scope.app_directory.is_dir(), 'Application parent must exist before native reservation')
                self.assertFalse(scope.storage.exists(), 'Only the native boundary may create the private database')
                scope.storage.mkdir();(scope.storage/'installation.json').write_bytes(command[-1].encode())
                return SimpleNamespace(returncode=0,stdout=b'locked\n',stderr=b'')
            with patch.object(scope_module.subprocess,'run',side_effect=reserve):
                if owned:scope.reserve()
                else:
                    with self.assertRaisesRegex(RuntimeError,'Synthetic ownership refusal'):scope.reserve()
                    self.assertFalse(scope.app_directory.exists());self.assertEqual(self.calls,[])
            if existing:self.assertEqual((sentinel.stat().st_ino,sentinel.read_bytes()),(before,b'preserve'))
    def test_fresh_owned_parent_precedes_native_database_reservation(self):self.exercise()
    def test_existing_webview_contents_survive_reservation(self):self.exercise(existing=True)
    def test_unowned_parent_is_never_created(self):self.exercise(owned=False)

class FileUserControls(unittest.TestCase):
    def fixture(self,creation=9,available=True,wait=0,close=True,handle=17):
        scope=scope_module.WindowsScope.__new__(scope_module.WindowsScope)
        def times(_handle,created,*_):
            created._obj.dwLowDateTime=creation&0xffffffff
            created._obj.dwHighDateTime=creation>>32
            return available
        scope.kernel=SimpleNamespace(OpenProcess=MagicMock(return_value=handle),
            GetProcessTimes=MagicMock(side_effect=times),WaitForSingleObject=MagicMock(return_value=wait),
            CloseHandle=MagicMock(return_value=close),TerminateProcess=MagicMock())
        return scope

    def test_exact_file_user_is_waited_with_query_and_synchronize_rights_only(self):
        scope=self.fixture()
        with patch.object(scope_module.time,'monotonic',return_value=100):
            self.assertEqual(scope.wait_file_user(31,9,160),'held-process-exited')
        scope.kernel.OpenProcess.assert_called_once_with(0x101000,False,31)
        scope.kernel.WaitForSingleObject.assert_called_once_with(17,60000)
        scope.kernel.CloseHandle.assert_called_once_with(17)
        scope.kernel.TerminateProcess.assert_not_called()

    def test_changed_creation_closes_handle_without_wait_or_signal(self):
        scope=self.fixture(creation=10)
        with patch.object(scope_module.time,'monotonic',return_value=100),self.assertRaises(BaseExceptionGroup) as observed:
            scope.wait_file_user(31,9,160)
        self.assertEqual(str(observed.exception.exceptions[0]),'Owned file-user creation identity changed')
        scope.kernel.WaitForSingleObject.assert_not_called();scope.kernel.TerminateProcess.assert_not_called()
        scope.kernel.CloseHandle.assert_called_once_with(17)

    def test_missing_creation_closes_handle_and_refuses_observation(self):
        scope=self.fixture(available=False)
        with patch.object(scope_module.time,'monotonic',return_value=100),self.assertRaises(BaseExceptionGroup):scope.wait_file_user(31,9,160)
        scope.kernel.WaitForSingleObject.assert_not_called();scope.kernel.CloseHandle.assert_called_once_with(17)

    def test_wait_timeout_and_wait_error_both_refuse_cleanup_and_close_handle(self):
        for result in [258,0xffffffff]:
            with self.subTest(result=result):
                scope=self.fixture(wait=result)
                with patch.object(scope_module.time,'monotonic',return_value=100),self.assertRaises(BaseExceptionGroup):scope.wait_file_user(31,9,160)
                scope.kernel.CloseHandle.assert_called_once_with(17);scope.kernel.TerminateProcess.assert_not_called()

    def test_wait_and_handle_cleanup_failures_are_both_preserved(self):
        scope=self.fixture(wait=258,close=False)
        with patch.object(scope_module.time,'monotonic',return_value=100),self.assertRaises(BaseExceptionGroup) as observed:scope.wait_file_user(31,9,160)
        self.assertEqual([str(error) for error in observed.exception.exceptions],
            ['Owned file-user process did not exit within its bound','Owned file-user handle cleanup failed'])

    def test_closed_process_requires_positive_independent_absence(self):
        scope=self.fixture(handle=0)
        with patch.object(scope_module.time,'monotonic',return_value=100),patch.object(scope_module.ctypes,'get_last_error',return_value=87,create=True),patch.object(scope_module.server.storage,'powershell',return_value=b'{"absent":true}') as query:
            self.assertEqual(scope.wait_file_user(31,9,160),'independently-absent')
        self.assertEqual(query.call_args.args[1],{'pid':31,'caller':scope_module.os.getpid()})
        scope.kernel.WaitForSingleObject.assert_not_called();scope.kernel.CloseHandle.assert_not_called()

    def test_permission_denial_is_not_process_absence(self):
        scope=self.fixture(handle=0)
        with patch.object(scope_module.time,'monotonic',return_value=100),patch.object(scope_module.ctypes,'get_last_error',return_value=5,create=True),patch.object(scope_module.server.storage,'powershell') as query,self.assertRaisesRegex(RuntimeError,'handle unavailable'):
            scope.wait_file_user(31,9,160)
        query.assert_not_called();scope.kernel.TerminateProcess.assert_not_called()

    def test_absence_query_must_be_complete_and_leave_time_in_the_original_bound(self):
        for answer in [b'{"absent":false}',b'{}',b'{"absent":1}',b'null',b'[]',b'{"absent":true,"extra":0}']:
            with self.subTest(answer=answer):
                scope=self.fixture(handle=0)
                with patch.object(scope_module.time,'monotonic',return_value=100),patch.object(scope_module.ctypes,'get_last_error',return_value=87,create=True),patch.object(scope_module.server.storage,'powershell',return_value=answer),self.assertRaises(RuntimeError):scope.wait_file_user(31,9,160)
        scope=self.fixture(handle=0)
        with patch.object(scope_module.time,'monotonic',return_value=140),patch.object(scope_module.ctypes,'get_last_error',return_value=87,create=True),patch.object(scope_module.server.storage,'powershell') as query,self.assertRaisesRegex(RuntimeError,'deadline expired'):scope.wait_file_user(31,9,160)
        query.assert_not_called()

    def test_invalid_identity_and_expired_or_extended_deadline_never_open_a_process(self):
        scope=self.fixture()
        for pid,creation in [(0,9),(True,9),(31,0),(31,True),(2**32,9),(31,2**64),(scope_module.os.getpid(),9)]:
            with self.subTest(pid=pid,creation=creation),self.assertRaises(RuntimeError):scope.wait_file_user(pid,creation,160)
        for deadline in [100,99,161]:
            with self.subTest(deadline=deadline),patch.object(scope_module.time,'monotonic',return_value=100),self.assertRaises(RuntimeError):scope.wait_file_user(31,9,deadline)
        scope.kernel.OpenProcess.assert_not_called()

    def profile(self,directory,count=1):
        scope=scope_module.WindowsScope.__new__(scope_module.WindowsScope)
        scope.work=Path(directory);scope.app_directory=scope.work/'synthetic-app'
        metrics=scope.app_directory/'EBWebView'/'BrowserMetrics';metrics.mkdir(parents=True)
        for index in range(count):(metrics/(str(index)+'.pma')).write_bytes(b'owned synthetic metrics')
        scope.verify_ownership=MagicMock();scope.wait_file_user=MagicMock(return_value='held-process-exited')
        return scope,metrics

    def users(self,processes=None):
        if processes is None:processes=[{'pid':31,'startedLow':9,'startedHigh':0}]
        return {'status':'observed','error':0,'endSessionError':0,'needed':len(processes),
                'referenceAbsenceProven':False,'processes':processes}

    def test_same_observed_process_across_files_is_waited_once_and_no_absence_is_inferred(self):
        with tempfile.TemporaryDirectory() as directory:
            scope,metrics=self.profile(directory,2)
            with patch.object(scope_module.time,'monotonic',return_value=100),patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot',return_value=self.users()) as query:
                scope.wait_webview_file_users()
            self.assertEqual(query.call_count,2);scope.wait_file_user.assert_called_once_with(31,9,160)
            value=json.loads((scope.work/'webview-file-user-wait.json').read_text())
            self.assertEqual(value['status'],'passed');self.assertEqual(value['filesObserved'],2)
            self.assertFalse(value['referenceAbsenceClaimed']);self.assertFalse(value['processesSignaled'])
            self.assertEqual(len(list(metrics.iterdir())),2)

    def test_signed_filetime_words_preserve_the_native_bit_pattern(self):
        with tempfile.TemporaryDirectory() as directory:
            scope,_=self.profile(directory)
            users=self.users([{'pid':31,'startedLow':-1,'startedHigh':1}])
            with patch.object(scope_module.time,'monotonic',return_value=100),patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot',return_value=users):scope.wait_webview_file_users()
            scope.wait_file_user.assert_called_once_with(31,8589934591,160)

    def test_empty_observation_does_not_claim_all_file_references_absent(self):
        with tempfile.TemporaryDirectory() as directory:
            scope,_=self.profile(directory)
            with patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot',return_value=self.users([])):scope.wait_webview_file_users()
            scope.wait_file_user.assert_not_called()
            value=json.loads((scope.work/'webview-file-user-wait.json').read_text())
            self.assertEqual(value['processes'],[]);self.assertFalse(value['referenceAbsenceClaimed'])

    def test_incomplete_invalid_or_oversized_observations_never_wait_or_remove(self):
        invalid=[None,{},self.users()|{'error':False},self.users()|{'endSessionError':5},
                 self.users()|{'needed':2},self.users()|{'referenceAbsenceProven':True},
                 self.users()|{'processes':self.users()['processes']*129},
                 self.users([{'pid':31,'startedLow':True,'startedHigh':0}]),
                 self.users([{'pid':31,'startedLow':0,'startedHigh':2**32}])]
        for users in invalid:
            with self.subTest(users=users),tempfile.TemporaryDirectory() as directory:
                scope,metrics=self.profile(directory)
                with patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot',return_value=users),patch.object(scope_module.shutil,'rmtree') as remove,self.assertRaises(RuntimeError):scope.wait_webview_file_users()
                scope.wait_file_user.assert_not_called();remove.assert_not_called()
                self.assertTrue((metrics/'0.pma').exists())
                self.assertEqual(json.loads((scope.work/'webview-file-user-wait.json').read_text())['status'],'failed')

    def test_redirected_profile_and_excess_metrics_refuse_before_observation(self):
        for redirected in [False,True]:
            with self.subTest(redirected=redirected),tempfile.TemporaryDirectory() as directory:
                scope,_=self.profile(directory,1 if redirected else 17)
                with patch.object(Path,'is_symlink',return_value=redirected),patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot') as query,self.assertRaises(RuntimeError):scope.wait_webview_file_users()
                query.assert_not_called()

    def test_wait_failure_and_recording_failure_both_survive(self):
        with tempfile.TemporaryDirectory() as directory:
            scope,_=self.profile(directory);failure=RuntimeError('synthetic original wait failure')
            scope.wait_file_user.side_effect=failure
            with patch.object(scope_module.server.locations.resources.fallback,'file_users_snapshot',return_value=self.users()),patch.object(Path,'write_text',side_effect=OSError('synthetic recording failure')),self.assertRaises(BaseExceptionGroup) as observed:scope.wait_webview_file_users()
            self.assertIs(observed.exception.exceptions[0],failure)
            self.assertEqual(str(observed.exception.exceptions[1]),'synthetic recording failure')

    def test_cleanup_waits_before_its_single_removal_and_wait_failure_preserves_tree(self):
        for failed in [False,True]:
            with self.subTest(failed=failed),tempfile.TemporaryDirectory() as directory:
                scope,metrics=self.profile(directory)
                scope.owned=True;scope.token='synthetic';scope.installation='synthetic';scope.identifier='synthetic'
                scope.paths=[scope.app_directory];scope.storage=scope.app_directory/'database'
                scope.ledger=scope.work/'ledger.json'
                scope.ledger.write_text(json.dumps({'token':scope.token,'installation':scope.installation,
                    'identifier':scope.identifier,'pathsObservedAbsent':[str(p) for p in scope.paths],
                    'credentialsObservedAbsent':['supervisor','application']}))
                scope.held=MagicMock();scope.observed_pids=set();scope.guard=SimpleNamespace(observations=[])
                scope.secret=MagicMock(return_value={'missing':True});events=[]
                original_remove=scope_module.shutil.rmtree
                def wait():
                    events.append('wait')
                    if failed:raise RuntimeError('synthetic wait failure')
                def remove(path,**_):
                    self.assertEqual(events,['wait']);events.append('remove');original_remove(path)
                scope.wait_webview_file_users=wait
                with patch.object(scope_module.shutil,'rmtree',side_effect=remove) as deletion:
                    if failed:
                        with self.assertRaisesRegex(RuntimeError,'synthetic wait failure'):scope.cleanup()
                        deletion.assert_not_called();self.assertTrue((metrics/'0.pma').exists())
                        self.assertFalse((scope.work/'system-cleanup.json').exists())
                    else:
                        scope.cleanup();deletion.assert_called_once()
                        self.assertFalse(scope.app_directory.exists())
                        self.assertTrue(json.loads((scope.work/'system-cleanup.json').read_text())['verified'])

class ProcessAdmissionControls(unittest.TestCase):
    def exercise(self,creation=9,available=True,wait=258,body_failure=False,signal_failure=False):
        scope=scope_module.WindowsScope.__new__(scope_module.WindowsScope)
        self.signals=[];self.closed=[];self.body_entered=False
        self.guard=scope_module.server.WindowsServerTests()
        self.guard.observations=[];self.guard.owned_processes=[]
        scope.guard=self.guard;scope.held=ExitStack();scope.observed_pids=set()
        scope.verify_ownership=lambda:None;scope.record=lambda:None
        scope.resources=Path('synthetic-resources');scope.digest='0'*64
        scope.binaries={'essential-budget-process-probe':Path('synthetic-probe')}
        state=[wait]
        def times(handle,created,*_):created._obj.dwLowDateTime=creation;return available
        kernel=SimpleNamespace(OpenProcess=lambda *_:17,GetProcessTimes=MagicMock(side_effect=times),
            WaitForSingleObject=lambda *_:state[0],CloseHandle=lambda h:self.closed.append(h) or True)
        scope.kernel=kernel
        with tempfile.TemporaryDirectory() as directory:
            scope.storage=Path(directory);data=scope.storage/'data';data.mkdir()
            record=data/'postmaster.pid'
            record.write_text('31\n'+str(data)+'\n\n\n\n\n\n\n')
            (data/'PG_VERSION').write_text('17\n')
            def run(command,**_):
                if command[0]=='synthetic-probe':
                    return SimpleNamespace(returncode=0,stderr=b'',stdout=json.dumps({'verified':True,'pid':31,'creation':9}).encode())
                self.signals.append(command)
                if signal_failure:raise RuntimeError('Synthetic signal failure')
                state[0]=0;record.unlink()
                return SimpleNamespace(returncode=0)
            with patch.object(scope_module.server.processes,'kernel_api',return_value=kernel),patch.object(scope_module.subprocess,'run',side_effect=run):
                try:
                    value=scope.postmaster();self.body_entered=True
                    if body_failure:raise RuntimeError('Synthetic body failure')
                    return value
                finally:scope.held.close()
    def test_changed_creation_never_arms_cleanup(self):
        with self.assertRaises(Exception):self.exercise(creation=10)
        self.assertEqual(self.signals,[]);self.assertEqual(self.closed,[17]);self.assertEqual(self.guard.owned_processes,[])
    def test_missing_creation_never_arms_cleanup(self):
        with self.assertRaises(Exception):self.exercise(available=False)
        self.assertEqual(self.signals,[]);self.assertEqual(self.closed,[17]);self.assertEqual(self.guard.owned_processes,[])
    def test_exited_process_never_enters_owned_body(self):
        with self.assertRaises(Exception):self.exercise(wait=0)
        self.assertFalse(self.body_entered);self.assertEqual(self.signals,[]);self.assertEqual(self.closed,[17])
        self.assertEqual(self.guard.owned_processes,[])
    def test_matching_live_process_has_supported_cleanup(self):
        self.assertEqual(self.exercise()['pid'],31)
        self.assertEqual(len(self.signals),1);self.assertEqual(self.signals[0][-3:],['kill','INT','31'])
        self.assertEqual(self.closed,[17]);self.assertEqual(self.guard.observations,[{'heldProcessExited':True,'recordAbsent':True}])
    def test_body_failure_still_cleans_verified_process(self):
        with self.assertRaisesRegex(RuntimeError,'Synthetic body failure'):self.exercise(body_failure=True)
        self.assertEqual(len(self.signals),1);self.assertEqual(self.closed,[17])
    def test_signal_failure_still_closes_retained_handle(self):
        with self.assertRaisesRegex(RuntimeError,'Synthetic signal failure'):self.exercise(signal_failure=True)
        self.assertEqual(self.closed,[17]);self.assertEqual(self.guard.observations,[])

class CleanupControls(unittest.TestCase):
    def fixture(self):
        value=module.WindowsSession.__new__(module.WindowsSession);self.calls=[]
        value.native_handle=17;value.child=SimpleNamespace(poll=lambda:None);value.hold=None
        value.log=SimpleNamespace(close=lambda:self.calls.append('close-log'))
        value.resume_initializer=lambda:self.calls.append('resume')
        value.native_poll=lambda:None
        value.api=SimpleNamespace(TerminateProcess=lambda handle,status:self.calls.append(('terminate',handle,status)) or True)
        value.finish_owner=lambda expected:self.calls.append(('finish',expected))
        return value
    def test_resume_failure_still_stops_exact_owned_application(self):
        value=self.fixture()
        def fail():self.calls.append('resume');raise RuntimeError('Synthetic resume failure')
        value.resume_initializer=fail
        with self.assertRaises(Exception):value.close()
        self.assertIn(('terminate',17,91),self.calls);self.assertIn(('finish',91),self.calls)
        self.assertEqual(self.calls[-1],'close-log')
    def test_unknown_owner_is_never_terminated(self):
        value=self.fixture();value.native_handle=None
        def refuse():self.calls.append('guard');raise RuntimeError('Synthetic identity refusal')
        value.bind_owner=refuse
        with self.assertRaises(Exception):value.close()
        self.assertFalse(any(isinstance(value,tuple) and value[0]=='terminate' for value in self.calls));self.assertEqual(self.calls[-1],'close-log')
    def test_exit_failure_keeps_original_failure_and_closes_log(self):
        value=self.fixture()
        def fail_resume():raise RuntimeError('Synthetic resume failure')
        def fail_finish(_):self.calls.append('finish-attempt');raise RuntimeError('Synthetic exit failure')
        value.resume_initializer=fail_resume;value.finish_owner=fail_finish
        with self.assertRaises(Exception) as observed:value.close()
        self.assertIn('finish-attempt',self.calls);self.assertEqual(self.calls[-1],'close-log')
        if isinstance(observed.exception,ExceptionGroup):
            self.assertEqual([str(v) for v in observed.exception.exceptions],['Synthetic resume failure','Synthetic exit failure'])
        else:self.fail('Independent cleanup failures were not both retained')

    def test_exited_owned_application_uses_observed_exit_without_termination(self):
        value=self.fixture();value.native_poll=lambda:7
        value.close()
        self.assertIn(('finish',7),self.calls)
        self.assertFalse(any(isinstance(value,tuple) and value[0]=='terminate' for value in self.calls))
        self.assertEqual(self.calls[-1],'close-log')
    def test_log_failure_preserves_both_earlier_cleanup_failures(self):
        value=self.fixture()
        def fail_resume():raise RuntimeError('Synthetic resume failure')
        def fail_finish(_):raise RuntimeError('Synthetic exit failure')
        def fail_log():raise RuntimeError('Synthetic log failure')
        value.resume_initializer=fail_resume;value.finish_owner=fail_finish;value.log.close=fail_log
        with self.assertRaises(ExceptionGroup) as observed:value.close()
        self.assertEqual([str(v) for v in observed.exception.exceptions],['Synthetic resume failure','Synthetic exit failure','Synthetic log failure'])
    def test_failed_termination_never_claims_observed_exit(self):
        value=self.fixture();value.api.TerminateProcess=lambda handle,status:False
        with self.assertRaises(ExceptionGroup) as observed:value.close()
        self.assertEqual([str(v) for v in observed.exception.exceptions],['Owned application cleanup termination failed'])
        self.assertNotIn(('finish',91),self.calls);self.assertEqual(self.calls[-1],'close-log')

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=Path(__file__).with_name('windows-packaged-session.py'))
    args=parser.parse_args()
    spec=importlib.util.spec_from_file_location('packaged_session_cleanup',args.source)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    spec=importlib.util.spec_from_file_location('packaged_scope_cleanup',Path(__file__).with_name('windows-packaged-scope.py'))
    scope_module=importlib.util.module_from_spec(spec);spec.loader.exec_module(scope_module)
    spec=importlib.util.spec_from_file_location('packaged_native_controls',Path(__file__).with_name('check-windows-packaged-controls.py'))
    control_module=importlib.util.module_from_spec(spec);spec.loader.exec_module(control_module)
    spec=importlib.util.spec_from_file_location('cleanup_results',Path(__file__).with_name('native-test-results.py'))
    results=importlib.util.module_from_spec(spec);spec.loader.exec_module(results)
    unittest.main(argv=[__file__],testRunner=results.NativeTestRunner,verbosity=2)
