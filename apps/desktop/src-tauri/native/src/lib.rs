mod hosted_http;
mod protocol;
pub use hosted_http::{
    hosted_reply, hosted_request, http_body_length, http_response_metadata,
    http_response_needs_body, HostedRequest, MAX_HTTP_BODY_BYTES,
};
pub use protocol::{
    decode_request, denied_reply, invalid_request_reply, next_native_slot_count, retryable_failure,
    runtime_unavailable_response, unavailable_reply, DataRequest, NativeCaller,
};
pub type NativeFailure = serde_json::Value;
