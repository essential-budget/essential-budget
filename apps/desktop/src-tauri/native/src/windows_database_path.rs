//! Conservative admission for the pinned Windows database utilities.
use crate::windows_storage::windows_storage_paths;

/// Validate storage syntax before considering fallback. The admitted data-root
/// shape includes the verified short Unicode data paths and spaces. Other
/// well-formed paths need fallback or explicit recovery of a recorded location;
/// this does not assert that every excluded path fails in PostgreSQL.
pub fn windows_database_path_compatible(path: &str) -> Result<bool, &'static str> {
    windows_storage_paths(path)?;
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    Ok(path.len() <= 120
        && path[3..]
            .chars()
            .all(|character| character.is_alphanumeric() || "\\ _-.".contains(character)))
}

#[cfg(test)]
#[path = "windows_database_path.tests.rs"]
mod tests;
