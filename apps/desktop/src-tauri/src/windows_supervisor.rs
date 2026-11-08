//! Windows setup and serving scopes keep every native owner outside its borrowers.
use crate::{
    local_environment::LocalEnvironment,
    local_installation::InstallationObservation,
    local_libpq::{LocalClient, LocalCredentials, LocalDatabaseResources},
    local_secrets::{fill_random, generate_database_secret, DatabaseSecretStore},
    windows_data_directory::WindowsDataDirectory,
    windows_initialization::WindowsInitialization,
    windows_locations::{WindowsInstallationAccess, WindowsInstallationLocations},
    windows_loopback::WindowsLoopback,
    windows_process::WindowsDatabaseProcess,
    windows_resources::WindowsPreparedResources,
    windows_server_process::WindowsServerProcess,
};
use essential_budget_native::{
    windows_postmaster_observation, windows_postmaster_retry_startup,
    windows_postmaster_startup_phase, DatabaseSecret, DatabaseSecretPurpose, InitializationStage,
    LocalDatabaseIdentity, LocalInstallation, LocalProgress, LocalSocketName, PostmasterPhase,
    WindowsPostmasterRecord,
};
use std::{
    net::{Ipv4Addr, TcpListener},
    num::NonZeroU16,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

const UNAVAILABLE: &str = "Local supervisor unavailable";
const CANCELLED: &str = "Local startup cancelled";

/// The locations outlive setup; a running supervisor then borrows this context.
/// Nothing requires moving a resource or data owner while a native child uses it.
pub struct WindowsSetup<'a> {
    access: WindowsInstallationAccess<'a>,
    resources: WindowsPreparedResources,
    data: WindowsDataDirectory<'a>,
    environment: &'a LocalEnvironment,
    record: LocalInstallation,
    supervisor: DatabaseSecret,
    application: DatabaseSecret,
}

impl<'a> WindowsSetup<'a> {
    pub fn prepare(
        locations: &'a mut WindowsInstallationLocations,
        packaged: LocalDatabaseResources<'_>,
        environment: &'a LocalEnvironment,
        secrets: &(impl DatabaseSecretStore + ?Sized),
        cancelled: &AtomicBool,
        mut progress: impl FnMut(LocalProgress),
    ) -> Result<Self, &'static str> {
        environment.verify()?;
        cancellation(cancelled)?;
        progress(LocalProgress::Preparing);
        let mut access = locations.access();
        let resources =
            WindowsPreparedResources::prepare(access.resource_lease(), packaged, cancelled)?;
        cancellation(cancelled)?;
        let mut record = match access.inspect()? {
            InstallationObservation::Vacant => {
                let mut random = [0; 32];
                fill_random(&mut random).map_err(|_| UNAVAILABLE)?;
                let installation = random[..16].try_into().map_err(|_| UNAVAILABLE)?;
                let socket =
                    LocalSocketName::from_random(random[16..].try_into().map_err(|_| UNAVAILABLE)?);
                let record = LocalInstallation::from_random(installation, socket);
                access.persist(&record)?;
                record
            }
            InstallationObservation::Committed(record) => record,
            InstallationObservation::Interrupted { pending, .. } => {
                access.finish_pending(&pending)?;
                pending
            }
        };
        cancellation(cancelled)?;
        if record.stage() == InitializationStage::Reserved {
            for entry in std::fs::read_dir(access.storage().directory()).map_err(|_| UNAVAILABLE)? {
                let name = entry.map_err(|_| UNAVAILABLE)?.file_name();
                if name != "supervisor.lock" && name != "installation.json" {
                    return Err(UNAVAILABLE);
                }
            }
        }
        progress(LocalProgress::Credentials);
        cancellation(cancelled)?;
        let supervisor = credential(secrets, &record, DatabaseSecretPurpose::Supervisor)?;
        cancellation(cancelled)?;
        let application = credential(secrets, &record, DatabaseSecretPurpose::Application)?;
        if record.stage() == InitializationStage::Reserved {
            advance(
                &mut access,
                &mut record,
                InitializationStage::CredentialsReady,
                None,
            )?;
        }
        cancellation(cancelled)?;
        let data = if record.stage() == InitializationStage::CredentialsReady {
            match access.storage().directory().join("data").symlink_metadata() {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                _ => return Err(UNAVAILABLE),
            }
            advance(
                &mut access,
                &mut record,
                InitializationStage::ClusterInitializing,
                None,
            )?;
            let data = WindowsDataDirectory::create(access.storage())?;
            progress(LocalProgress::Initializing);
            cancellation(cancelled)?;
            {
                // Initialization consumes its own zeroizing owner. Keep the
                // verified readback for serving without another keychain read
                // between confirmed initialization and durable stage publication.
                let initialization_secret =
                    DatabaseSecret::from_stored(supervisor.as_c_str().to_bytes().to_vec())
                        .map_err(|_| UNAVAILABLE)?;
                let mut initializing = WindowsInitialization::start(
                    resources.resources(),
                    &data,
                    environment,
                    initialization_secret,
                )?;
                loop {
                    if cancelled.load(Ordering::Acquire) {
                        initializing.cancel()?;
                        return Err(CANCELLED);
                    }
                    if initializing.poll()? {
                        break;
                    }
                    progress(LocalProgress::Initializing);
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
            advance(
                &mut access,
                &mut record,
                InitializationStage::ClusterReady,
                None,
            )?;
            data
        } else {
            if record.stage() == InitializationStage::ClusterInitializing {
                // Uncertain initdb output remains preserved for explicit recovery.
                return Err("Local cluster initialization interrupted");
            }
            WindowsDataDirectory::reopen(access.storage())?
        };
        Ok(Self {
            access,
            resources,
            data,
            environment,
            record,
            supervisor,
            application,
        })
    }

    pub fn start(
        &mut self,
        cancelled: &AtomicBool,
        mut progress: impl FnMut(LocalProgress),
    ) -> Result<WindowsSupervisor<'_>, &'static str> {
        cancellation(cancelled)?;
        self.environment.verify()?;
        progress(LocalProgress::Recovering);
        cancellation(cancelled)?;
        if self.data.installation()? != self.record {
            return Err(UNAVAILABLE);
        }
        let existing = self.data.read_postmaster_record()?.is_some();
        let survivor = if existing {
            observe_survivor(&self.resources, &self.data, cancelled, &mut progress)?
        } else {
            None
        };
        let (mut process, port) = if let Some((observed, port)) = survivor {
            let (process, _) = WindowsServerProcess::adopt_observed(
                &self.resources,
                &self.data,
                self.environment,
                &self.supervisor,
                &observed,
                port,
                &self.record,
            )?;
            (process, port)
        } else {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| UNAVAILABLE)?;
            let port = listener.local_addr().map_err(|_| UNAVAILABLE)?.port();
            drop(listener);
            let process = if self.record.identity().is_none() {
                WindowsServerProcess::start_initialization(
                    &self.resources,
                    &self.data,
                    self.environment,
                    port,
                    existing,
                )?
            } else if existing {
                WindowsServerProcess::restart(&self.resources, &self.data, self.environment, port)?
            } else {
                WindowsServerProcess::start(&self.resources, &self.data, self.environment, port)?
            };
            (process, port)
        };
        let port = NonZeroU16::new(port).ok_or(UNAVAILABLE)?;
        let identity;
        {
            let predecessor_record = process.take_predecessor_record();
            let mut first_predecessor = predecessor_record.as_deref();
            let endpoint = WindowsLoopback::new(process.process(), port)?;
            let mut client = loop {
                cancellation(cancelled)?;
                let before = startup_phase(
                    &self.data,
                    process.process(),
                    port,
                    first_predecessor.take(),
                )?;
                match connect(
                    self.resources.resources(),
                    self.environment,
                    &endpoint,
                    c"eb_supervisor",
                    &self.supervisor,
                ) {
                    Ok(client) => break client,
                    Err(error) => {
                        cancellation(cancelled)?;
                        let after = startup_phase(&self.data, process.process(), port, None)?;
                        if !windows_postmaster_retry_startup(before, after) {
                            return Err(error);
                        }
                        progress(LocalProgress::Recovering);
                        std::thread::sleep(Duration::from_millis(100));
                    }
                }
            };
            client.verify_server(&self.data)?;
            if self.data.installation()? != self.record {
                return Err(UNAVAILABLE);
            }
            if self.record.identity().is_some() {
                client.verify_installation(&self.record)?;
            }
            cancellation(cancelled)?;
            progress(LocalProgress::Schema);
            cancellation(cancelled)?;
            identity = client.initialize_database(&self.record, &self.application)?;
            if self
                .record
                .identity()
                .is_some_and(|expected| expected != &identity)
            {
                return Err(UNAVAILABLE);
            }
            drop(client);
            let mut application = connect(
                self.resources.resources(),
                self.environment,
                &endpoint,
                c"eb_local_login",
                &self.application,
            )?;
            if application.local_identity()? != identity {
                return Err(UNAVAILABLE);
            }
        }
        if self.record.stage() == InitializationStage::ClusterReady {
            advance(
                &mut self.access,
                &mut self.record,
                InitializationStage::SchemaReady,
                Some(identity.clone()),
            )?;
        }
        if self.record.stage() == InitializationStage::SchemaReady {
            advance(
                &mut self.access,
                &mut self.record,
                InitializationStage::Ready,
                Some(identity.clone()),
            )?;
        }
        process.persist_initialized()?;
        progress(LocalProgress::RecoveryRequired);
        Ok(WindowsSupervisor {
            process,
            resources: &self.resources,
            environment: self.environment,
            application: &self.application,
            identity,
            port,
        })
    }
}

fn startup_phase(
    data: &WindowsDataDirectory<'_>,
    process: &WindowsDatabaseProcess,
    port: NonZeroU16,
    predecessor_record: Option<&[u8]>,
) -> Result<Option<PostmasterPhase>, &'static str> {
    process.verify_live()?;
    if let Some(bytes) = data.read_postmaster_record()? {
        if let WindowsPostmasterRecord::Complete(observed) = windows_postmaster_observation(&bytes)?
        {
            data.verify_observed_path(&observed.data_directory)?;
            return windows_postmaster_startup_phase(
                &observed,
                process.pid(),
                port.get(),
                predecessor_record == Some(bytes.as_slice()),
            );
        }
    }
    Ok(None)
}

pub struct WindowsSupervisor<'a> {
    process: WindowsServerProcess<'a>,
    resources: &'a WindowsPreparedResources,
    environment: &'a LocalEnvironment,
    application: &'a DatabaseSecret,
    identity: LocalDatabaseIdentity,
    port: NonZeroU16,
}

impl WindowsSupervisor<'_> {
    #[cfg(feature = "runtime-probe")]
    pub fn fixture_process(&self) -> (&WindowsDatabaseProcess, LocalDatabaseResources<'_>) {
        (self.process.process(), self.resources.resources())
    }

    pub fn identity(&self) -> &LocalDatabaseIdentity {
        &self.identity
    }
    pub fn check_ready(&self) -> Result<(), &'static str> {
        let endpoint = WindowsLoopback::new(self.process.process(), self.port)?;
        let mut client = connect(
            self.resources.resources(),
            self.environment,
            &endpoint,
            c"eb_local_login",
            self.application,
        )?;
        if client.local_identity()? != self.identity {
            return Err(UNAVAILABLE);
        }
        Ok(())
    }
    pub fn bootstrap(&self) -> Result<String, &'static str> {
        let endpoint = WindowsLoopback::new(self.process.process(), self.port)?;
        let mut client = connect(
            self.resources.resources(),
            self.environment,
            &endpoint,
            c"eb_local_login",
            self.application,
        )?;
        if client.local_identity()? != self.identity {
            return Err(UNAVAILABLE);
        }
        client.session_bootstrap()
    }
    pub fn shutdown(mut self) -> Result<(), &'static str> {
        self.process.stop()
    }
}

fn observe_survivor(
    resources: &WindowsPreparedResources,
    data: &WindowsDataDirectory<'_>,
    cancelled: &AtomicBool,
    progress: &mut impl FnMut(LocalProgress),
) -> Result<Option<(WindowsDatabaseProcess, u16)>, &'static str> {
    let mut process: Option<(WindowsDatabaseProcess, u64, u16)> = None;
    loop {
        cancellation(cancelled)?;
        let bytes = data.read_postmaster_record()?.ok_or(UNAVAILABLE)?;
        if let WindowsPostmasterRecord::Complete(observed) = windows_postmaster_observation(&bytes)?
        {
            data.verify_observed_path(&observed.data_directory)?;
            if let Some((pinned, started, port)) = &process {
                if pinned.pid() != observed.pid
                    || *started != observed.started_at
                    || *port != observed.port
                {
                    return Err(UNAVAILABLE);
                }
                if pinned.try_wait()?.is_some() {
                    return Ok(None);
                }
            } else {
                if WindowsDatabaseProcess::absent(observed.pid)? {
                    return Ok(None);
                }
                let pinned = WindowsDatabaseProcess::open(resources.resources(), observed.pid)?;
                pinned.verify_restricted()?;
                process = Some((pinned, observed.started_at, observed.port));
            }
            if observed.phase == PostmasterPhase::Stopping {
                return Err(UNAVAILABLE);
            }
            if observed.phase == PostmasterPhase::Ready {
                let (pinned, _, port) = process.ok_or(UNAVAILABLE)?;
                return Ok(Some((pinned, port)));
            }
        } else if process.is_some() {
            return Err(UNAVAILABLE);
        }
        progress(LocalProgress::Recovering);
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn connect<'a>(
    resources: LocalDatabaseResources<'_>,
    environment: &LocalEnvironment,
    endpoint: &'a WindowsLoopback<'a>,
    role: &std::ffi::CStr,
    password: &DatabaseSecret,
) -> Result<LocalClient<'a>, &'static str> {
    LocalClient::connect(
        resources,
        environment,
        endpoint,
        LocalCredentials {
            role,
            database: c"postgres",
            password: password.as_c_str(),
        },
    )
}
fn cancellation(cancelled: &AtomicBool) -> Result<(), &'static str> {
    if cancelled.load(Ordering::Acquire) {
        Err(CANCELLED)
    } else {
        Ok(())
    }
}
fn credential(
    secrets: &(impl DatabaseSecretStore + ?Sized),
    record: &LocalInstallation,
    purpose: DatabaseSecretPurpose,
) -> Result<DatabaseSecret, &'static str> {
    if let Some(value) = secrets
        .read(record.installation(), purpose)
        .map_err(|_| UNAVAILABLE)?
    {
        return Ok(value);
    }
    if record.stage() != InitializationStage::Reserved {
        return Err(UNAVAILABLE);
    }
    let value = generate_database_secret().map_err(|_| UNAVAILABLE)?;
    secrets
        .create(record.installation(), purpose, &value)
        .map_err(|_| UNAVAILABLE)?;
    let readback = secrets
        .read(record.installation(), purpose)
        .map_err(|_| UNAVAILABLE)?
        .ok_or(UNAVAILABLE)?;
    if readback.as_c_str() != value.as_c_str() {
        return Err(UNAVAILABLE);
    }
    Ok(readback)
}
fn advance(
    access: &mut WindowsInstallationAccess<'_>,
    record: &mut LocalInstallation,
    stage: InitializationStage,
    identity: Option<LocalDatabaseIdentity>,
) -> Result<(), &'static str> {
    let next = record.advance(stage, identity)?;
    access.persist(&next)?;
    *record = next;
    Ok(())
}
