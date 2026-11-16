# Synthetic local Auth compatibility probe. No production reset implementation.
import base64
import hashlib
import hmac
import json
import pathlib
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
ROOT = pathlib.Path(__file__).resolve().parents[3] / '.local' / 'instance-member-reset-auth-runtime'
TOKEN = str(uuid.uuid4())
ROOT = ROOT / TOKEN
ROOT.mkdir(parents=True, exist_ok=False)
sys.excepthook = lambda kind, error, traceback: print('Auth reset probe failed: ' + kind.__name__, file=sys.stderr)
LABEL = 'org.essential-budget.auth-reset-probe'
PG = 'postgres@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826'
AUTH = 'supabase/gotrue@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b'
network = 'eb-auth-reset-' + TOKEN
containers = []
records = []
succeeded = False

def docker(*args, input=None):
    return subprocess.run(['docker', '--host', 'unix:///var/run/docker.sock', *args], input=input, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=True).stdout.strip()

def owned(cid, image):
    item = json.loads(docker('inspect', cid))[0]
    if not (item['Id'] == cid and item['Config']['Labels'][LABEL] == TOKEN):
        raise RuntimeError('Disposable probe identity/policy mismatch')
    if not (item['Config']['Image'] == image and (not item['HostConfig']['Privileged'])):
        raise RuntimeError('Disposable probe identity/policy mismatch')
    if not (not item['Mounts'] and item['HostConfig']['NetworkMode'] == network):
        raise RuntimeError('Disposable probe identity/policy mismatch')
    if image == PG:
        if item['HostConfig']['PortBindings']:
            raise RuntimeError('Disposable probe identity/policy mismatch')
        if item['HostConfig']['Tmpfs'] != {'/var/lib/postgresql/data': 'rw,noexec,nosuid,size=256m'}:
            raise RuntimeError('Disposable probe identity/policy mismatch')
    else:
        if item['HostConfig']['PortBindings'] != {'9999/tcp': [{'HostIp': '127.0.0.1', 'HostPort': ''}]}:
            raise RuntimeError('Disposable probe identity/policy mismatch')
        if item['HostConfig']['Binds']:
            raise RuntimeError('Disposable probe identity/policy mismatch')
    return item

def sql(value):
    owned(pg, PG)
    return docker('exec', '-i', pg, 'psql', '-U', 'eb_test', '-d', 'eb_auth_reset_probe', '-XAt', '-v', 'ON_ERROR_STOP=1', input=value)

def record(name, condition):
    if not condition:
        raise RuntimeError(name)
    records.append(name)
    print(name, flush=True)

def request(method, path, body=None, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request(origin + path, data=None if body is None else json.dumps(body).encode(), headers=headers, method=method)

    class RefuseRedirect(urllib.request.HTTPRedirectHandler):

        def redirect_request(self, *args, **kwargs):
            raise RuntimeError('Probe redirect refused')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), RefuseRedirect())
    try:
        with opener.open(req, timeout=1 if path == '/health' else 10) as response:
            return (response.status, json.load(response))
    except urllib.error.HTTPError as error:
        return (error.code, json.load(error))

def sign_in(password):
    return request('POST', '/token?grant_type=password', {'email': 'member@example.test', 'password': password})

def admin_update(body):
    return request('PUT', '/admin/users/' + user_id, body, admin)

def session_count():
    return int(sql('SELECT count(*) FROM auth.sessions;'))
try:
    docker('network', 'create', '--label', LABEL + '=' + TOKEN, network)
    pg = docker('run', '-d', '--pull=never', '--label', LABEL + '=' + TOKEN, '--network', network, '--network-alias', 'database', '--tmpfs', '/var/lib/postgresql/data:rw,noexec,nosuid,size=256m', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=eb_auth_reset_probe', '-e', 'POSTGRES_USER=eb_test', PG)
    containers.append((pg, PG))
    for attempt in range(80):
        if docker('exec', pg, 'cat', '/proc/1/comm') == 'postgres':
            break
        time.sleep(0.25)
    sql("CREATE ROLE postgres; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; ALTER ROLE eb_test IN DATABASE eb_auth_reset_probe SET search_path=auth,public; CREATE SCHEMA auth AUTHORIZATION eb_test; CREATE SCHEMA eb_test_guard; CREATE TABLE eb_test_guard.identity(token uuid PRIMARY KEY); INSERT INTO eb_test_guard.identity VALUES ('" + TOKEN + "');")
    secret = secrets.token_hex(32)
    environment = {
        'GOTRUE_API_HOST': '0.0.0.0',
        'GOTRUE_API_PORT': '9999',
        'API_EXTERNAL_URL': 'http://127.0.0.1:9999',
        'GOTRUE_DB_DRIVER': 'postgres',
        'DATABASE_URL': 'postgres://eb_test@database:5432/eb_auth_reset_probe?sslmode=disable',
        'GOTRUE_DB_DATABASE_URL': 'postgres://eb_test@database:5432/eb_auth_reset_probe?sslmode=disable',
        'GOTRUE_SITE_URL': 'http://127.0.0.1:9999',
        'GOTRUE_JWT_SECRET': secret,
        'GOTRUE_JWT_EXP': '3600',
        'GOTRUE_JWT_AUD': 'authenticated',
        'GOTRUE_JWT_ADMIN_ROLES': 'service_role',
        'GOTRUE_DISABLE_SIGNUP': 'true',
        'GOTRUE_EXTERNAL_EMAIL_ENABLED': 'true',
        'GOTRUE_MAILER_AUTOCONFIRM': 'true',
        'GOTRUE_RATE_LIMIT_EMAIL_SENT': '1000',
        'GOTRUE_RATE_LIMIT_TOKEN_REFRESH': '1000',
        'GOTRUE_RATE_LIMIT_SIGN_IN_SIGN_UP': '1000',
        'GOTRUE_LOG_LEVEL': 'error',
    }
    args = ['run', '-d', '--pull=never', '--label', LABEL + '=' + TOKEN, '--network', network, '-p', '127.0.0.1::9999']
    for key, value in environment.items():
        args += ['-e', key + '=' + value]
    auth = docker(*args, AUTH)
    containers.append((auth, AUTH))
    for attempt in range(40):
        inspection = owned(auth, AUTH)
        ports = inspection['NetworkSettings']['Ports'].get('9999/tcp')
        if ports:
            break
        if not inspection['State']['Running']:
            raise RuntimeError('Auth exited before port readiness')
        time.sleep(0.1)
    else:
        raise RuntimeError('Auth port readiness failed')
    port = ports[0]['HostPort']
    origin = 'http://127.0.0.1:' + port
    for attempt in range(80):
        try:
            status, health = request('GET', '/health')
            if status == 200:
                break
        except (OSError, ValueError):
            pass
        time.sleep(0.25)
    else:
        raise RuntimeError('Auth readiness failed')
    record('bound Auth runtime healthy', health.get('version') == 'v2.197.0')

    def b64(data):
        return base64.urlsafe_b64encode(data).rstrip(b'=')
    content = b64(b'{"alg":"HS256","typ":"JWT"}') + b'.' + b64(json.dumps({'role': 'service_role', 'exp': int(time.time()) + 3600}).encode())
    admin = (content + b'.' + b64(hmac.new(secret.encode(), content, hashlib.sha256).digest())).decode()
    passwords = [secrets.token_urlsafe(25) for _ in range(6)]
    status, user = request('POST', '/admin/users', {'email': 'member@example.test', 'password': passwords[0], 'email_confirm': True}, admin)
    record('confirmed no-email account created', status == 200)
    user_id = user['id']
    status, first = sign_in(passwords[0])
    status2, second = sign_in(passwords[0])
    record('two real password sessions created', status == status2 == 200 and session_count() == 2)
    status, _ = request('PUT', '/user', {'password': passwords[1]}, first['access_token'])
    record('self password update preserves current session only', status == 200 and session_count() == 1)
    status, _ = request('PUT', '/user', {'app_metadata': {'reset_probe': 'forged'}}, first['access_token'])
    record('ordinary user cannot set protected metadata', status == 403)
    status, _ = admin_update({'password': passwords[2], 'app_metadata': {'reset_probe': 'accepted'}})
    record('admin password update retires all current sessions', status == 200 and session_count() == 0)
    status, _ = request('POST', '/token?grant_type=refresh_token', {'refresh_token': first['refresh_token']})
    record('retired refresh token refused', status == 400)
    status, _ = sign_in(passwords[1])
    record('prior password refused after admin change', status == 400)
    status, fresh = sign_in(passwords[2])
    record('replacement password signs in', status == 200 and session_count() == 1)
    sql("""
CREATE TABLE eb_test_guard.expected (user_id uuid PRIMARY KEY, hash text, request_id text, consumed boolean DEFAULT false);
INSERT INTO eb_test_guard.expected SELECT id, encrypted_password, 'original', false FROM auth.users;
CREATE FUNCTION eb_test_guard.check_password() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE marker text; expected eb_test_guard.expected%ROWTYPE;
BEGIN
  SELECT raw_app_meta_data->>'reset_probe' INTO marker FROM auth.users WHERE id=NEW.id;
  IF marker IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO STRICT expected FROM eb_test_guard.expected WHERE user_id=NEW.id FOR UPDATE;
  IF marker IS DISTINCT FROM expected.request_id OR expected.consumed OR OLD.encrypted_password IS DISTINCT FROM expected.hash THEN RAISE EXCEPTION 'synthetic reset guard refused'; END IF;
  UPDATE eb_test_guard.expected SET consumed=true WHERE user_id=NEW.id;
  UPDATE auth.users SET raw_app_meta_data=raw_app_meta_data-'reset_probe' WHERE id=NEW.id;
  RETURN NULL;
END $$;
UPDATE auth.users SET raw_app_meta_data=raw_app_meta_data-'reset_probe';
CREATE CONSTRAINT TRIGGER synthetic_password_commit AFTER UPDATE OF encrypted_password ON auth.users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password) EXECUTE FUNCTION eb_test_guard.check_password();
""")
    before = sql('SELECT encrypted_password FROM auth.users;')
    status, _ = admin_update({'password': passwords[3], 'app_metadata': {'reset_probe': 'rejected'}})
    record('deferred rejection rolls password and session deletion back', status == 500 and session_count() == 1 and (before == sql('SELECT encrypted_password FROM auth.users;')))
    status, _ = admin_update({'password': passwords[3], 'app_metadata': {'reset_probe': 'original'}})
    record('deferred guard observes same-transaction metadata and consumes original', status == 200 and session_count() == 0 and (sql('SELECT consumed FROM eb_test_guard.expected;') == 't'))
    record('protected marker removed at commit', sql("SELECT raw_app_meta_data ? 'reset_probe' FROM auth.users;") == 'f')
    status, _ = sign_in(passwords[3])
    record('committed guarded password signs in', status == 200)
    before = sql('SELECT encrypted_password FROM auth.users;')
    status, _ = admin_update({'password': passwords[4], 'app_metadata': {'reset_probe': 'original'}})
    record('replayed original cannot change password or retire replacement session', status == 500 and session_count() == 1 and (before == sql('SELECT encrypted_password FROM auth.users;')))
    sql("UPDATE eb_test_guard.expected SET hash=(SELECT encrypted_password FROM auth.users), request_id='stale', consumed=false;")
    status, current = sign_in(passwords[3])
    status, _ = request('PUT', '/user', {'password': passwords[5]}, current['access_token'])
    record('ordinary self change succeeds after guarded reset', status == 200 and session_count() == 1)
    before = sql('SELECT encrypted_password FROM auth.users;')
    status, _ = admin_update({'password': passwords[4], 'app_metadata': {'reset_probe': 'stale'}})
    record('old reset cannot overwrite subsequent self password change', status == 500 and session_count() == 1 and (before == sql('SELECT encrypted_password FROM auth.users;')))
    succeeded = True
finally:
    for cid, image in reversed(containers):
        owned(cid, image)
        docker('rm', '-f', cid)
    net = json.loads(docker('network', 'inspect', network))[0]
    if not (net['Labels'][LABEL] == TOKEN and (not net['Containers']) and (not net['Internal'])):
        raise RuntimeError('Disposable probe identity/policy mismatch')
    docker('network', 'rm', network)
    record('owned containers and dedicated network removed', not docker('ps', '-aq', '--filter', 'label=' + LABEL + '=' + TOKEN) and (not docker('network', 'ls', '-q', '--filter', 'label=' + LABEL + '=' + TOKEN)))
    (ROOT / 'runtime-result.json').write_text(json.dumps({'succeeded': succeeded, 'passed': records, 'auth_image': AUTH, 'postgres_image': PG}, indent=2) + '\n')
