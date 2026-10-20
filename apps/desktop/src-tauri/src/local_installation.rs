//! Durable setup metadata behind the held native installation lease.
use crate::local_storage::{check_entry, LocalStorageLock};
use essential_budget_native::{LocalInstallation, StorageEntry, MAX_INSTALLATION_BYTES};
use std::ffi::CStr;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};

const COMMITTED: &CStr = c"installation.json";
const PENDING: &CStr = c"installation.pending";
const INVALID: &str = "Invalid local installation state";
const UNAVAILABLE: &str = "Local installation storage unavailable";
pub const INTERRUPTED: &str = "Local installation write interrupted";

#[derive(Debug, PartialEq, Eq)]
pub enum InstallationObservation {
    Vacant,
    Committed(LocalInstallation),
    Interrupted {
        committed: Option<LocalInstallation>,
        pending: LocalInstallation,
    },
}

fn read_record(
    lease: &LocalStorageLock,
    name: &CStr,
) -> Result<Option<(LocalInstallation, File)>, &'static str> {
    // SAFETY: the directory lease and fixed NUL-terminated leaf remain live.
    // NONBLOCK prevents a substituted FIFO from blocking before type validation.
    let descriptor = unsafe {
        libc::openat(
            lease.directory_handle().as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if descriptor < 0 {
        return if std::io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT) {
            Ok(None)
        } else {
            Err(UNAVAILABLE)
        };
    }
    // SAFETY: openat returned one new owned descriptor.
    let file = unsafe { File::from_raw_fd(descriptor) };
    check_entry(&file, StorageEntry::Lock)?;
    let mut bytes = Vec::new();
    (&file)
        .take((MAX_INSTALLATION_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    let record = LocalInstallation::parse(&bytes)?;
    Ok(Some((record, file)))
}

pub fn inspect(lease: &LocalStorageLock) -> Result<InstallationObservation, &'static str> {
    let committed = read_record(lease, COMMITTED)?.map(|(record, _)| record);
    let pending = read_record(lease, PENDING)?.map(|(record, _)| record);
    if committed.is_none() {
        // Before the first committed reservation, neither an unknown file nor
        // an empty database directory authorizes initialization or adoption.
        for entry in std::fs::read_dir(lease.directory()).map_err(|_| UNAVAILABLE)? {
            let name = entry.map_err(|_| UNAVAILABLE)?.file_name();
            if name != "supervisor.lock" && !(pending.is_some() && name == "installation.pending") {
                return Err(INVALID);
            }
        }
    }
    if let Some(pending) = pending {
        if !pending.follows(committed.as_ref()) {
            return Err(INVALID);
        }
        return Ok(InstallationObservation::Interrupted { committed, pending });
    }
    if let Some(record) = committed {
        return Ok(InstallationObservation::Committed(record));
    }
    Ok(InstallationObservation::Vacant)
}

fn stage(lease: &mut LocalStorageLock, next: &LocalInstallation) -> Result<(), &'static str> {
    let previous = match inspect(lease)? {
        InstallationObservation::Vacant => None,
        InstallationObservation::Committed(record) => Some(record),
        InstallationObservation::Interrupted { .. } => return Err(INTERRUPTED),
    };
    if !next.follows(previous.as_ref()) {
        return Err(INVALID);
    }
    // SAFETY: only one fresh fixed leaf is created under the held directory;
    // exclusive creation refuses a surviving staged record or a substituted link.
    let descriptor = unsafe {
        libc::openat(
            lease.directory_handle().as_raw_fd(),
            PENDING.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    if descriptor < 0 {
        return Err(UNAVAILABLE);
    }
    // SAFETY: the successful openat returned one new owned descriptor.
    let mut file = unsafe { File::from_raw_fd(descriptor) };
    check_entry(&file, StorageEntry::Lock)?;
    file.write_all(&next.encode()).map_err(|_| UNAVAILABLE)?;
    file.sync_all().map_err(|_| UNAVAILABLE)?;
    lease.directory_handle().sync_all().map_err(|_| UNAVAILABLE)
}

/// Persist a new reservation or the next confirmed setup stage. Write errors
/// preserve the pending record for inspection; nothing is deleted or regenerated.
/// The exclusive borrow serializes callers within this process in addition to
/// the lease's cross-process lock.
///
/// ```compile_fail
/// use essential_budget_desktop::{local_installation::persist, local_storage::LocalStorageLock};
/// use essential_budget_native::LocalInstallation;
///
/// fn publish_shared(lease: &LocalStorageLock, next: &LocalInstallation) {
///     let _ = persist(lease, next);
/// }
/// ```
pub fn persist(lease: &mut LocalStorageLock, next: &LocalInstallation) -> Result<(), &'static str> {
    stage(lease, next)?;
    finish_pending(lease, next)
}

/// The standalone synthetic process fixture stops between durable staging and
/// publication. This operation is absent from production builds and WebView IPC.
#[cfg(feature = "runtime-probe")]
pub fn fixture_stage(
    lease: &mut LocalStorageLock,
    next: &LocalInstallation,
) -> Result<(), &'static str> {
    stage(lease, next)
}

/// Finish an exactly observed, complete pending metadata write. This reconciles
/// only metadata publication; it never starts, adopts or modifies a database.
pub fn finish_pending(
    lease: &mut LocalStorageLock,
    expected: &LocalInstallation,
) -> Result<(), &'static str> {
    let InstallationObservation::Interrupted { committed, pending } = inspect(lease)? else {
        return Err(INVALID);
    };
    if &pending != expected {
        return Err(INVALID);
    }
    let (_, file) = read_record(lease, PENDING)?.ok_or(INVALID)?;
    file.sync_all().map_err(|_| UNAVAILABLE)?;
    let directory = lease.directory_handle().as_raw_fd();
    let result = if committed.is_some() {
        // SAFETY: both fixed leaves belong to the held private directory. The
        // checked predecessor is replaced atomically; no absent-file window exists.
        unsafe { libc::renameat(directory, PENDING.as_ptr(), directory, COMMITTED.as_ptr()) }
    } else {
        rename_new(directory)?
    };
    if result != 0 {
        return Err(UNAVAILABLE);
    }
    lease.directory_handle().sync_all().map_err(|_| UNAVAILABLE)
}

fn rename_new(directory: libc::c_int) -> Result<libc::c_int, &'static str> {
    // SAFETY: the caller holds directory and both names are fixed NUL-terminated
    // leaves. Unsupported exclusive rename fails closed without an overwrite.
    #[cfg(target_os = "macos")]
    return Ok(unsafe {
        libc::renameatx_np(
            directory,
            PENDING.as_ptr(),
            directory,
            COMMITTED.as_ptr(),
            libc::RENAME_EXCL,
        )
    });
    #[cfg(target_os = "linux")]
    return Ok(unsafe {
        libc::renameat2(
            directory,
            PENDING.as_ptr(),
            directory,
            COMMITTED.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    });
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    Err(UNAVAILABLE)
}

#[cfg(test)]
#[path = "local_installation.tests.rs"]
mod tests;
