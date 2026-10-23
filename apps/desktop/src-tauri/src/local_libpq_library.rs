//! Verified native client library ownership. No library path or symbol API is
//! registered with the WebView. Package updates must exclude concurrent writes.
use crate::database_resources;
use essential_budget_native::{resource_plan, POSTGRES_RESOURCE_POLICY};
use std::ffi::{c_int, c_void, CStr};
use std::path::Path;
use std::ptr::NonNull;

const INVALID: &str = "Invalid local connection";
const UNAVAILABLE: &str = "Local database unavailable";

#[derive(Clone, Copy)]
pub struct LocalDatabaseResources<'a> {
    pub root: &'a Path,
    pub target: &'a str,
    /// Supplied by the compiled package, never by an on-disk manifest.
    pub manifest_sha256: &'a str,
}

/// Owns one loader reference. Symbols and connections may not outlive this owner.
pub struct LocalLibpqLibrary(Library);

impl LocalLibpqLibrary {
    pub fn open(resources: LocalDatabaseResources<'_>) -> Result<Self, &'static str> {
        let plan = resource_plan(POSTGRES_RESOURCE_POLICY, resources.target)?;
        database_resources::verify_bundle(resources.root, &plan, resources.manifest_sha256)?;
        let root = resources.root.canonicalize().map_err(|_| UNAVAILABLE)?;
        #[cfg(target_os = "macos")]
        let name = "lib/libpq.5.dylib";
        #[cfg(all(unix, not(target_os = "macos")))]
        let name = "lib/libpq.so.5";
        #[cfg(windows)]
        let name = "bin/libpq.dll";
        #[cfg(windows)]
        windows::check_loaded_dependencies(&root, &plan)?;
        let library = Self(Library::load(&root.join(name))?);
        #[cfg(windows)]
        windows::check_loaded_dependencies(&root, &plan)?;
        if library.version()? != 170011 {
            return Err(UNAVAILABLE);
        }
        Ok(library)
    }

    pub fn version(&self) -> Result<i32, &'static str> {
        let raw = self.symbol(c"PQlibVersion")?;
        // SAFETY: the pinned libpq header declares this exact no-argument C ABI.
        // The owning loader reference remains live throughout the call.
        let version = unsafe {
            std::mem::transmute::<*mut c_void, unsafe extern "C" fn() -> c_int>(raw.as_ptr())
        };
        Ok(unsafe { version() })
    }

    pub(crate) fn symbol(&self, name: &CStr) -> Result<NonNull<c_void>, &'static str> {
        #[cfg(unix)]
        // SAFETY: this is a live owned loader handle and a NUL-terminated name.
        let raw = unsafe { libc::dlsym(self.0 .0.as_ptr(), name.as_ptr()) };
        #[cfg(windows)]
        // SAFETY: the same handle/name requirements apply to the Windows API.
        let raw = unsafe {
            windows_sys::Win32::System::LibraryLoader::GetProcAddress(
                self.0 .0.as_ptr(),
                name.as_ptr().cast(),
            )
        }
        .map(|symbol| symbol as *const () as *mut c_void)
        .ok_or(UNAVAILABLE)?;
        NonNull::new(raw).ok_or(UNAVAILABLE)
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_missing_symbol(&self) -> Result<(), &'static str> {
        if self.symbol(c"essential_budget_nonexistent_export").is_ok() {
            return Err(INVALID);
        }
        if self.version()? != 170011 {
            return Err(UNAVAILABLE);
        }
        Ok(())
    }

    #[cfg(all(windows, feature = "runtime-probe"))]
    pub fn fixture_preloaded_conflict(
        resources: LocalDatabaseResources<'_>,
        copied_library: &Path,
    ) -> Result<(), &'static str> {
        // The explicit native fixture supplies a copy of pinned test resources.
        // No product command can select or preload a library through this path.
        let foreign = Library::load(copied_library)?;
        if !matches!(Self::open(resources), Err(UNAVAILABLE)) {
            return Err(INVALID);
        }
        drop(foreign);
        Self::open(resources)?;
        Ok(())
    }

    #[cfg(all(windows, feature = "runtime-probe"))]
    pub fn fixture_dependency_search(path: &Path) -> Result<(), &'static str> {
        // Deliberately incomplete, pinned fixture: dependencies exist only in
        // current/PATH directories. Exercise the actual loader below manifest
        // validation so the resource verifier cannot mask an unsafe search.
        if Library::load(path).is_ok() {
            return Err(INVALID);
        }
        Ok(())
    }
}

struct Library(NonNull<c_void>);

impl Library {
    fn load(path: &Path) -> Result<Self, &'static str> {
        if !path.is_absolute() {
            return Err(INVALID);
        }
        #[cfg(unix)]
        {
            use std::ffi::CString;
            use std::os::unix::ffi::OsStrExt;
            let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| INVALID)?;
            // SAFETY: absolute verified library name is NUL terminated.
            // RTLD_LOCAL prevents exporting its symbols to future modules.
            let raw = unsafe { libc::dlopen(path.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL) };
            Ok(Self(NonNull::new(raw).ok_or(UNAVAILABLE)?))
        }
        #[cfg(windows)]
        {
            use std::os::windows::ffi::OsStrExt;
            use windows_sys::Win32::System::LibraryLoader::{
                LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32,
            };
            let mut path: Vec<u16> = path.as_os_str().encode_wide().collect();
            if path.contains(&0) {
                return Err(INVALID);
            }
            path.push(0);
            // SAFETY: absolute NUL-terminated native path, reserved null handle.
            // No application-directory, current-directory, PATH or user search.
            let raw = unsafe {
                LoadLibraryExW(
                    path.as_ptr(),
                    std::ptr::null_mut(),
                    LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
                )
            };
            Ok(Self(NonNull::new(raw).ok_or(UNAVAILABLE)?))
        }
    }
}

impl Drop for Library {
    fn drop(&mut self) {
        // SAFETY: each owner holds exactly one loader reference; symbol callers
        // retain that owner for the complete duration of their native objects.
        #[cfg(unix)]
        unsafe {
            libc::dlclose(self.0.as_ptr());
        }
        #[cfg(windows)]
        unsafe {
            windows_sys::Win32::Foundation::FreeLibrary(self.0.as_ptr());
        }
    }
}

#[cfg(windows)]
mod windows {
    use super::{Library, UNAVAILABLE};
    use essential_budget_native::ResourcePlan;
    use std::ffi::OsString;
    use std::fs::File;
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};
    use std::ptr::{null_mut, NonNull};
    use windows_sys::Win32::Foundation::HMODULE;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    use windows_sys::Win32::System::LibraryLoader::{
        GetModuleFileNameW, GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
    };
    use windows_sys::Win32::System::ProcessStatus::{K32EnumProcessModulesEx, LIST_MODULES_ALL};
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    fn file_identity(path: &Path) -> Result<(u32, u32, u32), &'static str> {
        let file = File::open(path).map_err(|_| UNAVAILABLE)?;
        let mut information = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: live file handle and writable, correctly aligned output.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) } == 0
            || (information.nFileIndexHigh == 0 && information.nFileIndexLow == 0)
        {
            return Err(UNAVAILABLE);
        }
        Ok((
            information.dwVolumeSerialNumber,
            information.nFileIndexHigh,
            information.nFileIndexLow,
        ))
    }

    fn module_path(module: &Library) -> Result<PathBuf, &'static str> {
        let mut path = vec![0_u16; 32768];
        // SAFETY: held loader reference and writable native-string buffer.
        let size =
            unsafe { GetModuleFileNameW(module.0.as_ptr(), path.as_mut_ptr(), path.len() as u32) }
                as usize;
        if size == 0 || size >= path.len() {
            return Err(UNAVAILABLE);
        }
        Ok(PathBuf::from(OsString::from_wide(&path[..size])))
    }

    pub(super) fn check_loaded_dependencies(
        root: &Path,
        plan: &ResourcePlan,
    ) -> Result<(), &'static str> {
        // Search flags do not override the loaded-module list. Check every
        // matching module, including duplicate basenames, before and after load.
        // This assumes trusted in-process code, not a compromised process.
        let mut modules: Vec<HMODULE> = vec![null_mut(); 4096];
        let capacity = std::mem::size_of_val(modules.as_slice()) as u32;
        let mut required = 0_u32;
        // SAFETY: current-process pseudo-handle and advertised writable array.
        if unsafe {
            K32EnumProcessModulesEx(
                GetCurrentProcess(),
                modules.as_mut_ptr(),
                capacity,
                &mut required,
                LIST_MODULES_ALL,
            )
        } == 0
            || required > capacity
            || !(required as usize).is_multiple_of(std::mem::size_of::<HMODULE>())
        {
            return Err(UNAVAILABLE);
        }
        modules.truncate(required as usize / std::mem::size_of::<HMODULE>());
        for address in modules {
            let mut module = null_mut();
            // SAFETY: FROM_ADDRESS treats the value as an address, not a string.
            // Increment the reference count before inspecting the actual module;
            // an unload/race fails closed rather than using a borrowed handle.
            if unsafe {
                GetModuleHandleExW(
                    GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
                    address.cast(),
                    &mut module,
                )
            } == 0
            {
                return Err(UNAVAILABLE);
            }
            let module = Library(NonNull::new(module).ok_or(UNAVAILABLE)?);
            let path = module_path(&module)?;
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            let expected = plan.paths.iter().find(|entry| {
                entry.starts_with("bin/")
                    && entry.ends_with(".dll")
                    && entry[4..].eq_ignore_ascii_case(name)
            });
            if let Some(expected) = expected {
                if file_identity(&path)? != file_identity(&root.join(expected))? {
                    return Err(UNAVAILABLE);
                }
            }
        }
        Ok(())
    }
}
