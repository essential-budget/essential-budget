"""Exercise real hygiene/license rejection commands and restore owned changes."""
import hashlib
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
logs = root / '.local' / 'hygiene' / 'controls'
logs.mkdir(parents=True, exist_ok=True)
originals = {}


def replace(name, content):
    path = root / name
    if name not in originals:
        originals[name] = path.read_bytes() if path.exists() else None
    path.write_bytes(content if isinstance(content, bytes) else content.encode())


def restore():
    for name, content in originals.items():
        path = root / name
        if content is None:
            path.unlink(missing_ok=True)
        else:
            path.write_bytes(content)
    originals.clear()


def reject(label, script, marker, arguments=()):
    result = subprocess.run(['bun', script, *arguments], cwd=root, capture_output=True, text=True, timeout=60)
    output = result.stdout + result.stderr
    (logs / (label + '.log')).write_text(output)
    assert result.returncode != 0 and marker in output, 'Missing expected rejection: ' + label
    print('Negative control rejected:', label, flush=True)


fixture = 'apps/web/src/hygiene-control.ts'
assert not (root / fixture).exists(), 'Control refuses to replace existing source'
try:
    examples = [
        ('credential', 'sb_secret_' + 'S' * 30, 'credential-token'),
        ('machine-path', '/'.join(['', 'Users', 'synthetic', 'file']), 'local-machine-path'),
        ('retired-feature', '_'.join(['usage', 'credits']), 'retired-feature'),
        ('provenance', ' '.join(['Generated', 'by an', 'assistant']), 'development-provenance'),
        ('account-url', 'https://github.com/' + 'synthetic-person/synthetic', 'github-account-url'),
    ]
    for label, value, marker in examples:
        replace(fixture, '// ' + value + '\n')
        reject(label, 'scripts/check-hygiene.ts', marker)
        restore()
    artifact = 'packages/platform/edge/dist/hygiene-control.js'
    assert (root / artifact).parent.is_dir(), 'Build the hosted text artifacts before this control'
    assert not (root / artifact).exists(), 'Control refuses to replace an existing artifact'
    replace(artifact, '// ' + 'sb_secret_' + 'S' * 30 + '\n')
    reject('hosted-artifact-credential', 'scripts/check-hygiene.ts', 'credential-token', ('packages/platform/edge/dist',))
    restore()
    policy = json.loads((root / 'hygiene-policy.json').read_text())
    public_logo = 'apps/web/dist/logo.png'
    assert (root / public_logo).is_file(), 'Build the reviewed public logo before this control'
    replace(public_logo, (root / public_logo).read_bytes() + b'\0synthetic-metadata')
    reject('changed-public-binary', 'scripts/check-hygiene.ts', 'Binary artifact requires', ('apps/web/dist',))
    restore()
    unreviewed_logo = 'apps/web/dist/unreviewed.png'
    assert not (root / unreviewed_logo).exists(), 'Refuse to replace an existing artifact'
    replace(unreviewed_logo, (root / public_logo).read_bytes())
    reject('unreviewed-binary-destination', 'scripts/check-hygiene.ts', 'Binary artifact requires', ('apps/web/dist',))
    restore()
    policy['brandingFingerprints'].append(hashlib.sha256(b'syntheticretiredbrand').hexdigest())
    replace('hygiene-policy.json', json.dumps(policy))
    replace(fixture, '// synthetic retired brand\n')
    reject('branding', 'scripts/check-hygiene.ts', 'retired-branding')
    restore()
    for field, value, marker in [('name', 'foreign-product', 'package-identity'), ('private', False, 'package-metadata')]:
        package = json.loads((root / 'package.json').read_text())
        package[field] = value
        replace('package.json', json.dumps(package))
        reject('package-' + field, 'scripts/check-hygiene.ts', marker)
        restore()
    package = json.loads((root / 'apps/web/package.json').read_text())
    package['dependencies']['pl' + 'aid'] = '1.0.0'
    replace('apps/web/package.json', json.dumps(package))
    reject('retired-dependency', 'scripts/check-hygiene.ts', 'retired-dependency')
    restore()
    policy = json.loads((root / 'hygiene-policy.json').read_text())
    policy['exceptions'].append({'rule': 'private-key', 'path': fixture, 'lineSha256': '0' * 64, 'reason': 'Synthetic stale exception rejection control'})
    replace('hygiene-policy.json', json.dumps(policy))
    reject('stale-exception', 'scripts/check-hygiene.ts', 'stale-exception')
    restore()
    replace(fixture, b'\0synthetic')
    reject('unreviewed-binary', 'scripts/check-hygiene.ts', 'exact artifact review receipt')
    restore()
    replace(fixture, b'\xffsynthetic')
    reject('invalid-utf8', 'scripts/check-hygiene.ts', 'exact artifact review receipt')
    restore()
    path = root / fixture
    originals[fixture] = None
    path.symlink_to(root / 'package.json')
    reject('source-symlink', 'scripts/check-hygiene.ts', 'Source symlinks require explicit review')
    restore()
    for label, mutate, marker in [
        ('missing-license', lambda data: data['entries'].pop(), 'missing:'),
        ('changed-integrity', lambda data: data['entries'][0].update(integrity='changed'), 'integrity:'),
        ('unknown-license', lambda data: data['entries'][0].update(declaredLicense='UNKNOWN'), 'review:'),
    ]:
        inventory = json.loads((root / 'third-party-licenses.json').read_text())
        mutate(inventory)
        replace('third-party-licenses.json', json.dumps(inventory))
        reject(label, 'scripts/check-licenses.ts', marker)
        restore()
finally:
    restore()
print('All nineteen hygiene/license rejection controls passed')
