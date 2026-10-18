use crate::protocol::{exact_fields, failure, local_main_caller, uuid_field, NativeCaller};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use serde_json::{json, Value};

pub const MAX_HTTP_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_WIRE_BYTES: usize = 12 * 1024 * 1024;

/// Validated network input. JWT decoding here checks routing, not authenticity.
pub struct HostedRequest {
    pub call_id: String,
    pub url: String,
    pub publishable_key: String,
    pub access_token: String,
    pub body: Vec<u8>,
}

fn text<'a>(value: &'a Value, field: &str) -> Result<&'a str, &'static str> {
    value[field].as_str().ok_or("invalid_input")
}

fn base64url_character(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
}

fn credential(token: &str, user: &str, origin: &str) -> Result<(), &'static str> {
    let parts: Vec<_> = token.split('.').collect();
    if token.len() > 16384
        || parts.len() != 3
        || parts
            .iter()
            .any(|part| part.is_empty() || !part.bytes().all(base64url_character))
    {
        return Err("unauthenticated");
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(parts[1])
        .map_err(|_| "unauthenticated")?;
    let claims: Value = serde_json::from_slice(&bytes).map_err(|_| "unauthenticated")?;
    let audience = &claims["aud"];
    let allowed_audience = audience == "authenticated"
        || audience.as_array().is_some_and(|values| {
            values.iter().all(Value::is_string)
                && values.iter().any(|value| value == "authenticated")
        });
    if claims["sub"] != user
        || claims["role"] != "authenticated"
        || uuid_field(&claims, "session_id").is_none()
        || claims["iss"] != format!("{origin}/auth/v1")
        || !allowed_audience
    {
        return Err("unauthenticated");
    }
    Ok(())
}

fn decode(payload: &str) -> Result<HostedRequest, &'static str> {
    if payload.len() > MAX_WIRE_BYTES {
        return Err("invalid_input");
    }
    let value: Value = serde_json::from_str(payload).map_err(|_| "invalid_input")?;
    if !exact_fields(
        &value,
        &[
            "protocolVersion",
            "callId",
            "configuration",
            "accessToken",
            "url",
            "bodyBase64",
        ],
    ) || value["protocolVersion"].as_u64() != Some(1)
    {
        return Err("invalid_input");
    }
    let call_id = uuid_field(&value, "callId").ok_or("invalid_input")?;
    let config = &value["configuration"];
    if !exact_fields(config, &["projectReference", "publishableKey", "userId"]) {
        return Err("invalid_input");
    }
    let reference = text(config, "projectReference")?;
    if reference.len() != 20 || !reference.bytes().all(|byte| byte.is_ascii_lowercase()) {
        return Err("invalid_input");
    }
    let key = text(config, "publishableKey")?;
    let suffix = key.strip_prefix("sb_publishable_").ok_or("invalid_input")?;
    if key.len() > 512 || suffix.len() < 20 || !suffix.bytes().all(base64url_character) {
        return Err("invalid_input");
    }
    let user = uuid_field(config, "userId").ok_or("invalid_input")?;
    let origin = format!("https://{reference}.supabase.co");
    let url = text(&value, "url")?;
    let prefix = format!("{origin}/rest/v1/rpc/");
    let rpc = url.strip_prefix(&prefix).ok_or("invalid_input")?;
    if !matches!(
        rpc,
        "fn_session_bootstrap"
            | "fn_budget_mutate"
            | "fn_account_mutate"
            | "fn_category_mutate"
            | "fn_flow_mutate"
            | "fn_transaction_mutate"
            | "fn_occurrence_mutate"
            | "fn_resolution_mutate"
    ) {
        return Err("invalid_input");
    }
    let token = text(&value, "accessToken")?;
    credential(token, user, &origin)?;
    let body = STANDARD
        .decode(text(&value, "bodyBase64")?)
        .map_err(|_| "invalid_input")?;
    if body.len() > MAX_HTTP_BODY_BYTES {
        return Err("invalid_input");
    }
    let request: Value = serde_json::from_slice(&body).map_err(|_| "invalid_input")?;
    if rpc == "fn_session_bootstrap" {
        if !exact_fields(&request, &[]) {
            return Err("invalid_input");
        }
    } else if !exact_fields(&request, &["request"])
        || !request["request"].is_object()
        || uuid_field(&request["request"], "requestId").is_none()
    {
        return Err("invalid_input");
    }
    Ok(HostedRequest {
        call_id: call_id.to_owned(),
        url: url.to_owned(),
        publishable_key: key.to_owned(),
        access_token: token.to_owned(),
        body,
    })
}

pub fn hosted_request(payload: &str, caller: &NativeCaller<'_>) -> Result<HostedRequest, Value> {
    if !local_main_caller(caller) {
        return Err(failure("denied", false));
    }
    decode(payload).map_err(|code| failure(code, false))
}

pub fn hosted_reply(
    call_id: &str,
    status: u16,
    content_type: Option<&str>,
    body: &[u8],
) -> Result<String, &'static str> {
    if !(200..=599).contains(&status)
        || body.len() > MAX_HTTP_BODY_BYTES
        || content_type.is_some_and(|value| value.len() > 512)
    {
        return Err("Invalid native HTTP response");
    }
    Ok(json!({"protocolVersion":1,"callId":call_id,"status":status,"contentType":content_type,"bodyBase64":STANDARD.encode(body)}).to_string())
}

pub fn http_response_needs_body(
    expected_url: &str,
    actual_url: &str,
    status: u16,
) -> Result<bool, &'static str> {
    if expected_url != actual_url || (300..400).contains(&status) {
        return Err("Native HTTP response refused");
    }
    // Match the shared hosted transport's authoritative status-only refusals.
    Ok(status != 401 && status != 429)
}

pub fn http_response_metadata(
    content_length: Option<u64>,
    encoding: Option<&str>,
) -> Result<(), &'static str> {
    if content_length.is_some_and(|length| length > MAX_HTTP_BODY_BYTES as u64)
        || encoding.is_some_and(|value| !value.eq_ignore_ascii_case("identity"))
    {
        return Err("Native HTTP response refused");
    }
    Ok(())
}

pub fn http_body_length(current: usize, additional: usize) -> Result<usize, &'static str> {
    current
        .checked_add(additional)
        .filter(|length| *length <= MAX_HTTP_BODY_BYTES)
        .ok_or("Native HTTP response too large")
}

#[cfg(test)]
#[path = "hosted_http.tests.rs"]
mod tests;
