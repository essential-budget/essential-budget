use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::thread;

fn server(reply: Vec<u8>) -> (String, mpsc::Receiver<Vec<u8>>, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/rpc", listener.local_addr().unwrap());
    let (sender, receiver) = mpsc::channel();
    let worker = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut request = Vec::new();
        let mut chunk = [0; 4096];
        loop {
            let length = socket.read(&mut chunk).unwrap();
            assert!(length > 0);
            request.extend_from_slice(&chunk[..length]);
            if request.ends_with(b"{}") {
                break;
            }
        }
        sender.send(request).unwrap();
        // A bounded client may close early for rejected metadata or oversized bodies.
        let _ = socket.write_all(&reply);
    });
    (url, receiver, worker)
}
fn request(url: String) -> HostedRequest {
    HostedRequest {
        call_id: "00000000-0000-4000-8000-000000000001".to_owned(),
        url,
        publishable_key: "sb_publishable_synthetic".to_owned(),
        access_token: "synthetic".to_owned(),
        body: b"{}".to_vec(),
    }
}

#[test]
fn real_http_preserves_fixed_headers_body_status_and_bytes() {
    let (url, received, worker) = server(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".to_vec());
    // Only this private effect test permits loopback HTTP; production requires HTTPS.
    let client = client_builder().build().unwrap();
    let result = tauri::async_runtime::block_on(execute(&client, request(url))).unwrap();
    let value: serde_json::Value = serde_json::from_str(&result).unwrap();
    assert_eq!(value["status"], 200);
    assert_eq!(value["bodyBase64"], "e30=");
    let bytes = String::from_utf8(received.recv_timeout(Duration::from_secs(5)).unwrap())
        .unwrap()
        .to_lowercase();
    for expected in [
        "post /rpc http/1.1",
        "apikey: sb_publishable_synthetic",
        "authorization: bearer synthetic",
        "content-type: application/json",
        "accept: application/json",
        "accept-encoding: identity",
    ] {
        assert!(bytes.contains(expected));
    }
    assert!(bytes.ends_with("{}"));
    assert!(!bytes.contains("cookie:"));
    worker.join().unwrap();
}

#[test]
fn real_http_refuses_oversize_encoding_and_truncated_responses() {
    let mut chunked =
        b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n800001\r\n"
            .to_vec();
    chunked.extend(vec![b'x'; essential_budget_native::MAX_HTTP_BODY_BYTES + 1]);
    chunked.extend_from_slice(b"\r\n0\r\n\r\n");
    for reply in [
        b"HTTP/1.1 200 OK\r\nContent-Length: 8388609\r\nConnection: close\r\n\r\n".to_vec(),
        b"HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
        b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n{}".to_vec(),
        chunked,
        Vec::new(),
    ] {
        let (url, received, worker) = server(reply);
        let client = client_builder().build().unwrap();
        let error = tauri::async_runtime::block_on(execute(&client, request(url))).unwrap_err();
        assert!(error.starts_with("Native HTTP"));
        assert!(!error.contains("synthetic"));
        received.recv_timeout(Duration::from_secs(5)).unwrap();
        worker.join().unwrap();
    }
}

#[test]
fn real_http_never_connects_to_a_redirect_recipient() {
    let recipient = TcpListener::bind("127.0.0.1:0").unwrap();
    let destination = format!("http://{}/private", recipient.local_addr().unwrap());
    let (url,received,worker)=server(format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: {destination}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").into_bytes());
    let client = client_builder()
        .timeout(Duration::from_millis(200))
        .build()
        .unwrap();
    let result = tauri::async_runtime::block_on(execute(&client, request(url)));
    received.recv_timeout(Duration::from_secs(5)).unwrap();
    worker.join().unwrap();
    recipient.set_nonblocking(true).unwrap();
    assert!(
        matches!(recipient.accept(),Err(error) if error.kind()==std::io::ErrorKind::WouldBlock),
        "Redirect recipient received a connection"
    );
    assert_eq!(result, Err("Native HTTP response refused"));
}

#[test]
fn real_http_preserves_status_refusals_without_reading_invalid_bodies() {
    for status in [401, 429] {
        for headers in [
            "Content-Length: 8388609\r\nContent-Encoding: gzip\r\nContent-Type: \u{0080}\r\n",
            "Content-Length: 10\r\n",
            "Transfer-Encoding: chunked\r\n",
        ] {
            let (url, received, worker) = server(
                format!("HTTP/1.1 {status} Refused\r\n{headers}Connection: close\r\n\r\n")
                    .into_bytes(),
            );
            let client = client_builder().build().unwrap();
            let result = tauri::async_runtime::block_on(execute(&client, request(url))).unwrap();
            let reply: serde_json::Value = serde_json::from_str(&result).unwrap();
            assert_eq!(reply["status"], status);
            assert_eq!(reply["bodyBase64"], "");
            assert_eq!(reply["contentType"], serde_json::Value::Null);
            received.recv_timeout(Duration::from_secs(5)).unwrap();
            worker.join().unwrap();
        }
    }
}

#[test]
fn production_client_refuses_plaintext() {
    let client = client().unwrap();
    assert_eq!(
        tauri::async_runtime::block_on(execute(
            &client,
            request("http://127.0.0.1:1/rpc".to_owned())
        )),
        Err("Native HTTP request failed")
    );
}

#[test]
fn real_http_deadline_ends_a_stalled_response() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/rpc", listener.local_addr().unwrap());
    let worker = thread::spawn(move || {
        let (_socket, _) = listener.accept().unwrap();
        thread::sleep(Duration::from_millis(200));
    });
    let client = client_builder()
        .timeout(Duration::from_millis(30))
        .build()
        .unwrap();
    let started = std::time::Instant::now();
    assert_eq!(
        tauri::async_runtime::block_on(execute(&client, request(url))),
        Err("Native HTTP request failed")
    );
    assert!(started.elapsed() < Duration::from_secs(1));
    worker.join().unwrap();
}

#[test]
fn real_http_does_not_replay_a_post_after_failure_or_service_unavailability() {
    for reply in [
        b"".as_slice(),
        b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            .as_slice(),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/rpc", listener.local_addr().unwrap());
        let accepted = listener.try_clone().unwrap();
        let worker = thread::spawn(move || {
            let (mut socket, _) = accepted.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(1)))
                .unwrap();
            let mut bytes = Vec::new();
            let mut chunk = [0; 4096];
            while !bytes.ends_with(b"{}") {
                let count = socket.read(&mut chunk).unwrap();
                assert!(count > 0);
                bytes.extend_from_slice(&chunk[..count]);
            }
            socket.write_all(reply).unwrap();
        });
        let client = client_builder()
            .timeout(Duration::from_millis(200))
            .build()
            .unwrap();
        let result = tauri::async_runtime::block_on(execute(&client, request(url)));
        if reply.is_empty() {
            assert!(result.is_err());
        } else {
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&result.unwrap()).unwrap()["status"],
                503
            );
        }
        worker.join().unwrap();
        listener.set_nonblocking(true).unwrap();
        assert!(
            matches!(listener.accept(),Err(error) if error.kind()==std::io::ErrorKind::WouldBlock)
        );
    }
}
