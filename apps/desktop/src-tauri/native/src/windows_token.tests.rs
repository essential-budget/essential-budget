use super::*;

#[test]
fn only_current_user_owned_restricted_tokens_are_admitted() {
    assert!(verify_windows_initialization_token(true, true, &[], &[]).is_ok());
    for (same_user, user_owned) in [(false, true), (true, false), (false, false)] {
        assert!(verify_windows_initialization_token(same_user, user_owned, &[], &[]).is_err());
    }
}

#[test]
fn privileged_groups_must_be_deny_only_and_not_enabled() {
    for (privileged, attributes, allowed) in [
        (false, 6, true),
        (true, 0x10, true),
        (true, 0x11, true),
        (true, 0, false),
        (true, 6, false),
        (true, 0x12, false),
        (true, 0x14, false),
        (true, 0x16, false),
    ] {
        let group = WindowsTokenGroup {
            privileged,
            attributes,
        };
        assert_eq!(
            verify_windows_initialization_token(true, true, &[group], &[]).is_ok(),
            allowed
        );
    }
}

#[test]
fn only_change_notification_may_remain_enabled() {
    for (change_notify, attributes, allowed) in [
        (false, 0, true),
        (true, 0, true),
        (true, 2, true),
        (false, 2, false),
        (false, 3, false),
        (false, 4, true),
    ] {
        let privilege = WindowsTokenPrivilege {
            change_notify,
            attributes,
        };
        assert_eq!(
            verify_windows_initialization_token(true, true, &[], &[privilege]).is_ok(),
            allowed
        );
    }
}
