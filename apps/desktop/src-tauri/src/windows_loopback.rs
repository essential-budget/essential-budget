//! Native observation of an already-connected loopback socket before authentication.
use crate::windows_process::WindowsDatabaseProcess;
use essential_budget_native::{verify_windows_tcp_owner, WindowsTcpEndpoint, WindowsTcpRow};
use std::mem::{offset_of, size_of};
use std::net::Ipv4Addr;
use std::num::NonZeroU16;
use std::ptr::null_mut;
use windows_sys::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR};
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID, TCP_TABLE_OWNER_PID_ALL,
};
use windows_sys::Win32::Networking::WinSock::{
    getpeername, getsockname, getsockopt, AF_INET, SOCKADDR_IN, SOCKET, SOL_SOCKET, SO_ERROR,
};

const UNAVAILABLE: &str = "Local database unavailable";

pub struct WindowsLoopback<'a> {
    process: &'a WindowsDatabaseProcess,
    port: NonZeroU16,
}

impl<'a> WindowsLoopback<'a> {
    pub fn new(
        process: &'a WindowsDatabaseProcess,
        port: NonZeroU16,
    ) -> Result<Self, &'static str> {
        process.verify_live()?;
        Ok(Self { process, port })
    }

    pub fn port(&self) -> NonZeroU16 {
        self.port
    }

    pub fn verify_connected(&self, descriptor: i32) -> Result<(), &'static str> {
        self.process.verify_live()?;
        let socket = usize::try_from(descriptor).map_err(|_| UNAVAILABLE)?;
        let observed = endpoint(socket)?;
        if observed.remote_port != self.port.get() {
            return Err(UNAVAILABLE);
        }
        verify_windows_tcp_owner(observed, &owner_rows()?, self.process.pid())?;
        self.process.verify_live()
    }
}

fn endpoint(socket: SOCKET) -> Result<WindowsTcpEndpoint, &'static str> {
    let mut error = 0_i32;
    let mut size = size_of::<i32>() as i32;
    // SAFETY: borrowed live socket, correctly sized writable SO_ERROR output.
    if unsafe {
        getsockopt(
            socket,
            SOL_SOCKET,
            SO_ERROR,
            (&mut error as *mut i32).cast(),
            &mut size,
        )
    } != 0
        || size != size_of::<i32>() as i32
        || error != 0
    {
        return Err(UNAVAILABLE);
    }
    let mut local = SOCKADDR_IN::default();
    let mut local_size = size_of::<SOCKADDR_IN>() as i32;
    let mut remote = SOCKADDR_IN::default();
    let mut remote_size = size_of::<SOCKADDR_IN>() as i32;
    // SAFETY: each output has exactly the advertised native address size.
    if unsafe {
        getsockname(
            socket,
            (&mut local as *mut SOCKADDR_IN).cast(),
            &mut local_size,
        )
    } != 0
        || unsafe {
            getpeername(
                socket,
                (&mut remote as *mut SOCKADDR_IN).cast(),
                &mut remote_size,
            )
        } != 0
        || local_size != size_of::<SOCKADDR_IN>() as i32
        || remote_size != size_of::<SOCKADDR_IN>() as i32
        || local.sin_family != AF_INET
        || remote.sin_family != AF_INET
    {
        return Err(UNAVAILABLE);
    }
    // SAFETY: successful IPv4 calls initialize both union address fields.
    Ok(WindowsTcpEndpoint {
        local: Ipv4Addr::from(unsafe { local.sin_addr.S_un.S_addr }.to_ne_bytes()),
        local_port: u16::from_be(local.sin_port),
        remote: Ipv4Addr::from(unsafe { remote.sin_addr.S_un.S_addr }.to_ne_bytes()),
        remote_port: u16::from_be(remote.sin_port),
    })
}

fn owner_rows() -> Result<Vec<WindowsTcpRow>, &'static str> {
    let mut size = 0;
    // SAFETY: size discovery has no output allocation and uses the IPv4 PID table.
    if unsafe {
        GetExtendedTcpTable(
            null_mut(),
            &mut size,
            0,
            u32::from(AF_INET),
            TCP_TABLE_OWNER_PID_ALL,
            0,
        )
    } != ERROR_INSUFFICIENT_BUFFER
    {
        return Err(UNAVAILABLE);
    }
    // Other processes can grow the table between queries. Bound allocation and
    // retries; changing observations never permit a partial ownership decision.
    for _ in 0..3 {
        if !(4..=8 * 1024 * 1024).contains(&size) {
            return Err(UNAVAILABLE);
        }
        let capacity = size as usize;
        let mut buffer = vec![0_u64; capacity.div_ceil(8)];
        // SAFETY: aligned allocation contains the entire advertised byte count.
        let result = unsafe {
            GetExtendedTcpTable(
                buffer.as_mut_ptr().cast(),
                &mut size,
                0,
                u32::from(AF_INET),
                TCP_TABLE_OWNER_PID_ALL,
                0,
            )
        };
        if result == ERROR_INSUFFICIENT_BUFFER {
            continue;
        }
        if result != NO_ERROR || size as usize > capacity || size < 4 {
            return Err(UNAVAILABLE);
        }
        // SAFETY: successful query initialized at least the count DWORD.
        let count = unsafe { *buffer.as_ptr().cast::<u32>() } as usize;
        let offset = offset_of!(MIB_TCPTABLE_OWNER_PID, table);
        if count > 65536 || offset + count * size_of::<MIB_TCPROW_OWNER_PID>() > size as usize {
            return Err(UNAVAILABLE);
        }
        // SAFETY: the complete counted array fits in the initialized allocation;
        // the native table offset and allocation preserve each row's alignment.
        let rows = unsafe {
            std::slice::from_raw_parts(
                buffer
                    .as_ptr()
                    .cast::<u8>()
                    .add(offset)
                    .cast::<MIB_TCPROW_OWNER_PID>(),
                count,
            )
        };
        return Ok(rows
            .iter()
            .map(|row| WindowsTcpRow {
                endpoint: WindowsTcpEndpoint {
                    local: Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()),
                    local_port: u16::from_be(row.dwLocalPort as u16),
                    remote: Ipv4Addr::from(row.dwRemoteAddr.to_ne_bytes()),
                    remote_port: u16::from_be(row.dwRemotePort as u16),
                },
                state: row.dwState,
                pid: row.dwOwningPid,
            })
            .collect());
    }
    Err(UNAVAILABLE)
}
