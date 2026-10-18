//! Native-only authenticated Unix connection. No SQL, path or credential API is
//! registered with the WebView. The verified package remains immutable while used.
use crate::{
    database_resources, local_environment::LocalEnvironment, local_storage::LocalStorageLock,
};
use essential_budget_native::{local_socket_path, resource_plan, POSTGRES_RESOURCE_POLICY};
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;
use std::ptr::{self, NonNull};
use std::time::{Duration, Instant};

const UNAVAILABLE: &str = "Local database unavailable";
const INVALID: &str = "Invalid local connection";
const CONNECT_WAIT: Duration = Duration::from_secs(3);
const QUERY_WAIT: Duration = Duration::from_secs(5);
const MAX_SCALAR_BYTES: usize = 1024 * 1024;

// Opaque libpq objects are never dereferenced in Rust. Signatures match the
// verified PostgreSQL 17 libpq-fe.h; C enums use the target's C int ABI.
#[repr(C)]
struct PgConnection {
    _private: [u8; 0],
}
#[repr(C)]
struct PgResult {
    _private: [u8; 0],
}
type Notice = unsafe extern "C" fn(*mut c_void, *const c_char);

struct Library(NonNull<c_void>);
impl Drop for Library {
    fn drop(&mut self) {
        // SAFETY: dlopen created this sole handle; all owned connections and
        // results are destroyed before their library owner.
        unsafe {
            libc::dlclose(self.0.as_ptr());
        }
    }
}

macro_rules! libpq_api {
    ($($field:ident: $signature:ty = $symbol:literal),+ $(,)?) => {
        struct Api { $($field: $signature,)+ _library: Library }
        impl Api {
            fn load(path: &Path) -> Result<Self, &'static str> {
                let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| INVALID)?;
                // SAFETY: absolute verified library name is NUL terminated.
                // RTLD_LOCAL prevents exporting its symbols to future modules.
                let raw = unsafe { libc::dlopen(path.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL) };
                let library = Library(NonNull::new(raw).ok_or(UNAVAILABLE)?);
                $(
                    let name = CString::new($symbol).map_err(|_| INVALID)?;
                    // SAFETY: the loaded library stays alive in Api; each exact
                    // export has the concrete pinned header signature below.
                    let raw = unsafe { libc::dlsym(library.0.as_ptr(), name.as_ptr()) };
                    if raw.is_null() { return Err(UNAVAILABLE); }
                    // POSIX dlsym function pointers use this representation. The
                    // concrete transmute also checks pointer sizes at compile time.
                    let $field = unsafe { std::mem::transmute::<*mut c_void, $signature>(raw) };
                )+
                Ok(Self { $($field,)+ _library: library })
            }
        }
    };
}
libpq_api! {
    version: unsafe extern "C" fn() -> c_int = "PQlibVersion",
    start: unsafe extern "C" fn(*const *const c_char, *const *const c_char, c_int) -> *mut PgConnection = "PQconnectStartParams",
    connect_poll: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQconnectPoll",
    finish: unsafe extern "C" fn(*mut PgConnection) = "PQfinish",
    socket: unsafe extern "C" fn(*const PgConnection) -> c_int = "PQsocket",
    server_version: unsafe extern "C" fn(*const PgConnection) -> c_int = "PQserverVersion",
    notice: unsafe extern "C" fn(*mut PgConnection, Option<Notice>, *mut c_void) -> Option<Notice> = "PQsetNoticeProcessor",
    nonblocking: unsafe extern "C" fn(*mut PgConnection, c_int) -> c_int = "PQsetnonblocking",
    send: unsafe extern "C" fn(*mut PgConnection, *const c_char, c_int, *const u32, *const *const c_char, *const c_int, *const c_int, c_int) -> c_int = "PQsendQueryParams",
    flush: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQflush",
    consume: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQconsumeInput",
    busy: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQisBusy",
    result: unsafe extern "C" fn(*mut PgConnection) -> *mut PgResult = "PQgetResult",
    transaction: unsafe extern "C" fn(*const PgConnection) -> c_int = "PQtransactionStatus",
    result_status: unsafe extern "C" fn(*const PgResult) -> c_int = "PQresultStatus",
    rows: unsafe extern "C" fn(*const PgResult) -> c_int = "PQntuples",
    fields: unsafe extern "C" fn(*const PgResult) -> c_int = "PQnfields",
    is_null: unsafe extern "C" fn(*const PgResult, c_int, c_int) -> c_int = "PQgetisnull",
    length: unsafe extern "C" fn(*const PgResult, c_int, c_int) -> c_int = "PQgetlength",
    value: unsafe extern "C" fn(*const PgResult, c_int, c_int) -> *mut c_char = "PQgetvalue",
    clear: unsafe extern "C" fn(*mut PgResult) = "PQclear",
}

struct ResultGuard<'a> {
    raw: NonNull<PgResult>,
    api: &'a Api,
}
impl Drop for ResultGuard<'_> {
    fn drop(&mut self) {
        // SAFETY: this result is owned once and the API outlives it.
        unsafe {
            (self.api.clear)(self.raw.as_ptr());
        }
    }
}

pub struct LocalDatabaseResources<'a> {
    pub root: &'a Path,
    pub target: &'a str,
    /// Supplied by the compiled package trust anchor, never by an on-disk manifest.
    pub manifest_sha256: &'a str,
}
pub struct LocalCredentials<'a> {
    pub role: &'a CStr,
    pub database: &'a CStr,
    pub password: &'a CStr,
}

/// Owns a single connection on its creating worker. Raw pointers deliberately
/// prevent Send/Sync. The socket lease must remain held until this owner drops.
pub struct LocalClient<'a> {
    raw: Option<NonNull<PgConnection>>,
    api: Api,
    _socket: &'a LocalStorageLock,
}
impl Drop for LocalClient<'_> {
    fn drop(&mut self) {
        self.close();
    }
}

// Raw PostgreSQL notices can include private SQL, values and machine paths.
unsafe extern "C" fn discard_notice(_argument: *mut c_void, _message: *const c_char) {}

fn current_peer_name() -> Result<CString, &'static str> {
    // A bounded buffer avoids assuming an OS-specific struct string length.
    let mut buffer = vec![0_u8; 64 * 1024];
    let mut record = std::mem::MaybeUninit::<libc::passwd>::uninit();
    let mut result = ptr::null_mut();
    // SAFETY: all writable buffers have their advertised sizes; the returned
    // string is copied before either the record or scratch buffer is dropped.
    let code = unsafe {
        libc::getpwuid_r(
            libc::geteuid(),
            record.as_mut_ptr(),
            buffer.as_mut_ptr().cast(),
            buffer.len(),
            &mut result,
        )
    };
    if code != 0 || result.is_null() {
        return Err(UNAVAILABLE);
    }
    // SAFETY: successful getpwuid_r initialized the record and its name buffer.
    let name = unsafe { (*result).pw_name };
    if name.is_null() {
        return Err(UNAVAILABLE);
    }
    // SAFETY: the successful OS API returns a NUL-terminated name in buffer.
    Ok(unsafe { CStr::from_ptr(name) }.to_owned())
}

impl<'a> LocalClient<'a> {
    pub fn connect(
        resources: LocalDatabaseResources<'_>,
        environment: &LocalEnvironment,
        socket: &'a LocalStorageLock,
        credentials: LocalCredentials<'_>,
    ) -> Result<Self, &'static str> {
        Self::connect_checked_peer(
            resources,
            environment,
            socket,
            credentials,
            &current_peer_name()?,
        )
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_wrong_peer(
        resources: LocalDatabaseResources<'_>,
        environment: &LocalEnvironment,
        socket: &'a LocalStorageLock,
        credentials: LocalCredentials<'_>,
    ) -> Result<Self, &'static str> {
        Self::connect_checked_peer(
            resources,
            environment,
            socket,
            credentials,
            c"synthetic-nonexistent-peer",
        )
    }

    fn connect_checked_peer(
        resources: LocalDatabaseResources<'_>,
        environment: &LocalEnvironment,
        socket: &'a LocalStorageLock,
        credentials: LocalCredentials<'_>,
        peer: &CStr,
    ) -> Result<Self, &'static str> {
        environment.verify()?;
        local_socket_path(socket.directory().as_os_str().as_bytes())?;
        for value in [credentials.role, credentials.database, credentials.password] {
            if value.is_empty() || value.to_bytes().len() > 1024 {
                return Err(INVALID);
            }
        }
        let plan = resource_plan(POSTGRES_RESOURCE_POLICY, resources.target)?;
        database_resources::verify_bundle(resources.root, &plan, resources.manifest_sha256)?;
        #[cfg(target_os = "macos")]
        let library_path = "lib/libpq.5.dylib";
        #[cfg(not(target_os = "macos"))]
        let library_path = "lib/libpq.so.5";
        let root = resources.root.canonicalize().map_err(|_| UNAVAILABLE)?;
        let api = Api::load(&root.join(library_path))?;
        // SAFETY: exact signature from the verified library, with no arguments.
        if unsafe { (api.version)() } != 170011 {
            return Err(UNAVAILABLE);
        }
        let host = CString::new(socket.directory().as_os_str().as_bytes()).map_err(|_| INVALID)?;
        let options = [
            (c"host", host.as_c_str()), (c"port", c"5432"),
            (c"user", credentials.role), (c"dbname", credentials.database),
            (c"password", credentials.password), (c"requirepeer", peer),
            (c"require_auth", c"scram-sha-256"), (c"sslmode", c"disable"),
            (c"gssencmode", c"disable"), (c"client_encoding", c"UTF8"),
            (c"application_name", c"essential-budget-local"),
            (c"options", c"-c search_path=pg_catalog -c statement_timeout=30000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=30000"),
        ];
        let keys: Vec<_> = options
            .iter()
            .map(|pair| pair.0.as_ptr())
            .chain([ptr::null()])
            .collect();
        let values: Vec<_> = options
            .iter()
            .map(|pair| pair.1.as_ptr())
            .chain([ptr::null()])
            .collect();
        environment.verify()?;
        let deadline = Instant::now() + CONNECT_WAIT;
        // SAFETY: null-terminated arrays contain valid C strings until start
        // copies them. expand_dbname=0 forbids interpreting a database as conninfo.
        let raw = unsafe { (api.start)(keys.as_ptr(), values.as_ptr(), 0) };
        let mut client = Self {
            raw: Some(NonNull::new(raw).ok_or(UNAVAILABLE)?),
            api,
            _socket: socket,
        };
        // The pinned start routine stops before reading server messages. Install
        // this callback before the first authentication or notice response.
        unsafe {
            (client.api.notice)(raw, Some(discard_notice), ptr::null_mut());
        }
        loop {
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            // SAFETY: owned live connection and exact libpq ABI.
            match unsafe { (client.api.connect_poll)(raw) } {
                1 => client.wait(libc::POLLIN, deadline)?,
                2 => client.wait(libc::POLLOUT, deadline)?,
                3 => break,
                _ => return Err(UNAVAILABLE),
            }
        }
        // SAFETY: successful owned connection; supported server and nonblocking IO.
        if unsafe { (client.api.server_version)(raw) } / 10000 != 17
            || unsafe { (client.api.nonblocking)(raw, 1) } != 0
        {
            return Err(UNAVAILABLE);
        }
        client.check_ready()?;
        Ok(client)
    }

    fn close(&mut self) {
        if let Some(raw) = self.raw.take() {
            // SAFETY: take removes the sole owned pointer before finishing it.
            unsafe {
                (self.api.finish)(raw.as_ptr());
            }
        }
    }

    fn wait(&self, events: i16, deadline: Instant) -> Result<(), &'static str> {
        let raw = self.raw.ok_or(UNAVAILABLE)?.as_ptr();
        // SAFETY: live borrowed connection; no concurrent operation uses it.
        let descriptor = unsafe { (self.api.socket)(raw) };
        if descriptor < 0 {
            return Err(UNAVAILABLE);
        }
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(UNAVAILABLE);
            }
            let milliseconds =
                c_int::try_from(remaining.as_millis().max(1)).map_err(|_| UNAVAILABLE)?;
            let mut descriptor = libc::pollfd {
                fd: descriptor,
                events,
                revents: 0,
            };
            // SAFETY: poll receives exactly one valid writable descriptor record.
            let count = unsafe { libc::poll(&mut descriptor, 1, milliseconds) };
            if count > 0 && descriptor.revents & events != 0 {
                return Ok(());
            }
            if count < 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::EINTR) {
                continue;
            }
            return Err(UNAVAILABLE);
        }
    }

    /// Fixed native health operation; a ready reply is read through ReadyForQuery.
    pub fn check_ready(&mut self) -> Result<(), &'static str> {
        if self.scalar(c"SELECT 'ready'::text", &[])? == "ready" {
            Ok(())
        } else {
            self.close();
            Err(UNAVAILABLE)
        }
    }

    fn scalar(&mut self, sql: &CStr, parameters: &[&CStr]) -> Result<String, &'static str> {
        let result = self.scalar_inner(sql, parameters);
        if result.is_err() {
            self.close();
        }
        result
    }

    fn scalar_inner(&self, sql: &CStr, parameters: &[&CStr]) -> Result<String, &'static str> {
        let raw = self.raw.ok_or(UNAVAILABLE)?.as_ptr();
        let count = c_int::try_from(parameters.len()).map_err(|_| INVALID)?;
        if parameters
            .iter()
            .any(|value| value.to_bytes().len() > MAX_SCALAR_BYTES)
        {
            return Err(INVALID);
        }
        let values: Vec<_> = parameters.iter().map(|value| value.as_ptr()).collect();
        let deadline = Instant::now() + QUERY_WAIT;
        // SAFETY: SQL is a fixed native literal. Explicit text parameters stay
        // alive until libpq copies them; null types request server inference.
        if unsafe {
            (self.api.send)(
                raw,
                sql.as_ptr(),
                count,
                ptr::null(),
                values.as_ptr(),
                ptr::null(),
                ptr::null(),
                0,
            )
        } != 1
        {
            return Err(UNAVAILABLE);
        }
        loop {
            // SAFETY: exclusive live connection in nonblocking mode.
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            match unsafe { (self.api.flush)(raw) } {
                0 => break,
                1 => {
                    self.wait(libc::POLLIN | libc::POLLOUT, deadline)?;
                    // Read as well as write to avoid full-duplex deadlock.
                    if unsafe { (self.api.consume)(raw) } != 1 {
                        return Err(UNAVAILABLE);
                    }
                }
                _ => return Err(UNAVAILABLE),
            }
        }
        let mut answer = None;
        loop {
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            // SAFETY: these calls operate only on the exclusive live connection.
            if unsafe { (self.api.consume)(raw) } != 1 {
                return Err(UNAVAILABLE);
            }
            if unsafe { (self.api.busy)(raw) } != 0 {
                self.wait(libc::POLLIN, deadline)?;
                continue;
            }
            let result = unsafe { (self.api.result)(raw) };
            let Some(result) = NonNull::new(result) else {
                break;
            };
            let result = ResultGuard {
                raw: result,
                api: &self.api,
            };
            let pointer = result.raw.as_ptr();
            // SAFETY: live result, then validated scalar shape before indexing.
            if answer.is_some()
                || unsafe { (self.api.result_status)(pointer) } != 2
                || unsafe { (self.api.rows)(pointer) } != 1
                || unsafe { (self.api.fields)(pointer) } != 1
                || unsafe { (self.api.is_null)(pointer, 0, 0) } != 0
            {
                return Err(UNAVAILABLE);
            }
            let length = usize::try_from(unsafe { (self.api.length)(pointer, 0, 0) })
                .map_err(|_| UNAVAILABLE)?;
            if length > MAX_SCALAR_BYTES {
                return Err(UNAVAILABLE);
            }
            let value = unsafe { (self.api.value)(pointer, 0, 0) };
            if value.is_null() {
                return Err(UNAVAILABLE);
            }
            // SAFETY: libpq owns exactly length accessible bytes until result drop.
            let bytes = unsafe { std::slice::from_raw_parts(value.cast::<u8>(), length) };
            answer = Some(
                std::str::from_utf8(bytes)
                    .map_err(|_| UNAVAILABLE)?
                    .to_owned(),
            );
        }
        // The final null result follows ReadyForQuery. Never acknowledge a value
        // while a transaction remains open or a connection is lost.
        if unsafe { (self.api.transaction)(raw) } != 0 {
            return Err(UNAVAILABLE);
        }
        answer.ok_or(UNAVAILABLE)
    }

    /// Standalone test driver only. These fixed queries are absent from normal
    /// app builds; callers cannot submit SQL through this interface.
    #[cfg(feature = "runtime-probe")]
    pub fn fixture_query(&mut self, operation: &str, value: &CStr) -> Result<String, &'static str> {
        match operation {
            "echo" => self.scalar(c"SELECT $1::text", &[value]),
            "error" => self.scalar(c"SELECT $1::int::text", &[value]),
            "notice" => self.scalar(c"SELECT public.synthetic_notice($1::text)", &[value]),
            "stall" => self.scalar(c"SELECT 'ready'::text FROM pg_catalog.pg_sleep(60)", &[]),
            _ => Err(INVALID),
        }
    }
}
