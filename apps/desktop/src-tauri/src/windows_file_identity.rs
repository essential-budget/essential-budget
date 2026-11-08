//! Native identity observations on borrowed Windows file handles.
use std::fs::File;
use std::os::windows::io::AsRawHandle;
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
};

pub(crate) fn file_identity(file: &File) -> Result<(u32, u32, u32), &'static str> {
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: live file handle and writable, correctly aligned native output.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) } == 0
        || (information.nFileIndexHigh == 0 && information.nFileIndexLow == 0)
    {
        return Err("Local database unavailable");
    }
    Ok((
        information.dwVolumeSerialNumber,
        information.nFileIndexHigh,
        information.nFileIndexLow,
    ))
}
