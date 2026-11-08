//! Opt-in packaged WebDriver fixture. Never compiled into production packages.
//! The compiled synthetic app identifier must match pre-reserved installation
//! metadata before the real lifecycle may run in its normal OS app-data path.
use essential_budget_desktop::local_installation::InstallationObservation;
#[cfg(windows)]
use essential_budget_desktop::windows_locations::WindowsInstallationLocations;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use essential_budget_desktop::{local_installation, local_storage::LocalStorageLock};
use essential_budget_native::{database_secret_account, DatabaseSecretPurpose};
use tauri::Manager;

const PREFIX: &str = "org.essentialbudget.lifecycle.";
const INVALID: &str = "Invalid packaged lifecycle fixture";

pub fn configure<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    context: &tauri::Context<R>,
) -> Result<tauri::Builder<R>, tauri::Error> {
    let installation = context
        .config()
        .identifier
        .strip_prefix(PREFIX)
        .ok_or_else(|| std::io::Error::other(INVALID))?;
    database_secret_account(installation, DatabaseSecretPurpose::Supervisor)
        .map_err(|_| std::io::Error::other(INVALID))?;
    let port = std::env::var("EB_LIFECYCLE_DRIVER_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .filter(|value| *value >= 1024)
        .ok_or_else(|| std::io::Error::other(INVALID))?;
    Ok(builder.plugin(tauri_plugin_wdio_webdriver::init_with_port(port)))
}

pub fn verify<R: tauri::Runtime>(app: &tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let installation = app
        .config()
        .identifier
        .strip_prefix(PREFIX)
        .ok_or(INVALID)?;
    let directory = app.path().app_local_data_dir()?;
    #[cfg(any(target_os = "linux", windows))]
    let directory = directory.join("database");
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let lease = LocalStorageLock::acquire(&directory)?;
    #[cfg(windows)]
    let mut lease = WindowsInstallationLocations::acquire(&directory)?;
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let observation = local_installation::inspect(&lease)?;
    #[cfg(windows)]
    let observation = lease.access().inspect()?;
    match observation {
        InstallationObservation::Committed(record) if record.installation() == installation => (),
        _ => return Err(INVALID.into()),
    }
    lease.release()?;
    Ok(())
}
