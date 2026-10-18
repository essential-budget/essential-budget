use super::*;
use essential_budget_native::{resource_plan, POSTGRES_RESOURCE_POLICY};
use serde_json::json;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

struct Fixture {
    root: PathBuf,
    plan: ResourcePlan,
    digest: String,
}
impl Fixture {
    fn new() -> Self {
        static SEQUENCE: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "essential-budget-resources-{}-{}",
            std::process::id(),
            SEQUENCE.fetch_add(1, Ordering::SeqCst),
        ));
        fs::create_dir(&root).unwrap();
        let plan = resource_plan(POSTGRES_RESOURCE_POLICY, "aarch64-apple-darwin").unwrap();
        for directory in &plan.directories {
            fs::create_dir_all(root.join(directory)).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(root.join(directory), fs::Permissions::from_mode(0o755))
                    .unwrap();
            }
        }
        for name in &plan.paths {
            fs::write(root.join(name), b"synthetic").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = if name.starts_with("bin/") {
                    0o755
                } else {
                    0o644
                };
                fs::set_permissions(root.join(name), fs::Permissions::from_mode(mode)).unwrap();
            }
        }
        let payload = json!({"format":1,"postgresVersion":plan.version,"target":plan.target,
            "sourceSha256":plan.source_sha256,"files":plan.paths.iter().map(|name|json!({
                "path":name,"bytes":9,"sha256":format!("{:x}",Sha256::digest(b"synthetic"))
            })).collect::<Vec<_>>()})
        .to_string();
        fs::write(root.join("manifest.json"), &payload).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(
                root.join("manifest.json"),
                fs::Permissions::from_mode(0o644),
            )
            .unwrap();
        }
        Self {
            root,
            plan,
            digest: format!("{:x}", Sha256::digest(payload.as_bytes())),
        }
    }
    fn verify(&self) -> Result<VerifiedResources, &'static str> {
        verify_bundle(&self.root, &self.plan, &self.digest)
    }
    fn refused(&self) {
        assert_eq!(self.verify().err(), Some(INVALID));
    }
}

#[cfg(unix)]
#[test]
fn refuses_missing_execute_bits_and_other_user_write_permissions() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new();
    let tool = fixture.root.join("bin/postgres");
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o644)).unwrap();
    fixture.refused();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o777)).unwrap();
    fixture.refused();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
    fs::set_permissions(
        fixture.root.join("share"),
        fs::Permissions::from_mode(0o777),
    )
    .unwrap();
    fixture.refused();
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.root).unwrap();
    }
}

#[test]
fn verifies_complete_tree_and_detects_same_length_tampering_and_wrong_trust_anchor() {
    let fixture = Fixture::new();
    let result = fixture.verify().unwrap();
    assert_eq!(result.files, 698);
    assert_eq!(result.bytes, 698 * 9);
    assert_eq!(
        verify_bundle(&fixture.root, &fixture.plan, &"0".repeat(64)).err(),
        Some(INVALID)
    );
    fs::write(fixture.root.join("bin/postgres"), b"different").unwrap();
    fixture.refused();
    fs::write(fixture.root.join("bin/postgres"), b"short").unwrap();
    fixture.refused();
    fs::write(fixture.root.join("bin/postgres"), b"synthetic").unwrap();
    assert!(fixture.verify().is_ok());
}

#[test]
fn rejects_extra_missing_and_non_file_resources_without_traversing_unknown_directories() {
    let fixture = Fixture::new();
    let extra = fixture.root.join("unexpected");
    fs::write(&extra, b"extra").unwrap();
    fixture.refused();
    fs::remove_file(&extra).unwrap();
    fs::create_dir_all(extra.join("deep/nested")).unwrap();
    fixture.refused();
    fs::remove_dir_all(&extra).unwrap();
    let tool = fixture.root.join("bin/postgres");
    fs::remove_file(&tool).unwrap();
    fixture.refused();
    fs::create_dir(&tool).unwrap();
    fixture.refused();
    fs::remove_dir(&tool).unwrap();
    fs::write(&tool, b"synthetic").unwrap();
    fs::remove_dir_all(fixture.root.join("bin")).unwrap();
    fs::write(fixture.root.join("bin"), b"not a directory").unwrap();
    fixture.refused();
}

#[test]
fn refuses_changed_malformed_and_oversized_manifests_even_with_a_matching_digest() {
    let mut fixture = Fixture::new();
    let path = fixture.root.join("manifest.json");
    for payload in [b"{}".to_vec(), vec![255], vec![b' '; 2 * 1024 * 1024 + 1]] {
        fs::write(&path, &payload).unwrap();
        fixture.refused();
        fixture.digest = format!("{:x}", Sha256::digest(&payload));
        fixture.refused();
    }
    fs::remove_file(&path).unwrap();
    fixture.refused();
}

#[cfg(unix)]
#[test]
fn rejects_symbolic_links_hard_links_and_fifo_files_without_blocking() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let tool = fixture.root.join("bin/postgres");
    fs::remove_file(&tool).unwrap();
    symlink("../COPYRIGHT", &tool).unwrap();
    fixture.refused();
    fs::remove_file(&tool).unwrap();
    fs::hard_link(fixture.root.join("COPYRIGHT"), &tool).unwrap();
    fixture.refused();
    fs::remove_file(&tool).unwrap();
    assert!(std::process::Command::new("mkfifo")
        .arg(&tool)
        .status()
        .unwrap()
        .success());
    fixture.refused();
    fs::remove_file(&tool).unwrap();
    fs::write(&tool, b"synthetic").unwrap();
    fs::remove_dir_all(fixture.root.join("bin")).unwrap();
    symlink("share", fixture.root.join("bin")).unwrap();
    fixture.refused();
}
