import { readFileSync } from "node:fs";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
  matchesNotificationReadReceipt,
} from "../../packages/core/src/notification-read.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const stamp = "2026-11-14T00:00:00.000Z";
const command = notificationReadCommandSchema.parse({
  command: "notification.mark-read",
  requestId: id(2800),
  targets: [
    { notificationId: id(501), expectedVersion: 1 },
    { notificationId: id(502), expectedVersion: 5 },
  ],
});
const seed = `
  UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(2)}';
  INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at)
    VALUES('${id(600)}','named','${budget}','view','${id(1)}','${id(2)}','recipient@example.invalid','${stamp}');
  INSERT INTO public.notifications(id,recipient_id,kind,parameters,budget_id,invitation_id,version,created_at,updated_at,read_at) VALUES
    ('${id(501)}','${id(2)}','system','{"version":1,"title":"Synthetic unread"}','${budget}',NULL,1,'${stamp}','${stamp}',NULL),
    ('${id(502)}','${id(2)}','system','{"version":1,"title":"Synthetic read"}',NULL,NULL,5,'${stamp}','${stamp}','${stamp}'),
    ('${id(503)}','${id(2)}','budget-invite','{"version":1,"budgetName":"Synthetic invitation","permission":"view","actor":{"kind":"historical-user","id":"${id(1)}","label":"owner@example.invalid"}}','${budget}','${id(600)}',1,'${stamp}','${stamp}',NULL),
    ('${id(599)}','${id(6)}','system','{"version":1,"title":"Other recipient"}',NULL,NULL,1,'${stamp}','${stamp}',NULL);
  UPDATE public.scope_revisions SET revision=17 WHERE kind='personal' AND id='${id(2)}';`;
const state = `jsonb_build_array(
  (SELECT jsonb_agg(jsonb_build_array(id,version,read_at IS NOT NULL,response,actioned_at IS NOT NULL) ORDER BY id) FROM public.notifications),
  (SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id='${id(2)}'),
  (SELECT count(*) FROM public.mutation_receipts WHERE actor_id='${id(2)}'),
  (SELECT count(*) FROM public.scope_changes WHERE scope_kind='personal' AND scope_id='${id(2)}'),
  (SELECT count(*) FROM public.change_delivery WHERE scope_kind='personal' AND scope_id='${id(2)}'),
  (SELECT count(*) FROM public.access_audit),
  (SELECT count(*) FROM public.budget_access WHERE user_id='${id(2)}'))`;
const save = (input: unknown = command, key = "first") =>
  `SELECT set_config('synthetic.${key}',public.fn_notifications_mark_read(${json(input)})::text,true);`;
const saved = (key = "first") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (input: unknown, message = "EB_INVALID_INPUT", code = "22023") =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_notifications_mark_read(${json(input)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected read-state refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("atomic personal notification read-state commands", () => {
  let database: DisposableDatabase;
  let baseline: unknown;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (
    body: string,
    query = saved(),
    setup = "",
    identity = claims(2),
  ): Promise<unknown> =>
    JSON.parse(
      (
        await sql(
          `BEGIN;${fixture}${seed}${setup}${identity}${body}RESET ROLE;SELECT ${query};ROLLBACK;`,
        )
      )
        .split("\n")
        .at(-1) ?? "",
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
    baseline = await run("", state);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("confirms exact changed and no-op rows in original order with one private invalidation", async () => {
    const input = { ...command, targets: [...command.targets].reverse() };
    const result = z
      .tuple([notificationReadReceiptSchema, z.unknown(), z.array(z.unknown())])
      .parse(
        await run(
          save(input),
          `jsonb_build_array(${saved()},${state},
      (SELECT jsonb_agg(jsonb_build_object('kind',entity_kind,'id',entity_id,'operation',operation,'requestId',request_id)) FROM public.scope_changes WHERE scope_kind='personal' AND scope_id='${id(2)}'))`,
        ),
      );
    expect(matchesNotificationReadReceipt(input, result[0], id(2))).toBe(true);
    expect(result[0]).toMatchObject({ changedCount: 1, scopeRevision: 18 });
    expect(result[0].results[0]).toEqual({
      notificationId: id(502),
      version: 5,
      changed: false,
      readAt: stamp,
    });
    expect(result[0].results[1]).toMatchObject({
      notificationId: id(501),
      version: 2,
      changed: true,
    });
    expect(result[1]).toEqual([
      [
        [id(501), 2, true, null, false],
        [id(502), 5, true, null, false],
        [id(503), 1, false, null, false],
        [id(599), 1, false, null, false],
      ],
      18,
      1,
      1,
      1,
      0,
      1,
    ]);
    expect(result[2]).toEqual([
      {
        kind: "settings",
        id: id(2),
        operation: "invalidate",
        requestId: command.requestId,
      },
    ]);
  });
  it("replays the original committed receipt without repeating rows, revisions or events", async () => {
    const result = z
      .tuple([
        notificationReadReceiptSchema,
        notificationReadReceiptSchema,
        z.unknown(),
      ])
      .parse(
        await run(
          save() + save(command, "second"),
          `jsonb_build_array(${saved()},${saved("second")},${state})`,
        ),
      );
    expect(result[0]).toEqual(result[1]);
    expect(result[2]).toEqual(await run(save(), state));
  });
  it("normalizes integral JSON numbers before binding exact replay", async () => {
    const first = json(command).replace(
      '"expectedVersion":1',
      '"expectedVersion":1.00',
    );
    const result = z
      .tuple([notificationReadReceiptSchema, notificationReadReceiptSchema])
      .parse(
        await run(
          `SELECT set_config('synthetic.first',public.fn_notifications_mark_read(${first})::text,true);${save(command, "second")}`,
          `jsonb_build_array(${saved()},${saved("second")})`,
        ),
      );
    expect(result[0]).toEqual(result[1]);
  });
  it.each([
    { ...command, targets: [command.targets[0]] },
    { ...command, targets: [...command.targets].reverse() },
    {
      ...command,
      targets: [
        { notificationId: id(501), expectedVersion: 2 },
        command.targets[1],
      ],
    },
  ])(
    "rejects a reused request ID with different original intent %#",
    async (input) => {
      expect(
        await run(
          save() + refuse(input, "EB_DUPLICATE_REQUEST_MISMATCH"),
          state,
        ),
      ).toEqual(await run(save(), state));
    },
  );
  it.each([
    null,
    [],
    {},
    { ...command, actorId: id(6) },
    { ...command, all: true },
    { ...command, command: "notification.mark-all-read" },
    { ...command, requestId: "invalid" },
    { ...command, targets: null },
    { ...command, targets: {} },
    { ...command, targets: [] },
    { ...command, targets: [command.targets[0], command.targets[0]] },
    { ...command, targets: [null] },
    { ...command, targets: [{}] },
    {
      ...command,
      targets: [{ notificationId: "invalid", expectedVersion: 1 }],
    },
    { ...command, targets: [{ ...command.targets[0], readAt: stamp }] },
    ...[0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1].map(
      (expectedVersion) => ({
        ...command,
        targets: [{ notificationId: id(501), expectedVersion }],
      }),
    ),
    {
      ...command,
      targets: Array.from({ length: 101 }, (_, n) => ({
        notificationId: id(1000 + n),
        expectedVersion: 1,
      })),
    },
  ])(
    "refuses malformed or broadened input without any write %#",
    async (input) => {
      expect(await run(refuse(input), state)).toEqual(baseline);
    },
  );
  it.each([id(599), id(999)])(
    "rejects mixed own and foreign/missing selection %s atomically",
    async (notificationId) => {
      const input = {
        ...command,
        targets: [command.targets[0], { notificationId, expectedVersion: 1 }],
      };
      expect(await run(refuse(input, "EB_DENIED", "42501"), state)).toEqual(
        baseline,
      );
    },
  );
  it("keeps instance administration separate from another person's read state", async () => {
    expect(
      await run(refuse(command, "EB_DENIED", "42501"), state, "", claims(5)),
    ).toEqual(baseline);
  });
  it("rejects any stale target before changing another selected row", async () => {
    const input = {
      ...command,
      targets: [
        command.targets[0],
        { notificationId: id(502), expectedVersion: 4 },
      ],
    };
    expect(
      await run(refuse(input, "EB_VERSION_CONFLICT", "P0001"), state),
    ).toEqual(baseline);
  });
  it("preserves already-read timestamps and creates no new invalidation for a pure no-op", async () => {
    const input = { ...command, targets: [command.targets[1]] };
    const result = notificationReadReceiptSchema.parse(await run(save(input)));
    expect(result).toMatchObject({
      scopeRevision: 17,
      changedCount: 0,
      results: [
        { notificationId: id(502), readAt: stamp, version: 5, changed: false },
      ],
    });
    expect(
      await run(
        save(input),
        `jsonb_build_array((SELECT updated_at='${stamp}'::timestamptz FROM public.notifications WHERE id='${id(502)}'),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`,
      ),
    ).toEqual([true, 0, 0]);
  });
  it("records a positive first receipt revision for an otherwise unchanged zero-revision inbox", async () => {
    const input = { ...command, targets: [command.targets[1]] };
    expect(
      await run(
        save(input),
        saved(),
        `UPDATE public.scope_revisions SET revision=0 WHERE kind='personal' AND id='${id(2)}';`,
      ),
    ).toMatchObject({ scopeRevision: 1, changedCount: 0 });
  });
  it("keeps invitation action and response metadata while changing only owned read state", async () => {
    const input = {
      ...command,
      targets: [{ notificationId: id(503), expectedVersion: 1 }],
    };
    expect(
      await run(
        save(input),
        `(SELECT jsonb_build_array(response,actioned_at='${stamp}'::timestamptz,read_at IS NOT NULL,version,invitation_id,budget_id) FROM public.notifications WHERE id='${id(503)}')`,
        `UPDATE public.notifications SET response='accepted',actioned_at='${stamp}' WHERE id='${id(503)}';`,
      ),
    ).toEqual(["accepted", true, true, 2, id(600), budget]);
  });
  it("acknowledges personal history after budget access removal without restoring a grant", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_array(${saved()},(SELECT count(*) FROM public.budget_access WHERE user_id='${id(2)}'))`,
        `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
      ),
    ).toMatchObject([{ changedCount: 1 }, 0]);
  });
  it("leaves newly arrived notices outside an earlier exact selection unread", async () => {
    const setup = `INSERT INTO public.notifications(id,recipient_id,kind,parameters) VALUES('${id(504)}','${id(2)}','system','{"version":1}');SELECT eb_private.fn_invitation_preferences_changed('${id(2)}','${id(2801)}');`;
    expect(
      await run(
        save(),
        `jsonb_build_array(${saved()},(SELECT jsonb_build_array(read_at,version) FROM public.notifications WHERE id='${id(504)}'))`,
        setup,
      ),
    ).toMatchObject([{ scopeRevision: 19, changedCount: 1 }, [null, 1]]);
  });
  it("accepts an operational batch of 100 without touching a further owned row", async () => {
    const targets = Array.from({ length: 100 }, (_, n) => ({
      notificationId: id(1000 + n),
      expectedVersion: 1,
    }));
    const setup = `INSERT INTO public.notifications(id,recipient_id,kind,parameters) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${id(2)}','system','{"version":1}' FROM generate_series(1000,1100)n;`;
    const result = notificationReadReceiptSchema.parse(
      await run(save({ ...command, targets }), saved(), setup),
    );
    expect(
      matchesNotificationReadReceipt({ ...command, targets }, result, id(2)),
    ).toBe(true);
    expect(result.changedCount).toBe(100);
    expect(
      await run(
        save({ ...command, targets }),
        `(SELECT jsonb_build_array(read_at,version) FROM public.notifications WHERE id='${id(1100)}')`,
        setup,
      ),
    ).toEqual([null, 1]);
  });
  it.each([
    [
      "member",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      "EB_MEMBERSHIP_REQUIRED",
    ],
    [
      "session",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "identity",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
  ] as const)(
    "requires current %s authority before replay",
    async (_kind, change, message) => {
      const body =
        save() +
        `RESET ROLE;${change}${claims(2)}` +
        refuse(command, message, "42501");
      expect(await run(body, state)).toEqual(await run(save(), state));
    },
  );
  it("retains a committed receipt after row cleanup but does not bypass account deletion", async () => {
    const cleanup =
      save() +
      `RESET ROLE;DELETE FROM public.notifications WHERE id=ANY(ARRAY['${id(501)}','${id(502)}']::uuid[]);${claims(2)}` +
      save(command, "second");
    const values = z
      .tuple([notificationReadReceiptSchema, notificationReadReceiptSchema])
      .parse(
        await run(cleanup, `jsonb_build_array(${saved()},${saved("second")})`),
      );
    expect(values[0]).toEqual(values[1]);
    const deleted =
      save() +
      `RESET ROLE;DELETE FROM auth.users WHERE id='${id(2)}';${claims(2)}` +
      refuse(command, "EB_UNAUTHENTICATED", "42501");
    expect(
      await run(
        deleted,
        `jsonb_build_array((SELECT count(*) FROM public.notifications WHERE recipient_id='${id(2)}'),(SELECT count(*) FROM public.mutation_receipts WHERE actor_id='${id(2)}'))`,
      ),
    ).toEqual([0, 1]);
  });
  it("rolls back row changes when version or personal revision capacity is exhausted", async () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const input = {
      ...command,
      targets: [{ notificationId: id(501), expectedVersion: maximum }],
    };
    const versionSetup = `UPDATE public.notifications SET version=${maximum} WHERE id='${id(501)}';`;
    expect(
      await run(
        refuse(input, "EB_VERSION_OVERFLOW", "22003"),
        state,
        versionSetup,
      ),
    ).toEqual(await run("", state, versionSetup));
    const revisionSetup = `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='personal' AND id='${id(2)}';`;
    expect(
      await run(
        refuse(command, "EB_REVISION_OVERFLOW", "22003"),
        state,
        revisionSetup,
      ),
    ).toEqual(await run("", state, revisionSetup));
    expect(
      await run(
        save({
          ...command,
          targets: [{ notificationId: id(502), expectedVersion: maximum }],
        }),
        saved(),
        revisionSetup +
          `UPDATE public.notifications SET version=${maximum} WHERE id='${id(502)}';`,
      ),
    ).toMatchObject({
      changedCount: 0,
      scopeRevision: maximum,
      results: [{ version: maximum, changed: false }],
    });
  });
  it("keeps private helpers, direct table writes and nonmember roles outside the command boundary", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM eb_private.fn_invitation_preferences_changed('${id(2)}','${id(2800)}');EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected helper grant';END $assert$;ROLLBACK;`,
      );
      if (role !== "authenticated")
        await sql(
          `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_notifications_mark_read(${json(command)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected command grant';END $assert$;ROLLBACK;`,
        );
    }
    expect(
      await run(
        `DO $assert$ BEGIN BEGIN UPDATE public.notifications SET read_at=CURRENT_TIMESTAMP;EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected table grant';END $assert$;`,
        state,
      ),
    ).toEqual(baseline);
    expect(
      JSON.parse(
        await sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_notifications_mark_read(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "v", ["search_path=pg_catalog"]]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "notification read-state races under %s",
  (isolation) => {
    it.each([
      "duplicate",
      "competing",
      "response",
      "session",
      "membership",
      "account",
    ] as const)("serializes %s with exact committed outcomes", async (kind) => {
      const database = await DisposableDatabase.create();
      try {
        await initialize(database);
        await database.sql(
          fixture +
            seed +
            `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
        );
        const targetId = kind === "response" ? id(503) : id(501);
        const input = {
          ...command,
          targets: [{ notificationId: targetId, expectedVersion: 1 }],
        };
        const participant = (operation: string, authenticated = true) => ({
          prepare: `CREATE FUNCTION pg_temp.act() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${operation};RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
          WHEN insufficient_privilege THEN IF SQLERRM=ANY(ARRAY['EB_DENIED','EB_UNAUTHENTICATED','EB_MEMBERSHIP_REQUIRED']) THEN RETURN 'denied';END IF;RAISE;
          WHEN SQLSTATE 'P0001' THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.act() TO authenticated;`,
          run: `${authenticated ? claims(2) : ""}SELECT pg_temp.act()`,
        });
        const read = (value: unknown) =>
          `PERFORM public.fn_notifications_mark_read(${json(value)})`;
        const competitor =
          kind === "duplicate"
            ? participant(read(input))
            : kind === "competing"
              ? participant(read({ ...input, requestId: id(2801) }))
              : kind === "response"
                ? participant(
                    `PERFORM public.fn_budget_invitation_respond(${json({ command: "budget-invitation.respond", requestId: id(2801), budgetId: budget, invitationId: id(600), expectedVersion: 1, expectedRole: "view", action: "accept", blockInviter: false })})`,
                  )
                : kind === "session"
                  ? participant(
                      `DELETE FROM auth.sessions WHERE user_id='${id(2)}'`,
                      false,
                    )
                  : kind === "membership"
                    ? participant(
                        `DELETE FROM public.instance_members WHERE user_id='${id(2)}'`,
                        false,
                      )
                    : participant(
                        `DELETE FROM auth.users WHERE id='${id(2)}'`,
                        false,
                      );
        const results = await synchronizedSql(database, isolation, [
          participant(read(input)),
          competitor,
        ]);
        expect(results).toContain("committed");
        if (isolation === "REPEATABLE READ")
          expect(
            results.filter((result) => result === "stale-snapshot"),
          ).toHaveLength(1);
        else if (kind === "duplicate")
          expect(results).toEqual(["committed", "committed"]);
        else if (kind === "competing")
          expect(
            results.filter((result) => result === "conflict"),
          ).toHaveLength(1);
        else
          expect(
            results.every((result) =>
              ["committed", "conflict", "denied"].includes(result),
            ),
          ).toBe(true);
        const readCommitted = results[0] === "committed",
          otherCommitted = results[1] === "committed";
        const changed =
          kind === "duplicate" || kind === "competing"
            ? 1
            : Number(readCommitted) +
              Number(kind === "response" && otherCommitted);
        const deleted = kind === "account" && otherCommitted;
        const row = deleted
          ? null
          : {
              version: 1 + changed,
              read: changed > 0,
              response:
                kind === "response" && otherCommitted ? "accepted" : null,
              actioned: kind === "response" && otherCommitted,
            };
        const output = JSON.parse(
          await database.sql(`SELECT jsonb_build_array(
        (SELECT jsonb_build_object('version',version,'read',read_at IS NOT NULL,'response',response,'actioned',actioned_at IS NOT NULL) FROM public.notifications WHERE id='${targetId}'),
        (SELECT count(*) FROM public.notifications WHERE recipient_id='${id(2)}'),
        (SELECT count(*) FROM public.mutation_receipts WHERE actor_id='${id(2)}'),
        (SELECT count(*) FROM public.instance_members WHERE user_id='${id(2)}'),
        (SELECT count(*) FROM public.users WHERE id='${id(2)}'),
        (SELECT count(*) FROM auth.sessions WHERE user_id='${id(2)}'),
        (SELECT count(*) FROM public.budget_access WHERE user_id='${id(2)}'));`),
        );
        expect(output).toEqual([
          row,
          deleted ? 0 : 3,
          changed,
          deleted || (kind === "membership" && otherCommitted) ? 0 : 1,
          deleted ? 0 : 1,
          deleted || (kind === "session" && otherCommitted) ? 0 : 1,
          kind === "response" && otherCommitted ? 1 : 0,
        ]);
      } finally {
        await database.dispose();
      }
    });
  },
);

it("installs shared read-state SQL while retaining the existing local recovery prerequisite", async () => {
  const database = await DisposableDatabase.create();
  try {
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
    const actor = await database.sql(
      "\\set QUIET on\nSET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();",
    );
    const input = { ...command, targets: [command.targets[0]] };
    const output =
      await database.sql(`BEGIN;INSERT INTO public.notifications(id,recipient_id,kind,parameters) VALUES('${id(501)}','${actor}','system','{"version":1}');
      SET LOCAL ROLE eb_local_app;${refuse(input, "EB_RECOVERY_REQUIRED", "55000")}RESET ROLE;
      SELECT jsonb_build_array((SELECT jsonb_build_array(read_at,version) FROM public.notifications),
        NOT has_function_privilege('eb_local_app','eb_private.fn_invitation_preferences_changed(uuid,uuid)','EXECUTE'),
        has_function_privilege('eb_local_app','public.fn_notifications_mark_read(jsonb)','EXECUTE'));ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual([
      [null, 1],
      true,
      true,
    ]);
  } finally {
    await database.dispose();
  }
});
