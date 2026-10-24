use super::windows_database_path_compatible;

#[test]
fn admitted_shape_preserves_spaces_and_extended_storage_spelling() {
    for path in [
        r"Q:\Budget",
        r"q:\Common Data_2.0\Sub-dir",
        r"\\?\Q:\Common Data_2.0\Sub-dir",
        r"Q:\Données",
        r"Q:\complete ñ 数据",
    ] {
        assert_eq!(windows_database_path_compatible(path), Ok(true));
    }
}

#[test]
fn conservative_path_budget_has_an_exact_boundary() {
    assert_eq!(
        windows_database_path_compatible(&format!("Q:\\{}", "a".repeat(117))),
        Ok(true)
    );
    assert_eq!(
        windows_database_path_compatible(&format!("Q:\\{}", "a".repeat(118))),
        Ok(false)
    );
    assert_eq!(
        windows_database_path_compatible(&format!("Q:\\{}a", "é".repeat(58))),
        Ok(true)
    );
    assert_eq!(
        windows_database_path_compatible(&format!("Q:\\{}aa", "é".repeat(58))),
        Ok(false)
    );
}

#[test]
fn well_formed_unqualified_names_require_fallback_or_recovery() {
    for path in [
        r"Q:\Data%PATH%",
        r"Q:\Data!",
        r"Q:\Data&more",
        r"Q:\Data^",
        r"Q:\Data(2)",
        r"Q:\Data'",
        r"Q:\Data`",
    ] {
        assert_eq!(windows_database_path_compatible(path), Ok(false), "{path}");
    }
}

#[test]
fn invalid_storage_is_an_error_and_never_a_fallback_signal() {
    for path in [
        "",
        "relative",
        r"Q:\",
        r"\\server\share",
        r"\\.\Q:\Data",
        r"Q:\Data\..",
        r"Q:\Data\NUL",
        r"Q:\Data.",
        r"Q:\Data\",
    ] {
        assert_eq!(
            windows_database_path_compatible(path),
            Err("Invalid local storage"),
            "{path}"
        );
    }
}
