import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  instanceInvitationReceiptSchema,
  matchesInstanceInvitationReceipt,
} from "../../packages/core/src/instance-invitation-commands.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
const issue = {
  command: "instance-invitation.issue",
  requestId: id(2500),
  tokenDigest: "ab".repeat(32),
};
const revoke = {
  command: "instance-invitation.revoke",
  requestId: id(2501),
  invitationId: id(900),
  expectedVersion: 1,
};
const seed = `INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
 VALUES('${id(900)}','${"cd".repeat(32)}','${id(1)}','2020-01-01T00:00:00Z','2020-01-08T00:00:00Z');`;
const state = `jsonb_build_array(${["invitations", "mutation_receipts", "access_audit", "notifications", "notification_deliveries", "scope_revisions", "scope_changes", "change_delivery", "instance_members", "budget_access"].map((table) => `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.${table} t)`).join(",")})`;
const unchanged = `${state}=current_setting('synthetic.before')::jsonb`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
const save = (input: unknown = issue, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_instance_invitation_mutate(${json(input)})::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (input: unknown, message = "EB_INVALID_INPUT", code = "22023") =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_instance_invitation_mutate(${json(input)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected instance invitation refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}
describe("transactional instance invitation commands", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (
    body: string,
    query = saved(),
    setup = "",
    actor = 1,
  ): Promise<unknown> =>
    JSON.parse(
      (
        await sql(
          `BEGIN;${fixture}${setup}SELECT set_config('synthetic.before',(${state})::text,true);${claims(actor)}${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`,
        )
      )
        .split("\n")
        .at(-1) ?? "",
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it.each([1, 5])(
    "allows current administrator %s with no budget-ownership requirement",
    async (actor) => {
      const result = await run(
        save(),
        `jsonb_build_array(${saved()},(SELECT instance_id FROM eb_private.identity_state),${counts},
   (SELECT jsonb_build_array(token_digest,budget_id,budget_role,recipient_id,invitation_kind,version,extract(epoch FROM expires_at-created_at)) FROM public.invitations),
   (SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes),(SELECT count(*) FROM public.instance_members),(SELECT count(*) FROM public.budget_access))`,
        "",
        actor,
      );
      const [receipt, instance, actual, invitation, audience, members, grants] =
        result as unknown[];
      expect(instanceInvitationReceiptSchema.parse(receipt)).toMatchObject({
        invitationVersion: 1,
        role: "member",
        scopeRevision: 1,
      });
      expect(
        matchesInstanceInvitationReceipt(issue, receipt, id(actor), instance),
      ).toBe(true);
      expect(actual).toEqual([1, 1, 1, 2, 2]);
      expect(invitation).toEqual([
        issue.tokenDigest,
        null,
        null,
        null,
        "join-link",
        1,
        604800,
      ]);
      expect(audience).toEqual([id(1), id(5)]);
      expect(members).toBe(5);
      expect(grants).toBe(4);
    },
  );
  it("does not vary expiry with a daylight-saving time zone", async () => {
    expect(
      await run(
        `SET LOCAL TIME ZONE 'America/New_York';${save()}`,
        `(SELECT extract(epoch FROM expires_at-created_at) FROM public.invitations)`,
      ),
    ).toBe(604800);
  });
  it.each([2, 4, 6])(
    "refuses member or budget owner %s without changing state",
    async (actor) => {
      for (const input of [issue, revoke])
        expect(
          await run(
            refuse(input, "EB_DENIED", "42501"),
            unchanged,
            seed,
            actor,
          ),
        ).toBe(true);
    },
  );
  it("refuses a signed-in account without instance membership", async () => {
    expect(
      await run(
        refuse(issue, "EB_MEMBERSHIP_REQUIRED", "42501"),
        unchanged,
        "",
        3,
      ),
    ).toBe(true);
  });
  it.each([
    null,
    [],
    {},
    { ...issue, command: "instance-invitation.accept" },
    { ...issue, actorId: id(5) },
    { ...issue, instanceId: id(20) },
    { ...issue, role: "administrator" },
    { ...issue, expiresAt: "2030-01-01T00:00:00Z" },
    { ...issue, token: issue.tokenDigest },
    { ...issue, password: "synthetic" },
    { ...issue, requestId: "invalid" },
    ...[
      null,
      1,
      "a".repeat(63),
      "a".repeat(65),
      "AB".repeat(32),
      "x".repeat(64),
      "a".repeat(64) + "\n",
    ].map((tokenDigest) => ({ ...issue, tokenDigest })),
    { ...revoke, invitationId: "invalid" },
    { ...revoke, tokenDigest: issue.tokenDigest },
    ...[null, 0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1].map(
      (expectedVersion) => ({ ...revoke, expectedVersion }),
    ),
  ])("refuses malformed or broadened command %# atomically", async (input) => {
    expect(await run(refuse(input), unchanged, seed)).toBe(true);
  });
  it("replays exactly without replacing or refreshing a revoked issue", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE public.invitations SET revoked_at=clock_timestamp(),version=2;
   ${claims()}${save(issue, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},${counts},(SELECT version FROM public.invitations))`,
      ),
    ).toEqual([true, [1, 1, 1, 2, 2], 2]);
  });
  it("binds duplicate request identity to its original body and command", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...issue, tokenDigest: "ef".repeat(32) }, "EB_DUPLICATE_REQUEST_MISMATCH")}
   ${refuse({ ...revoke, requestId: issue.requestId }, "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        counts,
      ),
    ).toEqual([1, 1, 1, 2, 2]);
  });
  it("prevents digest reuse under another request or administrator", async () => {
    for (const actor of [1, 5])
      expect(
        await run(
          `${save()}RESET ROLE;${claims(actor)}
   ${refuse({ ...issue, requestId: id(2502) }, "EB_VERSION_CONFLICT", "P0001")}`,
          counts,
        ),
      ).toEqual([1, 1, 1, 2, 2]);
  });
  it("permits another administrator to revoke expired pending intent", async () => {
    const result = (await run(
      save(revoke),
      `jsonb_build_array(${saved()},(SELECT instance_id FROM eb_private.identity_state),${counts},
   (SELECT jsonb_build_array(version,revoked_at IS NOT NULL,accepted_at,declined_at) FROM public.invitations),
   (SELECT jsonb_build_array(budget_id,actor_id,subject_id,action,previous_role,next_role) FROM public.access_audit))`,
      seed,
      5,
    )) as unknown[];
    expect(
      matchesInstanceInvitationReceipt(revoke, result[0], id(5), result[1]),
    ).toBe(true);
    expect(result.slice(2)).toEqual([
      [1, 1, 1, 2, 2],
      [2, true, null, null],
      [null, id(5), null, "revoke", null, null],
    ]);
  });
  it("replays historical revocation after row deletion without recreating it", async () => {
    expect(
      await run(
        `${save(revoke)}RESET ROLE;DELETE FROM public.invitations;${claims()}${save(revoke, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},${counts})`,
        seed,
      ),
    ).toEqual([true, [0, 1, 1, 2, 2]]);
  });
  it("normalizes exact numeric versions before fingerprinting", async () => {
    const fractional = json(revoke).replace(
      '"expectedVersion":1',
      '"expectedVersion":1.0',
    );
    expect(
      await run(
        `${save(revoke)}SELECT set_config('synthetic.again',public.fn_instance_invitation_mutate(${fractional})::text,true);`,
        `jsonb_build_array(${saved()}=${saved("again")},${counts})`,
        seed,
      ),
    ).toEqual([true, [1, 1, 1, 2, 2]]);
  });
  it.each([
    "DELETE FROM public.invitations;",
    `UPDATE public.invitations SET budget_id='${budget}',budget_role='view';`,
    `UPDATE public.invitations SET budget_id='${budget}',budget_role='view',invitation_kind='named',token_digest=NULL,expires_at=NULL,recipient_email='recipient@example.invalid';`,
    "UPDATE public.invitations SET accepted_at=clock_timestamp();",
    "UPDATE public.invitations SET declined_at=clock_timestamp();",
    "UPDATE public.invitations SET revoked_at=clock_timestamp();",
  ])(
    "refuses inaccessible or terminal intent %# without changing other data",
    async (setup) => {
      expect(
        await run(
          refuse(revoke, "EB_DENIED", "42501"),
          unchanged,
          seed + setup,
        ),
      ).toBe(true);
    },
  );
  it("rejects stale versions and safe-integer overflow", async () => {
    expect(
      await run(
        refuse(
          { ...revoke, expectedVersion: 2 },
          "EB_VERSION_CONFLICT",
          "P0001",
        ),
        unchanged,
        seed,
      ),
    ).toBe(true);
    expect(
      await run(
        refuse(
          { ...revoke, expectedVersion: Number.MAX_SAFE_INTEGER },
          "EB_VERSION_OVERFLOW",
          "22003",
        ),
        unchanged,
        seed + "UPDATE public.invitations SET version=9007199254740991;",
      ),
    ).toBe(true);
  });
  it.each([
    "role",
    "membership",
    "session",
    "ban",
    "disabled",
    "deleted",
    "session-expired",
  ] as const)("rechecks %s before historical replay", async (kind) => {
    const changes = {
      role: `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      membership: `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
      session: `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
      ban: `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(1)}';`,
      disabled: `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
      deleted: `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(1)}';`,
      "session-expired": `UPDATE auth.sessions SET not_after='2020-01-01' WHERE user_id='${id(1)}';`,
    };
    const message =
      kind === "membership"
        ? "EB_MEMBERSHIP_REQUIRED"
        : kind === "role"
          ? "EB_DENIED"
          : "EB_UNAUTHENTICATED";
    for (const input of [issue, revoke])
      expect(
        await run(
          `${save(input)}RESET ROLE;${changes[kind]}${claims()}
   ${refuse(input, message, "42501")}`,
          counts,
          seed,
        ),
      ).toEqual([input === issue ? 2 : 1, 1, 1, 2, 2]);
  });
  const notices = `INSERT INTO public.notifications(id,recipient_id,kind,invitation_id,read_at,actioned_at,response)
  VALUES('${id(910)}','${id(2)}','instance-invite','${id(900)}',NULL,NULL,NULL),
  ('${id(911)}','${id(2)}','instance-invite','${id(900)}','2026-01-01','2026-01-01','declined'),
  ('${id(912)}','${id(5)}','instance-invite','${id(900)}',NULL,NULL,NULL),
  ('${id(913)}','${id(2)}','system','${id(900)}',NULL,NULL,NULL);
  INSERT INTO public.notification_deliveries(recipient_id,notification_id,channel,target_key,state,sent_at)
  VALUES ${["pending", "sent", "uncertain", "failed", "skipped"].map((status) => `('${id(2)}','${id(910)}','email','${status}','${status}',${status === "sent" ? "'2026-01-01'" : "NULL"})`).join(",")};`;
  it("preserves history and responses, skips only pending delivery and deduplicates audiences", async () => {
    expect(
      await run(
        save(revoke),
        `jsonb_build_array(
   (SELECT jsonb_agg(jsonb_build_array(version,read_at IS NOT NULL,actioned_at IS NOT NULL,response) ORDER BY id) FROM public.notifications),
   (SELECT jsonb_agg(jsonb_build_array(target_key,state,error_code) ORDER BY target_key) FROM public.notification_deliveries),
   (SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes),${counts})`,
        seed + notices,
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
        ["pending", "skipped", "invitation_cancelled"],
        ["sent", "sent", null],
        ["skipped", "skipped", null],
        ["uncertain", "uncertain", null],
      ],
      [id(1), id(2), id(5)],
      [1, 1, 1, 3, 3],
    ]);
  });
  it("rolls back revoke, audit and delivery when a notice version overflows", async () => {
    expect(
      await run(
        refuse(revoke, "EB_VERSION_OVERFLOW", "22003"),
        unchanged,
        seed +
          notices +
          `UPDATE public.notifications SET version=9007199254740991 WHERE id='${id(912)}';`,
      ),
    ).toBe(true);
  });
  it.each([1, 5])(
    "rolls back every effect when administrator %s revision overflows",
    async (actor) => {
      for (const input of [issue, revoke])
        expect(
          await run(
            refuse(input, "EB_REVISION_OVERFLOW", "22003"),
            unchanged,
            seed +
              notices +
              `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(actor)}';`,
          ),
        ).toBe(true);
    },
  );
  it("skips inactive co-administrators without exposing invitation material", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array((SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes),
   (SELECT bool_and(NOT (result ? 'tokenDigest') AND NOT (result ? 'token')) FROM public.mutation_receipts))`,
        `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(5)}';`,
      ),
    ).toEqual([[id(1)], true]);
  });
  it("hardens execution and keeps direct writes closed", async () => {
    for (const role of ["anon", "service_role"])
      await sql(`BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN
   PERFORM public.fn_instance_invitation_mutate(${json(issue)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;
   RAISE EXCEPTION 'Unexpected execution grant';END $assert$;ROLLBACK;`);
    expect(
      await run(
        `DO $assert$ BEGIN BEGIN DELETE FROM public.invitations;EXCEPTION WHEN insufficient_privilege THEN RETURN;END;
   RAISE EXCEPTION 'Unexpected direct DML';END $assert$;`,
        unchanged,
      ),
    ).toBe(true);
    expect(
      JSON.parse(
        await sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_instance_invitation_mutate(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "v", ["search_path=pg_catalog"]]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "instance invitation races under %s",
  (isolation) => {
    it.each([
      "issue-replay",
      "digest-reuse",
      "request-mismatch",
      "revoke-replay",
      "revoke-conflict",
      "administrator-loss",
    ] as const)("serializes %s", async (kind) => {
      const database = await DisposableDatabase.create();
      try {
        await initialize(database);
        await database.sql(fixture + seed);
        const mut = (input: unknown) =>
          `PERFORM public.fn_instance_invitation_mutate(${json(input)});`;
        const isRevoke = kind.startsWith("revoke");
        const participant = (operation: string, authenticated = true) => ({
          prepare: `CREATE FUNCTION pg_temp.invitation_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation} RETURN 'committed';
     EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;
     WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
     WHEN invalid_parameter_value THEN IF SQLERRM='EB_DUPLICATE_REQUEST_MISMATCH' THEN RETURN 'mismatch';END IF;RAISE;END $test$;
     GRANT EXECUTE ON FUNCTION pg_temp.invitation_race() TO authenticated;`,
          run: `${authenticated ? claims() : ""}SELECT pg_temp.invitation_race()`,
        });
        const other =
          kind === "administrator-loss"
            ? participant(
                `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
                false,
              )
            : participant(
                mut(
                  kind === "digest-reuse"
                    ? { ...issue, requestId: id(2502) }
                    : kind === "request-mismatch"
                      ? { ...issue, tokenDigest: "ef".repeat(32) }
                      : kind === "revoke-conflict"
                        ? { ...revoke, requestId: id(2502) }
                        : isRevoke
                          ? revoke
                          : issue,
                ),
              );
        const outcomes = await synchronizedSql(database, isolation, [
          participant(mut(isRevoke ? revoke : issue)),
          other,
        ]);
        expect(outcomes).toContain("committed");
        if (isolation === "REPEATABLE READ")
          expect(outcomes.filter((s) => s === "stale-snapshot")).toHaveLength(
            1,
          );
        else if (kind === "digest-reuse")
          expect(outcomes.sort()).toEqual(["committed", "conflict"]);
        else if (kind === "request-mismatch")
          expect(outcomes.sort()).toEqual(["committed", "mismatch"]);
        else if (kind === "revoke-conflict")
          expect(outcomes.sort()).toEqual(["committed", "denied"]);
        else if (kind === "administrator-loss")
          expect(outcomes[1]).toBe("committed");
        else expect(outcomes).toEqual(["committed", "committed"]);
        if (kind.endsWith("replay"))
          await database.sql(
            `BEGIN;${claims()}SELECT public.fn_instance_invitation_mutate(${json(isRevoke ? revoke : issue)});COMMIT;`,
          );
        const didIssue =
          kind === "administrator-loss"
            ? outcomes[0] === "committed"
            : !isRevoke;
        expect(JSON.parse(await database.sql(`SELECT ${counts};`))).toEqual([
          didIssue ? 2 : 1,
          didIssue || isRevoke ? 1 : 0,
          didIssue || isRevoke ? 1 : 0,
          didIssue || isRevoke ? 2 : 0,
          didIssue || isRevoke ? 2 : 0,
        ]);
        if (isRevoke)
          expect(
            await database.sql(
              `SELECT version FROM public.invitations WHERE id='${id(900)}';`,
            ),
          ).toBe("2");
        if (kind === "administrator-loss")
          expect(
            await database.sql(
              `SELECT role FROM public.instance_members WHERE user_id='${id(1)}';`,
            ),
          ).toBe(outcomes[1] === "committed" ? "member" : "administrator");
      } finally {
        await database.dispose();
      }
    });
  },
);
