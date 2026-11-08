use serde_json::{json, Map, Value};
use uuid::{Uuid, Variant};

const MAX_MESSAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

/// Validated isolation metadata, never authority to choose a database actor.
pub struct DataRequest {
    pub call_id: String,
    pub operation: String,
    pub context: Value,
    pub request: Value,
}

/// Captured by the shell from its actual WebView, never from command arguments.
pub struct NativeCaller<'a> {
    pub label: &'a str,
    pub scheme: &'a str,
    pub host: Option<&'a str>,
    pub port: Option<u16>,
    pub username: &'a str,
    pub password: Option<&'a str>,
}

pub(crate) fn local_main_caller(caller: &NativeCaller<'_>) -> bool {
    caller.label == "main"
        && caller.port.is_none()
        && caller.username.is_empty()
        && caller.password.is_none()
        && matches!(
            (caller.scheme, caller.host),
            ("tauri", Some("localhost")) | ("http", Some("tauri.localhost"))
        )
}

pub(crate) fn canonical_uuid(value: &str) -> bool {
    let Ok(id) = Uuid::try_parse(value) else {
        return false;
    };
    id.to_string() == value
        && (id.is_nil()
            || id.is_max()
            || (id.get_variant() == Variant::RFC4122 && (1..=8).contains(&id.get_version_num())))
}

pub(crate) fn exact_fields(value: &Value, fields: &[&str]) -> bool {
    value.as_object().is_some_and(|object| {
        object.len() == fields.len() && fields.iter().all(|field| object.contains_key(*field))
    })
}

pub(crate) fn uuid_field<'a>(object: &'a Value, name: &str) -> Option<&'a str> {
    object
        .get(name)
        .and_then(Value::as_str)
        .filter(|value| canonical_uuid(value))
}

pub fn decode_request(payload: &str) -> Result<DataRequest, &'static str> {
    if payload.len() > MAX_MESSAGE_BYTES {
        return Err("invalid_input");
    }
    let value: Value = serde_json::from_str(payload).map_err(|_| "invalid_input")?;
    if !exact_fields(
        &value,
        &[
            "protocolVersion",
            "callId",
            "operation",
            "context",
            "request",
        ],
    ) || value["protocolVersion"].as_u64() != Some(1)
    {
        return Err("invalid_input");
    }
    let call_id = uuid_field(&value, "callId").ok_or("invalid_input")?;
    let operation = value["operation"].as_str().ok_or("invalid_input")?;
    if !matches!(
        operation,
        "bootstrap"
            | "budget.mutate"
            | "account.mutate"
            | "category.mutate"
            | "flow.mutate"
            | "transaction.mutate"
            | "occurrence.mutate"
            | "resolution.mutate"
    ) {
        return Err("invalid_input");
    }
    let context = &value["context"];
    let fields: &[&str] = if operation == "bootstrap" {
        &["connectionId", "generation", "mode"]
    } else {
        &["connectionId", "generation", "mode", "instanceId", "userId"]
    };
    if !exact_fields(context, fields)
        || context["mode"].as_str() != Some("local")
        || uuid_field(context, "connectionId").is_none()
        || !context["generation"]
            .as_u64()
            .is_some_and(|value| (1..=MAX_SAFE_INTEGER).contains(&value))
    {
        return Err("invalid_input");
    }
    if operation == "bootstrap" {
        if !value["request"].is_null() {
            return Err("invalid_input");
        }
    } else if uuid_field(context, "instanceId").is_none()
        || uuid_field(context, "userId").is_none()
        || !value["request"].is_object()
        || uuid_field(&value["request"], "requestId").is_none()
    {
        return Err("invalid_input");
    }
    // Financial command fields stay in the shared schemas and the selected SQL
    // RPC. This boundary never interprets SQL, paths, shell text or actor claims.
    Ok(DataRequest {
        call_id: call_id.to_owned(),
        operation: operation.to_owned(),
        context: context.clone(),
        request: value["request"].clone(),
    })
}

pub(crate) fn failure(code: &str, retryable: bool) -> Value {
    json!({ "code": code, "parameters": Map::<String, Value>::new(), "retryable": retryable })
}

fn error_reply(call_id: Option<&str>, code: &str, retryable: bool) -> String {
    json!({
        "protocolVersion": 1, "callId": call_id, "status": "error",
        "error": failure(code, retryable)
    })
    .to_string()
}

pub fn invalid_request_reply() -> String {
    error_reply(None, "invalid_input", false)
}

pub fn denied_reply() -> String {
    error_reply(None, "denied", false)
}

/// The durable supervisor is not implemented by the protocol boundary.
pub fn unavailable_reply(request: &DataRequest) -> String {
    error_reply(Some(&request.call_id), "capability_unavailable", false)
}

pub fn retryable_failure() -> Value {
    failure("retry_later", true)
}

pub fn retryable_reply(request: &DataRequest) -> String {
    error_reply(Some(&request.call_id), "retry_later", true)
}

pub fn local_request(payload: &str, caller: &NativeCaller<'_>) -> Result<DataRequest, String> {
    if !local_main_caller(caller) {
        return Err(denied_reply());
    }
    decode_request(payload).map_err(|_| invalid_request_reply())
}

/// The shared adapter validates the full bootstrap schema. Native composition
/// additionally binds the response to its committed installation identity.
pub fn local_bootstrap_reply(
    request: &DataRequest,
    raw: &str,
    identity: &crate::local_installation::LocalDatabaseIdentity,
) -> String {
    if request.operation != "bootstrap" {
        return unavailable_reply(request);
    }
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return retryable_reply(request);
    };
    if value["state"] != "ready"
        || value["mode"] != "local"
        || value["instanceId"] != identity.instance()
        || value["user"]["id"] != identity.user()
        || value["localRecoveryRequired"] != true
    {
        return retryable_reply(request);
    }
    json!({"protocolVersion":1,"callId":request.call_id,"status":"ok","value":value}).to_string()
}

pub fn next_native_slot_count(current: usize) -> Option<usize> {
    if current < 4 {
        Some(current + 1)
    } else {
        None
    }
}

/// Until the supervisor exists, the shell exposes validation and refusal only.
pub fn runtime_unavailable_response(payload: &str, caller: &NativeCaller<'_>) -> String {
    match local_request(payload, caller) {
        Ok(request) => unavailable_reply(&request),
        Err(reply) => reply,
    }
}

#[cfg(test)]
#[path = "protocol.tests.rs"]
mod tests;
