//! Policy for native observations of an initialization child's restricted token.
const UNAVAILABLE: &str = "Local initialization process unavailable";

#[derive(Clone, Copy)]
pub struct WindowsTokenGroup {
    pub privileged: bool,
    pub attributes: u32,
}

#[derive(Clone, Copy)]
pub struct WindowsTokenPrivilege {
    pub change_notify: bool,
    pub attributes: u32,
}

pub fn verify_windows_initialization_token(
    same_user: bool,
    user_owned: bool,
    groups: &[WindowsTokenGroup],
    privileges: &[WindowsTokenPrivilege],
) -> Result<(), &'static str> {
    if !same_user || !user_owned {
        return Err(UNAVAILABLE);
    }
    for group in groups {
        // Administrators/Power Users must be deny-only, never enabled/default.
        if group.privileged && (group.attributes & 0x10 == 0 || group.attributes & 6 != 0) {
            return Err(UNAVAILABLE);
        }
    }
    for privilege in privileges {
        if privilege.attributes & 2 != 0 && !privilege.change_notify {
            return Err(UNAVAILABLE);
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "windows_token.tests.rs"]
mod tests;
