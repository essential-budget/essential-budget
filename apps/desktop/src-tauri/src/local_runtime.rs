//! One native worker owns the database lifecycle. It starts on local bootstrap,
//! admits bounded requests and completes supported shutdown before releasing leases.
use crate::{
    local_environment::LocalEnvironment, local_libpq::LocalDatabaseResources,
    local_secrets::DatabaseSecretStore,
};
#[cfg(unix)]
use crate::{
    local_storage::LocalStorageLock as RuntimeLocations, local_supervisor::LocalSupervisor,
};
#[cfg(windows)]
use crate::{
    windows_locations::WindowsInstallationLocations as RuntimeLocations,
    windows_supervisor::WindowsSetup,
};
use essential_budget_native::{
    local_bootstrap_reply, local_progress_reply, retryable_reply, unavailable_reply, DataRequest,
    LocalProgress, LocalProgressSnapshot,
};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, SyncSender},
        Arc, Mutex,
    },
    thread::JoinHandle,
};

pub struct LocalRuntimeConfig {
    pub resources: PathBuf,
    pub target: String,
    pub manifest_sha256: String,
    pub installation: PathBuf,
}

struct Call {
    request: DataRequest,
    reply: SyncSender<String>,
}

pub struct LocalRuntime {
    sender: Mutex<Option<SyncSender<Call>>>,
    worker: Mutex<Option<JoinHandle<Result<(), &'static str>>>>,
    cancelled: Arc<AtomicBool>,
    progress: Arc<Mutex<Option<LocalProgressSnapshot>>>,
}

impl LocalRuntime {
    pub fn new<S: DatabaseSecretStore + 'static>(
        config: LocalRuntimeConfig,
        environment: LocalEnvironment,
        secrets: impl Fn() -> Result<S, &'static str> + Send + 'static,
    ) -> Result<Self, &'static str> {
        Self::with_locations(
            config,
            environment,
            move |_| secrets(),
            RuntimeLocations::acquire,
        )
    }

    /// Supply the worker's shutdown signal to native calls that support cancellation.
    #[cfg(target_os = "linux")]
    pub fn new_cancellable<S: DatabaseSecretStore + 'static>(
        config: LocalRuntimeConfig,
        environment: LocalEnvironment,
        secrets: impl Fn(Arc<AtomicBool>) -> Result<S, &'static str> + Send + 'static,
    ) -> Result<Self, &'static str> {
        Self::with_locations(config, environment, secrets, RuntimeLocations::acquire)
    }

    #[cfg(all(windows, feature = "runtime-probe"))]
    pub fn fixture_new<S: DatabaseSecretStore + 'static>(
        config: LocalRuntimeConfig,
        environment: LocalEnvironment,
        secrets: impl Fn() -> Result<S, &'static str> + Send + 'static,
        fallback_parent: PathBuf,
    ) -> Result<Self, &'static str> {
        Self::with_locations(
            config,
            environment,
            move |_| secrets(),
            move |original| RuntimeLocations::fixture_acquire(original, &fallback_parent),
        )
    }

    fn with_locations<S: DatabaseSecretStore + 'static>(
        config: LocalRuntimeConfig,
        environment: LocalEnvironment,
        secrets: impl Fn(Arc<AtomicBool>) -> Result<S, &'static str> + Send + 'static,
        locations: impl Fn(&std::path::Path) -> Result<RuntimeLocations, &'static str> + Send + 'static,
    ) -> Result<Self, &'static str> {
        let (sender, receiver) = mpsc::sync_channel(4);
        let cancelled = Arc::new(AtomicBool::new(false));
        let progress = Arc::new(Mutex::new(None));
        let worker_cancelled = Arc::clone(&cancelled);
        let worker_progress = Arc::clone(&progress);
        let worker = std::thread::Builder::new()
            .name("local-database".into())
            .spawn(move || {
                run(
                    config,
                    environment,
                    || secrets(Arc::clone(&worker_cancelled)),
                    locations,
                    receiver,
                    &worker_cancelled,
                    &worker_progress,
                )
            })
            .map_err(|_| "Local worker unavailable")?;
        Ok(Self {
            sender: Mutex::new(Some(sender)),
            worker: Mutex::new(Some(worker)),
            cancelled,
            progress,
        })
    }

    /// Called from a native blocking task, never from the UI event loop.
    pub fn execute(&self, request: DataRequest) -> String {
        if request.operation != "bootstrap" {
            return unavailable_reply(&request);
        }
        let failure = retryable_reply(&request);
        let (reply, receiver) = mpsc::sync_channel(1);
        {
            let Ok(admission) = self.sender.lock() else {
                return failure;
            };
            let Some(sender) = admission.as_ref() else {
                return failure;
            };
            if sender.try_send(Call { request, reply }).is_err() {
                return failure;
            }
        }
        receiver.recv().unwrap_or(failure)
    }

    pub fn progress(&self) -> Option<LocalProgress> {
        self.progress
            .try_lock()
            .ok()
            .and_then(|progress| progress.as_ref().map(|snapshot| snapshot.stage))
    }

    pub fn progress_reply(&self, request: &DataRequest) -> String {
        // No worker queue, process IO or startup admission. Never block the event loop.
        match self.progress.try_lock() {
            Ok(progress) => local_progress_reply(request, progress.as_ref()),
            Err(_) => retryable_reply(request),
        }
    }

    pub fn shutdown(&self) -> Result<(), &'static str> {
        self.cancelled.store(true, Ordering::Release);
        self.sender
            .lock()
            .map_err(|_| "Local worker unavailable")?
            .take();
        if let Some(worker) = self
            .worker
            .lock()
            .map_err(|_| "Local worker unavailable")?
            .take()
        {
            worker.join().map_err(|_| "Local worker unavailable")??;
        }
        Ok(())
    }
}

impl Drop for LocalRuntime {
    fn drop(&mut self) {
        let _ = self.shutdown();
    }
}

fn run<S: DatabaseSecretStore>(
    config: LocalRuntimeConfig,
    environment: LocalEnvironment,
    secrets: impl Fn() -> Result<S, &'static str>,
    locations: impl Fn(&std::path::Path) -> Result<RuntimeLocations, &'static str>,
    receiver: Receiver<Call>,
    cancelled: &AtomicBool,
    progress: &Mutex<Option<LocalProgressSnapshot>>,
) -> Result<(), &'static str> {
    let resources = LocalDatabaseResources {
        root: &config.resources,
        target: &config.target,
        manifest_sha256: &config.manifest_sha256,
    };
    let mut shutdown = Ok(());
    while let Ok(first) = receiver.recv() {
        if cancelled.load(Ordering::Acquire) {
            let _ = first.reply.send(retryable_reply(&first.request));
            continue;
        }
        let report = |stage| {
            if let Ok(mut current) = progress.lock() {
                *current = Some(LocalProgressSnapshot {
                    context: first.request.context.clone(),
                    stage,
                });
            }
        };
        report(LocalProgress::Preparing);
        let mut lease = match locations(&config.installation) {
            Ok(lease) => lease,
            Err(_) => {
                report(LocalProgress::Failed);
                let _ = first.reply.send(retryable_reply(&first.request));
                continue;
            }
        };
        let secrets = match secrets() {
            Ok(secrets) => secrets,
            Err(_) => {
                report(LocalProgress::Failed);
                let _ = first.reply.send(retryable_reply(&first.request));
                continue;
            }
        };
        #[cfg(windows)]
        let mut setup = match WindowsSetup::prepare(
            &mut lease,
            resources,
            &environment,
            &secrets,
            cancelled,
            report,
        ) {
            Ok(setup) => setup,
            Err(_) => {
                report(LocalProgress::Failed);
                let _ = first.reply.send(retryable_reply(&first.request));
                continue;
            }
        };
        #[cfg(unix)]
        let supervisor = match LocalSupervisor::start(
            resources,
            &environment,
            &mut lease,
            &secrets,
            cancelled,
            report,
        ) {
            Ok(supervisor) => supervisor,
            Err(_) => {
                report(LocalProgress::Failed);
                let _ = first.reply.send(retryable_reply(&first.request));
                continue;
            }
        };
        #[cfg(windows)]
        let supervisor = match setup.start(cancelled, report) {
            Ok(supervisor) => supervisor,
            Err(_) => {
                report(LocalProgress::Failed);
                let _ = first.reply.send(retryable_reply(&first.request));
                continue;
            }
        };
        let mut call = Some(first);
        let mut restart = false;
        loop {
            let Some(current) = call.take() else {
                break;
            };
            if let Ok(mut progress) = progress.lock() {
                *progress = Some(LocalProgressSnapshot {
                    context: current.request.context.clone(),
                    stage: LocalProgress::RecoveryRequired,
                });
            }
            let reply = if cancelled.load(Ordering::Acquire) {
                retryable_reply(&current.request)
            } else {
                match supervisor.bootstrap() {
                    Ok(raw) => local_bootstrap_reply(&current.request, &raw, supervisor.identity()),
                    Err(_) => {
                        restart = true;
                        if let Ok(mut progress) = progress.lock() {
                            *progress = Some(LocalProgressSnapshot {
                                context: current.request.context.clone(),
                                stage: LocalProgress::Failed,
                            });
                        }
                        retryable_reply(&current.request)
                    }
                }
            };
            let _ = current.reply.send(reply);
            if restart {
                break;
            }
            call = receiver.recv().ok();
        }
        // Retire a failed connection/lifecycle before the next admitted call.
        // Shutdown reaps owned crashes or uses supported authenticated control;
        // surviving processes remain subject to normal adoption on the retry.
        shutdown = supervisor.shutdown();
        #[cfg(windows)]
        drop(setup);
        lease.release()?;
        if !restart {
            break;
        }
    }
    // A later successful lifecycle supersedes an earlier cleanup failure. If
    // shutdown arrives before recovery, preserve that failure for the caller.
    shutdown
}
