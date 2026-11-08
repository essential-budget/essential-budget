use super::*;

#[test]
fn linux_native_failures_never_masquerade_as_absent_credentials() {
    for (domain, code, expected) in [
        (21, 2, LocalSecretFailure::InteractionRequired),
        (21, 4, LocalSecretFailure::AlreadyExists),
        (21, 3, LocalSecretFailure::Unavailable),
        (21, 14, LocalSecretFailure::Unavailable),
        (42, 14, LocalSecretFailure::Denied),
        (42, 19, LocalSecretFailure::Denied),
        (42, 1, LocalSecretFailure::Unavailable),
        (42, 2, LocalSecretFailure::Unavailable),
        (63, 9, LocalSecretFailure::Denied),
        (63, 10, LocalSecretFailure::Denied),
        (63, 4, LocalSecretFailure::Unavailable),
        (63, 19, LocalSecretFailure::Unavailable),
        (84, 2, LocalSecretFailure::Unavailable),
        (84, 14, LocalSecretFailure::Unavailable),
    ] {
        assert_eq!(linux_secret_failure(domain, code, 21, 42, 63), expected);
    }
}

#[test]
fn scopes_keys_to_a_canonical_non_nil_installation_and_distinct_purposes() {
    let id = "019eea3b-04f0-7000-8000-000000000001";
    assert_eq!(
        database_secret_account(id, DatabaseSecretPurpose::Supervisor),
        Ok(format!("v1/{id}/supervisor"))
    );
    assert_eq!(
        database_secret_account(id, DatabaseSecretPurpose::Application),
        Ok(format!("v1/{id}/application"))
    );
    for invalid in [
        "",
        "invalid",
        "00000000-0000-0000-0000-000000000000",
        "019EEA3B-04F0-7000-8000-000000000001",
        "019eea3b04f070008000000000000001",
        "{019eea3b-04f0-7000-8000-000000000001}",
        "019eea3b-04f0-7000-8000-000000000001/other",
    ] {
        assert_eq!(
            database_secret_account(invalid, DatabaseSecretPurpose::Supervisor),
            Err(LocalSecretFailure::InvalidScope)
        );
    }
}

#[test]
fn preserves_all_entropy_bytes_in_fixed_lowercase_hex() {
    assert_eq!(database_secret_bytes(&[0; 32]), [b'0'; 64]);
    assert_eq!(database_secret_bytes(&[255; 32]), [b'f'; 64]);
    let input = std::array::from_fn(|index| u8::try_from(index).unwrap());
    assert_eq!(
        &database_secret_bytes(&input),
        b"000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    );
}

#[test]
fn refuses_malformed_stored_credentials_before_client_use() {
    assert_eq!(
        validate_database_secret(
            b"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        ),
        Ok(())
    );
    for invalid in [
        vec![],
        vec![b'a'; 63],
        vec![b'a'; 65],
        vec![0; 64],
        vec![b'g'; 64],
        vec![b'A'; 64],
        vec![0xff; 64],
    ] {
        assert_eq!(
            validate_database_secret(&invalid),
            Err(LocalSecretFailure::InvalidValue)
        );
    }
}

#[test]
fn keeps_missing_conflict_interaction_denial_and_unknown_failures_distinct() {
    for (code, expected) in [
        (-25300, LocalSecretFailure::Missing),
        (-25299, LocalSecretFailure::AlreadyExists),
        (-25308, LocalSecretFailure::InteractionRequired),
        (-128, LocalSecretFailure::Denied),
        (-25293, LocalSecretFailure::Denied),
        (-25291, LocalSecretFailure::Unavailable),
        (42, LocalSecretFailure::Unavailable),
    ] {
        assert_eq!(macos_secret_failure(code), expected);
    }
}

#[test]
fn owned_credentials_preserve_exact_bytes_and_one_terminator_without_accepting_bad_input() {
    let bytes = b"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    let secret = DatabaseSecret::from_stored(bytes.to_vec()).unwrap();
    assert_eq!(secret.as_c_str().to_bytes(), bytes);
    assert_eq!(secret.as_c_str().to_bytes_with_nul().len(), 65);
    assert_eq!(secret.as_c_str().to_bytes_with_nul().last(), Some(&0));
    for invalid in [
        vec![],
        vec![0; 64],
        vec![0xff; 64],
        vec![b'A'; 64],
        vec![b'a'; 65],
    ] {
        assert!(matches!(
            DatabaseSecret::from_stored(invalid),
            Err(LocalSecretFailure::InvalidValue)
        ));
    }
}

#[test]
fn windows_targets_preserve_canonical_scope_and_one_native_terminator() {
    let id = "019eea3b-04f0-7000-8000-000000000001";
    for (purpose, name) in [
        (DatabaseSecretPurpose::Supervisor, "supervisor"),
        (DatabaseSecretPurpose::Application, "application"),
    ] {
        let target = windows_database_secret_target(id, purpose).unwrap();
        let expected = format!("org.essentialbudget.desktop.local-postgres/v1/{id}/{name}\0");
        assert_eq!(target, expected.encode_utf16().collect::<Vec<_>>());
    }
    assert_eq!(
        windows_database_secret_target("invalid", DatabaseSecretPurpose::Supervisor),
        Err(LocalSecretFailure::InvalidScope)
    );
}

#[test]
fn windows_login_or_unexpected_errors_never_look_like_missing_credentials() {
    for (code, expected) in [
        (1168, LocalSecretFailure::Missing),
        (5, LocalSecretFailure::Denied),
        (1312, LocalSecretFailure::Unavailable),
        (0, LocalSecretFailure::Unavailable),
        (87, LocalSecretFailure::Unavailable),
    ] {
        assert_eq!(windows_secret_failure(code), expected);
    }
}
