//! Choose only between independently inspected, held installation locations.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WindowsInstallationPresence {
    /// No data, unknown entries, committed reservation or interrupted reservation.
    Vacant,
    /// Includes a valid reservation and interrupted initialization, not just data.
    Recorded,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WindowsDatabaseLocation {
    Original,
    Fallback,
}

/// Effects retain both locations under native ownership in a fixed lock order.
/// Denial, invalid metadata and unknown contents must fail before this policy.
/// Compatibility is a validated path property, never a failed startup heuristic.
/// This decision grants no authority to move, delete or initialize existing data.
pub fn windows_database_location(
    original: WindowsInstallationPresence,
    fallback: WindowsInstallationPresence,
    original_compatible: bool,
) -> Result<WindowsDatabaseLocation, &'static str> {
    use WindowsInstallationPresence::{Recorded, Vacant};
    match (original, fallback) {
        (Recorded, Recorded) => Err("Ambiguous local database installations"),
        (Recorded, Vacant) if !original_compatible => {
            Err("Existing local database requires verified recovery")
        }
        (Recorded, Vacant) => Ok(WindowsDatabaseLocation::Original),
        (Vacant, Recorded) => Ok(WindowsDatabaseLocation::Fallback),
        (Vacant, Vacant) => Ok(if original_compatible {
            WindowsDatabaseLocation::Original
        } else {
            WindowsDatabaseLocation::Fallback
        }),
    }
}

#[cfg(test)]
#[path = "windows_location.tests.rs"]
mod tests;
