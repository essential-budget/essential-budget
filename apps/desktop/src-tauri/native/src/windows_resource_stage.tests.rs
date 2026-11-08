use super::*;

const STAGE: &str = "12345678-1234-4234-8234-123456789abc";
const DIGEST: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

#[test]
fn native_randomness_supplies_a_canonical_version_four_intent() {
    let first = WindowsResourceStage::from_random([0; 16], DIGEST).unwrap();
    assert_eq!(first.stage(), "00000000-0000-4000-8000-000000000000");
    let second = WindowsResourceStage::from_random([255; 16], DIGEST).unwrap();
    assert_eq!(second.stage(), "ffffffff-ffff-4fff-bfff-ffffffffffff");
    assert_ne!(first.stage(), second.stage());
    assert_eq!(
        WindowsResourceStage::from_random([1; 16], "wrong"),
        Err(INVALID)
    );
}

#[test]
fn canonical_intent_and_bound_identity_round_trip_without_scope_changes() {
    let reserved = WindowsResourceStage::reserve(STAGE, DIGEST).unwrap();
    assert_eq!(reserved.stage(), STAGE);
    assert_eq!(reserved.manifest_sha256(), DIGEST);
    assert_eq!(reserved.directory(), None);
    assert_eq!(
        WindowsResourceStage::parse(&reserved.encode()),
        Ok(reserved.clone())
    );
    for identity in [(0, 0, 1), (u32::MAX, u32::MAX, 0), (42, 12, 64)] {
        let bound = reserved.bind(identity).unwrap();
        assert_eq!(bound.stage(), STAGE);
        assert_eq!(bound.manifest_sha256(), DIGEST);
        assert_eq!(bound.directory(), Some(identity));
        assert_eq!(
            WindowsResourceStage::parse(&bound.encode()),
            Ok(bound.clone())
        );
        assert_eq!(bound.bind(identity), Err(INVALID));
        assert_eq!(bound.bind((42, 13, 65)), Err(INVALID));
    }
    assert_eq!(reserved.bind((42, 0, 0)), Err(INVALID));
    assert_eq!(reserved.directory(), None);
}

#[test]
fn malformed_or_noncanonical_reservations_are_refused() {
    for stage in [
        "",
        "invalid",
        "00000000-0000-0000-0000-000000000000",
        "12345678123442348234123456789abc",
        "12345678-1234-4234-8234-123456789ABC",
    ] {
        assert_eq!(WindowsResourceStage::reserve(stage, DIGEST), Err(INVALID));
    }
    for digest in [
        "".to_owned(),
        "a".repeat(63),
        "g".repeat(64),
        "A".repeat(64),
    ] {
        assert_eq!(WindowsResourceStage::reserve(STAGE, &digest), Err(INVALID));
    }
}

#[test]
fn untrusted_records_require_exact_fields_types_and_bounded_native_numbers() {
    let reserved = WindowsResourceStage::reserve(STAGE, DIGEST).unwrap();
    let base: Value = serde_json::from_slice(&reserved.encode()).unwrap();
    for payload in [
        vec![],
        b"[".to_vec(),
        b"[]".to_vec(),
        b"null".to_vec(),
        vec![b' '; MAX_RESOURCE_STAGE_BYTES + 1],
    ] {
        assert_eq!(WindowsResourceStage::parse(&payload), Err(INVALID));
    }
    for key in ["format", "stage", "manifestSha256", "directory"] {
        let mut missing = base.clone();
        missing.as_object_mut().unwrap().remove(key);
        assert_eq!(
            WindowsResourceStage::parse(missing.to_string().as_bytes()),
            Err(INVALID)
        );
        missing["unexpected"] = Value::Null;
        assert_eq!(
            WindowsResourceStage::parse(missing.to_string().as_bytes()),
            Err(INVALID)
        );
    }
    for (key, value) in [
        ("format", json!(2)),
        ("format", json!("1")),
        ("stage", Value::Null),
        ("stage", json!("invalid")),
        ("manifestSha256", json!(42)),
        ("manifestSha256", json!("wrong")),
        ("directory", json!(false)),
        ("directory", json!([])),
        ("directory", json!([1, 2])),
        ("directory", json!([1, 2, 3, 4])),
        ("directory", json!([1, 0, 0])),
        ("directory", json!(["1", 2, 3])),
        ("directory", json!([1, -1, 3])),
        ("directory", json!([1, 2, 4294967296_u64])),
        ("directory", json!([1.5, 2, 3])),
    ] {
        let mut changed = base.clone();
        changed[key] = value;
        assert_eq!(
            WindowsResourceStage::parse(changed.to_string().as_bytes()),
            Err(INVALID)
        );
    }
    let mut extra = base;
    extra["authority"] = json!("database");
    assert_eq!(
        WindowsResourceStage::parse(extra.to_string().as_bytes()),
        Err(INVALID)
    );
}

#[test]
fn duplicate_keys_whitespace_and_alternate_encodings_are_refused() {
    let text = String::from_utf8(
        WindowsResourceStage::reserve(STAGE, DIGEST)
            .unwrap()
            .encode(),
    )
    .unwrap();
    for payload in [
        format!("{text}\n"),
        text.replacen('{', "{\"format\":1,", 1),
        text.replace("\"format\":1", "\"format\":1.0"),
        text.replace("\"stage\"", "\"sta\\u0067e\""),
    ] {
        assert_eq!(
            WindowsResourceStage::parse(payload.as_bytes()),
            Err(INVALID)
        );
    }
}
