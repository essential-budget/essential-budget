import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { instanceInvitationEmailAttemptSchema } from "../../packages/core/src/instance-invitation-email-attempt.js";
import { instanceInvitationEmailReceiptSchema } from "../../packages/core/src/instance-invitation-email.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";

const intent = {
  command: "instance-invitation.email",
  requestId: id(2700),
  invitationId: id(930),
  expectedVersion: 1,
  recipient: "member@example.test",
  language: "en",
  tokenDigest: "ab".repeat(32),
};
const command = {
  command: "instance-invitation.email-reserve",
  intent,
  actorId: id(1),
  sessionId: id(101),
};
const seed = `INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
 VALUES('${intent.invitationId}','${intent.tokenDigest}','${id(1)}',date_trunc('milliseconds',clock_timestamp())-interval '1 hour',date_trunc('milliseconds',clock_timestamp())+interval '1 hour');`;
const instance = "current_setting('synthetic.instance')::uuid";
const captureInstance =
  "SELECT set_config('synthetic.instance',(SELECT instance_id::text FROM eb_private.identity_state WHERE singleton),true);";
const reserve = (input: unknown = command) =>
  `public.fn_instance_invitation_email_reserve(${json(input)}||jsonb_build_object('instanceId',${instance}))`;
const read = (input: unknown = intent) =>
  `public.fn_instance_invitation_email_read(${json(input)})`;
const saved = (key = "attempt") => `current_setting('synthetic.${key}')::jsonb`;
const save = (expression = reserve(), key = "attempt") =>
  `SELECT set_config('synthetic.${key}',(${expression})::text,true);`;
const finish = (
  overrides: Record<string, unknown> = {},
) => `public.fn_instance_invitation_email_finish(jsonb_build_object('command','instance-invitation.email-finish',
 'requestId','${intent.requestId}','actorId','${id(1)}','instanceId',${instance},'attemptToken',${saved()}->>'attemptToken','state','accepted')||${json(overrides)})`;
const tables = [
  "public.invitations",
  "public.instance_members",
  "public.budget_access",
  "public.access_audit",
  "public.mutation_receipts",
  "public.notifications",
  "public.notification_deliveries",
  "public.scope_changes",
  "eb_private.instance_invitation_emails",
];
const state = `jsonb_build_array(${tables.map((t) => `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM ${t} t)`).join(",")})`;
const unchanged = `${state}=current_setting('synthetic.before')::jsonb`;
const service = "SET LOCAL ROLE service_role;";
const refuse = (
  expression: string,
  message = "EB_INVALID_INPUT",
  code = "22023",
) =>
  `DO $assert$ BEGIN BEGIN PERFORM ${expression};EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected email refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}
describe("authoritative invitation email attempt", () => {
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
    role = service,
  ): Promise<unknown> =>
    JSON.parse(
      (
        await database.sql(`\\set QUIET on\nBEGIN;${fixture}${seed}${captureInstance}${setup}
 SELECT set_config('synthetic.before',(${state})::text,true);${role}${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`)
      )
        .split("\n")
        .at(-1) ?? "",
    );

  it("reserves one dispatch without consuming the link, changing membership or persisting a capability", async () => {
    const result = await run(
      save(),
      `jsonb_build_array(${saved()},(SELECT to_jsonb(e)-'attempt_token' FROM eb_private.instance_invitation_emails e),
      (SELECT count(*) FROM public.instance_members),(SELECT accepted_at IS NULL AND version=1 FROM public.invitations),
      (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit))`,
    );
    const [output, row, ...counts] = result as unknown[];
    const parsed = instanceInvitationEmailAttemptSchema.parse(output);
    expect(parsed.dispatch).toBe(true);
    expect(parsed.receipt).toMatchObject({
      requestId: intent.requestId,
      actorId: id(1),
      state: "attempting",
      completedAt: null,
    });
    expect(row).toMatchObject({ intent });
    expect(JSON.stringify(row)).not.toContain('"token":');
    expect(JSON.stringify(row)).not.toContain("#join=");
    expect(counts).toEqual([5, true, 0, 0]);
  });
  it("returns the same original receipt without a second dispatch permit", async () => {
    const result = await run(
      save() + save(reserve(), "replay"),
      `jsonb_build_array(${saved()}->'receipt',${saved("replay")},(SELECT count(*) FROM eb_private.instance_invitation_emails))`,
    );
    const [first, replay, count] = result as unknown[];
    expect(replay).toEqual({ dispatch: false, receipt: first });
    expect(count).toBe(1);
  });
  it.each([
    null,
    [],
    {},
    { ...command, command: "wrong" },
    { ...command, actorId: "bad" },
    { ...command, sessionId: null },
    { ...command, token: "raw" },
    { ...command, intent: null },
    { ...command, intent: { ...intent, recipient: "bad" } },
    { ...command, intent: { ...intent, recipient: "MEMBER@example.test" } },
    {
      ...command,
      intent: {
        ...intent,
        recipient: "member@example.test\r\nBcc: other@example.test",
      },
    },
    {
      ...command,
      intent: { ...intent, recipient: "a@example.test,b@example.test" },
    },
    { ...command, intent: { ...intent, language: "fr" } },
    { ...command, intent: { ...intent, language: null } },
    { ...command, intent: { ...intent, expectedVersion: 0 } },
    { ...command, intent: { ...intent, expectedVersion: 1.5 } },
    { ...command, intent: { ...intent, expectedVersion: 9007199254740992 } },
    { ...command, intent: { ...intent, tokenDigest: "AB".repeat(32) } },
    { ...command, intent: { ...intent, token: "raw" } },
    { ...command, intent: { ...intent, actorId: id(5) } },
  ])("rejects malformed reservation %# without changes", async (input) =>
    expect(await run(refuse(reserve(input)), unchanged)).toBe(true),
  );
  it("rejects a wrong trusted instance", async () =>
    expect(
      await run(
        refuse(
          `public.fn_instance_invitation_email_reserve(${json({ ...command, instanceId: id(999) })})`,
          "EB_DENIED",
          "42501",
        ),
        unchanged,
      ),
    ).toBe(true));
  it.each([2, 3, 4, 6])(
    "rejects member/nonmember/budget-owner actor %i",
    async (actor) =>
      expect(
        await run(
          refuse(
            reserve({
              ...command,
              actorId: id(actor),
              sessionId: id(actor + 100),
            }),
            "EB_DENIED",
            "42501",
          ),
          unchanged,
        ),
      ).toBe(true),
  );
  it.each([
    `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
    `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id='${id(1)}';`,
    `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(1)}';`,
    `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
    `UPDATE auth.sessions SET not_after=clock_timestamp() WHERE id='${id(101)}';`,
  ])("rejects retired current identity or session %#", async (setup) =>
    expect(
      await run(
        refuse(reserve(), "EB_UNAUTHENTICATED", "42501"),
        unchanged,
        setup,
      ),
    ).toBe(true),
  );
  it("does not accept another user's live session", async () =>
    expect(
      await run(
        refuse(
          reserve({ ...command, sessionId: id(105) }),
          "EB_UNAUTHENTICATED",
          "42501",
        ),
        unchanged,
      ),
    ).toBe(true));
  it.each([
    `UPDATE public.invitations SET expires_at=clock_timestamp();`,
    `UPDATE public.invitations SET accepted_at=clock_timestamp(),accepted_by='${id(2)}';`,
    `UPDATE public.invitations SET revoked_at=clock_timestamp();`,
    `UPDATE public.invitations SET declined_at=clock_timestamp();`,
    `UPDATE public.invitations SET token_digest='${"cd".repeat(32)}';`,
    `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
  ])("refuses invalid link/lifecycle or current role %#", async (setup) =>
    expect(
      await run(refuse(reserve(), "EB_DENIED", "42501"), unchanged, setup),
    ).toBe(true),
  );
  it("rechecks original issuer authority when a different administrator sends", async () =>
    expect(
      await run(
        refuse(
          reserve({ ...command, actorId: id(5), sessionId: id(105) }),
          "EB_DENIED",
          "42501",
        ),
        unchanged,
        `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      ),
    ).toBe(true));
  it("refuses a changed invitation version", async () =>
    expect(
      await run(
        refuse(reserve(), "EB_VERSION_CONFLICT", "P0001"),
        unchanged,
        "UPDATE public.invitations SET version=2;",
      ),
    ).toBe(true));
  it.each([
    { recipient: "other@example.test" },
    { language: "es" },
    { tokenDigest: "cd".repeat(32) },
    { expectedVersion: 2 },
    { invitationId: id(931) },
  ])(
    "refuses replacement intent under the original request %#",
    async (change) =>
      expect(
        await run(
          refuse(
            reserve({ ...command, intent: { ...intent, ...change } }),
            "EB_DUPLICATE_REQUEST_MISMATCH",
          ),
          unchanged,
          save(),
        ),
      ).toBe(true),
  );
  it("a different explicit request has its own bounded permit", async () => {
    const output = await run(
      save(reserve({ ...command, intent: { ...intent, requestId: id(2701) } })),
      `jsonb_build_array(${saved()}->'dispatch',(SELECT count(*) FROM eb_private.instance_invitation_emails))`,
      save(),
    );
    expect(output).toEqual([true, 2]);
  });
  it.each(["accepted", "rejected", "unknown"])(
    "records %s exactly once without another send",
    async (stateValue) => {
      const result = await run(
        save(finish({ state: stateValue }), "first") +
          save(finish({ state: stateValue }), "second") +
          save(reserve(), "replay"),
        `jsonb_build_array(${saved("first")},${saved("second")},${saved("replay")})`,
        save(),
      );
      const [first, second, replay] = result as unknown[];
      expect(instanceInvitationEmailReceiptSchema.parse(first).state).toBe(
        stateValue,
      );
      expect(second).toEqual(first);
      expect(replay).toEqual({ dispatch: false, receipt: first });
    },
  );
  it("refuses to replace a known provider outcome", async () =>
    expect(
      await run(
        refuse(finish({ state: "rejected" }), "EB_DUPLICATE_REQUEST_MISMATCH"),
        unchanged,
        save() + save(finish(), "finished"),
      ),
    ).toBe(true));
  it.each([
    { requestId: id(999) },
    { actorId: id(5) },
    { instanceId: id(999) },
    { attemptToken: id(999) },
  ])("refuses foreign completion %#", async (override) =>
    expect(
      await run(
        refuse(finish(override), "EB_DENIED", "42501"),
        unchanged,
        save(),
      ),
    ).toBe(true),
  );
  it.each([
    { attemptToken: "bad" },
    { state: "attempting" },
    { state: null },
    { completedAt: "2026-11-15T10:00:00.000Z" },
    { providerResponse: "private" },
  ])("refuses malformed completion %#", async (override) =>
    expect(await run(refuse(finish(override)), unchanged, save())).toBe(true),
  );
  it("records an already-authorized provider outcome after role loss and revocation", async () => {
    const output = await run(
      save(finish(), "finished"),
      saved("finished"),
      save() +
        `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';UPDATE public.invitations SET revoked_at=clock_timestamp(),version=2;`,
    );
    expect(instanceInvitationEmailReceiptSchema.parse(output).state).toBe(
      "accepted",
    );
  });
  it("recovers the original result after the invitation expires without reauthorizing send", async () => {
    const output = await run(
      save(reserve(), "replay"),
      saved("replay"),
      save() +
        save(finish(), "finished") +
        "UPDATE public.invitations SET expires_at=clock_timestamp();",
    );
    expect(instanceInvitationEmailAttemptSchema.parse(output)).toMatchObject({
      dispatch: false,
      receipt: { state: "accepted" },
    });
  });
  it("reads null when the exact actor has no recorded attempt", async () =>
    expect(await run(save(read()), saved(), "", claims())).toBeNull());
  it("reads the original accepted outcome without exposing the attempt token", async () => {
    const output = await run(
      save(read(), "read"),
      `jsonb_build_array(${saved("read")},${saved("finished")})`,
      save() + save(finish(), "finished"),
      claims(),
    );
    const [first, second] = output as unknown[];
    expect(first).toEqual(second);
    expect(first).not.toHaveProperty("attemptToken");
  });
  it("keeps original-result recovery private to the initiating administrator", async () =>
    expect(await run(save(read()), saved(), save(), claims(5))).toBeNull());
  it("checks exact recovery intent", async () =>
    expect(
      await run(
        refuse(
          read({ ...intent, recipient: "other@example.test" }),
          "EB_DUPLICATE_REQUEST_MISMATCH",
        ),
        unchanged,
        save(),
        claims(),
      ),
    ).toBe(true));
  it("refuses historical recovery after administrator removal", async () =>
    expect(
      await run(
        refuse(read(), "EB_DENIED", "42501"),
        unchanged,
        save() +
          `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
        claims(),
      ),
    ).toBe(true));
  it("turns a stale unfinished read into uncertainty without reissuing a permit", async () => {
    const output = await run(
      save(reserve(), "replay"),
      `jsonb_build_array(${saved("replay")},(SELECT state FROM eb_private.instance_invitation_emails))`,
      save() +
        "UPDATE eb_private.instance_invitation_emails SET attempted_at=attempted_at-interval '31 seconds';",
    );
    const [replay, stored] = output as unknown[];
    expect(instanceInvitationEmailAttemptSchema.parse(replay)).toMatchObject({
      dispatch: false,
      receipt: { state: "unknown" },
    });
    expect(stored).toBe("attempting");
  });
  it("allows late confirmation of the same unfinished attempt", async () => {
    const output = await run(
      save(finish(), "finished"),
      saved("finished"),
      save() +
        "UPDATE eb_private.instance_invitation_emails SET attempted_at=attempted_at-interval '31 seconds';",
    );
    expect(instanceInvitationEmailReceiptSchema.parse(output).state).toBe(
      "accepted",
    );
  });
  it.each(
    ["anon", "authenticated", "service_role"].flatMap((role) =>
      [
        "SELECT 1 FROM eb_private.instance_invitation_emails",
        "INSERT INTO eb_private.instance_invitation_emails DEFAULT VALUES",
        "UPDATE eb_private.instance_invitation_emails SET state='accepted'",
        "DELETE FROM eb_private.instance_invitation_emails",
      ].map((operation) => ({ role, operation })),
    ),
  )("denies private operation %#", async ({ role, operation }) => {
    const result =
      await database.sql(`BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN
      EXECUTE ${json(operation)}#>>'{}';
      RAISE EXCEPTION 'Private operation unexpectedly allowed';
      EXCEPTION WHEN insufficient_privilege THEN PERFORM set_config('synthetic.denied','yes',true);END;
      END $assert$;RESET ROLE;SELECT current_setting('synthetic.denied');ROLLBACK;`);
    expect(result.split("\n").at(-2)).toBe("yes");
  });
  it("limits public execution to the intended roles and denies all private helpers", async () => {
    const output = await database.sql(`SELECT jsonb_build_array(
      has_function_privilege('authenticated','public.fn_instance_invitation_email_read(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_instance_invitation_email_reserve(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_instance_invitation_email_finish(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','public.fn_instance_invitation_email_reserve(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','public.fn_instance_invitation_email_finish(jsonb)','EXECUTE'),
      has_function_privilege('anon','public.fn_instance_invitation_email_read(jsonb)','EXECUTE'),
      has_function_privilege('service_role','eb_private.fn_instance_invitation_email_intent(jsonb)','EXECUTE'));`);
    expect(JSON.parse(output)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
  it("accepts a replacement live session only for reading the same reserved intent", async () => {
    const output = await run(
      save(reserve({ ...command, sessionId: id(111) }), "replay"),
      saved("replay"),
      save() +
        `DELETE FROM auth.sessions WHERE id='${id(101)}';INSERT INTO auth.sessions(id,user_id) VALUES('${id(111)}','${id(1)}');`,
    );
    expect(instanceInvitationEmailAttemptSchema.parse(output)).toMatchObject({
      dispatch: false,
      receipt: { state: "attempting" },
    });
  });
  it("refuses reservation replay for a foreign stored instance", async () =>
    expect(
      await run(
        refuse(reserve(), "EB_DENIED", "42501"),
        unchanged,
        save() +
          `UPDATE eb_private.identity_state SET instance_id='${id(999)}';` +
          captureInstance,
      ),
    ).toBe(true));
  it("refuses receipt recovery for a foreign stored instance", async () =>
    expect(
      await run(
        refuse(read(), "EB_DENIED", "42501"),
        unchanged,
        save() +
          `UPDATE eb_private.identity_state SET instance_id='${id(999)}';` +
          captureInstance,
        claims(),
      ),
    ).toBe(true));
  it("does not replay a permit after its session is removed", async () =>
    expect(
      await run(
        refuse(reserve(), "EB_UNAUTHENTICATED", "42501"),
        unchanged,
        save() + `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
      ),
    ).toBe(true));
  it("does not replay a permit after administrator role loss", async () =>
    expect(
      await run(
        refuse(reserve(), "EB_DENIED", "42501"),
        unchanged,
        save() +
          `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      ),
    ).toBe(true));
  it("refuses an unknown invitation without effects", async () =>
    expect(
      await run(
        refuse(
          reserve({ ...command, intent: { ...intent, invitationId: id(999) } }),
          "EB_DENIED",
          "42501",
        ),
        unchanged,
      ),
    ).toBe(true));
  it("requires current membership for receipt recovery", async () =>
    expect(
      await run(
        refuse(read(), "EB_MEMBERSHIP_REQUIRED", "42501"),
        unchanged,
        "",
        claims(3),
      ),
    ).toBe(true));
  it("validates a raw-token-free original-result request", async () =>
    expect(
      await run(
        refuse(read({ ...intent, token: "raw" })),
        unchanged,
        save(),
        claims(),
      ),
    ).toBe(true));
  it("commits exactly one dispatch permit under concurrent duplicate requests", async () => {
    const race = await DisposableDatabase.create();
    try {
      await initialize(race);
      await race.sql(`${fixture}${seed}`);
      const reference = await race.sql(
        "SELECT instance_id::text FROM eb_private.identity_state WHERE singleton",
      );
      const expression = reserve().replaceAll(instance, `'${reference}'::uuid`);
      const results = await synchronizedSql(
        race,
        "READ COMMITTED",
        [0, 1].map(() => ({
          prepare: "",
          run: `${service}SELECT ${expression};`,
        })),
      );
      const outputs = results.map((value) =>
        instanceInvitationEmailAttemptSchema.parse(JSON.parse(value)),
      );
      expect(outputs.map((value) => value.dispatch).sort()).toEqual([
        false,
        true,
      ]);
      expect(outputs[0]!.receipt).toEqual(outputs[1]!.receipt);
      expect(
        await race.sql(
          "SELECT count(*) FROM eb_private.instance_invitation_emails",
        ),
      ).toBe("1");
    } finally {
      await race.dispose();
    }
  });
  it.each(["deletion", "expiry update"])(
    "holds the authenticated session against %s until the reservation commits",
    async (change) => {
      const race = await DisposableDatabase.create();
      let control: Promise<string> | undefined,
        holder: Promise<string> | undefined,
        deletion: Promise<string> | undefined;
      const waitFor = async (query: string, expected: string) => {
        for (let n = 0; n < 100; n++) {
          if ((await race.sql(query)) === expected) return;
          await setTimeout(25);
        }
        throw new Error("Email session barrier timed out");
      };
      try {
        await initialize(race);
        await race.sql(`${fixture}${seed}`);
        const reference = await race.sql(
          "SELECT instance_id::text FROM eb_private.identity_state WHERE singleton",
        );
        control = race
          .sql(
            "SET application_name='synthetic-email-barrier';SELECT pg_advisory_lock(90214);SELECT pg_sleep(20)",
          )
          .then(
            () => "expired",
            () => "cancelled",
          );
        await waitFor(
          "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90214 AND granted",
          "1",
        );
        holder = race.sql(
          `SET application_name='synthetic-email-reserve';BEGIN;${service}SELECT ${reserve().replaceAll(instance, `'${reference}'::uuid`)};SELECT pg_advisory_xact_lock_shared(90214);COMMIT;`,
        );
        await waitFor(
          "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90214 AND NOT granted",
          "1",
        );
        deletion = race.sql(
          `SET application_name='synthetic-email-session-delete';${change === "deletion" ? "DELETE FROM auth.sessions" : "UPDATE auth.sessions SET not_after=clock_timestamp()"} WHERE id='${id(101)}' RETURNING id;`,
        );
        await waitFor(
          "SELECT count(*) FROM pg_stat_activity WHERE application_name='synthetic-email-session-delete' AND wait_event_type='Lock'",
          "1",
        );
        expect(
          await race.sql(
            "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name='synthetic-email-barrier' AND datname=current_database() AND usename=current_user AND pid<>pg_backend_pid()",
          ),
        ).toBe("t");
        await holder;
        expect(await deletion).toContain(id(101));
        expect(await control).toBe("cancelled");
        expect(
          await race.sql(
            "SELECT count(*) FROM eb_private.instance_invitation_emails",
          ),
        ).toBe("1");
      } finally {
        await Promise.allSettled([control, holder, deletion]);
        await race.dispose();
      }
    },
  );
});
