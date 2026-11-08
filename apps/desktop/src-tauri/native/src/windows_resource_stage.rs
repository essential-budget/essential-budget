//! Durable resource-copy intent. This record grants no database authority.
use crate::resources::sha256;
use serde_json::{json, Value};

pub const MAX_RESOURCE_STAGE_BYTES: usize = 1024;
const INVALID: &str = "Invalid Windows resource staging";

pub(crate) fn canonical_stage_id(value: &str) -> Result<(), &'static str> {
    let id = uuid::Uuid::parse_str(value).map_err(|_| INVALID)?;
    if id.is_nil() || id.to_string() != value {
        return Err(INVALID);
    }
    Ok(())
}

/// The volume serial and file-index halves come from the existing native handle
/// identity observation. Path text and a directory's contents cannot supply them.
pub type ResourceDirectoryIdentity = (u32, u32, u32);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WindowsResourceStage {
    stage: String,
    manifest_sha256: String,
    directory: Option<ResourceDirectoryIdentity>,
}

impl WindowsResourceStage {
    pub fn from_random(random: [u8; 16], manifest_sha256: &str) -> Result<Self, &'static str> {
        Self::reserve(
            &uuid::Builder::from_random_bytes(random)
                .into_uuid()
                .to_string(),
            manifest_sha256,
        )
    }

    /// Persist this intent before creating the fixed, nonce-addressed directory.
    /// An interrupted unbound directory must be verified private and empty before
    /// binding it. Nonempty unbound contents never become owned through adoption.
    pub fn reserve(stage: &str, manifest_sha256: &str) -> Result<Self, &'static str> {
        canonical_stage_id(stage)?;
        if !sha256(manifest_sha256) {
            return Err(INVALID);
        }
        Ok(Self {
            stage: stage.into(),
            manifest_sha256: manifest_sha256.into(),
            directory: None,
        })
    }

    pub fn stage(&self) -> &str {
        &self.stage
    }

    pub fn manifest_sha256(&self) -> &str {
        &self.manifest_sha256
    }

    pub fn directory(&self) -> Option<ResourceDirectoryIdentity> {
        self.directory
    }

    /// Persist the bound record before copying any bytes. Identity is immutable;
    /// recovery compares the observed native handle with this exact tuple.
    pub fn bind(&self, directory: ResourceDirectoryIdentity) -> Result<Self, &'static str> {
        if self.directory.is_some() || (directory.1 == 0 && directory.2 == 0) {
            return Err(INVALID);
        }
        Ok(Self {
            directory: Some(directory),
            ..self.clone()
        })
    }

    pub fn encode(&self) -> Vec<u8> {
        json!({
            "format": 1,
            "stage": self.stage,
            "manifestSha256": self.manifest_sha256,
            "directory": self.directory,
        })
        .to_string()
        .into_bytes()
    }

    pub fn parse(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() > MAX_RESOURCE_STAGE_BYTES {
            return Err(INVALID);
        }
        let value: Value = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
        let object = value.as_object().ok_or(INVALID)?;
        if object.len() != 4 || value["format"].as_u64() != Some(1) {
            return Err(INVALID);
        }
        let text = |key| value.get(key).and_then(Value::as_str).ok_or(INVALID);
        let mut record = Self::reserve(text("stage")?, text("manifestSha256")?)?;
        match value.get("directory").ok_or(INVALID)? {
            Value::Null => (),
            Value::Array(parts) if parts.len() == 3 => {
                let number = |index: usize| {
                    parts[index]
                        .as_u64()
                        .and_then(|value| u32::try_from(value).ok())
                        .ok_or(INVALID)
                };
                record = record.bind((number(0)?, number(1)?, number(2)?))?;
            }
            _ => return Err(INVALID),
        }
        // One native writer, one canonical representation: duplicate keys,
        // alternate numeric forms and unknown fields never gain authority.
        if record.encode() != bytes {
            return Err(INVALID);
        }
        Ok(record)
    }
}

#[cfg(test)]
#[path = "windows_resource_stage.tests.rs"]
mod tests;
