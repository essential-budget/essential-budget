#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - "${1:-packages/native-probe/src-tauri/resources/postgres}" <<'PY'
import pathlib,re,subprocess,sys
root=pathlib.Path(sys.argv[1])
expected=set(pathlib.Path('packages/native-probe/postgres.macos.files').read_text().splitlines())
files=[p for directory in ('bin','lib') for p in root.joinpath(directory).rglob('*') if p.is_file()]
if {p.relative_to(root).as_posix() for p in files}!=expected or any(p.is_symlink() for p in files):
    raise SystemExit('Unexpected native resource inventory')
allowed_loads={'/usr/lib/libSystem.B.dylib','/usr/lib/libz.1.dylib','@rpath/libpq.5.dylib'}
for path in files:
    headers=subprocess.check_output(['otool','-l',str(path)],text=True)
    floor=re.search(r'\bminos ([0-9.]+)',headers)
    if floor is None or tuple(map(int,floor.group(1).split('.')))>(13,0):
        raise SystemExit('Unsupported macOS deployment target: '+path.name)
    dependencies=subprocess.check_output(['otool','-L',str(path)],text=True).splitlines()[1:]
    if not all(item.strip().split(' (',1)[0] in allowed_loads for item in dependencies):
        raise SystemExit('Unexpected native dependency: '+path.name)
    expected_rpath='@loader_path/..' if path.parent.name=='postgresql' else '@loader_path/../lib'
    rpaths=re.findall(r'\bpath (.+?) \(offset',headers)
    if rpaths!=[expected_rpath]:
        raise SystemExit('Unexpected native resource search path: '+path.name)
    subprocess.run(['codesign','--verify','--strict',str(path)],check=True,capture_output=True)
print('All 39 native database files passed inventory, dependency, search-path, macOS target, and signature checks.')
PY
