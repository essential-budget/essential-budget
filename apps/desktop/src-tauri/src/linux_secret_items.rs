//! Small synchronous ABI adapters with explicit attribute allocation ownership.
//! Native schema, matching and secret validation stay in their existing owners.
use essential_budget_native::{linux_secret_failure, DatabaseSecret, LocalSecretFailure};
use glib::{prelude::*, translate::*};
use libsecret::{ffi, Collection, Item, Service, Value};
use std::ffi::{CStr, CString};
use std::ptr::{null, null_mut, NonNull};

pub(super) fn failure(error: glib::Error) -> LocalSecretFailure {
    linux_secret_failure(
        error.domain().into_glib(),
        error.code(),
        libsecret::Error::domain().into_glib(),
        gio::IOErrorEnum::domain().into_glib(),
        gio::DBusError::domain().into_glib(),
    )
}

struct Attributes(NonNull<glib::ffi::GHashTable>);

impl Attributes {
    fn new(account: &str) -> Result<Self, LocalSecretFailure> {
        let account = CString::new(account).map_err(|_| LocalSecretFailure::InvalidScope)?;
        // SAFETY: GLib owns independent copies of every NUL-terminated key/value.
        // The table keeps one reference until Drop, including failed native calls.
        let raw = unsafe {
            glib::ffi::g_hash_table_new_full(
                Some(glib::ffi::g_str_hash),
                Some(glib::ffi::g_str_equal),
                Some(glib::ffi::g_free),
                Some(glib::ffi::g_free),
            )
        };
        let table = Self(NonNull::new(raw).ok_or(LocalSecretFailure::Unavailable)?);
        for (key, value) in [
            (
                c"application",
                c"org.essentialbudget.desktop.local-postgres",
            ),
            (c"account", account.as_c_str()),
        ] {
            unsafe {
                glib::ffi::g_hash_table_insert(
                    table.0.as_ptr(),
                    glib::ffi::g_strdup(key.as_ptr()).cast(),
                    glib::ffi::g_strdup(value.as_ptr()).cast(),
                );
            }
        }
        Ok(table)
    }
}

impl Drop for Attributes {
    fn drop(&mut self) {
        // SAFETY: exactly the caller's owned table reference is released here.
        unsafe {
            glib::ffi::g_hash_table_unref(self.0.as_ptr());
        }
    }
}

pub(super) fn search(
    service: &Service,
    account: &str,
    cancel: &gio::Cancellable,
) -> Result<Vec<Item>, LocalSecretFailure> {
    let attributes = Attributes::new(account)?;
    let mut error = null_mut();
    // SAFETY: all borrowed owners remain live for this synchronous call. ALL
    // observes locked and duplicate items without asking to unlock or load them.
    let raw = unsafe {
        ffi::secret_service_search_sync(
            service.to_glib_none().0,
            null(),
            attributes.0.as_ptr(),
            ffi::SECRET_SEARCH_ALL,
            cancel.to_glib_none().0,
            &mut error,
        )
    };
    let items: Vec<Item> = unsafe { FromGlibPtrContainer::from_glib_full(raw) };
    if error.is_null() {
        Ok(items)
    } else {
        Err(failure(unsafe { from_glib_full(error) }))
    }
}

pub(super) fn create(
    collection: &Collection,
    account: &str,
    value: &DatabaseSecret,
    cancel: &gio::Cancellable,
) -> Result<(), LocalSecretFailure> {
    let text = value
        .as_c_str()
        .to_str()
        .map_err(|_| LocalSecretFailure::InvalidValue)?;
    let value = Value::new(text, "text/plain");
    create_value(collection, account, &value, cancel)
}

fn create_value(
    collection: &Collection,
    account: &str,
    value: &Value,
    cancel: &gio::Cancellable,
) -> Result<(), LocalSecretFailure> {
    let attributes = Attributes::new(account)?;
    let mut error = null_mut();
    // SAFETY: generated bindings match the native ABI; every input owner lives
    // through the call. NONE never replaces a matching native item.
    let raw = unsafe {
        ffi::secret_item_create_sync(
            collection.to_glib_none().0,
            null(),
            attributes.0.as_ptr(),
            c"Essential Budget".as_ptr(),
            value.to_glib_none().0,
            ffi::SECRET_ITEM_CREATE_NONE,
            cancel.to_glib_none().0,
            &mut error,
        )
    };
    let item: Option<Item> = unsafe { from_glib_full(raw) };
    if !error.is_null() {
        return Err(failure(unsafe { from_glib_full(error) }));
    }
    item.ok_or(LocalSecretFailure::Unavailable)?;
    Ok(())
}

#[cfg(feature = "runtime-probe")]
pub(super) fn fixture_create_value(
    collection: &Collection,
    account: &str,
    text: &str,
    content_type: &str,
    cancel: &gio::Cancellable,
) -> Result<(), LocalSecretFailure> {
    let value = Value::new(text, content_type);
    create_value(collection, account, &value, cancel)
}

pub(super) fn stored(value: &Value) -> Result<DatabaseSecret, LocalSecretFailure> {
    let mut length = 0;
    // SAFETY: the Value owner pins both returned borrows until validation/copy.
    // Inspect the length before allocating a copy of untrusted stored bytes.
    let (bytes, content_type) = unsafe {
        (
            ffi::secret_value_get(value.to_glib_none().0, &mut length),
            ffi::secret_value_get_content_type(value.to_glib_none().0),
        )
    };
    if length != 64 || bytes.is_null() || content_type.is_null() {
        return Err(LocalSecretFailure::InvalidValue);
    }
    if unsafe { CStr::from_ptr(content_type) } != c"text/plain" {
        return Err(LocalSecretFailure::InvalidValue);
    }
    DatabaseSecret::from_stored(unsafe { std::slice::from_raw_parts(bytes, length) }.to_vec())
}

#[cfg(feature = "runtime-probe")]
pub(super) fn fixture_native_values() -> Result<(), LocalSecretFailure> {
    for (text, content_type) in [
        (String::new(), "text/plain"),
        ("a".repeat(63), "text/plain"),
        ("a".repeat(65), "text/plain"),
        ("Z".repeat(64), "text/plain"),
        ("a".repeat(64), "application/octet-stream"),
    ] {
        let value = Value::new(&text, content_type);
        if value.content_type().as_str() != content_type
            || !matches!(stored(&value), Err(LocalSecretFailure::InvalidValue))
        {
            return Err(LocalSecretFailure::Unavailable);
        }
    }
    let value = Value::new(&"a".repeat(64), "text/plain");
    if stored(&value)?.as_c_str().to_bytes()
        != b"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    {
        return Err(LocalSecretFailure::Unavailable);
    }
    Ok(())
}
