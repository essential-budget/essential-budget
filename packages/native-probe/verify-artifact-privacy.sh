#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - <<'PY'
from pathlib import Path
import re

resource_root = Path('packages/native-probe/src-tauri/resources/postgres')
roots = [resource_root]
for mode in ('debug', 'release'):
    roots.append(Path(f'packages/native-probe/src-tauri/target/{mode}/bundle/macos/Essential Budget Native Probe.app'))
private_prefixes = {str(Path.home()).encode(), str(Path.cwd()).encode()}
private_pattern = re.compile(rb'(?:/Users/|/home/|[A-Za-z]:\\Users\\)[^\s\x00/\\]+[/\\]')
count = 0
for root in roots:
    if not root.is_dir():
        raise SystemExit('A required native artifact is absent.')
    for path in root.rglob('*'):
        if not path.is_file():
            continue
        content = path.read_bytes()
        if any(prefix in content for prefix in private_prefixes) or private_pattern.search(content):
            raise SystemExit('A native artifact contains a machine-local path; no path printed.')
        count += 1
print(f'Artifact path-privacy check passed for {count} files across resources and both app bundles.')
PY
