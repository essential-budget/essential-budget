use crate::protocol::{unavailable_reply, DataRequest};
use serde_json::{json, Value};

/// Fixed labels only: no credentials, paths, process output or financial data.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LocalProgress {
    Waiting,
    Preparing,
    Credentials,
    Initializing,
    Recovering,
    Schema,
    RecoveryRequired,
    Failed,
}

pub struct LocalProgressSnapshot {
    pub context: Value,
    pub stage: LocalProgress,
}

/// The command queries the named bootstrap's progress without starting work.
pub fn local_progress_reply(
    request: &DataRequest,
    snapshot: Option<&LocalProgressSnapshot>,
) -> String {
    if request.operation != "bootstrap" {
        return unavailable_reply(request);
    }
    let stage = match snapshot {
        Some(snapshot) if snapshot.context == request.context => snapshot.stage,
        _ => LocalProgress::Waiting,
    };
    let stage = match stage {
        LocalProgress::Waiting => "waiting",
        LocalProgress::Preparing => "preparing",
        LocalProgress::Credentials => "credentials",
        LocalProgress::Initializing => "initializing",
        LocalProgress::Recovering => "recovering",
        LocalProgress::Schema => "schema",
        LocalProgress::RecoveryRequired => "recovery-required",
        LocalProgress::Failed => "failed",
    };
    json!({"protocolVersion":1,"callId":request.call_id,"status":"ok","value":{"stage":stage}})
        .to_string()
}

#[cfg(test)]
#[path = "local_progress.tests.rs"]
mod tests;
