//! OS randomness for database credentials; representation belongs to native policy.
#[cfg(any(unix, windows))]
use essential_budget_native::{database_secret_bytes, DatabaseSecret, LocalSecretFailure};
#[cfg(any(unix, windows))]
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

#[cfg(all(target_os = "linux", feature = "linux-secrets"))]
impl DatabaseSecretStore for crate::linux_credentials::LinuxDatabaseSecrets {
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

#[cfg(windows)]
impl DatabaseSecretStore for crate::windows_credentials::WindowsDatabaseSecrets {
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

#[cfg(any(unix, windows))]
pub fn generate_database_secret() -> Result<DatabaseSecret, LocalSecretFailure> {
    generate_with(fill_random)
}

#[cfg(any(unix, windows))]
fn generate_with(
    fill: impl FnOnce(&mut [u8; 32]) -> Result<(), LocalSecretFailure>,
) -> Result<DatabaseSecret, LocalSecretFailure> {
    let mut random = Zeroizing::new([0_u8; 32]);
    fill(&mut random)?;
    let bytes = Zeroizing::new(database_secret_bytes(&random));
    DatabaseSecret::from_stored(bytes.to_vec())
}

#[cfg(unix)]
pub(crate) fn fill_random(random: &mut [u8; 32]) -> Result<(), LocalSecretFailure> {
    // SAFETY: the writable buffer is exactly 32 bytes, below getentropy's
    // 256-byte limit. Failure never falls back to deterministic randomness.
    if unsafe { libc::getentropy(random.as_mut_ptr().cast(), random.len()) } != 0 {
        return Err(LocalSecretFailure::Unavailable);
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) fn fill_random(random: &mut [u8; 32]) -> Result<(), LocalSecretFailure> {
    use windows_sys::Win32::Security::Cryptography::{
        BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    };
    // SAFETY: the system-preferred provider requires a null handle. The writable
    // buffer has the exact advertised size and remains live for this call.
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            random.as_mut_ptr(),
            32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status != 0 {
        return Err(LocalSecretFailure::Unavailable);
    }
    Ok(())
}

#[cfg(all(any(unix, windows), feature = "runtime-probe"))]
pub fn fixture_entropy_failure() -> Result<(), LocalSecretFailure> {
    // A partially filled buffer must never become a credential after an OS
    // failure. This effect substitution is available only to native fixtures.
    let result = generate_with(|random| {
        random.fill(0x5a);
        Err(LocalSecretFailure::Unavailable)
    });
    if matches!(result, Err(LocalSecretFailure::Unavailable)) {
        Ok(())
    } else {
        Err(LocalSecretFailure::InvalidValue)
    }
}
