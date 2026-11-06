//! Standalone synthetic supervisor process driver. No app IPC or real credentials.
#[cfg(unix)]
fn run(
    environment: essential_budget_desktop::local_environment::LocalEnvironment,
) -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_libpq::LocalDatabaseResources, local_secrets::DatabaseSecretStore,
        local_storage::LocalStorageLock, local_supervisor::LocalSupervisor,
    };
    use essential_budget_native::{DatabaseSecret, DatabaseSecretPurpose, LocalSecretFailure};
    use std::{
        io::{BufRead, Write},
        os::unix::fs::OpenOptionsExt,
        path::PathBuf,
        sync::atomic::AtomicBool,
    };
    struct SyntheticStore(PathBuf);
    impl SyntheticStore {
        fn path(&self, purpose: DatabaseSecretPurpose) -> PathBuf {
            self.0.join(match purpose {
                DatabaseSecretPurpose::Supervisor => "supervisor",
                DatabaseSecretPurpose::Application => "application",
            })
        }
    }
    impl DatabaseSecretStore for SyntheticStore {
        fn read(
            &self,
            _: &str,
            purpose: DatabaseSecretPurpose,
        ) -> Result<Option<DatabaseSecret>, LocalSecretFailure> {
            match std::fs::read(self.path(purpose)) {
                Ok(bytes) => DatabaseSecret::from_stored(bytes).map(Some),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(_) => Err(LocalSecretFailure::Unavailable),
            }
        }
        fn create(
            &self,
            _: &str,
            purpose: DatabaseSecretPurpose,
            value: &DatabaseSecret,
        ) -> Result<(), LocalSecretFailure> {
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(self.path(purpose))
                .map_err(|_| LocalSecretFailure::Unavailable)?;
            file.write_all(value.as_c_str().to_bytes())
                .map_err(|_| LocalSecretFailure::Unavailable)?;
            file.sync_all().map_err(|_| LocalSecretFailure::Unavailable)
        }
    }
    #[cfg(target_os = "macos")]
    struct KeychainFixture {
        store: essential_budget_desktop::local_keychain::MacDatabaseSecrets,
        ledger: PathBuf,
    }
    #[cfg(target_os = "macos")]
    impl DatabaseSecretStore for KeychainFixture {
        fn read(
            &self,
            installation: &str,
            purpose: DatabaseSecretPurpose,
        ) -> Result<Option<DatabaseSecret>, LocalSecretFailure> {
            let secret = self.store.read(installation, purpose)?;
            if secret.is_none() {
                let mut ledger = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .mode(0o600)
                    .open(&self.ledger)
                    .map_err(|_| LocalSecretFailure::Unavailable)?;
                writeln!(ledger,"{}",serde_json::json!({"installation":installation,"purpose":match purpose {DatabaseSecretPurpose::Supervisor=>"supervisor",DatabaseSecretPurpose::Application=>"application"},"observedAbsent":true})).map_err(|_| LocalSecretFailure::Unavailable)?;
                ledger
                    .sync_all()
                    .map_err(|_| LocalSecretFailure::Unavailable)?;
            }
            Ok(secret)
        }
        fn create(
            &self,
            installation: &str,
            purpose: DatabaseSecretPurpose,
            value: &DatabaseSecret,
        ) -> Result<(), LocalSecretFailure> {
            self.store.create(installation, purpose, value)
        }
    }
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    if arguments.len() != 5 && arguments.len() != 6 {
        return Err("Invalid supervisor fixture");
    }
    let fixture = PathBuf::from(&arguments[3]);
    if std::fs::read_to_string(fixture.join("owned-fixture"))
        .map_err(|_| "Invalid supervisor fixture")?
        != arguments[4]
    {
        return Err("Invalid supervisor fixture");
    }
    let resources = PathBuf::from(&arguments[1]);
    #[cfg(target_os = "linux")]
    if arguments.get(5).map(String::as_str) == Some("resource-location-controls") {
        use essential_budget_desktop::{
            local_installation::{self, InstallationObservation},
            local_libpq::{LocalClient, LocalCredentials},
            local_sockets::LocalSocketDirectory,
        };
        let lease = LocalStorageLock::acquire(&fixture.join("Synthetic installation ñ 数据"))?;
        let InstallationObservation::Committed(record) = local_installation::inspect(&lease)?
        else {
            return Err("Invalid fixture installation");
        };
        let socket = LocalSocketDirectory::reopen(&lease, record.socket())?;
        let password = SyntheticStore(fixture.join("credentials"))
            .read(record.installation(), DatabaseSecretPurpose::Supervisor)
            .map_err(|_| "Fixture credential unavailable")?
            .ok_or("Fixture credential missing")?;
        let mut client = LocalClient::connect(
            LocalDatabaseResources {
                root: &resources,
                target: &arguments[0],
                manifest_sha256: &arguments[2],
            },
            &environment,
            socket.storage(),
            LocalCredentials {
                role: c"eb_supervisor",
                database: c"postgres",
                password: password.as_c_str(),
            },
        )?;
        client.verify_server(&lease.directory().join("data"), socket.directory())?;
        client.verify_installation(&record)?;
        let plan = essential_budget_native::resource_plan(
            essential_budget_native::POSTGRES_RESOURCE_POLICY,
            &arguments[0],
        )?;
        let matched = client.resource_location_matches(&resources, &plan.version)?;
        let relocated = !client
            .resource_location_matches(&fixture.join("resource-location-control"), &plan.version)?;
        let incompatible = client.resource_location_matches(&resources, "0.0")
            == Err("Local database unavailable");
        client.check_ready()?;
        if !matched || !relocated || !incompatible {
            return Err("Fixture resource location control failed");
        }
        println!("{{\"resourceLocationVerified\":true,\"versionMismatchRefused\":true}}");
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    if let Some(operation) = arguments
        .get(5)
        .and_then(|value| value.strip_prefix("keychain-"))
    {
        use sha2::{Digest, Sha256};
        let (action, purpose) = operation
            .split_once('-')
            .ok_or("Invalid fixture keychain operation")?;
        let purpose_value = match purpose {
            "supervisor" => DatabaseSecretPurpose::Supervisor,
            "application" => DatabaseSecretPurpose::Application,
            _ => return Err("Invalid fixture keychain purpose"),
        };
        let record = essential_budget_native::LocalInstallation::parse(
            &std::fs::read(fixture.join("Synthetic installation ñ 数据/installation.json"))
                .map_err(|_| "Invalid fixture installation")?,
        )?;
        let ledger = std::fs::read_to_string(fixture.join("keychain-owned.jsonl"))
            .map_err(|_| "Invalid fixture keychain ledger")?;
        let owned = ledger.lines().any(|line| {
            serde_json::from_str::<serde_json::Value>(line).is_ok_and(|scope| {
                scope["installation"] == record.installation()
                    && scope["purpose"] == purpose
                    && scope["observedAbsent"] == true
            })
        });
        if !owned {
            return Err("Unowned fixture keychain scope");
        }
        let store = essential_budget_desktop::local_keychain::MacDatabaseSecrets::open_default()
            .map_err(|_| "Fixture keychain unavailable")?;
        let result = match action {
            "read" => match store
                .read(record.installation(), purpose_value)
                .map_err(|_| "Fixture keychain read failed")?
            {
                Some(secret) => {
                    serde_json::json!({"fingerprint":format!("{:x}",Sha256::digest(secret.as_c_str().to_bytes()))})
                }
                None => serde_json::json!({"missing":true}),
            },
            "delete" => {
                store
                    .remove(record.installation(), purpose_value)
                    .map_err(|_| "Fixture keychain deletion failed")?;
                serde_json::json!({"removed":true})
            }
            _ => return Err("Invalid fixture keychain action"),
        };
        println!("{result}");
        return Ok(());
    }
    if arguments.get(5).map(String::as_str) == Some("worker") {
        use essential_budget_desktop::local_runtime::{LocalRuntime, LocalRuntimeConfig};
        let credentials = fixture.join("credentials");
        let runtime = std::sync::Arc::new(LocalRuntime::new(
            LocalRuntimeConfig {
                resources,
                target: arguments[0].clone(),
                manifest_sha256: arguments[2].clone(),
                installation: fixture.join("Synthetic installation ñ 数据"),
            },
            environment,
            move || Ok(SyntheticStore(credentials.clone())),
        )?);
        println!("{{\"worker\":true}}");
        std::io::stdout()
            .flush()
            .map_err(|_| "Fixture output unavailable")?;
        let mut calls = Vec::new();
        for line in std::io::stdin().lock().lines() {
            let line = line.map_err(|_| "Fixture input unavailable")?;
            if line == "stop" {
                break;
            }
            if line == "progress" {
                println!(
                    "{}",
                    serde_json::json!({"progress":runtime.progress().map(|state| format!("{state:?}"))})
                );
                std::io::stdout()
                    .flush()
                    .map_err(|_| "Fixture output unavailable")?;
                continue;
            }
            let runtime = std::sync::Arc::clone(&runtime);
            calls.push(std::thread::spawn(move || {
                let caller = essential_budget_native::NativeCaller {
                    label: "main",
                    scheme: "tauri",
                    host: Some("localhost"),
                    port: None,
                    username: "",
                    password: None,
                };
                let reply = match essential_budget_native::local_request(&line, &caller) {
                    Ok(request) => runtime.execute(request),
                    Err(reply) => reply,
                };
                println!("{reply}");
                let _ = std::io::stdout().flush();
            }));
        }
        runtime.shutdown()?;
        for call in calls {
            call.join().map_err(|_| "Fixture call unavailable")?;
        }
        println!("{{\"stopped\":true}}");
        return Ok(());
    }
    let mut lease = LocalStorageLock::acquire(&fixture.join("Synthetic installation ñ 数据"))?;
    let store: Box<dyn DatabaseSecretStore> = if arguments.get(5).map(String::as_str)
        == Some("keychain")
    {
        #[cfg(target_os = "macos")]
        {
            Box::new(KeychainFixture {
                store: essential_budget_desktop::local_keychain::MacDatabaseSecrets::open_default()
                    .map_err(|_| "Fixture keychain unavailable")?,
                ledger: fixture.join("keychain-owned.jsonl"),
            })
        }
        #[cfg(not(target_os = "macos"))]
        return Err("Fixture keychain unavailable");
    } else {
        Box::new(SyntheticStore(fixture.join("credentials")))
    };
    let supervisor = LocalSupervisor::start(
        LocalDatabaseResources {
            target: &arguments[0],
            root: &resources,
            manifest_sha256: &arguments[2],
        },
        &environment,
        &mut lease,
        store.as_ref(),
        &AtomicBool::new(false),
        |progress| {
            println!(
                "{}",
                serde_json::json!({"progress": format!("{progress:?}")})
            );
            let _ = std::io::stdout().flush();
        },
    )?;
    println!(
        "{}",
        serde_json::json!({"ready": true, "instance": supervisor.identity().instance(), "user": supervisor.identity().user()})
    );
    std::io::stdout()
        .flush()
        .map_err(|_| "Fixture output unavailable")?;
    for line in std::io::stdin().lock().lines() {
        match line.map_err(|_| "Fixture input unavailable")?.as_str() {
            "check" => {
                supervisor.check_ready()?;
                println!("{{\"checked\":true}}");
                std::io::stdout()
                    .flush()
                    .map_err(|_| "Fixture output unavailable")?;
            }
            "stop" => break,
            _ => return Err("Invalid supervisor fixture operation"),
        }
    }
    supervisor.shutdown()?;
    lease.release()?;
    println!("{{\"stopped\":true}}");
    Ok(())
}

fn main() {
    #[cfg(unix)]
    let result = essential_budget_desktop::local_environment::LocalEnvironment::at_process_entry()
        .and_then(run);
    #[cfg(not(unix))]
    let result: Result<(), &'static str> = Err("Supervisor fixture unavailable");
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
