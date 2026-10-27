//! Opt-in dual-location ownership and reservation fixture.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_installation, windows_locations::WindowsInstallationLocations,
    };
    use essential_budget_native::{LocalInstallation, WindowsDatabaseLocation};
    use std::{
        io::{Read, Write},
        path::Path,
    };
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if !matches!(args.len(), 2..=4) {
        return Err("Invalid location fixture");
    }
    if args.len() == 4
        && matches!(
            args[2].to_str(),
            Some("seed-original" | "seed-fallback" | "stage-original" | "stage-fallback")
        )
    {
        let mode = args[2].to_str().ok_or("Invalid fixture operation")?;
        let mut lease = if mode.ends_with("original") {
            essential_budget_desktop::local_storage::LocalStorageLock::acquire_nested(Path::new(
                &args[0],
            ))?
        } else {
            essential_budget_desktop::windows_fallback::fixture_acquire_under(Path::new(&args[1]))?
        };
        let record =
            LocalInstallation::parse(args[3].to_str().ok_or("Invalid fixture record")?.as_bytes())?;
        if mode.starts_with("stage-") {
            local_installation::fixture_stage(&mut lease, &record)?;
        } else {
            local_installation::persist(&mut lease, &record)?;
        }
        lease.release()?;
        println!("{{\"seeded\":true}}");
        return Ok(());
    }
    let mut locations = if args.len() == 3 {
        if args[2].to_str() != Some("app-parent") {
            return Err("Invalid fixture operation");
        }
        WindowsInstallationLocations::fixture_acquire_app_parent(
            Path::new(&args[0]),
            Path::new(&args[1]),
        )?
    } else {
        WindowsInstallationLocations::fixture_acquire(Path::new(&args[0]), Path::new(&args[1]))?
    };
    if args.len() == 4 {
        let record =
            LocalInstallation::parse(args[3].to_str().ok_or("Invalid fixture record")?.as_bytes())?;
        if args[2]
            .to_str()
            .is_some_and(|mode| mode.starts_with("writer-"))
        {
            return writer(
                locations,
                args[2].to_str().ok_or("Invalid fixture operation")?,
                &record,
            );
        }
        match args[2].to_str() {
            Some("reserve") => local_installation::persist(locations.selected_mut(), &record)?,
            Some("pending") => {
                local_installation::fixture_stage(locations.selected_mut(), &record)?
            }
            _ => return Err("Invalid fixture operation"),
        }
    }
    let location = match locations.location() {
        WindowsDatabaseLocation::Original => "original",
        WindowsDatabaseLocation::Fallback => "fallback",
    };
    println!(
        "{}",
        serde_json::json!({
            "location": location,
            "directory": locations.selected().directory(),
            "resourceDirectory": locations.resource_lease().directory(),
        })
    );
    std::io::stdout()
        .flush()
        .map_err(|_| "Fixture output unavailable")?;
    let mut byte = [0];
    std::io::stdin()
        .read_exact(&mut byte)
        .map_err(|_| "Fixture command unavailable")?;
    match byte[0] {
        b'q' => locations.release(),
        b'x' => std::process::exit(91),
        _ => Err("Invalid fixture command"),
    }
}

#[cfg(windows)]
fn writer(
    mut locations: essential_budget_desktop::windows_locations::WindowsInstallationLocations,
    mode: &str,
    record: &essential_budget_native::LocalInstallation,
) -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_installation::InstallationObservation, windows_data_directory::WindowsDataDirectory,
    };
    use essential_budget_native::WindowsDatabaseLocation;
    use std::io::{Read, Write};

    let location = match locations.location() {
        WindowsDatabaseLocation::Original => "original",
        WindowsDatabaseLocation::Fallback => "fallback",
    };
    let mut access = locations.access();
    let storage = access.storage();
    let resources = access.resource_lease();
    let data = match access.inspect()? {
        InstallationObservation::Vacant
        | InstallationObservation::Interrupted {
            committed: None, ..
        } => None,
        _ => Some(
            match std::fs::symlink_metadata(storage.directory().join("data")) {
                Ok(_) => WindowsDataDirectory::reopen(storage)?,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    WindowsDataDirectory::create(storage)?
                }
                Err(_) => return Err("Fixture data observation unavailable"),
            },
        ),
    };
    match mode {
        "writer-write" => access.persist(record)?,
        "writer-stage" => access.fixture_stage(record)?,
        "writer-recover" => access.finish_pending(record)?,
        _ => return Err("Invalid fixture operation"),
    }
    if let Some(data) = &data {
        if data.read_postmaster_record()?.is_some() {
            return Err("Unexpected fixture database process");
        }
    }
    println!(
        "{}",
        serde_json::json!({
            "location": location,
            "directory": storage.directory(),
            "resourceDirectory": resources.directory(),
            "writer": true,
            "dataPinned": data.is_some(),
        })
    );
    std::io::stdout()
        .flush()
        .map_err(|_| "Fixture output unavailable")?;
    let mut byte = [0];
    std::io::stdin()
        .read_exact(&mut byte)
        .map_err(|_| "Fixture command unavailable")?;
    match byte[0] {
        b'q' => {
            drop(data);
            locations.release()
        }
        b'f' if mode == "writer-stage" => {
            access.finish_pending(record)?;
            drop(data);
            locations.release()
        }
        b'x' => std::process::exit(91),
        _ => Err("Invalid fixture command"),
    }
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
