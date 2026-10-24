//! Pure policy for a connected IPv4 loopback socket and one OS ownership snapshot.
use std::net::Ipv4Addr;

#[derive(Clone, Copy)]
pub struct WindowsTcpEndpoint {
    pub local: Ipv4Addr,
    pub local_port: u16,
    pub remote: Ipv4Addr,
    pub remote_port: u16,
}

#[derive(Clone, Copy)]
pub struct WindowsTcpRow {
    pub endpoint: WindowsTcpEndpoint,
    pub state: u32,
    pub pid: u32,
}

pub fn verify_windows_tcp_owner(
    socket: WindowsTcpEndpoint,
    rows: &[WindowsTcpRow],
    expected_pid: u32,
) -> Result<(), &'static str> {
    const UNAVAILABLE: &str = "Local database unavailable";
    let loopback = Ipv4Addr::LOCALHOST;
    if socket.local != loopback
        || socket.remote != loopback
        || socket.local_port == 0
        || socket.remote_port == 0
        || socket.local_port == socket.remote_port
        || expected_pid == 0
    {
        return Err(UNAVAILABLE);
    }
    let mut listeners = 0_usize;
    let mut peers = 0_usize;
    for row in rows {
        let endpoint = row.endpoint;
        // A dedicated IPv4 port must have exactly one loopback-only listener.
        if row.state == 2 && endpoint.local_port == socket.remote_port {
            if endpoint.local != loopback || row.pid != expected_pid {
                return Err(UNAVAILABLE);
            }
            listeners += 1;
        }
        // The reverse established tuple binds this already-connected socket to
        // the held process; a listener-only observation cannot authenticate it.
        if row.state == 5
            && endpoint.local == socket.remote
            && endpoint.local_port == socket.remote_port
            && endpoint.remote == socket.local
            && endpoint.remote_port == socket.local_port
        {
            if row.pid != expected_pid {
                return Err(UNAVAILABLE);
            }
            peers += 1;
        }
    }
    if listeners == 1 && peers == 1 {
        Ok(())
    } else {
        Err(UNAVAILABLE)
    }
}

#[cfg(test)]
#[path = "windows_tcp.tests.rs"]
mod tests;
