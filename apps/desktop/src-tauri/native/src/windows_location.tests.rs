use super::{
    windows_database_location, WindowsDatabaseLocation::*, WindowsInstallationPresence::*,
};

#[test]
fn existing_original_requires_compatible_original_and_vacant_fallback() {
    assert_eq!(
        windows_database_location(Recorded, Vacant, true),
        Ok(Original)
    );
    assert_eq!(
        windows_database_location(Recorded, Vacant, false),
        Err("Existing local database requires verified recovery")
    );
}

#[test]
fn existing_fallback_wins_over_a_newly_compatible_original_location() {
    for compatible in [false, true] {
        assert_eq!(
            windows_database_location(Vacant, Recorded, compatible),
            Ok(Fallback)
        );
    }
}

#[test]
fn two_recorded_installations_are_always_ambiguous() {
    for compatible in [false, true] {
        assert_eq!(
            windows_database_location(Recorded, Recorded, compatible),
            Err("Ambiguous local database installations")
        );
    }
}

#[test]
fn only_two_verified_vacant_locations_allow_a_new_location_choice() {
    assert_eq!(
        windows_database_location(Vacant, Vacant, true),
        Ok(Original)
    );
    assert_eq!(
        windows_database_location(Vacant, Vacant, false),
        Ok(Fallback)
    );
}
