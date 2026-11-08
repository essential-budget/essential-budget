//! Opt-in persistent-server lifecycle fixture with synthetic credentials on stdin.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_environment::LocalEnvironment, local_libpq_library::LocalDatabaseResources,
        windows_data_directory::WindowsDataDirectory,
        windows_initialization::WindowsInitialization,
        windows_locations::WindowsInstallationLocations,
        windows_resources::WindowsPreparedResources, windows_server_process::WindowsServerProcess,
    };
    use essential_budget_native::DatabaseSecret;
    use sha2::{Digest, Sha256};
    use std::{
        io::{Read, Write},
        path::Path,
        sync::atomic::AtomicBool,
        time::{Duration, Instant},
    };
    fn emit(value: serde_json::Value) -> Result<(), &'static str> {
        println!("{value}");
        std::io::stdout()
            .flush()
            .map_err(|_| "Fixture output unavailable")
    }
    fn command() -> Result<u8, &'static str> {
        let mut value = [0];
        std::io::stdin()
            .read_exact(&mut value)
            .map_err(|_| "Fixture input unavailable")?;
        Ok(value[0])
    }
    fn checkpoint(pid: u32, phase: &str) {
        emit(serde_json::json!({"pid":pid,"checkpoint":phase}))
            .expect("Fixture output unavailable");
        match command() {
            Ok(b'x') => std::process::exit(91),
            Ok(b'c') => (),
            _ => std::process::exit(92),
        }
    }
    fn suspended(pid: u32) {
        checkpoint(pid, "suspended");
    }
    fn resumed(pid: u32) {
        checkpoint(pid, "resumed");
    }
    fn persistent(pid: u32) {
        checkpoint(pid, "persistent");
    }
    let environment = LocalEnvironment::at_process_entry()?;
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 7 {
        return Err("Invalid server fixture");
    }
    let port = args[4]
        .to_str()
        .and_then(|v| v.parse::<u16>().ok())
        .ok_or("Invalid fixture port")?;
    let phase = args[5].to_str().ok_or("Invalid fixture phase")?;
    let mut checkpoints: [Option<fn(u32)>; 3] = [None, None, None];
    match phase {
        "suspended" => checkpoints[0] = Some(suspended),
        "resumed" => checkpoints[1] = Some(resumed),
        "persistent" => checkpoints[2] = Some(persistent),
        "none" => (),
        _ => return Err("Invalid fixture phase"),
    }
    let locations =
        WindowsInstallationLocations::fixture_acquire(Path::new(&args[0]), Path::new(&args[1]))?;
    let resources = WindowsPreparedResources::prepare(
        locations.resource_lease(),
        LocalDatabaseResources {
            target: "x86_64-pc-windows-msvc",
            root: Path::new(&args[2]),
            manifest_sha256: args[3].to_str().ok_or("Invalid fixture digest")?,
        },
        &AtomicBool::new(false),
    )?;
    let data = if args[6] == "initialize" {
        let data = WindowsDataDirectory::create(locations.selected())?;
        let mut bytes = zeroize::Zeroizing::new(vec![0; 64]);
        std::io::stdin()
            .read_exact(&mut bytes)
            .map_err(|_| "Fixture secret unavailable")?;
        let password =
            DatabaseSecret::from_stored(bytes.to_vec()).map_err(|_| "Invalid fixture secret")?;
        let mut initialization =
            WindowsInitialization::start(resources.resources(), &data, &environment, password)?;
        let deadline = Instant::now() + Duration::from_secs(120);
        while !initialization.poll()? {
            if Instant::now() >= deadline {
                return Err("Fixture initialization deadline exceeded");
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        drop(initialization);
        data
    } else if args[6] == "existing" {
        WindowsDataDirectory::reopen(locations.selected())?
    } else {
        return Err("Invalid fixture operation");
    };
    emit(
        serde_json::json!({"initialized":true,"data":data.path(),"resources":resources.resources().root}),
    )?;
    let mut server = match command()? {
        b's' => {
            WindowsServerProcess::fixture_start(&resources, &data, &environment, port, checkpoints)?
        }
        b'r' => WindowsServerProcess::fixture_restart(
            &resources,
            &data,
            &environment,
            port,
            checkpoints,
        )?,
        _ => return Err("Invalid fixture start"),
    };
    emit(
        serde_json::json!({"started":true,"pid":server.process().pid(),"creation":server.process().creation_time()}),
    )?;
    loop {
        match command()? {
            b'p' => {
                let fingerprint = server
                    .fixture_take_predecessor_record()
                    .map(|record| format!("{:x}", Sha256::digest(record)));
                emit(serde_json::json!({"predecessorSha256":fingerprint}))?;
            }
            #[cfg(feature = "local-baseline")]
            b'i' => {
                use essential_budget_desktop::{
                    local_libpq::{LocalClient, LocalCredentials},
                    windows_loopback::WindowsLoopback,
                };
                let mut bytes = zeroize::Zeroizing::new(vec![0; 128]);
                std::io::stdin()
                    .read_exact(&mut bytes)
                    .map_err(|_| "Fixture secret unavailable")?;
                let supervisor = DatabaseSecret::from_stored(bytes[..64].to_vec())
                    .map_err(|_| "Invalid fixture secret")?;
                let application = DatabaseSecret::from_stored(bytes[64..].to_vec())
                    .map_err(|_| "Invalid fixture secret")?;
                let endpoint = WindowsLoopback::new(
                    server.process(),
                    std::num::NonZeroU16::new(port).ok_or("Invalid fixture port")?,
                )?;
                let mut client = LocalClient::connect(
                    resources.resources(),
                    &environment,
                    &endpoint,
                    LocalCredentials {
                        role: c"eb_supervisor",
                        database: c"postgres",
                        password: supervisor.as_c_str(),
                    },
                )?;
                client.verify_server(&data)?;
                let identity = client.initialize_database(&data.installation()?, &application)?;
                emit(serde_json::json!({"instance":identity.instance(),"user":identity.user()}))?;
            }
            b'q' => {
                server.stop()?;
                server.stop()?;
                emit(
                    serde_json::json!({"stopped":true,"repeatedStop":true,"recordAbsent":data.read_postmaster_record()?.is_none()}),
                )?;
                break;
            }
            b'd' => break,
            b'x' => std::process::exit(91),
            _ => return Err("Invalid fixture command"),
        }
    }
    drop(server);
    drop(data);
    drop(resources);
    locations.release()?;
    Ok(())
}

fn main() {
    #[cfg(windows)]
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
    #[cfg(not(windows))]
    std::process::exit(1);
}
