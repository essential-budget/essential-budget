"""Cold/warm/output restoration and source/configuration invalidation proof."""
from pathlib import Path
import json
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
state = root / '.local' / 'foundation'
state.mkdir(parents=True, exist_ok=True)
cache = Path(tempfile.mkdtemp(prefix='task-cache-', dir=state))
source = root / 'packages/core/src/runtime.ts'
config = root / 'tsconfig.json'
original_source, original_config = source.read_bytes(), config.read_bytes()
version = (root / 'apps/web/version.json').read_bytes()


def build(label, expected):
    summaries = set((root / '.turbo/runs').glob('*.json'))
    result = subprocess.run(['bun', 'x', '--no-install', 'turbo', 'run', 'build', 'build:image-services', '--cache=local:rw', '--cache-dir=' + str(cache), '--summarize'], cwd=root, capture_output=True, text=True, timeout=180)
    (state / (label + '.log')).write_text(result.stdout + result.stderr)
    assert result.returncode == 0, 'Build failed: ' + label
    new = set((root / '.turbo/runs').glob('*.json')) - summaries
    assert len(new) == 1, 'Expected one new run summary'
    tasks = json.loads(next(iter(new)).read_text())['tasks']
    assert len(tasks) == 5, 'All five build tasks must participate'
    assert all(task['cache']['status'] == expected for task in tasks), 'Unexpected cache state: ' + label
    assert (root / 'apps/web/dist/index.html').is_file(), 'Cached web output not restored'
    assert all((root / 'packages/platform/edge/dist' / name).is_file() for name in ('images.js', 'image-cleanup.js')), 'Hosted outputs not restored'
    (state / (label + '-receipt.json')).write_text(json.dumps({t['taskId']: {'hash': t['hash'], 'cache': t['cache']['status']} for t in tasks}, indent=2) + '\n')
    print(label, expected, 'for all five build tasks', flush=True)


try:
    build('cold', 'MISS')
    shutil.rmtree(root / 'apps/web/dist')
    shutil.rmtree(root / 'packages/platform/edge/dist')
    build('warm-restored', 'HIT')
    source.write_bytes(original_source + b'\n// Temporary source invalidation control.\n')
    build('shared-source-change', 'MISS')
    source.write_bytes(original_source)
    config.write_bytes(original_config + b'\n')
    build('shared-config-change', 'MISS')
finally:
    source.write_bytes(original_source)
    config.write_bytes(original_config)
    shutil.rmtree(cache)
assert (root / 'apps/web/version.json').read_bytes() == version, 'Cache tasks changed the frontend version'
# Restore outputs for the unchanged source after the temporary invalidation runs.
result = subprocess.run(['bun', 'x', '--no-install', 'turbo', 'run', 'build', 'build:image-services', '--cache=local:rw'], cwd=root, capture_output=True, text=True, timeout=180)
(state / 'restored-build.log').write_text(result.stdout + result.stderr)
assert result.returncode == 0, 'Restored build failed'
print('Cache controls passed; original source/configuration restored, version unchanged')
