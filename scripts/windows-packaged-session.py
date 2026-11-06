"""Packaged Windows sessions using the shared real WebView request helpers."""
from pathlib import Path
from types import SimpleNamespace
import ctypes,importlib.util,json,os,socket,subprocess,time
from ctypes import wintypes

ROOT=Path(__file__).resolve().parents[1]

def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

common=load('packaged_common',ROOT/'scripts/check-packaged-local-lifecycle.py')
transport=load('packaged_transport',ROOT/'scripts/check-windows-postgres-process.py')
interactive=load('packaged_interactive',ROOT/'scripts/check-windows-credential-relogon.py')
hold_module=load('packaged_hold',Path(__file__).with_name('windows-initializer-hold.py'))

class WindowsSession:
    request=common.Fixture.request
    execute=common.Fixture.execute
    record_execute_failure=common.Fixture.record_execute_failure
    probe=common.Fixture.probe
    startup_progress=common.Fixture.startup_progress
    initialize_probe=common.Fixture.initialize_probe
    wait_probe=common.Fixture.wait_probe
    slow_bootstrap=common.Fixture.slow_bootstrap

    def __init__(self,work,executable,process_probe,initializer_path,adapter_probe):
        self.interactive=interactive.interactive_boot()
        self.work=Path(work);self.executable=Path(executable);self.process_probe=Path(process_probe)
        self.initializer_path=Path(initializer_path);self.adapter_probe=adapter_probe
        self.log=(self.work/'packaged-session.log').open('xb')
        self.child=None;self.native_handle=None;self.native_pid=None;self.port=None;self.session=None;self.hold=None;self.launches=0
        self.control=hold_module.InitializerHold(None,self.process_probe,self.initializer_path)
        self.api=self.control.api
        self.api.TerminateProcess.argtypes=[wintypes.HANDLE,wintypes.UINT];self.api.TerminateProcess.restype=wintypes.BOOL
        self.api.GetExitCodeProcess.argtypes=[wintypes.HANDLE,ctypes.POINTER(wintypes.DWORD)];self.api.GetExitCodeProcess.restype=wintypes.BOOL

    def bind_owner(self):
        rows=transport.tcp_rows(self.port)
        listeners=[row for row in rows if row['state']==2]
        if len(listeners)!=1 or listeners[0]['local']!='127.0.0.1' or listeners[0]['remote']!='0.0.0.0' or listeners[0]['remotePort']!=0:
            raise RuntimeError('Packaged test driver loopback ownership is ambiguous')
        pid=listeners[0]['pid']
        if pid!=self.child.pid:
            entries=self.control.snapshot(True)
            if len([p for p,parent,_ in entries if p==pid and parent==self.child.pid])!=1:
                raise RuntimeError('Packaged listener does not belong to the fresh launcher or its clean child')
        observed=subprocess.run([str(self.process_probe),'once',str(pid),str(self.executable)],capture_output=True,timeout=15)
        if observed.returncode!=0 or observed.stderr:raise RuntimeError('Packaged application process identity unavailable')
        identity=json.loads(observed.stdout)
        if identity.get('verified') is not True or identity.get('pid')!=pid:raise RuntimeError('Packaged application proof invalid')
        handle=self.api.OpenProcess(0x100000|0x1000|1,False,pid)
        if not handle:raise RuntimeError('Packaged process handle unavailable')
        try:
            times=[wintypes.FILETIME() for _ in range(4)]
            if not self.api.GetProcessTimes(handle,*(ctypes.byref(t) for t in times)):
                raise RuntimeError('Packaged process creation identity unavailable')
            if (times[0].dwHighDateTime<<32)|times[0].dwLowDateTime!=identity['creation'] or self.api.WaitForSingleObject(handle,0)!=258:
                raise RuntimeError('Packaged process changed during admission')
            self.native_handle=handle;self.native_pid=pid
        except BaseException:
            self.api.CloseHandle(handle);raise
        (self.work/f'packaged-process-observation-{self.launches:02d}.json').write_text(json.dumps({'verifiedImageAndAccount':True,'heldCreationMatched':True,'loopbackOwnerMatched':True,'environmentRelayObserved':pid!=self.child.pid,'interactiveSession':self.interactive['session']})+'\n')

    def launch(self, expect_refusal=False):
        if self.child is not None or self.native_handle is not None:raise RuntimeError('Previous packaged launch remains owned')
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1',0));self.port=reservation.getsockname()[1]
        env={key:value for key,value in os.environ.items() if not key.upper().startswith('PG')}
        env.update(EB_LIFECYCLE_DRIVER_PORT=str(self.port),PGHOST='unused.invalid',PGPASSWORD='synthetic-invalid-inherited-password')
        diagnostic_start=self.log.tell();self.launches+=1
        self.child=subprocess.Popen([str(self.executable)],executable=str(self.executable),env=env,stdin=subprocess.DEVNULL,stdout=self.log,stderr=self.log)
        if expect_refusal:
            self.child.wait(timeout=40)
            if self.child.returncode==0:raise RuntimeError('Unreserved packaged fixture was accepted')
            self.log.flush()
            with (self.work/'packaged-session.log').open('rb') as diagnostic:
                diagnostic.seek(diagnostic_start)
                if b'Invalid packaged lifecycle fixture' not in diagnostic.read():
                    raise RuntimeError('Unreserved packaged refusal had an unexpected cause')
            self.child=None
            return
        deadline=time.monotonic()+40
        while time.monotonic()<deadline:
            if self.child.poll() is not None:raise RuntimeError('Packaged launcher exited before WebView readiness')
            try:
                if self.request('/status',timeout=1)['ready']:break
            except (OSError,ValueError,KeyError):pass
            time.sleep(.1)
        else:raise RuntimeError('Packaged WebView readiness expired')
        self.bind_owner()
        self.session=self.request('/session',{'capabilities':{'alwaysMatch':{}}})['sessionId']
        self.request(f'/session/{self.session}/timeouts',{'script':60000})
        deadline=time.monotonic()+15
        while time.monotonic()<deadline:
            try:
                element=self.request(f'/session/{self.session}/element',{'using':'css selector','value':'h1, [role="heading"][aria-level="1"]'})['element-6066-11e4-a52e-4f735466cecf']
                if self.request(f'/session/{self.session}/element/{element}/text')=='Essential Budget':return
            except common.urllib.error.HTTPError as error:
                if error.code!=404:raise
            time.sleep(.1)
        raise RuntimeError('Packaged shared UI did not render')

    def native_poll(self):
        status=self.api.WaitForSingleObject(self.native_handle,0)
        if status==258:return None
        if status!=0:raise RuntimeError('Packaged process exit observation failed')
        code=wintypes.DWORD()
        if not self.api.GetExitCodeProcess(self.native_handle,ctypes.byref(code)):raise RuntimeError('Packaged process exit observation unavailable')
        return code.value

    def pause_initializer(self):
        self.hold=hold_module.InitializerHold(SimpleNamespace(pid=self.native_pid,poll=self.native_poll),self.process_probe,self.initializer_path)
        self.hold.pause()

    def resume_initializer(self):
        if self.hold is not None:
            self.hold.resume();self.hold=None

    def finish_owner(self,expected):
        if self.api.WaitForSingleObject(self.native_handle,65000)!=0 or self.native_poll()!=expected:
            raise RuntimeError('Packaged process did not exit with the expected status')
        self.child.wait(timeout=10)
        if self.child.returncode!=expected:raise RuntimeError('Clean environment relay did not preserve terminal status')
        if not self.api.CloseHandle(self.native_handle):raise RuntimeError('Packaged process handle cleanup failed')
        self.native_handle=None;self.native_pid=None;self.child=None;self.session=None

    def quit(self):
        self.resume_initializer()
        try:self.request(f'/session/{self.session}/window',method='DELETE')
        except (OSError,ValueError):pass
        self.finish_owner(0)

    def crash_owned_application(self):
        self.resume_initializer()
        if self.native_poll() is not None:raise RuntimeError('Owned application is not alive for crash injection')
        if not self.api.TerminateProcess(self.native_handle,91):raise RuntimeError('Owned application crash injection failed')
        self.finish_owner(91)

    def close(self):
        errors=[]
        try:
            self.resume_initializer()
        except BaseException as error:
            errors.append(error)
        try:
            if self.child is not None:
                if self.native_handle is None:
                    # Failed readiness still requires exact owner admission.
                    if self.child.poll() is None:
                        self.bind_owner()
                    else:
                        self.child=None
                if self.native_handle is not None:
                    status=self.native_poll()
                    if status is None:
                        if not self.api.TerminateProcess(self.native_handle,91):
                            raise RuntimeError('Owned application cleanup termination failed')
                        status=91
                    self.finish_owner(status)
        except BaseException as error:
            errors.append(error)
        try:
            self.log.close()
        except BaseException as error:
            errors.append(error)
        if errors:
            raise BaseExceptionGroup('Packaged session cleanup failed',errors)
