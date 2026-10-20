//! Isolated native local-connection fixture; never exposes an application IPC.
#[cfg(unix)]
fn run(
    environment: essential_budget_desktop::local_environment::LocalEnvironment,
) -> Result<(), &'static str> {
    use std::io::Write;
    let arguments: Vec<_> = std::env::args().skip(1).collect();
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

#[cfg(unix)]
fn connection_fixture(
    environment: &essential_budget_desktop::local_environment::LocalEnvironment,
    args: &[String],
) -> Result<(), &'static str> {
    use essential_budget_desktop::local_libpq::{
        LocalClient, LocalCredentials, LocalDatabaseResources,
    };
    use essential_budget_desktop::local_storage::LocalStorageLock;
    use std::ffi::CString;
    use std::io::{Read, Write};
    use std::path::Path;
    if args.len() != 6 {
        return Err("Invalid local connection fixture operation");
    }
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
    let socket = LocalStorageLock::acquire(Path::new(&args[4]))?;
    let connect = if args[5] == "wrong-peer" {
        LocalClient::fixture_wrong_peer
    } else {
        LocalClient::connect
    };
    let mut client = connect(
        LocalDatabaseResources {
            target: &args[1],
            root: Path::new(&args[2]),
            manifest_sha256: &args[3],
        },
        environment,
        &socket,
        LocalCredentials {
            role: &role,
            database: &database,
            password: &password,
        },
    )?;
    let result = match args[5].as_str() {
        "ready" => {
            client.check_ready()?;
            serde_json::json!({"ready": true})
        }
        "echo" | "notice" => serde_json::json!({"value": client.fixture_query(&args[5], &value)?}),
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
            let refused = client.fixture_query(&args[5], &value).is_err();
            let closed = client.check_ready().is_err();
            if !refused || !closed {
                return Err("Fixture expected a closed failed connection");
            }
            serde_json::json!({"refused": refused, "closed": closed})
        }
        _ => return Err("Invalid local connection fixture operation"),
    };
    drop(client);
    socket.release()?;
    std::io::stdout()
        .write_all(result.to_string().as_bytes())
        .map_err(|_| "Fixture output unavailable")
}

fn main() {
    #[cfg(unix)]
    let result = essential_budget_desktop::local_environment::LocalEnvironment::at_process_entry()
        .and_then(run);
    #[cfg(not(unix))]
    let result: Result<(), &'static str> = Err("Local connection fixture unavailable");
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
