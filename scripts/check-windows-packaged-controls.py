"""Actual packaged initializer refusal and failure-cleanup evidence, separately scoped."""
from pathlib import Path
import argparse,hashlib,importlib.util,json,os


def load(name,file):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(file))
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value

entry=load('controlled_lifecycle','check-windows-packaged-lifecycle.py')
controls=load('native_initializer_controls','windows-initializer-controls.py')


class NativeControl(entry.Lifecycle):
    def refuse_changed_process_creation(self):
        scope=self.scope;before=scope.postmaster()
        guard=type(scope.guard)();guard.observations=[];guard.owned_processes=[]
        refused=False
        try:
            with guard.held(before['pid'],str(scope.resources),str(scope.storage/'data'),expected_creation=before['creation']+1):
                raise RuntimeError('Changed process creation was admitted')
        except AssertionError as error:
            if 'Owned server creation identity changed' not in str(error):raise
            refused=True
        if not refused or guard.owned_processes or guard.observations or scope.postmaster()!=before:
            raise AssertionError('Creation refusal changed the actual database process or cleanup ownership')
        return {'changedCreationRefused':True,'unverifiedCleanupNotAdmitted':True,'sameNativeDatabaseStillRunning':True}

    def start(self):
        self.prepare();self.scope.reserve();self.session.launch()
        session=self.session
        session.initialize_probe()
        if session.probe('window.__ebLifecycleProbe.start()')!=0:raise RuntimeError('Native control initial bootstrap was not pending')

    def legacy_root(self):
        self.prepare()
        # The independently built original draft uses the shared WebView root.
        self.scope.storage=self.scope.app_directory
        self.scope.reserve();before={p.name for p in self.scope.storage.iterdir()}
        self.session.launch()
        added={p.name for p in self.scope.storage.iterdir()}-before
        if not added:raise RuntimeError('Original-root control did not observe actual WebView storage')
        result=self.bootstrap()
        if result.get('status')!='error' or result.get('error',{}).get('code')!='retry_later':
            raise AssertionError('Original shared WebView root did not refuse initialization')
        record=self.scope.record()
        if record['stage']!='reserved' or record['identity'] is not None or (self.scope.storage/'data').exists():
            raise AssertionError('Original-root refusal changed the reserved database state')
        for purpose in ['supervisor','application']:
            if self.scope.secret('read',purpose)!={'missing':True}:raise AssertionError('Original-root refusal created credentials')
        expected={p.relative_to(self.package['resources']):hashlib.sha256(p.read_bytes()).hexdigest() for p in self.package['resources'].rglob('*') if p.is_file()}
        actual={p.relative_to(self.scope.resources):hashlib.sha256(p.read_bytes()).hexdigest() for p in self.scope.resources.rglob('*') if p.is_file()}
        if len(expected)<711 or actual!=expected:raise RuntimeError('Original-root refusal did not complete native resource preparation')
        self.session.quit();self.scope.confirm_stopped()
        return {'kind':'legacy-root','actualWebViewStorageObserved':True,'resourceBytesMatched':True,'initializationRefused':True,'reservedMetadataUnchanged':True,'credentialTargetsAbsent':2,'databaseAbsent':True,'supportedApplicationExit':True}

    def resume_cleanup(self):
        session=self.session;session.pause_initializer();hold=session.hold;api=hold.api
        process=None;thread=None;extra=False;observed=None
        try:
            if not hold.threads or api.WaitForSingleObject(hold.process,0)!=258:
                raise RuntimeError('Native cleanup control requires its actual held initializer')
            process=controls.duplicate(api,hold.process);thread=controls.duplicate(api,hold.threads[0])
            previous=api.SuspendThread(thread);extra=previous!=0xffffffff
            if previous!=1:raise RuntimeError('Native cleanup control requires exactly one original pause')
            try:session.close()
            except ExceptionGroup as error:observed=error
            if observed is None or len(observed.exceptions)!=1 or str(observed.exceptions[0])!='Owned initializer thread did not resume':
                raise AssertionError('Native cleanup did not preserve the exact resume failure')
            if session.native_handle is not None or session.child is not None or not session.log.closed:
                raise AssertionError('Resume failure left the verified owned application alive')
            if api.WaitForSingleObject(process,15000)!=0:
                raise AssertionError('Application failure cleanup left its initializer alive')
            session.hold=None
            self.session=None
        finally:
            errors=[]
            if extra and thread and process and api.WaitForSingleObject(process,0)==258:
                try:
                    if api.ResumeThread(thread)!=1:raise RuntimeError('Cleanup control additional pause removal failed')
                except BaseException as error:errors.append(error)
            for handle in [thread,process]:
                try:
                    if handle and not api.CloseHandle(handle):raise RuntimeError('Cleanup control native handle release failed')
                except BaseException as error:errors.append(error)
            if errors:raise BaseExceptionGroup('Cleanup control native resources remain uncertain',errors)
        return {'kind':'resume-cleanup','actualInitializerHeld':True,'changedResumeCountRefused':True,'exactApplicationExited':True,'initializerExited':True,'diagnosticsClosed':True,'originalFailurePreserved':True}

    def run_control(self,kind):
        passed=False;cleaned=False;observation=None
        try:
            if kind=='legacy-root':observation=self.legacy_root()
            else:self.start()
            if kind=='resume-cleanup':observation=self.resume_cleanup()
            elif kind!='legacy-root':
                observation=controls.run(self.session,kind)
                result=self.session.wait_probe(0)
                if result.get('state')!='ready' or result.get('value',{}).get('localRecoveryRequired') is not True:
                    raise RuntimeError('Actual initializer did not complete after native control cleanup')
                self.scope.postmaster()
                if kind=='resume-count':observation['processCreationRefusal']=self.refuse_changed_process_creation()
                self.session.quit();self.scope.confirm_stopped()
                observation['realBootstrapCompleted']=True
            passed=True
        finally:
            try:self.cleanup();cleaned=True
            finally:
                receipt={'scope':'native-packaged-refusal-control','kind':kind,'status':'passed' if passed and cleaned else 'failed','mode':self.args.mode,'actualWindows':os.name=='nt','controlCompleted':passed,'cleanupCompleted':cleaned,'observation':observation,'completeLifecycleClaimed':False}
                (self.work/'control-result.json').write_text(json.dumps(receipt,indent=2)+'\n')
        return self.work


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--kind',required=True,choices=['foreign-thread','resume-count','resume-cleanup','legacy-root'])
    parser.add_argument('--mode',required=True,choices=['debug','release'])
    parser.add_argument('--manifest-sha256',required=True)
    parser.add_argument('--plan',type=Path,required=True)
    parser.add_argument('--output-root',type=Path)
    parser.add_argument('--allow-local-database-validation',action='store_true',required=True)
    args=parser.parse_args();NativeControl(args).run_control(args.kind)
    print('Actual packaged native refusal control and exact owned cleanup passed.')
