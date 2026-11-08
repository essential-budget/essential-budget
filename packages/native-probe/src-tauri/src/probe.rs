#[cfg(windows)]
use std::process::Stdio;
use std::{fs, path::PathBuf, process::Command};
use tauri::Manager;

pub struct Probe {
    bin: PathBuf,
    root: PathBuf,
    #[cfg(windows)]
    port: String,
}

impl Probe {
    fn command(&self, name: &str, args: &[&std::ffi::OsStr]) -> Result<Vec<u8>, String> {
        eprintln!("Native database {name} starting");
        let mut command = Command::new(self.bin.join(name));
        command.args(args);
        // libpq's inherited hostaddr can override even an explicit socket host.
        // Start every database tool without inherited PostgreSQL configuration.
        for (key, _) in std::env::vars_os() {
            if key.to_string_lossy().to_ascii_uppercase().starts_with("PG") {
                command.env_remove(key);
            }
        }
        #[cfg(windows)]
        command.env(
            "PGPASSWORD",
            fs::read_to_string(self.root.join(".probe-password"))
                .map_err(|_| "Fixture password unavailable")?,
        );
        // Windows database descendants retain inherited status-pipe handles
        // after pg_ctl exits. Capture only the short-lived SQL client's data.
        #[cfg(windows)]
        command
            .stdout(if name == "psql" {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stderr(Stdio::null());
        let result = command
            .output()
            .map_err(|_| "Native database command unavailable")?;
        if !result.status.success() {
            return Err(format!("Native database {name} command failed"));
        }
        eprintln!("Native database {name} completed");
        Ok(result.stdout)
    }

    fn sql(&self, sql: &str) -> Result<String, String> {
        #[cfg(not(windows))]
        let host = self.root.as_os_str();
        #[cfg(windows)]
        let host = std::ffi::OsStr::new("127.0.0.1");
        #[cfg(not(windows))]
        let port = "5432";
        #[cfg(windows)]
        let port = self.port.as_str();
        let output = self.command(
            "psql",
            &[
                "-XAt".as_ref(),
                "--set=ON_ERROR_STOP=1".as_ref(),
                "--host".as_ref(),
                host,
                "--port".as_ref(),
                port.as_ref(),
                "--username=eb_probe".as_ref(),
                "--dbname=postgres".as_ref(),
                "--command".as_ref(),
                sql.as_ref(),
            ],
        )?;
        // Administrative tools emit platform-localized status text. Only SQL
        // responses form the UTF-8 data contract that this fixture consumes.
        let output = String::from_utf8(output).map_err(|_| "Invalid database response")?;
        #[cfg(windows)]
        let output = output.replace("\r\n", "\n");
        Ok(output.trim().to_owned())
    }
}

pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Keep real paths while avoiding Windows verbatim prefixes rejected by PostgreSQL.
    let root = dunce::canonicalize(PathBuf::from(std::env::var("EB_NATIVE_PROBE_ROOT")?))?;
    essential_budget_native_probe::validate_marker(&fs::read_to_string(
        root.join(".disposable-probe"),
    )?)?;
    #[cfg(windows)]
    let port = fs::read_to_string(root.join(".probe-port"))?.parse::<u16>()?;
    #[cfg(windows)]
    if port < 1024 {
        return Err("Fixture requires an unprivileged database port".into());
    }
    let probe = Probe {
        bin: dunce::canonicalize(app.path().resource_dir()?.join("postgres/bin"))?,
        root,
        #[cfg(windows)]
        port: port.to_string(),
    };
    let data = probe.root.join("data");
    if !data.exists() {
        #[cfg(not(windows))]
        let auth = "--auth-host=reject";
        #[cfg(windows)]
        let auth = "--auth-host=scram-sha-256";
        #[cfg(windows)]
        let password_file = probe.root.join(".probe-password");
        probe.command(
            "initdb",
            &[
                "-D".as_ref(),
                data.as_os_str(),
                "--username=eb_probe".as_ref(),
                "--data-checksums".as_ref(),
                "--auth-local=trust".as_ref(),
                auth.as_ref(),
                #[cfg(windows)]
                "--pwfile".as_ref(),
                #[cfg(windows)]
                password_file.as_os_str(),
                "--locale-provider=builtin".as_ref(),
                #[cfg(not(windows))]
                "--locale=C.UTF-8".as_ref(),
                #[cfg(windows)]
                "--locale=C".as_ref(),
                #[cfg(windows)]
                "--builtin-locale=C.UTF-8".as_ref(),
                #[cfg(windows)]
                "--encoding=UTF8".as_ref(),
            ],
        )?;
        // Local-only synthetic fixture. The product supervisor/auth contract is separate.
        #[cfg(not(windows))]
        fs::write(data.join("postgresql.auto.conf"), format!(
            "listen_addresses = ''\nunix_socket_directories = '{}'\nfsync = on\nsynchronous_commit = on\nfull_page_writes = on\n",
            probe.root.to_string_lossy().replace('\'', "''")
        ))?;
        #[cfg(windows)]
        fs::write(data.join("postgresql.auto.conf"), format!(
            "listen_addresses = '127.0.0.1'\nport = {}\nunix_socket_directories = ''\nfsync = on\nsynchronous_commit = on\nfull_page_writes = on\n",
            probe.port
        ))?;
    }
    probe.command(
        "pg_ctl",
        &[
            "-D".as_ref(),
            data.as_os_str(),
            "-l".as_ref(),
            probe.root.join("postgres.log").as_os_str(),
            "-w".as_ref(),
            "-t".as_ref(),
            "30".as_ref(),
            "start".as_ref(),
        ],
    )?;
    let ready = probe.root.join(".probe-ready");
    app.manage(probe);
    fs::write(ready, "essential-budget-native-ready-v1")?;
    Ok(())
}

#[tauri::command]
pub fn write_probe(probe: tauri::State<'_, Probe>) -> Result<String, String> {
    probe.sql("CREATE TABLE IF NOT EXISTS native_probe (id integer PRIMARY KEY, amount integer NOT NULL); INSERT INTO native_probe VALUES (1, 125) ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount; SELECT amount FROM native_probe WHERE id = 1")
}

#[tauri::command]
pub fn read_probe(probe: tauri::State<'_, Probe>) -> Result<String, String> {
    probe.sql("SELECT amount FROM native_probe WHERE id = 1")
}

#[tauri::command]
pub fn pick_probe(probe: tauri::State<'_, Probe>) -> Result<String, String> {
    fs::read_to_string(probe.root.join("selected.txt"))
        .map_err(|_| "File selection seam failed".into())
}

#[tauri::command]
pub fn quit_probe(app: tauri::AppHandle) -> &'static str {
    eprintln!("Native quit requested");
    app.exit(0);
    eprintln!("Native quit submitted");
    "Quit requested"
}

pub fn shutdown(app: &tauri::AppHandle) {
    let probe = app.state::<Probe>();
    if probe
        .command(
            "pg_ctl",
            &[
                "-D".as_ref(),
                probe.root.join("data").as_os_str(),
                "stop".as_ref(),
                "-m".as_ref(),
                "fast".as_ref(),
                "-w".as_ref(),
            ],
        )
        .is_err()
    {
        eprintln!("Native probe database shutdown failed");
    }
}
