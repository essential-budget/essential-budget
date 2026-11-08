"""Opt-in packaged Windows lifecycle with real ordinary-account storage and credentials."""
from pathlib import Path
import argparse,hashlib,importlib.util,json,os,secrets,shutil,subprocess,uuid

ROOT=Path(__file__).resolve().parents[1]

def load(name,filename):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(filename))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

class Lifecycle:
    def __init__(self,args):
        if os.name!='nt' or not args.allow_local_database_validation:
            raise RuntimeError('Actual Windows and disposable-resource opt-in required')
        if args.mode not in ('debug','release') or not isinstance(args.manifest_sha256,str) or len(args.manifest_sha256)!=64 or any(c not in '0123456789abcdef' for c in args.manifest_sha256):
            raise RuntimeError('Explicit package mode and verified manifest digest required')
        self.args=args;self.token=secrets.token_hex(24)
        output=getattr(args,'output_root',None) or ROOT/'.local'
        if not output.is_absolute():output=ROOT/output
        if not output.is_dir() or not output.is_relative_to(ROOT/'.local') or output.resolve(strict=True)!=output:
            raise RuntimeError('Packaged output root must be an existing directory in the disposable workspace')
        for ancestor in [output,*output.parents]:
            if ancestor==ROOT:break
            if ancestor.is_symlink() or ancestor.is_junction():raise RuntimeError('Packaged output root contains a redirected component')
        self.work=output/('windows-packaged-lifecycle-'+secrets.token_hex(12));self.work.mkdir()
        (self.work/'owner').write_text(self.token)
        self.identifier='org.essentialbudget.lifecycle.'+str(uuid.uuid4())
        self.scope=None;self.session=None;self.package=None;self.observations=[]

    def build_inputs(self):
        builder=load('packaged_build','windows-package-build.py')
        # Native tools are admitted from exact Cargo executable messages.
        names=['essential-budget-storage-probe','essential-budget-secret-probe','essential-budget-process-probe']
        command=['cargo','build','--manifest-path',str(ROOT/'apps/desktop/src-tauri/Cargo.toml'),
                 '--locked','--offline','--no-default-features','--features','resource-tools,runtime-probe,local-baseline',
                 '--target','x86_64-pc-windows-msvc','--message-format=json']
        for name in names:command+=['--bin',name]
        build=subprocess.run(command,cwd=ROOT,capture_output=True,timeout=300)
        (self.work/'probe-build.stdout').write_bytes(build.stdout);(self.work/'probe-build.stderr').write_bytes(build.stderr)
        if build.returncode:raise RuntimeError('Packaged fixture native tools failed to build')
        messages=[json.loads(line) for line in build.stdout.splitlines()]
        binaries={v['target']['name']:Path(v['executable']) for v in messages if v.get('reason')=='compiler-artifact' and v.get('executable')}
        if set(binaries)!=set(names):raise RuntimeError('Packaged native executable selection is ambiguous')
        native=self.work/'native-probes';native.mkdir()
        for name,path in list(binaries.items()):
            destination=native/(name+'.exe');shutil.copy2(path,destination)
            if destination.read_bytes()!=path.read_bytes():raise RuntimeError('Native probe copy changed')
            binaries[name]=destination
        self.package=builder.build('x86_64-pc-windows-msvc',self.args.manifest_sha256,self.args.mode,self.identifier,'Essential Budget Lifecycle',not self.args.ordinary_package)
        probe=self.work/'local-bootstrap.js'
        compiled=subprocess.run(['bun','build','packages/platform/probes/local-bootstrap.ts','--target','browser','--format','iife','--outfile',str(probe)],cwd=ROOT,capture_output=True,timeout=60)
        if compiled.returncode:raise RuntimeError('Shared adapter fixture build failed')
        files={str(path):hashlib.sha256(path.read_bytes()).hexdigest() for path in self.package['executable'].parent.rglob('*') if path.is_file()}
        for path in [*binaries.values(),probe,self.package['work']/'installer.msi',self.package['work']/'build-receipt.json']:files[str(path)]=hashlib.sha256(path.read_bytes()).hexdigest()
        plan={'schemaVersion':1,'identifier':self.identifier,'mode':self.args.mode,'manifestSha256':self.args.manifest_sha256,
            'binaries':{name:str(path) for name,path in binaries.items()},'adapterProbe':str(probe),
            'package':{name:str(self.package[name]) for name in ['work','executable','resources']},
            'packageReceipt':self.package['receipt'],'files':files}
        path=self.work/'build-plan.json';path.write_text(json.dumps(plan,indent=2)+'\n')
        return path

    def prepare(self):
        session_module=load('packaged_session','windows-packaged-session.py')
        self.interactive=session_module.interactive.interactive_boot()
        if __import__('ctypes').windll.shell32.IsUserAnAdmin():
            raise RuntimeError('Packaged lifecycle requires an ordinary interactive account')
        if self.args.plan is None:raise RuntimeError('An independently built exact package plan is required')
        plan_path=self.args.plan if self.args.plan.is_absolute() else ROOT/self.args.plan
        if plan_path.is_symlink() or not plan_path.resolve(strict=True).is_relative_to(ROOT):
            raise RuntimeError('Packaged build plan must belong to the disposable workspace')
        plan=json.loads(plan_path.read_text())
        if plan['schemaVersion']!=1 or plan['mode']!=self.args.mode or plan['manifestSha256']!=self.args.manifest_sha256:
            raise RuntimeError('Packaged input plan does not match the requested scope')
        for path,expected in plan['files'].items():
            candidate=Path(path)
            if not candidate.is_absolute() or not candidate.is_relative_to(ROOT) or candidate.resolve(strict=True)!=candidate:
                raise RuntimeError('Packaged planned input escaped its disposable workspace')
            for ancestor in [candidate,*candidate.parents]:
                if ancestor==ROOT:break
                if ancestor.is_symlink() or ancestor.is_junction():
                    raise RuntimeError('Packaged planned input contains a redirected component')
            if hashlib.sha256(candidate.read_bytes()).hexdigest()!=expected:
                raise RuntimeError('Packaged input bytes changed after build verification')
        if plan['packageReceipt'].get('instrumented') is not True or plan['packageReceipt'].get('productionDriverAbsent') is not False:
            raise RuntimeError('Interactive lifecycle requires the explicitly instrumented package')
        receipt=plan['packageReceipt']
        if any(receipt.get(key)!=value for key,value in {'target':'x86_64-pc-windows-msvc','mode':self.args.mode,'manifestSha256':self.args.manifest_sha256,'verifiedPackageBytes':True,'nativeAnalysisPassed':True,'redistributionReady':False,'redistributionIssue':'D272','actualLifecycleExecuted':False}.items()):
            raise RuntimeError('Package receipt is incomplete or has a different verification scope')
        if set(plan['binaries'])!={'essential-budget-storage-probe','essential-budget-secret-probe','essential-budget-process-probe'}:
            raise RuntimeError('Packaged native tool set is incomplete')
        self.identifier=plan['identifier']
        binaries={name:Path(path) for name,path in plan['binaries'].items()}
        self.package={name:Path(path) for name,path in plan['package'].items()};self.package['receipt']=plan['packageReceipt']
        probe=Path(plan['adapterProbe'])
        required={str(v) for v in [*binaries.values(),self.package['executable'],probe]}
        if not required<=plan['files'].keys():raise RuntimeError('Executable or adapter input is not pinned')
        actual={str(path) for path in self.package['executable'].parent.rglob('*') if path.is_file()}
        if not actual<=plan['files'].keys():raise RuntimeError('Packaged file set changed after verification')
        scope_module=load('packaged_scope','windows-packaged-scope.py')
        self.scope=scope_module.WindowsScope(self.work,self.identifier,binaries,self.args.manifest_sha256)
        self.scope.preflight()
        self.session=session_module.WindowsSession(self.work,self.package['executable'],binaries['essential-budget-process-probe'],self.scope.resources/'bin/initdb.exe',probe.read_text(encoding='utf-8'))

    def bootstrap(self):
        scope='019eea3b-04f0-7000-8000-000000000042'
        result=self.session.execute(json.dumps({'protocolVersion':1,'callId':scope,'operation':'bootstrap',
            'context':{'mode':'local','connectionId':scope,'generation':1},'request':None}))
        record=self.scope.record()
        self.observations.append({'statusOk':result.get('status')=='ok','retryLater':result.get('error',{}).get('code')=='retry_later',
            'stage':record['stage'],'recoveryRequired':result.get('value',{}).get('localRecoveryRequired') is True})
        return result

    def scenario(self):
        self.session.launch(expect_refusal=True)
        if (self.scope.storage/'data').exists():raise RuntimeError('Unreserved fixture initialized a database')
        for purpose in ['supervisor','application']:
            if self.scope.secret('read',purpose)!={'missing':True}:raise RuntimeError('Unreserved fixture created credentials')
        self.scope.reserve();self.session.launch()
        invalid=self.session.execute('{')
        if invalid.get('error',{}).get('code')!='invalid_input' or (self.scope.storage/'data').exists():
            raise RuntimeError('Invalid WebView request initialized database storage')
        slow=self.session.slow_bootstrap();first=self.bootstrap()
        if first.get('status')!='ok' or first['value'].get('localRecoveryRequired') is not True or first['value'].get('budgets')!=[]:
            raise RuntimeError('Packaged bootstrap did not require independent recovery enrollment')
        if slow!=first['value']:raise RuntimeError('Native and shared adapter bootstrap differ')
        record=self.scope.record()
        if record['stage']!='ready' or record['identity']!={'instance':first['value']['instanceId'],'user':first['value']['user']['id']}:
            raise RuntimeError('Packaged identity was not durably committed')
        fingerprints=[self.scope.secret('read',purpose) for purpose in ['supervisor','application']]
        if any(set(v)!={'fingerprint'} for v in fingerprints) or fingerprints[0]==fingerprints[1]:
            raise RuntimeError('Packaged native credentials are missing or not separated')
        self.scope.postmaster();self.session.quit();self.scope.confirm_stopped()
        self.session.launch()
        if self.bootstrap()!=first:raise RuntimeError('Packaged relaunch changed committed identity')
        survivor=self.scope.postmaster();self.session.crash_owned_application();self.session.launch()
        if self.bootstrap()!=first or self.scope.postmaster()!=survivor:
            raise RuntimeError('Packaged relaunch did not adopt the same authenticated server')
        for _ in range(2):
            self.scope.crash_postmaster()
            if self.bootstrap().get('error',{}).get('code')!='retry_later' or self.bootstrap()!=first:
                raise RuntimeError('Packaged running-worker crash recovery failed')
            self.scope.postmaster()
        self.session.quit();self.scope.confirm_stopped()
        if self.scope.record()!=record:raise RuntimeError('Crash recovery changed committed installation metadata')
        if [self.scope.secret('read',purpose) for purpose in ['supervisor','application']]!=fingerprints:
            raise RuntimeError('Packaged relaunch changed persistent credentials')
        self.observations.append({'unreservedRefused':True,'invalidInputLazy':True,'slowBootstrapCompleted':True,
            'identityDurable':True,'supportedQuit':True,'survivorAdopted':True,'ownedPostmasterCrashesRecovered':2,
            'nativeCredentialsRetained':True,'financialEntryRecoveryRequired':True})

    def cleanup(self):
        if (self.work/'owner').read_text()!=self.token:raise RuntimeError('Lifecycle workspace ownership changed')
        try:
            if self.session is not None:self.session.close()
        finally:
            # Database cleanup is independent of successful WebView teardown.
            if self.scope is not None:self.scope.cleanup()

    def run(self):
        passed=False;cleaned=False
        try:
            self.prepare();self.scenario();passed=True
        finally:
            try:
                self.cleanup();cleaned=True
            finally:
                result={'status':'passed' if passed and cleaned else 'failed','mode':self.args.mode,
                    'actualWindows':os.name=='nt','scenarioCompleted':passed,'cleanupCompleted':cleaned,
                    'observations':self.observations,'redistributionReady':False,'redistributionIssue':'D272'}
                if self.package is not None:result['package']=self.package['receipt']
                (self.work/'result.json').write_text(json.dumps(result,indent=2)+'\n')
        return self.work

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode',choices=['debug','release'],default=os.environ.get('EB_WINDOWS_PACKAGE_MODE'))
    parser.add_argument('--manifest-sha256',default=os.environ.get('EB_DATABASE_MANIFEST_SHA256'))
    parser.add_argument('--allow-local-database-validation',action='store_true')
    parser.add_argument('--plan',type=Path,default=os.environ.get('EB_WINDOWS_PACKAGE_PLAN'))
    parser.add_argument('--output-root',type=Path)
    parser.add_argument('--prepare-only',action='store_true')
    parser.add_argument('--ordinary-package',action='store_true')
    args=parser.parse_args()
    if args.mode not in ['debug','release']:parser.error('An explicit package mode is required')
    if not args.manifest_sha256 or len(args.manifest_sha256)!=64 or any(c not in '0123456789abcdef' for c in args.manifest_sha256):
        parser.error('A verified manifest digest is required')
    if args.ordinary_package and not args.prepare_only:parser.error('Ordinary package inspection is build-only')
    if args.prepare_only:
        if args.plan is not None:parser.error('Preparation does not consume a build plan')
        Lifecycle(args).build_inputs()
        print('Packaged inputs built; actual interactive execution is still required.')
    else:
        Lifecycle(args).run()
        print('Complete packaged Windows lifecycle and owned cleanup passed.')
