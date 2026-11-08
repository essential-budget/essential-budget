//! Policy shared by native local connection setup and its isolated process tests.

pub fn postgres_environment_name(name: &[u8]) -> bool {
    name.get(..2)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"PG"))
}

/// Reserve room for the fixed PostgreSQL socket suffix on every supported Unix
/// target. Long app-data paths use a separate short private socket directory.
pub fn local_socket_path(path: &[u8]) -> Result<(), &'static str> {
    if path.first() != Some(&b'/') || path.len() > 80 || path.contains(&0) || path.contains(&b',') {
        Err("Invalid local socket")
    } else {
        Ok(())
    }
}

#[cfg(test)]
#[path = "local_connection.tests.rs"]
mod tests;
