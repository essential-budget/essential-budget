//! Fixed OS application-data locations, resolved for the process user's token.
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::PathBuf;
use std::ptr::null_mut;
use windows_sys::Win32::Security::{TOKEN_DUPLICATE, TOKEN_IMPERSONATE, TOKEN_QUERY};
use windows_sys::Win32::System::Com::CoTaskMemFree;
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows_sys::Win32::UI::Shell::{
    FOLDERID_LocalAppData, FOLDERID_ProgramData, SHGetKnownFolderPath,
};

const UNAVAILABLE: &str = "Local application data unavailable";

pub(crate) enum ApplicationData {
    User,
    Common,
}

pub(crate) fn application_data(folder: ApplicationData) -> Result<PathBuf, &'static str> {
    let mut token = null_mut();
    // SAFETY: the process pseudo handle is borrowed; a successful token handle
    // is transferred exactly once to its owner. No token privilege is enabled.
    if unsafe {
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY | TOKEN_IMPERSONATE | TOKEN_DUPLICATE,
            &mut token,
        )
    } == 0
    {
        return Err(UNAVAILABLE);
    }
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let id = match folder {
        ApplicationData::User => FOLDERID_LocalAppData,
        ApplicationData::Common => FOLDERID_ProgramData,
    };
    let mut raw = null_mut();
    // SAFETY: fixed folder ID, owned explicit user token and valid output. No
    // environment variable or caller-selected path substitutes for OS discovery.
    let status = unsafe { SHGetKnownFolderPath(&id, 0, token.as_raw_handle(), &mut raw) };
    let path = KnownFolder(raw);
    if status != 0 || path.0.is_null() {
        return Err(UNAVAILABLE);
    }
    for size in 0..32768 {
        // SAFETY: the OS allocation contains a NUL-terminated path. Bound work
        // before copying; the allocation remains owned throughout this read.
        if unsafe { *path.0.add(size) } == 0 {
            let value = unsafe { std::slice::from_raw_parts(path.0, size) };
            let parent = PathBuf::from(OsString::from_wide(value));
            if !parent.is_absolute() {
                return Err(UNAVAILABLE);
            }
            return Ok(parent);
        }
    }
    Err(UNAVAILABLE)
}

struct KnownFolder(*mut u16);

impl Drop for KnownFolder {
    fn drop(&mut self) {
        // SAFETY: this API requires freeing even after failure; null is valid.
        unsafe { CoTaskMemFree(self.0.cast()) };
    }
}
