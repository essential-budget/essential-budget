import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  instanceEmailConfigurationIntent,
  instanceEmailConfigurationReceiptSchema,
  instanceEmailConfigurationStatusSchema,
} from "../../packages/core/src/instance-email-configuration.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

const configuration = {
  connectionId: id(3000),
  groupName: "Synthetic group",
  appOrigin: "https://budget.example.invalid",
  provider: {
    provider: "resend",
    sender: "sender@example.invalid",
    apiKey: "re_synthetic-key",
  },
};
const command = {
  command: "instance-email.configure",
  requestId: id(3001),
  expectedVersion: 0,
  configuration,
};
const disable = {
  command: "instance-email.disable",
  requestId: id(3002),
  expectedVersion: 1,
};
const intent = instanceEmailConfigurationIntent(command);
const smtp = {
  ...configuration,
  provider: {
    provider: "smtp",
    sender: "sender@example.invalid",
    host: "mail.example.invalid",
    port: 465,
    security: "tls",
    username: " synthetic-user ",
    password: " contraseña ",
    timeoutMs: 10000,
  },
};
const safeLogging = `SET LOCAL log_statement='none'; SET LOCAL log_min_duration_statement=-1;
  SET LOCAL log_min_duration_sample=-1; SET LOCAL log_transaction_sample_rate=0;
  SET LOCAL log_parameter_max_length_on_error=0;
  SET LOCAL pgaudit.log='none'; SET LOCAL pgaudit.log_parameter='off'; SET LOCAL auto_explain.log_min_duration=-1;`;
const service = "SET LOCAL ROLE service_role;";
const instance =
  "(SELECT instance_id FROM eb_private.identity_state WHERE singleton)";
const capturedInstance = "current_setting('synthetic.instance')::uuid";
const captureInstance = `SELECT set_config('synthetic.instance',${instance}::text,true);`;
const authority = (actor = 1) =>
  `jsonb_build_object('actorId','${id(actor)}','sessionId','${id(100 + actor)}','instanceId',${capturedInstance})`;
const set = (request: unknown = command, actor = 1) =>
  `public.fn_instance_email_configuration_set(jsonb_build_object('authority',${authority(actor)},'request',${json(request)}))`;
const read = (request: unknown = intent) =>
  `public.fn_instance_email_configuration_read(${json(request)})`;
const status = "public.fn_instance_email_configuration_status('{}')";
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const save = (expression = set(), key = "receipt") =>
  `SELECT set_config('synthetic.${key}',(${expression})::text,true);`;
const state = `jsonb_build_array(
  (SELECT coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) FROM eb_private.instance_email_settings s),
  (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY request_id),'[]'::jsonb) FROM eb_private.instance_email_configuration_receipts r),
  (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY id),'[]'::jsonb) FROM vault.synthetic_values s))`;
const check = (condition: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Synthetic assertion failed';END IF;END $test$;`;
const reject = (
  expression: string,
  message = "EB_INVALID_INPUT",
  code = "22023",
) =>
  `DO $test$ BEGIN BEGIN PERFORM ${expression};EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected configuration refusal';END $test$;`;
const deny = (expression: string) =>
  `DO $test$ BEGIN BEGIN PERFORM ${expression};EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Expected privilege denial';END $test$;`;
const emailIntent = {
  command: "instance-invitation.email",
  requestId: id(3010),
  invitationId: id(3011),
  expectedVersion: 1,
  recipient: "member@example.test",
  language: "en",
  tokenDigest: "ab".repeat(32),
};
const reserve = `public.fn_instance_invitation_email_reserve(${json({ command: "instance-invitation.email-reserve", intent: emailIntent, actorId: id(1), sessionId: id(101) })}||jsonb_build_object('instanceId',${capturedInstance}))`;
const use = (
  overrides: Record<string, unknown> = {},
) => `public.fn_instance_email_configuration_use(jsonb_build_object('authority',${authority()},
  'requestId','${emailIntent.requestId}','attemptToken',${saved("attempt")}->'attemptToken')||${json(overrides)})`;
const seedEmail = `INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
 VALUES('${emailIntent.invitationId}','${emailIntent.tokenDigest}','${id(1)}',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour');`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("guided instance email configuration transactions", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const run = async (
    body: string,
    query = saved(),
    setup = "",
  ): Promise<unknown> =>
    JSON.parse(
      (
        await database.sql(`\\set QUIET on\nBEGIN;${safeLogging}${fixture}${captureInstance}${setup}
      ${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`)
      )
        .split("\n")
        .at(-1) ?? "",
    );

  it("reports absent settings then commits metadata through placeholder creation and protected update", async () => {
    const output = await run(
      `${claims()}${save(status, "before")}RESET ROLE;
      CREATE FUNCTION pg_temp.guard_placeholder() RETURNS trigger LANGUAGE plpgsql AS $test$
      BEGIN IF NEW.secret<>'pending-secret' THEN RAISE EXCEPTION 'Credential inserted before encryption';END IF;RETURN NEW;END $test$;
      CREATE TRIGGER synthetic_placeholder BEFORE INSERT ON vault.secrets FOR EACH ROW EXECUTE FUNCTION pg_temp.guard_placeholder();
      ${service}${save()}RESET ROLE;${claims()}${save(status, "after")}`,
      `jsonb_build_array(${saved("before")},${saved()},${saved("after")},
      (SELECT to_jsonb(s)-'vault_id' FROM eb_private.instance_email_settings s),
      (SELECT secret FROM vault.secrets),(SELECT value::jsonb FROM vault.synthetic_values),
      (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit),(SELECT count(*) FROM public.scope_changes))`,
    );
    const [before, receipt, after, metadata, opaque, secret, ...counts] =
      output as unknown[];
    expect(instanceEmailConfigurationStatusSchema.parse(before)).toMatchObject({
      version: 0,
      source: "none",
      configuration: null,
      updatedAt: null,
    });
    const parsed = instanceEmailConfigurationReceiptSchema.parse(receipt);
    expect(parsed).toMatchObject({ ...intent, actorId: id(1), version: 1 });
    expect(instanceEmailConfigurationStatusSchema.parse(after)).toMatchObject({
      version: 1,
      source: "instance",
      configuration: parsed.configuration,
      updatedAt: parsed.committedAt,
    });
    expect(JSON.stringify([before, receipt, after, metadata])).not.toMatch(
      /apiKey|username|password|credentialDigest|vault_id|re_synthetic/,
    );
    expect(opaque).toBe("synthetic-opaque-placeholder");
    expect(secret).toEqual({ ...configuration.provider, timeoutMs: 10000 });
    expect(counts).toEqual([0, 0, 0]);
  });
  it("replays exact input without rotating and keeps historical results separate from current disable", async () => {
    const output = await run(
      `${service}${save()}${save(set(), "same")}${save(set(disable), "disabled")}
      ${save(set(), "historical")}RESET ROLE;${claims()}${save(read(), "read")}${save(status, "current")}`,
      `jsonb_build_array(${saved()},${saved("same")},${saved("historical")},${saved("read")},${saved("disabled")},${saved("current")},
      (SELECT count(*) FROM vault.secrets),(SELECT count(*) FROM eb_private.instance_email_configuration_receipts))`,
    );
    const [
      first,
      same,
      historical,
      original,
      disabled,
      current,
      vaultCount,
      receipts,
    ] = output as unknown[];
    expect([same, historical, original]).toEqual([first, first, first]);
    expect(
      instanceEmailConfigurationReceiptSchema.parse(disabled),
    ).toMatchObject({ ...disable, version: 2, configuration: null });
    expect(instanceEmailConfigurationStatusSchema.parse(current)).toMatchObject(
      { version: 2, source: "instance", configuration: null },
    );
    expect([vaultCount, receipts]).toEqual([0, 2]);
  });
  it("rotates one instance binding, preserves other namespaces, and accepts exact SMTP credentials", async () => {
    const rotate = {
      ...command,
      requestId: id(3003),
      expectedVersion: 1,
      configuration: smtp,
    };
    const output = await run(
      `SELECT vault.create_secret('synthetic-unrelated');${service}${save()}RESET ROLE;
      SELECT set_config('synthetic.vault',(SELECT vault_id::text FROM eb_private.instance_email_settings),true);
      ${service}${save(set(rotate))}RESET ROLE;${claims()}${save(status, "current")}`,
      `jsonb_build_array(${saved()},${saved("current")},
      (SELECT vault_id::text=current_setting('synthetic.vault') FROM eb_private.instance_email_settings),
      (SELECT value::jsonb FROM vault.synthetic_values WHERE id=current_setting('synthetic.vault')::uuid),
      (SELECT count(*) FROM vault.secrets),(SELECT count(*) FROM vault.synthetic_values WHERE value='synthetic-unrelated'))`,
    );
    const [receipt, current, sameBinding, privateProvider, total, unrelated] =
      output as unknown[];
    expect(
      instanceEmailConfigurationReceiptSchema.parse(receipt),
    ).toMatchObject({ version: 2 });
    expect(instanceEmailConfigurationStatusSchema.parse(current)).toMatchObject(
      {
        version: 2,
        configuration: { provider: { provider: "smtp" } },
      },
    );
    expect(JSON.stringify([receipt, current])).not.toMatch(
      /username|password|contraseña|synthetic-user/,
    );
    expect(privateProvider).toEqual(smtp.provider);
    expect([sameBinding, total, unrelated]).toEqual([true, 2, 1]);
  });
  it("retains explicit initial and repeated disable versions, and requires fresh intent for reconfiguration", async () => {
    const output = await run(
      `${service}${save(set({ ...disable, expectedVersion: 0 }))}
      ${save(set({ ...disable, requestId: id(3004), expectedVersion: 1 }), "again")}
      ${reject(set(), "EB_VERSION_CONFLICT", "P0001")}
      ${save(set({ ...command, requestId: id(3005), expectedVersion: 2 }), "enabled")}`,
      `jsonb_build_array(${saved()},${saved("again")},${saved("enabled")},(SELECT count(*) FROM vault.secrets))`,
    );
    const [first, again, enabled, count] = output as unknown[];
    expect(instanceEmailConfigurationReceiptSchema.parse(first)).toMatchObject({
      version: 1,
      configuration: null,
    });
    expect(instanceEmailConfigurationReceiptSchema.parse(again)).toMatchObject({
      version: 2,
      configuration: null,
    });
    expect(
      instanceEmailConfigurationReceiptSchema.parse(enabled),
    ).toMatchObject({ version: 3 });
    expect(count).toBe(1);
  });
  it("does not let changed credentials or public intent reuse an original request ID", async () => {
    const changedSecret = {
      ...command,
      configuration: {
        ...configuration,
        provider: { ...configuration.provider, apiKey: "re_different-key" },
      },
    };
    await run(`${service}${save()}RESET ROLE;SELECT set_config('synthetic.before',(${state})::text,true);${service}
      ${[changedSecret, { ...command, expectedVersion: 1 }, { ...command, configuration: { ...configuration, groupName: "Another group" } }, { ...disable, requestId: command.requestId, expectedVersion: 0 }].map((value) => reject(set(value), "EB_DUPLICATE_REQUEST_MISMATCH")).join("\n")}
      RESET ROLE;${claims()}${reject(read({ ...intent, expectedVersion: 1 }), "EB_DUPLICATE_REQUEST_MISMATCH")}
      RESET ROLE;${check(`${state}=${saved("before")}`)}`);
  });
  it("missing and other-actor originals remain absent without changing current settings", async () => {
    const output = await run(
      `${service}${save()}RESET ROLE;${claims()}${save(read({ ...intent, requestId: id(3099) }), "missing")}
      RESET ROLE;${claims(5)}${save(read(), "foreign")}${save(status, "current")}`,
      `jsonb_build_array(${saved("missing")},${saved("foreign")},${saved("current")},(SELECT count(*) FROM eb_private.instance_email_configuration_receipts))`,
    );
    expect((output as unknown[]).slice(0, 2)).toEqual([null, null]);
    expect(
      instanceEmailConfigurationStatusSchema.parse((output as unknown[])[2]),
    ).toMatchObject({ actorId: id(5), version: 1 });
    expect((output as unknown[])[3]).toBe(1);
  });
  it.each([2, 3, 4, 6])(
    "refuses person %s even when they own a budget",
    async (actor) => {
      await run(
        `${service}${reject(set(command, actor), "EB_DENIED", "42501")}RESET ROLE;${claims(actor)}
      ${reject(status, actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED", "42501")}
      ${reject(read(), actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED", "42501")}`,
        "(SELECT count(*) FROM vault.secrets)",
      ).then((value) => expect(value).toBe(0));
    },
  );
  it.each([
    [
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}'`,
      "EB_DENIED",
    ],
    [
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}'`,
      "EB_DENIED",
    ],
    [
      `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}'`,
      "EB_UNAUTHENTICATED",
    ],
    [
      `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id='${id(1)}'`,
      "EB_UNAUTHENTICATED",
    ],
    [
      `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(1)}'`,
      "EB_UNAUTHENTICATED",
    ],
    [`DELETE FROM auth.sessions WHERE id='${id(101)}'`, "EB_UNAUTHENTICATED"],
    [
      `UPDATE auth.sessions SET not_after=clock_timestamp() WHERE id='${id(101)}'`,
      "EB_UNAUTHENTICATED",
    ],
    [
      `UPDATE auth.sessions SET user_id='${id(5)}' WHERE id='${id(101)}'`,
      "EB_UNAUTHENTICATED",
    ],
  ])(
    "rechecks current authority before exact replay (%#)",
    async (change, code) => {
      await run(`${service}${save()}RESET ROLE;SELECT set_config('synthetic.before',(${state})::text,true);
      ${change};${service}${reject(set(), code, "42501")}RESET ROLE;${check(`${state}=${saved("before")}`)}`);
    },
  );
  it("rejects a stale instance and caller-selected authority fields without writes", async () => {
    await run(
      `${service}
      ${reject(`public.fn_instance_email_configuration_set(jsonb_build_object('authority',${authority()}||${json({ instanceId: id(999) })},'request',${json(command)}))`, "EB_DENIED", "42501")}
      ${reject(`public.fn_instance_email_configuration_set(jsonb_build_object('authority',${authority()}||'{"role":"administrator"}','request',${json(command)}))`)}
      ${reject(`public.fn_instance_email_configuration_set(jsonb_build_object('authority',${authority()},'request',${json(command)},'vaultId','${id(9)}'))`)}`,
      "(SELECT count(*) FROM eb_private.instance_email_settings)",
    ).then((value) => expect(value).toBe(0));
  });
  it.each([
    null,
    {},
    { ...command, actorId: id(5) },
    { ...command, expectedVersion: -1 },
    { ...command, expectedVersion: 1.5 },
    { ...command, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...command, expectedVersion: "0" },
    { ...command, requestId: "bad" },
    { ...disable, configuration },
    { ...command, configuration: { ...configuration, groupName: "" } },
    { ...command, configuration: { ...configuration, groupName: "bad\nname" } },
    ...[
      "http://example.invalid",
      "https://user:secret@example.invalid",
      "https://example.invalid/",
      "https://example.invalid#secret",
      "https://example.invalid:443",
      "https://example.invalid:65536",
    ].map((appOrigin) => ({
      ...command,
      configuration: { ...configuration, appOrigin },
    })),
    ...[
      { apiKey: "short" },
      { sender: "Sender@example.invalid" },
      { timeoutMs: 0 },
      { timeoutMs: 10001 },
      { timeoutMs: "1" },
      { endpoint: "https://elsewhere.invalid" },
    ].map((patch) => ({
      ...command,
      configuration: {
        ...configuration,
        provider: { ...configuration.provider, ...patch },
      },
    })),
    ...[
      { host: "127.0.0.1" },
      { host: "Mail.example.invalid" },
      { port: 25 },
      { port: 587 },
      { port: 65536 },
      { security: "none" },
      { username: "" },
      { password: "bad\npassword" },
      { apiKey: "re_unexpected" },
    ].map((patch) => ({
      ...command,
      configuration: { ...smtp, provider: { ...smtp.provider, ...patch } },
    })),
  ])(
    "refuses malformed transient inputs before any protected state changes (%#)",
    async (request) => {
      expect(
        await run(
          `${service}${reject(set(request))}`,
          "(SELECT count(*) FROM vault.secrets)",
        ),
      ).toBe(0);
    },
  );
  it("rejects secret-expanded public reads and nonempty status requests", async () => {
    await run(
      `${service}${save()}RESET ROLE;${claims()}${reject(read(command))}${reject('public.fn_instance_email_configuration_status(\'{"actorId":"bad"}\')')}`,
    );
  });
  it.each([
    "log_parameter_max_length_on_error=-1",
    "log_statement='all'",
    "log_statement='mod'",
    "log_min_duration_statement=0",
    "log_min_duration_sample=0",
    "log_transaction_sample_rate=0.1",
    "pgaudit.log='read'",
    "pgaudit.log_parameter='on'",
    "auto_explain.log_min_duration=0",
  ])("refuses unsafe logging before mutation (%#)", async (setting) => {
    expect(
      await run(
        `${service}${check("public.fn_secret_service_ready()")}RESET ROLE;SET LOCAL ${setting};${service}
        ${check("NOT public.fn_secret_service_ready()")}${reject(set(), "EB_SECRET_LOGGING_UNSAFE", "55000")}`,
        "(SELECT count(*) FROM vault.secrets)",
      ),
    ).toBe(0);
  });
  it("rolls back Vault creation and failed replacement while retaining original recovery", async () => {
    await run(`CREATE FUNCTION pg_temp.fail_update() RETURNS trigger LANGUAGE plpgsql AS $test$ BEGIN RAISE EXCEPTION 'synthetic private detail';END $test$;
      CREATE TRIGGER synthetic_failure BEFORE UPDATE ON vault.synthetic_values FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_update();
      ${service}${reject(set(), "EB_SECRET_UNAVAILABLE", "55000")}RESET ROLE;
      ${check("(SELECT count(*)=0 FROM vault.secrets)")}${check("(SELECT count(*)=0 FROM eb_private.instance_email_configuration_receipts)")}
      DROP TRIGGER synthetic_failure ON vault.synthetic_values;${service}${save()}RESET ROLE;
      SELECT set_config('synthetic.before',(${state})::text,true);
      CREATE TRIGGER synthetic_failure BEFORE UPDATE ON vault.synthetic_values FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_update();
      ${service}${reject(set({ ...command, requestId: id(3004), expectedVersion: 1, configuration: smtp }), "EB_SECRET_UNAVAILABLE", "55000")}
      RESET ROLE;${check(`${state}=${saved("before")}`)}`);
  });
  it("rolls back a failed disable and an outer transaction without losing the existing value", async () => {
    await run(`${service}${save()}RESET ROLE;SELECT set_config('synthetic.before',(${state})::text,true);
      CREATE FUNCTION pg_temp.fail_delete() RETURNS trigger LANGUAGE plpgsql AS $test$ BEGIN RAISE EXCEPTION 'synthetic private detail';END $test$;
      CREATE TRIGGER synthetic_failure BEFORE DELETE ON vault.secrets FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_delete();
      ${service}${reject(set(disable), "EB_SECRET_UNAVAILABLE", "55000")}RESET ROLE;${check(`${state}=${saved("before")}`)}
      DROP TRIGGER synthetic_failure ON vault.secrets;SAVEPOINT synthetic_rollback;${service}${save(set(disable), "discarded")}RESET ROLE;
      ROLLBACK TO synthetic_rollback;${check(`${state}=${saved("before")}`)}`);
  });
  it("refuses stale versions and overflows before touching credentials or receipts", async () => {
    await run(`${service}${save()}RESET ROLE;UPDATE eb_private.instance_email_settings SET version=9007199254740991;
      SELECT set_config('synthetic.before',(${state})::text,true);${service}
      ${reject(set({ ...command, requestId: id(3004) }), "EB_VERSION_CONFLICT", "P0001")}
      ${reject(set({ ...command, requestId: id(3004), expectedVersion: Number.MAX_SAFE_INTEGER }), "EB_VERSION_OVERFLOW", "22003")}
      RESET ROLE;${check(`${state}=${saved("before")}`)}`);
  });
  it.each(["anon", "authenticated", "service_role"])(
    "denies direct storage and private helper access to %s",
    async (role) => {
      await run(
        `SET LOCAL ROLE ${role};
      ${[
        "1 FROM eb_private.instance_email_settings",
        "1 FROM eb_private.instance_email_configuration_receipts",
        "eb_private.fn_instance_email_configuration_input('{}',true)",
        "eb_private.fn_instance_email_configuration_authority('{}')",
        `eb_private.fn_instance_email_configuration_receipt('${id(1)}','${command.requestId}')`,
      ]
        .map(deny)
        .join("\n")}
      ${role !== "service_role" ? [deny(set()), deny("public.fn_instance_email_configuration_use('{}')")].join("\n") : [deny(status), deny(read())].join("\n")}`,
        "(SELECT count(*) FROM vault.secrets)",
      );
    },
  );
  it("requires a live original dispatch reservation before consuming protected settings", async () => {
    const output = await run(
      `${service}${save()}${save(reserve, "attempt")}${save(use(), "provider")}`,
      `jsonb_build_array(${saved("provider")},(SELECT count(*) FROM eb_private.instance_invitation_emails))`,
      seedEmail,
    );
    expect(output).toEqual([
      {
        version: 1,
        configuration: {
          ...configuration,
          provider: { ...configuration.provider, timeoutMs: 10000 },
        },
      },
      1,
    ]);
  });
  it("returns distinct no-override and disabled values to the reserved runtime reader", async () => {
    const output = await run(
      `${service}${save(reserve, "attempt")}${save(use(), "initial")}
      ${save(set({ ...disable, expectedVersion: 0 }))}${save(use(), "disabled")}`,
      `jsonb_build_array(${saved("initial")},${saved("disabled")})`,
      seedEmail,
    );
    expect(output).toEqual([
      { version: 0, configuration: null },
      { version: 1, configuration: null },
    ]);
  });
  it.each([
    "UPDATE eb_private.instance_invitation_emails SET attempted_at=attempted_at-interval '31 seconds'",
    "UPDATE eb_private.instance_invitation_emails SET state='accepted',completed_at=attempted_at",
    `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}'`,
  ])(
    "refuses stale or revoked reservation consumption (%#)",
    async (change) => {
      await run(
        `${service}${save()}${save(reserve, "attempt")}RESET ROLE;${change};${service}
      ${reject(use(), "EB_DENIED", "42501")}`,
        saved(),
        seedEmail,
      );
    },
  );
  it("refuses substituted reservation IDs and unsafe consumption logging", async () => {
    await run(
      `${service}${save()}${save(reserve, "attempt")}
      ${reject(use({ requestId: id(999) }), "EB_DENIED", "42501")}${reject(use({ attemptToken: id(999) }), "EB_DENIED", "42501")}
      ${reject(use({ vaultId: id(999) }))}RESET ROLE;SET LOCAL log_statement='all';${service}
      ${reject(use(), "EB_SECRET_LOGGING_UNSAFE", "55000")}`,
      saved(),
      seedEmail,
    );
  });
  it.each(["missing", "invalid", "metadata"])(
    "sanitizes unavailable or corrupt protected values (%s)",
    async (failure) => {
      await run(
        `${service}${save()}${save(reserve, "attempt")}RESET ROLE;
      ${failure === "missing" ? "DELETE FROM vault.synthetic_values" : failure === "invalid" ? "UPDATE vault.synthetic_values SET value='not json'" : `UPDATE vault.synthetic_values SET value=(${json({ ...configuration.provider, sender: "changed@example.invalid" })})::text`};
      ${service}${reject(use(), "EB_SECRET_UNAVAILABLE", "55000")}`,
        saved(),
        seedEmail,
      );
    },
  );
  it.each([
    { ...configuration, groupName: "group\u202ename" },
    { ...configuration, groupName: "group\u{e0001}name" },
    { ...smtp, provider: { ...smtp.provider, password: "bad\u0085password" } },
    { ...configuration, groupName: "😀".repeat(61) },
    { ...smtp, provider: { ...smtp.provider, username: "😀".repeat(513) } },
    { ...smtp, provider: { ...smtp.provider, password: "😀".repeat(2049) } },
  ])(
    "matches portable text boundaries for format controls and UTF-16 length (%#)",
    async (value) => {
      expect(
        await run(
          `${service}${reject(set({ ...command, configuration: value }))}`,
          "(SELECT count(*) FROM vault.secrets)",
        ),
      ).toBe(0);
    },
  );
  it("matches portable text boundaries at inclusive astral limits and canonical port zero", async () => {
    const value = {
      ...smtp,
      groupName: "😀".repeat(60),
      appOrigin: "https://budget.example.invalid:0",
      provider: {
        ...smtp.provider,
        username: "😀".repeat(512),
        password: "😀".repeat(2048),
      },
    };
    const output = await run(
      `${service}${save(set({ ...command, configuration: value }))}`,
    );
    expect(instanceEmailConfigurationReceiptSchema.parse(output)).toMatchObject(
      {
        configuration: {
          groupName: value.groupName,
          appOrigin: value.appOrigin,
        },
      },
    );
  });
  it("preserves instance configuration after the original administrator is removed", async () => {
    const output = await run(
      `${service}${save()}RESET ROLE;DELETE FROM public.instance_members WHERE user_id='${id(1)}';${claims(5)}${save(status, "current")}`,
      `jsonb_build_array(${saved("current")},(SELECT count(*) FROM vault.secrets))`,
    );
    expect(
      instanceEmailConfigurationStatusSchema.parse((output as unknown[])[0]),
    ).toMatchObject({ actorId: id(5), version: 1, source: "instance" });
    expect((output as unknown[])[1]).toBe(1);
  });
  it("keeps public status and originals behind current read authority after revocation", async () => {
    await run(`${service}${save()}RESET ROLE;UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';${claims()}
      ${reject(status, "EB_DENIED", "42501")}${reject(read(), "EB_DENIED", "42501")}`);
  });
  it("enforces a real Vault reference and validates its disable replacement before commit", async () => {
    await run(`${service}${save()}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;
      DO $test$ BEGIN BEGIN UPDATE eb_private.instance_email_settings SET vault_id='${id(999)}';
      EXCEPTION WHEN foreign_key_violation THEN RETURN;END;RAISE EXCEPTION 'Expected protected reference refusal';END $test$;
      SET CONSTRAINTS ALL DEFERRED;${service}${save(set(disable))}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;`);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes competing administrators at the reviewed version under ${isolation}`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture);
        const results = await synchronizedSql(
          isolated,
          isolation,
          [1, 5].map((actor) => ({
            prepare: `CREATE FUNCTION pg_temp.configure() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
            PERFORM ${set({ ...command, requestId: id(3100 + actor) }, actor)};RETURN 'committed';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;END $test$;
            GRANT EXECUTE ON FUNCTION pg_temp.configure() TO service_role;`,
            run: `${safeLogging}${captureInstance}${service}SELECT pg_temp.configure()`,
          })),
        );
        expect(results.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(results).toContain(
          isolation === "READ COMMITTED" ? "conflict" : "stale-snapshot",
        );
        expect(
          await isolated.sql(
            "SELECT jsonb_build_array((SELECT version FROM eb_private.instance_email_settings),(SELECT count(*) FROM vault.secrets),(SELECT count(*) FROM eb_private.instance_email_configuration_receipts))",
          ),
        ).toBe("[1, 1, 1]");
      } finally {
        await isolated.dispose();
      }
    });
    it(`serializes exact duplicate configuration under ${isolation}`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture);
        const results = await synchronizedSql(
          isolated,
          isolation,
          [1, 2].map(() => ({
            prepare: `CREATE FUNCTION pg_temp.configure() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN RETURN (${set()}->>'version');
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;GRANT EXECUTE ON FUNCTION pg_temp.configure() TO service_role;`,
            run: `${safeLogging}${captureInstance}${service}SELECT pg_temp.configure()`,
          })),
        );
        expect(results.filter((value) => value === "1")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        if (isolation === "REPEATABLE READ")
          expect(results).toContain("stale-snapshot");
        expect(
          await isolated.sql(
            "SELECT jsonb_build_array((SELECT version FROM eb_private.instance_email_settings),(SELECT count(*) FROM vault.secrets),(SELECT count(*) FROM eb_private.instance_email_configuration_receipts))",
          ),
        ).toBe("[1, 1, 1]");
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders session removal against configuration under ${isolation}`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture);
        const results = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.configure() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM ${set()};RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM='EB_UNAUTHENTICATED' THEN RETURN 'denied';END IF;RAISE;END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.configure() TO service_role;`,
            run: `${safeLogging}${captureInstance}${service}SELECT pg_temp.configure()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.remove_session() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM auth.sessions WHERE id='${id(101)}';RETURN 'removed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;`,
            run: "SELECT pg_temp.remove_session()",
          },
        ]);
        // Both take the identity lock. Under REPEATABLE READ whichever takes it second is refused,
        // and that can be the removal; then the session must remain.
        expect(
          isolation === "READ COMMITTED"
            ? [
                ["committed", "removed"],
                ["denied", "removed"],
              ]
            : [
                ["committed", "stale-snapshot"],
                ["stale-snapshot", "removed"],
              ],
        ).toContainEqual(results);
        expect(
          await isolated.sql(
            `SELECT jsonb_build_array((SELECT count(*) FROM vault.secrets),(SELECT count(*) FROM auth.sessions WHERE id='${id(101)}'))`,
          ),
        ).toBe(
          JSON.stringify([
            results[0] === "committed" ? 1 : 0,
            results[1] === "removed" ? 0 : 1,
          ]).replace(",", ", "),
        );
      } finally {
        await isolated.dispose();
      }
    });
  }
});
