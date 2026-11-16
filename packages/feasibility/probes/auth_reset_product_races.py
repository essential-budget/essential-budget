"""Controlled actual Auth concurrency using application grants and original outcomes."""
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import secrets


def run_product_race(context, diagnostic):
    sql, request, record = context['sql'], context['request'], context['record']
    wait_for, release = diagnostic['wait_for'], diagnostic['release_control']
    scenario, order = diagnostic['race'], diagnostic['order']
    if scenario == 'self-update':
        order = order or 'reset-first'
    elif scenario == 'original-refusal':
        order = order or 'refusal-first'
    member, origin = context['member'], context['origin']
    original, marker = context['prepare']()
    current_password, reset_password, self_password = context['passwords']
    status, current = context['sign_in'](current_password, at=origin)
    record('full-schema race starts with a real current target session', status == 200)
    initial_sessions = context['sessions']()
    sql("""
CREATE SCHEMA eb_test_product;
REVOKE ALL ON SCHEMA eb_test_product FROM PUBLIC;
CREATE FUNCTION eb_test_product.pause_delayed_request() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF current_setting('application_name')='synthetic-product-delayed' THEN
    PERFORM pg_advisory_xact_lock_shared(90215);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eb_test_product.pause_delayed_request() FROM PUBLIC;
""")
    config = dict(context['configuration'])
    for name in ('DATABASE_URL', 'GOTRUE_DB_DATABASE_URL'):
        config[name] += '&application_name=synthetic-product-delayed'
    if scenario == 'sign-in':
        sql("""
CREATE TABLE eb_test_product.hook_observation(continued integer NOT NULL);
INSERT INTO eb_test_product.hook_observation VALUES(0);
CREATE FUNCTION eb_test_product.verify_password(event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF current_setting('application_name')<>'synthetic-product-delayed'
    OR event->'valid' IS DISTINCT FROM 'true'::jsonb OR event->>'user_id'<>'""" + member + """' THEN
    RAISE EXCEPTION 'Synthetic product password hook mismatch';END IF;
  PERFORM pg_advisory_xact_lock_shared(90215);
  UPDATE eb_test_product.hook_observation SET continued=continued+1;
  RETURN jsonb_build_object('decision','continue');
END $$;
REVOKE ALL ON FUNCTION eb_test_product.verify_password(jsonb) FROM PUBLIC;
""")
        config.update({'GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_ENABLED': 'true', 'GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_URI': 'pg-functions://postgres/eb_test_product/verify_password'})
    elif scenario == 'refresh':
        sql('CREATE TRIGGER synthetic_product_pause BEFORE INSERT ON auth.audit_log_entries FOR EACH ROW EXECUTE FUNCTION eb_test_product.pause_delayed_request();')
    elif scenario == 'original-refusal' and order == 'commit-first':
        # Queue before the application's generation observer, after the shared statement lock.
        sql('CREATE CONSTRAINT TRIGGER a_synthetic_product_commit_pause AFTER UPDATE OF encrypted_password ON auth.users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password) EXECUTE FUNCTION eb_test_product.pause_delayed_request();')
    else:
        sql('CREATE TRIGGER a_synthetic_product_pause BEFORE UPDATE OF encrypted_password ON auth.users FOR EACH STATEMENT EXECUTE FUNCTION eb_test_product.pause_delayed_request();')
    if scenario == 're-encryption':
        key = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode()
        config.update({'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY_ID': 'synthetic-next', 'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY': key, 'GOTRUE_SECURITY_DB_ENCRYPTION_DECRYPTION_KEYS': config['GOTRUE_SECURITY_DB_ENCRYPTION_DECRYPTION_KEYS'] + ',synthetic-next:' + key})
    delayed_origin, health = context['start_auth'](config)
    record('delayed full-schema Auth runtime is bound and healthy', health.get('version') == context['auth_version'])

    def reset(at):
        return context['update'](reset_password, marker, at=at)

    def delayed_request():
        if scenario == 'self-update':
            return request('PUT', '/user', {'password': self_password}, current['access_token'], at=delayed_origin)
        if scenario == 'refresh':
            return request('POST', '/token?grant_type=refresh_token', {'refresh_token': current['refresh_token']}, at=delayed_origin)
        return context['sign_in'](current_password, at=delayed_origin)

    with ThreadPoolExecutor(max_workers=3) as workers:
        control = workers.submit(sql, "SET application_name='synthetic-auth-race-control';SELECT pg_advisory_lock(90215);SELECT pg_sleep(20);")
        try:
            wait_for("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90215 AND granted;")
            if scenario == 'original-refusal' or (scenario == 'self-update' and order == 'self-first'):
                reset_future = workers.submit(reset, delayed_origin)
            else:
                delayed = workers.submit(delayed_request)
            wait_for("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90215 AND NOT granted;")
            record('actual full-schema request reaches its controlled boundary', True)
            if scenario == 'original-refusal':
                if order == 'commit-first':
                    refusal = workers.submit(context['refuse_named'], original)
                    wait_for("SELECT count(*) FROM pg_stat_activity a WHERE application_name='synthetic-product-refusal' AND wait_event_type='Lock' AND EXISTS(SELECT 1 FROM pg_stat_activity b WHERE b.pid=ANY(pg_blocking_pids(a.pid)) AND b.application_name='synthetic-product-delayed');")
                    record('application refusal waits on the actual credential transaction', True)
                else:
                    terminal = context['refuse'](original)
                    record('application refusal commits before the delayed Auth credential write', terminal['state'] == 'refused')
            elif scenario == 'self-update' and order == 'self-first':
                delayed = workers.submit(request, 'PUT', '/user', {'password': self_password}, current['access_token'], at=origin)
                status, _ = delayed.result()
                record('actual self update commits before the prepared application reset', status == 200 and context['sessions']() == 1)
            else:
                reset_future = workers.submit(reset, origin)
                if scenario == 'refresh':
                    wait_for("SELECT count(*) FROM pg_stat_activity WHERE application_name<>'synthetic-product-delayed' AND wait_event_type='Lock' AND query LIKE 'DELETE FROM%';")
                    record('application reset waits for the current refresh session row', True)
                else:
                    status, _ = reset_future.result()
                    record('application reset commits while the prior request is paused', status == 200 and context['sessions']() == 0 and context['outcome'](original)['state'] == 'committed')
        finally:
            release(control)
        reset_status, _ = reset_future.result()
        if scenario == 'original-refusal':
            delayed_status, delayed_result = None, None
            if order == 'commit-first':
                terminal = json.loads(refusal.result().splitlines()[-1])
        else:
            delayed_status, delayed_result = delayed.result()
    surviving = context['sessions']()
    sql('DROP FUNCTION eb_test_product.pause_delayed_request() CASCADE;')
    result = {
        'scenario': scenario, 'order': order, 'applicationSchema': context['application_migration'].split('_', 1)[0],
        'applicationMigration': context['application_migration'], 'grantAuthority': context['authority'],
        'databaseAuditEnabled': config['GOTRUE_AUDIT_LOG_DISABLE_POSTGRES'] != 'true',
        'resetStatus': reset_status, 'resumedRequestStatus': delayed_status,
        'initialSessions': initial_sessions, 'sessionsAfterRace': surviving,
        'originalState': context['outcome'](original)['state'],
        'deadlocks': int(sql('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();')),
        'pendingCredentialStatements': int(sql('SELECT count(*) FROM eb_private.instance_credential_statements;')),
    }
    if scenario == 'refresh':
        result['refusalState'] = context['refuse'](original)['state']
        result['refreshedSessionStatus'] = None
        if delayed_status == 200:
            result['refreshedSessionStatus'], _ = request('POST', '/token?grant_type=refresh_token', {'refresh_token': delayed_result['refresh_token']}, at=origin)
    if scenario == 'original-refusal':
        result['refusalState'] = terminal['state']
        result['repeatedRefusalState'] = context['refuse'](original)['state']
    check_origin = delayed_origin if scenario == 're-encryption' else origin
    before = sql("SELECT encrypted_password FROM auth.users WHERE id='" + member + "';") if scenario == 're-encryption' else None
    result['resetPasswordStatus'], _ = context['sign_in'](reset_password, at=check_origin)
    result['oldPasswordStatus'], _ = context['sign_in'](current_password, at=check_origin)
    if scenario == 'self-update':
        result['selfPasswordStatus'], _ = context['sign_in'](self_password, at=origin)
        if order == 'self-first':
            safe = reset_status == 500 and delayed_status == 200 and surviving == 1 and result['originalState'] == 'attempting' and result['resetPasswordStatus'] == 400 and result['oldPasswordStatus'] == 400 and result['selfPasswordStatus'] == 200
        else:
            safe = reset_status == 200 and delayed_status == 500 and surviving == 0 and result['originalState'] == 'committed' and result['resetPasswordStatus'] == 200 and result['oldPasswordStatus'] == 400 and result['selfPasswordStatus'] == 400
    elif scenario == 'refresh':
        safe = reset_status == 500 and delayed_status == 200 and surviving == initial_sessions and result['deadlocks'] == 1 and result['originalState'] == 'attempting' and result['refusalState'] == 'refused' and result['refreshedSessionStatus'] == 200 and result['resetPasswordStatus'] == 400 and result['oldPasswordStatus'] == 200
    elif scenario == 'original-refusal':
        if order == 'commit-first':
            safe = reset_status == 200 and surviving == 0 and result['originalState'] == result['refusalState'] == result['repeatedRefusalState'] == 'committed' and result['resetPasswordStatus'] == 200 and result['oldPasswordStatus'] == 400
        else:
            safe = reset_status == 500 and surviving == initial_sessions and result['originalState'] == result['refusalState'] == result['repeatedRefusalState'] == 'refused' and result['resetPasswordStatus'] == 400 and result['oldPasswordStatus'] == 200
    else:
        safe = reset_status == 200 and delayed_status == 400 and surviving == 0 and result['originalState'] == 'committed' and result['resetPasswordStatus'] == 200 and result['oldPasswordStatus'] == 400
        if scenario == 'sign-in':
            result['passwordHookContinued'] = sql('SELECT continued FROM eb_test_product.hook_observation;') == '1'
            safe = safe and result['passwordHookContinued']
        else:
            result['successfulMaintenanceChangedCredential'] = before != sql("SELECT encrypted_password FROM auth.users WHERE id='" + member + "';")
            safe = safe and result['successfulMaintenanceChangedCredential']
    result['pendingCredentialStatementsAfterChecks'] = int(sql('SELECT count(*) FROM eb_private.instance_credential_statements;'))
    result['safetyExpectationPassed'] = safe and result['pendingCredentialStatements'] == result['pendingCredentialStatementsAfterChecks'] == 0 and (scenario == 'refresh' or result['deadlocks'] == 0)
    return result
