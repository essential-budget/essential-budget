//! Portable names for private native socket namespaces, never arbitrary paths.
use uuid::Uuid;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalSocketName(String);

impl LocalSocketName {
    /// All 128 supplied random bits remain in the namespace; no UUID version
    /// bits are overwritten. Randomness belongs to the native effect boundary.
    pub fn from_random(bytes: [u8; 16]) -> Self {
        Self(format!("eb-pg-{}", Uuid::from_bytes(bytes).simple()))
    }

    pub fn parse(value: &str) -> Result<Self, &'static str> {
        let suffix = value
            .strip_prefix("eb-pg-")
            .ok_or("Invalid local socket name")?;
        let id = Uuid::parse_str(suffix).map_err(|_| "Invalid local socket name")?;
        let name = Self::from_random(*id.as_bytes());
        if name.as_str() == value {
            Ok(name)
        } else {
            Err("Invalid local socket name")
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[cfg(test)]
#[path = "local_sockets.tests.rs"]
mod tests;
