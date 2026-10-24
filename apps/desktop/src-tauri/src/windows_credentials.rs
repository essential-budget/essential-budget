//! Installation-scoped Windows Credential Manager effects. No arbitrary target,
//! credential enumeration or deletion API is exposed through the WebView.
use crate::local_storage::{LocalStorageLock, STORAGE_BUSY};
use essential_budget_native::{
    windows_database_secret_target, windows_secret_failure, DatabaseSecret, DatabaseSecretPurpose,
    LocalSecretFailure,
};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::PathBuf;
use std::ptr::{null_mut, NonNull};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::GetLastError;
use windows_sys::Win32::Security::Credentials::{
    CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_MAX_CREDENTIAL_BLOB_SIZE,
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
};
use windows_sys::Win32::Security::{TOKEN_DUPLICATE, TOKEN_IMPERSONATE, TOKEN_QUERY};
use windows_sys::Win32::System::Com::CoTaskMemFree;
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows_sys::Win32::UI::Shell::{FOLDERID_LocalAppData, SHGetKnownFolderPath};
use zeroize::Zeroize;

pub struct WindowsDatabaseSecrets {
    coordination: PathBuf,
}

impl WindowsDatabaseSecrets {
    pub fn open_default() -> Result<Self, LocalSecretFailure> {
        // Resolve the specific process user's profile with an explicit token,
        // instead of asking for implicit current-user resolution. Every native
        // client must use the same per-user coordination namespace.
        let mut token = null_mut();
        // SAFETY: borrow the current-process pseudo handle and transfer the
        // successful token exactly once to its native handle owner.
        if unsafe {
            OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_QUERY | TOKEN_IMPERSONATE | TOKEN_DUPLICATE,
                &mut token,
            )
        } == 0
        {
            return Err(LocalSecretFailure::Unavailable);
        }
        let token = unsafe { OwnedHandle::from_raw_handle(token) };
        let mut raw = null_mut();
        // SAFETY: fixed known-folder ID, owned user token and valid output pointer.
        let status = unsafe {
            SHGetKnownFolderPath(&FOLDERID_LocalAppData, 0, token.as_raw_handle(), &mut raw)
        };
        let path = KnownFolder(raw);
        if status != 0 || path.0.is_null() {
            return Err(LocalSecretFailure::Unavailable);
        }
        for size in 0..32768 {
            // SAFETY: the OS returns a NUL-terminated allocation. The bound
            // refuses oversized paths without copying an unbounded string.
            if unsafe { *path.0.add(size) } == 0 {
                let value = unsafe { std::slice::from_raw_parts(path.0, size) };
                let parent = PathBuf::from(OsString::from_wide(value));
                if !parent.is_absolute() {
                    return Err(LocalSecretFailure::Unavailable);
                }
                return Ok(Self {
                    coordination: parent
                        .join("EssentialBudgetCredentialCoordination")
                        .join("operations"),
                });
            }
        }
        Err(LocalSecretFailure::Unavailable)
    }

    fn lease(&self) -> Result<LocalStorageLock, LocalSecretFailure> {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            match LocalStorageLock::acquire_nested(&self.coordination) {
                Ok(lease) => return Ok(lease),
                Err(STORAGE_BUSY) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(_) => return Err(LocalSecretFailure::Unavailable),
            }
        }
    }

    fn with_lease<T>(
        &self,
        operation: impl FnOnce() -> Result<T, LocalSecretFailure>,
    ) -> Result<T, LocalSecretFailure> {
        let lease = self.lease()?;
        let result = operation();
        let released = lease.release().map_err(|_| LocalSecretFailure::Unavailable);
        let result = result?;
        released?;
        Ok(result)
    }

    pub fn create(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
        value: &DatabaseSecret,
    ) -> Result<(), LocalSecretFailure> {
        self.create_bytes(
            installation,
            purpose,
            value.as_c_str().to_bytes(),
            CRED_PERSIST_LOCAL_MACHINE,
        )
    }

    fn create_bytes(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
        bytes: &[u8],
        persistence: u32,
    ) -> Result<(), LocalSecretFailure> {
        let mut target = windows_database_secret_target(installation, purpose)?;
        self.with_lease(|| {
            // CredWrite is an upsert. Serialize existence and write across our
            // native processes. Even an invalid surviving value is not replaced.
            // This cannot constrain another program acting as the same OS user.
            if Credential::read(&target)?.is_some() {
                return Err(LocalSecretFailure::AlreadyExists);
            }
            let value = CREDENTIALW {
                Type: CRED_TYPE_GENERIC,
                TargetName: target.as_mut_ptr(),
                CredentialBlobSize: u32::try_from(bytes.len())
                    .map_err(|_| LocalSecretFailure::InvalidValue)?,
                CredentialBlob: bytes.as_ptr().cast_mut(),
                Persist: persistence,
                ..CREDENTIALW::default()
            };
            // SAFETY: all borrowed pointers remain live throughout this input-only
            // call. Generic blobs contain application-defined bytes, not UTF-16.
            if unsafe { CredWriteW(&value, 0) } == 0 {
                return Err(last_failure());
            }
            Ok(())
        })
    }

    pub fn read(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<Option<DatabaseSecret>, LocalSecretFailure> {
        let target = windows_database_secret_target(installation, purpose)?;
        self.with_lease(|| {
            let Some(credential) = Credential::read(&target)? else {
                return Ok(None);
            };
            // SAFETY: this allocation is owned until Credential drops.
            let value = unsafe { credential.0.as_ref() };
            if value.Type != CRED_TYPE_GENERIC
                || value.Persist != CRED_PERSIST_LOCAL_MACHINE
                || value.Flags != 0
                || value.AttributeCount != 0
                || value.CredentialBlobSize != 64
                || value.CredentialBlob.is_null()
            {
                return Err(LocalSecretFailure::InvalidValue);
            }
            let bytes = unsafe { std::slice::from_raw_parts(value.CredentialBlob, 64) };
            DatabaseSecret::from_stored(bytes.to_vec()).map(Some)
        })
    }

    /// Internal cleanup after the caller establishes that this installation may
    /// be discarded. Missing remains distinct from denial or unavailable login.
    pub fn remove(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<(), LocalSecretFailure> {
        let target = windows_database_secret_target(installation, purpose)?;
        self.with_lease(|| {
            // SAFETY: validated NUL-terminated target, fixed type and flags.
            if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
                return Err(last_failure());
            }
            Ok(())
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_malformed(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<(), LocalSecretFailure> {
        self.create_bytes(
            installation,
            purpose,
            b"synthetic-invalid-stored-credential",
            CRED_PERSIST_LOCAL_MACHINE,
        )
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_session_credential(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
        value: &DatabaseSecret,
    ) -> Result<(), LocalSecretFailure> {
        use windows_sys::Win32::Security::Credentials::CRED_PERSIST_SESSION;
        self.create_bytes(
            installation,
            purpose,
            value.as_c_str().to_bytes(),
            CRED_PERSIST_SESSION,
        )?;
        let target = windows_database_secret_target(installation, purpose)?;
        self.with_lease(|| {
            let credential = Credential::read(&target)?.ok_or(LocalSecretFailure::Missing)?;
            // SAFETY: the current owned OS allocation remains live for inspection.
            let record = unsafe { credential.0.as_ref() };
            if record.Persist != CRED_PERSIST_SESSION
                || record.CredentialBlobSize != 64
                || record.CredentialBlob.is_null()
            {
                return Err(LocalSecretFailure::InvalidValue);
            }
            let bytes = unsafe { std::slice::from_raw_parts(record.CredentialBlob, 64) };
            if bytes != value.as_c_str().to_bytes() {
                return Err(LocalSecretFailure::InvalidValue);
            }
            Ok(())
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_hold_coordination(&self) -> Result<(), LocalSecretFailure> {
        use std::io::Write;
        self.with_lease(|| {
            println!("{{\"held\":true}}");
            std::io::stdout()
                .flush()
                .map_err(|_| LocalSecretFailure::Unavailable)?;
            std::thread::sleep(Duration::from_secs(6));
            Ok(())
        })
    }
}

fn last_failure() -> LocalSecretFailure {
    // SAFETY: read immediately after the failed native operation.
    windows_secret_failure(unsafe { GetLastError() })
}

struct KnownFolder(*mut u16);

impl Drop for KnownFolder {
    fn drop(&mut self) {
        // SAFETY: the known-folder API requires freeing even on failure; null
        // is accepted. No path allocation escapes this owner.
        unsafe { CoTaskMemFree(self.0.cast()) };
    }
}

struct Credential(NonNull<CREDENTIALW>);

impl Credential {
    fn read(target: &[u16]) -> Result<Option<Self>, LocalSecretFailure> {
        let mut raw = null_mut();
        // SAFETY: the internal caller supplies a validated NUL-terminated target
        // and a writable output pointer. Only success transfers an allocation.
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) } == 0 {
            return match last_failure() {
                LocalSecretFailure::Missing => Ok(None),
                error => Err(error),
            };
        }
        Ok(Some(Self(
            NonNull::new(raw).ok_or(LocalSecretFailure::Unavailable)?,
        )))
    }
}

impl Drop for Credential {
    fn drop(&mut self) {
        // SAFETY: CredRead allocated this writable record and its nested blob.
        // Erase a valid bounded blob before freeing the single OS allocation.
        unsafe {
            let value = self.0.as_ref();
            if !value.CredentialBlob.is_null()
                && value.CredentialBlobSize <= CRED_MAX_CREDENTIAL_BLOB_SIZE
            {
                std::slice::from_raw_parts_mut(
                    value.CredentialBlob,
                    value.CredentialBlobSize as usize,
                )
                .zeroize();
            }
            CredFree(self.0.as_ptr().cast());
        }
    }
}
