mod protocol;
pub use protocol::{
    decode_request, denied_reply, invalid_request_reply, next_native_slot_count, retryable_failure,
    runtime_unavailable_response, unavailable_reply, DataRequest, NativeCaller,
};
pub type NativeFailure = serde_json::Value;
