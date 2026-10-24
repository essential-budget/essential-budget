use super::{verify_windows_tcp_owner, WindowsTcpEndpoint, WindowsTcpRow};
use std::net::Ipv4Addr;

fn fixture() -> (WindowsTcpEndpoint, [WindowsTcpRow; 2]) {
    let socket = WindowsTcpEndpoint {
        local: Ipv4Addr::LOCALHOST,
        local_port: 49152,
        remote: Ipv4Addr::LOCALHOST,
        remote_port: 54321,
    };
    let listener = WindowsTcpRow {
        endpoint: WindowsTcpEndpoint {
            local: socket.remote,
            local_port: socket.remote_port,
            remote: Ipv4Addr::UNSPECIFIED,
            remote_port: 0,
        },
        state: 2,
        pid: 42,
    };
    let peer = WindowsTcpRow {
        endpoint: WindowsTcpEndpoint {
            local: socket.remote,
            local_port: socket.remote_port,
            remote: socket.local,
            remote_port: socket.local_port,
        },
        state: 5,
        pid: 42,
    };
    (socket, [listener, peer])
}

#[test]
fn only_the_exact_owned_listener_and_reverse_established_tuple_pass() {
    let (socket, rows) = fixture();
    assert_eq!(verify_windows_tcp_owner(socket, &rows, 42), Ok(()));
    let mut noise = rows.to_vec();
    noise.push(WindowsTcpRow {
        state: 1,
        ..rows[0]
    });
    noise.push(WindowsTcpRow {
        endpoint: WindowsTcpEndpoint {
            local_port: 1,
            ..rows[0].endpoint
        },
        ..rows[0]
    });
    assert_eq!(verify_windows_tcp_owner(socket, &noise, 42), Ok(()));
    for rows in [
        vec![],
        vec![rows[0]],
        vec![rows[1]],
        vec![rows[0], rows[0], rows[1]],
        vec![rows[0], rows[1], rows[1]],
    ] {
        assert!(verify_windows_tcp_owner(socket, &rows, 42).is_err());
    }
}

#[test]
fn remote_wildcard_other_loopback_zero_and_self_connected_endpoints_are_refused() {
    let (socket, rows) = fixture();
    for changed in [
        WindowsTcpEndpoint {
            local: Ipv4Addr::UNSPECIFIED,
            ..socket
        },
        WindowsTcpEndpoint {
            remote: Ipv4Addr::new(127, 0, 0, 2),
            ..socket
        },
        WindowsTcpEndpoint {
            remote: Ipv4Addr::new(192, 0, 2, 1),
            ..socket
        },
        WindowsTcpEndpoint {
            local_port: 0,
            ..socket
        },
        WindowsTcpEndpoint {
            remote_port: 0,
            ..socket
        },
        WindowsTcpEndpoint {
            local_port: socket.remote_port,
            ..socket
        },
    ] {
        assert!(verify_windows_tcp_owner(changed, &rows, 42).is_err());
    }
    assert!(verify_windows_tcp_owner(socket, &rows, 0).is_err());
}

#[test]
fn every_required_ownership_and_tuple_field_is_independent() {
    let (socket, original) = fixture();
    for index in 0..2 {
        let mut rows = original;
        rows[index].pid = 43;
        assert!(verify_windows_tcp_owner(socket, &rows, 42).is_err());
    }
    for address in [Ipv4Addr::UNSPECIFIED, Ipv4Addr::new(127, 0, 0, 2)] {
        let mut rows = original;
        rows[0].endpoint.local = address;
        assert!(verify_windows_tcp_owner(socket, &rows, 42).is_err());
    }
    let peer = original[1];
    for changed in [
        WindowsTcpRow { state: 3, ..peer },
        WindowsTcpRow {
            endpoint: WindowsTcpEndpoint {
                local: Ipv4Addr::UNSPECIFIED,
                ..peer.endpoint
            },
            ..peer
        },
        WindowsTcpRow {
            endpoint: WindowsTcpEndpoint {
                local_port: 54320,
                ..peer.endpoint
            },
            ..peer
        },
        WindowsTcpRow {
            endpoint: WindowsTcpEndpoint {
                remote: Ipv4Addr::UNSPECIFIED,
                ..peer.endpoint
            },
            ..peer
        },
        WindowsTcpRow {
            endpoint: WindowsTcpEndpoint {
                remote_port: 49151,
                ..peer.endpoint
            },
            ..peer
        },
    ] {
        assert!(verify_windows_tcp_owner(socket, &[original[0], changed], 42).is_err());
    }
}
