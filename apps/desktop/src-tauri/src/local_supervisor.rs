//! Native Unix initialization and process lifecycle, behind held storage leases.
//! No operation here is a WebView command. Platform composition supplies paths,
//! package trust and credential effects; recovery enrollment remains separate.
use crate::{
    local_environment::LocalEnvironment,
    local_installation::{self, InstallationObservation},
    local_libpq::{LocalClient, LocalCredentials, LocalDatabaseResources},
    local_secrets::{generate_database_secret, DatabaseSecretStore},
    local_sockets::{new_socket_name, socket_location, LocalSocketDirectory, SOCKET_EXISTS},
    local_storage::{check_entry, open_at, open_directory_chain, LocalStorageLock},
};
use essential_budget_native::{
    postmaster_observation, DatabaseSecret, DatabaseSecretPurpose, InitializationStage,
    LocalDatabaseIdentity, LocalInstallation, PostmasterObservation, PostmasterPhase, StorageEntry,
};
use std::{
    io::{Read, Write},
    os::unix::{ffi::OsStrExt, process::CommandExt},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

const UNAVAILABLE: &str = "Local supervisor unavailable";
const INTERRUPTED: &str = "Local cluster initialization interrupted";
const CANCELLED: &str = "Local startup cancelled";

pub use essential_budget_native::LocalProgress;

struct ProcessOwner<'a> {
    resources: LocalDatabaseResources<'a>,
    data: PathBuf,
    socket: PathBuf,
    child: Option<Child>,
    authenticated: bool,
}

impl ProcessOwner<'_> {
    fn command(&self, tool: &str) -> Command {
        let mut command = Command::new(self.resources.root.join("bin").join(tool));
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        command
    }

    fn observation(&self) -> Result<Option<PostmasterObservation>, &'static str> {
        let data = open_directory_chain(&self.data)?;
        check_entry(&data, StorageEntry::Directory)?;
        let file = match open_at(&data, c"postmaster.pid", libc::O_RDONLY) {
            Ok(file) => file,
            Err(_) if matches!(self.data.join("postmaster.pid").symlink_metadata(), Err(error) if error.kind() == std::io::ErrorKind::NotFound) => {
                return Ok(None)
            }
            Err(error) => return Err(error),
        };
        check_entry(&file, StorageEntry::Lock)?;
        let mut bytes = Vec::new();
        file.take(16385)
            .read_to_end(&mut bytes)
            .map_err(|_| UNAVAILABLE)?;
        postmaster_observation(
            &bytes,
            self.data.as_os_str().as_bytes(),
            self.socket.as_os_str().as_bytes(),
        )
        .map(Some)
    }

    fn stop(&mut self) -> Result<(), &'static str> {
        if let Some(child) = self.child.as_mut() {
            if child.try_wait().map_err(|_| UNAVAILABLE)?.is_some() {
                self.child.take();
                self.authenticated = false;
                // A crashed child must be reaped before any PID-based command.
                // Its stale metadata belongs to PostgreSQL's next startup.
                return Err(UNAVAILABLE);
            }
        }
        let observed = self.observation();
        if !matches!(observed, Ok(Some(_))) {
            if let Some(child) = self.child.as_ref() {
                // Early startup may not have published a complete PID file. The
                // unreaped child still pins the exact process identity, so use
                // PostgreSQL's supported control command without a PID-file read.
                let status = self
                    .command("pg_ctl")
                    .args(["kill", "INT", &child.id().to_string()])
                    .status()
                    .map_err(|_| UNAVAILABLE)?;
                if !status.success() {
                    return Err(UNAVAILABLE);
                }
                self.child
                    .take()
                    .ok_or(UNAVAILABLE)?
                    .wait()
                    .map_err(|_| UNAVAILABLE)?;
            }
            self.authenticated = false;
            return match observed {
                Ok(None) => Ok(()),
                _ => Err(UNAVAILABLE),
            };
        }
        let observed = observed?.ok_or(UNAVAILABLE)?;
        // An owned child is safe to stop before authentication completes. A
        // surviving server requires authenticated physical/installation checks.
        if !self.authenticated
            && self
                .child
                .as_ref()
                .is_none_or(|child| child.id() != observed.pid as u32)
        {
            return Err(UNAVAILABLE);
        }
        let status = self
            .command("pg_ctl")
            .args(["-D"])
            .arg(&self.data)
            .args(["stop", "-m", "fast", "-w", "-t", "60"])
            .status()
            .map_err(|_| UNAVAILABLE)?;
        if !status.success() || self.observation()?.is_some() {
            return Err(UNAVAILABLE);
        }
        if let Some(mut child) = self.child.take() {
            child.wait().map_err(|_| UNAVAILABLE)?;
        }
        self.authenticated = false;
        Ok(())
    }
}

impl Drop for ProcessOwner<'_> {
    fn drop(&mut self) {
        if self.authenticated || self.child.is_some() {
            // Errors preserve storage and surviving processes for authenticated
            // recovery. Explicit shutdown reports them; no PID-only kill follows.
            let _ = self.stop();
        }
    }
}

pub struct LocalSupervisor<'a> {
    process: ProcessOwner<'a>,
    socket: LocalSocketDirectory<'a>,
    environment: &'a LocalEnvironment,
    password: DatabaseSecret,
    identity: LocalDatabaseIdentity,
}

impl<'a> LocalSupervisor<'a> {
    pub fn start(
        resources: LocalDatabaseResources<'a>,
        environment: &'a LocalEnvironment,
        lease: &'a mut LocalStorageLock,
        secrets: &(impl DatabaseSecretStore + ?Sized),
        cancelled: &AtomicBool,
        progress: impl FnMut(LocalProgress),
    ) -> Result<Self, &'static str> {
        Self::start_with_handover(
            resources,
            environment,
            lease,
            secrets,
            cancelled,
            progress,
            true,
        )
    }

    fn start_with_handover(
        resources: LocalDatabaseResources<'a>,
        environment: &'a LocalEnvironment,
        lease: &'a mut LocalStorageLock,
        secrets: &(impl DatabaseSecretStore + ?Sized),
        cancelled: &AtomicBool,
        mut progress: impl FnMut(LocalProgress),
        allow_handover: bool,
    ) -> Result<Self, &'static str> {
        environment.verify()?;
        let plan = essential_budget_native::resource_plan(
            essential_budget_native::POSTGRES_RESOURCE_POLICY,
            resources.target,
        )?;
        crate::database_resources::verify_bundle(resources.root, &plan, resources.manifest_sha256)?;
        let mut record = match local_installation::inspect(lease)? {
            InstallationObservation::Vacant => {
                let mut random = [0; 16];
                // SAFETY: this live writable buffer is below getentropy's limit.
                if unsafe { libc::getentropy(random.as_mut_ptr().cast(), random.len()) } != 0 {
                    return Err(UNAVAILABLE);
                }
                let record = LocalInstallation::from_random(random, new_socket_name()?);
                local_installation::persist(lease, &record)?;
                record
            }
            InstallationObservation::Committed(record) => record,
            InstallationObservation::Interrupted { pending, .. } => {
                local_installation::finish_pending(lease, &pending)?;
                pending
            }
        };
        if cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        if record.stage() == InitializationStage::Reserved {
            // No database entry is permitted before both credentials exist.
            for entry in std::fs::read_dir(lease.directory()).map_err(|_| UNAVAILABLE)? {
                let name = entry.map_err(|_| UNAVAILABLE)?.file_name();
                if name != "supervisor.lock" && name != "installation.json" {
                    return Err(UNAVAILABLE);
                }
            }
        }
        progress(LocalProgress::Credentials);
        let mut credentials = Vec::new();
        for purpose in [
            DatabaseSecretPurpose::Supervisor,
            DatabaseSecretPurpose::Application,
        ] {
            let value = match secrets
                .read(record.installation(), purpose)
                .map_err(|_| UNAVAILABLE)?
            {
                Some(value) => value,
                None if record.stage() == InitializationStage::Reserved => {
                    let value = generate_database_secret().map_err(|_| UNAVAILABLE)?;
                    secrets
                        .create(record.installation(), purpose, &value)
                        .map_err(|_| UNAVAILABLE)?;
                    secrets
                        .read(record.installation(), purpose)
                        .map_err(|_| UNAVAILABLE)?
                        .ok_or(UNAVAILABLE)?
                }
                None => return Err(UNAVAILABLE),
            };
            credentials.push(value);
        }
        let application = credentials.pop().ok_or(UNAVAILABLE)?;
        let supervisor = credentials.pop().ok_or(UNAVAILABLE)?;
        if record.stage() == InitializationStage::Reserved {
            advance(
                lease,
                &mut record,
                InitializationStage::CredentialsReady,
                None,
            )?;
        }
        if record.stage() == InitializationStage::CredentialsReady {
            // A crash after socket creation can reopen only that recorded scope.
            let socket = match LocalSocketDirectory::create(lease, record.socket()) {
                Ok(socket) => socket,
                Err(SOCKET_EXISTS) => LocalSocketDirectory::reopen(lease, record.socket())?,
                Err(error) => return Err(error),
            };
            drop(socket);
            if lease.directory().join("data").symlink_metadata().is_ok() {
                return Err(UNAVAILABLE);
            }
            advance(
                lease,
                &mut record,
                InitializationStage::ClusterInitializing,
                None,
            )?;
            progress(LocalProgress::Initializing);
            initialize_cluster(resources, environment, lease, &supervisor, cancelled)?;
            advance(lease, &mut record, InitializationStage::ClusterReady, None)?;
        }
        // An uncertain initdb result is preserved, never deleted or initialized
        // again. Later repair can establish completeness independently.
        if record.stage() == InitializationStage::ClusterInitializing {
            return Err(INTERRUPTED);
        }
        let identity;
        let mut process;
        {
            let data = open_at(
                lease.directory_handle(),
                c"data",
                libc::O_RDONLY | libc::O_DIRECTORY,
            )?;
            check_entry(&data, StorageEntry::Directory)?;
            process = ProcessOwner {
                resources,
                data: lease.directory().join("data"),
                socket: socket_location(record.socket())?.1,
                child: None,
                authenticated: false,
            };
            let existing = process.observation()?;
            let running = match existing.as_ref() {
                None => false,
                Some(observed) => {
                    // SAFETY: signal zero only tests liveness; it never signals.
                    if unsafe { libc::kill(observed.pid, 0) } == 0 {
                        true
                    } else if std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) {
                        false
                    } else {
                        return Err(UNAVAILABLE);
                    }
                }
            };
            let socket = match LocalSocketDirectory::reopen(lease, record.socket()) {
                Ok(socket) => socket,
                Err(error) if !running => {
                    // The OS may remove temporary storage after a clean stop or
                    // reboot. Both credentials and durable data were checked,
                    // and no live PID exists. Recreate only this recorded name.
                    // Exclusive creation refuses partial/linked namespaces;
                    // existing-only reopening never repairs their contents.
                    LocalSocketDirectory::create(lease, record.socket()).map_err(|_| error)?
                }
                Err(error) => return Err(error),
            };
            if !running {
                environment.verify()?;
                process.child = Some(
                    process
                        .command("postgres")
                        .arg("-D")
                        .arg(&process.data)
                        .args([
                            "-c",
                            "listen_addresses=",
                            "-c",
                            "unix_socket_permissions=0700",
                            "-c",
                            "fsync=on",
                            "-c",
                            "synchronous_commit=on",
                            "-c",
                            "full_page_writes=on",
                            "-c",
                            "password_encryption=scram-sha-256",
                            "-c",
                            "log_statement=none",
                            "-c",
                            "log_min_error_statement=panic",
                            "-c",
                            "log_parameter_max_length_on_error=0",
                        ])
                        .arg("-c")
                        .arg(format!(
                            "unix_socket_directories={}",
                            socket.directory().display()
                        ))
                        .spawn()
                        .map_err(|_| UNAVAILABLE)?,
                );
            }
            let mut client = loop {
                if cancelled.load(Ordering::Acquire) {
                    return Err(CANCELLED);
                }
                progress(LocalProgress::Recovering);
                if process
                    .child
                    .as_mut()
                    .is_some_and(|child| !matches!(child.try_wait(), Ok(None)))
                {
                    return Err(UNAVAILABLE);
                }
                match connect(
                    resources,
                    environment,
                    socket.storage(),
                    c"eb_supervisor",
                    &supervisor,
                ) {
                    Ok(client) => break client,
                    Err(error) => {
                        match process.observation() {
                            Ok(Some(observed)) if observed.phase != PostmasterPhase::Starting => {
                                return Err(error)
                            }
                            Ok(None) if running => return Err(UNAVAILABLE),
                            Err(error) if process.child.is_none() => return Err(error),
                            _ => (),
                        }
                        // No short recovery deadline: remain cancellable while
                        // the observed postmaster is starting and owns the data.
                        std::thread::sleep(Duration::from_millis(100));
                    }
                }
            };
            client.verify_server(&process.data, socket.directory())?;
            if record.identity().is_some() {
                client.verify_installation(&record)?;
            }
            // Only now can a surviving server be stopped through pg_ctl.
            process.authenticated = true;
            if cfg!(target_os = "linux")
                && running
                && !client.resource_location_matches(resources.root, &plan.version)?
            {
                if !allow_handover {
                    return Err(UNAVAILABLE);
                }
                // AppImage mounts and relocated packages can leave the old
                // server alive with unavailable module paths. Authenticate
                // physical and installation identity before supported shutdown;
                // keep the installation lease and permit one fresh start only.
                drop(client);
                process.stop()?;
                drop(process);
                drop(socket);
                progress(LocalProgress::Recovering);
                return Self::start_with_handover(
                    resources,
                    environment,
                    lease,
                    secrets,
                    cancelled,
                    progress,
                    false,
                );
            }
            progress(LocalProgress::Schema);
            identity = client.initialize_database(&record, &application)?;
            if record
                .identity()
                .is_some_and(|expected| expected != &identity)
            {
                return Err(UNAVAILABLE);
            }
            drop(client);
            let mut application_client = connect(
                resources,
                environment,
                socket.storage(),
                c"eb_local_login",
                &application,
            )?;
            if application_client.local_identity()? != identity {
                return Err(UNAVAILABLE);
            }
        }
        if record.stage() == InitializationStage::ClusterReady {
            advance(
                lease,
                &mut record,
                InitializationStage::SchemaReady,
                Some(identity.clone()),
            )?;
        }
        if record.stage() == InitializationStage::SchemaReady {
            advance(
                lease,
                &mut record,
                InitializationStage::Ready,
                Some(identity.clone()),
            )?;
        }
        let socket = LocalSocketDirectory::reopen(lease, record.socket())?;
        progress(LocalProgress::RecoveryRequired);
        Ok(Self {
            process,
            socket,
            environment,
            password: application,
            identity,
        })
    }

    pub fn identity(&self) -> &LocalDatabaseIdentity {
        &self.identity
    }

    pub fn check_ready(&self) -> Result<(), &'static str> {
        let mut client = connect(
            self.process.resources,
            self.environment,
            self.socket.storage(),
            c"eb_local_login",
            &self.password,
        )?;
        if client.local_identity()? == self.identity {
            Ok(())
        } else {
            Err(UNAVAILABLE)
        }
    }

    pub fn bootstrap(&self) -> Result<String, &'static str> {
        let mut client = connect(
            self.process.resources,
            self.environment,
            self.socket.storage(),
            c"eb_local_login",
            &self.password,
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

fn connect<'a>(
    resources: LocalDatabaseResources<'_>,
    environment: &LocalEnvironment,
    socket: &'a LocalStorageLock,
    role: &std::ffi::CStr,
    password: &DatabaseSecret,
) -> Result<LocalClient<'a>, &'static str> {
    LocalClient::connect(
        resources,
        environment,
        socket,
        LocalCredentials {
            role,
            database: c"postgres",
            password: password.as_c_str(),
        },
    )
}

fn advance(
    lease: &mut LocalStorageLock,
    record: &mut LocalInstallation,
    stage: InitializationStage,
    identity: Option<LocalDatabaseIdentity>,
) -> Result<(), &'static str> {
    let next = record.advance(stage, identity)?;
    local_installation::persist(lease, &next)?;
    *record = next;
    Ok(())
}

fn initialize_cluster(
    resources: LocalDatabaseResources<'_>,
    environment: &LocalEnvironment,
    lease: &LocalStorageLock,
    password: &DatabaseSecret,
    cancelled: &AtomicBool,
) -> Result<(), &'static str> {
    environment.verify()?;
    // The exact recorded parent is private and locked. initdb creates its own
    // absent data leaf; --no-clean preserves failures for explicit recovery.
    let mut child = Command::new(resources.root.join("bin/initdb"))
        .arg("-D")
        .arg(lease.directory().join("data"))
        .args([
            "--username=eb_supervisor",
            "--pwfile=/dev/fd/0",
            "--auth-local=scram-sha-256",
            "--auth-host=reject",
            "--encoding=UTF8",
            "--locale=C",
            "--data-checksums",
            "--no-clean",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map_err(|_| UNAVAILABLE)?;
    let written = (|| {
        let mut input = child.stdin.take().ok_or(UNAVAILABLE)?;
        input
            .write_all(password.as_c_str().to_bytes())
            .map_err(|_| UNAVAILABLE)?;
        input.write_all(b"\n").map_err(|_| UNAVAILABLE)
    })();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|_| UNAVAILABLE)? {
            break status;
        }
        if cancelled.load(Ordering::Acquire) {
            // SAFETY: the unreaped initdb child owns this fresh process group.
            // Interrupt its bootstrap child too, retaining --no-clean staging.
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGINT);
            }
            child.wait().map_err(|_| UNAVAILABLE)?;
            return Err(CANCELLED);
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    written?;
    if !status.success() {
        return Err(INTERRUPTED);
    }
    // initdb synchronizes its cluster; persist the new directory entry as well.
    lease.directory_handle().sync_all().map_err(|_| UNAVAILABLE)
}
