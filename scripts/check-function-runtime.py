"""Execute complete built function artifacts locally with synthetic, isolated configuration."""
from pathlib import Path
import hashlib
import http.client
import json
import os
import selectors
import subprocess
import time

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / '.local/provisioning-function-runtime'
OUTPUT.mkdir(parents=True, exist_ok=True)
ARTIFACTS = ROOT / 'packages/platform/edge/dist'
binding = json.loads((ARTIFACTS / 'function-runtime.json').read_text())
manifest = json.loads((ARTIFACTS / 'function-artifacts.json').read_text())
assert binding['manifest'] == manifest
project = 'abcdefghijklmnopqrst'
function_id = '00000000-0000-4000-8000-000000000001'
nonce = '00000000-0000-4000-8000-000000000002'
secret = 'sb_secret_' + 'a' * 32
catalog = {
    'images': 'eb-images', 'image-cleanup': 'eb-image-cleanup', 'job-dispatch': 'eb-job-dispatch',
    'backup-download': 'eb-backup-download', 'restore-image': 'eb-restore-image',
    'instance-admission': 'instance-admission', 'instance-invitation-email': 'instance-invitation-email',
    'instance-email-configuration': 'instance-email-configuration', 'instance-member-reset': 'instance-member-reset',
    'instance-owner-recovery': 'instance-owner-recovery',
}
assert {item['service'] for item in manifest['functions']} == set(catalog)
checks = []

def invoke(port, path, key):
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
    try:
        headers = {'x-eb-runtime-nonce': nonce}
        if key is not None:
            headers['apikey'] = key
        connection.request('GET', path, headers=headers)
        response = connection.getresponse()
        body = response.read(16385)
        assert len(body) <= 16384
        return response.status, dict(response.getheaders()), body
    finally:
        connection.close()

def execute(service, scenario):
    artifact = ARTIFACTS / (service + '.js')
    env = {
        'PATH': os.environ.get('PATH', ''),
        'DENO_DIR': str(OUTPUT / 'deno-cache'),
        'SUPABASE_URL': 'https://' + project + '.supabase.co',
        'SUPABASE_PUBLISHABLE_KEYS': json.dumps({'default': 'sb_publishable_' + 'b' * 32}),
        'SUPABASE_SECRET_KEYS': json.dumps({'default': secret}),
        'DENO_DEPLOYMENT_ID': project + '_' + function_id + '_3',
    }
    if scenario == 'missing deployment':
        del env['DENO_DEPLOYMENT_ID']
    elif scenario == 'failed initialization':
        env['SUPABASE_URL'] = 'invalid'
    elif scenario == 'missing probe key':
        del env['SUPABASE_SECRET_KEYS']
    command = ['deno', 'run', '--no-config', '--no-lock', '--node-modules-dir=none',
               '--allow-env', '--allow-read=' + str(OUTPUT / 'deno-cache') + ',' + str(ARTIFACTS),
               '--allow-net=127.0.0.1', str(ROOT / 'scripts/tests/fixtures/hosted-function-runtime-deno.mjs'), artifact.as_uri()]
    stderr_path = OUTPUT / ('deno-' + service + '-' + scenario.replace(' ', '-') + '.log')
    with stderr_path.open('wb') as errors:
        process = subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=errors, text=True)
        selector = selectors.DefaultSelector()
        try:
            assert process.stdout is not None
            selector.register(process.stdout, selectors.EVENT_READ)
            deadline = time.monotonic() + 60
            port = None
            while port is None:
                if time.monotonic() >= deadline or process.poll() is not None:
                    raise RuntimeError('Function startup failed: ' + service + ' / ' + scenario)
                for key, _ in selector.select(timeout=0.25):
                    line = key.fileobj.readline()
                    try:
                        data = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(data, dict) and isinstance(data.get('runtimePort'), int):
                        port = data['runtimePort']
            path = '/functions/v1/' + catalog[service] + '/__eb_runtime'
            status, raw_headers, body = invoke(port, path, secret)
            headers = {name.lower(): value for name, value in raw_headers.items()}
            if scenario == 'initialized':
                assert status == 200, (service, scenario, status, body)
                assert json.loads(body) == {'format': 1, 'service': service, 'fingerprint': binding['fingerprint'],
                                          'projectReference': project, 'functionId': function_id, 'version': 3, 'nonce': nonce}
                assert headers.get('cache-control') == 'no-store'
                assert 'access-control-allow-origin' not in headers
                for key in [None, 'sb_publishable_' + 'b' * 32, 'sb_secret_' + 'c' * 32]:
                    denied, _, private = invoke(port, path, key)
                    assert denied == 401 and function_id.encode() not in private, (service, denied)
            else:
                assert status == 503 and function_id.encode() not in body, (service, scenario, status, body)
            if scenario != 'failed initialization':
                ordinary, _, _ = invoke(port, '/functions/v1/' + catalog[service], None)
                assert ordinary == 405, (service, 'ordinary route', ordinary)
            checks.append({'service': service, 'scenario': scenario, 'passed': True, 'responseHeaderNames': list(raw_headers)})
            print('Passed executing function:', service, '/', scenario, flush=True)
        finally:
            selector.close()
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            if process.stdout:
                process.stdout.close()

for item in manifest['functions']:
    data = (ARTIFACTS / (item['service'] + '.js')).read_bytes()
    assert hashlib.sha256(data).hexdigest() == item['sha256'] and len(data) == item['byteSize']
    execute(item['service'], 'initialized')
    execute(item['service'], 'missing deployment')
    execute(item['service'], 'failed initialization')
execute('instance-owner-recovery', 'missing probe key')
report = {'runtime': subprocess.check_output(['deno', '--version'], text=True).splitlines(),
          'fingerprint': binding['fingerprint'], 'cases': checks, 'manifest': manifest,
          'scope': 'Local Deno execution of built artifacts; no hosted gateway, managed environment or business-operation acceptance'}
(OUTPUT / 'runtime-execution.json').write_text(json.dumps(report, indent=2) + '\n')
print('Verified 31 executing function scenarios across all 10 services')
