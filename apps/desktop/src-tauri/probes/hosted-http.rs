//! Opt-in native HTTP validation driver; excluded from the normal application build.
#[path = "../src/hosted_http.rs"]
mod hosted_http;

use essential_budget_native::{hosted_request, HostedRequest, NativeCaller};
use serde_json::{json, Value};
use std::io::{Read, Write};

fn run() -> Result<String, Value> {
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    if arguments != ["--allow-hosted-validation"] && arguments != ["--allow-local-tls-validation"] {
        return Err(json!("Explicit probe opt-in required"));
    }
    let mut payload = String::new();
    std::io::stdin()
        .take(12 * 1024 * 1024 + 1)
        .read_to_string(&mut payload)
        .map_err(|_| json!("Invalid probe input"))?;
    let request = if arguments == ["--allow-hosted-validation"] {
        hosted_request(
            &payload,
            &NativeCaller {
                label: "main",
                scheme: "tauri",
                host: Some("localhost"),
                port: None,
                username: "",
                password: None,
            },
        )?
    } else if arguments == ["--allow-local-tls-validation"] {
        // This test-only branch accepts exactly an owned loopback TLS fixture.
        let url: reqwest::Url = payload
            .trim()
            .parse()
            .map_err(|_| json!("Invalid TLS fixture"))?;
        if url.scheme() != "https"
            || url.host_str() != Some("127.0.0.1")
            || url.port().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.path() != "/rpc"
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(json!("Invalid TLS fixture"));
        }
        HostedRequest {
            call_id: "00000000-0000-4000-8000-000000000001".to_owned(),
            url: url.to_string(),
            publishable_key: "sb_publishable_synthetic".to_owned(),
            access_token: "synthetic".to_owned(),
            body: b"{}".to_vec(),
        }
    } else {
        return Err(json!("Explicit probe opt-in required"));
    };
    let client = hosted_http::client().map_err(|_| json!("Native HTTP unavailable"))?;
    tauri::async_runtime::block_on(hosted_http::execute(&client, request)).map_err(Into::into)
}

fn main() {
    let result = match run() {
        Ok(payload) => json!({"ok":true,"payload":payload}),
        Err(error) => json!({"ok":false,"error":error}),
    };
    if std::io::stdout()
        .write_all(result.to_string().as_bytes())
        .is_err()
    {
        std::process::exit(1);
    }
}
