//! Short private Unix socket namespaces, independent of durable app-data paths.
use crate::local_storage::{check_entry, open_at, open_directory_chain, LocalStorageLock};
use essential_budget_native::{local_socket_path, LocalSocketName, StorageEntry};
use std::ffi::CString;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

const UNAVAILABLE: &str = "Local socket storage unavailable";
pub const SOCKET_EXISTS: &str = "Local socket namespace already exists";

/// Both leases stay live while the namespace is used. Drop only releases locks:
/// it must never unlink a surviving server's socket, lock file or namespace.
pub struct LocalSocketDirectory<'a> {
    _installation: &'a LocalStorageLock,
    socket: LocalStorageLock,
}

pub fn new_socket_name() -> Result<LocalSocketName, &'static str> {
    let mut random = [0_u8; 16];
    // SAFETY: the writable 16-byte buffer is below getentropy's 256-byte limit.
    if unsafe { libc::getentropy(random.as_mut_ptr().cast(), random.len()) } != 0 {
        return Err(UNAVAILABLE);
    }
    Ok(LocalSocketName::from_random(random))
}

/// Resolve the recorded namespace beneath the verified temporary root without
/// opening or creating the namespace. Process observation must precede repair.
pub(crate) fn socket_location(
    name: &LocalSocketName,
) -> Result<(std::fs::File, PathBuf), &'static str> {
    // Ignore TMPDIR and other process configuration. Canonicalization resolves
    // the macOS /tmp alias; the descriptor chain and exact root policy follow.
    let temporary = PathBuf::from("/tmp")
        .canonicalize()
        .map_err(|_| UNAVAILABLE)?;
    let root = open_directory_chain(&temporary)?;
    check_entry(&root, StorageEntry::TemporaryRoot)?;
    let socket_path = temporary.join(name.as_str()).join("socket");
    local_socket_path(socket_path.as_os_str().as_bytes())?;
    Ok((root, socket_path))
}

impl<'a> LocalSocketDirectory<'a> {
    pub fn directory(&self) -> &Path {
        self.socket.directory()
    }

    pub fn storage(&self) -> &LocalStorageLock {
        &self.socket
    }

    /// The caller must durably record this fresh name before creating it, so an
    /// interrupted attempt remains identifiable. A collision is never adopted.
    pub fn create(
        installation: &'a LocalStorageLock,
        name: &LocalSocketName,
    ) -> Result<Self, &'static str> {
        Self::open(installation, name, true)
    }

    /// Reopening a namespace establishes filesystem ownership and exclusion
    /// only. Server adoption still requires authenticated database identity.
    pub fn reopen(
        installation: &'a LocalStorageLock,
        name: &LocalSocketName,
    ) -> Result<Self, &'static str> {
        Self::open(installation, name, false)
    }

    fn open(
        installation: &'a LocalStorageLock,
        name: &LocalSocketName,
        create: bool,
    ) -> Result<Self, &'static str> {
        let (root, socket_path) = socket_location(name)?;
        let component = CString::new(name.as_str()).map_err(|_| UNAVAILABLE)?;
        if create {
            // SAFETY: root is a verified live directory; the validated name is a
            // single NUL-terminated component. Existing entries are never used.
            if unsafe { libc::mkdirat(root.as_raw_fd(), component.as_ptr(), 0o700) } != 0 {
                return Err(
                    if std::io::Error::last_os_error().raw_os_error() == Some(libc::EEXIST) {
                        SOCKET_EXISTS
                    } else {
                        UNAVAILABLE
                    },
                );
            }
            root.sync_all().map_err(|_| UNAVAILABLE)?;
        }
        let private = open_at(&root, &component, libc::O_RDONLY | libc::O_DIRECTORY)?;
        check_entry(&private, StorageEntry::Directory)?;
        let socket = if create {
            LocalStorageLock::acquire(&socket_path)?
        } else {
            LocalStorageLock::acquire_existing(&socket_path)?
        };
        Ok(Self {
            _installation: installation,
            socket,
        })
    }
}

#[cfg(test)]
#[path = "local_sockets.tests.rs"]
mod tests;
