//! Synthetic stalled-call proof through the actual worker shutdown owner.
use essential_budget_desktop::{
    linux_credentials::LinuxDatabaseSecrets,
    local_environment::LocalEnvironment,
    local_runtime::{LocalRuntime, LocalRuntimeConfig},
};
use essential_budget_native::{DatabaseSecretPurpose, LocalSecretFailure};
use std::{io::Read, path::PathBuf, sync::Arc};

pub fn cancel(installation: &str) -> Result<serde_json::Value, LocalSecretFailure> {
    let environment =
        LocalEnvironment::at_process_entry().map_err(|_| LocalSecretFailure::Unavailable)?;
    let coordination = PathBuf::from(
        std::env::var_os("EB_SECRET_FIXTURE_COORDINATION")
            .ok_or(LocalSecretFailure::InvalidScope)?,
    );
    let scope = coordination
        .parent()
        .ok_or(LocalSecretFailure::InvalidScope)?;
    let request = essential_budget_native::decode_request(
        &serde_json::json!({
            "protocolVersion": 1, "callId": installation, "operation": "bootstrap",
            "context": {"mode": "local", "connectionId": installation, "generation": 1},
            "request": null,
        })
        .to_string(),
    )
    .map_err(|_| LocalSecretFailure::InvalidScope)?;
    let account = installation.to_owned();
    let observed = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let factory_observed = Arc::clone(&observed);
    let runtime = Arc::new(
        LocalRuntime::new_cancellable(
            LocalRuntimeConfig {
                resources: scope.join("unused-resources"),
                target: "synthetic-no-database".into(),
                manifest_sha256: "unused".into(),
                installation: scope.join("runtime-installation"),
            },
            environment,
            move |shutdown| {
                let store = LinuxDatabaseSecrets::new(coordination.clone(), shutdown);
                let result = store.read(&account, DatabaseSecretPurpose::Supervisor);
                factory_observed.store(
                    matches!(result, Err(LocalSecretFailure::Unavailable)),
                    std::sync::atomic::Ordering::Release,
                );
                // The fixture verifies worker/call cancellation before any database starts.
                Err::<LinuxDatabaseSecrets, _>("Synthetic credential call completed")
            },
        )
        .map_err(|_| LocalSecretFailure::Unavailable)?,
    );
    let caller_runtime = Arc::clone(&runtime);
    let caller = std::thread::spawn(move || caller_runtime.execute(request));
    let mut input = String::new();
    let received = std::io::stdin().take(7).read_to_string(&mut input);
    let started = std::time::Instant::now();
    let shutdown = runtime.shutdown();
    let reply = caller.join().map_err(|_| LocalSecretFailure::Unavailable)?;
    shutdown.map_err(|_| LocalSecretFailure::Unavailable)?;
    if received.is_err()
        || input != "cancel\n"
        || !observed.load(std::sync::atomic::Ordering::Acquire)
        || serde_json::from_str::<serde_json::Value>(&reply)
            .map_err(|_| LocalSecretFailure::Unavailable)?["error"]["code"]
            != "retry_later"
        || started.elapsed() >= std::time::Duration::from_secs(3)
    {
        return Err(LocalSecretFailure::Unavailable);
    }
    Ok(serde_json::json!({"cancelled": true, "workerJoined": true}))
}
