//! Process observation policy; never signals a process or chooses a data path.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PostmasterPhase {
    Starting,
    Ready,
    Stopping,
}

#[derive(Debug, PartialEq, Eq)]
pub struct PostmasterObservation {
    pub pid: i32,
    pub phase: PostmasterPhase,
}

pub fn postmaster_observation(
    bytes: &[u8],
    data: &[u8],
    socket: &[u8],
) -> Result<PostmasterObservation, &'static str> {
    const INVALID: &str = "Invalid local database process state";
    if bytes.len() > 16384 {
        return Err(INVALID);
    }
    let lines: Vec<_> = bytes.split(|byte| *byte == b'\n').collect();
    if lines.len() != 9
        || lines[1] != data
        || lines[3] != b"5432"
        || lines[4] != socket
        || !lines[5].is_empty()
        || !lines[8].is_empty()
    {
        return Err(INVALID);
    }
    let pid = std::str::from_utf8(lines[0])
        .map_err(|_| INVALID)?
        .parse::<i32>()
        .map_err(|_| INVALID)?;
    if pid <= 1 {
        return Err(INVALID);
    }
    let phase = match lines[7] {
        b"starting" | b"starting " => PostmasterPhase::Starting,
        b"ready   " | b"ready" => PostmasterPhase::Ready,
        b"stopping" => PostmasterPhase::Stopping,
        _ => return Err(INVALID),
    };
    Ok(PostmasterObservation { pid, phase })
}

#[cfg(test)]
#[path = "local_supervisor.tests.rs"]
mod tests;
