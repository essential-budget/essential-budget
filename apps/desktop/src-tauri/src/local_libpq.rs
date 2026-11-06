//! Native-only authenticated local connection. No SQL, path or credential API is
//! registered with the WebView. The verified package remains immutable while used.
pub use crate::local_libpq_library::LocalDatabaseResources;
use crate::local_socket_wait::{wait, Interest};
#[cfg(unix)]
use crate::local_storage::LocalStorageLock;
#[cfg(windows)]
use crate::windows_loopback::WindowsLoopback;
use crate::{local_environment::LocalEnvironment, local_libpq_library::LocalLibpqLibrary};
#[cfg(unix)]
use essential_budget_native::local_socket_path;
use std::ffi::{c_char, c_int, c_void, CStr, CString};
#[cfg(unix)]
use std::os::unix::ffi::OsStrExt;
#[cfg(unix)]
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

macro_rules! libpq_api {
    ($($field:ident: $signature:ty = $symbol:literal),+ $(,)?) => {
        struct Api { $($field: $signature,)+ _library: LocalLibpqLibrary }
        impl Api {
            fn load(resources: LocalDatabaseResources<'_>) -> Result<Self, &'static str> {
                let library = LocalLibpqLibrary::open(resources)?;
                $(
                    let name = CString::new($symbol).map_err(|_| INVALID)?;
                    let raw = library.symbol(&name)?;
                    // SAFETY: each pinned export has the exact concrete C ABI
                    // below; the library owner outlives all native objects.
                    let $field = unsafe { std::mem::transmute::<*mut c_void, $signature>(raw.as_ptr()) };
                )+
                Ok(Self { $($field,)+ _library: library })
            }
        }
    };
}
libpq_api! {
    start: unsafe extern "C" fn(*const *const c_char, *const *const c_char, c_int) -> *mut PgConnection = "PQconnectStartParams",
    connect_poll: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQconnectPoll",
    finish: unsafe extern "C" fn(*mut PgConnection) = "PQfinish",
    socket: unsafe extern "C" fn(*const PgConnection) -> c_int = "PQsocket",
    server_version: unsafe extern "C" fn(*const PgConnection) -> c_int = "PQserverVersion",
    notice: unsafe extern "C" fn(*mut PgConnection, Option<Notice>, *mut c_void) -> Option<Notice> = "PQsetNoticeProcessor",
    nonblocking: unsafe extern "C" fn(*mut PgConnection, c_int) -> c_int = "PQsetnonblocking",
    send: unsafe extern "C" fn(*mut PgConnection, *const c_char, c_int, *const u32, *const *const c_char, *const c_int, *const c_int, c_int) -> c_int = "PQsendQueryParams",
    send_batch: unsafe extern "C" fn(*mut PgConnection, *const c_char) -> c_int = "PQsendQuery",
    flush: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQflush",
    consume: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQconsumeInput",
    busy: unsafe extern "C" fn(*mut PgConnection) -> c_int = "PQisBusy",
    result: unsafe extern "C" fn(*mut PgConnection) -> *mut PgResult = "PQgetResult",
    transaction: unsafe extern "C" fn(*const PgConnection) -> c_int = "PQtransactionStatus",
    result_status: unsafe extern "C" fn(*const PgResult) -> c_int = "PQresultStatus",
    command_status: unsafe extern "C" fn(*mut PgResult) -> *mut c_char = "PQcmdStatus",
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

pub struct LocalCredentials<'a> {
    pub role: &'a CStr,
    pub database: &'a CStr,
    pub password: &'a CStr,
}

/// Owns a single connection on its creating worker. Raw pointers deliberately
/// prevent Send/Sync. The native transport guard remains borrowed until this owner drops.
pub struct LocalClient<'a> {
    raw: Option<NonNull<PgConnection>>,
    api: Api,
    #[cfg(unix)]
    _socket: &'a LocalStorageLock,
    #[cfg(windows)]
    endpoint: &'a WindowsLoopback<'a>,
}
impl Drop for LocalClient<'_> {
    fn drop(&mut self) {
        self.close();
    }
}

// Raw PostgreSQL notices can include private SQL, values and machine paths.
unsafe extern "C" fn discard_notice(_argument: *mut c_void, _message: *const c_char) {}

#[cfg(unix)]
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
    #[cfg(unix)]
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

    #[cfg(all(unix, feature = "runtime-probe"))]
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

    #[cfg(unix)]
    fn connect_checked_peer(
        resources: LocalDatabaseResources<'_>,
        environment: &LocalEnvironment,
        socket: &'a LocalStorageLock,
        credentials: LocalCredentials<'_>,
        peer: &CStr,
    ) -> Result<Self, &'static str> {
        local_socket_path(socket.directory().as_os_str().as_bytes())?;
        let host = CString::new(socket.directory().as_os_str().as_bytes()).map_err(|_| INVALID)?;
        Self::connect_inner(
            resources,
            environment,
            socket,
            credentials,
            &host,
            c"5432",
            peer,
        )
    }

    #[cfg(windows)]
    pub fn connect(
        resources: LocalDatabaseResources<'_>,
        environment: &LocalEnvironment,
        endpoint: &'a WindowsLoopback<'a>,
        credentials: LocalCredentials<'_>,
    ) -> Result<Self, &'static str> {
        let port = CString::new(endpoint.port().to_string()).map_err(|_| INVALID)?;
        Self::connect_inner(
            resources,
            environment,
            endpoint,
            credentials,
            c"127.0.0.1",
            &port,
        )
    }

    fn connect_inner(
        resources: LocalDatabaseResources<'_>,
        environment: &LocalEnvironment,
        #[cfg(unix)] socket: &'a LocalStorageLock,
        #[cfg(windows)] endpoint: &'a WindowsLoopback<'a>,
        credentials: LocalCredentials<'_>,
        host: &CStr,
        port: &CStr,
        #[cfg(unix)] peer: &CStr,
    ) -> Result<Self, &'static str> {
        environment.verify()?;
        for value in [credentials.role, credentials.database, credentials.password] {
            if value.is_empty() || value.to_bytes().len() > 1024 {
                return Err(INVALID);
            }
        }
        let api = Api::load(resources)?;
        let options = [
            (c"host", host), (c"port", port),
            #[cfg(windows)]
            (c"hostaddr", c"127.0.0.1"),
            (c"user", credentials.role), (c"dbname", credentials.database),
            (c"password", credentials.password),
            #[cfg(unix)]
            (c"requirepeer", peer),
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
            #[cfg(unix)]
            _socket: socket,
            #[cfg(windows)]
            endpoint,
        };
        // The pinned start routine stops before reading server messages. Install
        // this callback before the first authentication or notice response.
        unsafe {
            (client.api.notice)(raw, Some(discard_notice), ptr::null_mut());
        }
        #[cfg(windows)]
        {
            // Pinned PQconnectStartParams stops in WRITING before startup or
            // authentication bytes. Verify this connected socket's owner first.
            client.wait(Interest::Write, deadline)?;
            let descriptor = unsafe { (client.api.socket)(raw) };
            client.endpoint.verify_connected(descriptor)?;
        }
        loop {
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            // SAFETY: owned live connection and exact libpq ABI.
            match unsafe { (client.api.connect_poll)(raw) } {
                1 => client.wait(Interest::Read, deadline)?,
                2 => client.wait(Interest::Write, deadline)?,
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

    fn wait(&self, interest: Interest, deadline: Instant) -> Result<(), &'static str> {
        let raw = self.raw.ok_or(UNAVAILABLE)?.as_ptr();
        // SAFETY: live borrowed connection; no concurrent operation uses it.
        wait(unsafe { (self.api.socket)(raw) }, interest, deadline)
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

    /// Only checked build-owned migrations can reach the simple-query protocol.
    /// Existing-data upgrades retain the generator's verified-backup refusal.
    #[cfg(feature = "local-baseline")]
    pub fn initialize_schema(
        &mut self,
    ) -> Result<essential_budget_native::LocalDatabaseIdentity, &'static str> {
        let sql = CString::new(crate::LOCAL_BASELINE_SQL).map_err(|_| INVALID)?;
        self.batch(&sql, c"COMMIT", Duration::from_secs(90))?;
        self.batch(c"SET ROLE eb_local_app", c"SET", QUERY_WAIT)?;
        self.scalar(c"SELECT public.fn_initialize_local_identity()::text", &[])?;
        self.local_identity()
    }

    /// Read through the same bootstrap contract as the adapters. Until independent
    /// recovery enrollment exists, no ready identity may imply financial access.
    pub fn local_identity(
        &mut self,
    ) -> Result<essential_budget_native::LocalDatabaseIdentity, &'static str> {
        self.batch(c"SET ROLE eb_local_app", c"SET", QUERY_WAIT)?;
        let value = self.scalar(c"SELECT (value->>'instanceId') || '/' || (value->'user'->>'id') FROM (SELECT public.fn_session_bootstrap() AS value) b WHERE value->>'state' = 'ready' AND value->>'mode' = 'local' AND value->'localRecoveryRequired' = 'true'::jsonb", &[])?;
        let identity = essential_budget_native::LocalDatabaseIdentity::from_database(&value);
        if identity.is_err() {
            self.close();
        }
        identity
    }

    #[cfg(feature = "local-baseline")]
    pub fn initialize_database(
        &mut self,
        installation: &essential_budget_native::LocalInstallation,
        application_password: &essential_budget_native::DatabaseSecret,
    ) -> Result<essential_budget_native::LocalDatabaseIdentity, &'static str> {
        let sql = CString::new(crate::LOCAL_BASELINE_SQL).map_err(|_| INVALID)?;
        self.batch(&sql, c"COMMIT", Duration::from_secs(90))?;
        let setup = CString::new(include_str!("../native/assets/local-initialize.sql"))
            .map_err(|_| INVALID)?;
        self.batch(&setup, c"REVOKE", QUERY_WAIT)?;
        let physical_id = CString::new(installation.installation()).map_err(|_| INVALID)?;
        if self.scalar(
            c"SELECT pg_temp.fn_finish_local_installation($1::uuid, $2::text)",
            &[&physical_id, application_password.as_c_str()],
        )? != "initialized"
        {
            self.close();
            return Err(UNAVAILABLE);
        }
        self.local_identity()
    }

    /// Authenticate the expected physical directory and durability settings before
    /// adoption, migration or supported shutdown. Caller paths are native-owned.
    #[cfg(unix)]
    pub fn verify_server(&mut self, data: &Path, socket: &Path) -> Result<(), &'static str> {
        let data = CString::new(data.as_os_str().as_bytes()).map_err(|_| INVALID)?;
        let socket = CString::new(socket.as_os_str().as_bytes()).map_err(|_| INVALID)?;
        let result = self.scalar(c"SELECT CASE WHEN session_user = 'eb_supervisor' AND current_user = 'eb_supervisor' AND current_database() = 'postgres' AND current_setting('data_directory') = $1 AND current_setting('unix_socket_directories') = $2 AND current_setting('listen_addresses') = '' AND current_setting('unix_socket_permissions') = '0700' AND current_setting('fsync') = 'on' AND current_setting('synchronous_commit') = 'on' AND current_setting('full_page_writes') = 'on' AND current_setting('password_encryption') = 'scram-sha-256' AND current_setting('log_statement') = 'none' AND current_setting('log_min_error_statement') = 'panic' AND current_setting('log_parameter_max_length_on_error') = '0' AND (SELECT data_page_checksum_version FROM pg_catalog.pg_control_init()) = 1 AND NOT EXISTS (SELECT FROM pg_catalog.pg_hba_file_rules WHERE error IS NOT NULL OR auth_method <> CASE WHEN type = 'local' THEN 'scram-sha-256' ELSE 'reject' END) THEN 'verified' ELSE 'refused' END", &[&data, &socket]);
        if result.as_deref() == Ok("verified") {
            Ok(())
        } else {
            self.close();
            Err(UNAVAILABLE)
        }
    }

    pub fn verify_installation(
        &mut self,
        installation: &essential_budget_native::LocalInstallation,
    ) -> Result<(), &'static str> {
        let id = CString::new(installation.installation()).map_err(|_| INVALID)?;
        if self.scalar(c"SELECT CASE WHEN installation_id = $1::uuid THEN 'verified' ELSE 'refused' END FROM eb_private.native_installation WHERE singleton", &[&id])? == "verified" {
            Ok(())
        } else {
            self.close();
            Err(UNAVAILABLE)
        }
    }

    /// Read builtin relocation metadata before loading extension or language
    /// modules. A resource-path handover never authorizes a server upgrade.
    #[cfg(unix)]
    pub fn resource_location_matches(
        &mut self,
        resources: &Path,
        version: &str,
    ) -> Result<bool, &'static str> {
        let root = resources.canonicalize().map_err(|_| UNAVAILABLE)?;
        let version = CString::new(version).map_err(|_| INVALID)?;
        let binary = CString::new(root.join("bin").as_os_str().as_bytes()).map_err(|_| INVALID)?;
        let library = CString::new(root.join("lib/postgresql").as_os_str().as_bytes())
            .map_err(|_| INVALID)?;
        let share = CString::new(root.join("share/postgresql").as_os_str().as_bytes())
            .map_err(|_| INVALID)?;
        match self.scalar(c"SELECT CASE WHEN current_setting('server_version') <> $1 OR count(*) <> 3 THEN 'incompatible' WHEN bool_and(setting = CASE name WHEN 'BINDIR' THEN $2 WHEN 'PKGLIBDIR' THEN $3 WHEN 'SHAREDIR' THEN $4 END) THEN 'matched' ELSE 'relocated' END FROM pg_catalog.pg_config WHERE name IN ('BINDIR', 'PKGLIBDIR', 'SHAREDIR')", &[&version, &binary, &library, &share])?.as_str() {
            "matched" => Ok(true),
            "relocated" => Ok(false),
            _ => Err(UNAVAILABLE),
        }
    }

    /// The connected endpoint already proves native process ownership before
    /// authentication. Verify server policy and physical data identity before
    /// granting adoption authority to a surviving Windows server.
    #[cfg(windows)]
    pub fn verify_server(
        &mut self,
        data: &crate::windows_data_directory::WindowsDataDirectory<'_>,
    ) -> Result<(), &'static str> {
        let port = CString::new(self.endpoint.port().to_string()).map_err(|_| INVALID)?;
        let result = self.scalar(c"SELECT CASE WHEN session_user = 'eb_supervisor' AND current_user = 'eb_supervisor' AND current_database() = 'postgres' AND current_setting('port') = $1 AND current_setting('unix_socket_directories') = '' AND current_setting('listen_addresses') = '127.0.0.1' AND current_setting('fsync') = 'on' AND current_setting('synchronous_commit') = 'on' AND current_setting('full_page_writes') = 'on' AND current_setting('password_encryption') = 'scram-sha-256' AND current_setting('log_statement') = 'none' AND current_setting('log_min_error_statement') = 'panic' AND current_setting('log_parameter_max_length_on_error') = '0' AND (SELECT data_page_checksum_version FROM pg_catalog.pg_control_init()) = 1 AND NOT EXISTS (SELECT FROM pg_catalog.pg_hba_file_rules WHERE error IS NOT NULL OR auth_method <> 'scram-sha-256') THEN current_setting('data_directory') ELSE NULL END", &[&port]);
        let verified = result.and_then(|path| data.verify_observed_path(&path));
        if verified.is_err() {
            self.close();
        }
        verified
    }

    pub fn session_bootstrap(&mut self) -> Result<String, &'static str> {
        self.batch(c"SET ROLE eb_local_app", c"SET", QUERY_WAIT)?;
        self.scalar(c"SELECT public.fn_session_bootstrap()::text", &[])
    }

    fn batch(
        &mut self,
        sql: &CStr,
        expected: &CStr,
        timeout: Duration,
    ) -> Result<(), &'static str> {
        let result = self.batch_inner(sql, expected, Instant::now() + timeout);
        if result.is_err() {
            self.close();
        }
        result
    }

    fn batch_inner(
        &self,
        sql: &CStr,
        expected: &CStr,
        deadline: Instant,
    ) -> Result<(), &'static str> {
        let raw = self.raw.ok_or(UNAVAILABLE)?.as_ptr();
        // SAFETY: only native literals or the compiled baseline reach this method.
        // libpq copies the live NUL-terminated SQL before returning.
        if unsafe { (self.api.send_batch)(raw, sql.as_ptr()) } != 1 {
            return Err(UNAVAILABLE);
        }
        self.flush_output(deadline)?;
        let mut terminal_matches = false;
        while let Some(result) = self.next_result(deadline)? {
            let pointer = result.raw.as_ptr();
            // SAFETY: all accesses borrow the owned live result. Command tags are
            // libpq-owned NUL-terminated strings, never database row values.
            match unsafe { (self.api.result_status)(pointer) } {
                1 => {
                    let tag = unsafe { (self.api.command_status)(pointer) };
                    terminal_matches = !tag.is_null() && unsafe { CStr::from_ptr(tag) } == expected;
                }
                2 => terminal_matches = false,
                _ => return Err(UNAVAILABLE),
            }
        }
        // A COMMIT tag alone is insufficient: consume ReadyForQuery and require
        // idle. ROLLBACK, open transactions and lost connections never succeed.
        if terminal_matches && unsafe { (self.api.transaction)(raw) } == 0 {
            Ok(())
        } else {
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
        self.flush_output(deadline)?;
        let mut answer = None;
        while let Some(result) = self.next_result(deadline)? {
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

    fn flush_output(&self, deadline: Instant) -> Result<(), &'static str> {
        let raw = self.raw.ok_or(UNAVAILABLE)?.as_ptr();
        loop {
            // SAFETY: exclusive live connection in nonblocking mode.
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            match unsafe { (self.api.flush)(raw) } {
                0 => return Ok(()),
                1 => {
                    self.wait(Interest::ReadWrite, deadline)?;
                    // Read as well as write to avoid full-duplex deadlock.
                    if unsafe { (self.api.consume)(raw) } != 1 {
                        return Err(UNAVAILABLE);
                    }
                }
                _ => return Err(UNAVAILABLE),
            }
        }
    }

    fn next_result(&self, deadline: Instant) -> Result<Option<ResultGuard<'_>>, &'static str> {
        let raw = self.raw.ok_or(UNAVAILABLE)?.as_ptr();
        loop {
            if Instant::now() >= deadline {
                return Err(UNAVAILABLE);
            }
            // SAFETY: these calls operate only on the exclusive live connection.
            if unsafe { (self.api.consume)(raw) } != 1 {
                return Err(UNAVAILABLE);
            }
            if unsafe { (self.api.busy)(raw) } != 0 {
                self.wait(Interest::Read, deadline)?;
                continue;
            }
            let result = unsafe { (self.api.result)(raw) };
            let Some(result) = NonNull::new(result) else {
                return Ok(None);
            };
            return Ok(Some(ResultGuard {
                raw: result,
                api: &self.api,
            }));
        }
    }

    /// Standalone test driver only. These fixed queries are absent from normal
    /// app builds; callers cannot submit SQL through this interface.
    #[cfg(feature = "runtime-probe")]
    pub fn fixture_query(&mut self, operation: &str, value: &CStr) -> Result<String, &'static str> {
        match operation {
            "echo" => self.scalar(c"SELECT $1::text", &[value]),
            "server-settings" => self.scalar(c"SELECT json_build_object('data',current_setting('data_directory'),'listen',current_setting('listen_addresses'),'socket',current_setting('unix_socket_directories'),'fsync',current_setting('fsync'),'sync',current_setting('synchronous_commit'),'fullPages',current_setting('full_page_writes'),'password',current_setting('password_encryption'),'statements',current_setting('log_statement'),'errors',current_setting('log_min_error_statement'),'parameters',current_setting('log_parameter_max_length_on_error'),'checksums',(SELECT data_page_checksum_version FROM pg_catalog.pg_control_init()),'role',current_user,'database',current_database())::text", &[]),
            "error" => self.scalar(c"SELECT $1::int::text", &[value]),
            "notice" => self.scalar(c"SELECT public.synthetic_notice($1::text)", &[value]),
            "stall" => self.scalar(c"SELECT 'ready'::text FROM pg_catalog.pg_sleep(60)", &[]),
            "batch-error" => self.batch(c"BEGIN; CREATE TABLE public.synthetic_batch_failure (id int); SELECT 1/0; COMMIT", c"COMMIT", QUERY_WAIT).map(|()| "unexpected".into()),
            "batch-open" => self.batch(c"BEGIN; CREATE TABLE public.synthetic_batch_failure (id int)", c"CREATE TABLE", QUERY_WAIT).map(|()| "unexpected".into()),
            "batch-rollback" => self.batch(c"BEGIN; CREATE TABLE public.synthetic_batch_failure (id int); ROLLBACK", c"COMMIT", QUERY_WAIT).map(|()| "unexpected".into()),
            _ => Err(INVALID),
        }
    }
}
