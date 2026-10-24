//! Hold both installation locations through selection and subsequent startup.
use crate::{
    local_installation::{self, InstallationObservation},
    local_storage::LocalStorageLock,
    windows_fallback,
};
use essential_budget_native::{
    windows_database_location, windows_database_path_compatible, WindowsDatabaseLocation,
    WindowsInstallationPresence,
};
use std::path::Path;

/// Both leases remain owned even when only one installation is selected. Always
/// acquire fallback first, then original; a failed acquisition never means vacant.
/// Dropping this owner releases locks and never removes or relocates data.
pub struct WindowsInstallationLocations {
    fallback: LocalStorageLock,
    original: LocalStorageLock,
    location: WindowsDatabaseLocation,
}

impl WindowsInstallationLocations {
    pub fn acquire(original: &Path) -> Result<Self, &'static str> {
        let compatible =
            windows_database_path_compatible(original.to_str().ok_or("Invalid local storage")?)?;
        Self::finish(original, compatible, windows_fallback::acquire_default()?)
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_acquire(original: &Path, fallback_parent: &Path) -> Result<Self, &'static str> {
        let compatible =
            windows_database_path_compatible(original.to_str().ok_or("Invalid local storage")?)?;
        Self::finish(
            original,
            compatible,
            windows_fallback::fixture_acquire_under(fallback_parent)?,
        )
    }

    fn finish(
        original: &Path,
        compatible: bool,
        fallback: LocalStorageLock,
    ) -> Result<Self, &'static str> {
        let original = LocalStorageLock::acquire_nested(original)?;
        let mut presence = [WindowsInstallationPresence::Vacant; 2];
        for (observed, lease) in presence.iter_mut().zip([&original, &fallback]) {
            *observed = match local_installation::inspect(lease)? {
                InstallationObservation::Vacant => WindowsInstallationPresence::Vacant,
                InstallationObservation::Committed(_)
                | InstallationObservation::Interrupted { .. } => {
                    WindowsInstallationPresence::Recorded
                }
            };
        }
        let location = windows_database_location(presence[0], presence[1], compatible)?;
        Ok(Self {
            fallback,
            original,
            location,
        })
    }

    pub fn location(&self) -> WindowsDatabaseLocation {
        self.location
    }

    pub fn selected(&self) -> &LocalStorageLock {
        match self.location {
            WindowsDatabaseLocation::Original => &self.original,
            WindowsDatabaseLocation::Fallback => &self.fallback,
        }
    }

    pub fn selected_mut(&mut self) -> &mut LocalStorageLock {
        match self.location {
            WindowsDatabaseLocation::Original => &mut self.original,
            WindowsDatabaseLocation::Fallback => &mut self.fallback,
        }
    }

    /// Resource generations always belong to the protected fallback account
    /// parent, including when the selected database is at its original location.
    pub fn resource_lease(&self) -> &LocalStorageLock {
        &self.fallback
    }

    pub fn release(self) -> Result<(), &'static str> {
        let original = self.original.release();
        let fallback = self.fallback.release();
        original.and(fallback)
    }
}
