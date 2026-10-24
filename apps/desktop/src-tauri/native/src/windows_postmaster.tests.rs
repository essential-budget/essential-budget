use super::{
    windows_postmaster_observation, windows_postmaster_signal_argument,
    WindowsPostmasterObservation, WindowsPostmasterRecord,
};
use crate::local_supervisor::PostmasterPhase;

const RECORD: &[u8] = b"314\nQ:/Budget/data\n1792800000\n49152\n\n127.0.0.1\n\nready   \n";
const INVALID: &str = "Invalid local database process state";

#[test]
fn supported_signal_identifiers_have_canonical_signed_decimal_arguments() {
    for (pid, argument) in [(2, "2"), (314, "314"), (i32::MAX as u32, "2147483647")] {
        assert_eq!(windows_postmaster_signal_argument(pid), Ok(argument.into()));
    }
}

#[test]
fn reserved_and_overflowing_signal_identifiers_are_refused() {
    for pid in [0, 1, i32::MAX as u32 + 1, u32::MAX] {
        assert_eq!(windows_postmaster_signal_argument(pid), Err(INVALID));
    }
}

fn field(index: usize, value: &[u8]) -> Vec<u8> {
    let mut fields: Vec<_> = RECORD.split(|byte| *byte == b'\n').collect();
    fields[index] = value;
    fields.join(&b'\n')
}

#[test]
fn complete_primary_observation_preserves_all_identity_inputs() {
    assert_eq!(
        windows_postmaster_observation(RECORD),
        Ok(WindowsPostmasterRecord::Complete(
            WindowsPostmasterObservation {
                pid: 314,
                data_directory: r"Q:\Budget\data".into(),
                started_at: 1792800000,
                port: 49152,
                phase: PostmasterPhase::Ready,
            }
        ))
    );
}

#[test]
fn every_partial_write_is_incomplete_and_cannot_supply_a_process() {
    for size in 0..RECORD.len() {
        assert_eq!(
            windows_postmaster_observation(&RECORD[..size]),
            Ok(WindowsPostmasterRecord::Incomplete),
            "prefix {size}"
        );
    }
    // Later fields may be filled before earlier ones. A complete-looking but
    // unfilled layout must still never supply a usable process observation.
    for index in [0, 1, 2, 3, 5, 7] {
        assert_eq!(
            windows_postmaster_observation(&field(index, b"")),
            Err(INVALID)
        );
    }
}

#[test]
fn supported_statuses_are_exact_and_do_not_admit_a_standby() {
    for (status, phase) in [
        (b"starting".as_slice(), PostmasterPhase::Starting),
        (b"ready   ".as_slice(), PostmasterPhase::Ready),
        (b"stopping".as_slice(), PostmasterPhase::Stopping),
    ] {
        let Ok(WindowsPostmasterRecord::Complete(observed)) =
            windows_postmaster_observation(&field(7, status))
        else {
            panic!("Supported status refused");
        };
        assert_eq!(observed.phase, phase);
    }
    for status in [b"standby ".as_slice(), b"ready", b"ready    ", b"unknown"] {
        assert_eq!(
            windows_postmaster_observation(&field(7, status)),
            Err(INVALID)
        );
    }
}

#[test]
fn canonical_numeric_bounds_match_supported_native_signaling_and_ports() {
    for (index, low, high) in [
        (0, "2", "2147483647"),
        (2, "1", "9223372036854775807"),
        (3, "1", "65535"),
    ] {
        for value in [low, high] {
            assert!(matches!(
                windows_postmaster_observation(&field(index, value.as_bytes())),
                Ok(WindowsPostmasterRecord::Complete(_))
            ));
        }
    }
    for (index, value) in [
        (0, "1"),
        (0, "2147483648"),
        (2, "0"),
        (2, "9223372036854775808"),
        (3, "0"),
        (3, "65536"),
    ] {
        assert_eq!(
            windows_postmaster_observation(&field(index, value.as_bytes())),
            Err(INVALID)
        );
    }
    for index in [0, 2, 3] {
        for value in [
            b"-1".as_slice(),
            b"+314",
            b"0314",
            b"314 ",
            b"1.0",
            b"18446744073709551616",
            &[0xff],
        ] {
            assert_eq!(
                windows_postmaster_observation(&field(index, value)),
                Err(INVALID)
            );
        }
    }
}

#[test]
fn data_path_validation_accepts_native_spellings_without_choosing_a_location() {
    for path in [
        r"Q:\Budget\data",
        "Q:/complete ñ 数据/data",
        r"\\?\Q:\Budget\data",
    ] {
        assert!(matches!(
            windows_postmaster_observation(&field(1, path.as_bytes())),
            Ok(WindowsPostmasterRecord::Complete(_))
        ));
    }
    for path in [
        b"relative".as_slice(),
        b"Q:relative",
        b"//server/share",
        b"Q:/Budget/../data",
        b"Q:/Budget/NUL",
        &[0xff],
    ] {
        assert_eq!(
            windows_postmaster_observation(&field(1, path)),
            Err(INVALID)
        );
    }
}

#[test]
fn foreign_listener_socket_and_shared_memory_fields_are_refused() {
    for (index, value) in [
        (4, b"Q:/socket".as_slice()),
        (5, b"*"),
        (5, b"0.0.0.0"),
        (5, b"::1"),
        (6, b"123 456"),
        (8, b"extra"),
    ] {
        assert_eq!(
            windows_postmaster_observation(&field(index, value)),
            Err(INVALID)
        );
    }
    let mut extra = RECORD.to_vec();
    extra.push(b'\n');
    assert_eq!(windows_postmaster_observation(&extra), Err(INVALID));
}

#[test]
fn bounded_work_and_binary_record_shape_are_enforced_even_during_publication() {
    assert_eq!(
        windows_postmaster_observation(&vec![b'x'; 16384]),
        Ok(WindowsPostmasterRecord::Incomplete)
    );
    assert_eq!(
        windows_postmaster_observation(&vec![b'x'; 16385]),
        Err(INVALID)
    );
    for bytes in [b"314\0".as_slice(), b"314\r\n", b"\0", b"\r"] {
        assert_eq!(windows_postmaster_observation(bytes), Err(INVALID));
    }
}

#[test]
fn already_terminated_invalid_fields_are_errors_during_publication() {
    for bytes in [
        b"invalid\n".as_slice(),
        b"1\n",
        b"314\nrelative\n",
        b"314\nQ:/Budget/data\nbad-time\n",
        b"314\nQ:/Budget/data\n1792800000\n65536\n",
        b"314\nQ:/Budget/data\n1792800000\n49152\n\n*\n",
    ] {
        assert_eq!(windows_postmaster_observation(bytes), Err(INVALID));
    }
    for bytes in [
        b"314\nQ:/Budget/data\n1792800000\n\n\n127.0.0.1\n\n".as_slice(),
        b"314\nQ:/Budget/data\n1792800000\n49152\n\n\n\n",
    ] {
        assert_eq!(
            windows_postmaster_observation(bytes),
            Ok(WindowsPostmasterRecord::Incomplete)
        );
    }
}
