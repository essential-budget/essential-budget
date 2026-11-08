use super::*;

#[test]
fn retains_all_random_bits_in_one_short_canonical_component() {
    for (random, expected) in [
        ([0; 16], "eb-pg-00000000000000000000000000000000"),
        ([255; 16], "eb-pg-ffffffffffffffffffffffffffffffff"),
        (
            std::array::from_fn(|index| u8::try_from(index).unwrap()),
            "eb-pg-000102030405060708090a0b0c0d0e0f",
        ),
    ] {
        let name = LocalSocketName::from_random(random);
        assert_eq!(name.as_str(), expected);
        assert_eq!(LocalSocketName::parse(expected), Ok(name));
        assert_eq!(expected.len(), 38);
    }
}

#[test]
fn refuses_paths_aliases_noncanonical_case_and_malformed_names() {
    for value in [
        "",
        "eb-pg-",
        "unrelated",
        "../eb-pg-00000000000000000000000000000000",
        "/tmp/eb-pg-00000000000000000000000000000000",
        "eb-pg-00000000000000000000000000000000/other",
        "eb-pg-FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF",
        "eb-pg-00000000-0000-0000-0000-000000000000",
        "eb-pg-{00000000-0000-0000-0000-000000000000}",
        "eb-pg-0000000000000000000000000000000g",
        "eb-pg-00000000000000000000000000000000\0",
    ] {
        assert_eq!(
            LocalSocketName::parse(value),
            Err("Invalid local socket name")
        );
    }
}
