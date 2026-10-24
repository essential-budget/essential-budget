//! Opt-in adoption fixture. Credentials use stdin and never enter process arguments.
#[cfg(windows)]
fn run() -> Result<(), &'static str> {
    use essential_budget_desktop::{
        local_environment::LocalEnvironment, local_libpq_library::LocalDatabaseResources,
        windows_data_directory::WindowsDataDirectory,
        windows_locations::WindowsInstallationLocations,
        windows_resources::WindowsPreparedResources, windows_server_process::WindowsServerProcess,
    };
    use essential_budget_native::DatabaseSecret;
    use std::{
        io::{Read, Write},
        path::Path,
        sync::atomic::AtomicBool,
    };
    let environment = LocalEnvironment::at_process_entry()?;
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 5 && args.len() != 6 {
        return Err("Invalid adoption fixture");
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
    let data = WindowsDataDirectory::reopen(locations.selected())?;
    if args[4] == "verify-path" && args.len() == 6 {
        data.verify_observed_path(args[5].to_str().ok_or("Invalid fixture path")?)?;
        println!("{{\"physicalDirectoryVerified\":true}}");
    } else if (args[4] == "adopt" || args[4] == "adopt-checkpoint") && args.len() == 5 {
        let mut bytes = zeroize::Zeroizing::new(vec![0; 64]);
        std::io::stdin()
            .read_exact(&mut bytes)
            .map_err(|_| "Fixture secret unavailable")?;
        let password =
            DatabaseSecret::from_stored(bytes.to_vec()).map_err(|_| "Invalid fixture secret")?;
        let (mut server, identity) = if args[4] == "adopt-checkpoint" {
            fn observe() {
                println!("{{\"authenticatedBeforeFinalObservation\":true}}");
                std::io::stdout()
                    .flush()
                    .expect("Fixture output unavailable");
                let mut command = [0];
                std::io::stdin()
                    .read_exact(&mut command)
                    .expect("Fixture input unavailable");
                if command != [b'c'] {
                    std::process::exit(92);
                }
            }
            WindowsServerProcess::fixture_adopt(
                &resources,
                &data,
                &environment,
                &password,
                observe,
            )?
        } else {
            WindowsServerProcess::adopt(&resources, &data, &environment, &password)?
        };
        println!(
            "{}",
            serde_json::json!({"adopted":true,"pid":server.process().pid(),"creation":server.process().creation_time(),"instance":identity.instance(),"user":identity.user()})
        );
        std::io::stdout()
            .flush()
            .map_err(|_| "Fixture output unavailable")?;
        let mut command = [0];
        std::io::stdin()
            .read_exact(&mut command)
            .map_err(|_| "Fixture input unavailable")?;
        match command[0] {
            b'q' => {
                server.stop()?;
                server.stop()?;
                println!("{{\"stopped\":true,\"repeatedStop\":true,\"recordAbsent\":true}}");
            }
            b'd' => (),
            b'x' => std::process::exit(91),
            _ => return Err("Invalid fixture command"),
        }
    } else {
        return Err("Invalid adoption fixture operation");
    }
    drop(data);
    drop(resources);
    locations.release()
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
