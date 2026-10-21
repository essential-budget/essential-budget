use super::*;
use serde_json::{json, Value};
use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};

const ID: &str = "00000000-0000-4000-8000-000000000001";

fn invoke(label: &str, origin: &str, command: &str, payload: &str) -> Result<Value, Value> {
    let app = create_app(mock_builder()).expect("mock application");
    invoke_in(&app, label, origin, command, payload)
}

fn invoke_in(
    app: &tauri::App<tauri::test::MockRuntime>,
    label: &str,
    origin: &str,
    command: &str,
    payload: &str,
) -> Result<Value, Value> {
    let window = tauri::WebviewWindowBuilder::new(app, label, Default::default())
        .build()
        .expect("mock webview");
    get_ipc_response(
        &window,
        tauri::webview::InvokeRequest {
            cmd: command.to_owned(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: origin.parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(json!({"payload":payload})),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_owned(),
        },
    )
    .map(|body| serde_json::from_str(&body.deserialize::<String>().unwrap()).unwrap())
}

#[test]
fn rejects_busy_invocations_before_parsing_payloads() {
    let app = create_app(mock_builder()).expect("mock application");
    let slots = app.state::<request_slots::RequestSlots>();
    let held: Vec<_> = (0..4).map(|_| slots.acquire().unwrap()).collect();
    assert_eq!(
        invoke_in(&app, "main", local_origin(), "data_execute", "{"),
        Err(json!({"code":"retry_later","parameters":{},"retryable":true}))
    );
    drop(held);
}

fn local_origin() -> &'static str {
    if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    }
}

#[test]
fn actual_command_manifest_allows_only_the_bundled_main_window() {
    let payload = json!({"protocolVersion":1,"callId":ID,"operation":"bootstrap","context":{"connectionId":ID,"generation":1,"mode":"local"},"request":null}).to_string();
    let response =
        invoke("main", local_origin(), "data_execute", &payload).expect("allowed command");
    assert_eq!(
        response,
        json!({"protocolVersion":1,"callId":ID,"status":"error","error":{"code":"capability_unavailable","parameters":{},"retryable":false}})
    );
    assert!(invoke("other", local_origin(), "data_execute", &payload).is_err());
    assert!(invoke("main", "https://example.invalid", "data_execute", &payload).is_err());
}

#[test]
fn command_boundary_refuses_malformed_payloads_and_unregistered_operations() {
    let response = invoke("main", local_origin(), "data_execute", "{").expect("sanitized response");
    assert_eq!(
        response,
        json!({"protocolVersion":1,"callId":null,"status":"error","error":{"code":"invalid_input","parameters":{},"retryable":false}})
    );
    for command in ["execute_sql", "run_shell", "read_file"] {
        assert!(invoke("main", local_origin(), command, "{}").is_err());
    }
}

#[test]
fn hosted_command_permissions_and_validation_precede_network_io() {
    assert_eq!(
        invoke("main", local_origin(), "hosted_data_execute", "{"),
        Err(json!({"code":"invalid_input","parameters":{},"retryable":false}))
    );
    assert!(invoke("other", local_origin(), "hosted_data_execute", "{").is_err());
    assert!(invoke(
        "main",
        "https://example.invalid",
        "hosted_data_execute",
        "{"
    )
    .is_err());
    let app = create_app(mock_builder()).unwrap();
    let slots = app.state::<request_slots::RequestSlots>();
    let held: Vec<_> = (0..4).map(|_| slots.acquire().unwrap()).collect();
    assert_eq!(
        invoke_in(&app, "main", local_origin(), "hosted_data_execute", "{"),
        Err(json!({"code":"retry_later","parameters":{},"retryable":true}))
    );
    drop(held);
}

#[test]
fn progress_bypasses_busy_startup_slots_but_keeps_caller_and_payload_checks() {
    let payload = json!({"protocolVersion":1,"callId":ID,"operation":"bootstrap","context":{"connectionId":ID,"generation":1,"mode":"local"},"request":null}).to_string();
    let app = create_app(mock_builder()).unwrap();
    let slots = app.state::<request_slots::RequestSlots>();
    let held: Vec<_> = (0..4).map(|_| slots.acquire().unwrap()).collect();
    let reply = invoke_in(
        &app,
        "main",
        local_origin(),
        "local_startup_progress",
        &payload,
    )
    .unwrap();
    assert_eq!(reply["error"]["code"], "capability_unavailable");
    assert_eq!(
        invoke("main", local_origin(), "local_startup_progress", "{").unwrap()["error"]["code"],
        "invalid_input"
    );
    assert!(invoke("other", local_origin(), "local_startup_progress", &payload).is_err());
    assert!(invoke(
        "main",
        "https://example.invalid",
        "local_startup_progress",
        &payload
    )
    .is_err());
    drop(held);
}
