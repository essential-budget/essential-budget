"""Native ownership and cleanup for synthetic packaged Windows lifecycle scopes."""
from contextlib import ExitStack
from pathlib import Path
import ctypes,hashlib,importlib.util,itertools,json,os,secrets,shutil,stat,subprocess,time,uuid
from ctypes import wintypes

ROOT=Path(__file__).resolve().parents[1]

def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

server=load('packaged_server',ROOT/'scripts/check-windows-server.py')

class WindowsScope:
    def __init__(self,work,identifier,binaries,digest):
        prefix='org.essentialbudget.lifecycle.'
        if not identifier.startswith(prefix):raise RuntimeError('Synthetic compiled identifier required')
        self.installation=identifier.removeprefix(prefix)
        if str(uuid.UUID(self.installation))!=self.installation:raise RuntimeError('Canonical synthetic installation identity required')
        self.work=Path(work);self.identifier=identifier;self.binaries=binaries;self.digest=digest
        self.token=secrets.token_hex(24);self.ledger=self.work/'system-scope-ownership.json';self.owned=False
        self.socket='eb-pg-'+secrets.token_hex(16)
        folders=json.loads(server.storage.powershell(r"""
$ErrorActionPreference='Stop'
@{local=[Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData);common=[Environment]::GetFolderPath([Environment+SpecialFolder]::CommonApplicationData);sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value}|ConvertTo-Json -Compress
""",{}))
        namespace=hashlib.sha256(b'essential-budget/windows-fallback/v1\0'+folders['sid'].encode('ascii')).hexdigest()
        self.app_directory=Path(folders['local'])/identifier
        self.storage=self.app_directory/'database'
        self.fallback_parent=Path(folders['common'])/('eb-'+namespace)
        self.fallback=self.fallback_parent/'database'
        self.coordination=Path(folders['local'])/'EssentialBudgetCredentialCoordination'
        self.resources=self.fallback_parent/('pg-'+digest)
        self.guard=server.WindowsServerTests();self.guard.observations=[];self.guard.owned_processes=[]
        self.held=ExitStack();self.observed_pids=set()
        self.kernel=server.processes.kernel_api()
        self.kernel.GetProcessTimes.argtypes=[wintypes.HANDLE,*([ctypes.POINTER(wintypes.FILETIME)]*4)]
        self.kernel.GetProcessTimes.restype=wintypes.BOOL

    def secret(self,operation,purpose):
        r=subprocess.run([str(self.binaries['essential-budget-secret-probe']),operation,self.installation,purpose],capture_output=True,timeout=20)
        if r.returncode!=0 or r.stderr:raise RuntimeError('Scoped native credential operation unavailable')
        result=json.loads(r.stdout)
        if operation=='read' and not (result=={'missing':True} or set(result)=={'fingerprint'}):
            raise RuntimeError('Scoped native credential observation invalid')
        if operation=='delete' and result!={'removed':True}:raise RuntimeError('Scoped credential deletion unconfirmed')
        return result

    def preflight(self):
        self.paths=[self.app_directory,self.fallback_parent]
        if any(os.path.lexists(p) for p in self.paths):raise RuntimeError('Fresh disposable account storage is required')
        coordination_absent=not os.path.lexists(self.coordination)
        if coordination_absent:self.paths.append(self.coordination)
        # Record absence before the credential reader may create coordination storage.
        value={'token':self.token,'installation':self.installation,'identifier':self.identifier,'socket':self.socket,'pathsObservedAbsent':[str(p) for p in self.paths],'credentialsObservedAbsent':[]}
        with self.ledger.open('x') as stream:stream.write(json.dumps(value,indent=2)+'\n')
        self.owned=True
        for purpose in ['supervisor','application']:
            if self.secret('read',purpose)!={'missing':True}:raise RuntimeError('Synthetic credential target already exists')
            value['credentialsObservedAbsent'].append(purpose)
            self.ledger.write_text(json.dumps(value,indent=2)+'\n')

    def verify_ownership(self):
        if not self.owned:raise RuntimeError('Disposable ownership preflight is incomplete')
        value=json.loads(self.ledger.read_text())
        if value['token']!=self.token or value['installation']!=self.installation or value['identifier']!=self.identifier or value['pathsObservedAbsent']!=[str(p) for p in self.paths]:
            raise RuntimeError('Disposable ownership ledger changed')
        if value['credentialsObservedAbsent']!=['supervisor','application']:
            raise RuntimeError('Both credential targets require independently observed absence')

    def reserve(self):
        self.verify_ownership()
        # Initializer controls reserve before WebView creates its app directory.
        # Only this absent, ledger-owned parent is created here; native storage
        # still validates inherited ancestry and creates the private data child.
        if self.storage==self.app_directory/'database' and not os.path.lexists(self.app_directory):
            self.app_directory.mkdir()
        record={'format':1,'installation':self.installation,'socket':self.socket,'stage':'reserved','identity':None}
        encoded=json.dumps(record,separators=(',',':'),sort_keys=True)
        r=subprocess.run([str(self.binaries['essential-budget-storage-probe']),str(self.storage),'installation-write',encoded],input=b'q',capture_output=True,timeout=15)
        if (r.returncode,r.stdout,r.stderr)!=(0,b'locked\n',b''):raise RuntimeError('Packaged installation reservation failed')
        if (self.storage/'installation.json').read_bytes()!=encoded.encode():raise RuntimeError('Packaged reservation readback changed')

    def record(self):
        path=self.storage/'installation.json'
        value=json.loads(path.read_bytes())
        if value['installation']!=self.installation or value['socket']!=self.socket:raise RuntimeError('Packaged metadata ownership mismatch')
        if value['stage'] not in ['reserved','credentials-ready','cluster-initializing','cluster-ready','schema-ready','ready']:
            raise RuntimeError('Packaged metadata stage invalid')
        if (self.fallback/'installation.json').exists():raise RuntimeError('Unexpected competing fallback installation')
        return value

    def postmaster(self):
        self.verify_ownership()
        self.record();data=self.storage/'data'
        lines=(data/'postmaster.pid').read_bytes().splitlines()
        if len(lines)!=8 or not Path(lines[1].decode('utf-8')).samefile(data) or (data/'PG_VERSION').read_text().strip()!='17':
            raise RuntimeError('Packaged database process record invalid')
        pid=int(lines[0]);r=subprocess.run([str(self.binaries['essential-budget-process-probe']),'postgres','x86_64-pc-windows-msvc',str(self.resources),self.digest,str(pid)],capture_output=True,timeout=30)
        if r.returncode!=0 or r.stderr:raise RuntimeError('Packaged database native image/account proof unavailable')
        value=json.loads(r.stdout)
        if value.get('verified') is not True or value.get('pid')!=pid:raise RuntimeError('Packaged process proof invalid')
        if pid not in self.observed_pids:
            if type(value.get('creation')) is not int or value['creation']<=0:
                raise RuntimeError('Packaged database creation identity unavailable')
            self.held.enter_context(self.guard.held(pid,str(self.resources),str(data),expected_creation=value['creation']))
            self.observed_pids.add(pid)
        return value

    def crash_postmaster(self):
        value=self.postmaster();kernel=self.kernel
        handle=kernel.OpenProcess(0x100000|0x1000|1,False,value['pid'])
        if not handle:raise RuntimeError('Owned database fault-injection handle unavailable')
        try:
            times=[wintypes.FILETIME() for _ in range(4)]
            if not kernel.GetProcessTimes(handle,*(ctypes.byref(t) for t in times)) or ((times[0].dwHighDateTime<<32)|times[0].dwLowDateTime)!=value['creation']:
                raise RuntimeError('Owned database process changed before fault injection')
            if kernel.WaitForSingleObject(handle,0)!=258 or not kernel.TerminateProcess(handle,91) or kernel.WaitForSingleObject(handle,5000)!=0:
                raise RuntimeError('Owned postmaster fault injection failed')
        finally:
            if not kernel.CloseHandle(handle):raise RuntimeError('Fault-injection handle cleanup failed')

    def confirm_stopped(self):
        if (self.storage/'data/postmaster.pid').exists():raise RuntimeError('Packaged supported shutdown left its process record')
        self.held.close();self.observed_pids.clear()

    def wait_file_user(self, pid, creation, deadline):
        # Restart Manager identifies a user of an owned file. This grants only
        # query/synchronize observation, never signaling or termination rights.
        if type(pid) is not int or not 0<pid<2**32 or pid==os.getpid() or type(creation) is not int or not 0<creation<2**64:
            raise RuntimeError('Owned file-user identity is invalid')
        if not 0<deadline-time.monotonic()<=60:raise RuntimeError('Owned file-user observation deadline expired')
        handle=self.kernel.OpenProcess(0x100000|0x1000,False,pid)
        if not handle:
            if ctypes.get_last_error()!=87:raise RuntimeError('Owned file-user handle unavailable')
            if deadline-time.monotonic()<30:raise RuntimeError('Owned file-user observation deadline expired')
            absence=json.loads(server.storage.powershell(r"""
$ErrorActionPreference='Stop';$v=[Console]::In.ReadToEnd()|ConvertFrom-Json
$ids=@(Get-Process -ErrorAction Stop|ForEach-Object {$_.Id})
if($ids.Count -eq 0 -or $ids.Count -gt 65536 -or $ids -notcontains $PID -or $ids -notcontains $v.caller){throw 'Incomplete process enumeration'}
@{absent=($ids -notcontains $v.pid)}|ConvertTo-Json -Compress
""",{'pid':pid,'caller':os.getpid()}))
            if not isinstance(absence,dict) or set(absence)!={'absent'} or absence['absent'] is not True:
                raise RuntimeError('Unopened file-user process is not independently absent')
            if time.monotonic()>=deadline:raise RuntimeError('Owned file-user observation deadline expired')
            return 'independently-absent'
        errors=[]
        try:
            values=[wintypes.FILETIME() for _ in range(4)]
            if not self.kernel.GetProcessTimes(handle,*(ctypes.byref(value) for value in values)):
                raise RuntimeError('Owned file-user creation time unavailable')
            if (values[0].dwHighDateTime<<32)|values[0].dwLowDateTime!=creation:
                raise RuntimeError('Owned file-user creation identity changed')
            remaining=deadline-time.monotonic()
            if not 0<remaining<=60:raise RuntimeError('Owned file-user observation deadline expired')
            if self.kernel.WaitForSingleObject(handle,max(1,int(remaining*1000)))!=0:
                raise RuntimeError('Owned file-user process did not exit within its bound')
        except BaseException as error:errors.append(error)
        try:
            if not self.kernel.CloseHandle(handle):raise RuntimeError('Owned file-user handle cleanup failed')
        except BaseException as error:errors.append(error)
        if errors:raise BaseExceptionGroup('Owned file-user observation failed',errors)
        return 'held-process-exited'

    def wait_webview_file_users(self):
        self.verify_ownership()
        metrics=self.app_directory/'EBWebView'/'BrowserMetrics'
        deadline=time.monotonic()+60
        receipt={'status':'running','maximumSeconds':60,'filesObserved':0,'processes':[],
                 'processesSignaled':False,'referenceAbsenceClaimed':False}
        failure=None
        try:
            # Check each ancestor before enumeration; never follow a redirected
            # profile or a redirected metrics entry into an unrelated location.
            for path in [self.app_directory,metrics.parent,metrics]:
                if not os.path.lexists(path):
                    receipt['status']='passed';return
                if path.is_symlink() or path.is_junction() or not path.is_dir():
                    raise RuntimeError('Owned WebView metrics directory changed')
            entries=list(itertools.islice(metrics.iterdir(),17))
            if len(entries)>16:raise RuntimeError('Owned WebView metrics observation bound exceeded')
            observed=set()
            for path in entries:
                if path.is_symlink() or path.is_junction() or not path.is_file():
                    raise RuntimeError('Owned WebView metrics entry changed')
                if deadline-time.monotonic()<30:raise RuntimeError('Owned file-user observation deadline expired')
                users=server.locations.resources.fallback.file_users_snapshot(self.app_directory,path)
                if not isinstance(users,dict) or users.get('status')!='observed' or any(type(users.get(key)) is not int or users[key]!=0 for key in ['error','endSessionError']):
                    raise RuntimeError('Owned WebView file-user observation incomplete')
                processes=users.get('processes')
                if not isinstance(processes,list) or len(processes)>128 or type(users.get('needed')) is not int or users['needed']!=len(processes) or users.get('referenceAbsenceProven') is not False:
                    raise RuntimeError('Owned WebView file-user observation invalid')
                receipt['filesObserved']+=1
                for process in processes:
                    if not isinstance(process,dict) or any(type(process.get(key)) is not int for key in ['pid','startedLow','startedHigh']):
                        raise RuntimeError('Owned WebView file-user identity invalid')
                    if any(not -2**31<=process[key]<2**32 for key in ['startedLow','startedHigh']):
                        raise RuntimeError('Owned WebView file-user creation identity invalid')
                    identity=(process['pid'],((process['startedHigh']&0xffffffff)<<32)|(process['startedLow']&0xffffffff))
                    if identity in observed:continue
                    if len(observed)>=128:raise RuntimeError('Owned WebView file-user observation bound exceeded')
                    result=self.wait_file_user(*identity,deadline)
                    observed.add(identity)
                    receipt['processes'].append({'pid':identity[0],'creation':identity[1],'result':result})
            receipt['status']='passed'
        except BaseException as error:
            failure=error;receipt.update(status='failed',errorType=type(error).__name__);raise
        finally:
            # Empty Restart Manager output is not proof of no remaining file
            # references. The subsequent one-attempt removal must still pass.
            try:(self.work/'webview-file-user-wait.json').write_text(json.dumps(receipt,indent=2)+'\n')
            except BaseException as error:
                if failure is not None:raise BaseExceptionGroup('Owned file-user observation and recording failed',[failure,error])
                raise

    def cleanup(self):
        if not self.owned:return
        value=json.loads(self.ledger.read_text())
        if value['token']!=self.token or value['installation']!=self.installation or value['identifier']!=self.identifier or value['pathsObservedAbsent']!=[str(p) for p in self.paths]:
            raise RuntimeError('Packaged scope ownership changed; cleanup refused')
        record=self.storage/'installation.json'
        if record.exists():self.record()
        if (self.storage/'data/postmaster.pid').exists():self.postmaster()
        self.held.close()
        if (self.storage/'data/postmaster.pid').exists():raise RuntimeError('Owned supported database cleanup left its process record')
        self.observed_pids.clear()
        for purpose in value['credentialsObservedAbsent']:
            if purpose not in ['supervisor','application']:raise RuntimeError('Unexpected credential ownership scope')
            if self.secret('read',purpose)!={'missing':True}:self.secret('delete',purpose)
            if self.secret('read',purpose)!={'missing':True}:raise RuntimeError('Owned credential remains')
        for path in self.paths:
            if not os.path.lexists(path):continue
            if path.is_symlink() or path.is_junction() or not path.is_dir():raise RuntimeError('Owned path type changed; cleanup refused')
            if any(p.is_symlink() or p.is_junction() for p in path.rglob('*')):raise RuntimeError('Redirected owned descendant; cleanup refused')
            if path==self.app_directory:self.wait_webview_file_users()
            shutil.rmtree(path, onexc=self.removal_failure)
            if os.path.lexists(path):raise RuntimeError('Owned packaged path remains')
        (self.work/'system-cleanup.json').write_text(json.dumps({'verified':True,'ownedCredentialTargetsAbsent':len(value['credentialsObservedAbsent']),'ownedSystemPathsAbsent':True,'heldDatabaseProcessesExited':len(self.guard.observations)})+'\n')

    def removal_failure(self, operation, path, error):
        # Observe the failed owned entry without changing its attributes or
        # retrying removal. The original failure remains authoritative.
        observation={'operation':next((name for name in ['unlink','rmdir','scandir','lstat'] if operation is getattr(os,name,None)),'other'),
                     'accessDenied':isinstance(error,PermissionError),'winerror':getattr(error,'winerror',None),'attributesAvailable':False}
        try:
            entry=Path(path).lstat();attributes=getattr(entry,'st_file_attributes',None)
            if attributes is not None:
                observation.update(attributesAvailable=True,readOnly=bool(attributes&stat.FILE_ATTRIBUTE_READONLY),
                                   reparsePoint=bool(attributes&stat.FILE_ATTRIBUTE_REPARSE_POINT),directory=bool(attributes&stat.FILE_ATTRIBUTE_DIRECTORY))
        except OSError:
            pass
        if observation.get('attributesAvailable') and not observation.get('directory') and not observation.get('reparsePoint'):
            try:
                owned=next(root for root in self.paths if Path(path).is_relative_to(root))
                observation['fileUsers']=server.locations.resources.fallback.file_users_snapshot(owned,Path(path))
            except Exception:
                observation['fileUsersUnavailable']=True
        try:
            with (self.work/'system-cleanup-failures.jsonl').open('a') as stream:stream.write(json.dumps(observation)+'\n')
        except OSError as diagnostic_error:
            raise ExceptionGroup('Owned removal and diagnostic recording failed',[error,diagnostic_error])
        raise error
