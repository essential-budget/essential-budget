//! Private fallback storage ownership. No database selection or migration here.
use crate::{
    local_storage::{CurrentUser, LocalStorageLock},
    windows_known_folder::{application_data, ApplicationData},
};
use essential_budget_native::windows_fallback_installation;
use sha2::{Digest, Sha256};
use std::path::Path;

const INVALID: &str = "Invalid Windows database fallback";

/// Resolve the OS common application-data folder, then create or reopen two
/// protected account-owned leaves. Existing unsafe permissions are never repaired.
/// The returned lease pins all ancestors and serializes installation access.
pub fn acquire_default() -> Result<LocalStorageLock, &'static str> {
    let common = application_data(ApplicationData::Common)?;
    acquire_under(&common, &common)
}

fn acquire_under(parent: &Path, common: &Path) -> Result<LocalStorageLock, &'static str> {
    let user = CurrentUser::load()?;
    let mut digest = Sha256::new();
    digest.update(b"essential-budget/windows-fallback/v1\0");
    digest.update(user.sid.as_bytes());
    let namespace = format!("{:x}", digest.finalize());
    let installation = windows_fallback_installation(parent.to_str().ok_or(INVALID)?, &namespace)?;
    LocalStorageLock::acquire_fallback(Path::new(&installation), common)
}

#[cfg(feature = "runtime-probe")]
pub fn fixture_acquire_under(parent: &Path) -> Result<LocalStorageLock, &'static str> {
    acquire_under(parent, &application_data(ApplicationData::Common)?)
}

#[cfg(feature = "runtime-probe")]
pub fn fixture_acquire_nested(root: &Path) -> Result<LocalStorageLock, &'static str> {
    LocalStorageLock::acquire_fallback(root, &application_data(ApplicationData::Common)?)
}
