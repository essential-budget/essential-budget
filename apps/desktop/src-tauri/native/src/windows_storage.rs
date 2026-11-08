//! Windows storage policy, independent of Win32 handles and account identifiers.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WindowsStorageEntry {
    Ancestor,
    /// Only the OS-known fallback ancestor. Effects must descend relative to
    /// held handles and pin its child before using any complete descendant path.
    FallbackAncestor,
    Parent,
    Directory,
    Lock,
    /// PostgreSQL-created leaf beneath a pinned, protected data directory.
    DatabaseFile,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StoragePrincipal {
    User,
    System,
    Administrators,
    TrustedInstaller,
    Other,
}

pub struct StorageAce {
    pub kind: u8,
    pub flags: u8,
    pub mask: u32,
    pub principal: StoragePrincipal,
}

pub fn windows_storage_metadata(
    entry: WindowsStorageEntry,
    attributes: u32,
    links: u32,
) -> Result<(), &'static str> {
    let directory = !matches!(
        entry,
        WindowsStorageEntry::Lock | WindowsStorageEntry::DatabaseFile
    );
    // FILE_ATTRIBUTE_DIRECTORY, DEVICE and REPARSE_POINT. Junctions and all
    // other reparse points are refused, including otherwise ordinary directories.
    if attributes & (0x40 | 0x400) != 0 || (attributes & 0x10 != 0) != directory || links != 1 {
        return Err("Invalid local storage");
    }
    Ok(())
}

pub fn windows_storage_acl(
    entry: WindowsStorageEntry,
    owner: StoragePrincipal,
    protected: bool,
    aces: &[StorageAce],
) -> Result<(), &'static str> {
    let private = matches!(
        entry,
        WindowsStorageEntry::Directory
            | WindowsStorageEntry::Lock
            | WindowsStorageEntry::DatabaseFile
    );
    let ancestor = matches!(
        entry,
        WindowsStorageEntry::Ancestor | WindowsStorageEntry::FallbackAncestor
    );
    if owner == StoragePrincipal::Other
        || (!ancestor && owner != StoragePrincipal::User)
        || (private && entry != WindowsStorageEntry::DatabaseFile && !protected)
    {
        return Err("Invalid local storage");
    }
    // The effect must reject absent/null DACLs before calling this policy.
    // An empty DACL denies access; actual handle acquisition still must succeed.
    for ace in aces {
        // Only ordinary allow/deny ACEs and documented inheritance flags. Do not
        // attempt to simplify conditional, callback, object or unknown ACEs.
        if ace.kind > 1 || ace.flags & !0x1f != 0 {
            return Err("Invalid local storage");
        }
        if ace.kind == 1 {
            continue;
        }
        if !private && ace.flags & 0x08 != 0 {
            continue; // INHERIT_ONLY_ACE; descendants are independently checked.
        }
        if matches!(
            ace.principal,
            StoragePrincipal::User | StoragePrincipal::System | StoragePrincipal::Administrators
        ) || (ace.principal == StoragePrincipal::TrustedInstaller && ancestor)
        {
            continue;
        }
        // Ancestors may allow creating unrelated children, as a normal drive
        // root does. Never allow deleting children, changing ACLs or ownership.
        // Every ancestor handle stays open without delete sharing for the lease.
        let allowed = match entry {
            WindowsStorageEntry::Ancestor => 0xa01200af,
            // The measured common folder also grants attribute/EA writes.
            // Handle-relative descent refuses reparse traversal; a pinned child
            // keeps this ancestor nonempty, preventing reparse-point creation.
            WindowsStorageEntry::FallbackAncestor => 0xa01201bf,
            WindowsStorageEntry::Parent => 0xa01200a9,
            WindowsStorageEntry::Directory
            | WindowsStorageEntry::Lock
            | WindowsStorageEntry::DatabaseFile => 0,
        };
        if ace.mask & !allowed != 0 {
            return Err("Invalid local storage");
        }
    }
    Ok(())
}

/// Select the checked role while walking native storage. Nested acquisition
/// creates two protected user-owned leaves below existing OS-managed ancestors.
pub fn windows_storage_entry(
    index: usize,
    count: usize,
    private_parent: bool,
) -> Result<WindowsStorageEntry, &'static str> {
    if count < 2 || (private_parent && count < 3) || index >= count {
        return Err("Invalid local storage");
    }
    Ok(
        if index == count - 1 || (private_parent && index == count - 2) {
            WindowsStorageEntry::Directory
        } else if index == count - 2 {
            WindowsStorageEntry::Parent
        } else {
            WindowsStorageEntry::Ancestor
        },
    )
}

/// Accept only absolute local drive paths. Return extended-length prefixes so
/// effects can pin and verify each ancestor before descending. UNC, device,
/// stream, dot, reserved-device and ambiguous trailing-space/dot forms fail.
pub fn windows_storage_paths(path: &str) -> Result<Vec<String>, &'static str> {
    // Bound work before constructing the checked prefix list. Leave room for
    // the fixed lock name and a NUL within the Win32 extended-length limit.
    if path.encode_utf16().count() > 32740 {
        return Err("Invalid local storage");
    }
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let bytes = path.as_bytes();
    if bytes.len() < 4 || !bytes[0].is_ascii_alphabetic() || &bytes[1..3] != b":\\" {
        return Err("Invalid local storage");
    }
    let mut current = format!(r"\\?\{}:\", &path[..1]);
    let mut paths = vec![current.clone()];
    for component in path[3..].split('\\') {
        if component.is_empty()
            || component.ends_with([' ', '.'])
            || component
                .chars()
                .any(|value| value < ' ' || "<>:\"/|?*".contains(value))
            || component.encode_utf16().count() > 255
        {
            return Err("Invalid local storage");
        }
        let device = component
            .split('.')
            .next()
            .unwrap_or_default()
            .to_ascii_uppercase();
        if matches!(
            device.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) || ["COM", "LPT"].iter().any(|prefix| {
            device.strip_prefix(prefix).is_some_and(|suffix| {
                matches!(
                    suffix,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        }) {
            return Err("Invalid local storage");
        }
        if paths.len() > 1 {
            current.push('\\');
        }
        current.push_str(component);
        paths.push(current.clone());
    }
    Ok(paths)
}

#[cfg(test)]
#[path = "windows_storage.tests.rs"]
mod tests;
