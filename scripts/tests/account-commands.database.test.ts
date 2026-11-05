import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  accountMutationResultSchema,
  accountTotalsSchema,
  calculateAccountTotals,
} from "../../packages/core/src/accounts.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const account = id(30);
const maximum = Number.MAX_SAFE_INTEGER;
const seed = `INSERT INTO public.accounts(id, budget_id, name, description, balance, type, icon_name, sort_order)
  VALUES ('${account}', '${budget}', 'Synthetic original account', 'Synthetic description', 100, 'checking', 'custom:synthetic', 1.1);`;
const create = {
  command: "account.create",
  requestId: id(300),
  budgetId: budget,
  input: { name: " Synthetic created account ", balance: 0 },
};
const update = {
  command: "account.update",
  requestId: id(301),
  budgetId: budget,
  accountId: account,
  expectedVersion: 1,
  patch: { name: "Synthetic renamed account" },
};
const adjust = {
  command: "account.adjustBalance",
  requestId: id(302),
  budgetId: budget,
  accountId: account,
  expectedVersion: 1,
  input: { balance: 250 },
};
const edit = {
  command: "account.edit",
  requestId: id(303),
  budgetId: budget,
  accountId: account,
  expectedVersion: 1,
  input: {
    name: " Synthetic edited account ",
    description: "Synthetic edited description",
    iconName: null,
    type: "savings",
    balance: -250,
  },
};
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result', public.fn_account_mutate(${json(request)})::text, true);`;
const reject = (
  request: unknown,
  condition: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_account_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM = '${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact account command rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("authorized accounts, balance adjustment and exact aggregates", () => {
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
    "allows budget writer %s to create a complete server-owned account result",
    async (actor) => {
      const result = accountMutationResultSchema.parse(
        await run(save(create), undefined, actor),
      );
      expect(result).toMatchObject({
        requestId: create.requestId,
        deleted: [],
        scopeRevision: 1,
        entities: [
          {
            kind: "account",
            entity: {
              budgetId: budget,
              name: "Synthetic created account",
              balance: 0,
              type: "checking",
              description: null,
              iconName: null,
              bankAccountId: null,
              lastModifiedBy: id(actor),
              sortOrder: "2.1",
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

  it("defaults the first order and supports exact sixty-place ranks and UTC mapping", async () => {
    const first = accountMutationResultSchema.parse(
      await run(
        save(create),
        undefined,
        1,
        "SET LOCAL TIME ZONE 'Pacific/Auckland';",
      ),
    );
    expect(first.entities[0]?.entity.sortOrder).toBe("1");
    const rank = "0." + "0".repeat(59) + "1";
    const result = accountMutationResultSchema.parse(
      await run(
        save({
          ...create,
          input: {
            ...create.input,
            sortOrder: rank,
            balance: -maximum,
            type: "savings",
          },
        }),
      ),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      sortOrder: rank,
      balance: -maximum,
      type: "savings",
    });
  });

  it("preserves omitted fields and derives the editor on metadata updates", async () => {
    const result = accountMutationResultSchema.parse(
      await run(save(update), undefined, 2),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      id: account,
      name: "Synthetic renamed account",
      balance: 100,
      description: "Synthetic description",
      iconName: "custom:synthetic",
      sortOrder: "1.1",
      type: "checking",
      lastModifiedBy: id(2),
      version: 2,
    });
  });

  it.each([1, 2, 4])(
    "commits writer %s editor fields under one version and receipt",
    async (actor) => {
      const result = accountMutationResultSchema.parse(
        await run(save(edit), undefined, actor),
      );
      expect(result.entities[0]?.entity).toMatchObject({
        ...edit.input,
        name: "Synthetic edited account",
        id: account,
        sortOrder: "1.1",
        bankAccountId: null,
        version: 2,
        lastModifiedBy: id(actor),
      });
      expect(
        await run(
          `${save(edit)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
       ${save({ ...edit, input: { ...edit.input, name: "Synthetic edited account" } })}
       ${reject({ ...edit, input: { ...edit.input, balance: 251 } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}
       ${reject({ ...edit, requestId: id(304) }, "raise_exception", "EB_VERSION_CONFLICT")}`,
          `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,
       'version',(SELECT version FROM public.accounts WHERE id='${account}'),
       'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
       'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
          actor,
        ),
      ).toEqual({
        same: true,
        version: 2,
        revision: 1,
        receipts: 1,
        events: 1,
        deliveries: 1,
      });
    },
  );

  it.each(["duplicate", "overflow"])(
    "rolls back every editor field on %s failure",
    async (failure) => {
      const request = {
        ...edit,
        input: { ...edit.input, name: "Synthetic other", balance: 1 },
      };
      const setup =
        seed +
        `INSERT INTO public.accounts(budget_id,name,type,balance) VALUES
      ('${budget}','${failure === "duplicate" ? "Synthetic other" : "Synthetic maximum"}','savings',${failure === "duplicate" ? 0 : maximum});`;
      expect(
        await run(
          reject(
            request,
            failure === "duplicate"
              ? "unique_violation"
              : "numeric_value_out_of_range",
            failure === "duplicate"
              ? "EB_DUPLICATE_NAME"
              : "EB_AMOUNT_OVERFLOW",
          ),
          `jsonb_build_object('entity',eb_private.fn_account_json('${budget}','${account}'),
       'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
       'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
          2,
          setup,
        ),
      ).toMatchObject({
        entity: {
          id: account,
          name: "Synthetic original account",
          description: "Synthetic description",
          iconName: "custom:synthetic",
          balance: 100,
          type: "checking",
          sortOrder: "1.1",
          version: 1,
          lastModifiedBy: null,
        },
        revision: 0,
        receipts: 0,
        events: 0,
        deliveries: 0,
      });
    },
  );

  it("distinguishes cleared nullable fields from empty text and missing fields", async () => {
    for (const value of [null, ""]) {
      const result = accountMutationResultSchema.parse(
        await run(
          save({ ...update, patch: { description: value, iconName: value } }),
        ),
      );
      expect(result.entities[0]?.entity).toMatchObject({
        description: value,
        iconName: value,
        name: "Synthetic original account",
        balance: 100,
      });
    }
  });

  it("sets an explicit balance once, versions it and records only minimal changes", async () => {
    const result = accountMutationResultSchema.parse(await run(save(adjust)));
    expect(result.entities[0]?.entity).toMatchObject({
      balance: 250,
      version: 2,
      lastModifiedBy: id(1),
    });
    expect(
      await run(
        save(adjust),
        `jsonb_build_object('version', (SELECT version FROM public.accounts WHERE id = '${account}'),
      'budgetVersion', (SELECT version FROM public.budgets WHERE id = '${budget}'), 'events', (SELECT jsonb_agg(jsonb_build_object('kind',entity_kind,'id',entity_id,'version',entity_version,'operation',operation)) FROM public.scope_changes),
      'deliveries',(SELECT count(*) FROM public.change_delivery), 'receipts',(SELECT count(*) FROM public.mutation_receipts), 'currencyLocked',(SELECT currency_locked FROM eb_private.budget_guards WHERE budget_id = '${budget}'))`,
      ),
    ).toEqual({
      version: 2,
      budgetVersion: 1,
      events: [
        { kind: "account", id: account, version: 2, operation: "upsert" },
      ],
      deliveries: 1,
      receipts: 1,
      currencyLocked: true,
    });
  });

  it.each([3, 5, 6])(
    "denies unapproved or non-writing actor %s without exposing account versions",
    async (actor) => {
      const code = actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED";
      await run(
        `${reject(create, "insufficient_privilege", code)} ${reject(update, "insufficient_privilege", code)} ${reject(adjust, "insufficient_privilege", code)} ${reject(edit, "insufficient_privilege", code)}`,
        "true",
        actor,
      );
    },
  );

  it("denies anonymous, service, direct-table and unready local mutations", async () => {
    await database.sql(
      `BEGIN; ${fixture} SET LOCAL ROLE authenticated; ${reject(create, "insufficient_privilege", "EB_UNAUTHENTICATED")} ROLLBACK;`,
    );
    for (const role of ["anon", "service_role"])
      await database.sql(
        `BEGIN; SET LOCAL ROLE ${role}; DO $assert$ BEGIN BEGIN PERFORM public.fn_account_mutate(${json(create)}); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected command execution'; END $assert$; ROLLBACK;`,
      );
    await run(
      `DO $assert$ BEGIN BEGIN UPDATE public.accounts SET balance = 1 WHERE id = '${account}'; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Direct write succeeded'; END $assert$;`,
      "true",
    );
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${reject(create, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`,
      );
      expect(await local.sql("SELECT count(*) FROM public.accounts")).toBe("0");
    } finally {
      await local.dispose();
    }
  });

  it("refuses foreign budgets, unknown accounts and forged authority or computed fields", async () => {
    await run(
      `${reject({ ...create, budgetId: id(99) }, "insufficient_privilege", "EB_DENIED")}
      ${reject({ ...update, accountId: id(99) }, "insufficient_privilege", "EB_DENIED")}
      ${reject({ ...edit, budgetId: id(99) }, "insufficient_privilege", "EB_DENIED")}
      ${reject({ ...edit, accountId: id(99) }, "insufficient_privilege", "EB_DENIED")}`,
      "true",
    );
    for (const request of [
      { ...create, actorId: id(2) },
      { ...edit, actorId: id(2) },
      { ...edit, expectedVersion: "1" },
      ...Object.keys(edit.input).map((field) => ({
        ...edit,
        input: Object.fromEntries(
          Object.entries(edit.input).filter(([key]) => key !== field),
        ),
      })),
      ...[
        "bankAccountId",
        "lastModifiedBy",
        "budgetId",
        "version",
        "sortOrder",
      ].map((field) => ({ ...edit, input: { ...edit.input, [field]: null } })),
      { ...create, input: { ...create.input, id: account } },
      { ...create, input: { ...create.input, bankAccountId: id(99) } },
      { ...create, input: { ...create.input, lastModifiedBy: id(2) } },
      { ...update, patch: {} },
      { ...update, patch: { balance: 5 } },
      { ...update, patch: { version: 2 } },
      { ...update, patch: { budgetId: id(99) } },
      { ...adjust, input: { delta: 5 } },
      { ...adjust, input: { balance: 2, delta: 1 } },
      { ...create, command: "account.delete" },
      { ...update, expectedVersion: 0 },
      { ...update, expectedVersion: "1" },
    ])
      await run(
        reject(request, "invalid_parameter_value", "EB_INVALID_INPUT"),
        "true",
      );
  });

  it("validates exact JSON money before storage conversion", async () => {
    for (const balance of [null, "1", [], {}])
      await run(
        reject(
          { ...create, input: { ...create.input, balance } },
          "invalid_parameter_value",
          "EB_INVALID_MONEY",
        ),
        "true",
      );
    for (const balance of [0.5, -0.5])
      await run(
        reject(
          { ...create, input: { ...create.input, balance } },
          "invalid_parameter_value",
          "EB_FRACTIONAL_MINOR_UNITS",
        ),
        "true",
      );
    for (const balance of [maximum + 1, -maximum - 1])
      await run(
        reject(
          { ...adjust, input: { balance } },
          "numeric_value_out_of_range",
          "EB_AMOUNT_OVERFLOW",
        ),
        "true",
      );
    const result = accountMutationResultSchema.parse(
      await run(save({ ...adjust, input: { balance: -maximum } })),
    );
    expect(result.entities[0]?.entity.balance).toBe(-maximum);
  });

  it("matches Unicode names, text limits, nullable fields, enum and rank input", async () => {
    const result = accountMutationResultSchema.parse(
      await run(
        save({
          ...create,
          input: {
            ...create.input,
            name: "\ufeff" + "🥕".repeat(200),
            description: "🥕".repeat(1000),
            iconName: "custom:synthetic",
          },
        }),
      ),
    );
    expect(result.entities[0]?.entity.name).toBe("🥕".repeat(200));
    for (const input of [
      { ...create.input, name: " " },
      { ...create.input, name: "🥕".repeat(201) },
      { ...create.input, description: "🥕".repeat(1001) },
      { ...create.input, description: 1 },
      { ...create.input, iconName: false },
      { ...create.input, type: null },
      { ...create.input, type: "loan" },
    ])
      await run(
        reject(
          { ...create, input },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
    for (const sortOrder of [1, null, "1.0", "-0"])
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
  });

  it("enforces case-insensitive name uniqueness within each budget with full rollback", async () => {
    for (const request of [
      {
        ...create,
        input: { ...create.input, name: " SYNTHETIC ORIGINAL ACCOUNT " },
      },
      { ...update, patch: { name: "Synthetic other" } },
    ])
      await run(
        reject(request, "unique_violation", "EB_DUPLICATE_NAME"),
        "true",
        1,
        seed +
          `INSERT INTO public.accounts(budget_id,name,type) VALUES ('${budget}','Synthetic other','savings');`,
      );
    expect(
      await run(
        `DO $assert$ BEGIN BEGIN INSERT INTO public.accounts(budget_id,name,type) VALUES ('${budget}','SYNTHETIC ORIGINAL ACCOUNT','checking'); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected direct insert'; END $assert$;`,
        "true",
      ),
    ).toBe(true);
    expect(
      lastJson(
        await database.sql(`BEGIN; ${fixture} ${seed}
      INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic other budget','BHD');
      INSERT INTO public.accounts(budget_id,name,type) VALUES ('${id(21)}','Synthetic original account','checking');
      SELECT to_jsonb((SELECT count(*) FROM public.accounts)); ROLLBACK;`),
      ),
    ).toBe(2);
  });

  it("keeps Unicode case uniqueness independent of the column's platform collation", async () => {
    const first = {
      ...create,
      input: { name: "Synthetic ÁRBOL Ñ", balance: 0 },
    };
    const duplicate = {
      ...create,
      requestId: id(309),
      input: { name: "synthetic árbol ñ", balance: 0 },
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
        `ALTER TABLE public.accounts ALTER COLUMN name TYPE text COLLATE "C";`,
      );
      await isolated.sql(migrationTransaction(manifest, "hosted", sources));
      expect(
        await isolated.sql(
          `SELECT attcollation::regcollation::text FROM pg_attribute WHERE attrelid='public.accounts'::regclass AND attname='name';`,
        ),
      ).toBe('"C"');
      expect(
        lastJson(
          await isolated.sql(`BEGIN; ${fixture} ${claims()}
        ${save(first)} ${reject(duplicate, "unique_violation", "EB_DUPLICATE_NAME")}
        RESET ROLE; SELECT to_jsonb((SELECT count(*) FROM public.accounts)); ROLLBACK;`),
        ),
      ).toBe(1);
    } finally {
      await isolated.dispose();
    }
  });

  it("returns the same normalized receipt without repeating versions, timestamps or delivery", async () => {
    const request = { ...create, input: { ...create.input, balance: 1 } };
    expect(
      await run(
        `${save(request)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
      SELECT set_config('synthetic.result',public.fn_account_mutate(${json({ ...request, input: { name: "Synthetic created account", balance: 1, description: null, iconName: null, type: "checking" } }).replace('"balance":1', '"balance":1.0')})::text,true);`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb = current_setting('synthetic.result')::jsonb,'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'events',(SELECT count(*) FROM public.scope_changes))`,
      ),
    ).toEqual({ same: true, receipts: 1, revision: 1, events: 1 });
    await run(
      `${save(adjust)} ${reject({ ...adjust, input: { balance: 251 } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });

  it("checks current writing permission on receipt replay and shares request IDs across commands", async () => {
    await run(
      `${save(create)} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}';
      ${claims(2)} ${reject(create, "insufficient_privilege", "EB_DENIED")}`,
      "true",
      2,
    );
    await run(
      `SELECT public.fn_budget_mutate(${json({ command: "budget.create", requestId: create.requestId, input: { name: "Synthetic separate budget", currency: "JPY" } })});
      ${reject(create, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });

  it("returns permanent stale-version conflicts without changing a committed result", async () => {
    expect(
      await run(
        `${save(adjust)} ${reject({ ...adjust, requestId: id(310) }, "raise_exception", "EB_VERSION_CONFLICT")}
      ${reject(update, "raise_exception", "EB_VERSION_CONFLICT")}`,
        `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${account}'),'version',(SELECT version FROM public.accounts WHERE id='${account}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual({ balance: 250, version: 2, receipts: 1 });
  });

  it("matches exact aggregate cancellation with the shared calculator", async () => {
    const inputs = [
      { type: "checking" as const, balance: maximum },
      { type: "checking" as const, balance: 1 },
      { type: "checking" as const, balance: -1 },
      { type: "savings" as const, balance: -maximum },
    ];
    const setup = inputs
      .map(
        (entry, i) =>
          `INSERT INTO public.accounts(budget_id,name,type,balance) VALUES ('${budget}','Synthetic aggregate ${i}','${entry.type}',${entry.balance});`,
      )
      .join("\n");
    const actual = accountTotalsSchema.parse(
      await run(
        save(create),
        `eb_private.fn_account_totals('${budget}')`,
        1,
        setup,
      ),
    );
    expect(actual).toEqual(calculateAccountTotals(inputs));
    expect(
      accountTotalsSchema.parse(
        await run(
          "SELECT 1;",
          `eb_private.fn_account_totals('${budget}')`,
          1,
          "",
        ),
      ),
    ).toEqual({ checking: 0, savings: 0, total: 0 });
  });

  it.each(["checking", "savings", "total"])(
    "rejects unsafe %s totals and rolls back the entity, receipt and revision",
    async (group) => {
      const setup = `INSERT INTO public.accounts(budget_id,name,type,balance) VALUES ('${budget}','Synthetic maximum','${group === "savings" ? "savings" : "checking"}',${maximum});`;
      const request = {
        ...create,
        input: {
          ...create.input,
          balance: 1,
          type: group === "checking" ? "checking" : "savings",
        },
      };
      expect(
        await run(
          reject(request, "numeric_value_out_of_range", "EB_AMOUNT_OVERFLOW"),
          `jsonb_build_object('accounts',(SELECT count(*) FROM public.accounts),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
          1,
          setup,
        ),
      ).toEqual({ accounts: 1, receipts: 0, revision: 0 });
    },
  );

  it("checks negative totals and type changes even when the grand total fits", async () => {
    const setup = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES
      ('${account}','${budget}','Synthetic positive','savings',1), ('${id(31)}','${budget}','Synthetic negative','savings',-1),
      ('${id(32)}','${budget}','Synthetic maximum','checking',${maximum});`;
    await run(
      reject(
        { ...update, patch: { type: "checking" } },
        "numeric_value_out_of_range",
        "EB_AMOUNT_OVERFLOW",
      ),
      "true",
      1,
      setup,
    );
    await run(
      reject(
        { ...create, input: { ...create.input, balance: -1 } },
        "numeric_value_out_of_range",
        "EB_AMOUNT_OVERFLOW",
      ),
      "true",
      1,
      seed +
        `UPDATE public.accounts SET balance=-${maximum} WHERE id='${account}';`,
    );
  });

  it("rolls back version and scope-revision exhaustion", async () => {
    for (const [setup, message] of [
      [
        `UPDATE public.accounts SET version=${maximum} WHERE id='${account}';`,
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`,
        "EB_REVISION_OVERFLOW",
      ],
    ]) {
      const request =
        message === "EB_VERSION_OVERFLOW"
          ? { ...adjust, expectedVersion: maximum }
          : adjust;
      expect(
        await run(
          reject(request, "numeric_value_out_of_range", message!),
          `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${account}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          1,
          seed + setup,
        ),
      ).toEqual({ balance: 100, receipts: 0 });
    }
  });

  it("does not leave financial data or a currency latch after an enclosing rollback", async () => {
    await database.sql(
      `BEGIN; ${fixture} ${claims()} ${save(create)} ROLLBACK;`,
    );
    expect(
      await database.sql(
        "SELECT (SELECT count(*) FROM public.accounts)+(SELECT count(*) FROM public.mutation_receipts)+(SELECT count(*) FROM public.scope_changes)+(SELECT count(*) FROM eb_private.budget_guards)",
      ),
    ).toBe("0");
  });

  it("preserves server-owned bank links during editor changes", async () => {
    const setup =
      seed +
      `INSERT INTO public.bank_connections(id,budget_id,owner_user_id) VALUES ('${id(40)}','${budget}','${id(1)}');
      INSERT INTO public.bank_accounts(id,budget_id,connection_id,external_id,name,currency) VALUES ('${id(41)}','${budget}','${id(40)}','synthetic-source','Synthetic linked bank','JPY');
      UPDATE public.accounts SET bank_account_id='${id(41)}' WHERE id='${account}';`;
    const result = accountMutationResultSchema.parse(
      await run(save(update), undefined, 2, setup),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      bankAccountId: id(41),
      lastModifiedBy: id(2),
      version: 2,
    });
    const edited = accountMutationResultSchema.parse(
      await run(save(edit), undefined, 2, setup),
    );
    expect(edited.entities[0]?.entity).toMatchObject({
      bankAccountId: id(41),
      sortOrder: "1.1",
      balance: -250,
      name: "Synthetic edited account",
      lastModifiedBy: id(2),
      version: 2,
    });
    await run(
      reject(
        { ...update, patch: { bankAccountId: null } },
        "invalid_parameter_value",
        "EB_INVALID_INPUT",
      ),
      "true",
      2,
      setup,
    );
  });

  it.each([
    ["READ COMMITTED", "membership", adjust],
    ["REPEATABLE READ", "membership", adjust],
    ["READ COMMITTED", "identity", adjust],
    ["REPEATABLE READ", "identity", adjust],
    ["READ COMMITTED", "membership", edit],
    ["REPEATABLE READ", "membership", edit],
    ["READ COMMITTED", "identity", edit],
    ["REPEATABLE READ", "identity", edit],
  ] as const)(
    "orders %s account write against %s revocation with %j",
    async (isolation, operation, request) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + seed);
        const results = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.authorized_account() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN PERFORM public.fn_account_mutate(${json(request)}); RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock';
            WHEN insufficient_privilege THEN IF SQLERRM='${operation === "membership" ? "EB_DENIED" : "EB_UNAUTHENTICATED"}' THEN RETURN 'denied'; END IF; RAISE; END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.authorized_account() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.authorized_account()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_account_writer() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN ${operation === "membership" ? `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'` : `DELETE FROM auth.users WHERE id='${id(2)}'`}; RETURN 'revoked';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;`,
            run: "SELECT pg_temp.revoke_account_writer()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(results[1]).toBe("revoked");
          expect(["committed", "denied"]).toContain(results[0]);
        } else
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(results);
        expect(
          await isolated.sql(
            `SELECT balance FROM public.accounts WHERE id='${account}'`,
          ),
        ).toBe(
          results[0] === "committed" ? String(request.input.balance) : "100",
        );
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(results[0] === "committed" ? "1" : "0");
      } finally {
        await isolated.dispose();
      }
    },
  );

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} duplicate creation and conflicting balance writes`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(`BEGIN; ${fixture} ${seed} COMMIT;`);
        const races = async (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((request) => ({
              prepare: `CREATE FUNCTION pg_temp.account_command() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_account_mutate(${json(request)}); RETURN 'committed';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;
            GRANT EXECUTE ON FUNCTION pg_temp.account_command() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.account_command()`,
            })),
          );
        const creation = await races([create, create]);
        expect(creation.filter((value) => value === "committed").length).toBe(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        expect(
          creation.every(
            (value) => value === "committed" || value === "stale-snapshot",
          ),
        ).toBe(true);
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.accounts WHERE id<>'${account}'`,
          ),
        ).toBe("1");
        const changes = await races([
          adjust,
          { ...adjust, requestId: id(311), input: { balance: 300 } },
        ]);
        expect(changes.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(changes).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        expect(
          await isolated.sql(
            `SELECT version FROM public.accounts WHERE id='${account}'`,
          ),
        ).toBe("2");
        const before = JSON.parse(
          await isolated.sql(
            `SELECT jsonb_build_object('name',name,'balance',balance) FROM public.accounts WHERE id='${account}'`,
          ),
        );
        const editing = await races([
          { ...edit, expectedVersion: 2 },
          {
            ...adjust,
            requestId: id(312),
            expectedVersion: 2,
            input: { balance: 500 },
          },
        ]);
        expect(editing.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(editing).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        const after = JSON.parse(
          await isolated.sql(
            `SELECT jsonb_build_object('name',name,'balance',balance,'version',version) FROM public.accounts WHERE id='${account}'`,
          ),
        );
        expect(after).toEqual(
          editing[0] === "committed"
            ? { name: "Synthetic edited account", balance: -250, version: 3 }
            : { name: before.name, balance: 500, version: 3 },
        );
      } finally {
        await isolated.dispose();
      }
    });

    it(`prevents ${isolation} concurrent aggregate overflow`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(`BEGIN; ${fixture} COMMIT;`);
        const results = await synchronizedSql(
          isolated,
          isolation,
          [1, maximum].map((balance, index) => ({
            prepare: `CREATE FUNCTION pg_temp.aggregate_command() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_account_mutate(${json({ ...create, requestId: id(320 + index), input: { name: `Synthetic race ${index}`, balance } })}); RETURN 'committed';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN numeric_value_out_of_range THEN IF SQLERRM='EB_AMOUNT_OVERFLOW' THEN RETURN 'overflow'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;
            GRANT EXECUTE ON FUNCTION pg_temp.aggregate_command() TO authenticated;`,
            run: `${claims()} SELECT pg_temp.aggregate_command()`,
          })),
        );
        expect(results.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(results).toContain(
          isolation === "READ COMMITTED" ? "overflow" : "stale-snapshot",
        );
        expect(await isolated.sql("SELECT count(*) FROM public.accounts")).toBe(
          "1",
        );
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe("1");
      } finally {
        await isolated.dispose();
      }
    });
  }
});
