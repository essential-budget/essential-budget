"""Actual Auth requests against the checksum-verified application schema on an owned fixture."""
import base64
import hashlib
import json
import pathlib
import secrets
import subprocess
import uuid


def run_product_fence(sql, request, record, admin, passwords, start_auth, environment, auth_version, diagnostic=None):
    repository = pathlib.Path(__file__).resolve().parents[3]
    fixture = (repository / 'scripts/tests/hosted-auth-fixture.sql').read_text()
    # Auth users, sessions and all credential operations use the actual service schema.
    # Storage, Vault and Realtime are synthetic prerequisites, not endpoint evidence.
    record('actual Auth schema is empty before application migration', sql('SELECT count(*) FROM auth.users;') == '0')
    record('actual Auth identity helper is present', sql("SELECT to_regprocedure('auth.uid()') IS NOT NULL;") == 't')
    sql('CREATE ROLE authenticator;\n' + fixture[fixture.index('-- Synthetic managed-schema contract'):])
    builder = "import {readMigrations} from './scripts/database-inputs.ts';import {migrationTransaction} from './scripts/policy/migrations.ts';const {manifest,sources}=readMigrations(process.cwd());process.stdout.write(migrationTransaction(manifest,'hosted',sources));"
    migration = subprocess.run(['bun', '-e', builder], cwd=repository, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=True).stdout
    sql(migration)
    record('application migrations install on actual Auth before account creation', sql("SELECT id FROM eb_private.schema_migrations ORDER BY ordinal DESC LIMIT 1;") == '0199_instance_member_reset_service')

    def literal(value):
        return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"

    def create(email, password):
        status, user = request('POST', '/admin/users', {'email': email, 'password': password, 'email_confirm': True}, admin)
        if status != 200:
            raise RuntimeError('Synthetic product Auth account creation failed')
        return str(uuid.UUID(user['id']))

    owner = create('owner@example.test', passwords[0])
    member = create('member@example.test', passwords[1])
    sql("SELECT public.fn_provision_first_owner('" + owner + "');INSERT INTO public.instance_members(user_id,role) VALUES('" + member + "','member');")
    record('real Auth accounts have application owner and member identities', sql('SELECT count(*) FROM public.instance_members;') == '2')

    def sign_in(password, email='member@example.test', at=None):
        return request('POST', '/token?grant_type=password', {'email': email, 'password': password}, at=at)

    def sessions():
        return int(sql("SELECT count(*) FROM auth.sessions WHERE user_id='" + member + "';"))

    status, owner_session = sign_in(passwords[0], 'owner@example.test')
    status1, member_session = sign_in(passwords[1])
    status2, _ = sign_in(passwords[1])
    record('actual owner session and two member sessions sign in', status == status1 == status2 == 200 and sessions() == 2)
    owner_session_id = str(uuid.UUID(owner_session['session_id'])) if 'session_id' in owner_session else str(uuid.UUID(json.loads(base64.urlsafe_b64decode(owner_session['access_token'].split('.')[1] + '==='))['session_id']))

    def prepare():
        target = json.loads(sql("SELECT jsonb_build_object('userId',u.id,'userVersion',u.version,'membershipVersion',m.version,'email',u.email) FROM public.users u JOIN public.instance_members m ON m.user_id=u.id WHERE u.id='" + member + "';"))
        issue = {'command': 'instance-member-reset.issue', 'requestId': str(uuid.uuid4()), 'target': target, 'tokenDigest': hashlib.sha256(secrets.token_bytes(32)).hexdigest()}
        claims = {'sub': owner, 'role': 'authenticated', 'session_id': owner_session_id}
        issued = sql("\\set QUIET on\nBEGIN;SET LOCAL ROLE authenticated;SELECT set_config('request.jwt.claims'," + literal(claims) + "::text,true);SELECT public.fn_instance_member_reset_issue(" + literal(issue) + ');COMMIT;')
        receipt = json.loads(issued.splitlines()[-1])
        original = {'resetId': receipt['resetId'], 'requestId': str(uuid.uuid4()), 'tokenDigest': issue['tokenDigest']}
        reservation = json.loads(sql("\\set QUIET on\nBEGIN;SET LOCAL ROLE service_role;SELECT public.fn_instance_member_reset_reserve(" + literal(original) + ');COMMIT;').splitlines()[-1])
        if reservation.get('dispatch') is not True or reservation.get('protocolVersion') != 1 or reservation.get('targetUserId') != member:
            raise RuntimeError('Synthetic product original was not reserved')
        marker = {'resetId': original['resetId'], 'requestId': original['requestId'], 'attemptToken': reservation['attemptToken']}
        return original, marker

    def update(password, marker, at=None):
        return request('PUT', '/admin/users/' + member, {'password': password, 'app_metadata': {'eb_instance_member_reset': marker}}, admin, at=at)

    def outcome(original):
        return json.loads(sql("\\set QUIET on\nBEGIN;SET LOCAL ROLE service_role;SELECT public.fn_instance_member_reset_read(" + literal(original) + ');COMMIT;').splitlines()[-1])

    def refuse(original):
        return json.loads(sql("\\set QUIET on\nBEGIN;SET LOCAL ROLE service_role;SELECT public.fn_instance_member_reset_refuse(" + literal(original) + ');COMMIT;').splitlines()[-1])

    original, marker = prepare()
    record('application reservation returns one attempting original', outcome(original)['state'] == 'attempting')
    status, _ = request('PUT', '/user', {'app_metadata': {'eb_instance_member_reset': marker}}, member_session['access_token'])
    record('ordinary Auth user cannot install the protected reset marker', status == 403 and sql("SELECT raw_app_meta_data ? 'eb_instance_member_reset' FROM auth.users WHERE id='" + member + "';") == 'f')
    status, _ = update(passwords[2], {**marker, 'attemptToken': str(uuid.uuid4())})
    record('wrong reserved nonce rolls back actual Auth password and logout', status == 500 and sessions() == 2 and outcome(original)['state'] == 'attempting')
    status, _ = update(passwords[2], marker)
    record('actual Auth reset atomically commits the application original', status == 200 and sessions() == 0 and outcome(original)['state'] == 'committed')
    record('application guard removes metadata and transient observations', sql("SELECT raw_app_meta_data ? 'eb_instance_member_reset' FROM auth.users WHERE id='" + member + "';") == 'f' and sql('SELECT count(*) FROM eb_private.instance_credential_statements;') == '0')
    status, _ = sign_in(passwords[1])
    status2, current = sign_in(passwords[2])
    record('actual reset refuses old password and accepts replacement', status == 400 and status2 == 200 and sessions() == 1)
    record('late refusal preserves the actual committed reset outcome', refuse(original)['state'] == 'committed')
    status, _ = update(passwords[4], marker)
    record('actual Auth replay rolls back without retiring replacement session', status == 500 and sessions() == 1)
    stale_original, stale_marker = prepare()
    status, _ = request('PUT', '/user', {'password': passwords[3]}, current['access_token'])
    record('ordinary real self update preserves its calling session', status == 200 and sessions() == 1)
    status, _ = update(passwords[4], stale_marker)
    record('stale application grant cannot overwrite the real self update', status == 500 and outcome(stale_original)['state'] == 'attempting' and sessions() == 1)
    status, _ = sign_in(passwords[4])
    status2, _ = sign_in(passwords[3])
    record('stale reset password fails while current self password works', status == 400 and status2 == 200)

    key = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode()
    encrypted_config = {**environment,
        'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPT': 'true',
        'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY_ID': 'synthetic',
        'GOTRUE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY': key,
        'GOTRUE_SECURITY_DB_ENCRYPTION_DECRYPTION_KEYS': 'synthetic:' + key,
    }
    encrypted_origin, health = start_auth(encrypted_config)
    record('second actual Auth runtime supports credential maintenance', health.get('version') == auth_version)
    before = sql("SELECT encrypted_password FROM auth.users WHERE id='" + member + "';")
    status, _ = sign_in(passwords[3], at=encrypted_origin)
    record('real conditional credential maintenance passes the application fence', status == 200 and before != sql("SELECT encrypted_password FROM auth.users WHERE id='" + member + "';") and sql('SELECT count(*) FROM eb_private.instance_credential_statements;') == '0')
    refused_original, refused_marker = prepare()
    record('private application refusal records a durable original outcome', refuse(refused_original)['state'] == 'refused')
    status, _ = update(passwords[5], refused_marker)
    record('refused application original rejects a later real Auth write', status == 500 and outcome(refused_original)['state'] == 'refused')
    status, _ = sign_in(passwords[5], at=encrypted_origin)
    status2, _ = sign_in(passwords[3], at=encrypted_origin)
    record('refusal preserves current password and rejects delayed replacement', status == 400 and status2 == 200)

    if diagnostic and diagnostic['race']:
        from auth_reset_product_races import run_product_race
        def refuse_named(original):
            return sql("\\set QUIET on\nBEGIN;SET LOCAL ROLE service_role;SET LOCAL application_name='synthetic-product-refusal';SELECT public.fn_instance_member_reset_refuse(" + literal(original) + ');COMMIT;')
        return run_product_race({'sql': sql, 'request': request, 'record': record, 'member': member,
            'origin': encrypted_origin, 'configuration': encrypted_config, 'prepare': prepare,
            'passwords': (passwords[3], passwords[2], passwords[0]), 'sign_in': sign_in, 'sessions': sessions,
            'start_auth': start_auth, 'auth_version': auth_version, 'update': update,
            'refuse': refuse, 'refuse_named': refuse_named, 'outcome': outcome}, diagnostic)
