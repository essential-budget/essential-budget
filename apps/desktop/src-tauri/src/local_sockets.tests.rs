use super::*;
use crate::local_storage::STORAGE_BUSY;
use std::fs;
use std::os::unix::fs::{symlink, DirBuilderExt, MetadataExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};

struct Fixture {
    parent: PathBuf,
    namespace: PathBuf,
    name: LocalSocketName,
}

impl Fixture {
    fn new() -> Self {
        let name = new_socket_name().unwrap();
        let namespace = Path::new("/tmp")
            .canonicalize()
            .unwrap()
            .join(name.as_str());
        assert!(!namespace.try_exists().unwrap());
        let parent = std::env::temp_dir().join(format!("{}-fixture", name.as_str()));
        fs::DirBuilder::new().mode(0o700).create(&parent).unwrap();
        Self {
            parent,
            namespace,
            name,
        }
    }

    fn owner(&self, leaf: &str) -> LocalStorageLock {
        LocalStorageLock::acquire(&self.parent.join(leaf)).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        // Only this fresh, randomly owned fixture namespace is eligible. Tests
        // use synthetic Unix listeners, never a PostgreSQL server in this path.
        match fs::symlink_metadata(&self.namespace) {
            Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(&self.namespace).unwrap(),
            Ok(_) => fs::remove_file(&self.namespace).unwrap(),
            Err(error) => assert_eq!(error.kind(), std::io::ErrorKind::NotFound),
        }
        fs::remove_dir_all(&self.parent).unwrap();
    }
}

#[test]
fn short_private_socket_survives_owner_drop_beneath_long_unicode_data_storage() {
    let fixture = Fixture::new();
    let mut data = fixture.parent.clone();
    for _ in 0..7 {
        data = data.join("Long synthetic data ñ 数据 with spaces");
        fs::DirBuilder::new().mode(0o700).create(&data).unwrap();
    }
    assert!(data.as_os_str().as_bytes().len() > 300);
    let owner = LocalStorageLock::acquire(&data.join("budget")).unwrap();
    let socket = LocalSocketDirectory::create(&owner, &fixture.name).unwrap();
    assert!(socket.directory().as_os_str().as_bytes().len() <= 80);
    assert_eq!(socket.directory(), socket.storage().directory());
    for path in [&fixture.namespace, socket.directory()] {
        assert_eq!(fs::metadata(path).unwrap().mode(), 0o040700);
    }
    let path = socket.directory().join(".s.PGSQL.5432");
    let listener = UnixListener::bind(&path).unwrap();
    drop(socket);
    drop(owner);
    let stream = UnixStream::connect(&path).unwrap();
    let (accepted, _) = listener.accept().unwrap();
    drop((accepted, stream, listener));
    assert!(path.exists());
}

#[test]
fn reopening_preserves_the_existing_lock_and_excludes_other_installations() {
    let fixture = Fixture::new();
    let owner = fixture.owner("first");
    let another = fixture.owner("second");
    let socket = LocalSocketDirectory::create(&owner, &fixture.name).unwrap();
    let lock = socket.directory().join("supervisor.lock");
    let inode = fs::metadata(&lock).unwrap().ino();
    fs::write(&lock, b"stale synthetic PID text").unwrap();
    assert_eq!(
        LocalSocketDirectory::reopen(&another, &fixture.name).err(),
        Some(STORAGE_BUSY)
    );
    assert_eq!(
        LocalSocketDirectory::create(&another, &fixture.name).err(),
        Some(SOCKET_EXISTS)
    );
    drop(socket);
    let reopened = LocalSocketDirectory::reopen(&owner, &fixture.name).unwrap();
    assert_eq!(fs::metadata(&lock).unwrap().ino(), inode);
    assert_eq!(fs::read(&lock).unwrap(), b"stale synthetic PID text");
    drop(reopened);
}

#[test]
fn reopening_missing_or_incomplete_namespaces_never_creates_replacements() {
    let fixture = Fixture::new();
    let owner = fixture.owner("budget");
    assert!(LocalSocketDirectory::reopen(&owner, &fixture.name).is_err());
    assert!(!fixture.namespace.exists());
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&fixture.namespace)
        .unwrap();
    assert!(LocalSocketDirectory::reopen(&owner, &fixture.name).is_err());
    let socket = fixture.namespace.join("socket");
    assert!(!socket.exists());
    fs::DirBuilder::new().mode(0o700).create(&socket).unwrap();
    assert!(LocalSocketDirectory::reopen(&owner, &fixture.name).is_err());
    assert!(!socket.join("supervisor.lock").exists());
}

#[test]
fn collisions_and_linked_namespaces_cannot_replace_or_touch_existing_contents() {
    let fixture = Fixture::new();
    let owner = fixture.owner("budget");
    let unrelated = fixture.parent.join("unrelated");
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&unrelated)
        .unwrap();
    fs::write(unrelated.join("sentinel"), b"preserve").unwrap();
    symlink(&unrelated, &fixture.namespace).unwrap();
    assert_eq!(
        LocalSocketDirectory::create(&owner, &fixture.name).err(),
        Some(SOCKET_EXISTS)
    );
    assert!(LocalSocketDirectory::reopen(&owner, &fixture.name).is_err());
    assert_eq!(fs::read(unrelated.join("sentinel")).unwrap(), b"preserve");
    assert!(!unrelated.join("socket").exists());
    fs::remove_file(&fixture.namespace).unwrap();
    fs::write(&fixture.namespace, b"preserve regular file").unwrap();
    assert_eq!(
        LocalSocketDirectory::create(&owner, &fixture.name).err(),
        Some(SOCKET_EXISTS)
    );
    assert!(LocalSocketDirectory::reopen(&owner, &fixture.name).is_err());
    assert_eq!(
        fs::read(&fixture.namespace).unwrap(),
        b"preserve regular file"
    );
}

#[test]
fn insecure_existing_namespace_socket_or_lock_is_refused_without_permission_changes() {
    let fixture = Fixture::new();
    let owner = fixture.owner("budget");
    let socket = LocalSocketDirectory::create(&owner, &fixture.name).unwrap();
    let directory = socket.directory().to_path_buf();
    drop(socket);
    for (path, insecure, original) in [
        (fixture.namespace.clone(), 0o750, 0o700),
        (directory.clone(), 0o750, 0o700),
        (directory.join("supervisor.lock"), 0o644, 0o600),
    ] {
        fs::set_permissions(&path, fs::Permissions::from_mode(insecure)).unwrap();
        let refused = LocalSocketDirectory::reopen(&owner, &fixture.name).is_err();
        let mode = fs::metadata(&path).unwrap().mode() & 0o777;
        fs::set_permissions(&path, fs::Permissions::from_mode(original)).unwrap();
        assert!(refused);
        assert_eq!(mode, insecure);
    }
}

#[cfg(target_os = "macos")]
#[test]
fn namespace_acl_grants_are_refused_even_with_private_mode_bits() {
    let fixture = Fixture::new();
    let owner = fixture.owner("budget");
    drop(LocalSocketDirectory::create(&owner, &fixture.name).unwrap());
    assert!(std::process::Command::new("/bin/chmod")
        .args(["+a", "everyone allow read"])
        .arg(&fixture.namespace)
        .status()
        .unwrap()
        .success());
    let refused = LocalSocketDirectory::reopen(&owner, &fixture.name).is_err();
    assert!(std::process::Command::new("/bin/chmod")
        .arg("-N")
        .arg(&fixture.namespace)
        .status()
        .unwrap()
        .success());
    assert!(refused);
}
