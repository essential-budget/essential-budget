"""Native pause control for a positively verified, freshly owned initializer."""
import ctypes,json,subprocess,time
from ctypes import wintypes

class ProcessEntry(ctypes.Structure):
    _fields_=[('size',wintypes.DWORD),('usage',wintypes.DWORD),('pid',wintypes.DWORD),
              ('heap',ctypes.c_size_t),('module',wintypes.DWORD),('threads',wintypes.DWORD),
              ('parent',wintypes.DWORD),('priority',wintypes.LONG),('flags',wintypes.DWORD),
              ('image',wintypes.WCHAR*260)]

class ThreadEntry(ctypes.Structure):
    _fields_=[('size',wintypes.DWORD),('usage',wintypes.DWORD),('tid',wintypes.DWORD),
              ('owner',wintypes.DWORD),('base',wintypes.LONG),('delta',wintypes.LONG),
              ('flags',wintypes.DWORD)]

class InitializerHold:
    def __init__(self, child, process_probe, executable):
        self.child=child;self.probe=process_probe;self.executable=executable
        self.process=None;self.threads=[]
        self.api=ctypes.WinDLL('kernel32',use_last_error=True)
        declarations={
            'CreateToolhelp32Snapshot':([wintypes.DWORD,wintypes.DWORD],wintypes.HANDLE),
            'CloseHandle':([wintypes.HANDLE],wintypes.BOOL),
            'OpenProcess':([wintypes.DWORD,wintypes.BOOL,wintypes.DWORD],wintypes.HANDLE),
            'OpenThread':([wintypes.DWORD,wintypes.BOOL,wintypes.DWORD],wintypes.HANDLE),
            'GetProcessIdOfThread':([wintypes.HANDLE],wintypes.DWORD),
            'SuspendThread':([wintypes.HANDLE],wintypes.DWORD),
            'ResumeThread':([wintypes.HANDLE],wintypes.DWORD),
            'WaitForSingleObject':([wintypes.HANDLE,wintypes.DWORD],wintypes.DWORD),
            'GetProcessTimes':([wintypes.HANDLE,*([ctypes.POINTER(wintypes.FILETIME)]*4)],wintypes.BOOL),
        }
        for name,(args,result) in declarations.items():
            method=getattr(self.api,name);method.argtypes=args;method.restype=result
        for prefix,entry in [('Process',ProcessEntry),('Thread',ThreadEntry)]:
            for suffix in ['First','Next']:
                name=prefix+'32'+suffix+('W' if prefix=='Process' else '')
                method=getattr(self.api,name);method.argtypes=[wintypes.HANDLE,ctypes.POINTER(entry)];method.restype=wintypes.BOOL

    def snapshot(self,processes):
        kind=2 if processes else 4;entry=ProcessEntry if processes else ThreadEntry
        prefix='Process' if processes else 'Thread';suffix='W' if processes else ''
        handle=self.api.CreateToolhelp32Snapshot(kind,0)
        if not handle or handle==ctypes.c_void_p(-1).value:raise RuntimeError('Native snapshot unavailable')
        result=[]
        try:
            value=entry();value.size=ctypes.sizeof(entry)
            if not getattr(self.api,prefix+'32First'+suffix)(handle,ctypes.byref(value)):
                raise RuntimeError('Native snapshot was incomplete')
            for _ in range(65536):
                result.append((value.pid,value.parent,value.image) if processes else (value.tid,value.owner))
                if not getattr(self.api,prefix+'32Next'+suffix)(handle,ctypes.byref(value)):
                    if ctypes.get_last_error()!=18:raise RuntimeError('Native snapshot ended unexpectedly')
                    return result
            raise RuntimeError('Native snapshot bound exceeded')
        finally:
            if not self.api.CloseHandle(handle):raise RuntimeError('Snapshot handle cleanup failed')

    def pause(self):
        deadline=time.monotonic()+180
        while time.monotonic()<deadline:
            if self.child.poll() is not None:raise RuntimeError('Owned application exited before initializer observation')
            matches=[pid for pid,parent,image in self.snapshot(True) if parent==self.child.pid and image.lower()=='initdb.exe']
            if len(matches)>1:raise RuntimeError('Owned initializer is ambiguous')
            if matches:
                pid=matches[0]
                observed=subprocess.run([str(self.probe),'once',str(pid),str(self.executable)],capture_output=True,timeout=10)
                if observed.returncode!=0:raise RuntimeError('Owned initializer image/account proof failed')
                identity=json.loads(observed.stdout)
                if identity.get('verified') is not True or identity.get('pid')!=pid:raise RuntimeError('Initializer proof is invalid')
                self.process=self.api.OpenProcess(0x100000|0x1000,False,pid)
                if not self.process:raise RuntimeError('Initializer process handle unavailable')
                try:
                    times=[wintypes.FILETIME() for _ in range(4)]
                    if not self.api.GetProcessTimes(self.process,*(ctypes.byref(value) for value in times)):
                        raise RuntimeError('Initializer creation time unavailable')
                    creation=(times[0].dwHighDateTime<<32)|times[0].dwLowDateTime
                    if creation!=identity['creation'] or self.api.WaitForSingleObject(self.process,0)!=258:
                        raise RuntimeError('Initializer process identity changed')
                    held_ids=set()
                    for _ in range(16):
                        current={tid for tid,owner in self.snapshot(False) if owner==pid}
                        if current and current<=held_ids:break
                        if not current or len(current)>1024:raise RuntimeError('Initializer thread observation unavailable')
                        for tid in sorted(current-held_ids):
                            handle=self.api.OpenThread(0x0002|0x0800,False,tid)
                            if not handle:raise RuntimeError('Owned initializer thread unavailable')
                            retained=False
                            try:
                                if self.api.GetProcessIdOfThread(handle)!=pid:raise RuntimeError('Initializer thread identity changed')
                                previous=self.api.SuspendThread(handle)
                                if previous==0xffffffff:raise RuntimeError('Initializer thread could not be paused')
                                self.threads.append(handle);held_ids.add(tid);retained=True
                                if previous!=0:raise RuntimeError('Initializer thread was already paused')
                            finally:
                                if not retained and not self.api.CloseHandle(handle):raise RuntimeError('Thread handle cleanup failed')
                    else:raise RuntimeError('Initializer thread set did not settle within its bound')
                    if not self.threads or self.api.WaitForSingleObject(self.process,0)!=258:
                        raise RuntimeError('Held initializer is unavailable')
                    return
                except BaseException:
                    self.resume();raise
            time.sleep(.01)
        raise RuntimeError('Owned initializer observation deadline expired')

    def resume(self):
        failures=[]
        for handle in reversed(self.threads):
            resumed=self.api.ResumeThread(handle)
            if resumed!=1 and self.api.WaitForSingleObject(self.process,0)!=0:
                failures.append('Owned initializer thread did not resume')
            if not self.api.CloseHandle(handle):failures.append('Thread handle cleanup failed')
        self.threads=[]
        if self.process:
            if not self.api.CloseHandle(self.process):failures.append('Process handle cleanup failed')
            self.process=None
        if failures:raise RuntimeError('; '.join(failures))
