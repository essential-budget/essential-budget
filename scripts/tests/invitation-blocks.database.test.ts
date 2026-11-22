import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  invitationBlocksResultSchema,
  invitationBlockReceiptSchema,
  matchesInvitationBlockReceipt,
} from "../../packages/core/src/invitation-blocks.js";
import { requireNotificationNotice } from "../../packages/core/src/notification-notice.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const add = {
  command: "invitation-block.add",
  requestId: id(1800),
  blockedUserId: id(1),
  reason: "manual",
};
const remove = {
  command: "invitation-block.remove",
  requestId: id(1801),
  blockedUserId: id(1),
  blockId: id(800),
  expectedVersion: 1,
};
const seed = `
 UPDATE auth.users SET email=CASE id WHEN '${id(1)}' THEN 'Inviter@example.invalid' ELSE NULL END;
 UPDATE public.scope_revisions SET revision=17 WHERE kind='personal' AND id='${id(2)}';
 INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at,expires_at)
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,64,'0'),
   CASE WHEN n=505 THEN NULL ELSE '${budget}'::uuid END,CASE WHEN n=505 THEN NULL ELSE 'view' END,
   CASE WHEN n=501 THEN '${id(4)}'::uuid ELSE '${id(1)}'::uuid END,
   CASE WHEN n=502 THEN '${id(6)}'::uuid ELSE '${id(2)}'::uuid END,'recipient@example.invalid',
   CURRENT_TIMESTAMP-INTERVAL '2 days',CASE WHEN n=503 THEN CURRENT_TIMESTAMP-INTERVAL '1 day' ELSE CURRENT_TIMESTAMP+INTERVAL '1 day' END
 FROM generate_series(500,509) n;
 UPDATE public.invitations SET declined_at=CURRENT_TIMESTAMP WHERE id='${id(504)}';
 UPDATE public.invitations SET accepted_at=CURRENT_TIMESTAMP,accepted_by='${id(2)}' WHERE id='${id(506)}';
 UPDATE public.invitations SET revoked_at=CURRENT_TIMESTAMP WHERE id='${id(507)}';
 INSERT INTO public.notifications(id,recipient_id,kind,budget_id,invitation_id) VALUES
 ('${id(600)}','${id(2)}','budget-invite','${budget}','${id(508)}'),
 ('${id(601)}','${id(6)}','budget-invite','${budget}','${id(502)}'),
 ('${id(602)}','${id(2)}','budget-invite','${budget}','${id(501)}'),
 ('${id(603)}','${id(2)}','system','${budget}','${id(508)}');
 INSERT INTO public.notification_dedup(recipient_id,kind,key,notification_id) VALUES
 ('${id(2)}','budget-invite','budget-invite:${id(508)}','${id(600)}'),
 ('${id(2)}','budget-invite','budget-invite:${id(509)}',NULL);
 INSERT INTO public.notification_deliveries(id,recipient_id,notification_id,channel,target_key,state,sent_at) VALUES
 ('${id(700)}','${id(2)}','${id(600)}','email','synthetic-pending','pending',NULL),
 ('${id(701)}','${id(6)}','${id(601)}','email','synthetic-other-recipient','pending',NULL),
 ('${id(702)}','${id(2)}','${id(602)}','email','synthetic-other-inviter','pending',NULL),
 ('${id(703)}','${id(2)}','${id(600)}','email','synthetic-uncertain','uncertain',NULL),
 ('${id(704)}','${id(2)}','${id(600)}','email','synthetic-sent','sent',CURRENT_TIMESTAMP);`;
const blocked = `INSERT INTO public.invitation_blocks(id,owner_user_id,blocked_user_id,reason,created_at)
 VALUES('${id(800)}','${id(2)}','${id(1)}','declined-invitation','2026-01-02T03:04:05.678Z');`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const save = (command: unknown = add, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_invitation_block_mutate(${json(command)})::text,true);`;
const refuse = (
  command: unknown,
  message: string,
  code: string,
) => `DO $assert$ BEGIN
 BEGIN PERFORM public.fn_invitation_block_mutate(${json(command)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
 RAISE EXCEPTION 'Expected private invitation block refusal';END $assert$;`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;

describe("private invitation block ownership and transactional notification recovery", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (
    body: string,
    query = saved(),
    actor = 2,
    setup = "",
  ): Promise<unknown> =>
    JSON.parse(
      (
        await sql(
          `BEGIN;${fixture}${seed}${setup}${claims(actor)}${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`,
        )
      )
        .split("\n")
        .at(-1) ?? "",
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it.each([1, 2, 4, 5, 6])(
    "reads only actor %i's own private blocks regardless of budget or administration rights",
    async (actor) => {
      const value = invitationBlocksResultSchema.parse(
        await run(
          "SELECT set_config('synthetic.receipt',public.fn_invitation_blocks_read('{}')::text,true);",
          saved(),
          actor,
          blocked,
        ),
      );
      expect(value.actorId).toBe(id(actor));
      expect(value.blocks).toEqual(
        actor === 2
          ? [
              {
                id: id(800),
                blockedUserId: id(1),
                blockedEmail: "Inviter@example.invalid",
                reason: "declined-invitation",
                createdAt: "2026-01-02T03:04:05.678Z",
                version: 1,
              },
            ]
          : [],
      );
    },
  );
  it("adds a private relationship and only advances its owner's personal revision", async () => {
    const value = await run(
      save(),
      `jsonb_build_object('receipt',${saved()},'counts',${counts},'blocks',(SELECT count(*) FROM public.invitation_blocks),
      'changes',(SELECT jsonb_agg(jsonb_build_object('scope',scope_id,'entity',entity_kind,'id',entity_id,'operation',operation)) FROM public.scope_changes),
      'budgetRevision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
      'members',(SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access WHERE budget_id='${budget}'))`,
    );
    expect(value).toMatchObject({
      receipt: {
        command: add.command,
        actorId: id(2),
        blockedUserId: id(1),
        created: true,
        reason: "manual",
        blockVersion: 1,
        scopeRevision: 18,
      },
      counts: [1, 1, 1],
      blocks: 1,
      changes: [
        {
          scope: id(2),
          entity: "settings",
          id: id(2),
          operation: "invalidate",
        },
      ],
      budgetRevision: 0,
      members: [
        [id(1), "owner", 1],
        [id(2), "edit", 1],
        [id(4), "owner", 1],
        [id(6), "view", 1],
      ],
    });
    const receipt = invitationBlockReceiptSchema.parse(
      (value as { receipt: unknown }).receipt,
    );
    expect(matchesInvitationBlockReceipt(add, receipt, id(2))).toBe(true);
  });
  it("confirms exact replay once and preserves reason, identity and creation time for a fresh re-block", async () => {
    const again = { ...add, requestId: id(1802), reason: null };
    const value = await run(
      `${save()}${save(add, "replay")}${save(again, "again")}`,
      `jsonb_build_object('same',${saved()}=${saved("replay")},'again',${saved("again")},'counts',${counts},'list',public.fn_invitation_blocks_read('{}'))`,
    );
    expect(value).toMatchObject({
      same: true,
      again: { created: false, reason: "manual", scopeRevision: 18 },
      counts: [2, 1, 1],
    });
    expect(
      matchesInvitationBlockReceipt(
        again,
        (value as { again: unknown }).again,
        id(2),
      ),
    ).toBe(true);
  });
  it("preserves existing block metadata while advancing a zero cursor for its committed receipt", async () => {
    const value = await run(
      save(),
      `jsonb_build_object('receipt',${saved()},'counts',${counts})`,
      2,
      blocked +
        `UPDATE public.invitation_blocks SET reason=NULL;UPDATE public.scope_revisions SET revision=0 WHERE kind='personal' AND id='${id(2)}';`,
    );
    expect(value).toMatchObject({
      counts: [1, 1, 1],
      receipt: {
        created: false,
        reason: null,
        createdAt: "2026-01-02T03:04:05.678Z",
        blockId: id(800),
        scopeRevision: 1,
        blockVersion: 1,
      },
    });
  });
  it("skips only unsent deliveries from the blocked inviter without altering inbox history or invites", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_object('deliveries',(SELECT jsonb_agg(jsonb_build_array(id,state,error_code) ORDER BY id) FROM public.notification_deliveries),
      'inbox',(SELECT count(*) FROM public.notifications WHERE actioned_at IS NULL AND response IS NULL AND read_at IS NULL),
      'pending',(SELECT count(*) FROM public.invitations WHERE accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL))`,
      ),
    ).toEqual({
      deliveries: [
        [id(700), "skipped", "invitation_blocked"],
        [id(701), "pending", null],
        [id(702), "pending", null],
        [id(703), "uncertain", null],
        [id(704), "sent", null],
      ],
      inbox: 4,
      pending: 7,
    });
  });
  it("unblocks only the current record and restores eligible notices once with validated private payloads", async () => {
    const value = await run(
      `${save(remove)}${save(remove, "replay")}`,
      `jsonb_build_object('receipt',${saved()},'same',${saved()}=${saved("replay")},'blocks',(SELECT count(*) FROM public.invitation_blocks),
      'counts',${counts},'newNotice',(SELECT jsonb_build_object('kind',kind,'parameters',parameters,'recipient',recipient_id,'invitation',invitation_id) FROM public.notifications WHERE invitation_id='${id(500)}'),
      'notificationCount',(SELECT count(*) FROM public.notifications),'dedupCount',(SELECT count(*) FROM public.notification_dedup))`,
      2,
      blocked,
    );
    expect(value).toMatchObject({
      receipt: {
        command: remove.command,
        requestId: remove.requestId,
        blockId: remove.blockId,
      },
      same: true,
    });
    const receipt = invitationBlockReceiptSchema.parse(
      (value as { receipt: unknown }).receipt,
    );
    expect(matchesInvitationBlockReceipt(remove, receipt, id(2))).toBe(true);
    expect(receipt).toMatchObject({
      blockVersion: 2,
      scopeRevision: 18,
      restoredNotices: 1,
    });
    expect(value).toMatchObject({
      blocks: 0,
      counts: [1, 1, 1],
      notificationCount: 5,
      dedupCount: 3,
      newNotice: {
        recipient: id(2),
        invitation: id(500),
        kind: "budget-invite",
      },
    });
    const notice = (
      value as { newNotice: { kind: string; parameters: unknown } }
    ).newNotice;
    expect(
      requireNotificationNotice(notice.kind, notice.parameters),
    ).toMatchObject({
      kind: "budget-invite",
      parameters: {
        permission: "view",
        actor: { id: id(1), label: "Inviter@example.invalid" },
      },
    });
  });
  it.each([
    [
      "self",
      { ...add, blockedUserId: id(2) },
      "EB_INVALID_INPUT",
      "22023",
      2,
      "",
    ],
    [
      "missing target",
      { ...add, blockedUserId: id(99) },
      "EB_DENIED",
      "42501",
      2,
      "",
    ],
    ["missing membership", add, "EB_MEMBERSHIP_REQUIRED", "42501", 3, ""],
    ["foreign block", remove, "EB_DENIED", "42501", 5, blocked],
    ["missing block", remove, "EB_DENIED", "42501", 2, ""],
    [
      "wrong block identity",
      { ...remove, blockId: id(801) },
      "EB_DENIED",
      "42501",
      2,
      blocked,
    ],
    [
      "stale version",
      { ...remove, expectedVersion: 2 },
      "EB_VERSION_CONFLICT",
      "P0001",
      2,
      blocked,
    ],
  ] as const)(
    "refuses %s atomically",
    async (_label, command, message, code, actor, setup) => {
      expect(
        await run(refuse(command, message, code), counts, actor, setup),
      ).toEqual([0, 0, 0]);
    },
  );
  it.each([
    null,
    [],
    {},
    { ...add, actorId: id(1) },
    { ...add, reason: "flagged-budget" },
    { ...add, blockedUserId: "invalid" },
    { ...remove, expectedVersion: 0 },
    { ...remove, expectedVersion: 1.5 },
    { ...remove, expectedVersion: 9007199254740992 },
    { ...remove, blockId: null },
    { ...add, reason: undefined },
    { ...add, command: "unknown" },
  ])("refuses malformed command %j", async (command) => {
    expect(
      await run(refuse(command, "EB_INVALID_INPUT", "22023"), counts),
    ).toEqual([0, 0, 0]);
  });
  it("refuses a duplicate request with different normalized intent", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...add, reason: null }, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}`,
        counts,
      ),
    ).toEqual([1, 1, 1]);
  });
  it("rolls back block, skipped deliveries and receipt when personal revision overflows", async () => {
    expect(
      await run(
        refuse(add, "EB_REVISION_OVERFLOW", "22003"),
        `jsonb_build_array((SELECT count(*) FROM public.invitation_blocks),(SELECT state FROM public.notification_deliveries WHERE id='${id(700)}'),${counts})`,
        2,
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(2)}';`,
      ),
    ).toEqual([0, "pending", [0, 0, 0]]);
  });
  it("rolls back unblock and restored notices on late personal revision overflow", async () => {
    expect(
      await run(
        refuse(remove, "EB_REVISION_OVERFLOW", "22003"),
        `jsonb_build_array((SELECT count(*) FROM public.invitation_blocks),(SELECT count(*) FROM public.notifications),(SELECT count(*) FROM public.notification_dedup),${counts})`,
        2,
        blocked +
          `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(2)}';`,
      ),
    ).toEqual([1, 4, 2, [0, 0, 0]]);
  });
  it("checks exact block version overflow before removal", async () => {
    expect(
      await run(
        refuse(
          { ...remove, expectedVersion: 9007199254740991 },
          "EB_VERSION_OVERFLOW",
          "22003",
        ),
        counts,
        2,
        blocked +
          `UPDATE public.invitation_blocks SET version=9007199254740991;`,
      ),
    ).toEqual([0, 0, 0]);
  });
  it("binds the complete backup schema even though live block relationships are excluded", async () => {
    expect(await run("", `eb_private.fn_backup_snapshot_schema_valid()`)).toBe(
      true,
    );
    expect(
      await run(
        "",
        `eb_private.fn_backup_snapshot_schema_valid()`,
        2,
        "ALTER TABLE public.invitation_blocks ADD COLUMN unexpected_private text;",
      ),
    ).toBe(false);
  });
  it("closes table access and reverse block predicates for all application principals", async () => {
    expect(
      await run(
        "",
        `jsonb_build_array(
      has_table_privilege('authenticated','public.invitation_blocks','SELECT'),has_table_privilege('authenticated','public.invitation_blocks','INSERT'),
      has_table_privilege('service_role','public.invitation_blocks','SELECT'),has_function_privilege('authenticated','eb_private.fn_invitation_is_blocked(uuid,uuid)','EXECUTE'),
      has_function_privilege('service_role','public.fn_invitation_blocks_read(jsonb)','EXECUTE'),has_function_privilege('anon','public.fn_invitation_block_mutate(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','eb_private.fn_invitation_preferences_changed(uuid,uuid)','EXECUTE'))`,
      ),
    ).toEqual([false, false, false, false, false, false, false]);
  });
  it("keeps old unblock replay from removing a later re-block with the same target and version", async () => {
    const value = await run(
      `${save(remove)}${save(add, "added")}${save(remove, "replay")}${refuse({ ...remove, requestId: id(1802) }, "EB_DENIED", "42501")}`,
      `jsonb_build_object('same',${saved()}=${saved("replay")},'counts',${counts},'rows',(SELECT jsonb_agg(jsonb_build_object('id',id,'target',blocked_user_id,'version',version,'reason',reason)) FROM public.invitation_blocks),
      'newId',${saved("added")}->>'blockId')`,
      2,
      blocked,
    );
    expect(value).toMatchObject({
      same: true,
      counts: [2, 2, 2],
      rows: [{ target: id(1), version: 1, reason: "manual" }],
    });
    const current = value as { newId: string; rows: Array<{ id: string }> };
    expect(current.newId).not.toBe(id(800));
    expect(current.rows[0]?.id).toBe(current.newId);
  });
  it("keeps old add replay historical after the current block is removed", async () => {
    expect(
      await run(
        `${save()}${save(remove, "removed")}${save(add, "replay")}`,
        `jsonb_build_object('same',${saved()}=${saved("replay")},'blocks',(SELECT count(*) FROM public.invitation_blocks),'counts',${counts})`,
        2,
        blocked,
      ),
    ).toEqual({ same: true, blocks: 0, counts: [2, 1, 1] });
  });
  it("normalizes an integral decimal expected version before exact receipt fingerprinting", async () => {
    expect(
      await run(
        `${save(remove)}SELECT set_config('synthetic.replay',public.fn_invitation_block_mutate(jsonb_set(${json(remove)},'{expectedVersion}','1.0'::jsonb))::text,true);`,
        `jsonb_build_object('same',${saved()}=${saved("replay")},'counts',${counts})`,
        2,
        blocked,
      ),
    ).toEqual({ same: true, counts: [1, 1, 1] });
  });
  it.each([
    [
      "disabled identity",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "missing session",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "instance loss",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      "EB_MEMBERSHIP_REQUIRED",
    ],
  ])(
    "refuses current %s on both reads and writes",
    async (_label, setup, message) => {
      const reading = `DO $assert$ BEGIN BEGIN PERFORM public.fn_invitation_blocks_read('{}');EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected block read refusal';END $assert$;`;
      expect(
        await run(reading + refuse(add, message, "42501"), counts, 2, setup),
      ).toEqual([0, 0, 0]);
    },
  );
  it.each([
    null,
    [],
    { actorId: id(1) },
    { userId: id(2) },
    { budgetId: budget },
    { limit: 1 },
  ])("refuses extra or malformed block-list selectors %j", async (request) => {
    const reading = `DO $assert$ BEGIN BEGIN PERFORM public.fn_invitation_blocks_read(${json(request)});EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected strict block list input';END $assert$;`;
    expect(await run(reading, counts)).toEqual([0, 0, 0]);
  });
  it("reads nullable/current email and inactive target identities without a public profile", async () => {
    const reading =
      "SELECT set_config('synthetic.receipt',public.fn_invitation_blocks_read('{}')::text,true);";
    expect(
      invitationBlocksResultSchema.parse(
        await run(
          reading,
          saved(),
          2,
          blocked +
            `UPDATE auth.users SET email=NULL WHERE id='${id(1)}';UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
        ),
      ).blocks,
    ).toMatchObject([{ blockedUserId: id(1), blockedEmail: null }]);
    expect(
      invitationBlocksResultSchema.parse(
        await run(
          reading,
          saved(),
          2,
          blocked +
            `UPDATE auth.users SET email='Changed@example.invalid' WHERE id='${id(1)}';`,
        ),
      ).blocks,
    ).toMatchObject([
      { blockedUserId: id(1), blockedEmail: "Changed@example.invalid" },
    ]);
  });
  it("cleans deleted target relationships while retaining an exact historical receipt", async () => {
    const other = { ...add, blockedUserId: id(6) };
    expect(
      await run(
        `${save(other)}RESET ROLE;DELETE FROM public.users WHERE id='${id(6)}';${claims(2)}${save(other, "replay")}`,
        `jsonb_build_object('same',${saved()}=${saved("replay")},'blocks',(SELECT count(*) FROM public.invitation_blocks),'counts',${counts})`,
      ),
    ).toEqual({ same: true, blocks: 0, counts: [1, 1, 1] });
  });
  it("confirms an unblock with no eligible pending invitation and creates no delivery work", async () => {
    expect(
      await run(
        save(remove),
        `jsonb_build_object('receipt',${saved()},'notices',(SELECT count(*) FROM public.notifications),'deliveries',(SELECT count(*) FROM public.notification_deliveries))`,
        2,
        blocked +
          `UPDATE public.invitations SET revoked_at=CURRENT_TIMESTAMP WHERE id='${id(500)}';`,
      ),
    ).toMatchObject({
      receipt: { restoredNotices: 0 },
      notices: 4,
      deliveries: 5,
    });
  });
  it.each([
    [
      "disabled identity",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "missing session",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "instance loss",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      "EB_MEMBERSHIP_REQUIRED",
    ],
  ])(
    "rechecks %s before returning an exact historical receipt",
    async (_label, loss, message) => {
      expect(
        await run(
          `${save()}RESET ROLE;${loss}${claims(2)}${refuse(add, message, "42501")}`,
          counts,
        ),
      ).toEqual([1, 1, 1]);
    },
  );
  it("uses a stable identifier in recovered notices when the inviter has no email", async () => {
    const notice = await run(
      save(remove),
      `(SELECT jsonb_build_object('kind',kind,'parameters',parameters) FROM public.notifications WHERE invitation_id='${id(500)}')`,
      2,
      blocked + `UPDATE auth.users SET email=NULL WHERE id='${id(1)}';`,
    );
    const value = notice as { kind: string; parameters: unknown };
    expect(
      requireNotificationNotice(value.kind, value.parameters),
    ).toMatchObject({
      parameters: {
        actor: { kind: "historical-user", id: id(1), label: id(1) },
      },
    });
  });
});

async function initializeBlockDatabase(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "private invitation blocking races under %s",
  (isolation) => {
    it.each([
      "duplicate",
      "new-request",
      "remove-and-reblock",
      "cancel-and-unblock",
    ] as const)(
      "serializes %s without leaking policy or replacing accepted access",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initializeBlockDatabase(database);
          await database.sql(
            fixture +
              seed +
              (kind.includes("unblock") || kind.includes("reblock")
                ? blocked
                : ""),
          );
          const mutate = (command: unknown) =>
            `PERFORM public.fn_invitation_block_mutate(${json(command)})`;
          const operations =
            kind === "cancel-and-unblock"
              ? [
                  { actor: 2, body: mutate(remove) },
                  {
                    actor: 1,
                    body: `PERFORM public.fn_budget_invitation_cancel(${json({ command: "budget-invitation.cancel", requestId: id(1804), budgetId: budget, invitationId: id(500), expectedVersion: 1 })})`,
                  },
                ]
              : kind === "remove-and-reblock"
                ? [
                    { actor: 2, body: mutate(remove) },
                    { actor: 2, body: mutate(add) },
                  ]
                : [
                    { actor: 2, body: mutate(add) },
                    {
                      actor: 2,
                      body: mutate(
                        kind === "duplicate"
                          ? add
                          : {
                              ...add,
                              requestId: id(1803),
                              reason: "declined-invitation",
                            },
                      ),
                    },
                  ];
          const participant = ({
            actor,
            body,
          }: {
            actor: number;
            body: string;
          }) => ({
            prepare: `CREATE FUNCTION pg_temp.private_block_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body};RETURN 'committed';
              EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;GRANT EXECUTE ON FUNCTION pg_temp.private_block_race() TO authenticated;`,
            run: `${claims(actor)}SELECT pg_temp.private_block_race()`,
          });
          const results = await synchronizedSql(
            database,
            isolation,
            operations.map(participant),
          );
          expect(results).toContain("committed");
          if (isolation === "REPEATABLE READ")
            expect(
              results.filter((result) => result === "stale-snapshot"),
            ).toHaveLength(1);
          else expect(results).toEqual(["committed", "committed"]);
          for (const [index, result] of results.entries())
            if (result === "stale-snapshot") {
              const operation = operations[index]!;
              await database.sql(
                `BEGIN;${claims(operation.actor)}DO $retry$ BEGIN ${operation.body};END $retry$;COMMIT;`,
              );
            }
          const state = JSON.parse(
            await database.sql(`SELECT jsonb_build_object(
            'receipts',(SELECT count(*) FROM public.mutation_receipts),
            'blocks',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'owner',owner_user_id,'target',blocked_user_id,'version',version)),'[]') FROM public.invitation_blocks),
            'revoked',(SELECT revoked_at IS NOT NULL FROM public.invitations WHERE id='${id(500)}'),
            'pendingNotices',(SELECT count(*) FROM public.notifications WHERE invitation_id='${id(500)}' AND actioned_at IS NULL),
            'membership',(SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'));`),
          ) as {
            receipts: number;
            blocks: Array<{
              id: string;
              owner: string;
              target: string;
              version: number;
            }>;
            revoked: boolean;
            pendingNotices: number;
            membership: unknown;
          };
          expect(state.receipts).toBe(kind === "duplicate" ? 1 : 2);
          expect(state.membership).toEqual(["edit", 1]);
          if (kind === "cancel-and-unblock")
            expect(state).toMatchObject({
              blocks: [],
              revoked: true,
              pendingNotices: 0,
            });
          else if (kind === "remove-and-reblock") {
            expect(state.blocks.length).toBeLessThanOrEqual(1);
            if (state.blocks.length)
              expect(state.blocks[0]!.id).not.toBe(id(800));
          } else
            expect(state.blocks).toMatchObject([
              { owner: id(2), target: id(1), version: 1 },
            ]);
        } finally {
          await database.dispose();
        }
      },
    );
  },
);
it("reads private blocking inside an actual read-only transaction", async () => {
  const database = await DisposableDatabase.create();
  try {
    await initializeBlockDatabase(database);
    await database.sql(fixture + seed + blocked);
    const raw = await database.sql(
      `\\set QUIET on\nBEGIN READ ONLY;${claims(2)}SELECT public.fn_invitation_blocks_read('{}');COMMIT;`,
    );
    expect(
      invitationBlocksResultSchema.parse(JSON.parse(raw.split("\n").at(-1)!)),
    ).toMatchObject({
      actorId: id(2),
      scopeRevision: 17,
      blocks: [{ id: id(800) }],
    });
  } finally {
    await database.dispose();
  }
});
