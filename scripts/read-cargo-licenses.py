"""Read cached registry declarations without emitting machine-local paths."""
import json
import hashlib
import os
from pathlib import Path
import tomllib
import tarfile

registry_root = Path(os.environ.get('CARGO_HOME', str(Path.home() / '.cargo'))) / 'registry' / 'src'
entries = []
for manifest in sorted(registry_root.glob('*/*/Cargo.toml')):
    package = tomllib.loads(manifest.read_text())['package']
    archive = registry_root.parent / 'cache' / manifest.parent.parent.name / (manifest.parent.name + '.crate')
    if archive.is_file():
        checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
        with tarfile.open(archive, 'r:gz') as source:
            member = source.getmember(manifest.parent.name + '/Cargo.toml')
            if not member.isfile() or member.size > 1024 * 1024:
                raise SystemExit('Invalid cached package manifest')
            package_file = source.extractfile(member)
            if package_file is None:
                raise SystemExit('Missing cached package manifest')
            package = tomllib.loads(package_file.read().decode())['package']
        if isinstance(package.get('license'), str):
            entries.append({'name': package['name'], 'version': package['version'], 'declaredLicense': package['license'], 'checksum': checksum})
print(json.dumps(entries))
