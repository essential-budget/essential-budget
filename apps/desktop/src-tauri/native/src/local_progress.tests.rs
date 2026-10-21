use super::*;
use crate::protocol::decode_request;

fn read(request: &DataRequest, snapshot: Option<&LocalProgressSnapshot>) -> Value {
    serde_json::from_str(&local_progress_reply(request, snapshot)).unwrap()
}

#[test]
fn progress_is_sanitized_correlated_and_connection_scoped() {
    let context = json!({"connectionId":"00000000-0000-4000-8000-000000000001","generation":1,"mode":"local"});
    let mut request = decode_request(&json!({"protocolVersion":1,"callId":"00000000-0000-4000-8000-000000000002","operation":"bootstrap","context":context,"request":null}).to_string()).unwrap();
    let expected = |stage: &str| json!({"protocolVersion":1,"callId":request.call_id,"status":"ok","value":{"stage":stage}});
    assert_eq!(read(&request, None), expected("waiting"));
    for (stage, label) in [
        (LocalProgress::Waiting, "waiting"),
        (LocalProgress::Preparing, "preparing"),
        (LocalProgress::Credentials, "credentials"),
        (LocalProgress::Initializing, "initializing"),
        (LocalProgress::Recovering, "recovering"),
        (LocalProgress::Schema, "schema"),
        (LocalProgress::RecoveryRequired, "recovery-required"),
        (LocalProgress::Failed, "failed"),
    ] {
        let snapshot = LocalProgressSnapshot {
            context: context.clone(),
            stage,
        };
        assert_eq!(read(&request, Some(&snapshot)), expected(label));
    }
    for other in [
        json!({"connectionId":"00000000-0000-4000-8000-000000000003","generation":1,"mode":"local"}),
        json!({"connectionId":context["connectionId"],"generation":2,"mode":"local"}),
    ] {
        let snapshot = LocalProgressSnapshot {
            context: other,
            stage: LocalProgress::Failed,
        };
        assert_eq!(read(&request, Some(&snapshot)), expected("waiting"));
    }
    request.operation = "budget.mutate".into();
    assert_eq!(
        read(&request, None)["error"]["code"],
        "capability_unavailable"
    );
}
