//! Standalone data-directory lifetime fixture, excluded from application IPC.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_storage::LocalStorageLock, windows_data_directory::WindowsDataDirectory,
    };
    use sha2::{Digest, Sha256};
    use std::io::{Read, Write};
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 {
        return Err("Data fixture directory and mode required");
    }
    let lease = LocalStorageLock::acquire_existing(std::path::Path::new(&args[0]))?;
    let directory = match args[1].to_str() {
        Some("create") => WindowsDataDirectory::create(&lease)?,
        Some("reopen") => WindowsDataDirectory::reopen(&lease)?,
        _ => return Err("Invalid data fixture operation"),
    };
    let mut output = std::io::stdout().lock();
    output
        .write_all(b"held\n")
        .map_err(|_| "Fixture output unavailable")?;
    output.flush().map_err(|_| "Fixture output unavailable")?;
    loop {
        let mut command = [0_u8];
        std::io::stdin()
            .read_exact(&mut command)
            .map_err(|_| "Fixture input unavailable")?;
        match command[0] {
            b'q' => break,
            b'r' => {
                let observed = match directory.read_postmaster_record()? {
                    None => serde_json::json!({"present": false}),
                    Some(bytes) => serde_json::json!({"present": true, "bytes": bytes.len(),
                        "sha256": format!("{:x}", Sha256::digest(bytes))}),
                };
                writeln!(output, "{observed}").map_err(|_| "Fixture output unavailable")?;
                output.flush().map_err(|_| "Fixture output unavailable")?;
            }
            _ => return Err("Invalid data fixture command"),
        }
    }
    drop(directory);
    lease.release()
}

fn main() {
    #[cfg(windows)]
    let result = run();
    #[cfg(not(windows))]
    let result: Result<(), &'static str> = Err("Actual Windows data ownership is required");
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
