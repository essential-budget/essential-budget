//! Conservative path layout for a separately verified private Windows fallback.
use crate::windows_storage::{windows_storage_paths, WindowsStorageEntry};

const INVALID: &str = "Invalid Windows database fallback";

/// The effect supplies an OS-known common application-data folder and the full
/// SHA-256 namespace of the current native account. This does not choose between
/// installations or authorize moving, deleting or initializing existing data.
pub fn windows_fallback_installation(
    common_data: &str,
    account_namespace: &str,
) -> Result<String, &'static str> {
    if account_namespace.len() != 64
        || !account_namespace
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(INVALID);
    }
    let parent = common_data.strip_prefix(r"\\?\").unwrap_or(common_data);
    // Validate the supplied anchor itself. Appending a separator must never
    // turn a drive-relative anchor into an apparently absolute installation.
    windows_storage_paths(parent).map_err(|_| INVALID)?;
    // The pinned utilities can invoke a command processor internally. Keep the
    // fallback ASCII and exclude shell expansion/metacharacters as well as all
    // ambiguous path forms already rejected by the shared storage policy.
    if !parent[3..]
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || b"\\ _-.".contains(&byte))
    {
        return Err(INVALID);
    }
    let installation = format!("{parent}\\eb-{account_namespace}\\database");
    // Reserve space below legacy MAX_PATH for fixed database children and the
    // pinned resource tree. Resource staging must validate its complete layout.
    if installation.len() > 120 {
        return Err(INVALID);
    }
    Ok(installation)
}

/// Bind the exceptional ancestor role to the exact OS-known folder. Every other
/// ancestor retains ordinary policy; the last two directories remain private.
pub fn windows_fallback_storage_paths(
    installation: &str,
    common_data: &str,
) -> Result<Vec<(String, WindowsStorageEntry)>, &'static str> {
    let paths = windows_storage_paths(installation).map_err(|_| INVALID)?;
    let parents = windows_storage_paths(common_data).map_err(|_| INVALID)?;
    // Successful shared path validation always includes the drive and a child.
    let parent = &parents[parents.len() - 1];
    let anchor = paths
        .iter()
        .position(|path| path.eq_ignore_ascii_case(parent))
        .ok_or(INVALID)?;
    let count = paths.len();
    if anchor + 2 >= count {
        return Err(INVALID);
    }
    Ok(paths
        .into_iter()
        .enumerate()
        .map(|(index, path)| {
            let role = if index == anchor {
                WindowsStorageEntry::FallbackAncestor
            } else if index >= count - 2 {
                WindowsStorageEntry::Directory
            } else {
                WindowsStorageEntry::Ancestor
            };
            (path, role)
        })
        .collect())
}

#[cfg(test)]
#[path = "windows_fallback.tests.rs"]
mod tests;
