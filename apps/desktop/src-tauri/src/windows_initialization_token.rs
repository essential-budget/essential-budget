//! Current-user token restriction and native observations before child execution.
use essential_budget_native::{
    verify_windows_initialization_token, WindowsTokenGroup, WindowsTokenPrivilege,
};
use std::ffi::c_void;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::Authorization::*;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::System::Threading::*;

const UNAVAILABLE: &str = "Local initialization process unavailable";

struct Allocation(*mut c_void);
impl Drop for Allocation {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

fn token_information(
    token: HANDLE,
    class: TOKEN_INFORMATION_CLASS,
) -> Result<Vec<u64>, &'static str> {
    let mut size = 0;
    // SAFETY: first call queries size only. The second receives a bounded,
    // aligned allocation; the OS writes inline token data into that allocation.
    unsafe { GetTokenInformation(token, class, null_mut(), 0, &mut size) };
    if !(4..=65536).contains(&size) {
        return Err(UNAVAILABLE);
    }
    let mut buffer = vec![0_u64; (size as usize).div_ceil(8)];
    if unsafe { GetTokenInformation(token, class, buffer.as_mut_ptr().cast(), size, &mut size) }
        == 0
    {
        return Err(UNAVAILABLE);
    }
    Ok(buffer)
}

pub(crate) fn restricted_token() -> Result<OwnedHandle, &'static str> {
    // SAFETY: successful token handles transfer once into OwnedHandle. All SID,
    // ACL and token buffers remain alive through the native calls that use them.
    unsafe {
        let mut raw = null_mut();
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY | TOKEN_DUPLICATE | TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT,
            &mut raw,
        ) == 0
        {
            return Err(UNAVAILABLE);
        }
        let original = OwnedHandle::from_raw_handle(raw);
        let user = token_information(original.as_raw_handle(), TokenUser)?;
        let sid = (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        if IsValidSid(sid) == 0 {
            return Err(UNAVAILABLE);
        }
        let mut admins = [0_u64; 9];
        let mut power = [0_u64; 9];
        for (kind, buffer) in [
            (WinBuiltinAdministratorsSid, &mut admins),
            (WinBuiltinPowerUsersSid, &mut power),
        ] {
            let mut size = 72;
            if CreateWellKnownSid(kind, null_mut(), buffer.as_mut_ptr().cast(), &mut size) == 0 {
                return Err(UNAVAILABLE);
            }
        }
        let groups = [
            SID_AND_ATTRIBUTES {
                Sid: admins.as_mut_ptr().cast(),
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: power.as_mut_ptr().cast(),
                Attributes: 0,
            },
        ];
        if CreateRestrictedToken(
            original.as_raw_handle(),
            DISABLE_MAX_PRIVILEGE,
            2,
            groups.as_ptr(),
            0,
            null(),
            0,
            null(),
            &mut raw,
        ) == 0
        {
            return Err(UNAVAILABLE);
        }
        let token = OwnedHandle::from_raw_handle(raw);
        let mut sid_text = null_mut();
        if ConvertSidToStringSidW(sid, &mut sid_text) == 0 {
            return Err(UNAVAILABLE);
        }
        let sid_allocation = Allocation(sid_text.cast());
        let mut text = Vec::new();
        for index in 0..256 {
            let unit = *sid_text.add(index);
            if unit == 0 {
                break;
            }
            text.push(unit);
        }
        let text = String::from_utf16(&text).map_err(|_| UNAVAILABLE)?;
        drop(sid_allocation);
        let descriptor: Vec<u16> = format!("O:{text}D:P(A;;GA;;;{text})(A;;GA;;;SY)")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let mut allocated = Allocation(null_mut());
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            descriptor.as_ptr(),
            SDDL_REVISION_1,
            &mut allocated.0,
            null_mut(),
        ) == 0
        {
            return Err(UNAVAILABLE);
        }
        let mut present = 0;
        let mut defaulted = 0;
        let mut acl = null_mut();
        if GetSecurityDescriptorDacl(allocated.0, &mut present, &mut acl, &mut defaulted) == 0
            || present == 0
            || acl.is_null()
        {
            return Err(UNAVAILABLE);
        }
        let dacl = TOKEN_DEFAULT_DACL { DefaultDacl: acl };
        let owner = TOKEN_OWNER { Owner: sid };
        if SetTokenInformation(
            token.as_raw_handle(),
            TokenDefaultDacl,
            (&dacl as *const TOKEN_DEFAULT_DACL).cast(),
            std::mem::size_of_val(&dacl) as u32,
        ) == 0
            || SetTokenInformation(
                token.as_raw_handle(),
                TokenOwner,
                (&owner as *const TOKEN_OWNER).cast(),
                std::mem::size_of_val(&owner) as u32,
            ) == 0
        {
            return Err(UNAVAILABLE);
        }
        Ok(token)
    }
}

pub(crate) fn verify_restricted_process(process: HANDLE) -> Result<(), &'static str> {
    // SAFETY: successful token handles transfer once into OwnedHandle. All SID,
    // ACL and token buffers remain alive through the native calls that use them.
    unsafe {
        let mut raw = null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut raw) == 0 {
            return Err(UNAVAILABLE);
        }
        let child = OwnedHandle::from_raw_handle(raw);
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw) == 0 {
            return Err(UNAVAILABLE);
        }
        let current = OwnedHandle::from_raw_handle(raw);
        let child_user = token_information(child.as_raw_handle(), TokenUser)?;
        let child_owner = token_information(child.as_raw_handle(), TokenOwner)?;
        let current_user = token_information(current.as_raw_handle(), TokenUser)?;
        let user = (*child_user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        let owner = (*child_owner.as_ptr().cast::<TOKEN_OWNER>()).Owner;
        let expected = (*current_user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        if IsValidSid(user) == 0 || IsValidSid(owner) == 0 || IsValidSid(expected) == 0 {
            return Err(UNAVAILABLE);
        }
        let same_user = EqualSid(user, expected) != 0;
        let user_owned = EqualSid(owner, expected) != 0;
        let groups = token_information(child.as_raw_handle(), TokenGroups)?;
        let group_info = groups.as_ptr().cast::<TOKEN_GROUPS>();
        let count = (*group_info).GroupCount as usize;
        let offset = std::mem::offset_of!(TOKEN_GROUPS, Groups);
        if count > 4096
            || offset + count * std::mem::size_of::<SID_AND_ATTRIBUTES>() > groups.len() * 8
        {
            return Err(UNAVAILABLE);
        }
        let mut observations = Vec::new();
        for group in std::slice::from_raw_parts(
            groups
                .as_ptr()
                .cast::<u8>()
                .add(offset)
                .cast::<SID_AND_ATTRIBUTES>(),
            count,
        ) {
            if IsValidSid(group.Sid) == 0 {
                return Err(UNAVAILABLE);
            }
            observations.push(WindowsTokenGroup {
                privileged: IsWellKnownSid(group.Sid, WinBuiltinAdministratorsSid) != 0
                    || IsWellKnownSid(group.Sid, WinBuiltinPowerUsersSid) != 0,
                attributes: group.Attributes,
            });
        }
        let mut notify = LUID::default();
        let notify_name: Vec<u16> = "SeChangeNotifyPrivilege"
            .encode_utf16()
            .chain(Some(0))
            .collect();
        if LookupPrivilegeValueW(null(), notify_name.as_ptr(), &mut notify) == 0 {
            return Err(UNAVAILABLE);
        }
        let privileges = token_information(child.as_raw_handle(), TokenPrivileges)?;
        let count = (*privileges.as_ptr().cast::<TOKEN_PRIVILEGES>()).PrivilegeCount as usize;
        let offset = std::mem::offset_of!(TOKEN_PRIVILEGES, Privileges);
        if count > 256
            || offset + count * std::mem::size_of::<LUID_AND_ATTRIBUTES>() > privileges.len() * 8
        {
            return Err(UNAVAILABLE);
        }
        let mut enabled = Vec::new();
        for privilege in std::slice::from_raw_parts(
            privileges
                .as_ptr()
                .cast::<u8>()
                .add(offset)
                .cast::<LUID_AND_ATTRIBUTES>(),
            count,
        ) {
            enabled.push(WindowsTokenPrivilege {
                change_notify: privilege.Luid.LowPart == notify.LowPart
                    && privilege.Luid.HighPart == notify.HighPart,
                attributes: privilege.Attributes,
            });
        }
        verify_windows_initialization_token(same_user, user_owned, &observations, &enabled)
    }
}
