"""Native refusal checks around an actual packaged application's initializer."""
from ctypes import wintypes
from types import SimpleNamespace
import ctypes,json,subprocess,sys


def duplicate(api,handle):
    api.GetCurrentProcess.argtypes=[];api.GetCurrentProcess.restype=wintypes.HANDLE
    api.DuplicateHandle.argtypes=[wintypes.HANDLE,wintypes.HANDLE,wintypes.HANDLE,ctypes.POINTER(wintypes.HANDLE),wintypes.DWORD,wintypes.BOOL,wintypes.DWORD]
    api.DuplicateHandle.restype=wintypes.BOOL
    result=wintypes.HANDLE();current=api.GetCurrentProcess()
    if not api.DuplicateHandle(current,handle,current,ctypes.byref(result),0,False,2):
        raise RuntimeError('Owned native control handle could not be retained')
    return result.value


def foreign_thread(session,hold):
    api=hold.api
    api.GetProcessId.argtypes=[wintypes.HANDLE];api.GetProcessId.restype=wintypes.DWORD
    child=subprocess.Popen([sys.executable,'-c','import time; time.sleep(240)'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    thread=None;injected=False;mutations=[];refused=False
    try:
        observed=subprocess.run([str(session.process_probe),'once',str(child.pid),sys.executable],capture_output=True,timeout=15)
        if observed.returncode!=0 or observed.stderr:raise RuntimeError('Owned native control process proof unavailable')
        proof=json.loads(observed.stdout)
        times=[wintypes.FILETIME() for _ in range(4)]
        if proof.get('verified') is not True or proof.get('pid')!=child.pid or not api.GetProcessTimes(int(child._handle),*(ctypes.byref(v) for v in times)):
            raise RuntimeError('Owned native control process identity unavailable')
        if ((times[0].dwHighDateTime<<32)|times[0].dwLowDateTime)!=proof['creation'] or child.poll() is not None:
            raise RuntimeError('Owned native control process changed')
        threads=sorted(tid for tid,pid in hold.snapshot(False) if pid==child.pid)
        if not threads:raise RuntimeError('Owned native control thread unavailable')
        tid=threads[0];thread=api.OpenThread(0x0002|0x0800,False,tid)
        if not thread or api.GetProcessIdOfThread(thread)!=child.pid:raise RuntimeError('Owned native control thread changed')
        snapshot=hold.snapshot;suspend=api.SuspendThread
        def observed_snapshot(processes):
            nonlocal injected
            values=snapshot(processes)
            if not processes and not injected and hold.process:
                target=api.GetProcessId(hold.process)
                if not target or target==child.pid:raise RuntimeError('Initializer and control process are not distinct')
                injected=True
                return [(tid,target)]
            return values
        def observed_suspend(handle):
            mutations.append(api.GetProcessIdOfThread(handle))
            return suspend(handle)
        hold.snapshot=observed_snapshot;api.SuspendThread=observed_suspend
        try:hold.pause()
        except RuntimeError as error:
            if str(error)!='Initializer thread identity changed':raise
            refused=True
        if not refused:raise AssertionError('Foreign thread received initializer authority')
        if not injected or mutations or child.poll() is not None:
            raise AssertionError('Foreign-thread refusal did not precede native mutation')
    finally:
        try:hold.resume()
        finally:
            try:
                if thread and not api.CloseHandle(thread):raise RuntimeError('Control thread handle cleanup failed')
            finally:
                if child.poll() is None:child.kill()
                child.wait(timeout=10);child._handle.Close()
    return {'kind':'foreign-thread','actualProcessIdentityMatched':True,'foreignObservationInjected':True,'refusedBeforeSuspend':True,'ownedControlProcessExited':True}


def changed_resume_count(session,hold):
    hold.pause();api=hold.api;process=None;thread=None;extra=False;refused=False;own_resumed=False
    try:
        if not hold.threads or api.WaitForSingleObject(hold.process,0)!=258:
            raise RuntimeError('Actual held initializer unavailable for resume control')
        process=duplicate(api,hold.process);thread=duplicate(api,hold.threads[0])
        previous=api.SuspendThread(thread);extra=previous!=0xffffffff
        if previous!=1:raise RuntimeError('Native resume control did not observe exactly one original pause')
        try:
            hold.resume();own_resumed=True
        except RuntimeError as error:
            own_resumed=hold.process is None and not hold.threads
            if str(error)!='Owned initializer thread did not resume':raise
            refused=True
        if not refused:raise AssertionError('Live initializer accepted a changed suspend count')
        if not own_resumed or api.WaitForSingleObject(process,0)!=258:
            raise RuntimeError('Resume control lost its exact live initializer')
    finally:
        try:
            if not own_resumed:hold.resume()
        finally:
            try:
                if extra and api.ResumeThread(thread)!=1:raise RuntimeError('Native control pause cleanup failed')
            finally:
                errors=[]
                for handle in [thread,process]:
                    try:
                        if handle and not api.CloseHandle(handle):raise RuntimeError('Native control handle cleanup failed')
                    except BaseException as error:errors.append(error)
                if errors:raise BaseExceptionGroup('Native control handles were not all released',errors)
    return {'kind':'resume-count','actualInitializerHeld':True,'additionalPauseObserved':True,'changedCountRefused':True,'controlPauseRemoved':True}


def run(session,kind):
    import importlib.util
    from pathlib import Path
    spec=importlib.util.spec_from_file_location('controlled_initializer_hold',Path(__file__).with_name('windows-initializer-hold.py'))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    hold=module.InitializerHold(SimpleNamespace(pid=session.native_pid,poll=session.native_poll),session.process_probe,session.initializer_path)
    if kind=='foreign-thread':return foreign_thread(session,hold)
    if kind=='resume-count':return changed_resume_count(session,hold)
    raise RuntimeError('Unknown actual initializer control')
