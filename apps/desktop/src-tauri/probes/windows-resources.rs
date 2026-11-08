//! Opt-in preparation checkpoints for positively owned disposable resources.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_libpq_library::LocalDatabaseResources,
        windows_fallback,
        windows_resources::{ResourceCheckpoint, WindowsPreparedResources},
    };
    use std::{
        io::{Read, Write},
        path::Path,
        sync::atomic::{AtomicBool, Ordering},
    };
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
    if args.len() != 5 {
        return Err("Invalid resource fixture");
    }
    let lease = windows_fallback::fixture_acquire_under(Path::new(&args[2]))?;
    let wanted = args[3].to_str().ok_or("Invalid fixture checkpoint")?;
    let wanted_count = args[4]
        .to_str()
        .ok_or("Invalid fixture count")?
        .parse::<usize>()
        .map_err(|_| "Invalid fixture count")?;
    let cancelled = AtomicBool::new(false);
    let resources = WindowsPreparedResources::fixture_prepare(
        &lease,
        LocalDatabaseResources {
            root: Path::new(&args[0]),
            target: "x86_64-pc-windows-msvc",
            manifest_sha256: args[1].to_str().ok_or("Invalid fixture digest")?,
        },
        &cancelled,
        |event, count| {
            let name = match event {
                ResourceCheckpoint::RecordPending => "record-pending",
                ResourceCheckpoint::Reserved => "reserved",
                ResourceCheckpoint::Empty => "empty",
                ResourceCheckpoint::Bound => "bound",
                ResourceCheckpoint::File => "file",
                ResourceCheckpoint::Verified => "verified",
                ResourceCheckpoint::Published => "published",
            };
            if name == wanted && count == wanted_count {
                emit(serde_json::json!({"checkpoint":name,"count":count}))?;
                match command()? {
                    b'p' => (),
                    b'c' => cancelled.store(true, Ordering::Release),
                    b'x' => std::process::exit(91),
                    _ => return Err("Invalid fixture command"),
                }
            }
            Ok(())
        },
    )?;
    // The resource owner retains its own ancestor/file pins. Releasing this lock
    // lets a second legitimate installation owner advance metadata while the
    // prepared immutable generation remains protected for a consumer.
    lease.release()?;
    emit(
        serde_json::json!({"prepared":true,"root":resources.resources().root,"installationLeaseReleased":true}),
    )?;
    if command()? != b'q' {
        return Err("Invalid fixture command");
    }
    drop(resources);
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
