//! Protected PostgreSQL data ownership beneath a held installation lease.
use crate::{
    local_installation::{self, InstallationObservation},
    local_storage::{CurrentUser, LocalStorageLock},
    windows_file_identity::file_identity,
};
use essential_budget_native::windows_storage::WindowsStorageEntry;
use std::fs::File;
use std::io::Read;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::FromRawHandle;
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use windows_sys::Win32::Foundation::{
    GetLastError, ERROR_FILE_NOT_FOUND, GENERIC_READ, INVALID_HANDLE_VALUE,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING,
};

const INVALID: &str = "Invalid local storage";
const UNAVAILABLE: &str = "Local storage unavailable";

/// A fixed data leaf, pinned without delete sharing for the complete lifetime.
/// Dropping this owner never deletes data or changes a surviving directory ACL.
pub struct WindowsDataDirectory<'a> {
    _lease: &'a LocalStorageLock,
    directory: File,
    path: PathBuf,
}

impl<'a> WindowsDataDirectory<'a> {
    pub fn create(lease: &'a LocalStorageLock) -> Result<Self, &'static str> {
        let user = CurrentUser::load()?;
        user.create_directory(&lease.directory().join("data"))?;
        Self::reopen(lease)
    }

    pub fn reopen(lease: &'a LocalStorageLock) -> Result<Self, &'static str> {
        let user = CurrentUser::load()?;
        let path = lease.directory().join("data");
        let directory = user.open(path.to_str().ok_or(INVALID)?, false, false)?;
        user.check(&directory, WindowsStorageEntry::Directory)?;
        Ok(Self {
            _lease: lease,
            directory,
            path,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Observe only the committed record under this same held installation.
    /// Interrupted publication must be reconciled before server adoption.
    pub fn installation(&self) -> Result<essential_budget_native::LocalInstallation, &'static str> {
        match local_installation::inspect(self._lease)? {
            InstallationObservation::Committed(record) => Ok(record),
            _ => Err(INVALID),
        }
    }

    /// Compare the physical directory, including case/slash spelling variants.
    /// Untrusted observations never choose or replace the owned data location.
    pub fn verify_observed_path(&self, observed: &str) -> Result<(), &'static str> {
        let normalized = observed.replace('/', "\\");
        essential_budget_native::windows_storage::windows_storage_paths(&normalized)?;
        let user = CurrentUser::load()?;
        user.check(&self.directory, WindowsStorageEntry::Directory)?;
        let observed = user.open(&normalized, false, false)?;
        user.check(&observed, WindowsStorageEntry::Directory)?;
        if file_identity(&observed)? != file_identity(&self.directory)? {
            return Err(INVALID);
        }
        Ok(())
    }

    /// Missing differs from denial or malformed metadata. The record is only
    /// an observation; its contents never confer process or shutdown authority.
    pub fn read_postmaster_record(&self) -> Result<Option<Vec<u8>>, &'static str> {
        let user = CurrentUser::load()?;
        user.check(&self.directory, WindowsStorageEntry::Directory)?;
        let name: Vec<u16> = self
            .path
            .join("postmaster.pid")
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        // SAFETY: fixed leaf under the pinned protected directory. No reparse
        // traversal, create/truncate mode or delete sharing is permitted.
        let handle = unsafe {
            CreateFileW(
                name.as_ptr(),
                GENERIC_READ,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                null_mut(),
                OPEN_EXISTING,
                FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
                null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return if unsafe { GetLastError() } == ERROR_FILE_NOT_FOUND {
                Ok(None)
            } else {
                Err(UNAVAILABLE)
            };
        }
        // SAFETY: exactly one owned successful CreateFileW handle.
        let file = unsafe { File::from_raw_handle(handle) };
        user.check(&file, WindowsStorageEntry::DatabaseFile)?;
        let mut bytes = Vec::new();
        (&file)
            .take(16385)
            .read_to_end(&mut bytes)
            .map_err(|_| UNAVAILABLE)?;
        if bytes.len() > 16384 {
            return Err(INVALID);
        }
        user.check(&file, WindowsStorageEntry::DatabaseFile)?;
        user.check(&self.directory, WindowsStorageEntry::Directory)?;
        Ok(Some(bytes))
    }
}
