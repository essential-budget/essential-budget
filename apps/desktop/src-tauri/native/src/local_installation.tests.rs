use super::*;

const INSTALLATION: &str = "019eea3b-04f0-7000-8000-000000000001";
const INSTANCE: &str = "019eea3b-04f0-7000-8000-000000000002";
const USER: &str = "019eea3b-04f0-7000-8000-000000000003";

#[test]
fn validates_the_committed_database_identity_response() {
    let reserved = LocalInstallation::from_random([0; 16], LocalSocketName::from_random([1; 16]));
    assert_eq!(
        reserved.installation(),
        "00000000-0000-4000-8000-000000000000"
    );
    assert_eq!(reserved.stage(), InitializationStage::Reserved);
    assert!(reserved.identity().is_none());
    assert_eq!(LocalInstallation::parse(&reserved.encode()), Ok(reserved));
    assert_eq!(
        LocalDatabaseIdentity::from_database(&format!("{INSTANCE}/{USER}")),
        LocalDatabaseIdentity::new(INSTANCE, USER)
    );
    for value in ["", "missing-separator", "/", "invalid/invalid"] {
        assert!(LocalDatabaseIdentity::from_database(value).is_err());
    }
    for user in ["", "invalid", "00000000-0000-0000-0000-000000000000", USER] {
        assert!(LocalDatabaseIdentity::from_database(&format!("{INSTANCE}/{user}/extra")).is_err());
    }
    assert!(LocalDatabaseIdentity::from_database(&format!("{INSTANCE}/invalid")).is_err());
}

fn reserved() -> LocalInstallation {
    LocalInstallation::reserve(INSTALLATION, LocalSocketName::from_random([42; 16])).unwrap()
}

fn stages() -> Vec<LocalInstallation> {
    let mut records = vec![reserved()];
    for stage in [
        InitializationStage::CredentialsReady,
        InitializationStage::ClusterInitializing,
        InitializationStage::ClusterReady,
        InitializationStage::SchemaReady,
        InitializationStage::Ready,
    ] {
        let identity = matches!(
            stage,
            InitializationStage::SchemaReady | InitializationStage::Ready
        )
        .then(|| LocalDatabaseIdentity::new(INSTANCE, USER).unwrap());
        records.push(records.last().unwrap().advance(stage, identity).unwrap());
    }
    records
}

#[test]
fn records_physical_scope_separately_from_logical_identity_and_roundtrips_each_stage() {
    let records = stages();
    for (index, record) in records.iter().enumerate() {
        assert_eq!(record.installation(), INSTALLATION);
        assert_eq!(
            record.socket().as_str(),
            "eb-pg-2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a"
        );
        assert_eq!(
            LocalInstallation::parse(&record.encode()),
            Ok(record.clone())
        );
        assert!(record.encode().len() < MAX_INSTALLATION_BYTES);
        assert_eq!(record.follows(None), index == 0);
        if index >= 4 {
            let identity = record.identity().unwrap();
            assert_eq!(identity.instance(), INSTANCE);
            assert_eq!(identity.user(), USER);
        } else {
            assert!(record.identity().is_none());
        }
        for (previous, candidate) in records.iter().enumerate() {
            assert_eq!(record.follows(Some(candidate)), index == previous + 1);
        }
    }
    assert_eq!(records[0].stage(), InitializationStage::Reserved);
    assert_eq!(records[5].stage(), InitializationStage::Ready);
}

#[test]
fn refuses_skips_rewinds_scope_changes_and_premature_or_changed_logical_identity() {
    let records = stages();
    assert!(reserved()
        .advance(InitializationStage::Ready, None)
        .is_err());
    assert!(reserved()
        .advance(
            InitializationStage::CredentialsReady,
            Some(LocalDatabaseIdentity::new(INSTANCE, USER).unwrap())
        )
        .is_err());
    assert!(records[3]
        .advance(InitializationStage::SchemaReady, None)
        .is_err());
    assert!(records[4]
        .advance(
            InitializationStage::Ready,
            Some(LocalDatabaseIdentity::new(USER, INSTANCE).unwrap())
        )
        .is_err());
    let mut other = records[1].clone();
    other.installation = USER.into();
    assert!(!other.follows(Some(&records[0])));
    other = records[1].clone();
    other.socket = LocalSocketName::from_random([43; 16]);
    assert!(!other.follows(Some(&records[0])));
    assert!(LocalInstallation::reserve("invalid", reserved().socket.clone()).is_err());
    assert!(LocalDatabaseIdentity::new("invalid", USER).is_err());
    assert!(LocalDatabaseIdentity::new(INSTANCE, "invalid").is_err());
}

#[test]
fn refuses_untrusted_metadata_structure_version_scope_stage_and_identity() {
    for bytes in [
        vec![],
        vec![0xff],
        b"[]".to_vec(),
        vec![b' '; MAX_INSTALLATION_BYTES + 1],
    ] {
        assert!(LocalInstallation::parse(&bytes).is_err());
    }
    let valid: Value = serde_json::from_slice(&reserved().encode()).unwrap();
    let mut padded = reserved().encode();
    padded.push(b' ');
    assert!(LocalInstallation::parse(&padded).is_err());
    let duplicated =
        String::from_utf8(reserved().encode())
            .unwrap()
            .replacen('{', "{\"format\":1,", 1);
    assert!(LocalInstallation::parse(duplicated.as_bytes()).is_err());
    for key in ["format", "installation", "socket", "stage", "identity"] {
        let mut value = valid.clone();
        value.as_object_mut().unwrap().remove(key);
        assert!(LocalInstallation::parse(value.to_string().as_bytes()).is_err());
        value["unknown"] = json!(null);
        assert!(LocalInstallation::parse(value.to_string().as_bytes()).is_err());
    }
    for (key, replacement) in [
        ("format", json!(2)),
        ("format", json!("1")),
        ("installation", json!(0)),
        ("installation", json!("invalid")),
        ("socket", json!(null)),
        ("socket", json!("../other")),
        ("stage", json!(false)),
        ("stage", json!("unknown")),
        ("stage", json!("ready")),
        ("identity", json!(false)),
        ("identity", json!({})),
        ("identity", json!({"instance":INSTANCE,"other":USER})),
        ("identity", json!({"other":INSTANCE,"user":USER})),
        ("identity", json!({"instance":42,"user":USER})),
        ("identity", json!({"instance":INSTANCE,"user":false})),
        ("identity", json!({"instance":"invalid","user":USER})),
        ("identity", json!({"instance":INSTANCE,"user":"invalid"})),
        ("identity", json!({"instance":INSTANCE,"user":USER})),
    ] {
        let mut value = valid.clone();
        value[key] = replacement;
        assert!(
            LocalInstallation::parse(value.to_string().as_bytes()).is_err(),
            "{key}"
        );
    }
}
