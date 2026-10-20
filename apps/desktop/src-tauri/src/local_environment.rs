//! Establish a private local connection environment before starting the runtime.
use essential_budget_native::postgres_environment_name;
use std::os::unix::process::CommandExt;

#[derive(Clone, Copy)]
pub struct LocalEnvironment {
    _sealed: (),
}

impl LocalEnvironment {
    /// Call only at process entry, before runtime construction, credentials,
    /// storage locks or any work that needs a destructor. With inherited PG
    /// settings, exec replaces this image with the same executable and arguments
    /// using a filtered environment. Failure must terminate startup.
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
            // This is an entry-only replacement, with no initialized application
            // resources. Never call exec from a request handler or print its
            // diagnostics, which can contain private executable paths.
            let _error = command.exec();
            return Err("Local environment unavailable");
        }
        Ok(Self { _sealed: () })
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
