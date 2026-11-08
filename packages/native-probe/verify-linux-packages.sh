#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - <<'PY'
from pathlib import Path
import os
import re
import socket
import subprocess
import tempfile
import time

project = Path('packages/native-probe/src-tauri')
tree = subprocess.check_output(
    ['cargo', 'tree', '--manifest-path', str(project / 'Cargo.toml'), '--locked',
     '--offline', '--no-default-features', '--edges', 'normal'], text=True,
)
if 'tauri-plugin-wdio' in tree:
    raise SystemExit('The test driver remains in the release dependency graph.')
private_path = re.compile(rb'(?:/Users/|/home/|[A-Za-z]:\\Users\\)[^\s\x00/\\]+[/\\]')
count = 0
for mode in ('debug', 'release'):
    packages = list((project / f'target/{mode}/bundle/deb').glob('*.deb'))
    if len(packages) != 1:
        raise SystemExit('Expected exactly one Linux package per build mode.')
    with tempfile.TemporaryDirectory(prefix='eb package á-') as temporary:
        root = Path(temporary).resolve()
        subprocess.run(['dpkg-deb', '--extract', str(packages[0]), str(root)], check=True)
        resources = root / 'usr/lib/Essential Budget Native Probe/postgres'
        subprocess.run(['bash', 'packages/native-probe/verify-postgres-linux.sh', str(resources)], check=True)
        for path in root.rglob('*'):
            if path.is_file():
                if private_path.search(path.read_bytes()):
                    raise SystemExit('A Linux package contains a home-directory path; no path printed.')
                count += 1
        binary = root / 'usr/bin/essential-budget-native-probe'
        info = subprocess.check_output(['readelf', '--version-info', str(binary)], text=True)
        versions = [tuple(map(int, v.split('.'))) for v in re.findall(r'Name: GLIBC_([0-9.]+)', info)]
        if not versions or max(versions) > (2, 34) or 'GLIBC_PRIVATE' in info:
            raise SystemExit('The app exceeds the declared direct glibc floor.')
        if mode == 'release':
            symbols = subprocess.check_output(['strings', str(binary)], text=True)
            if any(value in symbols for value in ('TAURI_WEBDRIVER_PORT', '/wdio/eval', 'EB_NATIVE_PROBE_ROOT')):
                raise SystemExit('A test capability remains in the release binary.')
            with socket.socket() as reservation:
                reservation.bind(('127.0.0.1', 0))
                port = reservation.getsockname()[1]
            child = subprocess.Popen(
                [str(binary)], env={**os.environ, 'TAURI_WEBDRIVER_PORT': str(port)},
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            try:
                time.sleep(2)
                if child.poll() is not None:
                    raise SystemExit('Release probe exited before validation.')
                with socket.socket() as connection:
                    if connection.connect_ex(('127.0.0.1', port)) == 0:
                        raise SystemExit('Unexpected release driver listener.')
            finally:
                child.terminate()
                child.wait(timeout=10)
print(f'Linux package checks passed for {count} files; release driver dependency, binary markers, and listener are absent.')
PY
