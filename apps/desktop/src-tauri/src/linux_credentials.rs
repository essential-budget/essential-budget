//! Installation-scoped Linux Secret Service credentials. No secret or native
//! collection identifier is accepted through WebView IPC or written to logs.
use crate::{
    linux_secret_call::NativeCall,
    linux_secret_items::{self as items, failure},
    local_storage::{LocalStorageLock, STORAGE_BUSY},
};
use essential_budget_native::{
    database_secret_account, DatabaseSecret, DatabaseSecretPurpose, LocalSecretFailure,
};
use glib::prelude::*;
use libsecret::{prelude::*, Collection, CollectionFlags, Service, ServiceFlags};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

pub struct LinuxDatabaseSecrets {
    coordination: PathBuf,
    shutdown: Arc<AtomicBool>,
}

impl LinuxDatabaseSecrets {
    /// The native composition supplies the OS app-data coordination location.
    /// The checked storage lease validates it before any credential operation.
    pub fn new(coordination: PathBuf, shutdown: Arc<AtomicBool>) -> Self {
        Self {
            coordination,
            shutdown,
        }
    }

    fn lease(&self) -> Result<LocalStorageLock, LocalSecretFailure> {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            if self.shutdown.load(Ordering::Acquire) {
                return Err(LocalSecretFailure::Unavailable);
            }
            match LocalStorageLock::acquire(&self.coordination) {
                Ok(lease) => return Ok(lease),
                Err(STORAGE_BUSY) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10))
                }
                Err(_) => return Err(LocalSecretFailure::Unavailable),
            }
        }
    }

    fn with_service<T>(
        &self,
        operation: impl FnOnce(&Service, &gio::Cancellable) -> Result<T, LocalSecretFailure>,
    ) -> Result<T, LocalSecretFailure> {
        let lease = self.lease()?;
        let call = NativeCall::start(Arc::clone(&self.shutdown))?;
        let result = Service::open_sync(
            Service::static_type(),
            None,
            ServiceFlags::NONE,
            Some(&call.cancel),
        )
        .map_err(failure)
        .and_then(|service| operation(&service, &call.cancel));
        let result = call.finish(result);
        let released = lease.release().map_err(|_| LocalSecretFailure::Unavailable);
        let result = result?;
        released?;
        Ok(result)
    }

    fn read_account(
        service: &Service,
        account: &str,
        cancel: &gio::Cancellable,
    ) -> Result<Option<DatabaseSecret>, LocalSecretFailure> {
        let matches = items::search(service, account, cancel)?;
        let item = match matches.as_slice() {
            [] => return Ok(None),
            [item] => item,
            _ => return Err(LocalSecretFailure::Unavailable),
        };
        if item.is_locked() {
            return Err(LocalSecretFailure::InteractionRequired);
        }
        item.load_secret_sync(Some(cancel)).map_err(failure)?;
        let value = item.secret().ok_or(LocalSecretFailure::Unavailable)?;
        items::stored(&value).map(Some)
    }

    pub fn read(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<Option<DatabaseSecret>, LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        self.with_service(|service, cancel| Self::read_account(service, &account, cancel))
    }

    pub fn create(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
        value: &DatabaseSecret,
    ) -> Result<(), LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        self.with_service(|service, cancel| {
            // Serialize native callers before checking ALL collections. Locked,
            // malformed and ambiguous survivors all forbid replacement.
            if !items::search(service, &account, cancel)?.is_empty() {
                return Err(LocalSecretFailure::AlreadyExists);
            }
            let collection = Collection::for_alias_sync(
                Some(service),
                "default",
                CollectionFlags::NONE,
                Some(cancel),
            )
            .map_err(failure)?
            .ok_or(LocalSecretFailure::InteractionRequired)?;
            if collection.is_locked() {
                return Err(LocalSecretFailure::InteractionRequired);
            }
            items::create(&collection, &account, value, cancel)?;
            let recovered = Self::read_account(service, &account, cancel)?
                .ok_or(LocalSecretFailure::Unavailable)?;
            if recovered.as_c_str() != value.as_c_str() {
                return Err(LocalSecretFailure::Unavailable);
            }
            Ok(())
        })
    }

    /// Only internal, positively owned installation cleanup may call removal.
    pub fn remove(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<(), LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        self.with_service(|service, cancel| {
            let matches = items::search(service, &account, cancel)?;
            let item = match matches.as_slice() {
                [] => return Err(LocalSecretFailure::Missing),
                [item] => item,
                _ => return Err(LocalSecretFailure::Unavailable),
            };
            if item.is_locked() {
                return Err(LocalSecretFailure::InteractionRequired);
            }
            item.delete_sync(Some(cancel)).map_err(failure)?;
            if !items::search(service, &account, cancel)?.is_empty() {
                return Err(LocalSecretFailure::Unavailable);
            }
            Ok(())
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_native_values(&self) -> Result<(), LocalSecretFailure> {
        items::fixture_native_values()
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_content_type(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<String, LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        self.with_service(|service, cancel| {
            let matches = items::search(service, &account, cancel)?;
            let [item] = matches.as_slice() else {
                return Err(LocalSecretFailure::Unavailable);
            };
            item.load_secret_sync(Some(cancel)).map_err(failure)?;
            Ok(item
                .secret()
                .ok_or(LocalSecretFailure::Unavailable)?
                .content_type()
                .to_string())
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_lock_collection(&self) -> Result<(), LocalSecretFailure> {
        use gio::prelude::DBusProxyExt;
        self.with_service(|service, cancel| {
            let collection = Collection::for_alias_sync(
                Some(service),
                "default",
                CollectionFlags::NONE,
                Some(cancel),
            )
            .map_err(failure)?
            .ok_or(LocalSecretFailure::InteractionRequired)?;
            let path = collection.object_path();
            let locked = service
                .lock_dbus_paths_sync(vec![path.as_str()], Some(cancel))
                .map_err(failure)?;
            if locked.as_slice() != [path] {
                return Err(LocalSecretFailure::Unavailable);
            }
            Ok(())
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_insert(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
        text: &str,
        content_type: &str,
    ) -> Result<(), LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        self.with_service(|service, cancel| {
            let collection = Collection::for_alias_sync(
                Some(service),
                "default",
                CollectionFlags::NONE,
                Some(cancel),
            )
            .map_err(failure)?
            .ok_or(LocalSecretFailure::InteractionRequired)?;
            items::fixture_create_value(&collection, &account, text, content_type, cancel)
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_malformed(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<(), LocalSecretFailure> {
        self.fixture_insert(
            installation,
            purpose,
            "synthetic-invalid-stored-credential",
            "text/plain",
        )
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_remove_all(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<(), LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        self.with_service(|service, cancel| {
            for item in items::search(service, &account, cancel)? {
                item.delete_sync(Some(cancel)).map_err(failure)?;
            }
            if !items::search(service, &account, cancel)?.is_empty() {
                return Err(LocalSecretFailure::Unavailable);
            }
            Ok(())
        })
    }
}
