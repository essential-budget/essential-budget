use super::*;

#[test]
fn identifies_postgresql_environment_names_without_reading_values_or_decoding_names() {
    for name in [
        b"PG".as_slice(),
        b"PGHOSTADDR",
        b"PGSERVICEFILE",
        b"PGPASSWORD",
        b"pgoptions",
        b"pGservice",
        b"PgFutureOption",
        b"PG\xff",
    ] {
        assert!(postgres_environment_name(name));
    }
    for name in [
        b"".as_slice(),
        b"P",
        b"PATH",
        b"HOME",
        b"GP",
        b"XPGHOST",
        b"\xffPG",
    ] {
        assert!(!postgres_environment_name(name));
    }
}

#[test]
fn socket_names_are_absolute_single_endpoints_with_portable_length() {
    for path in [
        b"/tmp/private".as_slice(),
        "/tmp/space ñ 数据".as_bytes(),
        &[b'/'; 80],
    ] {
        assert_eq!(local_socket_path(path), Ok(()));
    }
    for path in [
        b"".as_slice(),
        b"relative",
        b"@abstract",
        b"/tmp/a,/tmp/b",
        b"/tmp/\0",
        &[b'/'; 81],
    ] {
        assert_eq!(local_socket_path(path), Err("Invalid local socket"));
    }
}
