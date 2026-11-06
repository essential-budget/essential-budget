#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hosted_http;
#[cfg(all(
    feature = "native-lifecycle-test",
    any(target_os = "macos", target_os = "linux", windows)
))]
mod lifecycle_fixture;
mod request_slots;
#[cfg(all(
    feature = "native-lifecycle-test",
    not(any(target_os = "macos", target_os = "linux", windows))
))]
compile_error!("Packaged local lifecycle fixture currently requires macOS, Linux or Windows");
use tauri::Manager;

#[tauri::command]
async fn hosted_data_execute<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    payload: String,
) -> Result<String, essential_budget_native::NativeFailure> {
    let slots = window.state::<request_slots::RequestSlots>();
    let _admission = slots
        .acquire()
        .ok_or_else(essential_budget_native::retryable_failure)?;
    let url = window
        .url()
        .map_err(|_| essential_budget_native::retryable_failure())?;
    let request = essential_budget_native::hosted_request(
        &payload,
        &essential_budget_native::NativeCaller {
            label: window.label(),
            scheme: url.scheme(),
            host: url.host_str(),
            port: url.port(),
            username: url.username(),
            password: url.password(),
        },
    )?;
    let client = window.state::<Option<reqwest::Client>>();
    let client = client
        .as_ref()
        .ok_or_else(essential_budget_native::retryable_failure)?;
    hosted_http::execute(client, request)
        .await
        .map_err(Into::into)
}

#[tauri::command]
async fn data_execute<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    payload: String,
) -> Result<String, essential_budget_native::NativeFailure> {
    let slots = window.state::<request_slots::RequestSlots>();
    let _admission = slots
        .acquire()
        .ok_or_else(essential_budget_native::retryable_failure)?;
    let Ok(url) = window.url() else {
        return Err(essential_budget_native::retryable_failure());
    };
    let request = match essential_budget_native::local_request(
        &payload,
        &essential_budget_native::NativeCaller {
            label: window.label(),
            scheme: url.scheme(),
            host: url.host_str(),
            port: url.port(),
            username: url.username(),
            password: url.password(),
        },
    ) {
        Ok(request) => request,
        Err(reply) => return Ok(reply),
    };
    #[cfg(all(
        feature = "bundled-database",
        any(target_os = "macos", target_os = "linux", windows)
    ))]
    if let Some(runtime) =
        window.try_state::<std::sync::Arc<essential_budget_desktop::local_runtime::LocalRuntime>>()
    {
        let runtime = std::sync::Arc::clone(&runtime);
        return tauri::async_runtime::spawn_blocking(move || runtime.execute(request))
            .await
            .map_err(|_| essential_budget_native::retryable_failure());
    }
    Ok(essential_budget_native::unavailable_reply(&request))
}

/// A small read-only snapshot stays available while all startup slots are held.
#[tauri::command]
async fn local_startup_progress<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    payload: String,
) -> Result<String, essential_budget_native::NativeFailure> {
    let url = window
        .url()
        .map_err(|_| essential_budget_native::retryable_failure())?;
    let request = match essential_budget_native::local_request(
        &payload,
        &essential_budget_native::NativeCaller {
            label: window.label(),
            scheme: url.scheme(),
            host: url.host_str(),
            port: url.port(),
            username: url.username(),
            password: url.password(),
        },
    ) {
        Ok(request) => request,
        Err(reply) => return Ok(reply),
    };
    #[cfg(all(
        feature = "bundled-database",
        any(target_os = "macos", target_os = "linux", windows)
    ))]
    if let Some(runtime) =
        window.try_state::<std::sync::Arc<essential_budget_desktop::local_runtime::LocalRuntime>>()
    {
        return Ok(runtime.progress_reply(&request));
    }
    Ok(essential_budget_native::unavailable_reply(&request))
}

fn create_app<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
) -> Result<tauri::App<R>, tauri::Error> {
    let context = tauri::generate_context!();
    #[cfg(all(
        feature = "native-lifecycle-test",
        any(target_os = "macos", target_os = "linux", windows)
    ))]
    let builder = lifecycle_fixture::configure(builder, &context)?;
    builder
        .manage(request_slots::RequestSlots::default())
        .manage(hosted_http::client().ok())
        .setup(|_app| {
            #[cfg(all(feature = "native-lifecycle-test", any(target_os = "macos", target_os = "linux", windows)))]
            lifecycle_fixture::verify(_app)?;
            #[cfg(feature = "bundled-database")]
            {
                let checked = _app
                    .path()
                    .resource_dir()
                    .map_err(|_| "Database resource directory is unavailable")
                    .and_then(|directory| {
                        essential_budget_desktop::verify_packaged_database(
                            &directory.join("postgres"),
                        )
                    });
                #[cfg(any(target_os = "macos", target_os = "linux", windows))]
                if checked.is_ok() {
                    if let (Some(environment), Ok(resources), Ok(installation)) = (
                        _app.try_state::<essential_budget_desktop::local_environment::LocalEnvironment>(),
                        _app.path().resource_dir(),
                        _app.path().app_local_data_dir(),
                    ) {
                        #[cfg(target_os = "linux")]
                        let coordination = installation.with_file_name(format!("{}.credentials", _app.config().identifier));
                        // WebViews own entries in the Linux and Windows application directory.
                        // The supervisor requires its own private, otherwise vacant leaf.
                        #[cfg(any(target_os = "linux", windows))]
                        let installation = installation.join("database");
                        let config = essential_budget_desktop::local_runtime::LocalRuntimeConfig {
                            resources: resources.join("postgres"),
                            target: env!("EB_DATABASE_TARGET").into(),
                            manifest_sha256: env!("EB_DATABASE_MANIFEST_SHA256").into(),
                            installation,
                        };
                        #[cfg(target_os = "macos")]
                        let runtime = essential_budget_desktop::local_runtime::LocalRuntime::new(
                            config, *environment,
                            || essential_budget_desktop::local_keychain::MacDatabaseSecrets::open_default().map_err(|_| "Local credentials unavailable"),
                        );
                        #[cfg(windows)]
                        let runtime = essential_budget_desktop::local_runtime::LocalRuntime::new(
                            config, *environment,
                            || essential_budget_desktop::windows_credentials::WindowsDatabaseSecrets::open_default().map_err(|_| "Local credentials unavailable"),
                        );
                        #[cfg(target_os = "linux")]
                        let runtime = essential_budget_desktop::local_runtime::LocalRuntime::new_cancellable(
                            config, *environment,
                            move |shutdown| Ok(essential_budget_desktop::linux_credentials::LinuxDatabaseSecrets::new(coordination.clone(), shutdown)),
                        );
                        if let Ok(runtime) = runtime {
                            _app.manage(std::sync::Arc::new(runtime));
                        }
                    }
                }
                _app.manage(checked);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![data_execute, hosted_data_execute, local_startup_progress])
        .build(context)
}

fn main() {
    #[cfg(all(feature = "bundled-database", any(unix, windows)))]
    let environment =
        match essential_budget_desktop::local_environment::LocalEnvironment::at_process_entry() {
            Ok(environment) => environment,
            Err(message) => {
                eprintln!("{message}");
                std::process::exit(1);
            }
        };
    let builder = tauri::Builder::default();
    #[cfg(all(feature = "bundled-database", any(unix, windows)))]
    let builder = builder.manage(environment);
    create_app(builder)
        .expect("Desktop runtime failed")
        .run(|_app, _event| {
            #[cfg(all(feature = "bundled-database", any(target_os = "macos", target_os = "linux", windows)))]
            if matches!(_event, tauri::RunEvent::Exit) {
                if let Some(runtime) = _app.try_state::<std::sync::Arc<essential_budget_desktop::local_runtime::LocalRuntime>>() {
                    if runtime.shutdown().is_err() { eprintln!("Local database shutdown incomplete"); }
                }
            }
        });
}

#[cfg(test)]
#[path = "command.tests.rs"]
mod tests;
