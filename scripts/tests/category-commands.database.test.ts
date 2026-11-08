import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { categoryMutationResultSchema } from "../../packages/core/src/categories.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
const parent = id(40),
  child = id(41),
  category = id(42),
  income = id(43);
const seed = `INSERT INTO public.categories(id,budget_id,name,type,parent_id,sort_order,description,icon_name,created_at) VALUES
  ('${parent}','${budget}','Synthetic parent','expense',NULL,10,NULL,NULL,'2024-02-29T23:59:59.123Z'),
  ('${child}','${budget}','Synthetic child','expense','${parent}',1,NULL,NULL,'2024-02-29T23:59:59.123Z'),
  ('${category}','${budget}','Synthetic category','expense',NULL,20,'Synthetic description','custom:synthetic','2024-02-29T23:59:59.123Z'),
  ('${income}','${budget}','Synthetic income','income',NULL,7,NULL,NULL,'2024-02-29T23:59:59.123Z');`;
const create = {
  command: "category.create",
  requestId: id(400),
  budgetId: budget,
  input: { name: " Synthetic created category ", type: "expense" },
};
const update = {
  command: "category.update",
  requestId: id(401),
  budgetId: budget,
  categoryId: category,
  expectedVersion: 1,
  patch: { name: "Synthetic renamed category" },
};
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_category_mutate(${json(request)})::text,true);`;
const reject = (
  request: unknown,
  condition: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_category_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact category command rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("authorized category metadata and tree commands", () => {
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
    "allows writer %s to create a complete category with server metadata",
    async (actor) => {
      const result = categoryMutationResultSchema.parse(
        await run(save(create), undefined, actor),
      );
      expect(result).toMatchObject({
        requestId: create.requestId,
        scopeRevision: 1,
        deleted: [],
        entities: [
          {
            kind: "category",
            entity: {
              budgetId: budget,
              name: "Synthetic created category",
              type: "expense",
              parentId: null,
              description: null,
              iconName: null,
              sortOrder: "21",
              version: 1,
            },
          },
        ],
      });
      expect(result.entities[0]?.entity.id).toMatch(/-7[0-9a-f]{3}-[89ab]/);
      expect(result.entities[0]?.entity.createdAt).toBe(
        result.entities[0]?.entity.updatedAt,
      );
    },
  );

  it("assigns ranks within the exact parent/type group and preserves explicit rank precision", async () => {
    for (const [input, rank] of [
      [{ name: "Synthetic new child", type: "expense", parentId: parent }, "2"],
      [{ name: "Synthetic new income", type: "income" }, "8"],
      [{ name: "Synthetic new transfer", type: "transfer" }, "1"],
      [
        {
          name: "Synthetic exact rank",
          type: "expense",
          sortOrder: "0." + "0".repeat(59) + "1",
        },
        "0." + "0".repeat(59) + "1",
      ],
    ] as const) {
      const result = categoryMutationResultSchema.parse(
        await run(save({ ...create, input })),
      );
      expect(result.entities[0]?.entity.sortOrder).toBe(rank);
    }
  });

  it("preserves omitted fields and maps instants independently of the session time zone", async () => {
    const actual = z
      .strictObject({
        result: categoryMutationResultSchema,
        timestampMatches: z.boolean(),
      })
      .parse(
        await run(
          save(update),
          `jsonb_build_object('result',current_setting('synthetic.result')::jsonb,'timestampMatches',
        (SELECT (current_setting('synthetic.result')::jsonb#>>'{entities,0,entity,updatedAt}')::timestamptz=updated_at FROM public.categories WHERE id='${category}'))`,
          2,
          seed + "SET LOCAL TIME ZONE 'Pacific/Auckland';",
        ),
      );
    expect(actual.timestampMatches).toBe(true);
    expect(actual.result.entities[0]?.entity).toMatchObject({
      id: category,
      name: "Synthetic renamed category",
      description: "Synthetic description",
      iconName: "custom:synthetic",
      type: "expense",
      parentId: null,
      sortOrder: "20",
      version: 2,
      createdAt: "2024-02-29T23:59:59.123Z",
    });
  });

  it("supports nullable clearing, child reparenting and a coherent standalone type change", async () => {
    for (const description of [null, ""]) {
      const result = categoryMutationResultSchema.parse(
        await run(
          save({
            ...update,
            patch: { description, iconName: null, parentId: parent },
          }),
        ),
      );
      expect(result.entities[0]?.entity).toMatchObject({
        description,
        iconName: null,
        parentId: parent,
        sortOrder: "20",
      });
    }
    const result = categoryMutationResultSchema.parse(
      await run(
        save({ ...update, patch: { type: "income", parentId: income } }),
      ),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      type: "income",
      parentId: income,
    });
    const detached = categoryMutationResultSchema.parse(
      await run(
        save({ ...update, categoryId: child, patch: { parentId: null } }),
      ),
    );
    expect(detached.entities[0]?.entity.parentId).toBeNull();
  });

  it("rejects self cycles, third levels and nesting a parent that already has children", async () => {
    await run(
      reject(
        { ...update, patch: { parentId: category } },
        "check_violation",
        "EB_CATEGORY_CYCLE",
      ),
      "true",
    );
    await run(
      reject(
        { ...create, input: { ...create.input, parentId: child } },
        "check_violation",
        "EB_CATEGORY_DEPTH",
      ),
      "true",
    );
    await run(
      reject(
        { ...update, categoryId: parent, patch: { parentId: category } },
        "check_violation",
        "EB_CATEGORY_DEPTH",
      ),
      "true",
    );
    await run(
      reject(
        { ...update, categoryId: parent, patch: { parentId: child } },
        "check_violation",
        "EB_CATEGORY_DEPTH",
      ),
      "true",
    );
  });

  it("requires the parent to be in the same budget and of the effective type", async () => {
    await run(
      reject(
        { ...create, input: { ...create.input, parentId: income } },
        "check_violation",
        "EB_CATEGORY_TYPE_MISMATCH",
      ),
      "true",
    );
    await run(
      reject(
        { ...update, patch: { parentId: parent, type: "income" } },
        "check_violation",
        "EB_CATEGORY_TYPE_MISMATCH",
      ),
      "true",
    );
    for (const parentId of [id(44), id(99)])
      await run(
        reject(
          { ...create, input: { ...create.input, parentId } },
          "foreign_key_violation",
          "EB_CATEGORY_PARENT_NOT_FOUND",
        ),
        "true",
        1,
        seed +
          `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic foreign budget','JPY'); INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(44)}','${id(21)}','Synthetic foreign parent','expense');`,
      );
  });

  it("refuses dependent retyping without changing children, flows or their financial context", async () => {
    await run(
      reject(
        { ...update, categoryId: parent, patch: { type: "income" } },
        "foreign_key_violation",
        "EB_DEPENDENCY_CONFLICT",
      ),
      "true",
    );
    const setup =
      seed +
      `INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(30)}','${budget}','Synthetic account','checking');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(50)}','${budget}','${id(30)}','${category}','Synthetic flow');`;
    expect(
      await run(
        reject(
          { ...update, patch: { type: "income" } },
          "foreign_key_violation",
          "EB_DEPENDENCY_CONFLICT",
        ),
        `jsonb_build_object('type',(SELECT type FROM public.categories WHERE id='${category}'),'flowType',(SELECT category_type FROM public.flows WHERE id='${id(50)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
        1,
        setup,
      ),
    ).toEqual({ type: "expense", flowType: "expense", receipts: 0 });
    expect(
      categoryMutationResultSchema.parse(
        await run(
          save({
            ...update,
            patch: { type: "expense", name: "Synthetic safe rename" },
          }),
          undefined,
          1,
          setup,
        ),
      ).entities[0]?.entity.name,
    ).toBe("Synthetic safe rename");
  });

  it.each([3, 5, 6])(
    "denies non-writing actor %s and unknown targets",
    async (actor) => {
      const message = actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED";
      await run(
        `${reject(create, "insufficient_privilege", message)} ${reject(update, "insufficient_privilege", message)}`,
        "true",
        actor,
      );
      await run(
        `${reject({ ...create, budgetId: id(99) }, "insufficient_privilege", "EB_DENIED")} ${reject({ ...update, categoryId: id(99) }, "insufficient_privilege", "EB_DENIED")}`,
        "true",
      );
    },
  );

  it("denies anonymous, service, direct-table and unready local writes", async () => {
    await database.sql(
      `BEGIN; ${fixture} SET LOCAL ROLE authenticated; ${reject(create, "insufficient_privilege", "EB_UNAUTHENTICATED")} ROLLBACK;`,
    );
    for (const role of ["anon", "service_role"])
      await database.sql(
        `BEGIN; SET LOCAL ROLE ${role}; DO $assert$ BEGIN BEGIN PERFORM public.fn_category_mutate(${json(create)}); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected category execution'; END $assert$; ROLLBACK;`,
      );
    await run(
      `DO $assert$ BEGIN BEGIN UPDATE public.categories SET parent_id='${parent}' WHERE id='${category}'; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Direct category update succeeded'; END $assert$;`,
      "true",
    );
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${reject(create, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`,
      );
      expect(await local.sql("SELECT count(*) FROM public.categories")).toBe(
        "0",
      );
    } finally {
      await local.dispose();
    }
  });

  it("rejects unknown, forged, recursive and malformed values before storage", async () => {
    for (const request of [
      { ...create, actorId: id(2) },
      { ...create, input: { ...create.input, children: [] } },
      { ...create, input: { ...create.input, id: category } },
      { ...create, input: { name: "Synthetic missing type" } },
      { ...create, input: { ...create.input, type: "E" } },
      { ...create, input: { ...create.input, type: null } },
      { ...create, input: { ...create.input, parentId: 1 } },
      { ...create, input: { ...create.input, description: 2 } },
      { ...create, input: { ...create.input, iconName: false } },
      { ...update, patch: {} },
      { ...update, patch: { paletteIndex: 1 } },
      { ...update, patch: { version: 2 } },
      { ...update, patch: { budgetId: id(21) } },
      { ...update, expectedVersion: 0 },
      { ...update, expectedVersion: 1.5 },
      { ...update, categoryId: "foreign" },
      { ...update, command: "category.delete" },
    ])
      await run(
        reject(request, "invalid_parameter_value", "EB_INVALID_INPUT"),
        "true",
      );
  });

  it("shares Unicode text/rank boundaries and rejects excess precision", async () => {
    const result = categoryMutationResultSchema.parse(
      await run(
        save({
          ...create,
          input: {
            ...create.input,
            name: "\ufeff" + "🥕".repeat(200),
            description: "🥕".repeat(1000),
          },
        }),
      ),
    );
    expect(result.entities[0]?.entity.name).toBe("🥕".repeat(200));
    for (const input of [
      { ...create.input, name: " " },
      { ...create.input, name: "🥕".repeat(201) },
      { ...create.input, description: "🥕".repeat(1001) },
    ])
      await run(
        reject(
          { ...create, input },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
    for (const sortOrder of [null, 1, "1.0", "-0"])
      await run(
        reject(
          { ...create, input: { ...create.input, sortOrder } },
          "invalid_parameter_value",
          "EB_INVALID_DECIMAL",
        ),
        "true",
      );
    await run(
      reject(
        {
          ...create,
          input: { ...create.input, sortOrder: "0." + "0".repeat(60) + "1" },
        },
        "invalid_parameter_value",
        "EB_SORT_PRECISION",
      ),
      "true",
    );
    await run(
      reject(create, "invalid_parameter_value", "EB_INVALID_DECIMAL"),
      "true",
      1,
      seed +
        `UPDATE public.categories SET sort_order='${"9".repeat(80)}' WHERE id='${category}';`,
    );
  });

  it("enforces Unicode name uniqueness across types and parents even under C collation", async () => {
    const first = {
      ...create,
      input: { name: "Synthetic ÁRBOL Ñ", type: "expense" },
    };
    const duplicate = {
      ...create,
      requestId: id(409),
      input: { name: "synthetic árbol ñ", type: "income", parentId: income },
    };
    const isolated = await DisposableDatabase.create();
    try {
      await isolated.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      // Vary the column before dependent backup views exist, then install the
      // complete original checksum-verified schema without dropping any object.
      await isolated.sql(
        migrationTransaction(
          {
            ...manifest,
            migrations: manifest.migrations.filter(
              (migration) => migration.id < "0114_",
            ),
          },
          "hosted",
          sources,
        ),
      );
      await isolated.sql(
        `ALTER TABLE public.categories ALTER COLUMN name TYPE text COLLATE "C";`,
      );
      await isolated.sql(migrationTransaction(manifest, "hosted", sources));
      expect(
        await isolated.sql(
          `SELECT attcollation::regcollation::text FROM pg_attribute WHERE attrelid='public.categories'::regclass AND attname='name';`,
        ),
      ).toBe('"C"');
      expect(
        lastJson(
          await isolated.sql(`BEGIN; ${fixture} ${seed} ${claims()}
        ${save(first)} ${reject(duplicate, "unique_violation", "EB_DUPLICATE_NAME")}
        RESET ROLE; SELECT to_jsonb((SELECT count(*) FROM public.categories)); ROLLBACK;`),
        ),
      ).toBe(5);
    } finally {
      await isolated.dispose();
    }
    await run(
      reject(
        { ...update, patch: { name: "SYNTHETIC CHILD" } },
        "unique_violation",
        "EB_DUPLICATE_NAME",
      ),
      "true",
    );
  });

  it("replays normalized requests without another entity, timestamp, revision or event", async () => {
    expect(
      await run(
        `${save(create)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
      ${save({ ...create, input: { name: "Synthetic created category", type: "expense", description: null, iconName: null, parentId: null } })}`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,'categories',(SELECT count(*) FROM public.categories),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
      ),
    ).toEqual({
      same: true,
      categories: 5,
      receipts: 1,
      revision: 1,
      events: 1,
      deliveries: 1,
    });
    await run(
      `${save(create)} ${reject({ ...create, input: { ...create.input, name: "Synthetic other request" } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
    await run(
      `${save(update)} SELECT public.fn_category_mutate(${json(update).replace('"expectedVersion":1', '"expectedVersion":1.0')});`,
      "true",
    );
  });

  it("requires current writing access on replay and shares the actor/request namespace", async () => {
    await run(
      `${save(create)} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(create, "insufficient_privilege", "EB_DENIED")}`,
      "true",
      2,
    );
    await run(
      `SELECT public.fn_account_mutate(${json({ command: "account.create", requestId: create.requestId, budgetId: budget, input: { name: "Synthetic separate account", balance: 0 } })}); ${reject(create, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });

  it("keeps metadata writes nonfinancial and records only committed identifiers", async () => {
    expect(
      await run(
        save(update),
        `jsonb_build_object('currencyLocked',(SELECT currency_locked FROM eb_private.budget_guards WHERE budget_id='${budget}'),'budgetVersion',(SELECT version FROM public.budgets WHERE id='${budget}'),
      'event',(SELECT jsonb_build_object('kind',entity_kind,'id',entity_id,'version',entity_version,'operation',operation) FROM public.scope_changes),'actor',(SELECT actor_id FROM public.mutation_receipts))`,
        2,
      ),
    ).toEqual({
      currencyLocked: false,
      budgetVersion: 1,
      event: {
        kind: "category",
        id: category,
        version: 2,
        operation: "upsert",
      },
      actor: id(2),
    });
    expect(
      await run(
        save(create),
        `(SELECT currency_locked FROM eb_private.budget_guards WHERE budget_id='${budget}')`,
      ),
    ).toBe(false);
  });

  it("rejects permanent version conflicts and rolls back version/revision exhaustion", async () => {
    expect(
      await run(
        `${save(update)} ${reject({ ...update, requestId: id(410) }, "raise_exception", "EB_VERSION_CONFLICT")}`,
        `jsonb_build_object('version',(SELECT version FROM public.categories WHERE id='${category}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual({ version: 2, receipts: 1 });
    for (const [setup, request, message] of [
      [
        `UPDATE public.categories SET version=9007199254740991 WHERE id='${category}';`,
        { ...update, expectedVersion: Number.MAX_SAFE_INTEGER },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
        update,
        "EB_REVISION_OVERFLOW",
      ],
    ] as const)
      expect(
        await run(
          reject(request, "numeric_value_out_of_range", message),
          `jsonb_build_object('name',(SELECT name FROM public.categories WHERE id='${category}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          1,
          seed + setup,
        ),
      ).toEqual({ name: "Synthetic category", receipts: 0 });
  });

  it("does not escape an enclosing transaction rollback", async () => {
    await database.sql(
      `BEGIN; ${fixture} ${seed} ${claims()} ${save(create)} ROLLBACK;`,
    );
    expect(
      await database.sql(
        "SELECT (SELECT count(*) FROM public.categories)+(SELECT count(*) FROM public.mutation_receipts)+(SELECT count(*) FROM public.scope_changes)",
      ),
    ).toBe("0");
  });

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} duplicate creates and opposing reparent commands`, async () => {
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
            `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(45)}','${budget}','Synthetic other root','expense');`,
        );
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((request) => ({
              prepare: `CREATE FUNCTION pg_temp.category_command() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN PERFORM public.fn_category_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
          WHEN check_violation THEN IF SQLERRM='EB_CATEGORY_DEPTH' THEN RETURN 'depth'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.category_command() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.category_command()`,
            })),
          );
        const creates = await race([create, create]);
        expect(creates.filter((value) => value === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        if (isolation === "REPEATABLE READ")
          expect(creates).toContain("stale-snapshot");
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe("1");
        const moves = await race([
          { ...update, patch: { parentId: id(45) } },
          {
            ...update,
            requestId: id(411),
            categoryId: id(45),
            patch: { parentId: category },
          },
        ]);
        expect(moves.filter((value) => value === "committed")).toHaveLength(1);
        expect(moves).toContain(
          isolation === "READ COMMITTED" ? "depth" : "stale-snapshot",
        );
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.categories WHERE id IN ('${category}','${id(45)}') AND parent_id IS NOT NULL`,
          ),
        ).toBe("1");
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders ${isolation} category writes against membership revocation`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + seed);
        const result = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.category_write() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_category_mutate(${json(update)}); RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.category_write() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.category_write()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.category_revoke() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;`,
            run: "SELECT pg_temp.category_revoke()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(result[1]).toBe("revoked");
          expect(["committed", "denied"]).toContain(result[0]);
        } else
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(result);
        expect(
          await isolated.sql(
            `SELECT version FROM public.categories WHERE id='${category}'`,
          ),
        ).toBe(result[0] === "committed" ? "2" : "1");
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(result[0] === "committed" ? "1" : "0");
      } finally {
        await isolated.dispose();
      }
    });
  }
});
