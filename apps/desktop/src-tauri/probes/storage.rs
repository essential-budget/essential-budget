//! Explicit native storage fixture driver; not installed or exposed through IPC.
#[cfg(unix)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::local_sockets::LocalSocketDirectory;
    use essential_budget_desktop::local_storage::LocalStorageLock;
    use essential_budget_native::LocalSocketName;
    use std::io::{Read, Write};
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 1 && args.len() != 3 {
        return Err("Storage fixture directory required");
    }
    let lease = LocalStorageLock::acquire(std::path::Path::new(&args[0]))?;
    let socket = if args.len() == 3 {
        let name = LocalSocketName::parse(args[2].to_str().ok_or("Invalid socket fixture name")?)?;
        Some(match args[1].to_str() {
            Some("socket-create") => LocalSocketDirectory::create(&lease, &name)?,
            Some("socket-reopen") => LocalSocketDirectory::reopen(&lease, &name)?,
            _ => return Err("Invalid socket fixture operation"),
        })
    } else {
        None
    };
    let mut output = std::io::stdout().lock();
    output
        .write_all(b"locked\n")
        .map_err(|_| "Fixture output unavailable")?;
    output.flush().map_err(|_| "Fixture output unavailable")?;
    let mut release = [0_u8];
    std::io::stdin()
        .read_exact(&mut release)
        .map_err(|_| "Fixture release unavailable")?;
    if release != [b'q'] {
        return Err("Invalid fixture release");
    }
    drop(socket);
    lease.release()
}

fn main() {
    #[cfg(unix)]
    let result = run();
    #[cfg(not(unix))]
    let result: Result<(), &'static str> = Err("Storage ACL implementation unavailable");
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
