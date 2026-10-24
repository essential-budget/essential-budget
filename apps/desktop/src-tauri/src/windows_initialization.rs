//! Fixed full initialization while the caller retains a protected data directory.
use crate::{
    local_environment::LocalEnvironment, local_libpq_library::LocalDatabaseResources,
    windows_data_directory::WindowsDataDirectory,
    windows_initialization_process::WindowsInitializationProcess,
    windows_password_pipe::PasswordPipe,
};
use essential_budget_native::DatabaseSecret;
use std::os::windows::ffi::OsStrExt;

const UNAVAILABLE: &str = "Local database initialization unavailable";

/// Initialization never owns a persistent server. The child job is cancelled
/// before channel/data ownership can end, including early returns and unwinding.
pub struct WindowsInitialization<'a> {
    process: WindowsInitializationProcess,
    pipe: Option<PasswordPipe>,
    password: Option<DatabaseSecret>,
    _data: &'a WindowsDataDirectory<'a>,
    _resources: LocalDatabaseResources<'a>,
    complete: bool,
    failed: bool,
}

impl Drop for WindowsInitialization<'_> {
    fn drop(&mut self) {
        // Keep borrowed resource/data owners live through native job shutdown.
        // An explicit destructor also makes this ordering part of drop checking;
        // retaining an otherwise unused reference field alone is insufficient.
        let _ = self.process.cancel();
        // The process field's own destructor still closes the kill-on-close job
        // before the remaining channel and password fields are released.
    }
}

impl<'a> WindowsInitialization<'a> {
    pub fn start(
        resources: LocalDatabaseResources<'a>,
        data: &'a WindowsDataDirectory<'a>,
        environment: &LocalEnvironment,
        password: DatabaseSecret,
    ) -> Result<Self, &'static str> {
        let pipe = PasswordPipe::create()?;
        let mut arguments = vec![
            "-D".encode_utf16().collect(),
            data.path().as_os_str().encode_wide().collect(),
        ];
        for argument in [
            "--username=eb_supervisor",
            "--auth-local=scram-sha-256",
            "--auth-host=scram-sha-256",
            "--encoding=UTF8",
            "--locale=C",
            "--locale-provider=builtin",
            "--builtin-locale=C.UTF-8",
            "--data-checksums",
            "--no-clean",
        ] {
            arguments.push(argument.encode_utf16().collect());
        }
        arguments.push(format!("--pwfile={}", pipe.name()).encode_utf16().collect());
        let process = WindowsInitializationProcess::initialize(resources, &arguments, environment)?;
        Ok(Self {
            process,
            pipe: Some(pipe),
            password: Some(password),
            _data: data,
            _resources: resources,
            complete: false,
            failed: false,
        })
    }

    /// A nonblocking progress check. Slow initialization has no artificial
    /// timeout; the supervisor can cancel the complete owned tree explicitly.
    pub fn poll(&mut self) -> Result<bool, &'static str> {
        if self.failed {
            return Err(UNAVAILABLE);
        }
        if self.complete {
            return Ok(true);
        }
        match self.advance() {
            Ok(complete) => Ok(complete),
            Err(error) => {
                let _ = self.cancel();
                Err(error)
            }
        }
    }

    fn advance(&mut self) -> Result<bool, &'static str> {
        if let Some(status) = self.process.try_wait()? {
            if status != 0 || self.password.is_some() {
                return Err(UNAVAILABLE);
            }
            self.process.cancel()?;
            self.pipe.take();
            self.complete = true;
            return Ok(true);
        }
        if let Some(password) = &self.password {
            let pipe = self.pipe.as_mut().ok_or(UNAVAILABLE)?;
            if pipe.connected_to(&self.process)? {
                pipe.send(&self.process, password)?;
                self.password.take();
            }
        }
        Ok(false)
    }

    pub fn cancel(&mut self) -> Result<(), &'static str> {
        self.failed = true;
        let result = self.process.cancel();
        self.password.take();
        self.pipe.take();
        result
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_password_delivered(&self) -> bool {
        self.password.is_none()
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_pid(&self) -> u32 {
        self.process.pid()
    }
}
