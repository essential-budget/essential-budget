pub mod database_resources;
#[cfg(unix)]
pub mod local_environment;
#[cfg(target_os = "macos")]
pub mod local_keychain;
#[cfg(unix)]
pub mod local_libpq;
pub mod local_secrets;
#[cfg(unix)]
pub mod local_sockets;
#[cfg(unix)]
pub mod local_storage;

#[cfg(feature = "bundled-database")]
pub fn verify_packaged_database(
    root: &std::path::Path,
) -> Result<database_resources::VerifiedResources, &'static str> {
    let plan = essential_budget_native::resource_plan(
        essential_budget_native::POSTGRES_RESOURCE_POLICY,
        env!("EB_DATABASE_TARGET"),
    )?;
    database_resources::verify_bundle(root, &plan, env!("EB_DATABASE_MANIFEST_SHA256"))
}
