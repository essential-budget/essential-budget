//! Restricted child creation with a kill-on-close guard established at birth.
use crate::{
    local_environment::LocalEnvironment,
    local_libpq_library::LocalDatabaseResources,
    windows_file_identity::file_identity,
    windows_initialization_token::{restricted_token, verify_restricted_process},
    windows_process::WindowsDatabaseProcess,
};
use essential_budget_native::windows_command_line;
use std::ffi::OsString;
use std::fs::{File, OpenOptions};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr::{null, null_mut};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Globalization::CompareStringOrdinal;
use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::SystemInformation::{GetSystemDirectoryW, GetWindowsDirectoryW};
use windows_sys::Win32::System::Threading::*;

const UNAVAILABLE: &str = "Local initialization process unavailable";

struct Attributes(Vec<u64>);
impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.0.as_mut_ptr().cast()) };
    }
}

pub(crate) struct WindowsChildProcess {
    process: OwnedHandle,
    job: OwnedHandle,
    assigned: bool,
    armed: bool,
    _image: File,
}

impl WindowsChildProcess {
    pub(crate) fn spawn(
        application: &Path,
        arguments: &[Vec<u16>],
        environment: &LocalEnvironment,
        current_directory: Option<&Path>,
        checkpoint: Option<fn(u32)>,
    ) -> Result<Self, &'static str> {
        environment.verify()?;
        if !application.is_absolute() {
            return Err(UNAVAILABLE);
        }
        let image = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(application)
            .map_err(|_| UNAVAILABLE)?;
        let app: Vec<u16> = application.as_os_str().encode_wide().collect();
        let mut command = windows_command_line(&app, arguments)?;
        let app: Vec<u16> = app.into_iter().chain(Some(0)).collect();
        let (variables, default_directory) = child_environment(environment)?;
        let directory = if let Some(path) = current_directory {
            essential_budget_native::windows_storage::windows_storage_paths(
                path.to_str().ok_or(UNAVAILABLE)?,
            )?;
            path.as_os_str().encode_wide().chain(Some(0)).collect()
        } else {
            default_directory
        };
        let token = restricted_token()?;
        // SAFETY: every successful handle transfers once to an owning value.
        // Attribute arrays, command, environment and startup structures stay live
        // through process creation. The suspended child belongs to the job at birth.
        unsafe {
            let job = CreateJobObjectW(null(), null());
            if job.is_null() {
                return Err(UNAVAILABLE);
            }
            let job = OwnedHandle::from_raw_handle(job);
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&limits) as u32,
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            let security = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: null_mut(),
                bInheritHandle: 1,
            };
            let null_name: Vec<u16> = "NUL".encode_utf16().chain(Some(0)).collect();
            let output = CreateFileW(
                null_name.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                &security,
                OPEN_EXISTING,
                0,
                null_mut(),
            );
            if output == INVALID_HANDLE_VALUE {
                return Err(UNAVAILABLE);
            }
            let output = OwnedHandle::from_raw_handle(output);
            let handles = [output.as_raw_handle()];
            let mut size = 0;
            InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size);
            if !(8..=65536).contains(&size) {
                return Err(UNAVAILABLE);
            }
            let mut buffer = vec![0_u64; size.div_ceil(8)];
            if InitializeProcThreadAttributeList(buffer.as_mut_ptr().cast(), 2, 0, &mut size) == 0 {
                return Err(UNAVAILABLE);
            }
            let mut attributes = Attributes(buffer);
            if UpdateProcThreadAttribute(
                attributes.0.as_mut_ptr().cast(),
                0,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                handles.as_ptr().cast(),
                std::mem::size_of_val(&handles),
                null_mut(),
                null(),
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            // Creation-time job membership closes the parent-crash interval
            // between creating a suspended process and assigning it afterward.
            let jobs = [job.as_raw_handle()];
            if UpdateProcThreadAttribute(
                attributes.0.as_mut_ptr().cast(),
                0,
                PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                jobs.as_ptr().cast(),
                std::mem::size_of_val(&jobs),
                null_mut(),
                null(),
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            let mut startup = STARTUPINFOEXW::default();
            startup.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
            startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            startup.StartupInfo.hStdInput = output.as_raw_handle();
            startup.StartupInfo.hStdOutput = output.as_raw_handle();
            startup.StartupInfo.hStdError = output.as_raw_handle();
            startup.lpAttributeList = attributes.0.as_mut_ptr().cast();
            let mut info = PROCESS_INFORMATION::default();
            if CreateProcessAsUserW(
                token.as_raw_handle(),
                app.as_ptr(),
                command.as_mut_ptr(),
                null(),
                null(),
                1,
                CREATE_SUSPENDED
                    | CREATE_NO_WINDOW
                    | CREATE_UNICODE_ENVIRONMENT
                    | EXTENDED_STARTUPINFO_PRESENT,
                variables.as_ptr().cast(),
                directory.as_ptr(),
                &startup.StartupInfo,
                &mut info,
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            let thread = OwnedHandle::from_raw_handle(info.hThread);
            let mut child = Self {
                process: OwnedHandle::from_raw_handle(info.hProcess),
                job,
                assigned: false,
                armed: true,
                _image: image,
            };
            if let Some(observe) = checkpoint {
                observe(child.pid());
            }
            let mut in_job = 0;
            if IsProcessInJob(
                child.process.as_raw_handle(),
                child.job.as_raw_handle(),
                &mut in_job,
            ) == 0
                || in_job == 0
            {
                return Err(UNAVAILABLE);
            }
            child.assigned = true;
            let mut actual = vec![0_u16; 32768];
            let mut length = actual.len() as u32;
            if QueryFullProcessImageNameW(
                child.process.as_raw_handle(),
                0,
                actual.as_mut_ptr(),
                &mut length,
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            if length == 0 || length as usize >= actual.len() {
                return Err(UNAVAILABLE);
            }
            actual.truncate(length as usize);
            let observed = File::open(OsString::from_wide(&actual)).map_err(|_| UNAVAILABLE)?;
            if file_identity(&observed)? != file_identity(&child._image)? {
                return Err(UNAVAILABLE);
            }
            verify_restricted_process(child.process.as_raw_handle())?;
            if ResumeThread(thread.as_raw_handle()) == u32::MAX {
                return Err(UNAVAILABLE);
            }
            Ok(child)
        }
    }

    /// Transition only after the already resumed process has independent native
    /// identity. Until the final OS update succeeds, drop and parent death cancel
    /// the job. Closing a successfully transitioned job never terminates a server.
    pub(crate) fn into_persistent(
        mut self,
        resources: LocalDatabaseResources<'_>,
    ) -> Result<WindowsDatabaseProcess, &'static str> {
        let process = WindowsDatabaseProcess::open(resources, self.pid())?;
        essential_budget_native::windows_postmaster_signal_argument(process.pid())?;
        let limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        // SAFETY: the verified, resumed child remains assigned to this owned job.
        // The empty limit set removes only the temporary kill-on-close policy.
        if unsafe {
            SetInformationJobObject(
                self.job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&limits) as u32,
            )
        } == 0
        {
            return Err(UNAVAILABLE);
        }
        self.armed = false;
        Ok(process)
    }

    pub fn pid(&self) -> u32 {
        unsafe { GetProcessId(self.process.as_raw_handle()) }
    }

    pub fn try_wait(&self) -> Result<Option<u32>, &'static str> {
        match unsafe { WaitForSingleObject(self.process.as_raw_handle(), 0) } {
            WAIT_TIMEOUT => Ok(None),
            WAIT_OBJECT_0 => {
                let mut code = 0;
                if unsafe { GetExitCodeProcess(self.process.as_raw_handle(), &mut code) } == 0 {
                    return Err(UNAVAILABLE);
                }
                Ok(Some(code))
            }
            _ => Err(UNAVAILABLE),
        }
    }

    pub fn cancel(&self) -> Result<(), &'static str> {
        if unsafe { TerminateJobObject(self.job.as_raw_handle(), 1) } == 0 {
            return Err(UNAVAILABLE);
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let mut status = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
            if unsafe {
                QueryInformationJobObject(
                    self.job.as_raw_handle(),
                    JobObjectBasicAccountingInformation,
                    (&mut status as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                    std::mem::size_of_val(&status) as u32,
                    null_mut(),
                )
            } == 0
            {
                return Err(UNAVAILABLE);
            }
            if status.ActiveProcesses == 0 {
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for WindowsChildProcess {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        if self.assigned {
            let _ = self.cancel();
        } else {
            unsafe {
                TerminateProcess(self.process.as_raw_handle(), 1);
                WaitForSingleObject(self.process.as_raw_handle(), 5000);
            }
        }
    }
}

fn child_environment(sealed: &LocalEnvironment) -> Result<(Vec<u16>, Vec<u16>), &'static str> {
    sealed.verify()?;
    let mut system = vec![0_u16; 32768];
    let mut windows = vec![0_u16; 32768];
    // SAFETY: OS-owned directories are observed independently of inherited
    // environment values. Both writable buffers advertise their actual bounds.
    let system_length =
        unsafe { GetSystemDirectoryW(system.as_mut_ptr(), system.len() as u32) } as usize;
    let windows_length =
        unsafe { GetWindowsDirectoryW(windows.as_mut_ptr(), windows.len() as u32) } as usize;
    if system_length == 0
        || system_length >= system.len()
        || windows_length == 0
        || windows_length >= windows.len()
    {
        return Err(UNAVAILABLE);
    }
    system.truncate(system_length);
    windows.truncate(windows_length);
    // Restricted children receive no inherited configuration or module search paths.
    // The fixed shell is needed by initdb's own bootstrap subprocesses.
    let mut shell = system.clone();
    shell.extend("\\cmd.exe".encode_utf16());
    // Only this restricted child bypasses PostgreSQL's redundant self-relaunch.
    // The parent environment remains unchanged; the token is checked before resume.
    let mut variables: Vec<(Vec<u16>, Vec<u16>)> = vec![
        ("COMSPEC".encode_utf16().collect(), shell),
        ("PATH".encode_utf16().collect(), system.clone()),
        ("SystemRoot".encode_utf16().collect(), windows.clone()),
        ("WINDIR".encode_utf16().collect(), windows),
        ("PG_RESTRICT_EXEC".encode_utf16().collect(), vec![49]),
    ];
    let mut invalid = false;
    variables.sort_by(|left, right| {
        // SAFETY: exact bounded input lengths, with Windows ordinal case folding.
        let order = unsafe {
            CompareStringOrdinal(
                left.0.as_ptr(),
                left.0.len() as i32,
                right.0.as_ptr(),
                right.0.len() as i32,
                1,
            )
        };
        if order == 0 {
            invalid = true;
        }
        order.cmp(&2)
    });
    if invalid {
        return Err(UNAVAILABLE);
    }
    let mut block = Vec::new();
    for (name, value) in variables {
        block.extend(name);
        block.push(61);
        block.extend(value);
        block.push(0);
        if block.len() > 1024 * 1024 {
            return Err(UNAVAILABLE);
        }
    }
    block.push(0);
    sealed.verify()?;
    system.push(0);
    Ok((block, system))
}
