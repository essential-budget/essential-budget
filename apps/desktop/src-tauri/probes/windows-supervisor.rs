//! Opt-in supervisor fixture with installation-scoped native credentials.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_environment::LocalEnvironment, local_libpq::LocalDatabaseResources,
        local_secrets::DatabaseSecretStore, windows_credentials::WindowsDatabaseSecrets,
        windows_locations::WindowsInstallationLocations, windows_supervisor::WindowsSetup,
    };
    use essential_budget_native::{
        DatabaseSecret, DatabaseSecretPurpose, LocalProgress, LocalSecretFailure,
    };
    use std::{
        cell::Cell,
        io::{Read, Write},
        path::PathBuf,
        sync::{
            atomic::{AtomicBool, Ordering},
            mpsc, Arc,
        },
    };

    fn emit(value: serde_json::Value) -> Result<(), &'static str> {
        println!("{value}");
        std::io::stdout()
            .flush()
            .map_err(|_| "Fixture output unavailable")
    }
    struct FixtureStore {
        store: WindowsDatabaseSecrets,
        ledger: PathBuf,
        deny_redundant_read: bool,
        reads: [Cell<u32>; 2],
    }
    fn purpose_name(purpose: DatabaseSecretPurpose) -> &'static str {
        match purpose {
            DatabaseSecretPurpose::Supervisor => "supervisor",
            DatabaseSecretPurpose::Application => "application",
        }
    }
    impl DatabaseSecretStore for FixtureStore {
        fn read(
            &self,
            installation: &str,
            purpose: DatabaseSecretPurpose,
        ) -> Result<Option<DatabaseSecret>, LocalSecretFailure> {
            let index = match purpose {
                DatabaseSecretPurpose::Supervisor => 0,
                DatabaseSecretPurpose::Application => 1,
            };
            self.reads[index].set(self.reads[index].get() + 1);
            if self.deny_redundant_read && self.reads[index].get() > 2 {
                return Err(LocalSecretFailure::Unavailable);
            }
            let value = self.store.read(installation, purpose)?;
            if value.is_none() {
                let mut ledger = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&self.ledger)
                    .map_err(|_| LocalSecretFailure::Unavailable)?;
                writeln!(ledger,"{}",serde_json::json!({"installation":installation,"purpose":purpose_name(purpose),"observedAbsent":true})).map_err(|_| LocalSecretFailure::Unavailable)?;
                ledger
                    .sync_all()
                    .map_err(|_| LocalSecretFailure::Unavailable)?;
            }
            Ok(value)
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
    let environment = LocalEnvironment::at_process_entry()?;
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 7 {
        return Err("Invalid supervisor fixture");
    }
    let root = PathBuf::from(&args[5]);
    if std::fs::read(root.join("owned-fixture")).map_err(|_| "Invalid supervisor fixture")?
        != args[6].to_str().ok_or("Invalid fixture token")?.as_bytes()
    {
        return Err("Invalid supervisor fixture");
    }
    let operation = args[4].to_str().ok_or("Invalid fixture operation")?;
    let store = FixtureStore {
        store: WindowsDatabaseSecrets::open_default()
            .map_err(|_| "Fixture credential store unavailable")?,
        ledger: root.join("credential-ownership.jsonl"),
        deny_redundant_read: operation == "refuse-redundant-read",
        reads: [Cell::new(0), Cell::new(0)],
    };
    if operation == "worker" {
        use essential_budget_desktop::local_runtime::{LocalRuntime, LocalRuntimeConfig};
        use std::io::BufRead;
        let ledger = root.join("credential-ownership.jsonl");
        let runtime = Arc::new(LocalRuntime::fixture_new(
            LocalRuntimeConfig {
                resources: PathBuf::from(&args[2]),
                target: "x86_64-pc-windows-msvc".into(),
                manifest_sha256: args[3].to_str().ok_or("Invalid fixture digest")?.into(),
                installation: PathBuf::from(&args[0]),
            },
            environment,
            move || {
                Ok(FixtureStore {
                    store: WindowsDatabaseSecrets::open_default()
                        .map_err(|_| "Fixture credential store unavailable")?,
                    ledger: ledger.clone(),
                    deny_redundant_read: false,
                    reads: [Cell::new(0), Cell::new(0)],
                })
            },
            PathBuf::from(&args[1]),
        )?);
        emit(serde_json::json!({"worker":true}))?;
        let mut calls = Vec::new();
        for line in std::io::stdin().lock().lines() {
            let line = line.map_err(|_| "Fixture input unavailable")?;
            if line == "stop" {
                break;
            }
            if line == "progress" {
                emit(
                    serde_json::json!({"progress":runtime.progress().map(|stage|format!("{stage:?}"))}),
                )?;
                continue;
            }
            let runtime = Arc::clone(&runtime);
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
        return emit(serde_json::json!({"stopped":true}));
    }
    let mut locations =
        WindowsInstallationLocations::fixture_acquire(args[0].as_ref(), args[1].as_ref())?;
    let selected = locations.selected().directory().to_owned();
    if operation == "cleanup-credentials" {
        use essential_budget_desktop::local_installation::{inspect, InstallationObservation};
        let record = match inspect(locations.selected())? {
            InstallationObservation::Committed(record) => Some(record),
            InstallationObservation::Interrupted { pending, .. } => Some(pending),
            InstallationObservation::Vacant => None,
        };
        match selected.join("data").symlink_metadata() {
            Ok(_) => {
                let data =
                    essential_budget_desktop::windows_data_directory::WindowsDataDirectory::reopen(
                        locations.selected(),
                    )?;
                if data.read_postmaster_record()?.is_some() {
                    return Err("Fixture server absence unavailable");
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err("Fixture data observation unavailable"),
        }
        if let Some(record) = record {
            let ledger = match std::fs::read_to_string(&store.ledger) {
                Ok(ledger) => ledger,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
                Err(_) => return Err("Fixture credential ledger unavailable"),
            };
            let entries = ledger
                .lines()
                .map(serde_json::from_str::<serde_json::Value>)
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| "Invalid fixture credential ledger")?;
            let purposes = [
                DatabaseSecretPurpose::Supervisor,
                DatabaseSecretPurpose::Application,
            ];
            // Check both targets before deleting either. An unavailable read
            // or an existing unowned credential never means absence.
            for purpose in purposes {
                let present = store
                    .store
                    .read(record.installation(), purpose)
                    .map_err(|_| "Fixture credential observation unavailable")?
                    .is_some();
                let owned = entries.iter().any(|entry| {
                    entry["installation"] == record.installation()
                        && entry["purpose"] == purpose_name(purpose)
                        && entry["observedAbsent"] == true
                });
                if present && !owned {
                    return Err("Fixture credential ownership unavailable");
                }
            }
            for purpose in purposes {
                if store
                    .store
                    .read(record.installation(), purpose)
                    .map_err(|_| "Fixture credential observation unavailable")?
                    .is_some()
                {
                    store
                        .store
                        .remove(record.installation(), purpose)
                        .map_err(|_| "Fixture credential cleanup unavailable")?;
                }
                if store
                    .store
                    .read(record.installation(), purpose)
                    .map_err(|_| "Fixture credential absence unavailable")?
                    .is_some()
                {
                    return Err("Fixture credential remains");
                }
            }
        } else if store
            .ledger
            .try_exists()
            .map_err(|_| "Fixture credential ledger unavailable")?
        {
            return Err("Fixture metadata unavailable");
        }
        locations.release()?;
        return emit(serde_json::json!({"ownedCredentialsAbsent":true}));
    }
    if !matches!(
        operation,
        "start"
            | "observe-starting"
            | "hold-schema"
            | "prepare"
            | "refuse-redundant-read"
            | "cancel-credentials"
            | "cancel-initializing"
            | "cancel-schema"
            | "cancel-recovering"
    ) {
        return Err("Invalid fixture operation");
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    let input_cancelled = Arc::clone(&cancelled);
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut byte = [0];
        loop {
            if std::io::stdin().read_exact(&mut byte).is_err() {
                input_cancelled.store(true, Ordering::Release);
                break;
            }
            if byte[0] == b'c' {
                input_cancelled.store(true, Ordering::Release);
            } else if sender.send(byte[0]).is_err() {
                break;
            }
        }
    });
    let mut previous = None;
    let mut recoveries = 0;
    let mut progress = |stage| {
        if stage == LocalProgress::Recovering {
            recoveries += 1;
            if operation == "observe-starting" && recoveries == 2 {
                emit(serde_json::json!({"observing":true})).expect("Fixture output unavailable");
                if receiver.recv().expect("Fixture command unavailable") != b'r' {
                    panic!("Invalid fixture observation command");
                }
            }
        }
        if matches!(
            (operation, stage),
            ("cancel-credentials", LocalProgress::Credentials)
                | ("cancel-initializing", LocalProgress::Initializing)
                | ("cancel-schema", LocalProgress::Schema)
                | ("cancel-recovering", LocalProgress::Recovering)
        ) {
            cancelled.store(true, Ordering::Release);
        }
        if previous != Some(stage) {
            emit(serde_json::json!({"progress":format!("{stage:?}")}))
                .expect("Fixture output unavailable");
            previous = Some(stage);
        }
        if operation == "hold-schema" && stage == LocalProgress::Schema {
            let bytes = std::fs::read(selected.join("data/postmaster.pid"))
                .expect("Fixture process record unavailable");
            let essential_budget_native::WindowsPostmasterRecord::Complete(observed) =
                essential_budget_native::windows_postmaster_observation(&bytes)
                    .expect("Invalid fixture process record")
            else {
                panic!("Incomplete fixture process record")
            };
            emit(
                serde_json::json!({"schema":true,"pid":observed.pid,"data":selected.join("data")}),
            )
            .expect("Fixture output unavailable");
            match receiver.recv().expect("Fixture command unavailable") {
                b'x' => std::process::exit(91),
                b'r' => (),
                _ => panic!("Invalid fixture schema command"),
            }
        }
    };
    let mut setup = WindowsSetup::prepare(
        &mut locations,
        LocalDatabaseResources {
            root: args[2].as_ref(),
            target: "x86_64-pc-windows-msvc",
            manifest_sha256: args[3].to_str().ok_or("Invalid fixture digest")?,
        },
        &environment,
        &store,
        &cancelled,
        &mut progress,
    )?;
    if operation == "prepare" {
        drop(setup);
        locations.release()?;
        return emit(serde_json::json!({"prepared":true,"directory":selected}));
    }
    let supervisor = setup.start(&cancelled, &mut progress)?;
    supervisor.check_ready()?;
    let (process, resources) = supervisor.fixture_process();
    emit(
        serde_json::json!({"ready":true,"directory":selected,"data":selected.join("data"),"resources":resources.root,"pid":process.pid(),"creation":process.creation_time(),"instance":supervisor.identity().instance(),"user":supervisor.identity().user()}),
    )?;
    loop {
        match receiver.recv().map_err(|_| "Fixture command unavailable")? {
            b'b' => emit(
                serde_json::from_str(&supervisor.bootstrap()?)
                    .map_err(|_| "Fixture bootstrap malformed")?,
            )?,
            b'x' => std::process::exit(91),
            b'q' => break,
            _ => return Err("Invalid fixture command"),
        }
    }
    supervisor.shutdown()?;
    drop(setup);
    locations.release()?;
    emit(serde_json::json!({"stopped":true}))
}
fn main() {
    #[cfg(windows)]
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
    #[cfg(not(windows))]
    {
        eprintln!("Windows target required");
        std::process::exit(1);
    }
}
