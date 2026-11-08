use super::*;
use std::fs;
use std::os::unix::fs::{symlink, DirBuilderExt, PermissionsExt};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        static SEQUENCE: AtomicUsize = AtomicUsize::new(0);
        let path = std::env::temp_dir().join(format!(
            "essential-budget-storage-{}-{}",
            std::process::id(),
            SEQUENCE.fetch_add(1, Ordering::SeqCst)
        ));
        fs::DirBuilder::new().mode(0o700).create(&path).unwrap();
        Self(path.canonicalize().unwrap())
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn creates_private_storage_excludes_a_second_owner_and_preserves_the_lock_inode() {
    let fixture = Fixture::new();
    let root = fixture.0.join("Local budget ñ 数据");
    let first = LocalStorageLock::acquire(&root).unwrap();
    assert_eq!(first.directory, root);
    assert_eq!(fs::metadata(&root).unwrap().mode(), 0o040700);
    let lock = root.join("supervisor.lock");
    let original = fs::metadata(&lock).unwrap();
    assert_eq!(original.mode(), 0o100600);
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(STORAGE_BUSY));
    fs::write(root.join("financial-sentinel"), b"existing synthetic data").unwrap();
    drop(first);
    let second = LocalStorageLock::acquire(&root).unwrap();
    assert_eq!(fs::metadata(&lock).unwrap().ino(), original.ino());
    assert_eq!(
        fs::read(root.join("financial-sentinel")).unwrap(),
        b"existing synthetic data"
    );
    assert_eq!(second.directory, root);
    second.release().unwrap();
}

#[test]
fn explicit_release_cannot_be_extended_by_a_child_between_fork_and_exec() {
    let fixture = Fixture::new();
    let root = fixture.0.join("budget");
    let lease = LocalStorageLock::acquire(&root).unwrap();
    let mut descriptors = [-1; 2];
    // SAFETY: pipe writes two valid owned descriptors into this stack array.
    assert_eq!(unsafe { libc::pipe(descriptors.as_mut_ptr()) }, 0);
    // SAFETY: both descriptors are new and each is given one owning File.
    let (read_end, mut write_end) = unsafe {
        (
            File::from_raw_fd(descriptors[0]),
            File::from_raw_fd(descriptors[1]),
        )
    };
    // SAFETY: the child performs only async-signal-safe libc calls before _exit;
    // it never allocates, unwinds, locks a Rust mutex or runs copied destructors.
    let child = unsafe { libc::fork() };
    assert!(child >= 0);
    if child == 0 {
        unsafe {
            libc::close(descriptors[1]);
            let mut byte = 0_u8;
            libc::read(descriptors[0], (&mut byte as *mut u8).cast(), 1);
            libc::_exit(0);
        }
    }
    drop(read_end);
    drop(lease);
    // The child intentionally still holds the inherited pre-exec descriptor.
    let reacquired = LocalStorageLock::acquire(&root);
    use std::io::Write;
    write_end.write_all(b"q").unwrap();
    drop(write_end);
    let mut status = 0;
    // SAFETY: child is this test's fork result; no arbitrary process is signaled.
    assert_eq!(unsafe { libc::waitpid(child, &mut status, 0) }, child);
    assert_eq!(status, 0);
    assert!(
        reacquired.is_ok(),
        "Dropped owner must release its kernel lock immediately"
    );
}

#[test]
fn refuses_insecure_parent_and_existing_directory_without_changing_permissions() {
    let fixture = Fixture::new();
    let root = fixture.0.join("data");
    fs::set_permissions(&fixture.0, fs::Permissions::from_mode(0o770)).unwrap();
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    assert!(!root.exists());
    fs::set_permissions(&fixture.0, fs::Permissions::from_mode(0o755)).unwrap();
    fs::create_dir(&root).unwrap();
    fs::set_permissions(&root, fs::Permissions::from_mode(0o750)).unwrap();
    fs::write(root.join("sentinel"), b"preserve").unwrap();
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    assert_eq!(fs::metadata(&root).unwrap().mode(), 0o040750);
    assert_eq!(fs::read(root.join("sentinel")).unwrap(), b"preserve");
    assert!(!root.join("supervisor.lock").exists());
}

#[test]
fn rejects_directory_links_regular_files_and_unavailable_or_relative_parents() {
    let fixture = Fixture::new();
    let root = fixture.0.join("data");
    let other = fixture.0.join("unrelated");
    fs::DirBuilder::new().mode(0o700).create(&other).unwrap();
    fs::write(other.join("sentinel"), b"preserve").unwrap();
    symlink(&other, &root).unwrap();
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    assert!(!other.join("supervisor.lock").exists());
    fs::remove_file(&root).unwrap();
    fs::write(&root, b"preserve regular file").unwrap();
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    assert_eq!(fs::read(&root).unwrap(), b"preserve regular file");
    assert_eq!(
        LocalStorageLock::acquire(Path::new("relative-data")).err(),
        Some(INVALID)
    );
    assert_eq!(
        LocalStorageLock::acquire(Path::new("/")).err(),
        Some(INVALID)
    );
    assert_eq!(
        LocalStorageLock::acquire(&fixture.0.join("absent/data")).err(),
        Some(UNAVAILABLE)
    );
}

#[test]
fn rejects_lock_links_multiple_links_special_files_and_exposed_permissions() {
    let fixture = Fixture::new();
    let root = fixture.0.join("data");
    drop(LocalStorageLock::acquire(&root).unwrap());
    let lock = root.join("supervisor.lock");
    fs::write(&lock, b"stale synthetic PID text").unwrap();
    drop(LocalStorageLock::acquire(&root).unwrap());
    assert_eq!(fs::read(&lock).unwrap(), b"stale synthetic PID text");
    fs::set_permissions(&lock, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    fs::set_permissions(&lock, fs::Permissions::from_mode(0o600)).unwrap();
    let other = fixture.0.join("unrelated");
    fs::hard_link(&lock, &other).unwrap();
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    fs::remove_file(&lock).unwrap();
    symlink(&other, &lock).unwrap();
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    fs::remove_file(&lock).unwrap();
    let name = CString::new(lock.as_os_str().as_bytes()).unwrap();
    // SAFETY: the owned fixture path is NUL-terminated and unused.
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
    assert_eq!(fs::read(&other).unwrap(), b"stale synthetic PID text");
}

#[test]
fn locks_a_long_unicode_app_data_path_without_touching_its_existing_contents() {
    let fixture = Fixture::new();
    let mut parent = fixture.0.clone();
    for _ in 0..7 {
        parent = parent.join("Long synthetic directory ñ 数据 with spaces");
        fs::DirBuilder::new().mode(0o700).create(&parent).unwrap();
    }
    assert!(parent.as_os_str().as_bytes().len() > 300);
    let root = parent.join("budget");
    let lease = LocalStorageLock::acquire(&root).unwrap();
    assert_eq!(lease.directory, root);
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(STORAGE_BUSY));
}

#[test]
fn rejects_replaceable_ancestors_and_accepts_owned_children_of_sticky_shared_directories() {
    let fixture = Fixture::new();
    let shared = fixture.0.join("shared");
    let parent = shared.join("private-parent");
    fs::DirBuilder::new().mode(0o700).create(&shared).unwrap();
    fs::DirBuilder::new().mode(0o700).create(&parent).unwrap();
    let root = parent.join("budget");
    for mode in [0o777, 0o770] {
        fs::set_permissions(&shared, fs::Permissions::from_mode(mode)).unwrap();
        assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
        assert!(!root.exists());
    }
    fs::set_permissions(&shared, fs::Permissions::from_mode(0o1777)).unwrap();
    let lease = LocalStorageLock::acquire(&root).unwrap();
    assert_eq!(lease.directory, root);
    assert_eq!(LocalStorageLock::acquire(&root).err(), Some(STORAGE_BUSY));
}

#[cfg(target_os = "macos")]
#[test]
fn checks_ancestor_and_parent_acl_grants_but_accepts_normal_os_delete_denials() {
    let fixture = Fixture::new();
    let ancestor = fixture.0.join("protected-ancestor");
    let parent = ancestor.join("private-parent");
    fs::DirBuilder::new().mode(0o700).create(&ancestor).unwrap();
    fs::DirBuilder::new().mode(0o700).create(&parent).unwrap();
    let root = parent.join("budget");
    for path in [&ancestor, &parent] {
        for (rule, expected) in [
            ("everyone deny delete", None),
            ("everyone allow read", Some(INVALID)),
        ] {
            assert!(std::process::Command::new("/bin/chmod")
                .args(["+a", rule])
                .arg(path)
                .status()
                .unwrap()
                .success());
            let result = LocalStorageLock::acquire(&root).err();
            // Always remove the synthetic delete denial before any result assertion
            // or fixture cleanup, including when the implementation is incorrect.
            assert!(std::process::Command::new("/bin/chmod")
                .arg("-N")
                .arg(path)
                .status()
                .unwrap()
                .success());
            assert_eq!(result, expected);
        }
    }
}

#[cfg(target_os = "macos")]
#[test]
fn refuses_extended_acl_access_even_when_unix_permission_bits_are_private() {
    let fixture = Fixture::new();
    let root = fixture.0.join("data");
    drop(LocalStorageLock::acquire(&root).unwrap());
    for path in [&root, &root.join("supervisor.lock"), &fixture.0] {
        let mode = fs::metadata(path).unwrap().mode();
        assert!(std::process::Command::new("/bin/chmod")
            .args(["+a", "everyone allow read"])
            .arg(path)
            .status()
            .unwrap()
            .success());
        assert_eq!(fs::metadata(path).unwrap().mode(), mode);
        assert_eq!(LocalStorageLock::acquire(&root).err(), Some(INVALID));
        assert!(std::process::Command::new("/bin/chmod")
            .arg("-N")
            .arg(path)
            .status()
            .unwrap()
            .success());
        drop(LocalStorageLock::acquire(&root).unwrap());
    }
}
