//! Persistent ownership of a server created by this native process.
use crate::{
    local_environment::LocalEnvironment,
    local_libpq::{LocalClient, LocalCredentials},
    windows_child_process::WindowsChildProcess,
    windows_data_directory::WindowsDataDirectory,
    windows_loopback::WindowsLoopback,
    windows_process::WindowsDatabaseProcess,
    windows_resources::WindowsPreparedResources,
};
use essential_budget_native::{
    windows_postmaster_observation, DatabaseSecret, LocalDatabaseIdentity, PostmasterPhase,
    WindowsPostmasterRecord,
};
use std::os::windows::ffi::OsStrExt;
use std::time::{Duration, Instant};

const UNAVAILABLE: &str = "Local database server unavailable";

/// Creation authority is retained together with the native process handle.
/// Existing servers gain this authority only through authenticated adoption.
/// Neither a PID file nor a matching executable alone can construct this owner.
pub struct WindowsServerProcess<'a> {
    process: WindowsDatabaseProcess,
    initialization: Option<WindowsChildProcess>,
    #[cfg(any(feature = "local-baseline", feature = "runtime-probe"))]
    predecessor_record: Option<Vec<u8>>,
    resources: &'a WindowsPreparedResources,
    data: &'a WindowsDataDirectory<'a>,
    environment: &'a LocalEnvironment,
    stopped: bool,
    signaled: bool,
}

impl<'a> WindowsServerProcess<'a> {
    /// A single ready-server admission attempt. Incomplete/starting observations
    /// remain caller-visible through the data owner; a supervisor may wait with
    /// cancellation and progress without granting this owner prematurely.
    pub fn adopt(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        password: &DatabaseSecret,
    ) -> Result<(Self, LocalDatabaseIdentity), &'static str> {
        Self::admit(resources, data, environment, password, None, None)
    }

    /// The supervisor retains its starting-process observation until admission.
    /// Any changed process or port is refused before shutdown authority exists.
    #[cfg(feature = "local-baseline")]
    pub(crate) fn adopt_observed(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        password: &DatabaseSecret,
        expected: &WindowsDatabaseProcess,
        port: u16,
        installation: &essential_budget_native::LocalInstallation,
    ) -> Result<(Self, LocalDatabaseIdentity), &'static str> {
        Self::admit(
            resources,
            data,
            environment,
            password,
            Some((expected, port, installation)),
            None,
        )
    }

    fn admit(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        password: &DatabaseSecret,
        expected: Option<(
            &WindowsDatabaseProcess,
            u16,
            &essential_budget_native::LocalInstallation,
        )>,
        checkpoint: Option<fn()>,
    ) -> Result<(Self, LocalDatabaseIdentity), &'static str> {
        let installation = data.installation()?;
        if expected.is_some_and(|(_, _, record)| record != &installation) {
            return Err(UNAVAILABLE);
        }
        let record = data.read_postmaster_record()?.ok_or(UNAVAILABLE)?;
        let WindowsPostmasterRecord::Complete(observed) = windows_postmaster_observation(&record)?
        else {
            return Err(UNAVAILABLE);
        };
        if observed.phase != PostmasterPhase::Ready {
            return Err(UNAVAILABLE);
        }
        data.verify_observed_path(&observed.data_directory)?;
        if let Some((expected, port, _)) = expected {
            expected.verify_live()?;
            if expected.pid() != observed.pid || port != observed.port {
                return Err(UNAVAILABLE);
            }
        }
        let process = WindowsDatabaseProcess::open(resources.resources(), observed.pid)?;
        if expected
            .is_some_and(|(expected, _, _)| expected.creation_time() != process.creation_time())
        {
            return Err(UNAVAILABLE);
        }
        process.verify_restricted()?;
        let identity = {
            let endpoint = WindowsLoopback::new(
                &process,
                std::num::NonZeroU16::new(observed.port).ok_or(UNAVAILABLE)?,
            )?;
            let mut client = LocalClient::connect(
                resources.resources(),
                environment,
                &endpoint,
                LocalCredentials {
                    role: c"eb_supervisor",
                    database: c"postgres",
                    password: password.as_c_str(),
                },
            )?;
            client.verify_server(data)?;
            // Always require the authenticated marker, even if metadata did not
            // publish the completed schema stage before its owner crashed.
            client.verify_installation(&installation)?;
            let identity = client.local_identity()?;
            if installation
                .identity()
                .is_some_and(|expected| expected != &identity)
            {
                return Err(UNAVAILABLE);
            }
            identity
        };
        if let Some(observe) = checkpoint {
            observe();
        }
        process.verify_live()?;
        let final_record = data.read_postmaster_record()?.ok_or(UNAVAILABLE)?;
        if windows_postmaster_observation(&final_record)?
            != WindowsPostmasterRecord::Complete(observed)
            || data.installation()? != installation
        {
            return Err(UNAVAILABLE);
        }
        // Every earlier failure drops only observation handles. No destructor
        // with shutdown authority exists until all checks have succeeded.
        Ok((
            Self {
                process,
                initialization: None,
                #[cfg(any(feature = "local-baseline", feature = "runtime-probe"))]
                predecessor_record: None,
                resources,
                data,
                environment,
                stopped: false,
                signaled: false,
            },
            identity,
        ))
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_adopt(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        password: &DatabaseSecret,
        checkpoint: fn(),
    ) -> Result<(Self, LocalDatabaseIdentity), &'static str> {
        Self::admit(
            resources,
            data,
            environment,
            password,
            None,
            Some(checkpoint),
        )
    }

    pub fn start(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
    ) -> Result<Self, &'static str> {
        Self::create(
            resources,
            data,
            environment,
            port,
            None,
            false,
            [None, None, None],
        )
    }

    /// Only PostgreSQL may replace a stale postmaster record. This path requires
    /// a complete record for the held physical data and positive process absence.
    pub fn restart(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
    ) -> Result<Self, &'static str> {
        Self::restart_with(
            resources,
            data,
            environment,
            port,
            false,
            [None, None, None],
        )
    }

    fn restart_with(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
        initializing: bool,
        checkpoints: [Option<fn(u32)>; 3],
    ) -> Result<Self, &'static str> {
        let installation = data.installation()?;
        let record = data.read_postmaster_record()?.ok_or(UNAVAILABLE)?;
        let WindowsPostmasterRecord::Complete(observed) = windows_postmaster_observation(&record)?
        else {
            return Err(UNAVAILABLE);
        };
        data.verify_observed_path(&observed.data_directory)?;
        if !WindowsDatabaseProcess::absent(observed.pid)? || data.installation()? != installation {
            return Err(UNAVAILABLE);
        }
        Self::create(
            resources,
            data,
            environment,
            port,
            Some(&record),
            initializing,
            checkpoints,
        )
    }

    fn create(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
        expected_record: Option<&[u8]>,
        initializing: bool,
        checkpoints: [Option<fn(u32)>; 3],
    ) -> Result<Self, &'static str> {
        if port == 0 || data.read_postmaster_record()?.as_deref() != expected_record {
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
        let (process, initialization) = if initializing {
            let process = WindowsDatabaseProcess::open(verified, child.pid())?;
            essential_budget_native::windows_postmaster_signal_argument(process.pid())?;
            (process, Some(child))
        } else {
            (child.into_persistent(verified)?, None)
        };
        let owner = Self {
            process,
            initialization,
            #[cfg(any(feature = "local-baseline", feature = "runtime-probe"))]
            predecessor_record: expected_record.map(Vec::from),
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

    /// Consume the record whose process was positively absent before creation.
    /// Its bytes can classify only the first preliminary startup observation;
    /// they never authorize a connection, adoption, signal or post-failure retry.
    #[cfg(any(feature = "local-baseline", feature = "runtime-probe"))]
    pub(crate) fn take_predecessor_record(&mut self) -> Option<Vec<u8>> {
        self.predecessor_record.take()
    }

    /// A newly initialized cluster keeps its creation-time job guard until
    /// the supervisor commits and authenticates its installation marker.
    #[cfg(feature = "local-baseline")]
    pub(crate) fn start_initialization(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
        stale: bool,
    ) -> Result<Self, &'static str> {
        if stale {
            Self::restart_with(resources, data, environment, port, true, [None, None, None])
        } else {
            Self::create(
                resources,
                data,
                environment,
                port,
                None,
                true,
                [None, None, None],
            )
        }
    }

    /// Called after committed schema and identity readback and durable metadata.
    /// Adoption never owns this job, so its supported shutdown behavior is unchanged.
    #[cfg(feature = "local-baseline")]
    pub(crate) fn persist_initialized(&mut self) -> Result<(), &'static str> {
        if let Some(child) = self.initialization.take() {
            let process = child.into_persistent(self.resources.resources())?;
            if process.pid() != self.process.pid()
                || process.creation_time() != self.process.creation_time()
            {
                return Err(UNAVAILABLE);
            }
        }
        Ok(())
    }

    pub fn process(&self) -> &WindowsDatabaseProcess {
        &self.process
    }

    /// Supported fast shutdown targets the still-held process object. The
    /// object prevents PID reuse throughout signaling and exit observation.
    /// Persistent and adopted servers retain their established no-force rule.
    /// A fresh initialization still owns its creation-time crash guard until
    /// authenticated metadata is durable; supported shutdown retires it here.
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
                drop(self.initialization.take());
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
    pub fn fixture_take_predecessor_record(&mut self) -> Option<Vec<u8>> {
        self.take_predecessor_record()
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_restart(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
        checkpoints: [Option<fn(u32)>; 3],
    ) -> Result<Self, &'static str> {
        Self::restart_with(resources, data, environment, port, false, checkpoints)
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_start(
        resources: &'a WindowsPreparedResources,
        data: &'a WindowsDataDirectory<'a>,
        environment: &'a LocalEnvironment,
        port: u16,
        checkpoints: [Option<fn(u32)>; 3],
    ) -> Result<Self, &'static str> {
        Self::create(resources, data, environment, port, None, false, checkpoints)
    }
}

impl Drop for WindowsServerProcess<'_> {
    fn drop(&mut self) {
        // Drop checking retains the borrowed data, resources and environment
        // through supported shutdown, including error and unwind paths.
        let _ = self.stop();
    }
}
