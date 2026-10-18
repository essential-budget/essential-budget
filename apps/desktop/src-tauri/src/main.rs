#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hosted_http;
mod request_slots;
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
    Ok(essential_budget_native::runtime_unavailable_response(
        &payload,
        &essential_budget_native::NativeCaller {
            label: window.label(),
            scheme: url.scheme(),
            host: url.host_str(),
            port: url.port(),
            username: url.username(),
            password: url.password(),
        },
    ))
}

fn create_app<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
) -> Result<tauri::App<R>, tauri::Error> {
    builder
        .manage(request_slots::RequestSlots::default())
        .manage(hosted_http::client().ok())
        .setup(|_app| {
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
                _app.manage(checked);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![data_execute, hosted_data_execute])
        .build(tauri::generate_context!())
}

fn main() {
    #[cfg(all(feature = "bundled-database", unix))]
    let environment =
        match essential_budget_desktop::local_environment::LocalEnvironment::at_process_entry() {
            Ok(environment) => environment,
            Err(message) => {
                eprintln!("{message}");
                std::process::exit(1);
            }
        };
    let builder = tauri::Builder::default();
    #[cfg(all(feature = "bundled-database", unix))]
    let builder = builder.manage(environment);
    create_app(builder)
        .expect("Desktop runtime failed")
        .run(|_, _| {});
}

#[cfg(test)]
#[path = "command.tests.rs"]
mod tests;
