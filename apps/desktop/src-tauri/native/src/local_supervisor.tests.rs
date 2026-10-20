use super::*;

#[test]
fn reads_only_complete_process_records_in_the_expected_storage_and_socket() {
    for (status, phase) in [
        ("starting", PostmasterPhase::Starting),
        ("starting ", PostmasterPhase::Starting),
        ("ready   ", PostmasterPhase::Ready),
        ("ready", PostmasterPhase::Ready),
        ("stopping", PostmasterPhase::Stopping),
    ] {
        let record = format!("123\n/data ñ\n1720000000\n5432\n/socket\n\n1 2\n{status}\n");
        assert_eq!(
            postmaster_observation(record.as_bytes(), b"/data \xc3\xb1", b"/socket"),
            Ok(PostmasterObservation { pid: 123, phase })
        );
    }
}

#[test]
fn refuses_ambiguous_foreign_partial_or_invalid_process_records() {
    let valid = "123\n/data\n1720000000\n5432\n/socket\n\n1 2\nready   \n";
    let mut records = vec![vec![], vec![0; 16385]];
    for (old, new) in [
        ("123", "0"),
        ("123", "1"),
        ("123", "-123"),
        ("123", "2147483648"),
        ("123", "invalid"),
        ("/data", "/other"),
        ("5432", "5433"),
        ("/socket", "/other"),
        ("\n\n", "\n127.0.0.1\n"),
        ("ready   ", "standby"),
        ("ready   \n", "ready   "),
        ("ready   \n", "ready   \nextra"),
        ("ready   \n", "ready   \n\n"),
    ] {
        records.push(valid.replace(old, new).into_bytes());
    }
    let mut invalid_utf8 = valid.as_bytes().to_vec();
    invalid_utf8[0] = 255;
    records.push(invalid_utf8);
    for record in records {
        assert!(postmaster_observation(&record, b"/data", b"/socket").is_err());
    }
}
