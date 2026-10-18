//! OS randomness for database credentials; representation belongs to native policy.
#[cfg(unix)]
use essential_budget_native::{database_secret_bytes, DatabaseSecret, LocalSecretFailure};
#[cfg(unix)]
use zeroize::Zeroizing;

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
