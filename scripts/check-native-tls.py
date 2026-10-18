"""Exercise the production TLS client against an owned untrusted loopback server."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
import threading


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        self.server.application_requests += 1
        self.send_response(200)
        self.end_headers()

    def log_message(self, *_arguments):
        pass


class Server(ThreadingHTTPServer):
    application_requests = 0
    rejected_handshakes = 0

    def __init__(self, *arguments):
        self.handshake_refused = threading.Event()
        super().__init__(*arguments)

    def get_request(self):
        try:
            return super().get_request()
        except ssl.SSLError:
            self.rejected_handshakes += 1
            self.handshake_refused.set()
            raise


def build_probe(root):
    result = subprocess.run(["cargo", "build", "--manifest-path", "apps/desktop/src-tauri/Cargo.toml",
                             "--features", "network-probe", "--bin", "essential-budget-hosted-probe",
                             "--locked", "--offline", "--message-format=json"],
                            cwd=root, capture_output=True, text=True, check=True, timeout=300)
    records = [json.loads(line) for line in result.stdout.splitlines()]
    executables = [Path(item["executable"]) for item in records if item.get("reason") == "compiler-artifact"
                   and item.get("target", {}).get("name") == "essential-budget-hosted-probe" and item.get("executable")]
    assert len(executables) == 1 and executables[0].is_file(), "Native probe artifact is ambiguous"
    return executables[0]


def verify():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-tls-validation", action="store_true", required=True)
    parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    binary = build_probe(root)
    with tempfile.TemporaryDirectory(prefix="essential-budget-tls-") as directory:
        certificate = Path(directory) / "certificate.pem"
        key = Path(directory) / "key.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", str(key), "-out", str(certificate), "-days", "1",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"],
                       check=True, capture_output=True, timeout=30)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(certificate, key)
        server = Server(("127.0.0.1", 0), Handler)
        server.socket = context.wrap_socket(server.socket, server_side=True)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            result = subprocess.run([str(binary), "--allow-local-tls-validation"],
                                    input=f"https://127.0.0.1:{server.server_port}/rpc",
                                    capture_output=True, text=True, timeout=35, check=True)
            assert json.loads(result.stdout) == {"ok": False, "error": "Native HTTP request failed"}
            assert server.handshake_refused.wait(timeout=2)
            assert server.rejected_handshakes == 1 and server.application_requests == 0
        finally:
            server.shutdown()
            server.server_close()
            worker.join(timeout=5)
            assert not worker.is_alive()
    print("Production native TLS refused the untrusted certificate before HTTP; owned fixture removed.")


if __name__ == "__main__":
    verify()
