mod hosted_http;
mod local_connection;
mod local_installation;
mod local_supervisor;
pub use local_supervisor::{postmaster_observation, PostmasterObservation, PostmasterPhase};
mod local_secrets;
mod local_sockets;
mod protocol;
mod resources;
mod storage;
pub mod windows_storage;
pub use hosted_http::{
    hosted_reply, hosted_request, http_body_length, http_response_metadata,
    http_response_needs_body, HostedRequest, MAX_HTTP_BODY_BYTES,
};
pub use local_connection::{local_socket_path, postgres_environment_name};
pub use local_installation::{
    InitializationStage, LocalDatabaseIdentity, LocalInstallation, MAX_INSTALLATION_BYTES,
};
pub use local_secrets::{
    database_secret_account, database_secret_bytes, linux_secret_failure, macos_secret_failure,
    validate_database_secret, windows_database_secret_target, windows_secret_failure,
    DatabaseSecret, DatabaseSecretPurpose, LocalSecretFailure,
};
pub use local_sockets::LocalSocketName;
pub use protocol::{
    decode_request, denied_reply, invalid_request_reply, local_bootstrap_reply, local_request,
    next_native_slot_count, retryable_failure, retryable_reply, runtime_unavailable_response,
    unavailable_reply, DataRequest, NativeCaller,
};
pub use resources::{
    resource_manifest, resource_permissions, resource_plan, verify_resource_file, ResourceFile,
    ResourcePlan, POSTGRES_RESOURCE_POLICY,
};
pub use storage::{storage_acl_tag_allowed, storage_permissions, StorageEntry};
pub type NativeFailure = serde_json::Value;

mod local_progress;
pub use local_progress::{local_progress_reply, LocalProgress, LocalProgressSnapshot};

mod windows_tcp;
pub use windows_tcp::{verify_windows_tcp_owner, WindowsTcpEndpoint, WindowsTcpRow};

mod windows_command_line;
pub use windows_command_line::windows_command_line;
mod windows_token;
pub use windows_token::{
    verify_windows_initialization_token, WindowsTokenGroup, WindowsTokenPrivilege,
};

mod windows_password;
pub use windows_password::{
    password_pipe_connection, verify_password_pipe_client, PasswordPipeConnection,
};

mod windows_fallback;
pub use windows_fallback::{windows_fallback_installation, windows_fallback_storage_paths};

mod windows_resource_layout;
pub use windows_resource_layout::{windows_resource_layout, WindowsResourceLayout};

mod windows_resource_stage;
pub use windows_resource_stage::{
    ResourceDirectoryIdentity, WindowsResourceStage, MAX_RESOURCE_STAGE_BYTES,
};

mod windows_location;
pub use windows_location::{
    windows_database_location, WindowsDatabaseLocation, WindowsInstallationPresence,
};

mod windows_database_path;
pub use windows_database_path::windows_database_path_compatible;

mod windows_postmaster;
pub use windows_postmaster::{
    windows_postmaster_observation, windows_postmaster_retry_startup,
    windows_postmaster_signal_argument, windows_postmaster_startup_phase,
    WindowsPostmasterObservation, WindowsPostmasterRecord,
};
