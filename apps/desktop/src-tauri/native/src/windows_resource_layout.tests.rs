use super::*;
use crate::resources::{resource_plan, POSTGRES_RESOURCE_POLICY};
const ACCOUNT: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DIGEST: &str = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
const STAGE: &str = "12345678-1234-4234-8234-123456789abc";

#[test]
fn fixed_resources_are_siblings_of_the_database_and_stable_by_digest() {
    let plan = resource_plan(POSTGRES_RESOURCE_POLICY, "x86_64-pc-windows-msvc").unwrap();
    let installation = windows_fallback_installation(r"Q:\ProgramData", ACCOUNT).unwrap();
    let layout = windows_resource_layout(&installation, DIGEST, STAGE, &plan).unwrap();
    let parent = installation.strip_suffix(r"\database").unwrap();
    assert_eq!(layout.generation, format!("{parent}\\pg-{DIGEST}"));
    assert_eq!(layout.staging, format!("{parent}\\resource-stage-{STAGE}"));
    assert_eq!(layout.journal, format!("{parent}\\resource-stage.json"));
    assert_eq!(
        windows_resource_layout(&format!(r"\\?\{installation}"), DIGEST, STAGE, &plan).unwrap(),
        layout
    );
    let other = windows_resource_layout(
        &installation,
        &"0".repeat(64),
        "aaaaaaaa-1234-4234-8234-123456789abc",
        &plan,
    )
    .unwrap();
    assert_ne!(other.generation, layout.generation);
    assert_ne!(other.staging, layout.staging);
    assert_eq!(other.journal, layout.journal);
    assert_eq!(plan.paths.len(), 711);
    for root in [&layout.generation, &layout.staging] {
        assert!(root.is_ascii());
        assert!(plan
            .paths
            .iter()
            .all(|path| root.len() + 1 + path.len() <= 240));
    }
}

#[test]
fn malformed_installations_and_noncanonical_identities_are_refused() {
    let plan = resource_plan(POSTGRES_RESOURCE_POLICY, "x86_64-pc-windows-msvc").unwrap();
    for path in [
        "relative",
        r"Q:database",
        r"Q:\database",
        r"Q:\Wrong\database",
        r"Q:\eb-wrong\database",
        r"Q:\ProgramData\eb-wrong\database",
    ] {
        assert_eq!(
            windows_resource_layout(path, DIGEST, STAGE, &plan),
            Err(INVALID)
        );
    }
    let installation = windows_fallback_installation(r"Q:\ProgramData", ACCOUNT).unwrap();
    for path in [
        format!(r"\\?\\\?\{installation}"),
        installation.replace("database", "data"),
        installation.replace("ProgramData", "Données"),
        installation.replace("ProgramData", "x".repeat(41).as_str()),
    ] {
        assert_eq!(
            windows_resource_layout(&path, DIGEST, STAGE, &plan),
            Err(INVALID)
        );
    }
    for digest in [
        "".into(),
        "a".repeat(63),
        "a".repeat(65),
        "g".repeat(64),
        "A".repeat(64),
        "é".repeat(32),
    ] {
        assert_eq!(
            windows_resource_layout(&installation, &digest, STAGE, &plan),
            Err(INVALID)
        );
    }
    for stage in [
        "",
        "invalid",
        "00000000-0000-0000-0000-000000000000",
        "12345678123442348234123456789abc",
        "12345678-1234-4234-8234-123456789ABC",
    ] {
        assert_eq!(
            windows_resource_layout(&installation, DIGEST, stage, &plan),
            Err(INVALID)
        );
    }
}

#[test]
fn only_windows_plans_and_complete_paths_with_headroom_are_accepted() {
    let installation = windows_fallback_installation(r"Q:\ProgramData", ACCOUNT).unwrap();
    let mut plan = resource_plan(POSTGRES_RESOURCE_POLICY, "aarch64-apple-darwin").unwrap();
    assert_eq!(
        windows_resource_layout(&installation, DIGEST, STAGE, &plan),
        Err(INVALID)
    );
    plan.platform = "windows".into();
    assert_eq!(
        windows_resource_layout(&installation, DIGEST, STAGE, &plan),
        Err(INVALID)
    );
    let mut plan = resource_plan(POSTGRES_RESOURCE_POLICY, "x86_64-pc-windows-msvc").unwrap();
    plan.paths.insert("a".repeat(240));
    assert_eq!(
        windows_resource_layout(&installation, DIGEST, STAGE, &plan),
        Err(INVALID)
    );
}

#[test]
fn every_complete_resource_path_and_the_manifest_keep_legacy_headroom() {
    let files = BTreeSet::from(["a".repeat(227)]);
    assert_eq!(paths_fit("Q:\\resources", &files), Ok(()));
    assert_eq!(
        paths_fit("Q:\\resources", &BTreeSet::from(["a".repeat(228)])),
        Err(INVALID)
    );
    assert_eq!(paths_fit(&"a".repeat(226), &BTreeSet::new()), Ok(()));
    assert_eq!(paths_fit(&"a".repeat(227), &BTreeSet::new()), Err(INVALID));
}
