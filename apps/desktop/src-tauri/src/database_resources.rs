//! Filesystem effects for the measured resource policy. The package supplies the
//! trusted manifest digest; a manifest found beside the files is not a trust anchor.
use essential_budget_native::{resource_manifest, verify_resource_file, ResourcePlan};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::Read;
use std::path::Path;

const INVALID: &str = "Invalid database resources";

pub struct VerifiedResources {
    pub files: usize,
    pub bytes: u64,
}

fn metadata(path: &Path) -> Result<Metadata, &'static str> {
    let meta = fs::symlink_metadata(path).map_err(|_| INVALID)?;
    if meta.file_type().is_symlink() {
        return Err(INVALID);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        essential_budget_native::resource_permissions(meta.mode(), meta.is_dir(), false)?;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(INVALID);
        }
    }
    Ok(meta)
}

fn open_regular(path: &Path) -> Result<File, &'static str> {
    if !metadata(path)?.is_file() {
        return Err(INVALID);
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let file = options.open(path).map_err(|_| INVALID)?;
    let meta = file.metadata().map_err(|_| INVALID)?;
    if !meta.is_file() {
        return Err(INVALID);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() != 1 {
            return Err(INVALID);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(INVALID);
        }
    }
    Ok(file)
}

/// Checks the exact tree without following unexpected directories. Package
/// installation/update must exclude concurrent writes while this runs and while
/// resources are used; hashing is not isolation from another process of the owner.
pub fn verify_bundle(
    root: &Path,
    plan: &ResourcePlan,
    trusted_manifest_sha256: &str,
) -> Result<VerifiedResources, &'static str> {
    if !metadata(root)?.is_dir() {
        return Err(INVALID);
    }
    let mut expected = plan.paths.clone();
    expected.insert("manifest.json".to_owned());
    let mut observed = BTreeSet::new();
    for directory in &plan.directories {
        let path = root.join(directory);
        if !metadata(&path)?.is_dir() {
            return Err(INVALID);
        }
        for entry in fs::read_dir(path).map_err(|_| INVALID)? {
            let entry = entry.map_err(|_| INVALID)?;
            let path = entry.path();
            let name = path
                .strip_prefix(root)
                .map_err(|_| INVALID)?
                .to_str()
                .ok_or(INVALID)?
                .replace(std::path::MAIN_SEPARATOR, "/");
            let meta = metadata(&path)?;
            if plan.directories.contains(&name) && meta.is_dir() {
                continue;
            }
            if !expected.contains(&name) || !meta.is_file() || !observed.insert(name) {
                return Err(INVALID);
            }
        }
    }
    if observed != expected {
        return Err(INVALID);
    }
    let mut payload = Vec::new();
    open_regular(&root.join("manifest.json"))?
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut payload)
        .map_err(|_| INVALID)?;
    if format!("{:x}", Sha256::digest(&payload)) != trusted_manifest_sha256 {
        return Err(INVALID);
    }
    let files = resource_manifest(std::str::from_utf8(&payload).map_err(|_| INVALID)?, plan)?;
    let mut bytes = 0;
    for expected in &files {
        let mut file = open_regular(&root.join(&expected.path))?;
        let meta = file.metadata().map_err(|_| INVALID)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            essential_budget_native::resource_permissions(
                meta.mode(),
                false,
                expected.path.starts_with("bin/"),
            )?;
        }
        let size = meta.len();
        if size != expected.bytes {
            return Err(INVALID);
        }
        let mut digest = Sha256::new();
        let mut count = 0_u64;
        let mut buffer = [0; 64 * 1024];
        loop {
            let read = file.read(&mut buffer).map_err(|_| INVALID)?;
            if read == 0 {
                break;
            }
            count += read as u64;
            if count > expected.bytes {
                return Err(INVALID);
            }
            digest.update(&buffer[..read]);
        }
        verify_resource_file(
            expected,
            count,
            &format!("{:x}", digest.finalize()),
            true,
            false,
        )?;
        bytes += count;
    }
    Ok(VerifiedResources {
        files: files.len(),
        bytes,
    })
}

#[cfg(test)]
#[path = "database_resources.tests.rs"]
mod tests;
