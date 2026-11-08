//! Native Windows process identity. Holding this owner never authorizes shutdown
//! or database adoption; those also require authenticated installation checks.
use crate::{local_libpq_library::LocalDatabaseResources, windows_file_identity::file_identity};
use essential_budget_native::{resource_plan, POSTGRES_RESOURCE_POLICY};
use std::ffi::OsString;
use std::fs::{File, OpenOptions};
use std::os::windows::ffi::OsStringExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use windows_sys::Win32::Foundation::{
    GetLastError, ERROR_NO_MORE_FILES, FILETIME, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
    WAIT_TIMEOUT,
};
use windows_sys::Win32::Security::{
    EqualSid, GetTokenInformation, IsValidSid, TokenUser, TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetExitCodeProcess, GetProcessId, GetProcessTimes, OpenProcess,
    OpenProcessToken, QueryFullProcessImageNameW, WaitForSingleObject,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
};

const UNAVAILABLE: &str = "Local database process unavailable";

/// Owns the observed kernel process and pins its verified executable file. A PID
/// cannot be used as a replacement for this live handle by a connection caller.
pub struct WindowsDatabaseProcess {
    process: OwnedHandle,
    _image: File,
    pid: u32,
    creation: u64,
}

impl WindowsDatabaseProcess {
    /// Complete read-only enumeration distinguishes absence from query failure.
    /// This observation never grants signaling authority. PostgreSQL still owns
    /// stale lock-file recovery and rechecks for competitors during startup.
    pub(crate) fn absent(pid: u32) -> Result<bool, &'static str> {
        essential_budget_native::windows_postmaster_signal_argument(pid)?;
        // SAFETY: fixed process-only snapshot, no remote memory or mutation rights.
        let raw = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if raw == INVALID_HANDLE_VALUE || raw.is_null() {
            return Err(UNAVAILABLE);
        }
        // SAFETY: the successful snapshot transfers to one owned handle.
        let snapshot = unsafe { OwnedHandle::from_raw_handle(raw) };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..PROCESSENTRY32W::default()
        };
        // An empty process snapshot cannot represent the running caller.
        if unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) } == 0 {
            return Err(UNAVAILABLE);
        }
        for _ in 0..65536 {
            if entry.th32ProcessID == pid {
                return Ok(false);
            }
            // SAFETY: the same owned snapshot and correctly sized writable entry.
            if unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) } == 0 {
                return if unsafe { GetLastError() } == ERROR_NO_MORE_FILES {
                    Ok(true)
                } else {
                    Err(UNAVAILABLE)
                };
            }
        }
        Err(UNAVAILABLE)
    }

    pub fn open(resources: LocalDatabaseResources<'_>, pid: u32) -> Result<Self, &'static str> {
        let plan = resource_plan(POSTGRES_RESOURCE_POLICY, resources.target)?;
        crate::database_resources::verify_bundle(resources.root, &plan, resources.manifest_sha256)?;
        Self::open_image(pid, &resources.root.join("bin/postgres.exe"))
    }

    fn open_image(pid: u32, expected: &Path) -> Result<Self, &'static str> {
        // Deny image replacement or modification for this owner's lifetime.
        let image = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(expected)
            .map_err(|_| UNAVAILABLE)?;
        // SAFETY: query/synchronize rights only; the successful process handle
        // is non-inheritable and transfers exactly once to its native owner.
        let raw = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                pid,
            )
        };
        if raw.is_null() {
            return Err(UNAVAILABLE);
        }
        let process = unsafe { OwnedHandle::from_raw_handle(raw) };
        if unsafe { GetProcessId(process.as_raw_handle()) } != pid {
            return Err(UNAVAILABLE);
        }
        same_user(process.as_raw_handle())?;
        let actual =
            File::open(process_image(process.as_raw_handle())?).map_err(|_| UNAVAILABLE)?;
        if file_identity(&actual)? != file_identity(&image)? {
            return Err(UNAVAILABLE);
        }
        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        // SAFETY: the owned handle has query rights; all outputs are writable.
        if unsafe {
            GetProcessTimes(
                process.as_raw_handle(),
                &mut creation,
                &mut exit,
                &mut kernel,
                &mut user,
            )
        } == 0
        {
            return Err(UNAVAILABLE);
        }
        let owner = Self {
            process,
            _image: image,
            pid,
            creation: (u64::from(creation.dwHighDateTime) << 32)
                | u64::from(creation.dwLowDateTime),
        };
        owner.verify_live()?;
        Ok(owner)
    }

    pub fn verify_live(&self) -> Result<(), &'static str> {
        // SAFETY: zero-duration observation on an owned synchronization handle.
        // Signaled/dead handles and failed observations are both refusals.
        if unsafe { WaitForSingleObject(self.process.as_raw_handle(), 0) } != WAIT_TIMEOUT {
            return Err(UNAVAILABLE);
        }
        Ok(())
    }

    pub(crate) fn verify_restricted(&self) -> Result<(), &'static str> {
        crate::windows_initialization_token::verify_restricted_process(self.process.as_raw_handle())
    }

    /// Observe the held kernel object, never a newly looked-up numeric PID.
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

    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn creation_time(&self) -> u64 {
        self.creation
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_open(pid: u32, expected: &Path) -> Result<Self, &'static str> {
        // A standalone fixture can verify its own held child image. Production
        // callers can only select a file through the verified resource bundle.
        Self::open_image(pid, expected)
    }
}

fn process_image(process: HANDLE) -> Result<PathBuf, &'static str> {
    let mut path = vec![0_u16; 32768];
    let mut size = path.len() as u32;
    // SAFETY: live process query handle and advertised writable UTF-16 buffer.
    if unsafe { QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut size) } == 0
        || size == 0
        || size as usize >= path.len()
    {
        return Err(UNAVAILABLE);
    }
    Ok(PathBuf::from(OsString::from_wide(&path[..size as usize])))
}

fn same_user(process: HANDLE) -> Result<(), &'static str> {
    let current = token_user(unsafe { GetCurrentProcess() })?;
    let remote = token_user(process)?;
    // SAFETY: successful TOKEN_USER queries return owned, aligned buffers with
    // inline SID storage. Both allocations remain live for the comparison.
    unsafe {
        let current_sid = (*(current.as_ptr().cast::<TOKEN_USER>())).User.Sid;
        let remote_sid = (*(remote.as_ptr().cast::<TOKEN_USER>())).User.Sid;
        if IsValidSid(current_sid) == 0
            || IsValidSid(remote_sid) == 0
            || EqualSid(current_sid, remote_sid) == 0
        {
            return Err(UNAVAILABLE);
        }
    }
    Ok(())
}

fn token_user(process: HANDLE) -> Result<Vec<u64>, &'static str> {
    let mut token = null_mut();
    // SAFETY: borrowed process handle, query-only token and writable output.
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
        return Err(UNAVAILABLE);
    }
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let mut size = 0;
    // SAFETY: initial size query supplies no output allocation.
    unsafe { GetTokenInformation(token.as_raw_handle(), TokenUser, null_mut(), 0, &mut size) };
    if size < std::mem::size_of::<TOKEN_USER>() as u32 || size > 65536 {
        return Err(UNAVAILABLE);
    }
    let mut buffer = vec![0_u64; (size as usize).div_ceil(8)];
    // SAFETY: the aligned allocation contains at least the advertised byte count.
    if unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            buffer.as_mut_ptr().cast(),
            size,
            &mut size,
        )
    } == 0
    {
        return Err(UNAVAILABLE);
    }
    Ok(buffer)
}
