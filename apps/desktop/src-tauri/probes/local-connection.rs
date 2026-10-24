//! Isolated native local-connection fixture; never exposes an application IPC.
#[cfg(any(unix, windows))]
fn run(
    environment: essential_budget_desktop::local_environment::LocalEnvironment,
) -> Result<(), &'static str> {
    use std::io::Write;
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    #[cfg(windows)]
    if !crt_environment_is_clean() {
        return Err("Invalid native runtime environment");
    }
    if arguments.first().map(String::as_str) == Some("exit-status") {
        std::process::exit(23);
    }
    if arguments.first().map(String::as_str) == Some("library") {
        return library_fixture(&environment, &arguments);
    }
    if arguments.first().map(String::as_str) == Some("connect") {
        return connection_fixture(&environment, &arguments);
    }
    if arguments.first().map(String::as_str) == Some("reintroduced-environment") {
        // This fixture has one thread and no UI/native client initialization.
        // Production request handlers never mutate the process environment.
        std::env::set_var("PGHOSTADDR", "127.0.0.1");
        return environment.verify();
    }
    if arguments.first().map(String::as_str) != Some("environment") {
        return Err("Invalid local connection fixture operation");
    }
    environment.verify()?;
    let result = serde_json::json!({
        "isolated": true,
        "pid": std::process::id(),
        "argument": arguments.get(1),
        "unrelatedSetting": std::env::var("EB_SYNTHETIC_SETTING").ok(),
    });
    std::io::stdout()
        .write_all(result.to_string().as_bytes())
        .map_err(|_| "Fixture output unavailable")
}

#[cfg(any(unix, windows))]
fn library_fixture(
    environment: &essential_budget_desktop::local_environment::LocalEnvironment,
    args: &[String],
) -> Result<(), &'static str> {
    use essential_budget_desktop::local_libpq_library::{
        LocalDatabaseResources, LocalLibpqLibrary,
    };
    use std::io::Write;
    use std::path::Path;
    environment.verify()?;
    if !(5..=6).contains(&args.len()) {
        return Err("Invalid native library fixture");
    }
    let resources = LocalDatabaseResources {
        target: &args[1],
        root: Path::new(&args[2]),
        manifest_sha256: &args[3],
    };
    let result = match args[4].as_str() {
        "version" if args.len() == 5 => {
            serde_json::json!({"version": LocalLibpqLibrary::open(resources)?.version()?})
        }
        "lifetime" if args.len() == 5 => {
            let first = LocalLibpqLibrary::open(resources)?;
            let second = LocalLibpqLibrary::open(resources)?;
            drop(first);
            if second.version()? != 170011 {
                return Err("Native library owner released too early");
            }
            serde_json::json!({"retained": true})
        }
        "missing-symbol" if args.len() == 5 => {
            LocalLibpqLibrary::open(resources)?.fixture_missing_symbol()?;
            serde_json::json!({"missingRefused": true, "usable": true})
        }
        #[cfg(windows)]
        "preloaded" if args.len() == 6 => {
            LocalLibpqLibrary::fixture_preloaded_conflict(resources, Path::new(&args[5]))?;
            serde_json::json!({"conflictRefused": true, "recovered": true})
        }
        #[cfg(windows)]
        "search" if args.len() == 6 => {
            LocalLibpqLibrary::fixture_dependency_search(Path::new(&args[5]))?;
            serde_json::json!({"fallbackRefused": true})
        }
        _ => return Err("Invalid native library fixture"),
    };
    std::io::stdout()
        .write_all(result.to_string().as_bytes())
        .map_err(|_| "Fixture output unavailable")
}

#[cfg(any(unix, windows))]
fn connection_fixture(
    environment: &essential_budget_desktop::local_environment::LocalEnvironment,
    args: &[String],
) -> Result<(), &'static str> {
    use essential_budget_desktop::local_libpq::{
        LocalClient, LocalCredentials, LocalDatabaseResources,
    };
    #[cfg(unix)]
    use essential_budget_desktop::local_storage::LocalStorageLock;
    use std::ffi::CString;
    use std::io::{Read, Write};
    use std::path::Path;
    #[cfg(unix)]
    if args.len() != 6 {
        return Err("Invalid local connection fixture operation");
    }
    #[cfg(windows)]
    if !(7..=8).contains(&args.len()) {
        return Err("Invalid local connection fixture operation");
    }
    #[cfg(unix)]
    let operation = &args[5];
    #[cfg(windows)]
    let operation = &args[6];
    // Synthetic credentials arrive on stdin, never in process arguments.
    let mut input = Vec::new();
    std::io::stdin()
        .take(65537)
        .read_to_end(&mut input)
        .map_err(|_| "Fixture input unavailable")?;
    if input.len() > 65536 {
        return Err("Invalid fixture input");
    }
    let input: serde_json::Value =
        serde_json::from_slice(&input).map_err(|_| "Invalid fixture input")?;
    let text = |key: &str| -> Result<CString, &'static str> {
        CString::new(
            input
                .get(key)
                .and_then(serde_json::Value::as_str)
                .ok_or("Invalid fixture input")?,
        )
        .map_err(|_| "Invalid fixture input")
    };
    let role = text("role")?;
    let database = text("database")?;
    let password = text("password")?;
    let value = text("value")?;
    let resources = LocalDatabaseResources {
        target: &args[1],
        root: Path::new(&args[2]),
        manifest_sha256: &args[3],
    };
    #[cfg(unix)]
    let socket = LocalStorageLock::acquire(Path::new(&args[4]))?;
    #[cfg(unix)]
    let endpoint = &socket;
    #[cfg(unix)]
    let connect = if operation == "wrong-peer" {
        LocalClient::fixture_wrong_peer
    } else {
        LocalClient::connect
    };
    #[cfg(windows)]
    let process = {
        use essential_budget_desktop::windows_process::WindowsDatabaseProcess;
        let pid = args[4].parse().map_err(|_| "Invalid fixture process")?;
        if args.len() == 8 {
            WindowsDatabaseProcess::fixture_open(pid, Path::new(&args[7]))?
        } else {
            WindowsDatabaseProcess::open(resources, pid)?
        }
    };
    #[cfg(windows)]
    let endpoint = &essential_budget_desktop::windows_loopback::WindowsLoopback::new(
        &process,
        args[5].parse().map_err(|_| "Invalid fixture port")?,
    )?;
    #[cfg(windows)]
    let connect = LocalClient::connect;
    let mut client = connect(
        resources,
        environment,
        endpoint,
        LocalCredentials {
            role: &role,
            database: &database,
            password: &password,
        },
    )?;
    let result = match operation.as_str() {
        "ready" => {
            client.check_ready()?;
            serde_json::json!({"ready": true})
        }
        "echo" | "notice" | "server-settings" => {
            serde_json::json!({"value": client.fixture_query(operation, &value)?})
        }
        #[cfg(feature = "local-baseline")]
        "schema" => {
            let identity = client.initialize_schema()?;
            serde_json::json!({"instance": identity.instance(), "user": identity.user()})
        }
        "identity" => {
            let identity = client.local_identity()?;
            serde_json::json!({"instance": identity.instance(), "user": identity.user()})
        }
        "error" | "stall" | "batch-error" | "batch-open" | "batch-rollback" => {
            let refused = client.fixture_query(operation, &value).is_err();
            let closed = client.check_ready().is_err();
            if !refused || !closed {
                return Err("Fixture expected a closed failed connection");
            }
            serde_json::json!({"refused": refused, "closed": closed})
        }
        _ => return Err("Invalid local connection fixture operation"),
    };
    drop(client);
    #[cfg(unix)]
    socket.release()?;
    std::io::stdout()
        .write_all(result.to_string().as_bytes())
        .map_err(|_| "Fixture output unavailable")
}

#[cfg(windows)]
fn crt_environment_is_clean() -> bool {
    #[cfg_attr(target_env = "msvc", link(name = "ucrt"))]
    #[cfg_attr(target_env = "gnu", link(name = "msvcrt"))]
    unsafe extern "C" {
        fn getenv(name: *const std::ffi::c_char) -> *mut std::ffi::c_char;
    }
    [c"PGHOSTADDR", c"PGPASSWORD", c"PGSERVICEFILE"]
        .iter()
        // SAFETY: fixed NUL-terminated names, single-threaded fixture. Only the
        // nullness is inspected; stored values are never copied or disclosed.
        .all(|name| unsafe { getenv(name.as_ptr()).is_null() })
}

fn main() {
    #[cfg(windows)]
    let _initial = crt_environment_is_clean();
    #[cfg(windows)]
    if std::env::args().nth(1).as_deref() == Some("os-only-environment") {
        // Negative control: demonstrate why changing only the OS environment
        // cannot satisfy the independent native-runtime assertion in run().
        let names: Vec<_> = std::env::vars_os()
            .filter_map(|(name, _)| {
                essential_budget_native::postgres_environment_name(name.as_encoded_bytes())
                    .then_some(name)
            })
            .collect();
        for name in names {
            std::env::remove_var(name);
        }
    }
    #[cfg(any(unix, windows))]
    let result = essential_budget_desktop::local_environment::LocalEnvironment::at_process_entry()
        .and_then(run);
    #[cfg(not(any(unix, windows)))]
    let result: Result<(), &'static str> = Err("Local connection fixture unavailable");
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
