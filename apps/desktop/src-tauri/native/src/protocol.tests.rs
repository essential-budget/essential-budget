use super::*;

const ID: &str = "00000000-0000-4000-8000-000000000001";
const OTHER: &str = "00000000-0000-4000-8000-000000000002";

fn input(operation: &str) -> Value {
    let mut context = json!({ "connectionId": ID, "generation": 1, "mode": "local" });
    let request = if operation == "bootstrap" {
        Value::Null
    } else {
        context["instanceId"] = json!(ID);
        context["userId"] = json!(OTHER);
        json!({ "requestId": OTHER })
    };
    json!({ "protocolVersion": 1, "callId": ID, "operation": operation, "context": context, "request": request })
}

#[test]
fn accepts_every_bounded_operation_without_selecting_an_actor() {
    for operation in [
        "bootstrap",
        "budget.mutate",
        "account.mutate",
        "category.mutate",
        "flow.mutate",
        "transaction.mutate",
        "occurrence.mutate",
        "resolution.mutate",
    ] {
        let value = input(operation);
        let request = decode_request(&value.to_string()).expect("valid wire request");
        assert_eq!(request.call_id, ID);
        assert_eq!(request.operation, operation);
        assert_eq!(request.context, value["context"]);
        assert_eq!(request.request, value["request"]);
    }
}

#[test]
fn matches_canonical_lowercase_core_uuid_policy() {
    for value in [
        ID,
        "00000000-0000-0000-0000-000000000000",
        "ffffffff-ffff-ffff-ffff-ffffffffffff",
        "00000000-0000-8000-b000-000000000001",
    ] {
        assert!(canonical_uuid(value));
    }
    for value in [
        "invalid",
        "00000000-0000-4000-A000-000000000001",
        "00000000000040008000000000000001",
        "00000000-0000-4000-7000-000000000001",
        "00000000-0000-0000-8000-000000000001",
        "00000000-0000-9000-8000-000000000001",
    ] {
        assert!(!canonical_uuid(value));
    }
}

#[test]
fn refuses_malformed_envelopes_versions_selectors_and_extra_fields() {
    for text in ["{", "null", "[]", "{}"] {
        assert_eq!(decode_request(text).err(), Some("invalid_input"));
    }
    for (field, value) in [
        ("protocolVersion", json!(2)),
        ("protocolVersion", json!(1.5)),
        ("callId", json!("invalid")),
        ("callId", Value::Null),
        ("operation", Value::Null),
        ("operation", json!("SELECT 1")),
        ("sql", json!("SELECT 1")),
        ("path", json!("../private")),
        ("actorId", json!(OTHER)),
    ] {
        let mut request = input("bootstrap");
        request[field] = value;
        assert_eq!(
            decode_request(&request.to_string()).err(),
            Some("invalid_input")
        );
    }
    let mut request = input("bootstrap");
    request.as_object_mut().unwrap().remove("callId");
    request["extra"] = Value::Null;
    assert_eq!(
        decode_request(&request.to_string()).err(),
        Some("invalid_input")
    );
}

#[test]
fn rejects_foreign_modes_claimed_permissions_and_invalid_generations() {
    for (field, value) in [
        ("mode", json!("hosted")),
        ("connectionId", json!("invalid")),
        ("generation", json!(0)),
        ("generation", json!(-1)),
        ("generation", json!(1.5)),
        ("generation", json!(MAX_SAFE_INTEGER + 1)),
        ("role", json!("owner")),
    ] {
        let mut request = input("bootstrap");
        request["context"][field] = value;
        assert_eq!(
            decode_request(&request.to_string()).err(),
            Some("invalid_input")
        );
    }
    let mut maximum = input("bootstrap");
    maximum["context"]["generation"] = json!(MAX_SAFE_INTEGER);
    assert!(decode_request(&maximum.to_string()).is_ok());
    let mut not_object = input("bootstrap");
    not_object["context"] = Value::Null;
    assert_eq!(
        decode_request(&not_object.to_string()).err(),
        Some("invalid_input")
    );
}

#[test]
fn requires_bootstrap_and_mutation_contexts_and_request_correlation() {
    let mut bootstrap = input("bootstrap");
    bootstrap["request"] = json!({});
    assert_eq!(
        decode_request(&bootstrap.to_string()).err(),
        Some("invalid_input")
    );
    bootstrap["request"] = Value::Null;
    bootstrap["context"]["userId"] = json!(OTHER);
    assert_eq!(
        decode_request(&bootstrap.to_string()).err(),
        Some("invalid_input")
    );
    for field in ["instanceId", "userId"] {
        let mut request = input("budget.mutate");
        request["context"][field] = json!("invalid");
        assert_eq!(
            decode_request(&request.to_string()).err(),
            Some("invalid_input")
        );
    }
    for value in [Value::Null, json!({}), json!({"requestId":"invalid"})] {
        let mut request = input("budget.mutate");
        request["request"] = value;
        assert_eq!(
            decode_request(&request.to_string()).err(),
            Some("invalid_input")
        );
    }
}

#[test]
fn bounds_utf8_before_parsing_and_includes_the_exact_byte_limit() {
    let mut request = input("budget.mutate");
    request["request"]["text"] = json!("");
    let overhead = request.to_string().len();
    request["request"]["text"] = json!("x".repeat(MAX_MESSAGE_BYTES - overhead));
    assert_eq!(request.to_string().len(), MAX_MESSAGE_BYTES);
    assert!(decode_request(&request.to_string()).is_ok());
    request["request"]["text"] = json!("x".repeat(MAX_MESSAGE_BYTES - overhead + 1));
    assert_eq!(
        decode_request(&request.to_string()).err(),
        Some("invalid_input")
    );
    request["request"]["text"] = json!("é".repeat(MAX_MESSAGE_BYTES / 2));
    assert_eq!(
        decode_request(&request.to_string()).err(),
        Some("invalid_input")
    );
}

#[test]
fn returns_sanitized_refusals_without_claiming_database_readiness() {
    let request = decode_request(&input("bootstrap").to_string()).unwrap();
    let unavailable: Value = serde_json::from_str(&unavailable_reply(&request)).unwrap();
    assert_eq!(
        unavailable,
        json!({"protocolVersion":1,"callId":ID,"status":"error","error":{"code":"capability_unavailable","parameters":{},"retryable":false}})
    );
    let invalid: Value = serde_json::from_str(&invalid_request_reply()).unwrap();
    assert_eq!(
        invalid,
        json!({"protocolVersion":1,"callId":null,"status":"error","error":{"code":"invalid_input","parameters":{},"retryable":false}})
    );
}

#[test]
fn restricts_callers_to_the_actual_main_bundled_origin() {
    let allowed = NativeCaller {
        label: "main",
        scheme: "tauri",
        host: Some("localhost"),
        port: None,
        username: "",
        password: None,
    };
    let payload = input("bootstrap").to_string();
    for caller in [
        NativeCaller {
            scheme: "http",
            host: Some("tauri.localhost"),
            ..allowed
        },
        NativeCaller { ..allowed },
    ] {
        let response: Value =
            serde_json::from_str(&runtime_unavailable_response(&payload, &caller)).unwrap();
        assert_eq!(response["error"]["code"], "capability_unavailable");
        assert_eq!(response["callId"], ID);
    }
    for caller in [
        NativeCaller {
            label: "other",
            ..allowed
        },
        NativeCaller {
            port: Some(80),
            ..allowed
        },
        NativeCaller {
            username: "private",
            ..allowed
        },
        NativeCaller {
            password: Some("private"),
            ..allowed
        },
        NativeCaller {
            host: Some("example.invalid"),
            ..allowed
        },
        NativeCaller {
            host: None,
            ..allowed
        },
        NativeCaller {
            scheme: "https",
            ..allowed
        },
        NativeCaller {
            scheme: "http",
            ..allowed
        },
    ] {
        let response: Value =
            serde_json::from_str(&runtime_unavailable_response(&payload, &caller)).unwrap();
        assert_eq!(
            response,
            json!({"protocolVersion":1,"callId":null,"status":"error","error":{"code":"denied","parameters":{},"retryable":false}})
        );
    }
    assert_eq!(
        runtime_unavailable_response("{", &allowed),
        invalid_request_reply()
    );
}

#[test]
fn distinguishes_unavailable_runtime_metadata_from_denied_access() {
    assert_eq!(
        retryable_failure(),
        json!({"code":"retry_later","parameters":{},"retryable":true})
    );
}

#[test]
fn bounds_native_admission_without_counter_overflow() {
    for count in 0..4 {
        assert_eq!(next_native_slot_count(count), Some(count + 1));
    }
    for count in [4, 5, usize::MAX] {
        assert_eq!(next_native_slot_count(count), None);
    }
}

#[test]
fn correlates_native_bootstrap_only_with_committed_recovery_required_identity() {
    let instance = "00000000-0000-4000-8000-000000000001";
    let user = "00000000-0000-4000-8000-000000000002";
    let identity = crate::local_installation::LocalDatabaseIdentity::new(instance, user).unwrap();
    let mut request = DataRequest {
        call_id: instance.into(),
        operation: "bootstrap".into(),
        context: Value::Null,
        request: Value::Null,
    };
    let value = json!({"state":"ready","mode":"local","instanceId":instance,"user":{"id":user},"localRecoveryRequired":true,"budgets":[]});
    assert_eq!(
        serde_json::from_str::<Value>(&local_bootstrap_reply(
            &request,
            &value.to_string(),
            &identity
        ))
        .unwrap(),
        json!({"protocolVersion":1,"callId":instance,"status":"ok","value":value})
    );
    let expected = retryable_reply(&request);
    assert_eq!(
        serde_json::from_str::<Value>(&expected).unwrap(),
        json!({"protocolVersion":1,"callId":instance,"status":"error","error":{"code":"retry_later","parameters":{},"retryable":true}})
    );
    for raw in ["{", "null", "[]", "{}"] {
        assert_eq!(local_bootstrap_reply(&request, raw, &identity), expected);
    }
    for (key, replacement) in [
        ("state", json!("setup-required")),
        ("mode", json!("hosted")),
        ("instanceId", json!(user)),
        ("user", json!({"id":instance})),
        ("localRecoveryRequired", json!(false)),
    ] {
        let mut wrong = value.clone();
        wrong[key] = replacement;
        assert_eq!(
            local_bootstrap_reply(&request, &wrong.to_string(), &identity),
            expected
        );
    }
    request.operation = "budget.mutate".into();
    assert_eq!(
        local_bootstrap_reply(&request, &value.to_string(), &identity),
        unavailable_reply(&request)
    );
}
