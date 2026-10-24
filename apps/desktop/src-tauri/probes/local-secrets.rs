//! Explicit synthetic keychain test driver. No production IPC is registered.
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

#[cfg(any(target_os = "macos", windows))]
fn run() -> Result<serde_json::Value, essential_budget_native::LocalSecretFailure> {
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
    let store = Store::open_default()?;
    let fingerprint =
        |secret: &DatabaseSecret| format!("{:x}", Sha256::digest(secret.as_c_str().to_bytes()));
    match args[0].as_str() {
        "create" => {
            let secret = generate_database_secret()?;
            store.create(&args[1], purpose, &secret)?;
            Ok(serde_json::json!({"created": true, "fingerprint": fingerprint(&secret)}))
        }
        "read" => Ok(match store.read(&args[1], purpose)? {
            Some(secret) => serde_json::json!({"fingerprint": fingerprint(&secret)}),
            None => serde_json::json!({"missing": true}),
        }),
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
    #[cfg(any(target_os = "macos", windows))]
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
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        eprintln!("Native keychain fixture unavailable");
        std::process::exit(1);
    }
}
