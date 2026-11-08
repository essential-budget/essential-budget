//! Unix storage effects. Windows requires its own verified ACL boundary before use.
//! Callers supply the OS app-data location; no path is accepted through WebView IPC.
use essential_budget_native::{storage_permissions, StorageEntry};
use std::ffi::{CStr, CString};
use std::fs::{File, OpenOptions, TryLockError};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

const INVALID: &str = "Invalid local storage";
const UNAVAILABLE: &str = "Local storage unavailable";
pub const STORAGE_BUSY: &str = "Local storage already in use";

/// Keeps both the directory and lock inode open. Never unlink the lock: another
/// process could otherwise acquire a different inode while this lease is live.
pub struct LocalStorageLock {
    directory: PathBuf,
    _directory: File,
    _lock: File,
}

#[cfg(target_os = "macos")]
fn check_acl(file: &File, kind: StorageEntry) -> Result<(), &'static str> {
    use std::ffi::c_void;
    unsafe extern "C" {
        fn acl_get_fd_np(fd: libc::c_int, acl_type: libc::c_int) -> *mut c_void;
        fn acl_valid(acl: *mut c_void) -> libc::c_int;
        fn acl_get_entry(
            acl: *mut c_void,
            entry_id: libc::c_int,
            entry: *mut *mut c_void,
        ) -> libc::c_int;
        fn acl_free(object: *mut c_void) -> libc::c_int;
        fn acl_get_tag_type(entry: *mut c_void, tag: *mut u32) -> libc::c_int;
    }
    // macOS ACLs can grant access independently of mode bits. Fail closed for
    // extended grants. Harmless deny-only ACLs are allowed on ancestors and the
    // parent, including normal OS app-data parents. They confer no access. Never
    // change an existing directory's permissions or accept ACLs on private storage.
    // SAFETY: the descriptor remains open; each ACL pointer is validated, used
    // only by its matching libc API, and freed exactly once before returning.
    unsafe {
        let acl = acl_get_fd_np(file.as_raw_fd(), 0x100); // ACL_TYPE_EXTENDED
        if acl.is_null() {
            // Darwin's filesec_get_property reports ENOENT when the live
            // descriptor has no ACL property. Other retrieval failures stay errors.
            return if std::io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT) {
                Ok(())
            } else {
                Err(UNAVAILABLE)
            };
        }
        let mut result = Err(INVALID);
        if acl_valid(acl) == 0 {
            for index in 0..1024 {
                let mut entry = std::ptr::null_mut();
                let found = acl_get_entry(acl, if index == 0 { 0 } else { -1 }, &mut entry);
                if found == -1
                    && std::io::Error::last_os_error().raw_os_error() == Some(libc::EINVAL)
                {
                    result = Ok(());
                    break;
                }
                let mut tag = 0;
                if found != 0
                    || entry.is_null()
                    || acl_get_tag_type(entry, &mut tag) != 0
                    || !essential_budget_native::storage_acl_tag_allowed(kind, tag)
                {
                    break;
                }
            }
        }
        let freed = acl_free(acl) == 0;
        if freed {
            result
        } else {
            Err(INVALID)
        }
    }
}

pub(super) fn check_entry(file: &File, kind: StorageEntry) -> Result<(), &'static str> {
    let metadata = file.metadata().map_err(|_| UNAVAILABLE)?;
    // SAFETY: geteuid has no preconditions and returns the current process owner.
    let owned = if matches!(kind, StorageEntry::TemporaryRoot) {
        metadata.uid() == 0
    } else {
        metadata.uid() == unsafe { libc::geteuid() }
            || (matches!(kind, StorageEntry::Ancestor) && metadata.uid() == 0)
    };
    storage_permissions(kind, metadata.mode(), owned, metadata.nlink())?;
    #[cfg(target_os = "macos")]
    check_acl(file, kind)?;
    Ok(())
}

pub(super) fn open_at(
    directory: &File,
    name: &CStr,
    flags: libc::c_int,
) -> Result<File, &'static str> {
    // SAFETY: name is NUL-terminated and the borrowed directory descriptor stays
    // open. Only a successfully returned, newly owned descriptor becomes File.
    let descriptor = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK,
            0o600,
        )
    };
    if descriptor < 0 {
        return Err(INVALID);
    }
    // SAFETY: openat returned a valid descriptor owned exclusively by this call.
    Ok(unsafe { File::from_raw_fd(descriptor) })
}

fn open_lock(directory: &File) -> Result<File, &'static str> {
    // Atomic exclusive creation distinguishes a new inode from a concurrent
    // creator. Never truncate or unlink an existing persistent lock file.
    // SAFETY: the checked directory is live; this literal is NUL terminated.
    let descriptor = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            c"supervisor.lock".as_ptr(),
            libc::O_RDWR
                | libc::O_CREAT
                | libc::O_EXCL
                | libc::O_NOFOLLOW
                | libc::O_NONBLOCK
                | libc::O_CLOEXEC,
            0o600,
        )
    };
    if descriptor < 0 {
        return if std::io::Error::last_os_error().raw_os_error() == Some(libc::EEXIST) {
            open_at(directory, c"supervisor.lock", libc::O_RDWR)
        } else {
            Err(INVALID)
        };
    }
    // SAFETY: a successful openat returned one newly owned descriptor.
    Ok(unsafe { File::from_raw_fd(descriptor) })
}

impl LocalStorageLock {
    pub(super) fn directory_handle(&self) -> &File {
        &self._directory
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }

    /// Normal shutdown observes unlock failures; Drop still closes the descriptor.
    pub fn release(self) -> Result<(), &'static str> {
        self._lock.unlock().map_err(|_| UNAVAILABLE)
    }

    /// Acquire before inspecting any database state. The OS-provided parent must
    /// already exist, belong to this user, and deny other users write access.
    /// Creation is limited to the application leaf and its persistent lock.
    pub fn acquire(root: &Path) -> Result<Self, &'static str> {
        Self::acquire_mode(root, true)
    }

    /// Reopen only a complete existing namespace. Missing directories or lock
    /// inodes are failures, never permission to create replacement storage.
    pub fn acquire_existing(root: &Path) -> Result<Self, &'static str> {
        Self::acquire_mode(root, false)
    }

    fn acquire_mode(root: &Path, create: bool) -> Result<Self, &'static str> {
        if !root.is_absolute() {
            return Err(INVALID);
        }
        let name = root.file_name().ok_or(INVALID)?;
        let parent = root
            .parent()
            .ok_or(INVALID)?
            .canonicalize()
            .map_err(|_| UNAVAILABLE)?;
        let directory = parent.join(name);
        let name = CString::new(name.as_bytes()).map_err(|_| INVALID)?;
        let parent_file = open_directory_chain(&parent)?;
        check_entry(&parent_file, StorageEntry::Parent)?;
        // SAFETY: parent_file is a live directory; name is a single NUL-terminated
        // final component. Existing entries are never replaced or chmodded.
        if create {
            let created = unsafe { libc::mkdirat(parent_file.as_raw_fd(), name.as_ptr(), 0o700) };
            if created != 0 && std::io::Error::last_os_error().raw_os_error() != Some(libc::EEXIST)
            {
                return Err(UNAVAILABLE);
            }
        }
        let root_file = open_at(&parent_file, &name, libc::O_RDONLY | libc::O_DIRECTORY)?;
        check_entry(&root_file, StorageEntry::Directory)?;
        let lock = if create {
            open_lock(&root_file)?
        } else {
            open_at(&root_file, c"supervisor.lock", libc::O_RDWR)?
        };
        check_entry(&lock, StorageEntry::Lock)?;
        match lock.try_lock() {
            Ok(()) => (),
            Err(TryLockError::WouldBlock) => return Err(STORAGE_BUSY),
            Err(TryLockError::Error(_)) => return Err(UNAVAILABLE),
        }
        lock.sync_all().map_err(|_| UNAVAILABLE)?;
        root_file.sync_all().map_err(|_| UNAVAILABLE)?;
        parent_file.sync_all().map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            directory,
            _directory: root_file,
            _lock: lock,
        })
    }
}

/// Open each canonical absolute ancestor without following a link and verify
/// ownership, mode and ACLs before descending into the next component.
pub(super) fn open_directory_chain(path: &Path) -> Result<File, &'static str> {
    if !path.is_absolute() {
        return Err(INVALID);
    }
    let mut directory = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open("/")
        .map_err(|_| UNAVAILABLE)?;
    check_entry(&directory, StorageEntry::Ancestor)?;
    for component in path.components().skip(1) {
        let std::path::Component::Normal(value) = component else {
            return Err(INVALID);
        };
        let component = CString::new(value.as_bytes()).map_err(|_| INVALID)?;
        directory = open_at(&directory, &component, libc::O_RDONLY | libc::O_DIRECTORY)?;
        check_entry(&directory, StorageEntry::Ancestor)?;
    }
    Ok(directory)
}

impl Drop for LocalStorageLock {
    fn drop(&mut self) {
        // Explicitly unlock the shared open-file description before closing it:
        // a concurrently forked child can hold a copy until exec despite CLOEXEC.
        // Drop cannot return an error; normal shutdown uses release() above.
        // The owned File is closed even if this fallback unlock fails.
        let _ = self._lock.unlock();
    }
}

#[cfg(test)]
#[path = "local_storage.tests.rs"]
mod tests;
