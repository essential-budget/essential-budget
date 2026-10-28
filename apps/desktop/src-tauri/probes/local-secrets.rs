//! Explicit synthetic keychain test driver. No production IPC is registered.
#[cfg(all(target_os = "linux", feature = "local-baseline"))]
#[path = "linux-runtime-secrets.rs"]
mod linux_runtime_secrets;
#[cfg(any(unix, windows))]
fn entropy_fixture() -> Result<serde_json::Value, essential_budget_native::LocalSecretFailure> {
    use essential_budget_desktop::local_secrets::generate_database_secret;
    use essential_budget_native::DatabaseSecret;
    use essential_budget_native::LocalSecretFailure;
    let first = generate_database_secret()?;
    let second = generate_database_secret()?;
    let recovered = DatabaseSecret::from_stored(first.as_c_str().to_bytes().to_vec())?;
    if first.as_c_str() == second.as_c_str() || first.as_c_str() != recovered.as_c_str() {
        return Err(LocalSecretFailure::InvalidValue);
    }
    Ok(serde_json::json!({"generated": true, "distinct": true, "recovered": true}))
}

#[cfg(any(target_os = "macos", target_os = "linux", windows))]
fn run() -> Result<serde_json::Value, essential_budget_native::LocalSecretFailure> {
    #[cfg(target_os = "linux")]
    use essential_budget_desktop::linux_credentials::LinuxDatabaseSecrets as Store;
    #[cfg(target_os = "macos")]
    use essential_budget_desktop::local_keychain::MacDatabaseSecrets as Store;
    use essential_budget_desktop::local_secrets::generate_database_secret;
    #[cfg(windows)]
    use essential_budget_desktop::windows_credentials::WindowsDatabaseSecrets as Store;
    use essential_budget_native::{
        database_secret_account, DatabaseSecret, DatabaseSecretPurpose, LocalSecretFailure,
    };
    use sha2::{Digest, Sha256};
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 3 {
        return Err(LocalSecretFailure::InvalidScope);
    }
    let purpose = match args[2].as_str() {
        "supervisor" => DatabaseSecretPurpose::Supervisor,
        "application" => DatabaseSecretPurpose::Application,
        _ => return Err(LocalSecretFailure::InvalidScope),
    };
    database_secret_account(&args[1], purpose)?;
    #[cfg(not(target_os = "linux"))]
    let store = Store::open_default()?;
    #[cfg(target_os = "linux")]
    let shutdown = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(
        args[0] == "cancelled-read",
    ));
    #[cfg(target_os = "linux")]
    let store = {
        if std::env::var("EB_LINUX_SECRET_FIXTURE").as_deref() != Ok("1") {
            return Err(LocalSecretFailure::InvalidScope);
        }
        let coordination = std::env::var_os("EB_SECRET_FIXTURE_COORDINATION")
            .ok_or(LocalSecretFailure::InvalidScope)?;
        Store::new(coordination.into(), std::sync::Arc::clone(&shutdown))
    };
    let fingerprint =
        |secret: &DatabaseSecret| format!("{:x}", Sha256::digest(secret.as_c_str().to_bytes()));
    match args[0].as_str() {
        #[cfg(all(target_os = "linux", feature = "local-baseline"))]
        "runtime-cancel-read" => linux_runtime_secrets::cancel(&args[1]),
        "create" => {
            let secret = generate_database_secret()?;
            store.create(&args[1], purpose, &secret)?;
            Ok(serde_json::json!({"created": true, "fingerprint": fingerprint(&secret)}))
        }
        "read" => Ok(match store.read(&args[1], purpose)? {
            Some(secret) => serde_json::json!({"fingerprint": fingerprint(&secret)}),
            None => serde_json::json!({"missing": true}),
        }),
        #[cfg(target_os = "linux")]
        "cancelled-read" => {
            store.read(&args[1], purpose)?;
            Err(LocalSecretFailure::InvalidValue)
        }
        #[cfg(target_os = "linux")]
        "lock-collection" => {
            store.fixture_lock_collection()?;
            Ok(serde_json::json!({"locked": true}))
        }
        #[cfg(target_os = "linux")]
        "cancel-read" => {
            use std::io::Read;
            let observer_flag = std::sync::Arc::clone(&shutdown);
            let observer = std::thread::spawn(move || {
                let mut input = String::new();
                let received = std::io::stdin().take(7).read_to_string(&mut input);
                observer_flag.store(true, std::sync::atomic::Ordering::Release);
                received.is_ok() && input == "cancel\n"
            });
            let started = std::time::Instant::now();
            let result = store.read(&args[1], purpose);
            if !observer
                .join()
                .map_err(|_| LocalSecretFailure::Unavailable)?
            {
                return Err(LocalSecretFailure::InvalidScope);
            }
            if !matches!(result, Err(LocalSecretFailure::Unavailable)) {
                return Err(LocalSecretFailure::InvalidValue);
            }
            for task in
                std::fs::read_dir("/proc/self/task").map_err(|_| LocalSecretFailure::Unavailable)?
            {
                let task = task.map_err(|_| LocalSecretFailure::Unavailable)?;
                let name = std::fs::read_to_string(task.path().join("comm"))
                    .map_err(|_| LocalSecretFailure::Unavailable)?;
                if name.trim() == "credential-canc" {
                    return Err(LocalSecretFailure::Unavailable);
                }
            }
            Ok(
                serde_json::json!({"cancelled": true, "observerJoined": true, "elapsedMs": started.elapsed().as_millis()}),
            )
        }
        "delete" => {
            store.remove(&args[1], purpose)?;
            Ok(serde_json::json!({"removed": true}))
        }
        #[cfg(windows)]
        "session-control" => {
            let secret = generate_database_secret()?;
            store.fixture_session_credential(&args[1], purpose, &secret)?;
            Ok(serde_json::json!({"sessionControlPresent": true}))
        }
        #[cfg(windows)]
        "hold-coordination" => {
            store.fixture_hold_coordination()?;
            Ok(serde_json::json!({"released": true}))
        }
        "malformed" => {
            store.fixture_malformed(&args[1], purpose)?;
            Ok(serde_json::json!({"created": true}))
        }
        #[cfg(target_os = "linux")]
        "duplicate" => {
            store.fixture_insert(&args[1], purpose, &"a".repeat(64), "text/plain")?;
            store.fixture_insert(&args[1], purpose, &"b".repeat(64), "text/plain")?;
            Ok(serde_json::json!({"duplicatesPresent": true}))
        }
        #[cfg(target_os = "linux")]
        "alternate-content-type" => {
            store.fixture_insert(
                &args[1],
                purpose,
                &"a".repeat(64),
                "application/octet-stream",
            )?;
            Ok(serde_json::json!({"alternateContentTypeRequested": true}))
        }
        #[cfg(target_os = "linux")]
        "observe-content-type" => {
            Ok(serde_json::json!({"contentType": store.fixture_content_type(&args[1], purpose)?}))
        }
        #[cfg(target_os = "linux")]
        "native-value-controls" => {
            store.fixture_native_values()?;
            Ok(
                serde_json::json!({"invalidNativeValuesRefused": 5, "validNativeValueAccepted": true}),
            )
        }
        #[cfg(target_os = "linux")]
        "cleanup-fixture-items" => {
            store.fixture_remove_all(&args[1], purpose)?;
            Ok(serde_json::json!({"removed": true}))
        }
        _ => Err(LocalSecretFailure::InvalidScope),
    }
}

fn main() {
    #[cfg(any(unix, windows))]
    if let Some(operation @ ("entropy" | "entropy-failure")) = std::env::args()
        .nth(1)
        .as_deref()
        .filter(|_| std::env::args().len() == 2)
    {
        let result = if operation == "entropy" {
            entropy_fixture()
        } else {
            essential_budget_desktop::local_secrets::fixture_entropy_failure()
                .map(|()| serde_json::json!({"unavailable": true}))
        };
        match result {
            Ok(result) => println!("{result}"),
            Err(error) => {
                eprintln!("{error:?}");
                std::process::exit(1);
            }
        }
        return;
    }
    #[cfg(any(target_os = "macos", target_os = "linux", windows))]
    {
        use std::io::Write;
        match run() {
            Ok(result) => {
                if std::io::stdout()
                    .write_all(result.to_string().as_bytes())
                    .is_err()
                {
                    std::process::exit(1);
                }
            }
            Err(error) => {
                // This enum contains no secret, user identity, path or OS diagnostic.
                eprintln!("{error:?}");
                std::process::exit(1);
            }
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        eprintln!("Native keychain fixture unavailable");
        std::process::exit(1);
    }
}
