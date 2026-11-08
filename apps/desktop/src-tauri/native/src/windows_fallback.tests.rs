use super::*;

const ACCOUNT: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

#[test]
fn fixed_layout_is_stable_local_ascii_and_account_specific() {
    let expected = r"Q:\ProgramData\eb-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\database";
    assert_eq!(
        windows_fallback_installation(r"Q:\ProgramData", ACCOUNT),
        Ok(expected.into())
    );
    assert_eq!(
        windows_fallback_installation(r"\\?\Q:\ProgramData", ACCOUNT),
        Ok(expected.into())
    );
    assert!(windows_fallback_installation(r"q:\Common Data_2.0\Sub-dir", ACCOUNT).is_ok());
    assert_ne!(
        windows_fallback_installation(r"Q:\ProgramData", ACCOUNT).unwrap(),
        windows_fallback_installation(r"Q:\ProgramData", &"f".repeat(64)).unwrap()
    );
}

#[test]
fn invalid_namespaces_and_unsafe_os_locations_are_refused() {
    for namespace in [
        "".into(),
        "a".repeat(63),
        "a".repeat(65),
        "g".repeat(64),
        "A".repeat(64),
        "é".repeat(32),
    ] {
        assert_eq!(
            windows_fallback_installation(r"Q:\ProgramData", &namespace),
            Err(INVALID)
        );
    }
    for parent in [
        "",
        "relative",
        "Q:",
        r"\\?\Q:",
        r"Q:\",
        r"\\server\share",
        r"\\.\Q:\Data",
        r"Q:\Data\..",
        r"Q:\Data\NUL",
        r"Q:\Data.",
        r"Q:\Data\",
        r"Q:\Données",
        r"Q:\Data%PATH%",
        r"Q:\Data!",
        r"Q:\Data&more",
        r"Q:\Data^",
        r"Q:\Data(2)",
        r"Q:\Data'",
        r"Q:\Data`",
    ] {
        assert_eq!(
            windows_fallback_installation(parent, ACCOUNT),
            Err(INVALID),
            "{parent}"
        );
    }
}

#[test]
fn installation_length_reserves_legacy_path_headroom() {
    let accepted =
        windows_fallback_installation(&format!("Q:\\{}", "a".repeat(40)), ACCOUNT).unwrap();
    assert_eq!(accepted.len(), 120);
    assert_eq!(
        windows_fallback_installation(&format!("Q:\\{}", "a".repeat(41)), ACCOUNT),
        Err(INVALID)
    );
}

#[test]
fn only_the_exact_known_ancestor_receives_the_fallback_role() {
    use WindowsStorageEntry::*;
    let entries =
        windows_fallback_storage_paths(r"Q:\ProgramData\account\database", r"\\?\q:\programdata")
            .unwrap();
    assert_eq!(
        entries,
        vec![
            (r"\\?\Q:\".into(), Ancestor),
            (r"\\?\Q:\ProgramData".into(), FallbackAncestor),
            (r"\\?\Q:\ProgramData\account".into(), Directory),
            (r"\\?\Q:\ProgramData\account\database".into(), Directory),
        ]
    );
    let entries = windows_fallback_storage_paths(
        r"Q:\ProgramData\fixture\account\database",
        r"Q:\ProgramData",
    )
    .unwrap();
    assert_eq!(
        entries.iter().map(|(_, role)| *role).collect::<Vec<_>>(),
        vec![Ancestor, FallbackAncestor, Ancestor, Directory, Directory]
    );
    for (path, common) in [
        ("relative", r"Q:\ProgramData"),
        (r"Q:\ProgramData\account\database", "relative"),
        (r"Q:\ProgramDataOther\account\database", r"Q:\ProgramData"),
        (r"Q:\ProgramData\account\database", r"R:\ProgramData"),
        (r"Q:\ProgramData\account", r"Q:\ProgramData"),
        (r"Q:\ProgramData", r"Q:\ProgramData"),
    ] {
        assert_eq!(windows_fallback_storage_paths(path, common), Err(INVALID));
    }
}
