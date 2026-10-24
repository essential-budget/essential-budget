//! Bounded Windows socket readiness for a borrowed libpq descriptor.
use std::time::Instant;
#[cfg(windows)]
use windows_sys::Win32::Networking::WinSock::{
    WSAGetLastError, WSAPoll, POLLERR, POLLNVAL, POLLRDNORM, POLLWRNORM, WSAEINTR, WSAPOLLFD,
};

pub enum Interest {
    Read,
    Write,
    ReadWrite,
}

#[cfg(windows)]
pub fn wait(descriptor: i32, interest: Interest, deadline: Instant) -> Result<(), &'static str> {
    const UNAVAILABLE: &str = "Local database unavailable";
    let socket = usize::try_from(descriptor).map_err(|_| UNAVAILABLE)?;
    let events = match interest {
        Interest::Read => POLLRDNORM,
        Interest::Write => POLLWRNORM,
        Interest::ReadWrite => POLLRDNORM | POLLWRNORM,
    };
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(UNAVAILABLE);
        }
        let timeout = i32::try_from(remaining.as_millis().max(1)).map_err(|_| UNAVAILABLE)?;
        let mut observed = WSAPOLLFD {
            fd: socket,
            events,
            revents: 0,
        };
        // SAFETY: libpq owns the live borrowed socket throughout this bounded
        // call; exactly one writable native descriptor record is advertised.
        let count = unsafe { WSAPoll(&mut observed, 1, timeout) };
        if count > 0
            && observed.revents & (POLLERR | POLLNVAL) == 0
            && observed.revents & events != 0
        {
            return Ok(());
        }
        if count < 0 && unsafe { WSAGetLastError() } == WSAEINTR {
            continue;
        }
        return Err(UNAVAILABLE);
    }
}

#[cfg(unix)]
pub fn wait(descriptor: i32, interest: Interest, deadline: Instant) -> Result<(), &'static str> {
    const UNAVAILABLE: &str = "Local database unavailable";
    use std::ffi::c_int;
    let events = match interest {
        Interest::Read => libc::POLLIN,
        Interest::Write => libc::POLLOUT,
        Interest::ReadWrite => libc::POLLIN | libc::POLLOUT,
    };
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
