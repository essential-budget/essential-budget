#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - <<'PY'
from pathlib import Path
import os,socket,subprocess,time
app=Path('packages/native-probe/src-tauri/target/release/bundle/macos/Essential Budget Native Probe.app').resolve()
binary=app/'Contents/MacOS/essential-budget-native-probe'
tree=subprocess.check_output(['cargo','tree','--manifest-path','packages/native-probe/src-tauri/Cargo.toml','--locked','--no-default-features','--edges','normal'],text=True)
assert 'tauri-plugin-wdio' not in tree, 'Driver remains in the normal dependency graph'
symbols=subprocess.check_output(['strings',str(binary)],text=True)
for forbidden in ('TAURI_WEBDRIVER_PORT','/wdio/eval','EB_NATIVE_PROBE_ROOT'):
    assert forbidden not in symbols, 'Test capability remains in the release binary'
subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True,capture_output=True)
with socket.socket() as reservation:
    reservation.bind(('127.0.0.1',0))
    port=reservation.getsockname()[1]
child=subprocess.Popen([str(binary)],env={**os.environ,'TAURI_WEBDRIVER_PORT':str(port)},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    time.sleep(2)
    assert child.poll() is None, 'Release probe exited before validation'
    with socket.socket() as connection:
        assert connection.connect_ex(('127.0.0.1',port))!=0, 'Unexpected release driver listener'
    print('Release probe: valid signature, no driver dependency or binary marker, no driver listener.')
finally:
    child.terminate()
    child.wait(timeout=10)
PY
