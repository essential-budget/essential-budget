//! Explicit native storage fixture driver; not installed or exposed through IPC.
#[cfg(unix)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::local_sockets::LocalSocketDirectory;
    use essential_budget_desktop::local_storage::LocalStorageLock;
    use essential_budget_native::{LocalInstallation, LocalSocketName};
    use std::io::{Read, Write};
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 1 && args.len() != 3 && args.len() != 4 {
        return Err("Storage fixture directory required");
    }
    let mut lease = LocalStorageLock::acquire(std::path::Path::new(&args[0]))?;
    if args.len() == 4 {
        use essential_budget_desktop::local_installation::{self, InstallationObservation};
        let record = LocalInstallation::reserve(
            args[2]
                .to_str()
                .ok_or("Invalid installation fixture identity")?,
            LocalSocketName::parse(
                args[3]
                    .to_str()
                    .ok_or("Invalid installation fixture socket")?,
            )?,
        )?;
        match args[1].to_str() {
            Some("installation-write") => local_installation::persist(&mut lease, &record)?,
            Some("installation-stage") => local_installation::fixture_stage(&mut lease, &record)?,
            Some("installation-recover") => {
                local_installation::finish_pending(&mut lease, &record)?
            }
            Some("installation-read") => {
                if local_installation::inspect(&lease)?
                    != InstallationObservation::Committed(record)
                {
                    return Err("Unexpected installation fixture state");
                }
            }
            _ => return Err("Invalid installation fixture operation"),
        }
    }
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
    #[cfg(any(unix, windows))]
    let result = run();
    #[cfg(not(any(unix, windows)))]
    let result: Result<(), &'static str> = Err("Storage ACL implementation unavailable");
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}

#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::local_storage::LocalStorageLock;
    use std::io::{Read, Write};
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let [root, mode] = args.as_slice() else {
        return Err("Storage fixture directory and mode required");
    };
    let root = std::path::Path::new(root);
    let lease = match mode.to_str() {
        Some("create") => LocalStorageLock::acquire(root)?,
        Some("existing") => LocalStorageLock::acquire_existing(root)?,
        _ => return Err("Invalid storage fixture mode"),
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
    lease.release()
}
