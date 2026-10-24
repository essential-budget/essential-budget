//! Persistent ownership of a server created by this native process.
use crate::{
    local_environment::LocalEnvironment, windows_child_process::WindowsChildProcess,
    windows_data_directory::WindowsDataDirectory, windows_process::WindowsDatabaseProcess,
    windows_resources::WindowsPreparedResources,
};
use std::os::windows::ffi::OsStrExt;
use std::time::{Duration, Instant};

const UNAVAILABLE: &str = "Local database server unavailable";

/// Creation authority is retained together with the native process handle.
/// Existing servers require a separate authenticated adoption boundary. Neither
/// a PID file nor a matching executable alone can construct this owner.
pub struct WindowsServerProcess<'a> {
    process: WindowsDatabaseProcess,
    resources: &'a WindowsPreparedResources,
    data: &'a WindowsDataDirectory<'a>,
    environment: &'a LocalEnvironment,
    stopped: bool,
    signaled: bool,
}

impl<'a> WindowsServerProcess<'a> {
    pub fn start(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
    ) -> Result<Self, &'static str> {
        Self::create(resources, data, environment, port, [None, None, None])
    }

    fn create(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
        checkpoints: [Option<fn(u32)>; 3],
    ) -> Result<Self, &'static str> {
        if port == 0 || data.read_postmaster_record()?.is_some() {
            return Err(UNAVAILABLE);
        }
        let verified = resources.resources();
        let mut arguments = vec![
            "-D".encode_utf16().collect(),
            data.path().as_os_str().encode_wide().collect(),
            "-c".encode_utf16().collect(),
            "data_directory="
                .encode_utf16()
                .chain(data.path().as_os_str().encode_wide())
                .collect(),
            "-c".encode_utf16().collect(),
            format!("port={port}").encode_utf16().collect(),
        ];
        for setting in [
            "listen_addresses=127.0.0.1",
            "unix_socket_directories=",
            "fsync=on",
            "synchronous_commit=on",
            "full_page_writes=on",
            "password_encryption=scram-sha-256",
            "log_statement=none",
            "log_min_error_statement=panic",
            "log_parameter_max_length_on_error=0",
        ] {
            arguments.push("-c".encode_utf16().collect());
            arguments.push(setting.encode_utf16().collect());
        }
        let child = WindowsChildProcess::spawn(
            &verified.root.join("bin/postgres.exe"),
            &arguments,
            environment,
            Some(data.path()),
            checkpoints[0],
        )?;
        if let Some(observe) = checkpoints[1] {
            observe(child.pid());
        }
        let owner = Self {
            process: child.into_persistent(verified)?,
            resources,
            data,
            environment,
            stopped: false,
            signaled: false,
        };
        if let Some(observe) = checkpoints[2] {
            observe(owner.process.pid());
        }
        Ok(owner)
    }

    pub fn process(&self) -> &WindowsDatabaseProcess {
        &self.process
    }

    /// Supported fast shutdown targets the still-held process object. The
    /// object prevents PID reuse throughout signaling and exit observation.
    /// Failed or slow shutdown preserves the surviving data and server; it
    /// never falls back to forced process or job termination.
    pub fn stop(&mut self) -> Result<(), &'static str> {
        if self.stopped {
            return Ok(());
        }
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            if let Some(code) = self.process.try_wait()? {
                if !self.signaled || code != 0 || self.data.read_postmaster_record()?.is_some() {
                    return Err(UNAVAILABLE);
                }
                self.stopped = true;
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            if !self.signaled {
                let signal_pid = essential_budget_native::windows_postmaster_signal_argument(
                    self.process.pid(),
                )?;
                // PostgreSQL's signal pipe can appear after process creation.
                // A rejected early request is retried within the same deadline.
                let control = WindowsChildProcess::spawn(
                    &self.resources.resources().root.join("bin/pg_ctl.exe"),
                    &[
                        "kill".encode_utf16().collect(),
                        "INT".encode_utf16().collect(),
                        signal_pid.encode_utf16().collect(),
                    ],
                    self.environment,
                    Some(self.data.path()),
                    None,
                )?;
                let control_deadline = deadline.min(Instant::now() + Duration::from_secs(5));
                loop {
                    if let Some(code) = control.try_wait()? {
                        self.signaled = code == 0;
                        break;
                    }
                    if Instant::now() >= control_deadline {
                        return Err(UNAVAILABLE);
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_start(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
        checkpoints: [Option<fn(u32)>; 3],
    ) -> Result<Self, &'static str> {
        Self::create(resources, data, environment, port, checkpoints)
    }
}

impl Drop for WindowsServerProcess<'_> {
    fn drop(&mut self) {
        // Drop checking retains the borrowed data, resources and environment
        // through supported shutdown, including error and unwind paths.
        let _ = self.stop();
    }
}
