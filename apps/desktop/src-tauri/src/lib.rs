pub mod database_resources;
#[cfg(feature = "local-baseline")]
pub const LOCAL_BASELINE_SQL: &str = include_str!(concat!(env!("OUT_DIR"), "/local-baseline.sql"));
#[cfg(all(target_os = "linux", feature = "linux-secrets"))]
pub mod linux_credentials;
#[cfg(all(target_os = "linux", feature = "linux-secrets"))]
mod linux_secret_call;
#[cfg(all(target_os = "linux", feature = "linux-secrets"))]
mod linux_secret_items;
#[cfg(any(unix, windows))]
pub mod local_environment;
#[cfg(any(unix, windows))]
pub mod local_installation;
#[cfg(target_os = "macos")]
pub mod local_keychain;
#[cfg(any(unix, windows))]
pub mod local_libpq;
#[cfg(any(unix, windows))]
pub mod local_libpq_library;
#[cfg(all(any(unix, windows), feature = "local-baseline"))]
pub mod local_runtime;
pub mod local_secrets;
#[cfg(unix)]
pub mod local_sockets;
#[cfg(unix)]
pub mod local_storage;
#[cfg(windows)]
#[path = "windows_storage.rs"]
pub mod local_storage;
#[cfg(all(unix, feature = "local-baseline"))]
pub mod local_supervisor;
#[cfg(windows)]
pub mod windows_credentials;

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

#[cfg(windows)]
mod windows_file_identity;
#[cfg(windows)]
pub mod windows_process;

#[cfg(any(unix, windows))]
mod local_socket_wait;
#[cfg(windows)]
pub mod windows_data_directory;
#[cfg(windows)]
pub mod windows_loopback;

#[cfg(windows)]
mod windows_child_process;
#[cfg(windows)]
pub mod windows_initialization_process;
#[cfg(windows)]
mod windows_initialization_token;
#[cfg(windows)]
pub mod windows_server_process;

#[cfg(windows)]
pub mod windows_initialization;
#[cfg(windows)]
pub mod windows_password_pipe;

#[cfg(windows)]
pub mod windows_fallback;
#[cfg(windows)]
mod windows_known_folder;
#[cfg(windows)]
pub mod windows_locations;
#[cfg(windows)]
mod windows_resource_files;
#[cfg(windows)]
mod windows_resource_tree;
#[cfg(windows)]
pub mod windows_resources;

#[cfg(all(windows, feature = "local-baseline"))]
pub mod windows_supervisor;
