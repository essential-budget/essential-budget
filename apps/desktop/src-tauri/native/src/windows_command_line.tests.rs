use super::*;
fn units(value: &str) -> Vec<u16> {
    value.encode_utf16().collect()
}
#[test]
fn fixed_expected_arguments_preserve_unicode_empty_quotes_and_slashes() {
    for (input, expected) in [
        ("", "\"app.exe\" \"\"\0"),
        ("plain", "\"app.exe\" \"plain\"\0"),
        ("spaces ñ 数据", "\"app.exe\" \"spaces ñ 数据\"\0"),
        ("a\\b", "\"app.exe\" \"a\\b\"\0"),
        ("a\"b", "\"app.exe\" \"a\\\"b\"\0"),
        ("a\\\"b", "\"app.exe\" \"a\\\\\\\"b\"\0"),
        ("a\\", "\"app.exe\" \"a\\\\\"\0"),
    ] {
        assert_eq!(
            windows_command_line(&units("app.exe"), &[units(input)]).unwrap(),
            units(expected)
        );
    }
    assert_eq!(
        windows_command_line(&units("a b.exe"), &[]).unwrap(),
        units("\"a b.exe\"\0")
    );
    assert_eq!(
        windows_command_line(&units("a"), &[vec![0xd800]]).unwrap(),
        vec![34, 97, 34, 32, 34, 0xd800, 34, 0]
    );
}
#[test]
fn invalid_application_and_embedded_nuls_are_refused() {
    for value in [vec![], vec![0], vec![34], vec![97; 32765]] {
        assert!(windows_command_line(&value, &[]).is_err());
    }
    for value in [vec![0], vec![97; 32765]] {
        assert!(windows_command_line(&units("a"), &[value]).is_err());
    }
}
#[test]
fn total_length_accounts_for_quotes_spaces_escaping_and_terminator() {
    assert_eq!(
        windows_command_line(&vec![97; 32764], &[]).unwrap().len(),
        32767
    );
    assert_eq!(
        windows_command_line(&units("a"), &[vec![97; 32760]])
            .unwrap()
            .len(),
        32767
    );
    assert!(windows_command_line(&units("a"), &[vec![97; 32761]]).is_err());
    assert!(windows_command_line(&units("a"), &[vec![92; 16381]]).is_err());
    assert!(windows_command_line(&units("a"), &vec![vec![]; 10922]).is_err());
}
