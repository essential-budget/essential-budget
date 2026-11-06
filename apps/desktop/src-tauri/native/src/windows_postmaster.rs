//! Windows postmaster records are observations, never process authority.
use crate::{local_supervisor::PostmasterPhase, windows_storage::windows_storage_paths};

const INVALID: &str = "Invalid local database process state";
const MAX_SIGNAL_PID: u32 = i32::MAX as u32;

/// An exact predecessor record supplies no phase for the newly held server.
/// The caller may grant that exception only once, from the absent predecessor
/// record verified before process creation, and must still verify its path.
pub fn windows_postmaster_startup_phase(
    observed: &WindowsPostmasterObservation,
    pid: u32,
    port: u16,
    predecessor_matches: bool,
) -> Result<Option<PostmasterPhase>, &'static str> {
    if predecessor_matches {
        return Ok(None);
    }
    if observed.pid != pid || observed.port != port {
        return Err(INVALID);
    }
    Ok(Some(observed.phase))
}

/// A failed connection may overlap readiness publication. Retry only if the
/// attempt began before readiness, and the later observation is not stopping.
/// A subsequent attempt observed ready before connecting must fail immediately.
/// Both observations still require the caller's held process and path checks.
pub fn windows_postmaster_retry_startup(
    before: Option<PostmasterPhase>,
    after: Option<PostmasterPhase>,
) -> bool {
    matches!(before, None | Some(PostmasterPhase::Starting))
        && after != Some(PostmasterPhase::Stopping)
}

/// PostgreSQL's Windows signal helper parses a positive signed identifier.
/// Numeric validity alone never grants authority to signal a process.
pub fn windows_postmaster_signal_argument(pid: u32) -> Result<String, &'static str> {
    if !(2..=MAX_SIGNAL_PID).contains(&pid) {
        return Err(INVALID);
    }
    Ok(pid.to_string())
}

#[derive(Debug, PartialEq, Eq)]
pub struct WindowsPostmasterObservation {
    pub pid: u32,
    pub data_directory: String,
    pub started_at: u64,
    pub port: u16,
    pub phase: PostmasterPhase,
}

#[derive(Debug, PartialEq, Eq)]
pub enum WindowsPostmasterRecord {
    /// PostgreSQL publishes and fills this file incrementally. This state never
    /// permits initialization over data, adoption, or a PID-based signal.
    Incomplete,
    Complete(WindowsPostmasterObservation),
}

/// Missing files are a separate effect result. Complete records must describe
/// the supported primary server shape. Callers still verify the held process,
/// physical directory, authenticated settings and installation independently.
pub fn windows_postmaster_observation(
    bytes: &[u8],
) -> Result<WindowsPostmasterRecord, &'static str> {
    if bytes.len() > 16384 || bytes.contains(&0) || bytes.contains(&b'\r') {
        return Err(INVALID);
    }
    let lines: Vec<_> = bytes.split(|byte| *byte == b'\n').collect();
    if lines.len() > 9 || (lines.len() == 9 && !lines[8].is_empty()) {
        return Err(INVALID);
    }
    // Validate fields as soon as their newline is visible. A partial final
    // field is not interpreted, and no partial file supplies process identity.
    let fields = &lines[..lines.len() - 1];
    let pid = match fields.first() {
        Some(value) => decimal(value, 2, u64::from(MAX_SIGNAL_PID))? as u32,
        None => 0,
    };
    let directory = match fields.get(1) {
        Some(value) => {
            let path = std::str::from_utf8(value)
                .map_err(|_| INVALID)?
                .replace('/', "\\");
            windows_storage_paths(&path).map_err(|_| INVALID)?;
            path
        }
        None => String::new(),
    };
    let started_at = match fields.get(2) {
        Some(value) => decimal(value, 1, i64::MAX as u64)?,
        None => 0,
    };
    let port = match fields.get(3) {
        Some(value) if !value.is_empty() => decimal(value, 1, u16::MAX as u64)? as u16,
        _ => 0,
    };
    if fields.get(4).is_some_and(|value| !value.is_empty())
        || fields
            .get(5)
            .is_some_and(|value| !value.is_empty() && *value != b"127.0.0.1")
        || fields.get(6).is_some_and(|value| !value.is_empty())
    {
        return Err(INVALID);
    }
    if fields.len() < 8 {
        return Ok(WindowsPostmasterRecord::Incomplete);
    }
    if port == 0 || fields[5].is_empty() {
        return Err(INVALID);
    }
    let phase = match lines[7] {
        b"starting" => PostmasterPhase::Starting,
        b"ready   " => PostmasterPhase::Ready,
        b"stopping" => PostmasterPhase::Stopping,
        _ => return Err(INVALID),
    };
    Ok(WindowsPostmasterRecord::Complete(
        WindowsPostmasterObservation {
            pid,
            data_directory: directory,
            started_at,
            port,
            phase,
        },
    ))
}

fn decimal(bytes: &[u8], minimum: u64, maximum: u64) -> Result<u64, &'static str> {
    let value = std::str::from_utf8(bytes)
        .map_err(|_| INVALID)?
        .parse::<u64>()
        .map_err(|_| INVALID)?;
    if value < minimum || value > maximum || value.to_string().as_bytes() != bytes {
        return Err(INVALID);
    }
    Ok(value)
}

#[cfg(test)]
#[path = "windows_postmaster.tests.rs"]
mod tests;
