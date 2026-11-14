import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetMemberReceiptSchema,
  matchesBudgetMemberReceipt,
} from "../../packages/core/src/budget-member-mutations.js";
import { changeReadResultSchema } from "../../packages/core/src/change-cursor.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json, budget } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const role = {
  command: "budget-member.role.set",
  requestId: id(1700),
  budgetId: budget,
  userId: id(2),
  expectedVersion: 1,
  role: "view",
};
const remove = {
  command: "budget-member.remove",
  requestId: id(1700),
  budgetId: budget,
  userId: id(2),
  expectedVersion: 1,
};
const leave = {
  command: "budget-member.leave",
  requestId: id(1700),
  budgetId: budget,
};
const seed = `UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';
  INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic other','JPY');
  INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(2)}','owner'),('${id(21)}','${id(4)}','owner');
  INSERT INTO public.user_budget_sort(user_id,budget_id,sort_order) VALUES('${id(2)}','${budget}',1),('${id(2)}','${id(21)}',2);
  UPDATE public.user_settings SET last_selected_budget_id='${budget}' WHERE user_id='${id(2)}';
  INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${id(40)}','${budget}','Synthetic checking','checking',1234);`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit),
  (SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
const save = (input: unknown = role, key = "receipt") =>
  `SELECT set_config('synthetic.${key}',public.fn_budget_member_mutate(${json(input)})::text,true);`;
const saved = (key = "receipt") => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (
  input: unknown,
  message: string,
  code: string,
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_budget_member_mutate(${json(input)});EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected member mutation refusal';END $assert$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("transactional accepted budget member lifecycle", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (
    body: string,
    query = saved(),
    actor = 1,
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
  const rejected = async (
    input: unknown,
    message = "EB_DENIED",
    code = "42501",
    actor = 1,
    setup = "",
  ) => {
    expect(
      await run(refuse(input, message, code), counts, actor, setup),
    ).toEqual([0, 0, 0, 0]);
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it.each(["view", "edit", "owner"])(
    "commits the exact %s role and stable immutable replay",
    async (nextRole) => {
      const input = { ...role, role: nextRole };
      const receipt = budgetMemberReceiptSchema.parse(await run(save(input)));
      expect(matchesBudgetMemberReceipt(input, receipt, id(1))).toBe(true);
      expect(receipt).toEqual({
        command: input.command,
        requestId: input.requestId,
        budgetId: input.budgetId,
        userId: input.userId,
        role: input.role,
        actorId: id(1),
        previousRole: "edit",
        memberVersion: nextRole === "edit" ? 1 : 2,
        scopeRevision: 1,
      });
      expect(
        await run(
          `${save(input)}${save(input, "again")}`,
          `jsonb_build_array(${saved()}=${saved("again")},${counts})`,
        ),
      ).toEqual([true, [1, nextRole === "edit" ? 0 : 1, 2, 2]]);
    },
  );
  it("preserves financial data, grouping and unrelated grants while removing selected membership", async () => {
    const result = await run(
      save(remove),
      `jsonb_build_object('receipt',${saved()},'counts',${counts},
      'grants',(SELECT jsonb_agg(jsonb_build_array(budget_id,role) ORDER BY budget_id) FROM public.budget_access WHERE user_id='${id(2)}'),
      'sort',(SELECT jsonb_agg(budget_id ORDER BY budget_id) FROM public.user_budget_sort WHERE user_id='${id(2)}'),
      'settings',(SELECT jsonb_build_array(last_selected_budget_id,version) FROM public.user_settings WHERE user_id='${id(2)}'),
      'budget',(SELECT jsonb_build_array(name,version,sharing_mode) FROM public.budgets WHERE id='${budget}'),
      'balance',(SELECT balance FROM public.accounts WHERE id='${id(40)}'),
      'audit',(SELECT jsonb_build_array(actor_id,subject_id,action,previous_role,next_role) FROM public.access_audit))`,
    );
    expect(result).toEqual({
      receipt: {
        command: remove.command,
        requestId: remove.requestId,
        budgetId: budget,
        userId: id(2),
        actorId: id(1),
        previousRole: "edit",
        role: null,
        memberVersion: 2,
        scopeRevision: 1,
      },
      counts: [1, 1, 3, 2],
      grants: [[id(21), "owner"]],
      sort: [id(21)],
      settings: [null, 2],
      budget: ["Synthetic original", 1, "shared"],
      balance: 1234,
      audit: [id(1), id(2), "revoke", "edit", null],
    });
  });
  it("keeps another selected budget and its settings version unchanged", async () => {
    expect(
      await run(
        save(remove),
        `jsonb_build_array((SELECT last_selected_budget_id FROM public.user_settings WHERE user_id='${id(2)}'),(SELECT version FROM public.user_settings WHERE user_id='${id(2)}'),${counts})`,
        1,
        `UPDATE public.user_settings SET last_selected_budget_id='${id(21)}' WHERE user_id='${id(2)}';`,
      ),
    ).toEqual([id(21), 1, [1, 1, 2, 2]]);
  });
  it.each([2, 6])(
    "allows member %i to leave when sharing details are hidden",
    async (actor) => {
      const receipt = budgetMemberReceiptSchema.parse(
        await run(save(leave), saved(), actor),
      );
      expect(matchesBudgetMemberReceipt(leave, receipt, id(actor))).toBe(true);
      expect(receipt).toMatchObject({
        userId: id(actor),
        actorId: id(actor),
        previousRole: actor === 2 ? "edit" : "view",
        role: null,
        memberVersion: 2,
      });
      expect(
        await run(
          `${save(leave)}${save(leave, "again")}`,
          `${saved()}=${saved("again")}`,
          actor,
        ),
      ).toBe(true);
    },
  );
  it.each(["view", "edit"])(
    "permits owner self-demotion to %s with another active instance owner",
    async (nextRole) => {
      const input = { ...role, userId: id(1), role: nextRole };
      const receipt = budgetMemberReceiptSchema.parse(await run(save(input)));
      expect(matchesBudgetMemberReceipt(input, receipt, id(1))).toBe(true);
      expect(receipt).toMatchObject({
        userId: id(1),
        previousRole: "owner",
        role: nextRole,
        memberVersion: 2,
      });
      expect(
        await run(
          `${save(input)}${save(input, "again")}`,
          `${saved()}=${saved("again")}`,
        ),
      ).toBe(true);
    },
  );
  it("allows owner self-removal and exact confirmation after losing budget access", async () => {
    const input = { ...remove, userId: id(1) };
    expect(
      await run(
        `${save(input)}${save(input, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}'),${counts})`,
      ),
    ).toEqual([true, null, [1, 1, 2, 2]]);
    await rejected(leave);
  });
  it("replays only the historical self-action after rejoining, without changing the new grant", async () => {
    expect(
      await run(
        `${save(leave)}RESET ROLE;INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(2)}','owner');${claims(2)}${save(leave, "again")}`,
        `jsonb_build_array(${saved()}=${saved("again")},(SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'),(SELECT count(*) FROM public.access_audit))`,
        2,
      ),
    ).toEqual([true, ["owner", 1], 1]);
  });
  it.each([2, 5, 6])(
    "denies member %i owner-managed role/removal actions without implicit administration",
    async (actor) => {
      await rejected(role, "EB_DENIED", "42501", actor);
      await rejected(remove, "EB_DENIED", "42501", actor);
    },
  );
  it.each([1, 4])(
    "protects the other co-owner from actor %i, including no-op role requests",
    async (actor) => {
      const other = actor === 1 ? 4 : 1;
      for (const nextRole of ["view", "edit", "owner"])
        await rejected(
          { ...role, userId: id(other), role: nextRole },
          "EB_DENIED",
          "42501",
          actor,
        );
      await rejected(
        { ...remove, userId: id(other) },
        "EB_DENIED",
        "42501",
        actor,
      );
    },
  );
  it.each([
    `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}';`,
    `DELETE FROM public.instance_members WHERE user_id='${id(4)}';`,
    `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(4)}';`,
    `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE id='${id(4)}';`,
  ])(
    "requires another eligible owner before self-demotion or removal %#",
    async (setup) => {
      await rejected(
        { ...role, userId: id(1) },
        "EB_LAST_BUDGET_OWNER",
        "23514",
        1,
        setup,
      );
      await rejected(
        { ...remove, userId: id(1) },
        "EB_LAST_BUDGET_OWNER",
        "23514",
        1,
        setup,
      );
    },
  );
  it("allows the sole owner to keep their role unchanged", async () => {
    const input = { ...role, userId: id(1), role: "owner" };
    expect(
      budgetMemberReceiptSchema.parse(
        await run(
          save(input),
          saved(),
          1,
          `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}';`,
        ),
      ),
    ).toMatchObject({ memberVersion: 1, previousRole: "owner", role: "owner" });
  });
  it.each([
    `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
    `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE id='${id(2)}';`,
  ])(
    "refuses role assignment to an inactive target but permits removing its grant %#",
    async (setup) => {
      await rejected(role, "EB_INACTIVE_MEMBER", "23514", 1, setup);
      expect(
        budgetMemberReceiptSchema.parse(
          await run(save(remove), saved(), 1, setup),
        ).role,
      ).toBeNull();
    },
  );
  it("rejects stale member versions without side effects", async () => {
    for (const input of [role, remove])
      await rejected(
        { ...input, expectedVersion: 2 },
        "EB_VERSION_CONFLICT",
        "P0001",
      );
  });
  it.each([
    null,
    [],
    {},
    { ...role, command: "budget-member.grant" },
    { ...role, actorId: id(4) },
    { ...role, role: "administrator" },
    { ...role, expectedVersion: 0 },
    { ...role, expectedVersion: 1.5 },
    { ...role, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...role, userId: "invalid" },
    { ...role, budgetId: "invalid" },
    { ...role, requestId: "invalid" },
    { ...leave, userId: id(2) },
    { ...leave, expectedVersion: 1 },
    { ...remove, role: "edit" },
  ])("rejects malformed or identity-bearing command %#", async (input) => {
    await rejected(input, "EB_INVALID_INPUT", "22023");
  });
  it("rejects absent budgets and targets with no unrelated membership disclosure", async () => {
    await rejected({ ...role, budgetId: id(21) });
    await rejected({ ...remove, userId: id(99) });
    await rejected({ ...leave, budgetId: id(21) });
  });
  it("normalizes integral numeric version spellings for exact replay", async () => {
    const spelled = json(role).replace(
      '"expectedVersion":1',
      '"expectedVersion":1.0',
    );
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.again',public.fn_budget_member_mutate(${spelled})::text,true);`,
        `jsonb_build_array(${saved()}=${saved("again")},${counts})`,
      ),
    ).toEqual([true, [1, 1, 2, 2]]);
  });
  it("rejects request-ID reuse across commands, budgets, members or roles", async () => {
    for (const other of [
      remove,
      leave,
      { ...role, role: "owner" },
      { ...role, budgetId: id(21) },
      { ...role, userId: id(6) },
      { ...role, expectedVersion: 2 },
    ])
      expect(
        await run(
          `${save()}${refuse(other, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}`,
          counts,
        ),
      ).toEqual([1, 1, 2, 2]);
  });
  it("rechecks current authority for other-member receipts", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';${claims()}${refuse(role, "EB_DENIED", "42501")}`,
        counts,
      ),
    ).toEqual([1, 1, 2, 2]);
  });
  it("isolates identical request IDs between actors instead of replaying another person's receipt", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;${claims(2)}${refuse(role, "EB_DENIED", "42501")}
          RESET ROLE;${claims(4)}${refuse(role, "EB_VERSION_CONFLICT", "P0001")}`,
        counts,
      ),
    ).toEqual([1, 1, 2, 2]);
  });
  it("checks identity and instance membership before malformed input or personal receipt replay", async () => {
    await rejected({}, "EB_MEMBERSHIP_REQUIRED", "42501", 3);
    await sql(
      `BEGIN;${fixture}${seed}SET LOCAL ROLE authenticated;${refuse({}, "EB_UNAUTHENTICATED", "42501")}ROLLBACK;`,
    );
    for (const [setup, message] of [
      [
        `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
        "EB_UNAUTHENTICATED",
      ],
      [
        `UPDATE auth.users SET banned_until=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE id='${id(2)}';`,
        "EB_UNAUTHENTICATED",
      ],
      [
        `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
        "EB_MEMBERSHIP_REQUIRED",
      ],
    ])
      expect(
        await run(
          `${save(leave)}RESET ROLE;${setup}${claims(2)}${refuse(leave, message!, "42501")}`,
          counts,
          2,
        ),
      ).toEqual([1, 1, 3, 2]);
  });
  it("delivers identifier-only personal invalidation after removal and denies further budget reads", async () => {
    const output = changeReadResultSchema.parse(
      await run(
        `${save(remove)}RESET ROLE;${claims(2)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_accounts_read(${json({ budgetId: budget })});EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Removed member retained account access';END $assert$;
      SELECT set_config('synthetic.changes',public.fn_changes_read(${json({ scope: { kind: "personal", id: id(2) }, afterRevision: 0 })})::text,true);`,
        saved("changes"),
      ),
    );
    expect(output).toMatchObject({
      state: "changes",
      scopeRevision: 1,
      scope: { kind: "personal", id: id(2) },
    });
    if (output.state !== "changes")
      throw new Error("Expected personal invalidation");
    expect(output.changes).toEqual([
      {
        entityKind: "budget",
        entityId: budget,
        entityVersion: 1,
        operation: "invalidate",
        requestId: id(1700),
        scopeRevision: 1,
      },
      {
        entityKind: "settings",
        entityId: id(2),
        entityVersion: 2,
        operation: "invalidate",
        requestId: id(1700),
        scopeRevision: 1,
      },
    ]);
  });
  it("retires backup worker authority after owner self-demotion", async () => {
    expect(
      await run(
        `RESET ROLE;SELECT set_config('synthetic.before',eb_private.fn_backup_job_allowed('${id(1)}','${budget}')::text,true);${claims()}${save({ ...role, userId: id(1), role: "edit" })}`,
        `jsonb_build_array(current_setting('synthetic.before')::boolean,eb_private.fn_backup_job_allowed('${id(1)}','${budget}'))`,
      ),
    ).toEqual([true, false]);
  });
  it("rolls back membership, selected settings, audit and delivery on safe-integer overflow", async () => {
    for (const [setup, input, message] of [
      [
        `UPDATE public.budget_access SET version=9007199254740991 WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
        { ...role, expectedVersion: Number.MAX_SAFE_INTEGER },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(2)}';`,
        remove,
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
        remove,
        "EB_REVISION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(2)}';`,
        role,
        "EB_REVISION_OVERFLOW",
      ],
    ] as const)
      expect(
        await run(
          refuse(input, message, "22003"),
          `jsonb_build_array((SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'),(SELECT last_selected_budget_id FROM public.user_settings WHERE user_id='${id(2)}'),${counts})`,
          1,
          setup,
        ),
      ).toEqual(["edit", budget, [0, 0, 0, 0]]);
  });
  it("permits a safe maximum no-op version without rounding", async () => {
    const input = {
      ...role,
      role: "edit",
      expectedVersion: Number.MAX_SAFE_INTEGER,
    };
    const receipt = budgetMemberReceiptSchema.parse(
      await run(
        save(input),
        saved(),
        1,
        `UPDATE public.budget_access SET version=9007199254740991 WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
      ),
    );
    expect(matchesBudgetMemberReceipt(input, receipt, id(1))).toBe(true);
    expect(receipt.memberVersion).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("exposes only a hardened authenticated function and denies direct membership DML", async () => {
    for (const actorRole of ["anon", "service_role"])
      await sql(
        `BEGIN;SET LOCAL ROLE ${actorRole};DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_member_mutate(${json(role)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected execution grant';END $assert$;ROLLBACK;`,
      );
    expect(
      await run(
        `DO $assert$ BEGIN BEGIN UPDATE public.budget_access SET role='owner' WHERE user_id='${id(2)}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct membership DML';END $assert$;`,
        counts,
      ),
    ).toEqual([0, 0, 0, 0]);
    expect(
      JSON.parse(
        await sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_budget_member_mutate(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "v", ["search_path=pg_catalog"]]);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "member command concurrency under %s",
  (isolation) => {
    it.each(["role", "last-owner", "duplicate", "promotion-leave"] as const)(
      "serializes %s before stale authorization can write",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(
            fixture +
              seed +
              (kind === "role"
                ? `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}';`
                : ""),
          );
          const participant = (input: unknown, actor = 1) => ({
            prepare: `CREATE FUNCTION pg_temp.change_member() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_budget_member_mutate(${json(input)});RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict';END IF;RAISE;
          WHEN check_violation THEN IF SQLERRM='EB_LAST_BUDGET_OWNER' THEN RETURN 'last-owner';END IF;RAISE;
          WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.change_member() TO authenticated;`,
            run: `${claims(actor)}SELECT pg_temp.change_member()`,
          });
          const pair =
            kind === "role"
              ? [
                  participant({ ...role, role: "edit" }),
                  participant({ ...role, requestId: id(1701), role: "edit" }),
                ]
              : kind === "last-owner"
                ? [
                    participant({ ...remove, userId: id(1) }),
                    participant(
                      {
                        ...role,
                        requestId: id(1701),
                        userId: id(4),
                        role: "view",
                      },
                      4,
                    ),
                  ]
                : kind === "promotion-leave"
                  ? [
                      participant({ ...role, role: "owner" }),
                      participant({ ...leave, requestId: id(1701) }, 2),
                    ]
                  : [participant(role), participant(role)];
          const results = await synchronizedSql(database, isolation, pair);
          expect(results.filter((value) => value === "committed")).toHaveLength(
            kind === "duplicate" && isolation === "READ COMMITTED" ? 2 : 1,
          );
          if (isolation === "REPEATABLE READ")
            expect(results).toContain("stale-snapshot");
          else if (kind !== "duplicate")
            expect(results).toContain(
              kind === "role"
                ? "version-conflict"
                : kind === "last-owner"
                  ? "last-owner"
                  : "denied",
            );
          if (kind === "duplicate" && isolation === "REPEATABLE READ")
            await database.sql(
              `BEGIN;${claims()}SELECT public.fn_budget_member_mutate(${json(role)});COMMIT;`,
            );
          expect(
            JSON.parse(
              await database.sql(
                `SELECT jsonb_build_array((SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit));`,
              ),
            ),
          ).toEqual([1, 1]);
          expect(
            Number(
              await database.sql(
                `SELECT count(*) FROM public.budget_access a JOIN public.instance_members m ON m.user_id=a.user_id WHERE a.budget_id='${budget}' AND a.role='owner' AND eb_private.fn_identity_active(a.user_id);`,
              ),
            ),
          ).toBeGreaterThanOrEqual(1);
        } finally {
          await database.dispose();
        }
      },
    );
  },
);
