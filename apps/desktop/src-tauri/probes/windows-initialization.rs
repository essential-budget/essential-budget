//! Standalone restricted-process fixture; no product command or password input.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_environment::LocalEnvironment, local_libpq_library::LocalDatabaseResources,
        windows_initialization_process::WindowsInitializationProcess,
    };
    use std::{
        io::{Read, Write},
        os::windows::ffi::OsStrExt,
        path::Path,
        time::{Duration, Instant},
    };
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let operation = args
        .first()
        .and_then(|value| value.to_str())
        .ok_or("Invalid initialization fixture")?;
    if operation == "grandchild" {
        std::thread::sleep(Duration::from_secs(300));
        return Ok(());
    }
    if matches!(
        operation,
        "child" | "tree" | "exit-seven" | "nested" | "handle"
    ) && args.len() >= 2
    {
        let mut value = serde_json::json!({"pid":std::process::id(),
            "arguments":args.iter().skip(2).map(|v|v.encode_wide().collect::<Vec<u16>>()).collect::<Vec<_>>(),
            "restrictedEnvironment":std::env::var("PG_RESTRICT_EXEC").as_deref() == Ok("1"),
            "postgresVariables":std::env::vars_os().filter(|(name,_)|name.to_string_lossy().to_uppercase().starts_with("PG")).count()});
        if operation == "handle" && args.len() == 3 {
            use windows_sys::Win32::{
                Foundation::GetHandleInformation, System::Threading::SetEvent,
            };
            let handle = args[2]
                .to_str()
                .and_then(|v| v.parse::<usize>().ok())
                .ok_or("Invalid fixture handle")?;
            let mut flags = 0;
            value["candidateHandleValid"] =
                serde_json::json!(unsafe { GetHandleInformation(handle as _, &mut flags) } != 0);
            value["candidateSignalAttempted"] = serde_json::json!(true);
            value["candidateSignalSucceeded"] =
                serde_json::json!(unsafe { SetEvent(handle as _) } != 0);
        }
        value["environmentNames"] = serde_json::json!(std::env::vars_os()
            .map(|(name, _)| name.to_string_lossy().into_owned())
            .collect::<Vec<_>>());
        value["commandProcessor"] =
            serde_json::json!(std::env::var("COMSPEC").map_err(|_| "Fixture shell unavailable")?);
        value["path"] =
            serde_json::json!(std::env::var("PATH").map_err(|_| "Fixture path unavailable")?);
        value["systemRoot"] =
            serde_json::json!(std::env::var("SystemRoot").map_err(|_| "Fixture root unavailable")?);
        value["windowsDirectory"] =
            serde_json::json!(std::env::var("WINDIR").map_err(|_| "Fixture root unavailable")?);
        value["workingDirectory"] = serde_json::json!(
            std::env::current_dir().map_err(|_| "Fixture directory unavailable")?
        );
        let mut nested = None;
        if operation == "tree" {
            let child = std::process::Command::new(
                std::env::current_exe().map_err(|_| "Fixture image unavailable")?,
            )
            .arg("grandchild")
            .spawn()
            .map_err(|_| "Fixture descendant unavailable")?;
            value["descendant"] = serde_json::json!(child.id());
        } else if operation == "nested" {
            // Entry sealing starts a fresh image before any owned state. For
            // this synthetic restricted caller, remove only the parent's marker
            // in a dedicated fresh process and exercise the same production entry.
            let child = std::process::Command::new(
                std::env::current_exe().map_err(|_| "Fixture image unavailable")?,
            )
            .args(["nested-launch".as_ref(), args[1].as_os_str()])
            .env_remove("PG_RESTRICT_EXEC")
            .spawn()
            .map_err(|_| "Fixture nested caller unavailable")?;
            value["descendant"] = serde_json::json!(child.id());
            nested = Some(child);
        }
        std::fs::write(
            &args[1],
            serde_json::to_vec(&value).map_err(|_| "Fixture report unavailable")?,
        )
        .map_err(|_| "Fixture report unavailable")?;
        if operation == "exit-seven" {
            std::process::exit(7);
        }
        if let Some(mut child) = nested {
            let _ = child.wait();
        }
        std::thread::sleep(Duration::from_secs(300));
        return Ok(());
    }
    let environment = LocalEnvironment::at_process_entry()?;
    let parent_environment: std::collections::BTreeMap<_, _> = std::env::vars_os().collect();
    if operation == "inspect-parent" {
        println!("{{\"parentReady\":true}}");
        std::io::stdout()
            .flush()
            .map_err(|_| "Fixture output unavailable")?;
        let mut ready = [0];
        std::io::stdin()
            .read_exact(&mut ready)
            .map_err(|_| "Fixture input unavailable")?;
        if ready != [b's'] {
            return Err("Invalid fixture synchronization");
        }
    }

    if operation == "nested-launch" && args.len() == 2 {
        let executable = std::env::current_exe().map_err(|_| "Fixture image unavailable")?;
        let output = Path::new(&args[1]).with_extension("nested.json");
        let arguments = vec![
            "child".encode_utf16().collect(),
            output.as_os_str().encode_wide().collect(),
        ];
        let child = WindowsInitializationProcess::fixture_spawn(
            &executable,
            &arguments,
            &environment,
            None,
        )?;
        std::thread::sleep(Duration::from_secs(300));
        child.cancel()?;
        return Ok(());
    }
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    let inheritable = if operation == "inheritance" {
        use windows_sys::Win32::{Security::SECURITY_ATTRIBUTES, System::Threading::CreateEventW};
        let security = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: std::ptr::null_mut(),
            bInheritHandle: 1,
        };
        let event = unsafe { CreateEventW(&security, 1, 0, std::ptr::null()) };
        if event.is_null() {
            return Err("Fixture inheritable event unavailable");
        }
        Some(unsafe { OwnedHandle::from_raw_handle(event) })
    } else {
        None
    };
    let child = if operation == "version" && args.len() == 4 {
        WindowsInitializationProcess::version(
            LocalDatabaseResources {
                target: args[1].to_str().ok_or("Invalid fixture target")?,
                root: Path::new(&args[2]),
                manifest_sha256: args[3].to_str().ok_or("Invalid fixture digest")?,
            },
            &environment,
        )?
    } else if matches!(
        operation,
        "run" | "crash" | "inheritance" | "inspect-parent"
    ) && args.len() >= 2
    {
        fn crash(pid: u32) {
            println!("{}", serde_json::json!({"suspended":true,"pid":pid}));
            let _ = std::io::stdout().flush();
            let _ = std::io::stdin().read_exact(&mut [0]);
            std::process::exit(91);
        }
        let mut arguments = args
            .iter()
            .skip(2)
            .map(|v| v.encode_wide().collect())
            .collect::<Vec<_>>();
        if let Some(event) = &inheritable {
            arguments.push(
                (event.as_raw_handle() as usize)
                    .to_string()
                    .encode_utf16()
                    .collect(),
            );
        }
        WindowsInitializationProcess::fixture_spawn(
            Path::new(&args[1]),
            &arguments,
            &environment,
            if operation == "crash" {
                Some(crash)
            } else {
                None
            },
        )?
    } else {
        return Err("Invalid initialization fixture");
    };
    println!(
        "{}",
        serde_json::json!({"started":true,"pid":child.pid(),"parentEnvironmentSealed":environment.verify().is_ok(),
            "parentEnvironmentUnchanged":parent_environment == std::env::vars_os().collect()})
    );
    std::io::stdout()
        .flush()
        .map_err(|_| "Fixture output unavailable")?;
    let mut command = [b'w'];
    if operation != "version" {
        std::io::stdin()
            .read_exact(&mut command)
            .map_err(|_| "Fixture input unavailable")?;
    }
    if let Some(event) = &inheritable {
        use windows_sys::Win32::{
            Foundation::WAIT_TIMEOUT, System::Threading::WaitForSingleObject,
        };
        // Values are process-local. Observe this exact original event after the
        // child has attempted to signal its candidate handle and written its receipt.
        if unsafe { WaitForSingleObject(event.as_raw_handle(), 0) } != WAIT_TIMEOUT {
            return Err("Unlisted fixture event was inherited");
        }
    }
    if command == [b'w'] {
        let deadline = Instant::now() + Duration::from_secs(45);
        loop {
            if let Some(code) = child.try_wait()? {
                child.cancel()?;
                println!("{}", serde_json::json!({"exit":code,"jobEmpty":true}));
                break;
            }
            if Instant::now() >= deadline {
                return Err("Initialization fixture deadline exceeded");
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    } else if command == [b'c'] {
        child.cancel()?;
        println!("{{\"cancelled\":true,\"jobEmpty\":true}}");
    } else if command != [b'q'] {
        return Err("Invalid initialization fixture command");
    }
    drop(child);
    environment.verify()?;
    if parent_environment != std::env::vars_os().collect() {
        return Err("Fixture parent environment changed");
    }
    Ok(())
}

fn main() {
    #[cfg(windows)]
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
    #[cfg(not(windows))]
    {
        eprintln!("Windows initialization fixture unavailable");
        std::process::exit(1);
    }
}
