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

/// Mutable record authority and immutable access share one exclusive locations
/// borrow. References outlive this access value only while the locations stay held.
pub struct WindowsInstallationAccess<'a> {
    storage: &'a LocalStorageLock,
    resources: &'a LocalStorageLock,
    writer: local_installation::InstallationWriter<'a>,
}

impl<'a> WindowsInstallationAccess<'a> {
    pub fn storage(&self) -> &'a LocalStorageLock {
        self.storage
    }
    pub fn resource_lease(&self) -> &'a LocalStorageLock {
        self.resources
    }
    pub fn inspect(&self) -> Result<InstallationObservation, &'static str> {
        self.writer.inspect()
    }
    pub fn persist(
        &mut self,
        next: &essential_budget_native::LocalInstallation,
    ) -> Result<(), &'static str> {
        self.writer.persist(next)
    }
    pub fn finish_pending(
        &mut self,
        expected: &essential_budget_native::LocalInstallation,
    ) -> Result<(), &'static str> {
        self.writer.finish_pending(expected)
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_stage(
        &mut self,
        next: &essential_budget_native::LocalInstallation,
    ) -> Result<(), &'static str> {
        self.writer.fixture_stage(next)
    }
}

impl WindowsInstallationLocations {
    /// The application framework owns the existing app-data parent. Pin and
    /// validate that ancestor without requiring a protected leaf DACL there;
    /// the database child still requires private ownership and a protected DACL.
    pub fn acquire(original: &Path) -> Result<Self, &'static str> {
        let compatible =
            windows_database_path_compatible(original.to_str().ok_or("Invalid local storage")?)?;
        Self::finish(
            original,
            compatible,
            windows_fallback::acquire_default()?,
            LocalStorageLock::acquire,
        )
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_acquire(original: &Path, fallback_parent: &Path) -> Result<Self, &'static str> {
        let compatible =
            windows_database_path_compatible(original.to_str().ok_or("Invalid local storage")?)?;
        Self::finish(
            original,
            compatible,
            windows_fallback::fixture_acquire_under(fallback_parent)?,
            LocalStorageLock::acquire_nested,
        )
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_acquire_app_parent(
        original: &Path,
        fallback_parent: &Path,
    ) -> Result<Self, &'static str> {
        let compatible =
            windows_database_path_compatible(original.to_str().ok_or("Invalid local storage")?)?;
        Self::finish(
            original,
            compatible,
            windows_fallback::fixture_acquire_under(fallback_parent)?,
            LocalStorageLock::acquire,
        )
    }

    fn finish(
        original: &Path,
        compatible: bool,
        fallback: LocalStorageLock,
        acquire_original: fn(&Path) -> Result<LocalStorageLock, &'static str>,
    ) -> Result<Self, &'static str> {
        let original = acquire_original(original)?;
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

    /// Keep both installation roots held while metadata and pinned data coexist.
    pub fn access(&mut self) -> WindowsInstallationAccess<'_> {
        match self.location {
            WindowsDatabaseLocation::Original => {
                let (storage, writer) = local_installation::split_ownership(&mut self.original);
                WindowsInstallationAccess {
                    storage,
                    resources: &self.fallback,
                    writer,
                }
            }
            WindowsDatabaseLocation::Fallback => {
                let (storage, writer) = local_installation::split_ownership(&mut self.fallback);
                WindowsInstallationAccess {
                    storage,
                    resources: storage,
                    writer,
                }
            }
        }
    }

    pub fn release(self) -> Result<(), &'static str> {
        let original = self.original.release();
        let fallback = self.fallback.release();
        original.and(fallback)
    }
}
