//! Scope, representation and error policy for native database credentials.
use std::ffi::{CStr, CString};
use uuid::Uuid;
use zeroize::Zeroizing;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DatabaseSecretPurpose {
    Supervisor,
    Application,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LocalSecretFailure {
    InvalidScope,
    InvalidValue,
    Missing,
    AlreadyExists,
    InteractionRequired,
    Denied,
    Unavailable,
}

/// Owned credential representation. It intentionally has no Debug or serialization.
pub struct DatabaseSecret(Zeroizing<CString>);

impl DatabaseSecret {
    pub fn from_stored(bytes: Vec<u8>) -> Result<Self, LocalSecretFailure> {
        let bytes = Zeroizing::new(bytes);
        validate_database_secret(&bytes)?;
        // The measured lowercase-hex invariant excludes every interior NUL.
        let value = CString::new(bytes.as_slice()).expect("Validated credential has no NUL");
        Ok(Self(Zeroizing::new(value)))
    }

    pub fn as_c_str(&self) -> &CStr {
        self.0.as_c_str()
    }
}

pub fn database_secret_account(
    installation: &str,
    purpose: DatabaseSecretPurpose,
) -> Result<String, LocalSecretFailure> {
    let id = Uuid::parse_str(installation).map_err(|_| LocalSecretFailure::InvalidScope)?;
    if id.is_nil() || id.to_string() != installation {
        return Err(LocalSecretFailure::InvalidScope);
    }
    let purpose = match purpose {
        DatabaseSecretPurpose::Supervisor => "supervisor",
        DatabaseSecretPurpose::Application => "application",
    };
    Ok(format!("v1/{installation}/{purpose}"))
}

pub fn database_secret_bytes(random: &[u8; 32]) -> [u8; 64] {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut result = [0_u8; 64];
    for (index, value) in random.iter().enumerate() {
        result[index * 2] = HEX[usize::from(value >> 4)];
        result[index * 2 + 1] = HEX[usize::from(value & 15)];
    }
    result
}

pub fn validate_database_secret(value: &[u8]) -> Result<(), LocalSecretFailure> {
    if value.len() != 64
        || !value
            .iter()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(byte))
    {
        Err(LocalSecretFailure::InvalidValue)
    } else {
        Ok(())
    }
}

pub fn macos_secret_failure(code: i32) -> LocalSecretFailure {
    match code {
        -25300 => LocalSecretFailure::Missing,
        -25299 => LocalSecretFailure::AlreadyExists,
        -25308 => LocalSecretFailure::InteractionRequired,
        -128 | -25293 => LocalSecretFailure::Denied,
        _ => LocalSecretFailure::Unavailable,
    }
}

pub fn windows_secret_failure(code: u32) -> LocalSecretFailure {
    match code {
        1168 => LocalSecretFailure::Missing,
        5 => LocalSecretFailure::Denied,
        _ => LocalSecretFailure::Unavailable,
    }
}

/// Native error domains are registered at runtime, so their observed identifiers
/// are explicit inputs. Missing is established only by a complete empty search.
pub fn linux_secret_failure(
    domain: u32,
    code: i32,
    secret_domain: u32,
    io_domain: u32,
    dbus_domain: u32,
) -> LocalSecretFailure {
    if domain == secret_domain {
        match code {
            2 => LocalSecretFailure::InteractionRequired,
            4 => LocalSecretFailure::AlreadyExists,
            _ => LocalSecretFailure::Unavailable,
        }
    } else if domain == io_domain {
        match code {
            14 | 19 => LocalSecretFailure::Denied,
            _ => LocalSecretFailure::Unavailable,
        }
    } else if domain == dbus_domain {
        match code {
            9 | 10 => LocalSecretFailure::Denied,
            _ => LocalSecretFailure::Unavailable,
        }
    } else {
        LocalSecretFailure::Unavailable
    }
}

pub fn windows_database_secret_target(
    installation: &str,
    purpose: DatabaseSecretPurpose,
) -> Result<Vec<u16>, LocalSecretFailure> {
    let account = database_secret_account(installation, purpose)?;
    Ok(
        format!("org.essentialbudget.desktop.local-postgres/{account}")
            .encode_utf16()
            .chain(Some(0))
            .collect(),
    )
}

#[cfg(test)]
#[path = "local_secrets.tests.rs"]
mod tests;
