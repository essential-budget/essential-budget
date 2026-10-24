use super::*;

#[test]
fn metadata_rejects_links_devices_wrong_kinds_and_link_counts() {
    for entry in [
        WindowsStorageEntry::Ancestor,
        WindowsStorageEntry::FallbackAncestor,
        WindowsStorageEntry::Parent,
        WindowsStorageEntry::Directory,
        WindowsStorageEntry::Lock,
        WindowsStorageEntry::DatabaseFile,
    ] {
        let attributes = if matches!(
            entry,
            WindowsStorageEntry::Lock | WindowsStorageEntry::DatabaseFile
        ) {
            0x80
        } else {
            0x10
        };
        assert_eq!(windows_storage_metadata(entry, attributes, 1), Ok(()));
        for invalid in [attributes | 0x400, attributes | 0x40, attributes ^ 0x10] {
            assert!(windows_storage_metadata(entry, invalid, 1).is_err());
        }
        for links in [0, 2, u32::MAX] {
            assert!(windows_storage_metadata(entry, attributes, links).is_err());
        }
    }
}

#[test]
fn ownership_and_protection_are_independent_of_access_entries() {
    for entry in [
        WindowsStorageEntry::Ancestor,
        WindowsStorageEntry::FallbackAncestor,
        WindowsStorageEntry::Parent,
        WindowsStorageEntry::Directory,
        WindowsStorageEntry::Lock,
        WindowsStorageEntry::DatabaseFile,
    ] {
        for owner in [
            StoragePrincipal::User,
            StoragePrincipal::System,
            StoragePrincipal::Administrators,
            StoragePrincipal::TrustedInstaller,
            StoragePrincipal::Other,
        ] {
            for protected in [false, true] {
                let expected = matches!(
                    (entry, owner, protected),
                    (
                        WindowsStorageEntry::Ancestor | WindowsStorageEntry::FallbackAncestor,
                        StoragePrincipal::User
                            | StoragePrincipal::System
                            | StoragePrincipal::Administrators
                            | StoragePrincipal::TrustedInstaller,
                        _
                    ) | (
                        WindowsStorageEntry::Parent | WindowsStorageEntry::DatabaseFile,
                        StoragePrincipal::User,
                        _
                    ) | (
                        WindowsStorageEntry::Directory | WindowsStorageEntry::Lock,
                        StoragePrincipal::User,
                        true
                    )
                );
                assert_eq!(
                    windows_storage_acl(entry, owner, protected, &[]).is_ok(),
                    expected
                );
            }
        }
    }
}

#[test]
fn trusted_installer_authority_is_limited_to_ancestors() {
    // Windows Resource Protection owns system ancestors; it does not own or
    // receive a new grant to this user's application directory or lock.
    for entry in [
        WindowsStorageEntry::Ancestor,
        WindowsStorageEntry::FallbackAncestor,
        WindowsStorageEntry::Parent,
        WindowsStorageEntry::Directory,
        WindowsStorageEntry::Lock,
        WindowsStorageEntry::DatabaseFile,
    ] {
        let installer = StorageAce {
            kind: 0,
            flags: 0,
            mask: 0x1f01ff,
            principal: StoragePrincipal::TrustedInstaller,
        };
        assert_eq!(
            windows_storage_acl(entry, StoragePrincipal::User, true, &[installer]).is_ok(),
            matches!(
                entry,
                WindowsStorageEntry::Ancestor | WindowsStorageEntry::FallbackAncestor
            )
        );
        let stranger = StorageAce {
            kind: 0,
            flags: 0,
            mask: 0x1f01ff,
            principal: StoragePrincipal::Other,
        };
        assert!(windows_storage_acl(entry, StoragePrincipal::User, true, &[stranger]).is_err());
    }
}

#[test]
fn private_acls_allow_only_trusted_grants_and_ordinary_denies() {
    for entry in [
        WindowsStorageEntry::Directory,
        WindowsStorageEntry::Lock,
        WindowsStorageEntry::DatabaseFile,
    ] {
        for principal in [
            StoragePrincipal::User,
            StoragePrincipal::System,
            StoragePrincipal::Administrators,
        ] {
            let ace = StorageAce {
                kind: 0,
                flags: 0x13,
                mask: 0x1f01ff,
                principal,
            };
            assert!(windows_storage_acl(entry, StoragePrincipal::User, true, &[ace]).is_ok());
        }
        for flags in [0, 0x08, 0x10, 0x1f] {
            let ace = StorageAce {
                kind: 0,
                flags,
                mask: 1,
                principal: StoragePrincipal::Other,
            };
            assert!(windows_storage_acl(entry, StoragePrincipal::User, true, &[ace]).is_err());
        }
        let deny = StorageAce {
            kind: 1,
            flags: 0,
            mask: u32::MAX,
            principal: StoragePrincipal::Other,
        };
        assert!(windows_storage_acl(entry, StoragePrincipal::User, true, &[deny]).is_ok());
        let empty = StorageAce {
            kind: 0,
            flags: 0,
            mask: 0,
            principal: StoragePrincipal::Other,
        };
        assert!(windows_storage_acl(entry, StoragePrincipal::User, true, &[empty]).is_ok());
    }
    for (kind, flags) in [(2, 0), (9, 8), (255, 0), (0, 0x20), (1, 0x40), (0, 0x80)] {
        let ace = StorageAce {
            kind,
            flags,
            mask: 0,
            principal: StoragePrincipal::User,
        };
        assert!(windows_storage_acl(
            WindowsStorageEntry::Ancestor,
            StoragePrincipal::User,
            false,
            &[ace]
        )
        .is_err());
    }
}

#[test]
fn ancestors_allow_normal_root_creation_but_never_replacement_or_acl_changes() {
    for entry in [WindowsStorageEntry::Ancestor, WindowsStorageEntry::Parent] {
        for mask in [1, 8, 0x20, 0x80, 0x20000, 0x100000, 0x80000000, 0x20000000] {
            let ace = StorageAce {
                kind: 0,
                flags: 0,
                mask,
                principal: StoragePrincipal::Other,
            };
            assert!(windows_storage_acl(entry, StoragePrincipal::User, false, &[ace]).is_ok());
        }
        for mask in [
            0x10, 0x40, 0x100, 0x10000, 0x40000, 0x80000, 0x40000000, 0x10000000, 0x02000000,
        ] {
            let ace = StorageAce {
                kind: 0,
                flags: 0,
                mask,
                principal: StoragePrincipal::Other,
            };
            assert!(windows_storage_acl(entry, StoragePrincipal::User, false, &[ace]).is_err());
        }
        for mask in [2, 4] {
            let ace = StorageAce {
                kind: 0,
                flags: 0,
                mask,
                principal: StoragePrincipal::Other,
            };
            assert_eq!(
                windows_storage_acl(entry, StoragePrincipal::User, false, &[ace]).is_ok(),
                entry == WindowsStorageEntry::Ancestor
            );
        }
        let inherited_only = StorageAce {
            kind: 0,
            flags: 8,
            mask: u32::MAX,
            principal: StoragePrincipal::Other,
        };
        assert!(
            windows_storage_acl(entry, StoragePrincipal::User, false, &[inherited_only]).is_ok()
        );
    }
}

#[test]
fn paths_preserve_unicode_and_use_extended_length_without_normalizing_aliases() {
    assert_eq!(
        windows_storage_paths(r"C:\Users\Synthetic ñ 数据\budget").unwrap(),
        [
            r"\\?\C:\",
            r"\\?\C:\Users",
            r"\\?\C:\Users\Synthetic ñ 数据",
            r"\\?\C:\Users\Synthetic ñ 数据\budget"
        ]
    );
    assert_eq!(
        windows_storage_paths(r"\\?\d:\app").unwrap(),
        [r"\\?\d:\", r"\\?\d:\app"]
    );
    assert!(windows_storage_paths(&format!("C:\\{}", "a".repeat(255))).is_ok());
    assert!(windows_storage_paths(&format!("C:\\{}", "a".repeat(256))).is_err());
    assert!(windows_storage_paths(&format!("C:\\{}", "🦀".repeat(128))).is_err());
    assert!(windows_storage_paths(&format!("C:\\{}app", "abcdefghij\\".repeat(40))).is_ok());
    assert!(windows_storage_paths(&format!("C:\\{}app", "abcdefghij\\".repeat(3000))).is_err());
    for value in [
        "",
        "C:",
        "C:\\",
        "C:/app",
        "1:\\app",
        "C;\\app",
        "relative",
        r"\\server\share\app",
        r"\\.\C:\app",
        r"C:\app\",
        r"C:\a\\b",
        r"C:\a\..\b",
        r"C:\a\.\b",
        "C:\\space ",
        "C:\\dot.",
        "C:\\new\nline",
        "C:\\null\0byte",
    ] {
        assert!(windows_storage_paths(value).is_err(), "accepted {value:?}");
    }
    for character in "<>:\"/|?*".chars() {
        assert!(windows_storage_paths(&format!("C:\\bad{character}name")).is_err());
    }
    for name in [
        "con", "PRN.txt", "aux", "NUL", "conin$", "CONOUT$", "com1", "COM9.log", "Lpt2", "lpt¹",
        "COM²", "LPT³",
    ] {
        assert!(windows_storage_paths(&format!("C:\\{name}")).is_err());
    }
    for name in [
        "computer",
        "LPT",
        "COM0",
        "COM10",
        "LPT0",
        "company.txt",
        "normal",
    ] {
        assert!(windows_storage_paths(&format!("C:\\{name}")).is_ok());
    }
}

#[test]
fn nested_storage_keeps_both_application_levels_private_below_os_ancestors() {
    use WindowsStorageEntry::{Ancestor, Directory, Parent};
    for (nested, expected) in [
        (false, [Ancestor, Ancestor, Parent, Directory]),
        (true, [Ancestor, Ancestor, Directory, Directory]),
    ] {
        for (index, entry) in expected.into_iter().enumerate() {
            assert_eq!(windows_storage_entry(index, 4, nested), Ok(entry));
        }
    }
    assert_eq!(windows_storage_entry(0, 2, false), Ok(Parent));
    assert_eq!(windows_storage_entry(0, 3, true), Ok(Ancestor));
    for (index, count, nested) in [
        (0, 0, false),
        (0, 1, true),
        (0, 2, true),
        (2, 2, false),
        (usize::MAX, usize::MAX, true),
    ] {
        assert_eq!(
            windows_storage_entry(index, count, nested),
            Err("Invalid local storage")
        );
    }
}

#[test]
fn database_files_accept_inheritance_but_never_untrusted_grants() {
    for protected in [false, true] {
        for flags in [0, 8, 16, 19, 31] {
            for principal in [
                StoragePrincipal::User,
                StoragePrincipal::System,
                StoragePrincipal::Administrators,
                StoragePrincipal::TrustedInstaller,
                StoragePrincipal::Other,
            ] {
                let ace = StorageAce {
                    kind: 0,
                    flags,
                    mask: 1,
                    principal,
                };
                assert_eq!(
                    windows_storage_acl(
                        WindowsStorageEntry::DatabaseFile,
                        StoragePrincipal::User,
                        protected,
                        &[ace]
                    )
                    .is_ok(),
                    matches!(
                        principal,
                        StoragePrincipal::User
                            | StoragePrincipal::System
                            | StoragePrincipal::Administrators
                    )
                );
            }
        }
    }
    for entry in [WindowsStorageEntry::Directory, WindowsStorageEntry::Lock] {
        assert!(windows_storage_acl(entry, StoragePrincipal::User, false, &[]).is_err());
    }
}

#[test]
fn fallback_ancestor_attribute_rights_require_the_separate_guarded_role() {
    for mask in [0x10, 0x100, 0x116, 0xa01201bf] {
        let ace = StorageAce {
            kind: 0,
            flags: 0,
            mask,
            principal: StoragePrincipal::Other,
        };
        assert!(windows_storage_acl(
            WindowsStorageEntry::Ancestor,
            StoragePrincipal::System,
            false,
            &[ace]
        )
        .is_err());
        let ace = StorageAce {
            kind: 0,
            flags: 0,
            mask,
            principal: StoragePrincipal::Other,
        };
        assert!(windows_storage_acl(
            WindowsStorageEntry::FallbackAncestor,
            StoragePrincipal::System,
            false,
            &[ace]
        )
        .is_ok());
    }
    for mask in [
        0x40, 0x10000, 0x40000, 0x80000, 0x40000000, 0x10000000, 0x02000000,
    ] {
        let ace = StorageAce {
            kind: 0,
            flags: 0,
            mask,
            principal: StoragePrincipal::Other,
        };
        assert!(windows_storage_acl(
            WindowsStorageEntry::FallbackAncestor,
            StoragePrincipal::System,
            false,
            &[ace]
        )
        .is_err());
    }
}
