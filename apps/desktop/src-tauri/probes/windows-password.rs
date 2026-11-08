//! Opt-in synthetic password-channel and full-initialization driver.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_environment::LocalEnvironment, local_libpq_library::LocalDatabaseResources,
        local_storage::LocalStorageLock, windows_data_directory::WindowsDataDirectory,
        windows_initialization::WindowsInitialization,
        windows_initialization_process::WindowsInitializationProcess,
        windows_password_pipe::PasswordPipe,
    };
    use essential_budget_native::DatabaseSecret;
    use sha2::{Digest, Sha256};
    use std::{
        io::{BufRead, Read, Write},
        os::windows::ffi::OsStrExt,
        path::Path,
        time::{Duration, Instant},
    };
    use zeroize::Zeroizing;
    fn emit(value: serde_json::Value) -> Result<(), &'static str> {
        println!("{value}");
        std::io::stdout()
            .flush()
            .map_err(|_| "Fixture output unavailable")
    }
    fn command() -> Result<u8, &'static str> {
        let mut byte = [0];
        std::io::stdin()
            .read_exact(&mut byte)
            .map_err(|_| "Fixture command unavailable")?;
        Ok(byte[0])
    }
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let operation = args
        .first()
        .and_then(|v| v.to_str())
        .ok_or("Invalid password fixture")?;
    if operation == "wait" {
        std::thread::sleep(Duration::from_secs(300));
        return Ok(());
    }
    if operation == "read" && args.len() == 3 {
        let input = std::fs::File::open(&args[1]).map_err(|_| "Fixture channel open failed")?;
        let mut line = Zeroizing::new(Vec::new());
        let mut reader = std::io::BufReader::new(input).take(66);
        reader
            .read_until(b'\n', &mut line)
            .map_err(|_| "Fixture channel read failed")?;
        std::fs::write(
            &args[2],
            serde_json::to_vec(&serde_json::json!({
                "bytes":line.len(),"sha256":format!("{:x}",Sha256::digest(&line)),
                "newline":line.last()==Some(&b'\n')
            }))
            .map_err(|_| "Fixture encoding failed")?,
        )
        .map_err(|_| "Fixture report failed")?;
        std::thread::sleep(Duration::from_secs(300));
        drop(reader);
        return Ok(());
    }
    let environment = LocalEnvironment::at_process_entry()?;
    let mut bytes = Zeroizing::new(vec![0; 64]);
    std::io::stdin()
        .read_exact(&mut bytes)
        .map_err(|_| "Fixture secret unavailable")?;
    let password =
        DatabaseSecret::from_stored(bytes.to_vec()).map_err(|_| "Invalid fixture secret")?;
    if operation == "channel" && args.len() == 3 {
        let mut pipe = PasswordPipe::create()?;
        let application = std::env::current_exe().map_err(|_| "Fixture image unavailable")?;
        let arguments = if args[1] == "reader" {
            vec![
                "read".encode_utf16().collect(),
                pipe.name().encode_utf16().collect(),
                args[2].encode_wide().collect(),
            ]
        } else {
            vec!["wait".encode_utf16().collect()]
        };
        let child = WindowsInitializationProcess::fixture_spawn(
            &application,
            &arguments,
            &environment,
            None,
        )?;
        emit(
            serde_json::json!({"started":true,"pid":child.pid(),"pipe":pipe.name(),"handle":pipe.fixture_handle()}),
        )?;
        loop {
            match command()? {
                b'p' => {
                    if pipe.connected_to(&child)? {
                        pipe.send(&child, &password)?;
                        emit(serde_json::json!({"delivered":true}))?;
                    } else {
                        emit(serde_json::json!({"delivered":false}))?;
                    }
                }
                b'f' => {
                    let attempt = pipe.connected_to(&child).and_then(|connected| {
                        if connected {
                            pipe.send(&child, &password)
                        } else {
                            Err("Fixture reader not connected")
                        }
                    });
                    emit(serde_json::json!({"refused":attempt.is_err()}))?;
                }
                b'r' => {
                    emit(
                        serde_json::json!({"repeatRefused":pipe.send(&child,&password).is_err()}),
                    )?;
                }
                b'q' => {
                    child.cancel()?;
                    return emit(serde_json::json!({"jobEmpty":true}));
                }
                b'd' => return Ok(()),
                b'x' => std::process::exit(91),
                _ => return Err("Invalid fixture command"),
            }
        }
    }
    if ((operation == "initialize" || operation == "initialize-fallback") && args.len() == 4)
        || (operation == "initialize-prepared" && args.len() == 5)
        || (operation == "initialize-selected" && args.len() == 6)
    {
        let locations = if operation == "initialize-selected" {
            Some(essential_budget_desktop::windows_locations::WindowsInstallationLocations::fixture_acquire(
                Path::new(&args[4]), Path::new(&args[5]),
            )?)
        } else {
            None
        };
        let single_lease = if locations.is_some() {
            None
        } else if operation == "initialize-fallback" || operation == "initialize-prepared" {
            let lease = if operation == "initialize-prepared" {
                essential_budget_desktop::windows_fallback::fixture_acquire_under(Path::new(
                    &args[4],
                ))?
            } else {
                essential_budget_desktop::windows_fallback::acquire_default()?
            };
            let expected =
                std::fs::canonicalize(&args[3]).map_err(|_| "Fixture fallback path unavailable")?;
            if expected
                != std::fs::canonicalize(lease.directory())
                    .map_err(|_| "Fixture fallback path unavailable")?
            {
                return Err("Fixture fallback directory mismatch");
            }
            Some(lease)
        } else {
            Some(LocalStorageLock::acquire(Path::new(&args[3]))?)
        };
        let lease = if let Some(locations) = &locations {
            if std::fs::canonicalize(&args[3]).map_err(|_| "Fixture selected path unavailable")?
                != std::fs::canonicalize(locations.selected().directory())
                    .map_err(|_| "Fixture selected path unavailable")?
            {
                return Err("Fixture selected directory mismatch");
            }
            locations.selected()
        } else {
            single_lease.as_ref().ok_or("Fixture storage unavailable")?
        };
        let packaged = LocalDatabaseResources {
            target: "x86_64-pc-windows-msvc",
            root: Path::new(&args[1]),
            manifest_sha256: args[2].to_str().ok_or("Invalid fixture digest")?,
        };
        let prepared = if operation == "initialize-prepared" || locations.is_some() {
            Some(
                essential_budget_desktop::windows_resources::WindowsPreparedResources::prepare(
                    locations
                        .as_ref()
                        .map_or(lease, |owner| owner.resource_lease()),
                    packaged,
                    &std::sync::atomic::AtomicBool::new(false),
                )?,
            )
        } else {
            None
        };
        let resources = prepared
            .as_ref()
            .map_or(packaged, |owner| owner.resources());
        if prepared.is_some() {
            emit(serde_json::json!({"resourcesPrepared":true}))?;
        }
        let data = WindowsDataDirectory::create(lease)?;
        let mut initialization =
            WindowsInitialization::start(resources, &data, &environment, password)?;
        emit(serde_json::json!({"started":true,"pid":initialization.fixture_pid()}))?;
        loop {
            match command()? {
                b'p' => {
                    let complete = initialization.poll()?;
                    emit(
                        serde_json::json!({"complete":complete,"passwordDelivered":initialization.fixture_password_delivered()}),
                    )?;
                }
                b'w' => {
                    let deadline = Instant::now() + Duration::from_secs(120);
                    while !initialization.poll()? {
                        if Instant::now() >= deadline {
                            return Err("Fixture initialization deadline exceeded");
                        }
                        std::thread::sleep(Duration::from_millis(20));
                    }
                    emit(
                        serde_json::json!({"complete":true,"repeatedComplete":initialization.poll()?}),
                    )?;
                }
                b'q' => {
                    initialization.cancel()?;
                    emit(
                        serde_json::json!({"jobEmpty":true,"cancelledPollRefused":initialization.poll().is_err()}),
                    )?;
                    break;
                }
                b'd' => break,
                b'x' => std::process::exit(91),
                _ => return Err("Invalid fixture command"),
            }
        }
        drop(initialization);
        drop(data);
        if let Some(lease) = single_lease {
            lease.release()?;
        }
        if let Some(locations) = locations {
            locations.release()?;
        }
        return Ok(());
    }
    Err("Invalid password fixture")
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
