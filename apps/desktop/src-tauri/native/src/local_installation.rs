//! Installation metadata policy. It records native setup progress, never secrets.
use crate::local_secrets::{database_secret_account, DatabaseSecretPurpose};
use crate::local_sockets::LocalSocketName;
use serde_json::{json, Value};

pub const MAX_INSTALLATION_BYTES: usize = 1024;
const INVALID: &str = "Invalid local installation metadata";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InitializationStage {
    Reserved,
    CredentialsReady,
    ClusterInitializing,
    ClusterReady,
    SchemaReady,
    Ready,
}

impl InitializationStage {
    fn name(self) -> &'static str {
        match self {
            Self::Reserved => "reserved",
            Self::CredentialsReady => "credentials-ready",
            Self::ClusterInitializing => "cluster-initializing",
            Self::ClusterReady => "cluster-ready",
            Self::SchemaReady => "schema-ready",
            Self::Ready => "ready",
        }
    }

    fn parse(value: &str) -> Result<Self, &'static str> {
        match value {
            "reserved" => Ok(Self::Reserved),
            "credentials-ready" => Ok(Self::CredentialsReady),
            "cluster-initializing" => Ok(Self::ClusterInitializing),
            "cluster-ready" => Ok(Self::ClusterReady),
            "schema-ready" => Ok(Self::SchemaReady),
            "ready" => Ok(Self::Ready),
            _ => Err(INVALID),
        }
    }

    fn follows(self, previous: Self) -> bool {
        matches!(
            (previous, self),
            (Self::Reserved, Self::CredentialsReady)
                | (Self::CredentialsReady, Self::ClusterInitializing)
                | (Self::ClusterInitializing, Self::ClusterReady)
                | (Self::ClusterReady, Self::SchemaReady)
                | (Self::SchemaReady, Self::Ready)
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalDatabaseIdentity {
    instance: String,
    user: String,
}

impl LocalDatabaseIdentity {
    /// Fixed native identity response, validated before it enters durable state.
    pub fn from_database(value: &str) -> Result<Self, &'static str> {
        let (instance, user) = value.split_once('/').ok_or(INVALID)?;
        Self::new(instance, user)
    }

    pub fn new(instance: &str, user: &str) -> Result<Self, &'static str> {
        canonical_id(instance)?;
        canonical_id(user)?;
        Ok(Self {
            instance: instance.into(),
            user: user.into(),
        })
    }

    pub fn instance(&self) -> &str {
        &self.instance
    }
    pub fn user(&self) -> &str {
        &self.user
    }
}

fn canonical_id(value: &str) -> Result<(), &'static str> {
    database_secret_account(value, DatabaseSecretPurpose::Supervisor)
        .map(|_| ())
        .map_err(|_| INVALID)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalInstallation {
    installation: String,
    socket: LocalSocketName,
    stage: InitializationStage,
    identity: Option<LocalDatabaseIdentity>,
}

impl LocalInstallation {
    pub fn from_random(random: [u8; 16], socket: LocalSocketName) -> Self {
        Self {
            installation: uuid::Builder::from_random_bytes(random)
                .into_uuid()
                .to_string(),
            socket,
            stage: InitializationStage::Reserved,
            identity: None,
        }
    }

    pub fn reserve(installation: &str, socket: LocalSocketName) -> Result<Self, &'static str> {
        canonical_id(installation)?;
        Ok(Self {
            installation: installation.into(),
            socket,
            stage: InitializationStage::Reserved,
            identity: None,
        })
    }

    pub fn installation(&self) -> &str {
        &self.installation
    }
    pub fn socket(&self) -> &LocalSocketName {
        &self.socket
    }
    pub fn stage(&self) -> InitializationStage {
        self.stage
    }
    pub fn identity(&self) -> Option<&LocalDatabaseIdentity> {
        self.identity.as_ref()
    }

    /// A caller advances only after the preceding stage's actual effects are
    /// confirmed. This policy enforces order and immutable physical/logical scope.
    pub fn advance(
        &self,
        stage: InitializationStage,
        identity: Option<LocalDatabaseIdentity>,
    ) -> Result<Self, &'static str> {
        let next = Self {
            stage,
            identity,
            ..self.clone()
        };
        if next.follows(Some(self)) {
            Ok(next)
        } else {
            Err(INVALID)
        }
    }

    pub fn follows(&self, previous: Option<&Self>) -> bool {
        let identity_required = matches!(
            self.stage,
            InitializationStage::SchemaReady | InitializationStage::Ready
        );
        if identity_required != self.identity.is_some() {
            return false;
        }
        match previous {
            None => self.stage == InitializationStage::Reserved,
            Some(previous) => {
                self.installation == previous.installation
                    && self.socket == previous.socket
                    && self.stage.follows(previous.stage)
                    && previous
                        .identity
                        .as_ref()
                        .is_none_or(|identity| self.identity.as_ref() == Some(identity))
            }
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        json!({
            "format": 1,
            "installation": self.installation,
            "socket": self.socket.as_str(),
            "stage": self.stage.name(),
            "identity": self.identity.as_ref().map(|identity| json!({
                "instance": identity.instance,
                "user": identity.user,
            })),
        })
        .to_string()
        .into_bytes()
    }

    pub fn parse(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() > MAX_INSTALLATION_BYTES {
            return Err(INVALID);
        }
        let value: Value = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
        let object = value.as_object().ok_or(INVALID)?;
        if object.len() != 5 || value["format"].as_u64() != Some(1) {
            return Err(INVALID);
        }
        let text = |key| value.get(key).and_then(Value::as_str).ok_or(INVALID);
        let mut record = Self::reserve(
            text("installation")?,
            LocalSocketName::parse(text("socket")?).map_err(|_| INVALID)?,
        )?;
        record.stage = InitializationStage::parse(text("stage")?)?;
        record.identity = match value.get("identity").ok_or(INVALID)? {
            Value::Null => None,
            Value::Object(identity) if identity.len() == 2 => Some(LocalDatabaseIdentity::new(
                identity
                    .get("instance")
                    .and_then(Value::as_str)
                    .ok_or(INVALID)?,
                identity
                    .get("user")
                    .and_then(Value::as_str)
                    .ok_or(INVALID)?,
            )?),
            _ => return Err(INVALID),
        };
        if matches!(
            record.stage,
            InitializationStage::SchemaReady | InitializationStage::Ready
        ) != record.identity.is_some()
        {
            return Err(INVALID);
        }
        // This file has one writer and one exact encoding. Reject duplicate keys
        // and alternative encodings instead of interpreting ambiguous metadata.
        if record.encode() != bytes {
            return Err(INVALID);
        }
        Ok(record)
    }
}

#[cfg(test)]
#[path = "local_installation.tests.rs"]
mod tests;
