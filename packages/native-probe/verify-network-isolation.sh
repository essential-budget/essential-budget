#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
python3 - <<'PY'
import errno
import json
from pathlib import Path
import socket
import subprocess
import sys

if sys.platform != 'darwin':
    raise SystemExit('This network-restriction proof requires macOS.')
profile = Path('network-isolated.macos.sb').resolve()
runner = ['/usr/bin/sandbox-exec', '-f', str(profile)]
control = '''
import json, socket, sys
with socket.socket(int(sys.argv[1]), socket.SOCK_STREAM) as connection:
    connection.settimeout(2)
    result = connection.connect_ex((sys.argv[2], int(sys.argv[3])))
print(json.dumps({'errno': result}))
'''

# The local driver must remain reachable under the same profile. This server
# sends no data and listens only on loopback for the duration of the control.
with socket.socket() as listener:
    listener.bind(('127.0.0.1', 0))
    listener.listen()
    result = subprocess.run(
        [*runner, sys.executable, '-c', control, str(socket.AF_INET),
         '127.0.0.1', str(listener.getsockname()[1])],
        capture_output=True, text=True, timeout=10,
    )
    if result.returncode != 0 or json.loads(result.stdout) != {'errno': 0}:
        raise SystemExit('Loopback positive control failed.')

# Documentation-only addresses need no external service or credentials. Require
# an OS permission denial, not a timeout or an unreachable-network error.
for family, destination in (
    (socket.AF_INET, '192.0.2.1'),
    (socket.AF_INET6, '2001:db8::1'),
):
    result = subprocess.run(
        [*runner, sys.executable, '-c', control, str(family), destination, '443'],
        capture_output=True, text=True, timeout=10,
    )
    if result.returncode != 0 or json.loads(result.stdout) != {'errno': errno.EPERM}:
        raise SystemExit('Outbound network denial control failed.')

print('Network controls passed: loopback allowed; external IPv4/IPv6 denied.', flush=True)
result = subprocess.run([*runner, 'bun', 'run', 'probe:native'], timeout=90)
raise SystemExit(result.returncode)
PY
