#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod request_slots;
use tauri::Manager;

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
        .invoke_handler(tauri::generate_handler![data_execute])
        .build(tauri::generate_context!())
}

fn main() {
    create_app(tauri::Builder::default())
        .expect("Desktop runtime failed")
        .run(|_, _| {});
}

#[cfg(test)]
#[path = "command.tests.rs"]
mod tests;
