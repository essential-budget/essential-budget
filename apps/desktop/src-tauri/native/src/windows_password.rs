//! Admission policy for one local password pipe and an already owned initdb child.
const UNAVAILABLE: &str = "Local password channel unavailable";

#[derive(Debug, PartialEq, Eq)]
pub enum PasswordPipeConnection {
    Waiting,
    Connected,
}

pub fn password_pipe_connection(
    success: bool,
    error: u32,
) -> Result<PasswordPipeConnection, &'static str> {
    // In nonblocking mode an initial success advertises a listening instance.
    // Only ERROR_PIPE_CONNECTED establishes a connected client.
    if success {
        return Ok(PasswordPipeConnection::Waiting);
    }
    match error {
        535 => Ok(PasswordPipeConnection::Connected),
        536 => Ok(PasswordPipeConnection::Waiting),
        _ => Err(UNAVAILABLE),
    }
}

pub fn verify_password_pipe_client(
    expected: u32,
    observed: u32,
    owned_process_live: bool,
) -> Result<(), &'static str> {
    if expected <= 1 || observed != expected || !owned_process_live {
        return Err(UNAVAILABLE);
    }
    Ok(())
}

#[cfg(test)]
#[path = "windows_password.tests.rs"]
mod tests;
