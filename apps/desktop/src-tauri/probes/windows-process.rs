//! Standalone process-identity fixture. No product IPC or process-stop API.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::local_libpq_library::LocalDatabaseResources;
    use essential_budget_desktop::windows_process::WindowsDatabaseProcess;
    use std::{
        io::{Read, Write},
        path::Path,
        time::Duration,
    };
    let args: Vec<_> = std::env::args().skip(1).collect();
    let operation = args
        .first()
        .map(String::as_str)
        .ok_or("Invalid process fixture")?;
    if operation == "timed-hold" && args.len() == 2 {
        std::thread::sleep(Duration::from_secs(300));
        return Ok(());
    }
    if operation == "child" && args.len() == 1 {
        println!("{{\"child\":true}}");
        std::io::stdout()
            .flush()
            .map_err(|_| "Fixture output unavailable")?;
        std::io::stdin()
            .read_exact(&mut [0])
            .map_err(|_| "Fixture input unavailable")?;
        return Ok(());
    }
    let process = if matches!(operation, "postgres" | "postgres-hold") && args.len() == 5 {
        let pid = args[4].parse().map_err(|_| "Invalid process fixture")?;
        WindowsDatabaseProcess::open(
            LocalDatabaseResources {
                target: &args[1],
                root: Path::new(&args[2]),
                manifest_sha256: &args[3],
            },
            pid,
        )?
    } else if args.len() == 3 {
        let pid = args[1].parse().map_err(|_| "Invalid process fixture")?;
        WindowsDatabaseProcess::fixture_open(pid, Path::new(&args[2]))?
    } else {
        return Err("Invalid process fixture");
    };
    if operation == "repeat" {
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetProcessHandleCount};
        let mut before = 0;
        let mut after = 0;
        // SAFETY: current-process pseudo handle and valid writable counts.
        if unsafe { GetProcessHandleCount(GetCurrentProcess(), &mut before) } == 0 {
            return Err("Fixture handle observation unavailable");
        }
        for _ in 0..64 {
            let next = WindowsDatabaseProcess::fixture_open(process.pid(), Path::new(&args[2]))?;
            if next.creation_time() != process.creation_time() {
                return Err("Process fixture identity changed");
            }
            drop(next);
        }
        if unsafe { GetProcessHandleCount(GetCurrentProcess(), &mut after) } == 0 || before != after
        {
            return Err("Process fixture leaked native handles");
        }
    } else if !matches!(operation, "once" | "hold" | "postgres" | "postgres-hold") {
        return Err("Invalid process fixture");
    }
    println!(
        "{}",
        serde_json::json!({"verified":true,"pid":process.pid(),"creation":process.creation_time()})
    );
    std::io::stdout()
        .flush()
        .map_err(|_| "Fixture output unavailable")?;
    if matches!(operation, "hold" | "postgres-hold") {
        let mut command = [0];
        std::io::stdin()
            .read_exact(&mut command)
            .map_err(|_| "Fixture input unavailable")?;
        if command == [b'v'] {
            process.verify_live()?;
        } else if command != [b'q'] {
            return Err("Invalid process fixture command");
        }
        drop(process);
        println!("{{\"released\":true}}");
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
        eprintln!("Windows process fixture unavailable");
        std::process::exit(1);
    }
}
