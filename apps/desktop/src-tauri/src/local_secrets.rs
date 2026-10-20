//! OS randomness for database credentials; representation belongs to native policy.
#[cfg(unix)]
use essential_budget_native::{database_secret_bytes, DatabaseSecret, LocalSecretFailure};
#[cfg(unix)]
use zeroize::Zeroizing;

/// Native effect boundary. Default tests inject synthetic storage; ordinary
/// startup uses the platform's credential store, never test fixture files.
pub trait DatabaseSecretStore {
    fn read(
        &self,
        installation: &str,
        purpose: essential_budget_native::DatabaseSecretPurpose,
    ) -> Result<
        Option<essential_budget_native::DatabaseSecret>,
        essential_budget_native::LocalSecretFailure,
    >;
    fn create(
        &self,
        installation: &str,
        purpose: essential_budget_native::DatabaseSecretPurpose,
        value: &essential_budget_native::DatabaseSecret,
    ) -> Result<(), essential_budget_native::LocalSecretFailure>;
}

#[cfg(target_os = "macos")]
impl DatabaseSecretStore for crate::local_keychain::MacDatabaseSecrets {
    fn read(
        &self,
        installation: &str,
        purpose: essential_budget_native::DatabaseSecretPurpose,
    ) -> Result<
        Option<essential_budget_native::DatabaseSecret>,
        essential_budget_native::LocalSecretFailure,
    > {
        self.read(installation, purpose)
    }
    fn create(
        &self,
        installation: &str,
        purpose: essential_budget_native::DatabaseSecretPurpose,
        value: &essential_budget_native::DatabaseSecret,
    ) -> Result<(), essential_budget_native::LocalSecretFailure> {
        self.create(installation, purpose, value)
    }
}

#[cfg(unix)]
pub fn generate_database_secret() -> Result<DatabaseSecret, LocalSecretFailure> {
    let mut random = Zeroizing::new([0_u8; 32]);
    // SAFETY: the writable buffer is exactly 32 bytes, below getentropy's
    // 256-byte limit. Failure never falls back to deterministic randomness.
    if unsafe { libc::getentropy(random.as_mut_ptr().cast(), random.len()) } != 0 {
        return Err(LocalSecretFailure::Unavailable);
    }
    let bytes = Zeroizing::new(database_secret_bytes(&random));
    DatabaseSecret::from_stored(bytes.to_vec())
}
