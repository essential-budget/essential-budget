use super::validate_marker;

#[test]
fn accepts_the_exact_fixture_marker() {
    assert_eq!(validate_marker("essential-budget-native-probe-v1"), Ok(()));
}

#[test]
fn rejects_absent_foreign_and_ambiguous_markers() {
    for marker in ["", "production", "essential-budget-native-probe-v1\n"] {
        assert_eq!(
            validate_marker(marker),
            Err("Missing disposable native-probe marker")
        );
    }
}
