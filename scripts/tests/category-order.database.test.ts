import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categoryMutationResultSchema } from "../../packages/core/src/categories.js";
import { matchesCategoryReceipt } from "../../packages/core/src/category-receipt.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const parent = id(40),
  child = id(41),
  other = id(42),
  income = id(43);
const seed = `INSERT INTO public.categories(id,budget_id,name,type,parent_id,sort_order,description,icon_name,created_at) VALUES
  ('${parent}','${budget}','Synthetic parent','expense',NULL,10,NULL,NULL,'2024-02-29T23:59:59.123Z'),
  ('${child}','${budget}','Synthetic child','expense','${parent}',1.00000000000000000001,'Preserved child','Folder','2024-02-29T23:59:59.123Z'),
  ('${other}','${budget}','Synthetic other','expense',NULL,20,NULL,NULL,'2024-02-29T23:59:59.123Z'),
  ('${income}','${budget}','Synthetic income','income',NULL,7,NULL,NULL,'2024-02-29T23:59:59.123Z');`;
const reorder = {
  command: "category.reorder",
  requestId: id(9700),
  budgetId: budget,
  categoryId: child,
  type: "expense",
  order: [
    { categoryId: other, expectedVersion: 1, parentId: null },
    { categoryId: child, expectedVersion: 1, parentId: other },
    { categoryId: parent, expectedVersion: 1, parentId: null },
  ],
};
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_category_mutate(${json(request)})::text,true);`;
const reject = (
  request: unknown,
  condition: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_category_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact category ordering rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("atomic category ordering", () => {
  let database: DisposableDatabase;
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
  const run = async (
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    actor = 1,
    setup = seed,
  ) =>
    lastJson(
      await database.sql(
        `BEGIN; ${fixture} ${setup} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );

  it.each([1, 2, 4])(
    "commits one reviewed tree move for writer %s with exact ranks and one delivery",
    async (actor) => {
      const result = categoryMutationResultSchema.parse(
        await run(save(reorder), undefined, actor),
      );
      expect(matchesCategoryReceipt(reorder, result)).toBe(true);
      expect(
        result.entities.map(({ entity }) => ({
          id: entity.id,
          parent: entity.parentId,
          rank: entity.sortOrder,
          version: entity.version,
        })),
      ).toEqual([
        { id: other, parent: null, rank: "1", version: 2 },
        { id: child, parent: other, rank: "2", version: 2 },
        { id: parent, parent: null, rank: "3", version: 2 },
      ]);
      expect(
        new Set(result.entities.map(({ entity }) => entity.updatedAt)).size,
      ).toBe(1);
      expect(
        result.entities.find(({ entity }) => entity.id === child)?.entity,
      ).toMatchObject({
        name: "Synthetic child",
        description: "Preserved child",
        iconName: "Folder",
        type: "expense",
        createdAt: "2024-02-29T23:59:59.123Z",
      });
      expect(
        await run(
          save(reorder),
          `jsonb_build_object('revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery),'receipts',(SELECT count(*) FROM public.mutation_receipts),'income',(SELECT jsonb_build_object('type',type,'rank',sort_order::text,'version',version) FROM public.categories WHERE id='${income}'))`,
          actor,
        ),
      ).toEqual({
        revision: 1,
        events: 3,
        deliveries: 1,
        receipts: 1,
        income: { type: "income", rank: "7", version: 1 },
      });
    },
  );
  it("moves complete roots without changing their children and detaches a leaf", async () => {
    const roots = {
      ...reorder,
      categoryId: parent,
      order: [
        reorder.order[0],
        { categoryId: parent, expectedVersion: 1, parentId: null },
        { categoryId: child, expectedVersion: 1, parentId: parent },
      ],
    };
    expect(matchesCategoryReceipt(roots, await run(save(roots)))).toBe(true);
    const detached = {
      ...reorder,
      order: reorder.order.map((entry) => ({ ...entry, parentId: null })),
    };
    const result = categoryMutationResultSchema.parse(
      await run(save(detached)),
    );
    expect(matchesCategoryReceipt(detached, result)).toBe(true);
    expect(
      result.entities.every(({ entity }) => entity.parentId === null),
    ).toBe(true);
  });
  it("replays one exact request and rejects different contents without another write", async () => {
    expect(
      await run(
        save(reorder) + save(reorder),
        `jsonb_build_object('revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.categories WHERE type='expense'))`,
      ),
    ).toEqual({ revision: 1, receipts: 1, versions: [2, 2, 2] });
    expect(
      await run(
        save(reorder) +
          reject(
            { ...reorder, type: "income" },
            "invalid_parameter_value",
            "EB_DUPLICATE_REQUEST_MISMATCH",
          ),
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
  });
  it.each([3, 5, 6])(
    "denies non-writing budget actor %s without changing a category",
    async (actor) => {
      expect(
        await run(
          reject(
            reorder,
            "insufficient_privilege",
            actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
          ),
          `(SELECT jsonb_agg(version ORDER BY id) FROM public.categories)`,
          actor,
        ),
      ).toEqual([1, 1, 1, 1]);
    },
  );
  it("rejects malformed envelopes, repeated identities and a missing dragged category before mutation", async () => {
    for (const request of [
      null,
      [],
      {},
      { ...reorder, type: "invalid" },
      { ...reorder, actor: id(1) },
      { ...reorder, order: [] },
      { ...reorder, order: null },
      { ...reorder, categoryId: id(99) },
      { ...reorder, order: [...reorder.order, reorder.order[0]] },
      {
        ...reorder,
        order: reorder.order.map((entry) => ({ ...entry, expectedVersion: 0 })),
      },
      {
        ...reorder,
        order: reorder.order.map((entry) => ({
          ...entry,
          parentId: "invalid",
        })),
      },
      {
        ...reorder,
        order: reorder.order.map((entry) => ({ ...entry, sortOrder: "1" })),
      },
    ])
      expect(
        await run(
          reject(request, "invalid_parameter_value", "EB_INVALID_INPUT"),
          `(SELECT count(*) FROM public.mutation_receipts)`,
        ),
      ).toBe(0);
  });
  it("rejects stale or incomplete membership, multiple parent changes and invalid depth atomically", async () => {
    const cases = [
      [
        { ...reorder, order: reorder.order.slice(1) },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ],
      [
        { ...reorder, type: "income" },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ],
      [
        {
          ...reorder,
          order: reorder.order.map((entry) => ({
            ...entry,
            expectedVersion: 2,
          })),
        },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ],
      [
        {
          ...reorder,
          order: reorder.order.map((entry) =>
            entry.categoryId === parent
              ? { ...entry, categoryId: id(99) }
              : entry,
          ),
        },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ],
      [
        {
          ...reorder,
          order: reorder.order.map((entry) => ({
            ...entry,
            parentId: entry.categoryId === parent ? null : parent,
          })),
        },
        "invalid_parameter_value",
        "EB_INVALID_INPUT",
      ],
      [
        {
          ...reorder,
          order: reorder.order.map((entry) =>
            entry.categoryId === child ? { ...entry, parentId: income } : entry,
          ),
        },
        "check_violation",
        "EB_CATEGORY_DEPTH",
      ],
      [
        {
          ...reorder,
          order: reorder.order.map((entry) =>
            entry.categoryId === child ? { ...entry, parentId: child } : entry,
          ),
        },
        "check_violation",
        "EB_CATEGORY_DEPTH",
      ],
      [
        {
          ...reorder,
          categoryId: parent,
          order: reorder.order.map((entry) => ({
            ...entry,
            parentId:
              entry.categoryId === parent
                ? other
                : entry.categoryId === child
                  ? parent
                  : null,
          })),
        },
        "check_violation",
        "EB_CATEGORY_DEPTH",
      ],
    ] as const;
    for (const [request, condition, message] of cases)
      expect(
        await run(
          reject(request, condition, message),
          `jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.categories),'parent',(SELECT parent_id FROM public.categories WHERE id='${child}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
        ),
      ).toEqual({ versions: [1, 1, 1, 1], parent, receipts: 0 });
  });
  it("rejects version overflow before changing any parent or rank", async () => {
    const request = {
      ...reorder,
      order: reorder.order.map((entry) =>
        entry.categoryId === other
          ? { ...entry, expectedVersion: Number.MAX_SAFE_INTEGER }
          : entry,
      ),
    };
    expect(
      await run(
        reject(request, "numeric_value_out_of_range", "EB_VERSION_OVERFLOW"),
        `jsonb_build_object('parent',(SELECT parent_id FROM public.categories WHERE id='${child}'),'rank',(SELECT sort_order::text FROM public.categories WHERE id='${parent}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
        1,
        seed +
          `UPDATE public.categories SET version=9007199254740991 WHERE id='${other}';`,
      ),
    ).toEqual({ parent, rank: "10", receipts: 0 });
  });
  it("requires current authority for exact replay and denies direct private execution", async () => {
    expect(
      await run(
        `${save(reorder)} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(reorder, "insufficient_privilege", "EB_DENIED")}`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
        2,
      ),
    ).toBe(1);
    expect(
      await run(
        `DO $test$ BEGIN
      BEGIN PERFORM eb_private.fn_category_reorder(${json(reorder)},'${id(1)}'); EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
      RAISE EXCEPTION 'Private reorder unexpectedly callable'; END $test$;`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(0);
  });
  it("rolls back every category and event on scope revision exhaustion", async () => {
    expect(
      await run(
        reject(reorder, "numeric_value_out_of_range", "EB_REVISION_OVERFLOW"),
        `jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.categories),'parent',(SELECT parent_id FROM public.categories WHERE id='${child}'),'rank',(SELECT sort_order::text FROM public.categories WHERE id='${parent}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
        1,
        seed +
          `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
      ),
    ).toEqual({
      versions: [1, 1, 1, 1],
      parent,
      rank: "10",
      receipts: 0,
      events: 0,
      deliveries: 0,
    });
  });
  it("preserves existing flows, occurrence overrides and financial balances while reparenting", async () => {
    const financial = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${id(30)}','${budget}','Synthetic account','checking',100);
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(50)}','${budget}','${id(30)}','${child}','Synthetic flow');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(60)}','${budget}','${id(50)}',123,'one-time','2026-11-05');
      INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${id(50)}','${id(60)}',1,${json({ categoryId: parent })});`;
    const snapshot = `jsonb_build_object('accounts',(SELECT jsonb_agg(to_jsonb(a)) FROM public.accounts a),'flows',(SELECT jsonb_agg(to_jsonb(f)) FROM public.flows f),'schedules',(SELECT jsonb_agg(to_jsonb(s)) FROM public.schedules s),'occurrences',(SELECT jsonb_agg(to_jsonb(o)) FROM public.occurrence_changes o))`;
    expect(
      await run(
        save(reorder),
        `${snapshot}=current_setting('synthetic.financial')::jsonb`,
        1,
        seed +
          financial +
          `SELECT set_config('synthetic.financial',(${snapshot})::text,true);`,
      ),
    ).toBe(true);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it.each([
      "duplicate",
      "reorder",
      "child",
      "new-child",
      "retype",
      "revoke",
    ] as const)(`serializes ${isolation} ordering against %s`, async (kind) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + seed);
        const contender =
          kind === "duplicate"
            ? `PERFORM public.fn_category_mutate(${json(reorder)});`
            : kind === "reorder"
              ? `PERFORM public.fn_category_mutate(${json({ ...reorder, requestId: id(9701), order: [reorder.order[2], reorder.order[0], reorder.order[1]] })});`
              : kind === "child"
                ? `PERFORM public.fn_category_mutate(${json({ command: "category.update", requestId: id(9702), budgetId: budget, categoryId: child, expectedVersion: 1, patch: { name: "Synthetic concurrent child" } })});`
                : kind === "new-child"
                  ? `PERFORM public.fn_category_mutate(${json({ command: "category.create", requestId: id(9703), budgetId: budget, input: { name: "Synthetic new child", type: "expense", parentId: parent } })});`
                  : kind === "retype"
                    ? `PERFORM public.fn_category_mutate(${json({ command: "category.update", requestId: id(9704), budgetId: budget, categoryId: other, expectedVersion: 1, patch: { type: "income" } })});`
                    : `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`;
        const participant = (body: string, authenticated: boolean) => ({
          prepare: `CREATE FUNCTION pg_temp.category_order_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body} RETURN 'committed';
              EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
              WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict'; END IF; RAISE;
              WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; END $test$;
              GRANT EXECUTE ON FUNCTION pg_temp.category_order_race() TO authenticated;`,
          run: `${authenticated ? claims(2) : ""} SELECT pg_temp.category_order_race()`,
        });
        const outcomes = await synchronizedSql(isolated, isolation, [
          participant(
            `PERFORM public.fn_category_mutate(${json(reorder)});`,
            true,
          ),
          participant(contender, kind !== "revoke"),
        ]);
        if (isolation === "REPEATABLE READ") {
          expect(
            outcomes.filter((value) => value === "committed"),
          ).toHaveLength(1);
          expect(outcomes).toContain("stale-snapshot");
        } else if (kind === "duplicate")
          expect(outcomes).toEqual(["committed", "committed"]);
        else if (kind === "new-child") {
          expect(outcomes[1]).toBe("committed");
          expect(["committed", "conflict"]).toContain(outcomes[0]);
        } else if (kind === "revoke") {
          expect(outcomes[1]).toBe("committed");
          expect(["committed", "denied"]).toContain(outcomes[0]);
        } else {
          expect(
            outcomes.filter((value) => value === "committed"),
          ).toHaveLength(1);
          expect(outcomes).toContain("conflict");
        }
        const reordered =
          outcomes[0] === "committed" ||
          kind === "duplicate" ||
          (kind === "reorder" && outcomes[1] === "committed");
        expect(
          await isolated.sql(
            `SELECT parent_id FROM public.categories WHERE id='${child}'`,
          ),
        ).toBe(reordered ? other : parent);
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.mutation_receipts WHERE command='category.reorder'`,
          ),
        ).toBe(reordered ? "1" : "0");
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.categories c JOIN public.categories p ON c.parent_id=p.id WHERE c.type<>p.type OR p.parent_id IS NOT NULL OR c.budget_id<>p.budget_id`,
          ),
        ).toBe("0");
        if (kind === "child")
          expect(
            await isolated.sql(
              `SELECT name FROM public.categories WHERE id='${child}'`,
            ),
          ).toBe(
            outcomes[1] === "committed"
              ? "Synthetic concurrent child"
              : "Synthetic child",
          );
        if (kind === "new-child")
          expect(
            await isolated.sql(
              `SELECT count(*) FROM public.categories WHERE name='Synthetic new child'`,
            ),
          ).toBe(outcomes[1] === "committed" ? "1" : "0");
        if (kind === "retype")
          expect(
            await isolated.sql(
              `SELECT type FROM public.categories WHERE id='${other}'`,
            ),
          ).toBe(outcomes[1] === "committed" ? "income" : "expense");
        if (kind === "revoke") {
          await isolated.sql(
            `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
          );
          await isolated.sql(
            `BEGIN; ${claims(2)} ${reject(reorder, "insufficient_privilege", "EB_DENIED")} ROLLBACK;`,
          );
        }
      } finally {
        await isolated.dispose();
      }
    });
  }
});
