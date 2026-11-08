#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - "${1:-packages/native-probe/src-tauri/resources/postgres}" <<'PY'
from pathlib import Path
import re
import platform
import subprocess
import sys

root = Path(sys.argv[1])
expected = set(Path('packages/native-probe/postgres.linux.files').read_text().splitlines())
files = [p for directory in ('bin', 'lib') for p in root.joinpath(directory).rglob('*') if p.is_file()]
if len(expected) != 39 or {p.relative_to(root).as_posix() for p in files} != expected or any(p.is_symlink() for p in files):
    raise SystemExit('Unexpected Linux database resource inventory.')
architectures = {
    'aarch64': (r'AArch64', 'ld-linux-aarch64.so.1'),
    'x86_64': (r'Advanced Micro Devices X86-64', 'ld-linux-x86-64.so.2'),
}
if platform.machine() not in architectures:
    raise SystemExit('Unsupported Linux host architecture.')
machine, loader = architectures[platform.machine()]
# Older supported glibc builds keep threading, dynamic loading, and realtime
# in separate system DSOs. These names remain explicit; unknown loads fail.
allowed = {loader, 'libc.so.6', 'libm.so.6', 'libpq.so.5', 'libz.so.1',
    'libpthread.so.0', 'libdl.so.2', 'librt.so.1'}
for path in files:
    headers = subprocess.check_output(['readelf', '--file-header', str(path)], text=True)
    if not re.search(r'Machine:\s+' + machine + r'\b', headers):
        raise SystemExit('Unexpected Linux database architecture.')
    loads = set(subprocess.check_output(['patchelf', '--print-needed', str(path)], text=True).splitlines())
    if not loads.issubset(allowed):
        raise SystemExit('Unexpected Linux database dependency.')
    rpath = subprocess.check_output(['patchelf', '--print-rpath', str(path)], text=True).strip()
    expected_rpath = '$ORIGIN/..' if path.parent.name == 'postgresql' else '$ORIGIN/../lib'
    if rpath != expected_rpath:
        raise SystemExit('Unexpected Linux database library search path.')
    info = subprocess.check_output(['readelf', '--version-info', str(path)], text=True)
    versions = [tuple(map(int, v.split('.'))) for v in re.findall(r'Name: GLIBC_([0-9.]+)', info)]
    if (versions and max(versions) > (2, 34)) or 'GLIBC_PRIVATE' in info:
        raise SystemExit('Linux database exceeds the declared direct glibc floor.')
print('All 39 Linux database resources passed inventory, architecture, dependency, search-path, and direct glibc-floor checks.')
PY
