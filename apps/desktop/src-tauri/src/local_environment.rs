//! Establish a private local connection environment before starting the runtime.
use essential_budget_native::postgres_environment_name;
#[cfg(unix)]
use std::os::unix::process::CommandExt;

#[derive(Clone, Copy)]
pub struct LocalEnvironment {
    _sealed: (),
}

impl LocalEnvironment {
    /// Call only at process entry, before runtime construction, credentials,
    /// storage locks or any work that needs a destructor. With inherited PG
    /// settings, Unix exec replaces this image with the same executable and
    /// arguments using a filtered environment. Windows starts that clean image
    /// and relays its terminal status. Failure terminates startup.
    pub fn at_process_entry() -> Result<Self, &'static str> {
        let excluded: Vec<_> = std::env::vars_os()
            .filter_map(|(name, _)| {
                postgres_environment_name(name.as_encoded_bytes()).then_some(name)
            })
            .collect();
        if !excluded.is_empty() {
            let executable =
                std::env::current_exe().map_err(|_| "Local environment unavailable")?;
            let mut command = std::process::Command::new(executable);
            command.args(std::env::args_os().skip(1));
            for name in excluded {
                command.env_remove(name);
            }
            #[cfg(unix)]
            {
                // Entry-only replacement; no initialized application resources.
                // Never print private executable paths from its diagnostics.
                let _error = command.exec();
                return Err("Local environment unavailable");
            }
            #[cfg(windows)]
            {
                // CRTs can cache their own environment before main. Changing
                // the OS environment in place cannot sanitize every loaded CRT.
                // The parent owns no application state and waits for its sole
                // child; inherited standard handles and arguments stay intact.
                let status = command
                    .status()
                    .map_err(|_| "Local environment unavailable")?;
                std::process::exit(status.code().unwrap_or(1));
            }
        }
        let environment = Self { _sealed: () };
        environment.verify()?;
        Ok(environment)
    }

    /// Connection effects recheck the invariant before exposing a credential to
    /// libpq. No concurrent request handler changes the process environment.
    pub fn verify(&self) -> Result<(), &'static str> {
        if std::env::vars_os().any(|(name, _)| postgres_environment_name(name.as_encoded_bytes())) {
            Err("Invalid local environment")
        } else {
            Ok(())
        }
    }
}
