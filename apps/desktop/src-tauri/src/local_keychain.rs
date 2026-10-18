//! macOS database credentials, scoped to an installation in the default file
//! keychain. No path or arbitrary keychain identifier is exposed through IPC.
use core_foundation::data::CFData;
use essential_budget_native::{
    database_secret_account, macos_secret_failure, DatabaseSecret, DatabaseSecretPurpose,
    LocalSecretFailure,
};
use security_framework::item::{
    CloudSync, ItemAddOptions, ItemAddValue, ItemClass, ItemSearchOptions, Location, SearchResult,
};
use security_framework::os::macos::keychain::SecKeychain;

const SERVICE: &str = "org.essentialbudget.desktop.local-postgres";

pub struct MacDatabaseSecrets {
    keychain: SecKeychain,
}

impl MacDatabaseSecrets {
    pub fn open_default() -> Result<Self, LocalSecretFailure> {
        let keychain =
            SecKeychain::default().map_err(|error| macos_secret_failure(error.code()))?;
        Ok(Self { keychain })
    }

    /// Atomic create only: never replace a surviving installation's credential.
    pub fn create(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
        value: &DatabaseSecret,
    ) -> Result<(), LocalSecretFailure> {
        self.create_bytes(installation, purpose, value.as_c_str().to_bytes())
    }

    fn create_bytes(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
        bytes: &[u8],
    ) -> Result<(), LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        let mut options = ItemAddOptions::new(ItemAddValue::Data {
            class: ItemClass::generic_password(),
            data: CFData::from_buffer(bytes),
        });
        options
            .set_service(SERVICE)
            .set_account_name(account)
            .set_location(Location::FileKeychain(self.keychain.clone()));
        // File-keychain additions are local, without synchronizable attributes.
        // SecItemAdd reports duplicates; the upsert password helper is not used.
        options
            .add()
            .map_err(|error| macos_secret_failure(error.code()))
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_malformed(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<(), LocalSecretFailure> {
        self.create_bytes(
            installation,
            purpose,
            b"synthetic-invalid-stored-credential",
        )
    }

    fn query(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<ItemSearchOptions, LocalSecretFailure> {
        let account = database_secret_account(installation, purpose)?;
        let mut options = ItemSearchOptions::new();
        options
            .keychains(std::slice::from_ref(&self.keychain))
            .class(ItemClass::generic_password())
            .service(SERVICE)
            .account(&account)
            .cloud_sync(CloudSync::MatchSyncNo)
            .case_insensitive(Some(false));
        Ok(options)
    }

    /// Missing remains distinct. An existing database must never regenerate its
    /// password when this operation returns None, denial or interaction-required.
    pub fn read(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<Option<DatabaseSecret>, LocalSecretFailure> {
        let mut query = self.query(installation, purpose)?;
        query.load_data(true).limit(1);
        let mut items = match query.search() {
            Ok(items) => items,
            Err(error) if macos_secret_failure(error.code()) == LocalSecretFailure::Missing => {
                return Ok(None)
            }
            Err(error) => return Err(macos_secret_failure(error.code())),
        };
        if items.len() != 1 {
            return Err(LocalSecretFailure::Unavailable);
        }
        match items.pop() {
            Some(SearchResult::Data(bytes)) => DatabaseSecret::from_stored(bytes).map(Some),
            _ => Err(LocalSecretFailure::Unavailable),
        }
    }

    /// Native lifecycle cleanup must first establish that the installation can
    /// be discarded. Never register this low-level operation as a WebView command.
    pub fn remove(
        &self,
        installation: &str,
        purpose: DatabaseSecretPurpose,
    ) -> Result<(), LocalSecretFailure> {
        self.query(installation, purpose)?
            .delete()
            .map_err(|error| macos_secret_failure(error.code()))
    }
}
