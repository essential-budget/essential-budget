//! Handle-relative resource access. Creation is exclusive and never truncates.
use crate::local_storage::CurrentUser;
use essential_budget_native::windows_storage::{
    windows_storage_metadata, windows_storage_paths, WindowsStorageEntry,
};
use std::ffi::OsStr;
use std::fs::File;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::{Component, Path};
use std::ptr::{null, null_mut};
use windows_sys::Wdk::{
    Foundation::OBJECT_ATTRIBUTES,
    Storage::FileSystem::{
        NtCreateFile, FILE_CREATE, FILE_DIRECTORY_FILE, FILE_NON_DIRECTORY_FILE, FILE_OPEN,
        FILE_OPEN_REPARSE_POINT, FILE_SYNCHRONOUS_IO_NONALERT, FILE_WRITE_THROUGH,
    },
};
use windows_sys::Win32::{Foundation::*, Storage::FileSystem::*, System::IO::IO_STATUS_BLOCK};

pub(crate) const INVALID: &str = "Invalid Windows resource staging";
pub(crate) const UNAVAILABLE: &str = "Windows resource preparation unavailable";

pub(crate) enum ResourceOpen {
    Directory,
    NewDirectory,
    File,
    NewFile,
}

pub(crate) struct ResourceFiles {
    pub(crate) user: CurrentUser,
}

impl ResourceFiles {
    pub(crate) fn new() -> Result<Self, &'static str> {
        Ok(Self {
            user: CurrentUser::load()?,
        })
    }

    pub(crate) fn child(
        &self,
        parent: &File,
        component: &OsStr,
        mode: ResourceOpen,
    ) -> Result<Option<File>, &'static str> {
        let mut components = Path::new(component).components();
        if !matches!(components.next(), Some(Component::Normal(_))) || components.next().is_some() {
            return Err(INVALID);
        }
        let mut wide: Vec<u16> = component.encode_wide().collect();
        if wide.iter().any(|unit| [0, 47, 58, 92].contains(unit)) {
            return Err(INVALID);
        }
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
            SecurityDescriptor: self.user.storage_descriptor().0.cast(),
            SecurityQualityOfService: null(),
        };
        let (access, sharing, disposition, options) = match mode {
            ResourceOpen::Directory | ResourceOpen::NewDirectory => (
                READ_CONTROL | FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | FILE_TRAVERSE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                if matches!(mode, ResourceOpen::NewDirectory) {
                    FILE_CREATE
                } else {
                    FILE_OPEN
                },
                FILE_DIRECTORY_FILE,
            ),
            ResourceOpen::File => (
                FILE_GENERIC_READ,
                FILE_SHARE_READ,
                FILE_OPEN,
                FILE_NON_DIRECTORY_FILE,
            ),
            ResourceOpen::NewFile => (
                FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                0,
                FILE_CREATE,
                FILE_NON_DIRECTORY_FILE | FILE_WRITE_THROUGH,
            ),
        };
        let mut handle = null_mut();
        let mut status = IO_STATUS_BLOCK::default();
        // SAFETY: the checked single-component name, live parent and protected
        // descriptor remain valid for this synchronous call. No inherited handle,
        // reparse traversal, overwrite disposition or delete sharing is allowed.
        let result = unsafe {
            NtCreateFile(
                &mut handle,
                access | SYNCHRONIZE,
                &attributes,
                &mut status,
                null(),
                0,
                sharing,
                disposition,
                options | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
                null(),
                0,
            )
        };
        if result == STATUS_OBJECT_NAME_NOT_FOUND && disposition == FILE_OPEN {
            return Ok(None);
        }
        if result < 0 || handle.is_null() || handle == INVALID_HANDLE_VALUE {
            return Err(UNAVAILABLE);
        }
        // SAFETY: exactly one successful native handle is transferred once.
        let file = unsafe { File::from_raw_handle(handle) };
        Self::metadata(
            &file,
            matches!(mode, ResourceOpen::Directory | ResourceOpen::NewDirectory),
        )?;
        Ok(Some(file))
    }

    pub(crate) fn metadata(file: &File, directory: bool) -> Result<(), &'static str> {
        let mut information = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: live borrowed handle and correctly aligned writable output.
        unsafe {
            if GetFileType(file.as_raw_handle()) != FILE_TYPE_DISK
                || GetFileInformationByHandle(file.as_raw_handle(), &mut information) == 0
            {
                return Err(UNAVAILABLE);
            }
        }
        windows_storage_metadata(
            if directory {
                WindowsStorageEntry::Directory
            } else {
                WindowsStorageEntry::Lock
            },
            information.dwFileAttributes,
            information.nNumberOfLinks,
        )
        .map_err(|_| INVALID)
    }

    pub(crate) fn private(&self, file: &File, directory: bool) -> Result<(), &'static str> {
        self.user.check(
            file,
            if directory {
                WindowsStorageEntry::Directory
            } else {
                WindowsStorageEntry::Lock
            },
        )
    }

    /// Package source paths may be long or Unicode and need not belong to the
    /// current account. Pins and the external manifest anchor protect copied
    /// bytes; no source entry is ever created, deleted, executed or repaired.
    pub(crate) fn source_chain(&self, root: &Path) -> Result<Vec<File>, &'static str> {
        let paths = windows_storage_paths(root.to_str().ok_or(INVALID)?)?;
        let drive: Vec<u16> = paths[0].encode_utf16().chain(Some(0)).collect();
        if unsafe { GetDriveTypeW(drive.as_ptr()) } != 3
        /* DRIVE_FIXED */
        {
            return Err(INVALID);
        }
        let first = self.user.open(&paths[0], false, false)?;
        Self::metadata(&first, true)?;
        let mut chain = vec![first];
        for path in paths.iter().skip(1) {
            let child = self
                .child(
                    chain.last().ok_or(INVALID)?,
                    Path::new(path).file_name().ok_or(INVALID)?,
                    ResourceOpen::Directory,
                )?
                .ok_or(INVALID)?;
            chain.push(child);
        }
        Ok(chain)
    }
}

/// The private parent and installation coordination remain held. Every source
/// child pin must be released before moving a directory, and callers reopen and
/// reverify native identity and contents before consuming the published tree.
pub(crate) fn publish(
    source: &Path,
    target: &Path,
    replace_record: bool,
) -> Result<(), &'static str> {
    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let target: Vec<u16> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    let flags = MOVEFILE_WRITE_THROUGH
        | if replace_record {
            MOVEFILE_REPLACE_EXISTING
        } else {
            0
        };
    // SAFETY: callers supply fixed validated siblings beneath the held parent on
    // one local volume. No copy fallback, delayed operation or generation replacement.
    if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), flags) } == 0 {
        return Err(UNAVAILABLE);
    }
    Ok(())
}
