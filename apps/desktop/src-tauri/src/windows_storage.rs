//! Windows storage effects. Only native OS app-data composition supplies paths.
//! Handles pin the entire checked chain without delete sharing for the lease.
use essential_budget_native::windows_storage::{
    windows_storage_acl, windows_storage_entry, windows_storage_metadata, windows_storage_paths,
    StorageAce, StoragePrincipal, WindowsStorageEntry,
};
use std::ffi::c_void;
use std::fs::{File, TryLockError};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use windows_sys::Wdk::{
    Foundation::OBJECT_ATTRIBUTES,
    Storage::FileSystem::{
        NtCreateFile, FILE_DIRECTORY_FILE, FILE_OPEN, FILE_OPEN_IF, FILE_OPEN_REPARSE_POINT,
        FILE_SYNCHRONOUS_IO_NONALERT,
    },
};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::Authorization::*;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;

const INVALID: &str = "Invalid local storage";
const UNAVAILABLE: &str = "Local storage unavailable";
pub const STORAGE_BUSY: &str = "Local storage already in use";

pub(crate) struct LocalAllocation(pub(crate) *mut c_void);

impl Drop for LocalAllocation {
    fn drop(&mut self) {
        // SAFETY: each instance exclusively owns one allocation returned by an
        // API whose documented deallocator is LocalFree, including null on error.
        unsafe { LocalFree(self.0) };
    }
}

pub(crate) struct CurrentUser {
    // u64 storage provides alignment for TOKEN_USER and its inline SID.
    token: Vec<u64>,
    pub(crate) sid: String,
    descriptor: LocalAllocation,
    trusted_installer: LocalAllocation,
}

impl CurrentUser {
    pub(crate) fn storage_descriptor(&self) -> &LocalAllocation {
        &self.descriptor
    }

    pub(crate) fn load() -> Result<Self, &'static str> {
        // SAFETY: outputs point to writable, aligned storage. Successful token
        // ownership is transferred once to OwnedHandle. SID/descriptor buffers
        // remain alive throughout use and are released through their OS APIs.
        unsafe {
            let mut token = null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return Err(UNAVAILABLE);
            }
            let token = OwnedHandle::from_raw_handle(token);
            let mut size = 0;
            GetTokenInformation(token.as_raw_handle(), TokenUser, null_mut(), 0, &mut size);
            if size < std::mem::size_of::<TOKEN_USER>() as u32 || size > 65536 {
                return Err(INVALID);
            }
            let mut buffer = vec![0_u64; (size as usize).div_ceil(8)];
            if GetTokenInformation(
                token.as_raw_handle(),
                TokenUser,
                buffer.as_mut_ptr().cast(),
                size,
                &mut size,
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            let sid = (*(buffer.as_ptr().cast::<TOKEN_USER>())).User.Sid;
            if IsValidSid(sid) == 0 {
                return Err(INVALID);
            }
            let mut sid_text = null_mut();
            if ConvertSidToStringSidW(sid, &mut sid_text) == 0 {
                return Err(UNAVAILABLE);
            }
            let sid_allocation = LocalAllocation(sid_text.cast());
            let mut units = Vec::new();
            // OS-generated SID text is NUL-terminated, with bounded SID length.
            for offset in 0..256 {
                let value = *sid_text.add(offset);
                if value == 0 {
                    break;
                }
                units.push(value);
            }
            let sid = String::from_utf16(&units).map_err(|_| INVALID)?;
            drop(sid_allocation);
            // Protected DACL at creation, inheritable only to this user's data.
            // System/administrators already control the OS, as root does on Unix.
            let sddl: Vec<u16> =
                format!("O:{sid}D:P(A;OICI;FA;;;{sid})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)")
                    .encode_utf16()
                    .chain(Some(0))
                    .collect();
            let mut descriptor = LocalAllocation(null_mut());
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor.0,
                null_mut(),
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            // Windows Resource Protection's fixed service SID. Resolve no
            // account name or network identity, and trust it only on ancestors.
            let installer: Vec<u16> =
                "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"
                    .encode_utf16()
                    .chain(Some(0))
                    .collect();
            let mut trusted_installer = LocalAllocation(null_mut());
            if ConvertStringSidToSidW(installer.as_ptr(), &mut trusted_installer.0) == 0 {
                return Err(UNAVAILABLE);
            }
            Ok(Self {
                token: buffer,
                sid,
                descriptor,
                trusted_installer,
            })
        }
    }

    /// A protected current-user/System descriptor for a private local channel.
    pub(crate) fn private_descriptor(&self) -> Result<LocalAllocation, &'static str> {
        let sid = &self.sid;
        let text: Vec<u16> = format!("O:{sid}D:P(A;;GA;;;{sid})(A;;GA;;;SY)")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let mut descriptor = LocalAllocation(null_mut());
        // SAFETY: the API owns the returned allocation; LocalAllocation frees it
        // once, after the caller finishes creating the secured object.
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                text.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor.0,
                null_mut(),
            )
        } == 0
        {
            return Err(UNAVAILABLE);
        }
        Ok(descriptor)
    }

    fn principal(&self, sid: PSID) -> Result<StoragePrincipal, &'static str> {
        // SAFETY: SID pointers originate in validated OS descriptors or ACEs;
        // their owner allocations and the current-user buffer remain live.
        unsafe {
            if sid.is_null() || IsValidSid(sid) == 0 {
                return Err(INVALID);
            }
            let current = (*(self.token.as_ptr().cast::<TOKEN_USER>())).User.Sid;
            Ok(if EqualSid(sid, current) != 0 {
                StoragePrincipal::User
            } else if IsWellKnownSid(sid, WinLocalSystemSid) != 0 {
                StoragePrincipal::System
            } else if IsWellKnownSid(sid, WinBuiltinAdministratorsSid) != 0 {
                StoragePrincipal::Administrators
            } else if EqualSid(sid, self.trusted_installer.0) != 0 {
                StoragePrincipal::TrustedInstaller
            } else {
                StoragePrincipal::Other
            })
        }
    }

    pub(crate) fn check(
        &self,
        file: &File,
        entry: WindowsStorageEntry,
    ) -> Result<(), &'static str> {
        // SAFETY: live borrowed handle, initialized output storage, API-owned
        // security descriptor retained until all borrowed owner/ACL/ACE reads end.
        unsafe {
            if GetFileType(file.as_raw_handle()) != FILE_TYPE_DISK {
                return Err(INVALID);
            }
            let mut information = std::mem::zeroed::<BY_HANDLE_FILE_INFORMATION>();
            if GetFileInformationByHandle(file.as_raw_handle(), &mut information) == 0 {
                return Err(UNAVAILABLE);
            }
            windows_storage_metadata(
                entry,
                information.dwFileAttributes,
                information.nNumberOfLinks,
            )?;
            let mut flags = 0;
            if GetVolumeInformationByHandleW(
                file.as_raw_handle(),
                null_mut(),
                0,
                null_mut(),
                null_mut(),
                &mut flags,
                null_mut(),
                0,
            ) == 0
            {
                return Err(UNAVAILABLE);
            }
            if flags & 0x00000008 == 0 {
                // FILE_PERSISTENT_ACLS
                return Err(INVALID);
            }
            let mut descriptor = LocalAllocation(null_mut());
            let mut owner = null_mut();
            let mut acl = null_mut();
            if GetSecurityInfo(
                file.as_raw_handle(),
                SE_FILE_OBJECT,
                OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                &mut owner,
                null_mut(),
                &mut acl,
                null_mut(),
                &mut descriptor.0,
            ) != ERROR_SUCCESS
            {
                return Err(UNAVAILABLE);
            }
            if descriptor.0.is_null()
                || IsValidSecurityDescriptor(descriptor.0) == 0
                || acl.is_null()
                || IsValidAcl(acl) == 0
            {
                return Err(INVALID);
            }
            let mut control = 0;
            let mut revision = 0;
            if GetSecurityDescriptorControl(descriptor.0, &mut control, &mut revision) == 0
                || control & SE_DACL_PRESENT == 0
            {
                return Err(INVALID);
            }
            let mut aces = Vec::new();
            for index in 0..u32::from((*acl).AceCount) {
                let mut raw = null_mut();
                if GetAce(acl, index, &mut raw) == 0 || raw.is_null() {
                    return Err(INVALID);
                }
                let header = &*raw.cast::<ACE_HEADER>();
                if header.AceType > 1 || header.AceSize < 16 {
                    return Err(INVALID);
                }
                // Ordinary allow and deny ACEs share the same mask/SID layout.
                let ace = &*raw.cast::<ACCESS_ALLOWED_ACE>();
                let sid = std::ptr::addr_of!(ace.SidStart).cast_mut().cast();
                if GetLengthSid(sid) as usize + 8 > usize::from(header.AceSize) {
                    return Err(INVALID);
                }
                let principal = self.principal(sid)?;
                aces.push(StorageAce {
                    kind: header.AceType,
                    flags: header.AceFlags,
                    mask: ace.Mask,
                    principal,
                });
            }
            windows_storage_acl(
                entry,
                self.principal(owner)?,
                control & SE_DACL_PROTECTED != 0,
                &aces,
            )
        }
    }

    pub(crate) fn open(&self, path: &str, lock: bool, create: bool) -> Result<File, &'static str> {
        let name: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
        let security = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: self.descriptor.0,
            bInheritHandle: 0,
        };
        // SAFETY: path and descriptor stay live through each call; handles are
        // non-inheritable and transferred to File exactly once on success.
        unsafe {
            if create
                && !lock
                && CreateDirectoryW(name.as_ptr(), &security) == 0
                && GetLastError() != ERROR_ALREADY_EXISTS
            {
                return Err(UNAVAILABLE);
            }
            let handle = CreateFileW(
                name.as_ptr(),
                if lock {
                    GENERIC_READ | GENERIC_WRITE
                } else {
                    // Request directory data access so this handle participates
                    // in share-access checks; an attributes-only handle is not
                    // sufficient for the no-delete-sharing path pin.
                    READ_CONTROL | FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY | FILE_TRAVERSE
                },
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                &security,
                if create && lock {
                    OPEN_ALWAYS
                } else {
                    OPEN_EXISTING
                },
                FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
                null_mut(),
            );
            if handle == INVALID_HANDLE_VALUE {
                return Err(UNAVAILABLE);
            }
            Ok(File::from_raw_handle(handle))
        }
    }

    pub(crate) fn create_directory(&self, path: &Path) -> Result<(), &'static str> {
        let name: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let security = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: self.descriptor.0,
            bInheritHandle: 0,
        };
        // SAFETY: the fixed child path and protected descriptor remain live.
        // Every failure, including an existing empty directory, refuses reuse.
        if unsafe { CreateDirectoryW(name.as_ptr(), &security) } == 0 {
            return Err(UNAVAILABLE);
        }
        Ok(())
    }

    fn open_child_directory(
        &self,
        parent: &File,
        component: &std::ffi::OsStr,
        create: bool,
    ) -> Result<File, &'static str> {
        // The caller takes this single component from a validated storage path.
        // Never resolve the complete ancestor path again while descending.
        let mut wide: Vec<u16> = component.encode_wide().collect();
        let bytes = u16::try_from(wide.len() * 2).map_err(|_| INVALID)?;
        let name = UNICODE_STRING {
            Length: bytes,
            MaximumLength: bytes,
            Buffer: wide.as_mut_ptr(),
        };
        let attributes = OBJECT_ATTRIBUTES {
            Length: std::mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
            RootDirectory: parent.as_raw_handle(),
            ObjectName: &name,
            Attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
            SecurityDescriptor: self.descriptor.0.cast(),
            SecurityQualityOfService: std::ptr::null(),
        };
        let mut status = IO_STATUS_BLOCK::default();
        let mut handle = null_mut();
        // SAFETY: the parent, name and protected descriptor remain live. This
        // synchronous call opens one directory without inheriting or sharing
        // deletion. Reparse traversal is refused even if an empty parent changed
        // after observation. Once its child is held, that parent cannot become
        // empty and acquire a reparse point before the lease ends.
        let result = unsafe {
            NtCreateFile(
                &mut handle,
                READ_CONTROL
                    | FILE_LIST_DIRECTORY
                    | FILE_READ_ATTRIBUTES
                    | FILE_TRAVERSE
                    | SYNCHRONIZE,
                &attributes,
                &mut status,
                std::ptr::null(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                if create { FILE_OPEN_IF } else { FILE_OPEN },
                FILE_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
                std::ptr::null(),
                0,
            )
        };
        if result < 0 || handle.is_null() || handle == INVALID_HANDLE_VALUE {
            return Err(UNAVAILABLE);
        }
        // SAFETY: a successful native call returned one new noninheritable handle.
        Ok(unsafe { File::from_raw_handle(handle) })
    }

    fn open_directory_chain(
        &self,
        entries: &[(String, WindowsStorageEntry)],
        create: bool,
    ) -> Result<Vec<File>, &'static str> {
        let drive: Vec<u16> = entries
            .first()
            .ok_or(INVALID)?
            .0
            .encode_utf16()
            .chain(Some(0))
            .collect();
        // SAFETY: a validated absolute drive root, never a caller-selected device.
        if unsafe { GetDriveTypeW(drive.as_ptr()) } != 3
        /* DRIVE_FIXED */
        {
            return Err(INVALID);
        }
        let mut chain = Vec::new();
        for (path, entry) in entries {
            let file = if let Some(parent) = chain.last() {
                self.open_child_directory(
                    parent,
                    Path::new(path).file_name().ok_or(INVALID)?,
                    create && *entry == WindowsStorageEntry::Directory,
                )?
            } else {
                self.open(path, false, false)?
            };
            self.check(&file, *entry)?;
            chain.push(file);
        }
        Ok(chain)
    }
}

/// A disposable native fixture exposes the exact production relative-open
/// boundary while a test changes an otherwise empty parent into a junction.
#[cfg(feature = "runtime-probe")]
pub struct RelativeDirectoryFixture {
    user: CurrentUser,
    parent: File,
    child: Option<File>,
}

#[cfg(feature = "runtime-probe")]
impl RelativeDirectoryFixture {
    pub fn create(path: &Path) -> Result<Self, &'static str> {
        let user = CurrentUser::load()?;
        user.create_directory(path)?;
        let parent = user.open(path.to_str().ok_or(INVALID)?, false, false)?;
        user.check(&parent, WindowsStorageEntry::Directory)?;
        Ok(Self {
            user,
            parent,
            child: None,
        })
    }

    pub fn create_child(&mut self) -> Result<(), &'static str> {
        let child =
            self.user
                .open_child_directory(&self.parent, std::ffi::OsStr::new("guard"), true)?;
        self.user.check(&child, WindowsStorageEntry::Directory)?;
        self.child = Some(child);
        Ok(())
    }
}

/// The lock inode and every ancestor remain pinned until release. Never truncate
/// or unlink the persistent lock; its contents are not process authority.
pub struct LocalStorageLock {
    directory: PathBuf,
    _chain: Vec<File>,
    lock: File,
    common_data: Option<PathBuf>,
}

impl LocalStorageLock {
    pub fn directory(&self) -> &Path {
        &self.directory
    }

    /// Observe an untrusted spelling without creating anything or acquiring a
    /// second lock. Every ancestor remains pinned until the caller compares the
    /// final physical directory. The fallback exception retains the OS anchor
    /// supplied at this lease's original acquisition.
    pub(crate) fn observed_directory(&self, path: &str) -> Result<Vec<File>, &'static str> {
        let entries = if let Some(common) = &self.common_data {
            essential_budget_native::windows_fallback_storage_paths(
                path,
                common.to_str().ok_or(INVALID)?,
            )?
        } else {
            let paths = windows_storage_paths(path)?;
            let count = paths.len();
            paths
                .into_iter()
                .enumerate()
                .map(|(index, path)| Ok((path, windows_storage_entry(index, count, true)?)))
                .collect::<Result<Vec<_>, &'static str>>()?
        };
        CurrentUser::load()?.open_directory_chain(&entries, false)
    }

    /// Resource generations live beside the database. Retain the checked chain
    /// through that private account parent, without duplicating the installation
    /// byte-range lock. Immutable resource pins can outlive preparation without
    /// preventing later installation metadata transitions through this lease.
    pub(crate) fn resource_parent_chain(&self) -> Result<Vec<File>, &'static str> {
        let end = self._chain.len().checked_sub(1).ok_or(INVALID)?;
        let parent = self
            ._chain
            .get(end.checked_sub(1).ok_or(INVALID)?)
            .ok_or(INVALID)?;
        CurrentUser::load()?.check(parent, WindowsStorageEntry::Directory)?;
        self._chain[..end]
            .iter()
            .map(|file| file.try_clone().map_err(|_| UNAVAILABLE))
            .collect()
    }

    pub fn acquire(root: &Path) -> Result<Self, &'static str> {
        Self::acquire_mode(root, true, false, None)
    }

    pub fn acquire_existing(root: &Path) -> Result<Self, &'static str> {
        Self::acquire_mode(root, false, false, None)
    }

    /// Create two protected user-owned application leaves beneath existing OS
    /// ancestors. This supports app-data folders with a system-managed owner.
    /// Both new levels retain private ACL and owner checks; no existing ACL changes.
    pub fn acquire_nested(root: &Path) -> Result<Self, &'static str> {
        Self::acquire_mode(root, true, true, None)
    }

    pub(crate) fn acquire_fallback(root: &Path, common_data: &Path) -> Result<Self, &'static str> {
        Self::acquire_mode(root, true, true, Some(common_data))
    }

    /// Only the two fixed setup records are available through this internal
    /// boundary. The held directory chain prevents ancestor substitution.
    pub(crate) fn open_installation_record(
        &self,
        pending: bool,
        create: bool,
    ) -> Result<Option<File>, &'static str> {
        if create && !pending {
            return Err(INVALID);
        }
        let user = CurrentUser::load()?;
        let path = self.directory.join(if pending {
            "installation.pending"
        } else {
            "installation.json"
        });
        let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let security = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: user.descriptor.0,
            bInheritHandle: 0,
        };
        // SAFETY: the fixed leaf is under the pinned private directory, all
        // input buffers remain live and the returned handle is owned once.
        let handle = unsafe {
            CreateFileW(
                path.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                &security,
                if create { CREATE_NEW } else { OPEN_EXISTING },
                FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_WRITE_THROUGH,
                null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            // Missing is distinct from denial or an invalid path. A failed
            // exclusive creation never authorizes reuse of a surviving record.
            return if !create && unsafe { GetLastError() } == ERROR_FILE_NOT_FOUND {
                Ok(None)
            } else {
                Err(UNAVAILABLE)
            };
        }
        // SAFETY: CreateFileW returned one new owned handle.
        let file = unsafe { File::from_raw_handle(handle) };
        user.check(&file, WindowsStorageEntry::Lock)?;
        Ok(Some(file))
    }

    /// The metadata owner has checked the predecessor and flushed the pending
    /// file. The exclusive metadata writer serializes cooperating publication
    /// while the installation lease keeps this directory pinned.
    pub(crate) fn publish_installation_record(&self, replace: bool) -> Result<(), &'static str> {
        let pending: Vec<u16> = self
            .directory
            .join("installation.pending")
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let committed: Vec<u16> = self
            .directory
            .join("installation.json")
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let flags = MOVEFILE_WRITE_THROUGH
            | if replace {
                MOVEFILE_REPLACE_EXISTING
            } else {
                0
            };
        // SAFETY: both fixed leaves belong to the held directory on one local
        // volume. No copy fallback, delayed operation or first-write replacement.
        if unsafe { MoveFileExW(pending.as_ptr(), committed.as_ptr(), flags) } == 0 {
            return Err(UNAVAILABLE);
        }
        Ok(())
    }

    fn acquire_mode(
        root: &Path,
        create: bool,
        private_parent: bool,
        common_data: Option<&Path>,
    ) -> Result<Self, &'static str> {
        let root = root.to_str().ok_or(INVALID)?;
        let entries = if let Some(common_data) = common_data {
            essential_budget_native::windows_fallback_storage_paths(
                root,
                common_data.to_str().ok_or(INVALID)?,
            )?
        } else {
            let paths = windows_storage_paths(root)?;
            let count = paths.len();
            paths
                .into_iter()
                .enumerate()
                .map(|(index, path)| {
                    Ok((path, windows_storage_entry(index, count, private_parent)?))
                })
                .collect::<Result<Vec<_>, &'static str>>()?
        };
        let user = CurrentUser::load()?;
        let chain = user.open_directory_chain(&entries, create)?;
        let directory = &entries.last().ok_or(INVALID)?.0;
        let lock = user.open(&format!("{directory}\\supervisor.lock"), true, create)?;
        user.check(&lock, WindowsStorageEntry::Lock)?;
        match lock.try_lock() {
            Ok(()) => (),
            Err(TryLockError::WouldBlock) => return Err(STORAGE_BUSY),
            Err(TryLockError::Error(_)) => return Err(UNAVAILABLE),
        }
        lock.sync_all().map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            directory: PathBuf::from(directory),
            _chain: chain,
            lock,
            common_data: common_data.map(Path::to_path_buf),
        })
    }

    pub fn release(self) -> Result<(), &'static str> {
        self.lock.unlock().map_err(|_| UNAVAILABLE)
    }
}

impl Drop for LocalStorageLock {
    fn drop(&mut self) {
        let _ = self.lock.unlock();
    }
}
