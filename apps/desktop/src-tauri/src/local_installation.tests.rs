use super::*;
use crate::local_sockets::new_socket_name;
use essential_budget_native::{InitializationStage, LocalDatabaseIdentity};
use std::ffi::CString;
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{symlink, DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

const INSTALLATION: &str = "019eea3b-04f0-7000-8000-000000000001";
const INSTANCE: &str = "019eea3b-04f0-7000-8000-000000000002";
const USER: &str = "019eea3b-04f0-7000-8000-000000000003";

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "{}-state-fixture",
            new_socket_name().unwrap().as_str()
        ));
        fs::DirBuilder::new().mode(0o700).create(&path).unwrap();
        Self(path)
    }
    fn lease(&self) -> LocalStorageLock {
        LocalStorageLock::acquire(&self.0.join("budget")).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn reserved() -> LocalInstallation {
    LocalInstallation::reserve(INSTALLATION, new_socket_name().unwrap()).unwrap()
}

fn private_file(path: &Path, bytes: &[u8]) {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .unwrap();
    file.write_all(bytes).unwrap();
    file.sync_all().unwrap();
}

#[test]
fn persists_each_confirmed_stage_and_logical_identity_with_private_atomic_records() {
    let fixture = Fixture::new();
    let mut lease = fixture.lease();
    let mut record = reserved();
    assert_eq!(inspect(&lease), Ok(InstallationObservation::Vacant));
    persist(&mut lease, &record).unwrap();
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
        record = record.advance(stage, identity).unwrap();
        persist(&mut lease, &record).unwrap();
        assert_eq!(
            inspect(&lease),
            Ok(InstallationObservation::Committed(record.clone()))
        );
        assert!(!lease.directory().join("installation.pending").exists());
    }
    let path = lease.directory().join("installation.json");
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(fs::read(&path).unwrap(), record.encode());
    drop(lease);
    assert_eq!(
        inspect(&fixture.lease()),
        Ok(InstallationObservation::Committed(record))
    );
}

#[test]
fn interrupted_initial_and_next_writes_retain_their_exact_identity_after_relocking() {
    let fixture = Fixture::new();
    let lease = fixture.lease();
    let first = reserved();
    stage(&lease, &first).unwrap();
    assert!(!lease.directory().join("installation.json").exists());
    drop(lease);
    let mut lease = fixture.lease();
    assert_eq!(
        inspect(&lease),
        Ok(InstallationObservation::Interrupted {
            committed: None,
            pending: first.clone()
        })
    );
    assert_eq!(persist(&mut lease, &first), Err(INTERRUPTED));
    finish_pending(&mut lease, &first).unwrap();
    let next = first
        .advance(InitializationStage::CredentialsReady, None)
        .unwrap();
    stage(&lease, &next).unwrap();
    drop(lease);
    let mut lease = fixture.lease();
    assert_eq!(
        inspect(&lease),
        Ok(InstallationObservation::Interrupted {
            committed: Some(first.clone()),
            pending: next.clone()
        })
    );
    assert_eq!(finish_pending(&mut lease, &first), Err(INVALID));
    finish_pending(&mut lease, &next).unwrap();
    assert_eq!(
        inspect(&lease),
        Ok(InstallationObservation::Committed(next))
    );
}

#[test]
fn no_record_or_pending_reservation_can_authorize_unknown_existing_data() {
    let fixture = Fixture::new();
    let mut lease = fixture.lease();
    let record = reserved();
    let database = lease.directory().join("database");
    fs::create_dir(&database).unwrap();
    assert_eq!(inspect(&lease), Err(INVALID));
    assert_eq!(persist(&mut lease, &record), Err(INVALID));
    assert!(!lease.directory().join("installation.pending").exists());
    fs::remove_dir(&database).unwrap();
    stage(&lease, &record).unwrap();
    fs::create_dir(&database).unwrap();
    fs::write(
        database.join("financial-sentinel"),
        b"preserve synthetic data",
    )
    .unwrap();
    assert_eq!(finish_pending(&mut lease, &record), Err(INVALID));
    assert!(!lease.directory().join("installation.json").exists());
    assert_eq!(
        fs::read(database.join("financial-sentinel")).unwrap(),
        b"preserve synthetic data"
    );
}

#[test]
fn rejects_partial_oversized_noncanonical_or_foreign_pending_records_without_cleanup() {
    let fixture = Fixture::new();
    let mut lease = fixture.lease();
    let first = reserved();
    persist(&mut lease, &first).unwrap();
    let pending = lease.directory().join("installation.pending");
    let other = reserved()
        .advance(InitializationStage::CredentialsReady, None)
        .unwrap();
    for bytes in [
        b"{\"format\":".to_vec(),
        vec![b' '; MAX_INSTALLATION_BYTES + 1],
        first.encode(),
        other.encode(),
    ] {
        private_file(&pending, &bytes);
        assert!(inspect(&lease).is_err());
        assert!(finish_pending(&mut lease, &first).is_err());
        assert_eq!(fs::read(&pending).unwrap(), bytes);
        assert_eq!(
            fs::read(lease.directory().join("installation.json")).unwrap(),
            first.encode()
        );
        fs::remove_file(&pending).unwrap();
    }
}

#[test]
fn refuses_links_shared_inodes_fifos_and_exposed_metadata_without_modifying_them() {
    let fixture = Fixture::new();
    let mut lease = fixture.lease();
    let record = reserved();
    let pending = lease.directory().join("installation.pending");
    let unrelated = fixture.0.join("unrelated");
    private_file(&unrelated, &record.encode());
    symlink(&unrelated, &pending).unwrap();
    assert!(inspect(&lease).is_err());
    assert!(persist(&mut lease, &record).is_err());
    fs::remove_file(&pending).unwrap();
    fs::hard_link(&unrelated, &pending).unwrap();
    assert!(inspect(&lease).is_err());
    fs::remove_file(&pending).unwrap();
    private_file(&pending, &record.encode());
    fs::set_permissions(&pending, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(inspect(&lease).is_err());
    assert_eq!(
        fs::metadata(&pending).unwrap().permissions().mode() & 0o777,
        0o644
    );
    fs::remove_file(&pending).unwrap();
    let path = CString::new(pending.as_os_str().as_bytes()).unwrap();
    // SAFETY: this exact synthetic fixture leaf is unused and NUL terminated.
    assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
    assert!(inspect(&lease).is_err());
    assert_eq!(fs::read(&unrelated).unwrap(), record.encode());
}

#[test]
fn exclusive_initial_publication_cannot_replace_an_existing_record() {
    let fixture = Fixture::new();
    let lease = fixture.lease();
    let record = reserved();
    stage(&lease, &record).unwrap();
    let path = lease.directory().join("installation.json");
    private_file(&path, b"existing synthetic record");
    assert_ne!(rename_new(lease.directory_handle().as_raw_fd()).unwrap(), 0);
    assert_eq!(fs::read(&path).unwrap(), b"existing synthetic record");
    assert!(lease.directory().join("installation.pending").is_file());
}

#[test]
fn refuses_unobserved_completion_stale_updates_and_out_of_order_stages() {
    let fixture = Fixture::new();
    let mut lease = fixture.lease();
    let record = reserved();
    assert_eq!(finish_pending(&mut lease, &record), Err(INVALID));
    let next = record
        .advance(InitializationStage::CredentialsReady, None)
        .unwrap();
    assert_eq!(persist(&mut lease, &next), Err(INVALID));
    assert!(!lease.directory().join("installation.pending").exists());
    persist(&mut lease, &record).unwrap();
    assert_eq!(persist(&mut lease, &record), Err(INVALID));
    assert_eq!(
        persist(
            &mut lease,
            &reserved()
                .advance(InitializationStage::CredentialsReady, None)
                .unwrap()
        ),
        Err(INVALID)
    );
    assert_eq!(
        inspect(&lease),
        Ok(InstallationObservation::Committed(record))
    );
}

#[test]
fn writer_publishes_and_reconciles_while_storage_remains_borrowed() {
    let fixture = Fixture::new();
    let mut lease = fixture.lease();
    let first = reserved();
    let next = first
        .advance(InitializationStage::CredentialsReady, None)
        .unwrap();
    let (storage, mut writer) = split_ownership(&mut lease);
    writer.persist(&first).unwrap();
    assert_eq!(
        inspect(storage),
        Ok(InstallationObservation::Committed(first.clone()))
    );
    // Simulate interruption between the existing durable stage and publication.
    stage(storage, &next).unwrap();
    assert_eq!(writer.persist(&next), Err(INTERRUPTED));
    assert_eq!(writer.finish_pending(&first), Err(INVALID));
    assert_eq!(
        fs::read(storage.directory().join("installation.pending")).unwrap(),
        next.encode()
    );
    writer.finish_pending(&next).unwrap();
    assert_eq!(
        inspect(storage),
        Ok(InstallationObservation::Committed(next.clone()))
    );
    assert!(!storage.directory().join("installation.pending").exists());
    assert_eq!(
        fs::read(storage.directory().join("installation.json")).unwrap(),
        next.encode()
    );
}
