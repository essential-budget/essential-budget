use super::*;

#[test]
fn requires_owned_private_storage_and_one_persistent_regular_lock() {
    for (entry, mode, links) in [
        (StorageEntry::Ancestor, 0o040755, 1),
        (StorageEntry::Ancestor, 0o041777, 2),
        (StorageEntry::Ancestor, 0o040711, 2),
        (StorageEntry::TemporaryRoot, 0o041777, 1),
        (StorageEntry::Parent, 0o040700, 1),
        (StorageEntry::Parent, 0o040755, 2),
        (StorageEntry::Parent, 0o040750, 3),
        (StorageEntry::Directory, 0o040700, 1),
        (StorageEntry::Directory, 0o040700, 8),
        (StorageEntry::Lock, 0o100600, 1),
    ] {
        assert_eq!(storage_permissions(entry, mode, true, links), Ok(()));
        assert_eq!(
            storage_permissions(entry, mode, false, links),
            Err("Invalid local storage")
        );
        assert_eq!(
            storage_permissions(entry, mode, true, 0),
            Err("Invalid local storage")
        );
    }
    assert_eq!(
        storage_permissions(StorageEntry::Lock, 0o100600, true, 2),
        Err("Invalid local storage")
    );
}

#[test]
fn refuses_other_user_access_special_permissions_and_wrong_file_kinds() {
    for (entry, modes) in [
        (
            StorageEntry::TemporaryRoot,
            vec![0o040777, 0o040700, 0o041700, 0o043777, 0o100777],
        ),
        (
            StorageEntry::Ancestor,
            vec![0o040777, 0o040770, 0o042755, 0o044755, 0o100755, 0o120755],
        ),
        (
            StorageEntry::Parent,
            vec![0o040777, 0o040770, 0o042700, 0o040600, 0o100700, 0o120755],
        ),
        (
            StorageEntry::Directory,
            vec![0o040755, 0o040750, 0o041700, 0o040600, 0o100700, 0o120700],
        ),
        (
            StorageEntry::Lock,
            vec![0o100644, 0o100660, 0o104600, 0o100400, 0o040600, 0o010600],
        ),
    ] {
        for mode in modes {
            assert_eq!(
                storage_permissions(entry, mode, true, 1),
                Err("Invalid local storage")
            );
        }
    }
}

#[test]
fn allows_only_deny_entries_on_ancestors_and_parents_and_no_acl_on_private_storage() {
    assert!(storage_acl_tag_allowed(StorageEntry::Ancestor, 2));
    assert!(storage_acl_tag_allowed(StorageEntry::Parent, 2));
    for entry in [
        StorageEntry::Ancestor,
        StorageEntry::TemporaryRoot,
        StorageEntry::Parent,
        StorageEntry::Directory,
        StorageEntry::Lock,
    ] {
        for tag in [0, 1, 3, u32::MAX] {
            assert!(!storage_acl_tag_allowed(entry, tag));
        }
    }
    for entry in [
        StorageEntry::TemporaryRoot,
        StorageEntry::Directory,
        StorageEntry::Lock,
    ] {
        assert!(!storage_acl_tag_allowed(entry, 2));
    }
}
