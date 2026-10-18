use super::*;
use serde_json::json;

const TARGET: &str = "aarch64-apple-darwin";
const HASH: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

fn policy() -> Value {
    serde_json::from_str(POSTGRES_RESOURCE_POLICY).unwrap()
}
fn plan() -> ResourcePlan {
    resource_plan(POSTGRES_RESOURCE_POLICY, TARGET).unwrap()
}
fn manifest() -> Value {
    let plan = plan();
    json!({"format":1,"postgresVersion":plan.version,"target":plan.target,"sourceSha256":plan.source_sha256,"files":plan.paths.iter().map(|path|json!({"path":path,"bytes":1,"sha256":HASH})).collect::<Vec<_>>()})
}
fn refuse_policy(value: Value, target: &str) {
    assert_eq!(
        resource_plan(&value.to_string(), target).err(),
        Some(INVALID)
    );
}
fn refuse_manifest(value: Value) {
    assert_eq!(
        resource_manifest(&value.to_string(), &plan()).err(),
        Some(INVALID)
    );
}

#[test]
fn selects_complete_pinned_resources_for_all_five_supported_targets() {
    for (target, platform, count) in [
        (TARGET, "macos", 699),
        ("x86_64-apple-darwin", "macos", 699),
        ("aarch64-unknown-linux-gnu", "linux", 699),
        ("x86_64-unknown-linux-gnu", "linux", 699),
        ("x86_64-pc-windows-msvc", "windows", 711),
    ] {
        let plan = resource_plan(POSTGRES_RESOURCE_POLICY, target).unwrap();
        assert_eq!(plan.platform, platform);
        assert_eq!(plan.target, target);
        assert_eq!(plan.version, "17.11");
        assert_eq!(plan.paths.len(), count);
        assert!(plan.directories.contains(""));
        assert!(plan.directories.contains("bin"));
        assert!(!plan.directories.contains("unexpected"));
        let (program, share, notice, origin) = if platform == "windows" {
            (
                "bin/postgres.exe",
                "share/timezone/UTC",
                "server_license.txt",
                "https://get.enterprisedb.com/",
            )
        } else {
            (
                "bin/postgres",
                "share/postgresql/timezone/UTC",
                "COPYRIGHT",
                "https://ftp.postgresql.org/",
            )
        };
        assert!(plan.paths.contains(program));
        assert!(plan.paths.contains(share));
        assert!(plan.paths.contains(notice));
        assert_eq!(
            plan.paths.contains("THIRD-PARTY-NOTICES"),
            platform != "windows"
        );
        assert!(plan.source_url.starts_with(origin));
        assert!(plan
            .paths
            .iter()
            .any(|path| path.ends_with("pg_trgm.control")));
        assert!(!plan
            .paths
            .iter()
            .any(|path| path.contains("pg_config") || path.contains("pgbench")));
    }
}

#[test]
fn rejects_unrecognized_targets_policy_versions_and_field_shapes() {
    for source in ["{", "null", "[]", "{}"] {
        assert_eq!(resource_plan(source, TARGET).err(), Some(INVALID));
    }
    for target in ["", "wasm32-unknown-unknown", "aarch64-pc-windows-msvc"] {
        assert_eq!(
            resource_plan(POSTGRES_RESOURCE_POLICY, target).err(),
            Some(INVALID)
        );
    }
    for (field, value) in [
        ("format", json!(2)),
        ("extra", Value::Null),
        ("postgresVersion", Value::Null),
        ("postgresVersion", json!("18.1")),
        ("postgresVersion", json!("17.x")),
        ("postgresVersion", json!("17.65536")),
        ("postgresVersion", json!("17.01")),
        ("archives", json!({})),
        ("platforms", json!({})),
    ] {
        let mut changed = policy();
        changed[field] = value;
        refuse_policy(changed, TARGET);
    }
    for (field, value) in [
        ("targets", json!(["foreign"])),
        ("targets", json!([])),
        ("targets", json!(false)),
        ("targets", json!([5])),
        ("targets", json!(vec![TARGET; 4097])),
        ("archive", json!("windows")),
        ("shareDirectory", json!("share")),
        ("extra", json!(true)),
    ] {
        let mut changed = policy();
        changed["platforms"]["macos"][field] = value;
        refuse_policy(changed, TARGET);
    }
    let raw = POSTGRES_RESOURCE_POLICY.to_owned()
        + &" ".repeat(MAX_MANIFEST_BYTES - POSTGRES_RESOURCE_POLICY.len());
    assert!(resource_plan(&raw, TARGET).is_ok());
    assert_eq!(resource_plan(&(raw + " "), TARGET).err(), Some(INVALID));
}

#[test]
fn validates_exact_public_archive_origins_and_canonical_pins() {
    for (field, value) in [
        ("url", Value::Null),
        ("sha256", Value::Null),
        ("sha256", json!("a")),
        ("sha256", json!("G".repeat(64))),
        ("extra", json!(true)),
        ("url", json!("https://example.invalid/source.tar.bz2")),
        (
            "url",
            json!("https://ftp.postgresql.org/pub/source/v17.11/postgresql-17.11.tar.bz2?extra=1"),
        ),
    ] {
        let mut changed = policy();
        changed["archives"]["source"][field] = value;
        refuse_policy(changed, TARGET);
    }
    let target = "x86_64-pc-windows-msvc";
    let mut urls=vec!["https://example.invalid/source.zip".to_owned(),"https://get.enterprisedb.com/postgresql/postgresql-17.11-5-windows-x64-binaries.zip#fragment".to_owned(),"https://get.enterprisedb.com/postgresql/postgresql-17.11-5-windows-arm64-binaries.zip".to_owned()];
    urls.extend(["0","01","65536","x"].map(|build|format!("https://get.enterprisedb.com/postgresql/postgresql-17.11-{build}-windows-x64-binaries.zip")));
    for url in urls {
        let mut changed = policy();
        changed["archives"]["windows"]["url"] = json!(url);
        refuse_policy(changed, target);
    }
}

#[test]
fn rejects_traversal_absolute_ambiguous_and_case_colliding_asset_names() {
    for field in ["nativeFiles", "notices"] {
        let mut changed = policy();
        changed["platforms"]["macos"][field] = Value::Null;
        refuse_policy(changed, TARGET);
    }
    let mut changed = policy();
    changed["sharedFiles"] = Value::Null;
    refuse_policy(changed, TARGET);
    let mut changed = policy();
    changed["platforms"]["macos"]["notices"] = json!(["bad:notice"]);
    refuse_policy(changed, TARGET);
    for path in [
        "",
        "/absolute",
        "../escape",
        "bin/../escape",
        "bin//file",
        "bin/./file",
        "bin\\file",
        "bin/C:file",
        "bin/with space",
        "bin/é",
        "bin/line\n",
        "bin/a\0",
    ] {
        assert!(!portable_path(path));
    }
    assert!(!portable_path("bin/"));
    assert!(portable_path("share/timezone/Etc/GMT+0"));
    assert!(portable_path(&"x".repeat(240)));
    assert!(!portable_path(&"x".repeat(241)));
    for paths in [
        json!(["other/tool"]),
        json!(["bin/../escape"]),
        json!(["bin/postgres", "bin/Postgres"]),
        json!(["bin/postgres", "bin/postgres"]),
        json!(["bin/postgres", "bin/postgres/nested"]),
    ] {
        let mut changed = policy();
        changed["platforms"]["macos"]["nativeFiles"] = paths;
        refuse_policy(changed, TARGET);
    }
    let mut changed = policy();
    changed["platforms"]["macos"]["notices"] = json!(["dir/COPYRIGHT"]);
    refuse_policy(changed, TARGET);
    let mut changed = policy();
    changed["platforms"]["macos"]["notices"] = json!(["MANIFEST.json"]);
    refuse_policy(changed, TARGET);
    let mut changed = policy();
    changed["sharedFiles"] = json!(["../outside"]);
    refuse_policy(changed, TARGET);
}

#[test]
fn accepts_only_complete_sorted_target_bound_manifests() {
    let value = manifest();
    let plan = plan();
    let files = resource_manifest(&value.to_string(), &plan).unwrap();
    assert_eq!(files.len(), 699);
    assert_eq!(files[0].path, "COPYRIGHT");
    assert_eq!(files[0].bytes, 1);
    assert_eq!(files[0].sha256, HASH);
    for raw in ["{", "null", "[]", "{}"] {
        assert_eq!(resource_manifest(raw, &plan).err(), Some(INVALID));
    }
    for (field, value) in [
        ("format", json!(2)),
        ("postgresVersion", json!("17.10")),
        ("target", json!("x86_64-apple-darwin")),
        ("sourceSha256", json!(HASH)),
        ("files", Value::Null),
        ("files", json!([])),
        ("extra", json!(true)),
    ] {
        let mut changed = manifest();
        changed[field] = value;
        refuse_manifest(changed);
    }
    for (field, value) in [
        ("path", json!("bin/../outside")),
        ("sha256", Value::Null),
        ("sha256", json!("bad")),
        ("bytes", Value::Null),
        ("bytes", json!(-1)),
        ("bytes", json!(1.5)),
        ("bytes", json!(MAX_FILE_BYTES + 1)),
        ("extra", json!(true)),
    ] {
        let mut changed = manifest();
        changed["files"][0][field] = value;
        refuse_manifest(changed);
    }
    let mut changed = manifest();
    changed["files"].as_array_mut().unwrap().swap(0, 1);
    refuse_manifest(changed);
    let mut changed = manifest();
    changed["files"][1] = changed["files"][0].clone();
    refuse_manifest(changed);
    let mut changed = manifest();
    changed["files"]
        .as_array_mut()
        .unwrap()
        .retain(|file| file["path"] != "THIRD-PARTY-NOTICES");
    refuse_manifest(changed);
    let raw = manifest().to_string();
    let exact = raw.clone() + &" ".repeat(MAX_MANIFEST_BYTES - raw.len());
    assert!(resource_manifest(&exact, &plan).is_ok());
    assert_eq!(
        resource_manifest(&(exact + " "), &plan).err(),
        Some(INVALID)
    );
}

#[test]
fn bounds_total_resource_bytes_and_verifies_each_regular_unlinked_file() {
    let mut value = manifest();
    for file in value["files"].as_array_mut().unwrap() {
        file["bytes"] = json!(0);
    }
    value["files"][0]["bytes"] = json!(MAX_FILE_BYTES);
    value["files"][1]["bytes"] = json!(MAX_FILE_BYTES);
    assert!(resource_manifest(&value.to_string(), &plan()).is_ok());
    value["files"][2]["bytes"] = json!(1);
    refuse_manifest(value);
    assert_eq!(resource_total(0, 0), Ok(0));
    assert_eq!(resource_total(MAX_TOTAL_BYTES - 1, 1), Ok(MAX_TOTAL_BYTES));
    assert_eq!(resource_total(MAX_TOTAL_BYTES, 1), Err(INVALID));
    assert_eq!(resource_total(u64::MAX, 1), Err(INVALID));
    let file = ResourceFile {
        path: "bin/postgres".to_owned(),
        bytes: 123,
        sha256: HASH.to_owned(),
    };
    assert_eq!(verify_resource_file(&file, 123, HASH, true, false), Ok(()));
    for (bytes, digest, regular, linked) in [
        (123, HASH, false, false),
        (123, HASH, true, true),
        (124, HASH, true, false),
        (123, "different", true, false),
    ] {
        assert_eq!(
            verify_resource_file(&file, bytes, digest, regular, linked),
            Err(INVALID)
        );
    }
}

#[test]
fn requires_owner_access_and_rejects_other_user_writes_or_special_bits() {
    for (mode, directory, executable) in [
        (0o644, false, false),
        (0o600, false, false),
        (0o700, true, false),
        (0o755, false, true),
        (0o555, true, true),
    ] {
        assert_eq!(resource_permissions(mode, directory, executable), Ok(()));
    }
    for (mode, directory, executable) in [
        (0o666, false, false),
        (0o620, false, false),
        (0o602, false, false),
        (0o4644, false, false),
        (0o2644, false, false),
        (0o1644, false, false),
        (0o044, false, false),
        (0o644, true, false),
        (0o644, false, true),
    ] {
        assert_eq!(
            resource_permissions(mode, directory, executable),
            Err(INVALID)
        );
    }
}
