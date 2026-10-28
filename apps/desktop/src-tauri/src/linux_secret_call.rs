//! Every blocking credential call has one cancellable and a joined observer.
use essential_budget_native::LocalSecretFailure;
use gio::prelude::CancellableExt;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, RecvTimeoutError, SyncSender},
    Arc,
};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

pub(super) struct NativeCall {
    pub(super) cancel: gio::Cancellable,
    shutdown: Arc<AtomicBool>,
    done: SyncSender<()>,
    observer: Option<JoinHandle<()>>,
}

impl NativeCall {
    pub(super) fn start(shutdown: Arc<AtomicBool>) -> Result<Self, LocalSecretFailure> {
        let cancel = gio::Cancellable::new();
        if shutdown.load(Ordering::Acquire) {
            return Err(LocalSecretFailure::Unavailable);
        }
        let observer_cancel = cancel.clone();
        let observer_shutdown = Arc::clone(&shutdown);
        let (done, receiver) = mpsc::sync_channel(1);
        let observer = std::thread::Builder::new()
            .name("credential-cancellation".into())
            .spawn(move || {
                let deadline = Instant::now() + Duration::from_secs(30);
                loop {
                    if observer_shutdown.load(Ordering::Acquire) || Instant::now() >= deadline {
                        // GIO explicitly supports cancellation from another thread.
                        observer_cancel.cancel();
                        break;
                    }
                    match receiver.recv_timeout(Duration::from_millis(25)) {
                        Ok(()) | Err(RecvTimeoutError::Disconnected) => break,
                        Err(RecvTimeoutError::Timeout) => {}
                    }
                }
            })
            .map_err(|_| LocalSecretFailure::Unavailable)?;
        Ok(Self {
            cancel,
            shutdown,
            done,
            observer: Some(observer),
        })
    }

    pub(super) fn finish<T>(
        mut self,
        result: Result<T, LocalSecretFailure>,
    ) -> Result<T, LocalSecretFailure> {
        let _ = self.done.try_send(());
        if let Some(observer) = self.observer.take() {
            observer
                .join()
                .map_err(|_| LocalSecretFailure::Unavailable)?;
        }
        if self.shutdown.load(Ordering::Acquire) || self.cancel.is_cancelled() {
            return Err(LocalSecretFailure::Unavailable);
        }
        result
    }
}

impl Drop for NativeCall {
    fn drop(&mut self) {
        let _ = self.done.try_send(());
        if let Some(observer) = self.observer.take() {
            let _ = observer.join();
        }
    }
}
