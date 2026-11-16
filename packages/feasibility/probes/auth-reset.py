# Synthetic local Auth compatibility probe. No production reset implementation.
import argparse
from concurrent.futures import ThreadPoolExecutor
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
parser = argparse.ArgumentParser()
parser.add_argument('--race', choices=['sign-in', 'self-update', 'refresh', 're-encryption', 'original-refusal'])
parser.add_argument('--runtime', choices=['stable', 'candidate'], default='stable')
parser.add_argument('--sign-in-boundary', choices=['audit', 'password-hook'])
parser.add_argument('--self-update-fence', choices=['audit-session', 'statement-session'])
parser.add_argument('--self-update-order', choices=['reset-first', 'self-first'])
parser.add_argument('--disable-database-audit', action='store_true')
parser.add_argument('--refusal-order', choices=['refusal-first', 'commit-first'])
parser.add_argument('--fence-refresh-refusal', action='store_true')
parser.add_argument('--product-fence', action='store_true')
parser.add_argument('--product-authority', choices=['member', 'management'])
parser.add_argument('--product-race', choices=['sign-in','self-update','re-encryption','refresh','original-refusal'])
parser.add_argument('--product-order', choices=['reset-first','self-first','refusal-first','commit-first'])
options = parser.parse_args()
if options.product_authority and not options.product_fence:
    parser.error('An application grant authority requires the application fence.')
if options.product_race and not options.product_fence:
    parser.error('An application race requires the application fence.')
if options.product_order and not ((options.product_race == 'self-update' and options.product_order in ('reset-first','self-first')) or (options.product_race == 'original-refusal' and options.product_order in ('refusal-first','commit-first'))):
    parser.error('The application order must match its race.')
if options.product_race == 'refresh' and options.disable_database_audit:
    parser.error('The refresh diagnostic barrier requires database audit logging.')
if options.product_fence and (options.runtime != 'candidate' or options.race or options.self_update_fence):
    parser.error('The application-fence diagnostic requires the candidate runtime without a separate race/fence mode.')
if options.sign_in_boundary and options.race != 'sign-in':
    parser.error('A sign-in boundary requires the sign-in race.')
if options.disable_database_audit and not (options.product_fence or (options.self_update_fence and options.race in ('self-update', 're-encryption', 'original-refusal'))):
    parser.error('The audit-disabled diagnostic requires a session-fenced credential race.')
if options.self_update_order and options.race != 'self-update':
    parser.error('A self-update order requires the self-update race.')
if options.refusal_order and options.race != 'original-refusal':
    parser.error('A refusal order requires the original-refusal race.')
if options.fence_refresh_refusal and options.race != 'refresh':
    parser.error('Refresh refusal requires the refresh race.')
if (options.race == 'original-refusal' or options.fence_refresh_refusal) and options.self_update_fence != 'statement-session':
    parser.error('Original refusal requires the statement-session fence.')
SIGN_IN_BOUNDARY = None
if options.race == 'sign-in':
    SIGN_IN_BOUNDARY = options.sign_in_boundary or ('password-hook' if options.runtime == 'candidate' else 'audit')
    if options.runtime == 'candidate' and SIGN_IN_BOUNDARY == 'audit':
        parser.error('The candidate sign-in control requires the password hook before its credential row lock.')
ROOT = pathlib.Path(__file__).resolve().parents[3] / '.local' / 'instance-member-reset-auth-runtime'
TOKEN = str(uuid.uuid4())
ROOT = ROOT / TOKEN
ROOT.mkdir(parents=True, exist_ok=False)
sys.excepthook = lambda kind, error, traceback: print('Auth reset probe failed: ' + kind.__name__, file=sys.stderr)
LABEL = 'org.essential-budget.auth-reset-probe'
PG = 'postgres@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826'
AUTH = 'supabase/gotrue@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b'
AUTH_VERSION = 'v2.197.0'
if options.runtime == 'candidate':
    AUTH = 'supabase/gotrue@sha256:84c75626163ef1054322301eed4b53a79115ed91d9c58b68d8912e26ba885925'
    AUTH_VERSION = 'v2.198.0-rc.42'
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

def request(method, path, body=None, token=None, at=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request((at or origin) + path, data=None if body is None else json.dumps(body).encode(), headers=headers, method=method)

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

def start_auth(config):
    args = ['run', '-d', '--pull=never', '--label', LABEL + '=' + TOKEN, '--network', network, '-p', '127.0.0.1::9999']
    for key, value in config.items():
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
            status, health = request('GET', '/health', at=origin)
            if status == 200:
                break
        except (OSError, ValueError):
            pass
        time.sleep(0.25)
    else:
        raise RuntimeError('Auth readiness failed')
    return origin, health

def session_count():
    return int(sql('SELECT count(*) FROM auth.sessions;'))

def wait_for(query):
    for _ in range(100):
        if sql(query) == '1':
            return
        time.sleep(0.025)
    raise RuntimeError('Synthetic Auth concurrency barrier timed out')

def install_statement_session_fence():
    # Transaction-local observations are rows that must disappear before commit.
    # This prototype stores neither credential bytes nor caller-provided authority.
    sql("""
CREATE TABLE eb_test_guard.credential_statements (
  transaction_id bigint NOT NULL,user_id uuid NOT NULL,changes integer NOT NULL,logout_seen boolean NOT NULL,
  PRIMARY KEY(transaction_id,user_id)
);
CREATE FUNCTION eb_test_guard.observe_password_statement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO eb_test_guard.credential_statements VALUES(txid_current(),NEW.id,1,false)
    ON CONFLICT(transaction_id,user_id) DO UPDATE SET changes=eb_test_guard.credential_statements.changes+1;
  RETURN NULL;
END $$;
CREATE FUNCTION eb_test_guard.observe_logout_statement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE eb_test_guard.credential_statements SET logout_seen=true WHERE transaction_id=txid_current();
  RETURN NULL;
END $$;
CREATE FUNCTION eb_test_guard.check_statement_session(target_user uuid,marker text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pending eb_test_guard.credential_statements%ROWTYPE;session_deadline timestamptz;
BEGIN
  SELECT * INTO STRICT pending FROM eb_test_guard.credential_statements
    WHERE transaction_id=txid_current() AND user_id=target_user;
  IF pending.changes<>1 THEN RAISE EXCEPTION 'Synthetic credential statement count mismatch';END IF;
  IF marker IS NOT NULL THEN
    IF NOT pending.logout_seen OR EXISTS(SELECT 1 FROM auth.sessions WHERE user_id=target_user) THEN
      RAISE EXCEPTION 'Synthetic protected reset did not retire sessions';END IF;
  ELSIF pending.logout_seen THEN
    SELECT s.not_after INTO session_deadline FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
      WHERE s.user_id=target_user AND u.deleted_at IS NULL
        AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) FOR SHARE OF s;
    IF NOT FOUND OR (session_deadline IS NOT NULL AND session_deadline<=clock_timestamp()) THEN
      RAISE EXCEPTION 'Synthetic self password session retired';END IF;
  END IF;
  DELETE FROM eb_test_guard.credential_statements WHERE transaction_id=txid_current() AND user_id=target_user;
END $$;
CREATE TRIGGER synthetic_observe_password AFTER UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
  EXECUTE FUNCTION eb_test_guard.observe_password_statement();
CREATE TRIGGER synthetic_observe_logout AFTER DELETE ON auth.sessions
  FOR EACH STATEMENT EXECUTE FUNCTION eb_test_guard.observe_logout_statement();
REVOKE ALL ON eb_test_guard.credential_statements FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_test_guard.observe_password_statement(),eb_test_guard.observe_logout_statement(),
  eb_test_guard.check_statement_session(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
""")

def install_original_refusal():
    sql("""
CREATE FUNCTION eb_test_guard.refuse_original(original text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE attempt eb_test_guard.expected%ROWTYPE;
BEGIN
  UPDATE eb_test_guard.identity SET lock_revision=lock_revision+1;
  SELECT * INTO STRICT attempt FROM eb_test_guard.expected WHERE request_id=original FOR UPDATE;
  IF attempt.consumed THEN RETURN 'committed';END IF;
  IF NOT attempt.refused THEN
    UPDATE eb_test_guard.expected SET refused=true WHERE user_id=attempt.user_id;END IF;
  RETURN 'refused';
END $$;
REVOKE ALL ON FUNCTION eb_test_guard.refuse_original(text) FROM PUBLIC,anon,authenticated,service_role;
""")

def release_race_control(control):
    cancelled = sql("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND usename=current_user AND application_name='synthetic-auth-race-control' AND query LIKE 'SELECT pg_sleep(20)%' AND pg_cancel_backend(pid);")
    if cancelled != '1':
        raise RuntimeError('Synthetic Auth control cancellation mismatch')
    try:
        control.result()
    except subprocess.CalledProcessError:
        pass

def run_original_refusal(delayed_origin):
    # A refusal is a database transaction, never a classification of an HTTP error.
    order = options.refusal_order or 'refusal-first'
    with ThreadPoolExecutor(max_workers=3) as workers:
        control = workers.submit(sql, "SET application_name='synthetic-auth-race-control';SELECT pg_advisory_lock(90215);SELECT pg_sleep(20);")
        try:
            wait_for("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90215 AND granted;")
            reset = workers.submit(request, 'PUT', '/admin/users/' + user_id, {'password': passwords[4], 'app_metadata': {'reset_probe': 'raced'}}, admin, at=delayed_origin)
            wait_for("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90215 AND NOT granted;")
            record('original credential request reaches the controlled database boundary', True)
            if order == 'refusal-first':
                terminal = sql("SELECT eb_test_guard.refuse_original('raced');")
                record('durable original refusal commits before delayed credential write', terminal == 'refused' and session_count() == 1)
            else:
                refusal = workers.submit(sql, "\\set QUIET on\nSET application_name='synthetic-original-refusal';SELECT eb_test_guard.refuse_original('raced');")
                wait_for("SELECT count(*) FROM pg_stat_activity a WHERE application_name='synthetic-original-refusal' AND wait_event_type='Lock' AND EXISTS(SELECT 1 FROM pg_stat_activity b WHERE b.pid=ANY(pg_blocking_pids(a.pid)) AND b.application_name='synthetic-auth-delayed');")
                record('original refusal waits for the in-flight credential transaction', True)
        finally:
            release_race_control(control)
        reset_status, _ = reset.result()
    if order == 'commit-first':
        terminal = refusal.result()
        record('refusal observes already committed original', terminal == 'committed' and reset_status == 200)
    record('repeated original refusal preserves the terminal outcome', sql("SELECT eb_test_guard.refuse_original('raced');") == terminal)
    sql('DROP FUNCTION eb_test_guard.pause_delayed_request() CASCADE;')
    outcome = {
        'scenario': options.race, 'refusalOrder': order,
        'databaseAuditEnabled': not options.disable_database_audit,
        'selfUpdateFence': options.self_update_fence,
        'resetStatus': reset_status, 'originalState': terminal,
        'sessionsAfterRace': session_count(),
        'originalConsumed': sql('SELECT consumed FROM eb_test_guard.expected;') == 't',
        'originalRefused': sql('SELECT refused FROM eb_test_guard.expected;') == 't',
        'deadlocks': int(sql('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();')),
        'pendingCredentialStatements': int(sql('SELECT count(*) FROM eb_test_guard.credential_statements;')),
    }
    outcome['resetPasswordStatus'], _ = sign_in(passwords[4])
    outcome['oldPasswordStatus'], _ = sign_in(passwords[5])
    if order == 'refusal-first':
        safe = reset_status == 500 and terminal == 'refused' and outcome['originalRefused'] and not outcome['originalConsumed'] and outcome['sessionsAfterRace'] == 1 and outcome['resetPasswordStatus'] == 400 and outcome['oldPasswordStatus'] == 200
    else:
        safe = reset_status == 200 and terminal == 'committed' and outcome['originalConsumed'] and not outcome['originalRefused'] and outcome['sessionsAfterRace'] == 0 and outcome['resetPasswordStatus'] == 200 and outcome['oldPasswordStatus'] == 400
    safe = safe and outcome['pendingCredentialStatements'] == 0 and outcome['deadlocks'] == 0
    outcome['safetyExpectationPassed'] = safe
    (ROOT / 'race-outcome.json').write_text(json.dumps(outcome, indent=2) + '\n')
    record('durable original refusal and credential commit cannot both succeed', safe)

def run_race():
    # This is a deliberately small transaction-seam control, not the product schema.
    sql("""
ALTER TABLE eb_test_guard.identity ADD COLUMN lock_revision bigint NOT NULL DEFAULT 0;
CREATE FUNCTION eb_test_guard.lock_identity_statement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN UPDATE eb_test_guard.identity SET lock_revision=lock_revision+1;RETURN NULL;END $$;
CREATE TRIGGER synthetic_credential_lock BEFORE UPDATE OF encrypted_password ON auth.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_test_guard.lock_identity_statement();
CREATE TRIGGER synthetic_session_lock BEFORE INSERT OR UPDATE OR DELETE ON auth.sessions
  FOR EACH STATEMENT EXECUTE FUNCTION eb_test_guard.lock_identity_statement();
CREATE FUNCTION eb_test_guard.pause_delayed_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('application_name')='synthetic-auth-delayed' THEN
    PERFORM pg_advisory_xact_lock_shared(90215);
  END IF;
  RETURN NEW;
END $$;
UPDATE eb_test_guard.expected SET hash=(SELECT encrypted_password FROM auth.users),request_id='raced',consumed=false;
""")
    if options.race == 'original-refusal' or options.fence_refresh_refusal:
        install_original_refusal()
    if SIGN_IN_BOUNDARY == 'password-hook':
        # The normal continue decision precedes the candidate's credential row lock.
        # Commit an observation after the pause so a hook timeout cannot pass the race.
        sql("""
CREATE TABLE eb_test_guard.password_hook_observation (singleton boolean PRIMARY KEY CHECK(singleton),continued integer NOT NULL);
INSERT INTO eb_test_guard.password_hook_observation VALUES(true,0);
CREATE FUNCTION eb_test_guard.password_verification(event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF current_setting('application_name')<>'synthetic-auth-delayed'
    OR event->'valid' IS DISTINCT FROM 'true'::jsonb
    OR NOT EXISTS(SELECT 1 FROM eb_test_guard.expected WHERE user_id::text=event->>'user_id') THEN
    RAISE EXCEPTION 'Synthetic password hook input mismatch';END IF;
  PERFORM pg_advisory_xact_lock_shared(90215);
  UPDATE eb_test_guard.password_hook_observation SET continued=continued+1 WHERE singleton;
  RETURN jsonb_build_object('decision','continue');
END $$;
REVOKE ALL ON FUNCTION eb_test_guard.password_verification(jsonb) FROM PUBLIC;
""")
    elif options.race in ('sign-in', 'refresh'):
        sql("CREATE TRIGGER synthetic_request_barrier BEFORE INSERT ON auth.audit_log_entries FOR EACH ROW EXECUTE FUNCTION eb_test_guard.pause_delayed_request();")
    elif not (options.race == 'original-refusal' and options.refusal_order == 'commit-first'):
        # Alphabetical statement-trigger order pauses before the shared identity lock.
        sql("CREATE TRIGGER a_synthetic_request_barrier BEFORE UPDATE OF encrypted_password ON auth.users FOR EACH STATEMENT EXECUTE FUNCTION eb_test_guard.pause_delayed_request();")
    config = dict(environment)
    for name in ('DATABASE_URL', 'GOTRUE_DB_DATABASE_URL'):
        config[name] += '&application_name=synthetic-auth-delayed'
    if SIGN_IN_BOUNDARY == 'password-hook':
        config.update({
            'GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_ENABLED': 'true',
            'GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_URI': 'pg-functions://postgres/eb_test_guard/password_verification',
        })
    if options.race == 're-encryption':
        key = b64(secrets.token_bytes(32)).decode()
        config.update({
            'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPT': 'true',
            'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY_ID': 'synthetic',
            'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY': key,
            'GOTRUE_SECURITY_DB_ENCRYPTION_DECRYPTION_KEYS': 'synthetic:' + key,
        })
    delayed_origin, health = start_auth(config)
    record('second bound Auth runtime healthy', health.get('version') == AUTH_VERSION)
    if options.race == 'original-refusal':
        run_original_refusal(delayed_origin)
        return

    def delayed_request():
        if options.race == 'self-update':
            return request('PUT', '/user', {'password': passwords[0]}, current['access_token'], at=delayed_origin)
        if options.race == 'refresh':
            return request('POST', '/token?grant_type=refresh_token', {'refresh_token': current['refresh_token']}, at=delayed_origin)
        return request('POST', '/token?grant_type=password', {'email': 'member@example.test', 'password': passwords[5]}, at=delayed_origin)

    with ThreadPoolExecutor(max_workers=3) as workers:
        control = workers.submit(sql, "SET application_name='synthetic-auth-race-control';SELECT pg_advisory_lock(90215);SELECT pg_sleep(20);")
        try:
            wait_for("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90215 AND granted;")
            if options.self_update_order == 'self-first':
                # Prepare the reset on the paused service, then commit the self change on the other.
                reset = workers.submit(request, 'PUT', '/admin/users/' + user_id, {'password': passwords[4], 'app_metadata': {'reset_probe': 'raced'}}, admin, at=delayed_origin)
                wait_for("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90215 AND NOT granted;")
                record('prepared reset reaches the controlled database boundary', True)
                delayed = workers.submit(request, 'PUT', '/user', {'password': passwords[0]}, current['access_token'])
                self_status, _ = delayed.result()
                record('self password change commits while prepared reset is paused', self_status == 200 and session_count() == 1 and sql('SELECT consumed FROM eb_test_guard.expected;') == 'f')
            else:
                delayed = workers.submit(delayed_request)
                wait_for("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90215 AND NOT granted;")
                record('delayed Auth request reaches the controlled database boundary', True)
                reset = workers.submit(admin_update, {'password': passwords[4], 'app_metadata': {'reset_probe': 'raced'}})
                if options.race == 'refresh':
                    # Refresh holds the live session row; reset must wait before deleting it.
                    wait_for("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name<>'synthetic-auth-delayed' AND wait_event_type='Lock' AND query LIKE 'DELETE FROM%';")
                    record('reset waits for the in-flight refresh session lock', True)
                else:
                    reset_status, _ = reset.result()
                    record('guarded reset commits and retires existing sessions while request is paused', reset_status == 200 and session_count() == 0 and sql('SELECT consumed FROM eb_test_guard.expected;') == 't')
        finally:
            release_race_control(control)
        delayed_status, delayed_result = delayed.result()
        reset_status, _ = reset.result()

    surviving = session_count()
    # Drop only the owned fixture barrier before fresh sign-in checks.
    sql('DROP FUNCTION eb_test_guard.pause_delayed_request() CASCADE;')
    outcome = {
        'scenario': options.race,
        'signInBoundary': SIGN_IN_BOUNDARY,
        'selfUpdateFence': options.self_update_fence,
        'selfUpdateOrder': (options.self_update_order or 'reset-first') if options.race == 'self-update' else None,
        'databaseAuditEnabled': not options.disable_database_audit,
        'resetStatus': reset_status,
        'resumedRequestStatus': delayed_status,
        'sessionsAfterRace': surviving,
        'originalConsumed': sql('SELECT consumed FROM eb_test_guard.expected;') == 't',
        'sharedStatementLocksInstalled': True,
        'deadlocks': int(sql('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();')),
    }
    if options.race == 'self-update':
        outcome['resetPasswordStatus'], _ = sign_in(passwords[4])
        outcome['delayedPasswordStatus'], _ = sign_in(passwords[0])
        if options.self_update_order == 'self-first':
            safe = reset_status == 500 and delayed_status == 200 and surviving == 1 and not outcome['originalConsumed'] and outcome['resetPasswordStatus'] == 400 and outcome['delayedPasswordStatus'] == 200
        else:
            safe = reset_status == 200 and delayed_status == 500 and surviving == 0 and outcome['originalConsumed'] and outcome['resetPasswordStatus'] == 200 and outcome['delayedPasswordStatus'] == 400
    elif options.race == 're-encryption':
        # The encryption-enabled runtime can read both plaintext and encrypted hashes.
        before_maintenance = sql('SELECT encrypted_password FROM auth.users;')
        outcome['resetPasswordStatus'], _ = request('POST', '/token?grant_type=password', {'email': 'member@example.test', 'password': passwords[4]}, at=delayed_origin)
        outcome['successfulMaintenanceChangedCredential'] = before_maintenance != sql('SELECT encrypted_password FROM auth.users;')
        outcome['oldPasswordStatus'], _ = request('POST', '/token?grant_type=password', {'email': 'member@example.test', 'password': passwords[5]}, at=delayed_origin)
        safe = reset_status == 200 and delayed_status == 400 and surviving == 0 and outcome['originalConsumed'] and outcome['resetPasswordStatus'] == 200 and outcome['oldPasswordStatus'] == 400 and outcome['successfulMaintenanceChangedCredential']
    else:
        outcome['resumedSessionRefreshStatus'] = None
        if delayed_status == 200:
            outcome['resumedSessionRefreshStatus'], _ = request('POST', '/token?grant_type=refresh_token', {'refresh_token': delayed_result['refresh_token']})
        outcome['oldPasswordStatus'], _ = sign_in(passwords[5])
        safe = reset_status == 200 and surviving == 0 and outcome['resumedSessionRefreshStatus'] != 200 and outcome['oldPasswordStatus'] == 400
        if options.race == 'sign-in':
            outcome['resetPasswordStatus'], _ = sign_in(passwords[4])
            safe = safe and delayed_status == 400 and outcome['resetPasswordStatus'] == 200
        if options.fence_refresh_refusal:
            outcome['originalRefusalState'] = sql("SELECT eb_test_guard.refuse_original('raced');")
            outcome['originalRefused'] = sql('SELECT refused FROM eb_test_guard.expected;') == 't'
            outcome['resetPasswordStatus'], _ = sign_in(passwords[4])
            safe = reset_status == 500 and delayed_status == 200 and surviving == 1 and outcome['deadlocks'] == 1 and not outcome['originalConsumed'] and outcome['originalRefused'] and outcome['originalRefusalState'] == 'refused' and outcome['resumedSessionRefreshStatus'] == 200 and outcome['oldPasswordStatus'] == 200 and outcome['resetPasswordStatus'] == 400
    if SIGN_IN_BOUNDARY == 'password-hook':
        outcome['passwordHookContinued'] = sql('SELECT continued FROM eb_test_guard.password_hook_observation;') == '1'
        safe = safe and outcome['passwordHookContinued']
    if options.self_update_fence == 'statement-session':
        outcome['pendingCredentialStatements'] = int(sql('SELECT count(*) FROM eb_test_guard.credential_statements;'))
        safe = safe and outcome['pendingCredentialStatements'] == 0
    outcome['safetyExpectationPassed'] = safe
    (ROOT / 'race-outcome.json').write_text(json.dumps(outcome, indent=2) + '\n')
    label = 'concurrent Auth request cannot undo a committed reset or retain access'
    if options.self_update_order == 'self-first':
        label = 'prepared reset cannot overwrite a committed self password change'
    if options.fence_refresh_refusal:
        label = 'rolled-back reset receives a durable original refusal without another credential dispatch'
    record(label, safe)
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
        'GOTRUE_AUDIT_LOG_DISABLE_POSTGRES': 'true' if options.disable_database_audit else 'false',
    }
    origin, health = start_auth(environment)
    record('bound Auth runtime healthy', health.get('version') == AUTH_VERSION)

    def b64(data):
        return base64.urlsafe_b64encode(data).rstrip(b'=')
    content = b64(b'{"alg":"HS256","typ":"JWT"}') + b'.' + b64(json.dumps({'role': 'service_role', 'exp': int(time.time()) + 3600}).encode())
    admin = (content + b'.' + b64(hmac.new(secret.encode(), content, hashlib.sha256).digest())).decode()
    passwords = [secrets.token_urlsafe(25) for _ in range(6)]
    if options.product_fence:
        from auth_reset_product import run_product_fence
        product_result = run_product_fence(sql, request, record, admin, passwords, start_auth, environment, AUTH_VERSION,
            {'race': options.product_race, 'order': options.product_order, 'wait_for': wait_for, 'release_control': release_race_control},
            authority=options.product_authority or 'member')
        if product_result is not None:
            (ROOT / 'race-outcome.json').write_text(json.dumps(product_result, indent=2) + '\n')
            record('application credential and original outcomes satisfy the concurrent boundary', product_result['safetyExpectationPassed'])
    else:
        status, user = request('POST', '/admin/users', {'email': 'member@example.test', 'password': passwords[0], 'email_confirm': True}, admin)
        record('confirmed no-email account created', status == 200)
        user_id = user['id']
        status, first = sign_in(passwords[0])
        status2, second = sign_in(passwords[0])
        record('two real password sessions created', status == status2 == 200 and session_count() == 2)
        if options.self_update_fence == 'audit-session':
            # Diagnostic only: audit-disabled coverage must establish this hook's limitation.
            sql("""
    CREATE FUNCTION eb_test_guard.require_self_session() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
    DECLARE actor uuid;session_deadline timestamptz;
    BEGIN
      actor:=(NEW.payload->>'actor_id')::uuid;
      SELECT s.not_after INTO session_deadline FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
        WHERE s.user_id=actor
          AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
        FOR SHARE OF s;
      IF NOT FOUND OR (session_deadline IS NOT NULL AND session_deadline<=clock_timestamp()) THEN
        RAISE EXCEPTION 'Synthetic self password session retired';END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER synthetic_self_password_commit AFTER INSERT ON auth.audit_log_entries
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.payload->>'action'='user_updated_password')
      EXECUTE FUNCTION eb_test_guard.require_self_session();
    REVOKE ALL ON FUNCTION eb_test_guard.require_self_session() FROM PUBLIC;
    """)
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
        if options.self_update_fence == 'statement-session':
            install_statement_session_fence()
        session_check = 'PERFORM eb_test_guard.check_statement_session(NEW.id,marker);' if options.self_update_fence == 'statement-session' else ''
        commit_pause = "IF marker='raced' THEN PERFORM pg_advisory_xact_lock_shared(90215);END IF;" if options.race == 'original-refusal' and options.refusal_order == 'commit-first' else ''
        sql("""
    CREATE TABLE eb_test_guard.expected (user_id uuid PRIMARY KEY, hash text, request_id text, consumed boolean DEFAULT false,refused boolean NOT NULL DEFAULT false,CHECK(NOT(consumed AND refused)));
    INSERT INTO eb_test_guard.expected SELECT id, encrypted_password, 'original', false FROM auth.users;
    CREATE FUNCTION eb_test_guard.check_password() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
    DECLARE marker text; expected eb_test_guard.expected%ROWTYPE;
    BEGIN
      SELECT raw_app_meta_data->>'reset_probe' INTO marker FROM auth.users WHERE id=NEW.id;
    """ + session_check + """
    """ + commit_pause + """
      IF marker IS NULL THEN RETURN NULL; END IF;
      SELECT * INTO STRICT expected FROM eb_test_guard.expected WHERE user_id=NEW.id FOR UPDATE;
      IF marker IS DISTINCT FROM expected.request_id OR expected.consumed OR expected.refused OR OLD.encrypted_password IS DISTINCT FROM expected.hash THEN RAISE EXCEPTION 'synthetic reset guard refused'; END IF;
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
        if options.race:
            run_race()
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
    (ROOT / 'runtime-result.json').write_text(json.dumps({'succeeded': succeeded, 'passed': records, 'scenario': options.race, 'product_fence': options.product_fence, 'product_authority': (options.product_authority or 'member') if options.product_fence else None, 'product_race': options.product_race, 'self_update_fence': options.self_update_fence, 'database_audit_enabled': not options.disable_database_audit, 'auth_version': AUTH_VERSION, 'auth_image': AUTH, 'postgres_image': PG}, indent=2) + '\n')
