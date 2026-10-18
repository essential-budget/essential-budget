//! Explicit native storage fixture driver; not installed or exposed through IPC.
#[cfg(unix)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::local_storage::LocalStorageLock;
    use std::io::{Read, Write};
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 1 {
        return Err("Storage fixture directory required");
    }
    let lease = LocalStorageLock::acquire(std::path::Path::new(&args[0]))?;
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
