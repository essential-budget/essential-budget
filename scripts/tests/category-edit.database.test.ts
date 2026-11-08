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
const edit = {
  command: "category.edit",
  requestId: id(9600),
  budgetId: budget,
  categoryId: parent,
  expectedVersion: 1,
  input: {
    name: " Synthetic edited ",
    description: "Edited description",
    iconName: "Home",
    type: "income",
    parentId: null,
  },
  children: [{ categoryId: child, expectedVersion: 1 }],
};
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_category_mutate(${json(request)})::text,true);`;
const reject = (
  request: unknown,
  condition: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_category_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact category editor rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("atomic category editor", () => {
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
    "commits a coherent parent and child for writer %s with one revision",
    async (actor) => {
      const result = categoryMutationResultSchema.parse(
        await run(save(edit), undefined, actor),
      );
      expect(matchesCategoryReceipt(edit, result)).toBe(true);
      expect(result.scopeRevision).toBe(1);
      expect(result.entities.map(({ entity }) => entity)).toMatchObject([
        {
          id: parent,
          name: "Synthetic edited",
          type: "income",
          parentId: null,
          version: 2,
          sortOrder: "10",
        },
        {
          id: child,
          name: "Synthetic child",
          description: "Preserved child",
          iconName: "Folder",
          type: "income",
          parentId: parent,
          version: 2,
          sortOrder: "1.00000000000000000001",
        },
      ]);
      expect(result.entities[0]?.entity.updatedAt).toBe(
        result.entities[1]?.entity.updatedAt,
      );
      for (const { entity } of result.entities)
        expect(entity.createdAt).toBe("2024-02-29T23:59:59.123Z");
      expect(
        await run(
          save(edit),
          `jsonb_build_object('revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery),'receipts',(SELECT count(*) FROM public.mutation_receipts),'types',(SELECT jsonb_agg(type ORDER BY id) FROM public.categories WHERE id IN ('${parent}','${child}')))`,
        ),
      ).toEqual({
        revision: 1,
        events: 2,
        deliveries: 1,
        receipts: 1,
        types: ["income", "income"],
      });
    },
  );

  it("preserves children for same-type metadata edits and allows standalone reparenting", async () => {
    const metadata = {
      ...edit,
      input: { ...edit.input, type: "expense" },
      children: [],
    };
    const result = categoryMutationResultSchema.parse(
      await run(save(metadata)),
    );
    expect(result.entities).toHaveLength(1);
    expect(
      await run(
        save(metadata),
        `(SELECT version FROM public.categories WHERE id='${child}')`,
      ),
    ).toBe(1);
    const move = {
      ...edit,
      categoryId: other,
      input: { ...edit.input, parentId: income },
      children: [],
    };
    expect(matchesCategoryReceipt(move, await run(save(move)))).toBe(true);
  });

  it("rejects stale, missing, extra and moved children without any committed change", async () => {
    for (const request of [
      { ...edit, expectedVersion: 2 },
      { ...edit, children: [] },
      { ...edit, children: [{ categoryId: child, expectedVersion: 2 }] },
      { ...edit, children: [{ categoryId: other, expectedVersion: 1 }] },
      {
        ...edit,
        children: [...edit.children, { categoryId: other, expectedVersion: 1 }],
      },
    ]) {
      expect(
        await run(
          reject(request, "raise_exception", "EB_VERSION_CONFLICT"),
          `jsonb_build_object('types',(SELECT jsonb_agg(type ORDER BY id) FROM public.categories WHERE id IN ('${parent}','${child}')),'versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.categories WHERE id IN ('${parent}','${child}')),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes))`,
        ),
      ).toEqual({
        types: ["expense", "expense"],
        versions: [1, 1],
        receipts: 0,
        events: 0,
      });
    }
  });

  it("replays the normalized complete receipt and requires current authority", async () => {
    expect(
      await run(
        `${save(edit)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save({ ...edit, input: { ...edit.input, name: "Synthetic edited" } })}`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes))`,
      ),
    ).toEqual({ same: true, receipts: 1, events: 2 });
    await run(
      `${save(edit)} ${reject({ ...edit, input: { ...edit.input, description: null } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
    await run(
      `${save(edit)} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(edit, "insufficient_privilege", "EB_DENIED")}`,
      "true",
      2,
    );
  });

  it("rejects malformed editor input and unreviewed same-type children", async () => {
    for (const patch of [
      { children: null },
      { children: undefined },
      { children: [edit.children[0], edit.children[0]] },
      { children: [{ categoryId: parent, expectedVersion: 1 }] },
      { children: [{ categoryId: child, expectedVersion: 0 }] },
      { children: [{ categoryId: child, expectedVersion: 1, name: "Forged" }] },
      { input: { ...edit.input, parentId: parent } },
      { input: { ...edit.input, sortOrder: "3" } },
      { input: { ...edit.input, description: undefined } },
      { input: { ...edit.input, type: "expense" } },
      { actorId: id(1) },
    ])
      await run(
        reject(
          { ...edit, ...patch },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
  });

  it.each([3, 5, 6])(
    "denies non-writing actor %s and private helper execution",
    async (actor) => {
      await run(
        reject(
          edit,
          "insufficient_privilege",
          actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
        ),
        "true",
        actor,
      );
      await run(
        `DO $assert$ BEGIN BEGIN PERFORM eb_private.fn_category_edit(${json(edit)},'${id(1)}'); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Private helper exposed'; END $assert$;`,
        "true",
        actor,
      );
    },
  );

  it("rejects foreign targets, mismatched parent types and nested roots without partial cascade", async () => {
    for (const [request, condition, message] of [
      [{ ...edit, categoryId: id(99) }, "insufficient_privilege", "EB_DENIED"],
      [{ ...edit, budgetId: id(99) }, "insufficient_privilege", "EB_DENIED"],
      [
        { ...edit, input: { ...edit.input, parentId: id(99) } },
        "foreign_key_violation",
        "EB_CATEGORY_PARENT_NOT_FOUND",
      ],
      [
        { ...edit, input: { ...edit.input, parentId: other } },
        "check_violation",
        "EB_CATEGORY_TYPE_MISMATCH",
      ],
      [
        { ...edit, input: { ...edit.input, parentId: income } },
        "check_violation",
        "EB_CATEGORY_DEPTH",
      ],
      [
        { ...edit, input: { ...edit.input, name: "SYNTHETIC CHILD" } },
        "unique_violation",
        "EB_DUPLICATE_NAME",
      ],
    ] as const) {
      expect(
        await run(
          reject(request, condition, message),
          `(SELECT count(*) FROM public.categories WHERE type='expense' AND version=1)`,
        ),
      ).toBe(3);
    }
  });

  it("rolls back root, child and revision exhaustion and enclosing transactions", async () => {
    for (const [setup, request, message] of [
      [
        `UPDATE public.categories SET version=9007199254740991 WHERE id='${parent}';`,
        { ...edit, expectedVersion: Number.MAX_SAFE_INTEGER },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.categories SET version=9007199254740991 WHERE id='${child}';`,
        {
          ...edit,
          children: [
            { categoryId: child, expectedVersion: Number.MAX_SAFE_INTEGER },
          ],
        },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
        edit,
        "EB_REVISION_OVERFLOW",
      ],
    ] as const) {
      expect(
        await run(
          reject(request, "numeric_value_out_of_range", message),
          `jsonb_build_object('types',(SELECT jsonb_agg(type ORDER BY id) FROM public.categories WHERE id IN ('${parent}','${child}')),'name',(SELECT name FROM public.categories WHERE id='${parent}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes))`,
          1,
          seed + setup,
        ),
      ).toEqual({
        types: ["expense", "expense"],
        name: "Synthetic parent",
        receipts: 0,
        events: 0,
      });
    }
    await database.sql(
      `BEGIN; ${fixture} ${seed} ${claims()} ${save(edit)} ROLLBACK;`,
    );
    expect(
      await database.sql(
        "SELECT (SELECT count(*) FROM public.categories)+(SELECT count(*) FROM public.mutation_receipts)+(SELECT count(*) FROM public.scope_changes)",
      ),
    ).toBe("0");
  });

  it.each(["parent", "child", "override"] as const)(
    "preserves financial direction for a %s dependency",
    async (kind) => {
      const flowCategory =
        kind === "parent" ? parent : kind === "child" ? child : other;
      const setup =
        seed +
        `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${id(30)}','${budget}','Synthetic account','checking',100);
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(50)}','${budget}','${id(30)}','${flowCategory}','Synthetic flow');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(60)}','${budget}','${id(50)}',123,'one-time','2026-11-05');` +
        (kind === "override"
          ? `INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${id(50)}','${id(60)}',1,${json({ categoryId: child })});`
          : "");
      expect(
        await run(
          reject(edit, "foreign_key_violation", "EB_DEPENDENCY_CONFLICT"),
          `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'flowType',(SELECT category_type FROM public.flows WHERE id='${id(50)}'),'types',(SELECT jsonb_agg(type ORDER BY id) FROM public.categories WHERE id IN ('${parent}','${child}')),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          1,
          setup,
        ),
      ).toEqual({
        balance: 100,
        flowType: "expense",
        types: ["expense", "expense"],
        receipts: 0,
      });
      const metadata = {
        ...edit,
        input: { ...edit.input, type: "expense" },
        children: [],
      };
      expect(
        matchesCategoryReceipt(
          metadata,
          await run(save(metadata), undefined, 1, setup),
        ),
      ).toBe(true);
    },
  );

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it.each(["duplicate", "child", "new-child", "flow", "revoke"] as const)(
      `serializes ${isolation} editor against %s`,
      async (kind) => {
        const isolated = await DisposableDatabase.create();
        try {
          await isolated.sql(
            readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
          );
          const { manifest, sources } = readMigrations(process.cwd());
          await isolated.sql(migrationTransaction(manifest, "hosted", sources));
          await isolated.sql(
            fixture +
              seed +
              `INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(30)}','${budget}','Synthetic account','checking');`,
          );
          const contender =
            kind === "duplicate"
              ? `PERFORM public.fn_category_mutate(${json(edit)});`
              : kind === "child"
                ? `PERFORM public.fn_category_mutate(${json({ command: "category.update", requestId: id(9601), budgetId: budget, categoryId: child, expectedVersion: 1, patch: { name: "Synthetic competing child" } })});`
                : kind === "new-child"
                  ? `PERFORM public.fn_category_mutate(${json({ command: "category.create", requestId: id(9602), budgetId: budget, input: { name: "Synthetic new child", parentId: parent, type: "expense" } })});`
                  : kind === "flow"
                    ? `INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(50)}','${budget}','${id(30)}','${child}','Synthetic concurrent flow');`
                    : `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`;
          const participant = (body: string, authenticated: boolean) => ({
            prepare: `CREATE FUNCTION pg_temp.category_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body} RETURN 'committed';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict'; END IF; RAISE;
            WHEN foreign_key_violation THEN IF SQLERRM='EB_DEPENDENCY_CONFLICT' THEN RETURN 'dependency'; END IF; RAISE;
            WHEN check_violation THEN IF SQLERRM='EB_CATEGORY_TYPE_MISMATCH' THEN RETURN 'type'; END IF; RAISE;
            WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; END $test$;
            GRANT EXECUTE ON FUNCTION pg_temp.category_race() TO authenticated;`,
            run: `${authenticated ? claims(2) : ""} SELECT pg_temp.category_race()`,
          });
          const outcomes = await synchronizedSql(isolated, isolation, [
            participant(
              `PERFORM public.fn_category_mutate(${json(edit)});`,
              true,
            ),
            participant(
              contender,
              ["duplicate", "child", "new-child"].includes(kind),
            ),
          ]);
          if (isolation === "REPEATABLE READ") {
            expect(
              outcomes.filter((value) => value === "committed"),
            ).toHaveLength(1);
            expect(outcomes).toContain("stale-snapshot");
          } else if (kind === "duplicate")
            expect(outcomes).toEqual(["committed", "committed"]);
          else if (kind === "flow") {
            expect(outcomes[1]).toBe("committed");
            expect(["committed", "dependency"]).toContain(outcomes[0]);
          } else if (kind === "revoke") {
            expect(outcomes[1]).toBe("committed");
            expect(["committed", "denied"]).toContain(outcomes[0]);
          } else {
            expect(
              outcomes.filter((value) => value === "committed"),
            ).toHaveLength(1);
            expect(outcomes).toContain(
              kind === "new-child" && outcomes[0] === "committed"
                ? "type"
                : "conflict",
            );
          }
          expect(
            await isolated.sql(
              `SELECT count(DISTINCT type) FROM public.categories WHERE id IN ('${parent}','${child}')`,
            ),
          ).toBe("1");
          expect(
            await isolated.sql(
              `SELECT type FROM public.categories WHERE id='${parent}'`,
            ),
          ).toBe(
            outcomes[0] === "committed" || kind === "duplicate"
              ? "income"
              : "expense",
          );
          expect(
            await isolated.sql(
              `SELECT count(*) FROM public.mutation_receipts WHERE request_id='${edit.requestId}'`,
            ),
          ).toBe(
            outcomes[0] === "committed" || kind === "duplicate" ? "1" : "0",
          );
          if (kind === "flow" && outcomes[1] === "committed")
            expect(
              await isolated.sql(
                `SELECT category_type=(SELECT type FROM public.categories WHERE id='${child}') FROM public.flows WHERE id='${id(50)}'`,
              ),
            ).toBe("t");
          if (kind === "revoke") {
            await isolated.sql(
              `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`,
            );
            await isolated.sql(
              `BEGIN; ${claims(2)} ${reject(edit, "insufficient_privilege", "EB_DENIED")} ROLLBACK;`,
            );
          }
        } finally {
          await isolated.dispose();
        }
      },
    );
  }
});
