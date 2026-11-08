use super::*;

const ID: &str = "00000000-0000-4000-8000-000000000001";
const OTHER: &str = "00000000-0000-4000-8000-000000000002";
const ORIGIN: &str = "https://aaaaaaaaaaaaaaaaaaaa.supabase.co";

fn caller() -> NativeCaller<'static> {
    NativeCaller {
        label: "main",
        scheme: "tauri",
        host: Some("localhost"),
        port: None,
        username: "",
        password: None,
    }
}
fn claims() -> Value {
    json!({"sub":ID,"session_id":OTHER,"role":"authenticated","iss":format!("{ORIGIN}/auth/v1"),"aud":"authenticated"})
}
fn token(value: &Value) -> String {
    format!(
        "e30.{}.synthetic-_",
        URL_SAFE_NO_PAD.encode(value.to_string())
    )
}
fn input(rpc: &str, body: &Value) -> Value {
    json!({"protocolVersion":1,"callId":ID,"configuration":{"projectReference":"aaaaaaaaaaaaaaaaaaaa","publishableKey":"sb_publishable_01234567890123456789-_","userId":ID},"accessToken":token(&claims()),"url":format!("{ORIGIN}/rest/v1/rpc/{rpc}"),"bodyBase64":STANDARD.encode(body.to_string())})
}
fn bootstrap() -> Value {
    input("fn_session_bootstrap", &json!({}))
}
fn refusal(value: Value, code: &str) {
    assert_eq!(
        hosted_request(&value.to_string(), &caller()).err(),
        Some(failure(code, false))
    );
}

#[test]
fn permits_only_the_eight_exact_rpc_urls_and_preserves_bytes() {
    let request = hosted_request(&bootstrap().to_string(), &caller()).unwrap();
    assert_eq!(request.call_id, ID);
    assert_eq!(
        request.url,
        format!("{ORIGIN}/rest/v1/rpc/fn_session_bootstrap")
    );
    assert_eq!(request.body, b"{}");
    assert_eq!(
        request.publishable_key,
        "sb_publishable_01234567890123456789-_"
    );
    assert_eq!(request.access_token, token(&claims()));
    for rpc in [
        "fn_budget_mutate",
        "fn_account_mutate",
        "fn_category_mutate",
        "fn_flow_mutate",
        "fn_transaction_mutate",
        "fn_occurrence_mutate",
        "fn_resolution_mutate",
    ] {
        let body = json!({"request":{"requestId":OTHER,"text":"árbol\n\u{0000}"}});
        assert_eq!(
            hosted_request(&input(rpc, &body).to_string(), &caller())
                .unwrap()
                .body,
            body.to_string().as_bytes()
        );
    }
}

#[test]
fn denies_foreign_callers_before_parsing_and_rejects_hostile_envelopes() {
    assert_eq!(
        hosted_request(
            "{",
            &NativeCaller {
                label: "other",
                ..caller()
            }
        )
        .err(),
        Some(failure("denied", false))
    );
    for raw in ["{", "null", "[]", "{}"] {
        assert_eq!(
            hosted_request(raw, &caller()).err(),
            Some(failure("invalid_input", false))
        );
    }
    for (field, value) in [
        ("protocolVersion", json!(2)),
        ("protocolVersion", json!(1.5)),
        ("callId", json!("invalid")),
        ("configuration", json!({})),
        ("configuration", Value::Null),
        ("accessToken", Value::Null),
        ("bodyBase64", Value::Null),
        ("bodyBase64", json!("!")),
        ("bodyBase64", json!("e31=")),
        ("bodyBase64", json!(STANDARD.encode("{"))),
        ("bodyBase64", json!(STANDARD.encode([0xff]))),
        ("url", Value::Null),
        ("extra", json!("private")),
    ] {
        let mut value_ = bootstrap();
        value_[field] = value;
        refusal(value_, "invalid_input");
    }
    for (field, value) in [
        ("projectReference", Value::Null),
        ("projectReference", json!("a")),
        ("projectReference", json!("Aaaaaaaaaaaaaaaaaaaa")),
        ("projectReference", json!("aaaaaaaaaaaaaaaaaaaé")),
        ("publishableKey", json!("service_role")),
        ("publishableKey", Value::Null),
        ("publishableKey", json!("sb_publishable_short")),
        (
            "publishableKey",
            json!(format!("sb_publishable_{}", "x".repeat(512))),
        ),
        (
            "publishableKey",
            json!("sb_publishable_01234567890123456789!"),
        ),
        ("userId", json!("invalid")),
        ("extra", json!("private")),
    ] {
        let mut value_ = bootstrap();
        value_["configuration"][field] = value;
        refusal(value_, "invalid_input");
    }
    let mut exact = bootstrap();
    exact["configuration"]["publishableKey"] = json!(format!("sb_publishable_{}", "x".repeat(497)));
    assert!(hosted_request(&exact.to_string(), &caller()).is_ok());
    for url in [
        "http://aaaaaaaaaaaaaaaaaaaa.supabase.co/rest/v1/rpc/fn_session_bootstrap".to_owned(),
        format!("{ORIGIN}:443/rest/v1/rpc/fn_session_bootstrap"),
        format!("{ORIGIN}/rest/v1/rpc/fn_session_bootstrap?x=1"),
        format!("{ORIGIN}/rest/v1/rpc/fn_session_bootstrap#fragment"),
        format!("{ORIGIN}/rest/v1/rpc/fn_session_bootstrap/"),
        format!("{ORIGIN}/rest/v1/rpc/../fn_session_bootstrap"),
        format!("{ORIGIN}/rest/v1/rpc/fn_arbitrary"),
        "https://aaaaaaaaaaaaaaaaaaaa.supabase.co@evil.invalid/rest/v1/rpc/fn_session_bootstrap"
            .to_owned(),
        "https://bbbbbbbbbbbbbbbbbbbb.supabase.co/rest/v1/rpc/fn_session_bootstrap".to_owned(),
    ] {
        let mut value_ = bootstrap();
        value_["url"] = json!(url);
        refusal(value_, "invalid_input");
    }
}

#[test]
fn checks_credential_shape_subject_session_role_audience_and_selected_issuer() {
    for raw in [
        "".to_owned(),
        "a.b".to_owned(),
        "a.b.c.d".to_owned(),
        ".b.c".to_owned(),
        "a..c".to_owned(),
        "a.b.".to_owned(),
        "a.b.c!".to_owned(),
        "a.!.c".to_owned(),
        "a.e31.c".to_owned(),
        "a.ew.c".to_owned(),
        format!("{}.e30.c", "a".repeat(16384)),
    ] {
        assert_eq!(credential(&raw, ID, ORIGIN), Err("unauthenticated"));
    }
    for (field, value) in [
        ("sub", json!(OTHER)),
        ("role", json!("service_role")),
        ("session_id", json!("invalid")),
        (
            "iss",
            json!("https://bbbbbbbbbbbbbbbbbbbb.supabase.co/auth/v1"),
        ),
        ("aud", Value::Null),
        ("aud", json!("service_role")),
        ("aud", json!([])),
        ("aud", json!(["other"])),
        ("aud", json!([false, "authenticated"])),
        ("aud", json!(["other", false, "authenticated"])),
    ] {
        let mut changed = claims();
        changed[field] = value;
        assert_eq!(
            credential(&token(&changed), ID, ORIGIN),
            Err("unauthenticated")
        );
    }
    let mut accepted = claims();
    accepted["aud"] = json!(["other", "authenticated"]);
    assert_eq!(credential(&token(&accepted), ID, ORIGIN), Ok(()));
    let mut wire = bootstrap();
    wire["accessToken"] = json!("a.b.c");
    refusal(wire, "unauthenticated");
}

#[test]
fn requires_exact_body_envelopes_and_correlation_and_bounds_decoded_and_wire_bytes() {
    for body in [Value::Null, json!([]), json!({"request":{}})] {
        refusal(input("fn_session_bootstrap", &body), "invalid_input");
    }
    for body in [
        json!({}),
        json!({"request":null}),
        json!({"request":[]}),
        json!({"request":{}}),
        json!({"request":{"requestId":"invalid"}}),
        json!({"request":{"requestId":ID},"actorId":OTHER}),
    ] {
        refusal(input("fn_budget_mutate", &body), "invalid_input");
    }
    let overhead = json!({"request":{"requestId":ID,"text":""}})
        .to_string()
        .len();
    let body =
        json!({"request":{"requestId":ID,"text":"x".repeat(MAX_HTTP_BODY_BYTES - overhead)}});
    assert!(hosted_request(&input("fn_budget_mutate", &body).to_string(), &caller()).is_ok());
    let mut oversized = body;
    oversized["request"]["text"] = json!("x".repeat(MAX_HTTP_BODY_BYTES - overhead + 1));
    refusal(input("fn_budget_mutate", &oversized), "invalid_input");
    let raw = bootstrap().to_string();
    let exact = raw + &" ".repeat(MAX_WIRE_BYTES - bootstrap().to_string().len());
    assert!(hosted_request(&exact, &caller()).is_ok());
    assert_eq!(
        hosted_request(&(exact + " "), &caller()).err(),
        Some(failure("invalid_input", false))
    );
}

#[test]
fn correlates_bounded_binary_replies_and_rejects_invalid_status_or_headers() {
    let raw = hosted_reply(ID, 200, Some("application/json"), b"{\"ok\":true}").unwrap();
    let reply: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(
        reply,
        json!({"protocolVersion":1,"callId":ID,"status":200,"contentType":"application/json","bodyBase64":"eyJvayI6dHJ1ZX0="})
    );
    assert!(hosted_reply(ID, 599, None, &vec![0xff; MAX_HTTP_BODY_BYTES]).is_ok());
    assert!(hosted_reply(ID, 204, Some(&"x".repeat(512)), b"").is_ok());
    for status in [0, 199, 600, u16::MAX] {
        assert!(hosted_reply(ID, status, None, b"").is_err());
    }
    assert!(hosted_reply(ID, 200, None, &vec![0; MAX_HTTP_BODY_BYTES + 1]).is_err());
    assert!(hosted_reply(ID, 200, Some(&"x".repeat(513)), b"").is_err());
}

#[test]
fn bounds_streamed_bytes_metadata_and_encoding_without_overflow() {
    assert_eq!(http_body_length(0, 0), Ok(0));
    assert_eq!(
        http_body_length(MAX_HTTP_BODY_BYTES - 1, 1),
        Ok(MAX_HTTP_BODY_BYTES)
    );
    for (current, additional) in [
        (MAX_HTTP_BODY_BYTES, 1),
        (0, MAX_HTTP_BODY_BYTES + 1),
        (usize::MAX, 1),
    ] {
        assert!(http_body_length(current, additional).is_err());
    }
    for (length, encoding) in [
        (None, None),
        (Some(MAX_HTTP_BODY_BYTES as u64), Some("identity")),
        (Some(0), Some("IDENTITY")),
    ] {
        assert_eq!(http_response_metadata(length, encoding), Ok(()));
    }
    for (length, encoding) in [
        (Some(MAX_HTTP_BODY_BYTES as u64 + 1), None),
        (None, Some("gzip")),
    ] {
        assert!(http_response_metadata(length, encoding).is_err());
    }
}

#[test]
fn checks_destination_before_skipping_authoritative_refusal_bodies() {
    for status in [200, 299, 400, 403, 500] {
        assert_eq!(http_response_needs_body(ORIGIN, ORIGIN, status), Ok(true));
    }
    for status in [401, 429] {
        assert_eq!(http_response_needs_body(ORIGIN, ORIGIN, status), Ok(false));
    }
    for status in [300, 307, 399] {
        assert!(http_response_needs_body(ORIGIN, ORIGIN, status).is_err());
    }
    assert!(http_response_needs_body(ORIGIN, "https://example.invalid", 401).is_err());
}
