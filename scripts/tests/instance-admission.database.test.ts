import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  instanceAdmissionIdentitySchema,
  instanceAdmissionReceiptSchema,
  instanceEnrollmentResultSchema,
} from "../../packages/core/src/instance-admission.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
const invitationId = id(920),
  requestId = id(2600),
  digest = "de".repeat(32);
const enroll = {
  command: "instance-invitation.enroll",
  requestId,
  invitationId,
  tokenDigest: digest,
  email: "new@example.test",
};
const instance =
  "(SELECT instance_id FROM eb_private.identity_state WHERE singleton)";
const enrolled =
  "(SELECT user_id FROM eb_private.instance_invitation_enrollments WHERE request_id='" +
  requestId +
  "')";
const seed = `UPDATE auth.users SET email='member' || right(id::text,1) || '@example.test',email_confirmed_at=clock_timestamp();
 INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at) VALUES('${invitationId}','${digest}','${id(1)}',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour');`;
const state = `jsonb_build_array(${["public.invitations", "public.mutation_receipts", "public.access_audit", "public.notifications", "public.notification_deliveries", "public.scope_revisions", "public.scope_changes", "public.change_delivery", "public.instance_members", "public.budget_access", "eb_private.instance_invitation_enrollments", "auth.users"].map((t) => `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM ${t} t)`).join(",")})`;
const unchanged = `${state}=current_setting('synthetic.before')::jsonb`;
const service = "SET LOCAL ROLE service_role;";
const save = (expression: string, key = "result") =>
  `SELECT set_config('synthetic.${key}',(${expression})::text,true);`;
const saved = (key = "result") => `current_setting('synthetic.${key}')::jsonb`;
const enrollment = (input: unknown = enroll) =>
  `public.fn_instance_invitation_enroll(${json(input)})`;
const admission = (actor = 3, overrides: Record<string, unknown> = {}) =>
  `public.fn_instance_invitation_admit(${json({ command: "instance-invitation.admit", requestId, invitationId, tokenDigest: digest, actorId: id(actor), proof: { kind: "authenticated", sessionId: id(actor + 100) }, ...overrides })} || jsonb_build_object('instanceId',${instance}))`;
// The service role cannot inspect private instance state: capture it before assuming the role.
const scoped = (expression: string) =>
  expression
    .replaceAll(instance, "current_setting('synthetic.instance')::uuid")
    .replaceAll(enrolled, "current_setting('synthetic.enrolled')::uuid");
const admitEnrolled = `public.fn_instance_invitation_admit(jsonb_build_object('command','instance-invitation.admit','requestId','${requestId}',
 'invitationId','${invitationId}','tokenDigest','${digest}','actorId',${enrolled},'instanceId',${instance},'proof',jsonb_build_object('kind','enrolled')))`;
const refuse = (
  expression: string,
  message = "EB_INVALID_INPUT",
  code = "22023",
) =>
  `DO $assert$ BEGIN BEGIN PERFORM ${scoped(expression)};EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected admission refusal';END $assert$;`;
const provision = `INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data) SELECT user_id,email,clock_timestamp(),
 jsonb_build_object('essential_budget_enrollment',jsonb_build_object('requestId',request_id,'invitationId',invitation_id,'instanceId',instance_id))
 FROM eb_private.instance_invitation_enrollments WHERE request_id='${requestId}';`;
const enrollSetup = `${save(enrollment(), "enrollment")}${save(enrolled, "enrolled")}${provision}`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}
describe("protected instance admission database boundary", () => {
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
        await database.sql(`\\set QUIET on\nBEGIN;${fixture}${seed}${setup}
 SELECT set_config('synthetic.instance',${instance}::text,true);SELECT set_config('synthetic.before',(${state})::text,true);
 ${role}${scoped(body)}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`)
      )
        .split("\n")
        .at(-1) ?? "",
    );
  it("refuses a used link after accepted account deletion", async () => {
    expect(
      await run(
        refuse(enrollment(), "EB_DENIED", "42501"),
        unchanged,
        `UPDATE public.invitations SET accepted_at=clock_timestamp(),accepted_by='${id(3)}';DELETE FROM auth.users WHERE id='${id(3)}';`,
      ),
    ).toBe(true);
  });
  it("reserves exactly one server-owned UUID without creating an account or membership", async () => {
    const result = await run(
      save(enrollment()),
      `jsonb_build_array(${saved()},(SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.instance_members),(SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes))`,
    );
    const [receipt, ...counts] = result as unknown[];
    expect(instanceEnrollmentResultSchema.parse(receipt)).toMatchObject({
      command: enroll.command,
      requestId,
      invitationId,
      email: enroll.email,
    });
    expect(counts).toEqual([6, 5, 0, 0]);
  });
  it("replays the same enrollment identity and time", async () => {
    expect(
      await run(
        save(enrollment(), "first") + save(enrollment()),
        `${saved()}=${saved("first")}`,
      ),
    ).toBe(true);
  });
  it.each([
    null,
    [],
    {},
    { ...enroll, command: "wrong" },
    { ...enroll, requestId: "wrong" },
    { ...enroll, invitationId: null },
    { ...enroll, tokenDigest: "DE".repeat(32) },
    { ...enroll, tokenDigest: 3 },
    { ...enroll, email: "NEW@example.test" },
    { ...enroll, email: " new@example.test" },
    { ...enroll, email: "bad" },
    { ...enroll, email: null },
    { ...enroll, email: "a".repeat(250) + "@example.test" },
    { ...enroll, password: "private" },
    { ...enroll, userId: id(3) },
    { ...enroll, role: "administrator" },
  ])("rejects malformed enrollment %# without effects", async (input) => {
    expect(await run(refuse(enrollment(input)), unchanged)).toBe(true);
  });
  it("refuses a changed email under the original request", async () => {
    expect(
      await run(
        refuse(
          enrollment({ ...enroll, email: "changed@example.test" }),
          "EB_DUPLICATE_REQUEST_MISMATCH",
        ),
        unchanged,
        save(enrollment()),
      ),
    ).toBe(true);
  });
  it("refuses a second new-account reservation for the same invitation", async () => {
    expect(
      await run(
        refuse(
          enrollment({ ...enroll, requestId: id(2601) }),
          "EB_VERSION_CONFLICT",
          "P0001",
        ),
        unchanged,
        save(enrollment()),
      ),
    ).toBe(true);
  });
  it.each([
    "revoked",
    "expired",
    "accepted",
    "declined",
    "budget",
    "named",
    "issuer-member",
    "issuer-banned",
    "issuer-disabled",
  ])("does not enroll or admit from %s authority", async (kind) => {
    const changes: Record<string, string> = {
      revoked: "UPDATE public.invitations SET revoked_at=clock_timestamp();",
      expired:
        "UPDATE public.invitations SET created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour';",
      accepted: `UPDATE public.invitations SET accepted_at=clock_timestamp(),accepted_by='${id(2)}';`,
      declined: "UPDATE public.invitations SET declined_at=clock_timestamp();",
      budget: `UPDATE public.invitations SET budget_id='${budget}',budget_role='view';`,
      named: `UPDATE public.invitations SET invitation_kind='named',token_digest=NULL,recipient_email='new@example.test',budget_id='${budget}',budget_role='view';`,
      "issuer-member": `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      "issuer-banned": `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(1)}';`,
      "issuer-disabled": `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
    };
    expect(
      await run(
        refuse(enrollment(), "EB_DENIED", "42501") +
          refuse(admission(), "EB_DENIED", "42501"),
        unchanged,
        changes[kind],
      ),
    ).toBe(true);
  });
  it("rejects the wrong digest and missing invitation without reservation", async () => {
    expect(
      await run(
        refuse(
          enrollment({ ...enroll, tokenDigest: "ab".repeat(32) }),
          "EB_DENIED",
          "42501",
        ) +
          refuse(
            enrollment({ ...enroll, invitationId: id(921) }),
            "EB_DENIED",
            "42501",
          ),
        unchanged,
      ),
    ).toBe(true);
  });
  it("admits the confirmed enrolled identity atomically as an ordinary member", async () => {
    const r = await run(
      save(admitEnrolled),
      `jsonb_build_array(${saved()},(SELECT role FROM public.instance_members WHERE user_id=${enrolled}),
 (SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM public.access_audit WHERE action='accept'),(SELECT accepted_by=${enrolled} AND version=2 FROM public.invitations),
 (SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes),(SELECT count(*) FROM public.mutation_receipts))`,
      enrollSetup,
    );
    const [receipt, role, grants, audit, accepted, audience, receipts] =
      r as unknown[];
    const parsed = instanceAdmissionReceiptSchema.parse(receipt);
    expect(parsed).toMatchObject({
      command: "instance-invitation.admit",
      requestId,
      invitationId,
      invitationVersion: 2,
      scopeRevision: 1,
      membershipCreated: true,
    });
    expect([role, grants, audit, accepted, receipts]).toEqual([
      "member",
      4,
      1,
      true,
      1,
    ]);
    expect(audience).toEqual([id(1), id(5), parsed.actorId].sort());
  });
  it("Auth creation alone does not grant membership", async () => {
    expect(
      await run(
        "",
        `jsonb_build_array((SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.instance_members),(SELECT count(*) FROM public.mutation_receipts),(SELECT accepted_at IS NULL FROM public.invitations))`,
        enrollSetup,
      ),
    ).toEqual([7, 5, 0, true]);
  });
  it.each([
    "missing-account",
    "unconfirmed",
    "wrong-email",
    "missing-marker",
    "wrong-request",
    "wrong-instance",
    "user-metadata-only",
    "disabled",
    "banned",
    "deleted",
  ])("refuses enrolled proof after %s", async (kind) => {
    const changes: Record<string, string> = {
      "missing-account": `DELETE FROM auth.users WHERE id=${enrolled};`,
      unconfirmed: `UPDATE auth.users SET email_confirmed_at=NULL WHERE id=${enrolled};`,
      "wrong-email": `UPDATE auth.users SET email='different@example.test' WHERE id=${enrolled};`,
      "missing-marker": `UPDATE auth.users SET raw_app_meta_data='{}' WHERE id=${enrolled};`,
      "wrong-request": `UPDATE auth.users SET raw_app_meta_data=jsonb_set(raw_app_meta_data,'{essential_budget_enrollment,requestId}',to_jsonb('${id(2602)}'::text)) WHERE id=${enrolled};`,
      "wrong-instance": `UPDATE auth.users SET raw_app_meta_data=jsonb_set(raw_app_meta_data,'{essential_budget_enrollment,instanceId}',to_jsonb('${id(2602)}'::text)) WHERE id=${enrolled};`,
      "user-metadata-only": `UPDATE auth.users SET raw_user_meta_data=raw_app_meta_data,raw_app_meta_data='{}' WHERE id=${enrolled};`,
      disabled: `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id=${enrolled};`,
      banned: `UPDATE auth.users SET banned_until='infinity' WHERE id=${enrolled};`,
      deleted: `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id=${enrolled};`,
    };
    expect(
      await run(
        refuse(
          admitEnrolled,
          ["missing-account", "disabled", "banned", "deleted"].includes(kind)
            ? "EB_UNAUTHENTICATED"
            : "EB_DENIED",
          "42501",
        ),
        unchanged,
        enrollSetup + changes[kind],
      ),
    ).toBe(true);
  });
  it.each([1, 2, 3, 5])(
    "preserves existing actor %s role without granting budget access",
    async (actor) => {
      const result = await run(
        save(admission(actor)),
        `jsonb_build_array(${saved()},(SELECT role FROM public.instance_members WHERE user_id='${id(actor)}'),(SELECT count(*) FROM public.budget_access))`,
      );
      const [receipt, role, grants] = result as unknown[];
      expect(instanceAdmissionReceiptSchema.parse(receipt)).toMatchObject({
        actorId: id(actor),
        membershipCreated: actor === 3,
      });
      expect(role).toBe([1, 5].includes(actor) ? "administrator" : "member");
      expect(grants).toBe(4);
    },
  );
  it.each([
    "missing-session",
    "foreign-session",
    "expired-session",
    "disabled",
    "banned",
    "deleted",
  ])("rejects authenticated proof after %s", async (kind) => {
    const changes: Record<string, string> = {
      "missing-session": `DELETE FROM auth.sessions WHERE id='${id(103)}';`,
      "foreign-session": `UPDATE auth.sessions SET user_id='${id(2)}' WHERE id='${id(103)}';`,
      "expired-session": `UPDATE auth.sessions SET not_after=clock_timestamp() WHERE id='${id(103)}';`,
      disabled: `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(3)}';`,
      banned: `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(3)}';`,
      deleted: `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(3)}';`,
    };
    expect(
      await run(
        refuse(admission(), "EB_UNAUTHENTICATED", "42501"),
        unchanged,
        changes[kind],
      ),
    ).toBe(true);
  });
  it("returns gateway-derived identity before instance membership", async () => {
    const result = await run(
      save("public.fn_instance_admission_identity('{}')"),
      saved(),
      "",
      claims(3),
    );
    expect(instanceAdmissionIdentitySchema.parse(result)).toMatchObject({
      actorId: id(3),
      sessionId: id(103),
      email: "member3@example.test",
    });
  });
  it("rejects supplied identity in the self-read", async () => {
    expect(
      await run(
        refuse(
          `public.fn_instance_admission_identity(${json({ actorId: id(2) })})`,
        ),
        unchanged,
        "",
        claims(3),
      ),
    ).toBe(true);
  });
  it("reconciles historical acceptance without restoring removed membership", async () => {
    const setup =
      save(admission(), "original") +
      `DELETE FROM public.instance_members WHERE user_id='${id(3)}';UPDATE public.invitations SET expires_at=clock_timestamp()-interval '1 second';`;
    expect(
      await run(
        save(admission()),
        `jsonb_build_array(${saved()}=${saved("original")},${unchanged},(SELECT count(*) FROM public.instance_members WHERE user_id='${id(3)}'))`,
        setup,
      ),
    ).toEqual([true, true, 0]);
  });
  it("allows a fresh live session to reconcile the same authenticated intent", async () => {
    expect(
      await run(
        save(
          admission(3, {
            proof: { kind: "authenticated", sessionId: id(503) },
          }),
        ),
        `${saved()}=${saved("original")}`,
        save(admission(), "original") +
          `DELETE FROM auth.sessions WHERE id='${id(103)}';INSERT INTO auth.sessions(id,user_id) VALUES('${id(503)}','${id(3)}');`,
      ),
    ).toBe(true);
  });
  it("rejects original request reuse with another valid invitation", async () => {
    const setup =
      save(admission()) +
      `INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at) VALUES('${id(921)}','${"ab".repeat(32)}','${id(1)}',clock_timestamp(),clock_timestamp()+interval '1 hour');`;
    expect(
      await run(
        refuse(
          admission(3, { invitationId: id(921), tokenDigest: "ab".repeat(32) }),
          "EB_DUPLICATE_REQUEST_MISMATCH",
        ),
        unchanged,
        setup,
      ),
    ).toBe(true);
  });
  it("does not reuse a consumed invitation under a new request", async () => {
    expect(
      await run(
        refuse(admission(3, { requestId: id(2601) }), "EB_DENIED", "42501"),
        unchanged,
        save(admission()),
      ),
    ).toBe(true);
  });
  it("can accept an existing account independently of a reserved new identity", async () => {
    expect(
      await run(
        save(admission(3, { requestId: id(2601) })) +
          refuse(admitEnrolled, "EB_DENIED", "42501"),
        `jsonb_build_array((SELECT accepted_by FROM public.invitations),(SELECT count(*) FROM public.instance_members WHERE user_id=${enrolled}),(SELECT count(*) FROM auth.users))`,
        enrollSetup,
      ),
    ).toEqual([id(3), 0, 7]);
  });
  it("reconciles enrolled acceptance and enrollment after expiry without a second grant", async () => {
    expect(
      await run(
        save(admitEnrolled, "second") + save(enrollment(), "again"),
        `jsonb_build_array(${saved("second")}=${saved("original")},${saved("again")}=${saved("enrollment")},${unchanged})`,
        enrollSetup +
          save(admitEnrolled, "original") +
          "UPDATE public.invitations SET expires_at=clock_timestamp()-interval '1 second';",
      ),
    ).toEqual([true, true, true]);
  });
  it.each([1, 3, 5])(
    "rolls back all writes if personal revision %s overflows",
    async (actor) => {
      expect(
        await run(
          refuse(admission(), "EB_REVISION_OVERFLOW", "22003"),
          unchanged,
          `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(actor)}';`,
        ),
      ).toBe(true);
    },
  );
  it("rolls back invitation version overflow", async () => {
    expect(
      await run(
        refuse(admission(), "EB_VERSION_OVERFLOW", "22003"),
        unchanged,
        "UPDATE public.invitations SET version=9007199254740991;",
      ),
    ).toBe(true);
  });
  it.each([
    { proof: {} },
    { proof: { kind: "enrolled", sessionId: id(103) } },
    { proof: { kind: "authenticated" } },
    { proof: { kind: "authenticated", sessionId: "bad" } },
    { proof: { kind: "other" } },
    { actorId: null },
    { requestId: "bad" },
    { invitationId: "bad" },
    { tokenDigest: 3 },
    { password: "private" },
    { role: "administrator" },
  ])("rejects malformed finalization %#", async (overrides) => {
    expect(await run(refuse(admission(3, overrides)), unchanged)).toBe(true);
  });
  it("rejects cross-instance intent", async () => {
    const expression = admission().replace(
      `jsonb_build_object('instanceId',${instance})`,
      `jsonb_build_object('instanceId','${id(999)}')`,
    );
    expect(await run(refuse(expression, "EB_DENIED", "42501"), unchanged)).toBe(
      true,
    );
  });
  const notices = `INSERT INTO public.notifications(id,recipient_id,kind,invitation_id,read_at,actioned_at,response)
    VALUES('${id(930)}','${id(2)}','instance-invite','${invitationId}',NULL,NULL,NULL),
    ('${id(931)}','${id(2)}','instance-invite','${invitationId}','2026-01-01','2026-01-01','declined'),
    ('${id(932)}','${id(5)}','instance-invite','${invitationId}',NULL,NULL,NULL),
    ('${id(933)}','${id(2)}','system','${invitationId}',NULL,NULL,NULL);
    INSERT INTO public.notification_deliveries(recipient_id,notification_id,channel,target_key,state,sent_at)
    VALUES ${["pending", "sent", "uncertain", "failed", "skipped"].map((status) => `('${id(2)}','${id(930)}','email','${status}','${status}',${status === "sent" ? "'2026-01-01'" : "NULL"})`).join(",")};`;
  it("retires only matching actionable notices and pending delivery without changing response history", async () => {
    expect(
      await run(
        save(admission()),
        `jsonb_build_array(
      (SELECT jsonb_agg(jsonb_build_array(version,read_at IS NOT NULL,actioned_at IS NOT NULL,response) ORDER BY id) FROM public.notifications),
      (SELECT jsonb_agg(jsonb_build_array(target_key,state,error_code) ORDER BY target_key) FROM public.notification_deliveries),
      (SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes),
      (SELECT count(*) FROM public.change_delivery))`,
        notices,
      ),
    ).toEqual([
      [
        [2, false, true, null],
        [1, true, true, "declined"],
        [2, false, true, null],
        [1, false, false, null],
      ],
      [
        ["failed", "failed", null],
        ["pending", "skipped", "invitation_accepted"],
        ["sent", "sent", null],
        ["skipped", "skipped", null],
        ["uncertain", "uncertain", null],
      ],
      [id(1), id(2), id(3), id(5)],
      4,
    ]);
  });
  it("rolls back the entire grant when an actionable notice version overflows", async () => {
    expect(
      await run(
        refuse(admission(), "EB_VERSION_OVERFLOW", "22003"),
        unchanged,
        notices +
          `UPDATE public.notifications SET version=9007199254740991 WHERE id='${id(930)}';`,
      ),
    ).toBe(true);
  });
  it.each(["revocation", "expiry", "issuer-loss"])(
    "refuses enrolled finalization after %s during account setup",
    async (kind) => {
      const changes: Record<string, string> = {
        revocation:
          "UPDATE public.invitations SET revoked_at=clock_timestamp();",
        expiry:
          "UPDATE public.invitations SET expires_at=clock_timestamp()-interval '1 second';",
        "issuer-loss": `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      };
      expect(
        await run(
          refuse(admitEnrolled, "EB_DENIED", "42501"),
          unchanged,
          enrollSetup + changes[kind],
        ),
      ).toBe(true);
    },
  );
  it("does not reveal a historical receipt after issuer authority is removed", async () => {
    expect(
      await run(
        refuse(admission(), "EB_DENIED", "42501"),
        unchanged,
        save(admission()) +
          `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      ),
    ).toBe(true);
  });
  it("does not use a historical receipt after its authentication session is removed", async () => {
    expect(
      await run(
        refuse(admission(), "EB_UNAUTHENTICATED", "42501"),
        unchanged,
        save(admission()) + `DELETE FROM auth.sessions WHERE id='${id(103)}';`,
      ),
    ).toBe(true);
  });
  it("refuses an existing user's fabricated enrollment proof", async () => {
    expect(
      await run(
        refuse(
          admission(3, { proof: { kind: "enrolled" } }),
          "EB_DENIED",
          "42501",
        ),
        unchanged,
      ),
    ).toBe(true);
  });
  it("returns no identity after gateway session loss", async () => {
    expect(
      await run(
        refuse(
          "public.fn_instance_admission_identity('{}')",
          "EB_UNAUTHENTICATED",
          "42501",
        ),
        unchanged,
        `DELETE FROM auth.sessions WHERE id='${id(103)}';`,
        claims(3),
      ),
    ).toBe(true);
  });
  it("keeps all direct DML private and grants only the intended functions", async () => {
    expect(
      await run(
        "",
        `(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) r(name) WHERE n.nspname='eb_private' AND c.relname='instance_invitation_enrollments' AND has_table_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))`,
      ),
    ).toBe(0);
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const name of [
        "fn_instance_invitation_enroll",
        "fn_instance_invitation_admit",
        "fn_instance_admission_identity",
      ]) {
        expect(
          await run(
            "",
            `has_function_privilege('${role}','public.${name}(jsonb)','EXECUTE')`,
          ),
        ).toBe(
          name === "fn_instance_admission_identity"
            ? role === "authenticated"
            : role === "service_role",
        );
      }
    }
    expect(
      await run(
        "",
        `(SELECT bool_and(prosecdef AND proconfig=ARRAY['search_path=pg_catalog']) FROM pg_proc WHERE oid IN ('public.fn_instance_invitation_enroll(jsonb)'::regprocedure,'public.fn_instance_invitation_admit(jsonb)'::regprocedure,'public.fn_instance_admission_identity(jsonb)'::regprocedure))`,
      ),
    ).toBe(true);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "instance admission concurrency under %s",
  (isolation) => {
    it.each([
      "enroll-replay",
      "enroll-conflict",
      "accept-replay",
      "two-users",
      "issuer-loss",
      "session-loss",
      "revoke",
      "enrolled-proof-change",
      "enrolled-confirmation-change",
      "new-and-existing",
    ])("serializes %s", async (kind) => {
      const database = await DisposableDatabase.create();
      try {
        await initialize(database);
        await database.sql(
          fixture +
            seed +
            (kind.startsWith("enrolled-") || kind === "new-and-existing"
              ? enrollSetup
              : ""),
        );
        const participant = (operation: string) => ({
          prepare: `CREATE FUNCTION pg_temp.admission_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation} RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM IN ('EB_DENIED','EB_UNAUTHENTICATED') THEN RETURN 'denied';END IF;RAISE;WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;END $test$;`,
          run: "SELECT pg_temp.admission_race()",
        });
        const first =
          kind.startsWith("enrolled-") || kind === "new-and-existing"
            ? admitEnrolled
            : kind.startsWith("enroll")
              ? enrollment()
              : admission();
        const operations: Record<string, string> = {
          "enrolled-proof-change": `UPDATE auth.users SET raw_app_meta_data='{}' WHERE id=${enrolled};`,
          "enrolled-confirmation-change": `UPDATE auth.users SET email_confirmed_at=NULL WHERE id=${enrolled};`,
          "new-and-existing": `PERFORM ${admission(3, { requestId: id(2601) })};`,
          "enroll-replay": `PERFORM ${enrollment()};`,
          "enroll-conflict": `PERFORM ${enrollment({ ...enroll, requestId: id(2601) })};`,
          "accept-replay": `PERFORM ${admission()};`,
          "two-users": `PERFORM ${admission(2, { requestId: id(2601) })};`,
          "issuer-loss": `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
          "session-loss": `DELETE FROM auth.sessions WHERE id='${id(103)}';`,
          revoke: `${claims().replace("SET LOCAL ROLE authenticated; ", "").replace("SELECT set_config", "PERFORM set_config")}PERFORM public.fn_instance_invitation_mutate(${json({ command: "instance-invitation.revoke", requestId: id(2601), invitationId, expectedVersion: 1 })});`,
        };
        const outcomes = await synchronizedSql(database, isolation, [
          participant(`PERFORM ${first};`),
          participant(operations[kind] ?? ""),
        ]);
        expect(outcomes).toContain("committed");
        if (isolation === "REPEATABLE READ")
          expect(outcomes.filter((s) => s === "stale-snapshot")).toHaveLength(
            1,
          );
        else if (kind.endsWith("replay"))
          expect(outcomes).toEqual(["committed", "committed"]);
        else if (kind === "enroll-conflict")
          expect(outcomes.sort()).toEqual(["committed", "conflict"]);
        else if (["two-users", "revoke", "new-and-existing"].includes(kind))
          expect(outcomes.sort()).toEqual(["committed", "denied"]);
        else expect(outcomes[1]).toBe("committed");
        const accepted = await database.sql(
          `SELECT count(*) FROM public.access_audit WHERE action='accept';`,
        );
        expect(Number(accepted)).toBeLessThanOrEqual(1);
        if (kind.startsWith("enroll"))
          expect(
            await database.sql(
              "SELECT count(*) FROM eb_private.instance_invitation_enrollments;",
            ),
          ).toBe("1");
        if (kind === "two-users")
          expect(
            await database.sql(
              `SELECT count(*) FROM public.invitations WHERE accepted_by IN ('${id(2)}','${id(3)}') AND version=2;`,
            ),
          ).toBe("1");
      } finally {
        await database.dispose();
      }
    });
  },
);
