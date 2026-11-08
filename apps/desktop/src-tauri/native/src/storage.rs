//! Permission policy for the native supervisor's private storage and persistent lock.

#[derive(Clone, Copy)]
pub enum StorageEntry {
    Ancestor,
    TemporaryRoot,
    Parent,
    Directory,
    Lock,
}

pub fn storage_permissions(
    entry: StorageEntry,
    mode: u32,
    owned: bool,
    links: u64,
) -> Result<(), &'static str> {
    let allowed = match entry {
        StorageEntry::Ancestor => {
            mode & 0o170000 == 0o040000
                && mode & 0o6000 == 0
                && (mode & 0o022 == 0 || mode & 0o1000 != 0)
                && links > 0
        }
        StorageEntry::Parent => mode & !0o055 == 0o040700 && links > 0,
        StorageEntry::TemporaryRoot => mode == 0o041777 && links > 0,
        StorageEntry::Directory => mode == 0o040700 && links > 0,
        StorageEntry::Lock => mode == 0o100600 && links == 1,
    };
    if owned && allowed {
        Ok(())
    } else {
        Err("Invalid local storage")
    }
}

pub fn storage_acl_tag_allowed(entry: StorageEntry, tag: u32) -> bool {
    matches!(entry, StorageEntry::Ancestor | StorageEntry::Parent) && tag == 2 // ACL_EXTENDED_DENY
}

#[cfg(test)]
#[path = "storage.tests.rs"]
mod tests;
