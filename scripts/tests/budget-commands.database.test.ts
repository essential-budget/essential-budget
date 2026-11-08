import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  budgetCommandSchema,
  budgetMutationResultSchema,
  budgetNameSchema,
} from "../../packages/core/src/budgets.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";

import { id, budget, json, fixture, claims } from "./mutation-fixture.js";

const create = {
  command: "budget.create",
  requestId: id(200),
  input: { name: " Synthetic created ", currency: "BHD" },
};
const update = {
  command: "budget.update",
  requestId: id(201),
  budgetId: budget,
  expectedVersion: 1,
  patch: { name: "Synthetic renamed" },
};
const remove = {
  command: "budget.delete",
  requestId: id(202),
  budgetId: budget,
  expectedVersion: 1,
};
const soleOwner = `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(4)}';`;
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result', public.fn_budget_mutate(${json(request)})::text, true);`;
const reject = (
  request: unknown,
  condition: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_budget_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM = '${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact budget command rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("authorized budget commands and durable mutation receipts", () => {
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
    setup = "",
  ) =>
    lastJson(
      await database.sql(
        `BEGIN; ${fixture} ${setup} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );

  it("creates a server-identified budget and owner with a complete committed result", async () => {
    const actual = z
      .strictObject({
        result: budgetMutationResultSchema,
        owners: z.number(),
        receipts: z.number(),
        changes: z.number(),
        deliveries: z.number(),
        personalRevision: z.number(),
      })
      .parse(
        await run(
          save(create),
          `jsonb_build_object('result', current_setting('synthetic.result')::jsonb,
        'owners', (SELECT count(*) FROM public.budget_access WHERE budget_id <> '${budget}' AND user_id = '${id(1)}' AND role = 'owner'),
        'receipts', (SELECT count(*) FROM public.mutation_receipts), 'changes', (SELECT count(*) FROM public.scope_changes),
        'deliveries', (SELECT count(*) FROM public.change_delivery), 'personalRevision', (SELECT revision FROM public.scope_revisions WHERE kind = 'personal' AND id = '${id(1)}'))`,
        ),
      );
    expect(actual).toMatchObject({
      owners: 1,
      receipts: 1,
      changes: 2,
      deliveries: 2,
      personalRevision: 1,
      result: {
        requestId: create.requestId,
        scopeRevision: 1,
        deleted: [],
        entities: [
          {
            kind: "budget",
            entity: {
              name: "Synthetic created",
              currency: "BHD",
              receiptsFirst: false,
              shareDetailsVisibleToAll: false,
              isAiGenerated: false,
              themeId: null,
              iconSetId: null,
              permission: "owner",
              version: 1,
            },
          },
        ],
      },
    });
    expect(actual.result.entities[0]?.entity.id).toMatch(
      /-7[0-9a-f]{3}-[89ab]/,
    );
    expect(actual.result.entities[0]?.entity.createdAt).toBe(
      actual.result.entities[0]?.entity.updatedAt,
    );
  });

  it.each([2, 4, 5, 6])(
    "allows approved member %s to create an independently owned budget",
    async (actor) => {
      expect(
        budgetMutationResultSchema.parse(
          await run(save(create), undefined, actor),
        ).entities[0]?.entity.permission,
      ).toBe("owner");
    },
  );

  it("normalizes names consistently with the shared Unicode contract", async () => {
    for (const name of [
      " \tSynthetic café's 🥕\n",
      "\ufeff\u00a0Synthetic\u3000",
      "🥕".repeat(200),
      "a\u0085b",
    ]) {
      const result = budgetMutationResultSchema.parse(
        await run(save({ ...create, input: { ...create.input, name } })),
      );
      expect(result.entities[0]?.entity.name).toBe(
        budgetNameSchema.parse(name),
      );
    }
    for (const name of ["", " \t\n", "🥕".repeat(201), null, 1])
      await run(
        reject(
          { ...create, input: { ...create.input, name } },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
  });

  it("rejects unauthenticated, unapproved, service and unready local writes", async () => {
    await database.sql(`BEGIN; ${fixture} SET LOCAL ROLE authenticated;
      ${reject(create, "insufficient_privilege", "EB_UNAUTHENTICATED")} ROLLBACK;`);
    await run(
      reject(create, "insufficient_privilege", "EB_MEMBERSHIP_REQUIRED"),
      "true",
      3,
    );
    await database.sql(`BEGIN; ${fixture} SET LOCAL ROLE service_role;
      DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_mutate(${json(create)}); EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
      RAISE EXCEPTION 'Service role executed a user mutation'; END $assert$; ROLLBACK;`);
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(`SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity();
        ${reject(create, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`);
      expect(await local.sql("SELECT count(*) FROM public.budgets")).toBe("0");
    } finally {
      await local.dispose();
    }
  });

  it.each([2, 5, 6])(
    "denies update/delete for non-owner %s without revealing foreign versions",
    async (actor) => {
      await run(
        `${reject(update, "insufficient_privilege", "EB_DENIED")}
      ${reject(remove, "insufficient_privilege", "EB_DENIED")}
      ${reject({ ...update, budgetId: id(99), expectedVersion: 999 }, "insufficient_privilege", "EB_DENIED")}`,
        "true",
        actor,
      );
    },
  );

  it("permits a co-owner update with patch omissions preserved and personal list invalidations", async () => {
    const actual = await run(
      save({ ...update, patch: { receiptsFirst: true } }),
      `jsonb_build_object('result', current_setting('synthetic.result')::jsonb,
      'audiences', (SELECT jsonb_agg(scope_id ORDER BY scope_id) FROM public.scope_changes WHERE scope_kind = 'personal'),
      'eventsMinimal', (SELECT bool_and(entity_kind = 'budget' AND entity_id = '${budget}' AND entity_version = 2) FROM public.scope_changes))`,
      4,
    );
    const parsed = z
      .strictObject({
        result: budgetMutationResultSchema,
        audiences: z.array(z.string()),
        eventsMinimal: z.boolean(),
      })
      .parse(actual);
    expect(parsed).toMatchObject({
      audiences: [id(1), id(2), id(4), id(6)],
      eventsMinimal: true,
      result: {
        scopeRevision: 1,
        entities: [
          {
            entity: {
              name: "Synthetic original",
              receiptsFirst: true,
              shareDetailsVisibleToAll: false,
              currency: "JPY",
              permission: "owner",
              version: 2,
            },
          },
        ],
      },
    });
  });

  it("rejects malformed envelopes, forged authority, null patch fields and unknown currencies", async () => {
    for (const request of [
      null,
      [],
      {},
      { ...create, actorId: id(5) },
      { ...create, input: { ...create.input, id: id(99) } },
      { ...create, input: { ...create.input, permission: "owner" } },
      { ...create, input: { ...create.input, isAiGenerated: true } },
      { ...create, input: { ...create.input, receiptsFirst: null } },
      { ...create, input: { name: "Synthetic" } },
      { ...update, expectedVersion: 0.5 },
      { ...update, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...update, patch: {} },
      { ...update, patch: { name: null } },
      { ...update, patch: { themeId: null } },
      { ...remove, patch: {} },
      { ...remove, budgetId: "foreign" },
      { ...create, requestId: "request" },
      { ...create, command: "budget.replace" },
    ])
      await run(
        reject(request, "invalid_parameter_value", "EB_INVALID_INPUT"),
        "true",
      );
    for (const currency of ["ZZZ", "usd", null, 1])
      await run(
        reject(
          { ...create, input: { ...create.input, currency } },
          "invalid_parameter_value",
          "EB_UNSUPPORTED_CURRENCY",
        ),
        "true",
      );
  });

  it("replays normalized identical requests without new rows, timestamps, revisions or delivery", async () => {
    const normalized = budgetCommandSchema.parse(create);
    const output = await run(
      `${save(create)}
      SELECT set_config('synthetic.first', current_setting('synthetic.result'), true);
      ${save(normalized)}`,
      `jsonb_build_object('same', current_setting('synthetic.first')::jsonb = current_setting('synthetic.result')::jsonb,
        'budgets', (SELECT count(*) FROM public.budgets), 'receipts', (SELECT count(*) FROM public.mutation_receipts),
        'changes', (SELECT count(*) FROM public.scope_changes), 'deliveries', (SELECT count(*) FROM public.change_delivery))`,
    );
    expect(output).toEqual({
      same: true,
      budgets: 2,
      receipts: 1,
      changes: 2,
      deliveries: 2,
    });
    await run(
      `${save(update)} ${reject({ ...update, patch: { name: "Synthetic different" } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}
      ${reject({ ...remove, requestId: update.requestId }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });

  it("does not replay stale data after ownership is revoked", async () => {
    const output =
      await database.sql(`BEGIN; ${fixture} ${claims()} ${save(update)} RESET ROLE;
      UPDATE public.budget_access SET role = 'view' WHERE budget_id = '${budget}' AND user_id = '${id(1)}';
      ${claims()} ${reject(update, "insufficient_privilege", "EB_DENIED")} RESET ROLE;
      SELECT count(*) FROM public.mutation_receipts; ROLLBACK;`);
    expect(output.split("\n").at(-2)).toBe("1");
  });

  it("scopes request IDs to the authenticated actor and normalizes integral version spellings", async () => {
    const result =
      await database.sql(`BEGIN; ${fixture} ${claims()} ${save(update)}
      SELECT set_config('synthetic.first', current_setting('synthetic.result'), true);
      SELECT set_config('synthetic.result', public.fn_budget_mutate(jsonb_set(${json(update)}, '{expectedVersion}', '1.0'))::text, true);
      RESET ROLE; SELECT set_config('synthetic.same', (current_setting('synthetic.first')::jsonb = current_setting('synthetic.result')::jsonb)::text, true);
      ${claims(4)} ${save({ ...update, expectedVersion: 2, patch: { name: "Synthetic second actor" } })} RESET ROLE;
      SELECT jsonb_build_object('same', current_setting('synthetic.same')::boolean,
        'receipts', (SELECT count(*) FROM public.mutation_receipts), 'actors', (SELECT count(DISTINCT actor_id) FROM public.mutation_receipts),
        'version', (SELECT version FROM public.budgets WHERE id = '${budget}'));
      ROLLBACK;`);
    expect(lastJson(result)).toEqual({
      same: true,
      receipts: 2,
      actors: 2,
      version: 3,
    });
  });

  it("does not commit a result, owner, receipt or event when the surrounding transaction rolls back", async () => {
    await database.sql(
      `BEGIN; ${fixture} ${claims()} ${save(create)} ROLLBACK;`,
    );
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_object('budgets', (SELECT count(*) FROM public.budgets),
      'owners', (SELECT count(*) FROM public.budget_access), 'receipts', (SELECT count(*) FROM public.mutation_receipts),
      'events', (SELECT count(*) FROM public.scope_changes), 'delivery', (SELECT count(*) FROM public.change_delivery))`),
      ),
    ).toEqual({ budgets: 0, owners: 0, receipts: 0, events: 0, delivery: 0 });
  });

  it("rejects stale versions and preserves committed state on conflicts", async () => {
    const result = await run(
      `${save(update)}
      ${reject({ ...update, requestId: id(203) }, "raise_exception", "EB_VERSION_CONFLICT")}
      ${reject(remove, "raise_exception", "EB_VERSION_CONFLICT")}`,
      `jsonb_build_object('version', (SELECT version FROM public.budgets WHERE id = '${budget}'),
        'receipts', (SELECT count(*) FROM public.mutation_receipts), 'revision', (SELECT revision FROM public.scope_revisions WHERE kind = 'budget' AND id = '${budget}'))`,
    );
    expect(result).toEqual({ version: 2, receipts: 1, revision: 1 });
  });

  it("keeps currency immutable after financial entry while allowing other owner edits", async () => {
    const result = budgetMutationResultSchema.parse(
      await run(
        `${reject({ ...update, patch: { currency: "BHD" } }, "check_violation", "EB_CURRENCY_LOCKED")} ${save(update)}`,
        undefined,
        1,
        `INSERT INTO public.accounts(budget_id, name, type) VALUES ('${budget}', 'Synthetic zero account', 'checking');`,
      ),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      currency: "JPY",
      name: "Synthetic renamed",
      version: 2,
    });
    expect(
      budgetMutationResultSchema.parse(
        await run(save({ ...update, patch: { currency: "BHD" } })),
      ).entities[0]?.entity.currency,
    ).toBe("BHD");
  });

  it.each([1, 4])(
    "returns only current owner %s's authorized count snapshot",
    async (actor) => {
      const read = `SELECT set_config('synthetic.result',public.fn_budget_ownership_read(${json({ budgetId: budget })})::text,true);`;
      expect(await run(read, undefined, actor)).toEqual({
        budgetId: budget,
        version: 1,
        ownerCount: 2,
      });
      if (actor === 1)
        expect(await run(read, undefined, actor, soleOwner)).toEqual({
          budgetId: budget,
          version: 1,
          ownerCount: 1,
        });
    },
  );
  it("rejects malformed ownership requests and non-owner or foreign targets without disclosing counts", async () => {
    for (const input of [
      null,
      {},
      [],
      { budgetId: "invalid" },
      { budgetId: budget, userId: id(4) },
    ]) {
      await run(
        `DO $test$ BEGIN
        BEGIN PERFORM public.fn_budget_ownership_read(${json(input)});EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN;END IF;RAISE;END;
        RAISE EXCEPTION 'Expected ownership input rejection';END $test$;`,
        "true",
      );
    }
    for (const [actor, target] of [
      [2, budget],
      [3, budget],
      [5, budget],
      [6, budget],
      [1, id(999)],
    ] as const) {
      await run(
        `DO $test$ BEGIN
        BEGIN PERFORM public.fn_budget_ownership_read(${json({ budgetId: target })});EXCEPTION WHEN insufficient_privilege THEN
          IF SQLERRM='${actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED"}' THEN RETURN;END IF;RAISE;END;
        RAISE EXCEPTION 'Expected ownership denial';END $test$;`,
        "true",
        actor,
      );
    }
  });

  it.each([1, 4])(
    "refuses deletion by owner %s while preserving every owner and mutation artifact",
    async (actor) => {
      const result = await run(
        reject(remove, "check_violation", "EB_BUDGET_HAS_COOWNERS"),
        `jsonb_build_object('name',(SELECT name FROM public.budgets WHERE id='${budget}'),'version',(SELECT version FROM public.budgets WHERE id='${budget}'),
        'owners',(SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}' AND role='owner'),
        'receipts',(SELECT count(*) FROM public.mutation_receipts),'changes',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
        actor,
      );
      expect(result).toEqual({
        name: "Synthetic original",
        version: 1,
        owners: 2,
        receipts: 0,
        changes: 0,
        deliveries: 0,
      });
    },
  );

  it("deletes an empty budget, versions cleared selection and retains replayable tombstones", async () => {
    const result = await run(
      `${save(remove)}
      SELECT set_config('synthetic.first', current_setting('synthetic.result'), true); ${save(remove)}`,
      `jsonb_build_object(
        'result', current_setting('synthetic.result')::jsonb, 'same', current_setting('synthetic.first')::jsonb = current_setting('synthetic.result')::jsonb,
        'budgets', (SELECT count(*) FROM public.budgets), 'access', (SELECT count(*) FROM public.budget_access),
        'receipts', (SELECT count(*) FROM public.mutation_receipts), 'changes', (SELECT count(*) FROM public.scope_changes),
        'selection', (SELECT last_selected_budget_id FROM public.user_settings WHERE user_id = '${id(1)}'),
        'settingsVersion', (SELECT version FROM public.user_settings WHERE user_id = '${id(1)}'),
        'settingsEvents', (SELECT count(*) FROM public.scope_changes WHERE entity_kind = 'settings' AND entity_version = 2))`,
      1,
      soleOwner +
        `UPDATE public.user_settings SET last_selected_budget_id = '${budget}' WHERE user_id = '${id(1)}';`,
    );
    expect(result).toEqual({
      result: {
        requestId: remove.requestId,
        entities: [],
        deleted: [{ kind: "budget", id: budget, version: 2 }],
        scopeRevision: 1,
      },
      same: true,
      budgets: 0,
      access: 0,
      receipts: 1,
      changes: 6,
      selection: null,
      settingsVersion: 2,
      settingsEvents: 1,
    });
  });

  it("refuses content and jobs until the complete disposal protocol exists", async () => {
    for (const setup of [
      `INSERT INTO public.categories(budget_id, name, type) VALUES ('${budget}', 'Synthetic category', 'expense');`,
      `INSERT INTO public.accounts(budget_id, name, type) VALUES ('${budget}', 'Synthetic account', 'checking');`,
      `INSERT INTO public.jobs(actor_id, scope_kind, scope_id, kind, idempotency_key, input_revision) VALUES ('${id(1)}', 'budget', '${budget}', 'synthetic', 'synthetic', 0);`,
      `INSERT INTO public.job_schedules(actor_id, scope_kind, scope_id, job_kind, key, cadence, interval_seconds, timezone, next_run_at) VALUES ('${id(1)}', 'budget', '${budget}', 'synthetic', 'synthetic', 'interval', 60, 'UTC', CURRENT_TIMESTAMP);`,
    ]) {
      expect(
        await run(
          reject(remove, "foreign_key_violation", "EB_DEPENDENCY_CONFLICT"),
          "jsonb_build_object('budgets', (SELECT count(*) FROM public.budgets), 'receipts', (SELECT count(*) FROM public.mutation_receipts))",
          1,
          soleOwner + setup,
        ),
      ).toEqual({ budgets: 1, receipts: 0 });
    }
  });

  it("rolls back entities, ownership and events when any version or revision is exhausted", async () => {
    for (const [request, setup, code] of [
      [
        update,
        `UPDATE public.budgets SET version = 9007199254740991 WHERE id = '${budget}';`,
        "EB_VERSION_OVERFLOW",
      ],
      [
        update,
        `UPDATE public.scope_revisions SET revision = 9007199254740991 WHERE kind = 'budget';`,
        "EB_REVISION_OVERFLOW",
      ],
      [
        create,
        `UPDATE public.scope_revisions SET revision = 9007199254740991 WHERE kind = 'personal' AND id = '${id(1)}';`,
        "EB_REVISION_OVERFLOW",
      ],
      [
        remove,
        soleOwner +
          `UPDATE public.user_settings SET last_selected_budget_id = '${budget}', version = 9007199254740991 WHERE user_id = '${id(1)}';`,
        "EB_VERSION_OVERFLOW",
      ],
    ] as const) {
      const input =
        code === "EB_VERSION_OVERFLOW" && request.command === "budget.update"
          ? { ...request, expectedVersion: Number.MAX_SAFE_INTEGER }
          : request;
      expect(
        await run(
          reject(input, "numeric_value_out_of_range", code),
          `jsonb_build_object('budgets', (SELECT count(*) FROM public.budgets),
        'access', (SELECT count(*) FROM public.budget_access), 'receipts', (SELECT count(*) FROM public.mutation_receipts), 'changes', (SELECT count(*) FROM public.scope_changes),
        'deliveries', (SELECT count(*) FROM public.change_delivery))`,
          1,
          setup,
        ),
      ).toEqual({
        budgets: 1,
        access: 4,
        receipts: 0,
        changes: 0,
        deliveries: 0,
      });
    }
  });

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "deduplicates concurrent creates and conflicts concurrent edits under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture);
        const participants = (requests: unknown[]) =>
          requests.map((request) => ({
            prepare: `CREATE FUNCTION pg_temp.mutate_budget() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN PERFORM public.fn_budget_mutate(${json(request)}); RETURN 'committed';
          EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE;
            WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.mutate_budget() TO authenticated;`,
            run: `${claims()} SELECT pg_temp.mutate_budget()`,
          }));
        const creates = await synchronizedSql(
          isolated,
          isolation,
          participants([create, create]),
        );
        expect(creates.filter((result) => result === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        if (isolation === "REPEATABLE READ")
          expect(creates).toContain("stale-snapshot");
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe("1");
        expect(await isolated.sql("SELECT count(*) FROM public.budgets")).toBe(
          "2",
        );
        const updates = await synchronizedSql(
          isolated,
          isolation,
          participants([
            update,
            {
              ...update,
              requestId: id(203),
              patch: { name: "Synthetic second writer" },
            },
          ]),
        );
        expect(updates.filter((result) => result === "committed")).toHaveLength(
          1,
        );
        expect(updates.filter((result) => result !== "committed")).toEqual([
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        ]);
        expect(
          await isolated.sql(
            `SELECT version FROM public.budgets WHERE id = '${budget}'`,
          ),
        ).toBe("2");
      } finally {
        await isolated.dispose();
      }
    },
  );

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes deletion against a new co-owner under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + soleOwner);
        const results = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.delete_budget() RETURNS text LANGUAGE plpgsql AS $test$
              BEGIN PERFORM public.fn_budget_mutate(${json(remove)}); RETURN 'deleted';
              EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
                WHEN check_violation THEN IF SQLERRM='EB_BUDGET_HAS_COOWNERS' THEN RETURN 'co-owner';END IF;RAISE;
              END $test$;GRANT EXECUTE ON FUNCTION pg_temp.delete_budget() TO authenticated;`,
            run: `${claims()} SELECT pg_temp.delete_budget()`,
          },
          {
            // Privileged fixture transition exercises the same identity triggers
            // that every supported membership writer must hold before its write.
            prepare: `CREATE FUNCTION pg_temp.add_owner() RETURNS text LANGUAGE plpgsql AS $test$
              BEGIN UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(4)}';
                IF FOUND THEN RETURN 'promoted';ELSE RETURN 'absent';END IF;
              EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;`,
            run: "SELECT pg_temp.add_owner()",
          },
        ]);
        expect(
          isolation === "READ COMMITTED"
            ? [
                ["deleted", "absent"],
                ["co-owner", "promoted"],
              ]
            : [
                ["deleted", "stale-snapshot"],
                ["stale-snapshot", "promoted"],
              ],
        ).toContainEqual(results);
        expect(
          await isolated.sql(`SELECT jsonb_build_object(
          'budgets',(SELECT count(*) FROM public.budgets),
          'owners',(SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}' AND role='owner'),
          'receipts',(SELECT count(*) FROM public.mutation_receipts),
          'changes',(SELECT count(*) FROM public.scope_changes))`),
        ).toBe(
          results[0] === "deleted"
            ? '{"owners": 0, "budgets": 0, "changes": 5, "receipts": 1}'
            : '{"owners": 2, "budgets": 1, "changes": 0, "receipts": 0}',
        );
      } finally {
        await isolated.dispose();
      }
    },
  );

  it.each([
    ["READ COMMITTED", "membership"],
    ["REPEATABLE READ", "membership"],
    ["READ COMMITTED", "identity"],
    ["REPEATABLE READ", "identity"],
  ] as const)(
    "orders an actual mutation against %s %s revocation",
    async (isolation, operation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture);
        const results = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.authorized_mutation() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN PERFORM public.fn_budget_mutate(${json(update)}); RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN deadlock_detected THEN RETURN 'deadlock';
            WHEN insufficient_privilege THEN
              IF SQLERRM = '${operation === "membership" ? "EB_DENIED" : "EB_UNAUTHENTICATED"}' THEN RETURN 'denied'; END IF; RAISE;
          END $test$; GRANT EXECUTE ON FUNCTION pg_temp.authorized_mutation() TO authenticated;`,
            run: `${claims(4)} SELECT pg_temp.authorized_mutation()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_authority() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN ${operation === "membership" ? `DELETE FROM public.budget_access WHERE budget_id = '${budget}' AND user_id = '${id(4)}'` : `DELETE FROM auth.users WHERE id = '${id(4)}'`}; RETURN 'revoked';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;`,
            run: "SELECT pg_temp.revoke_authority()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(results[1]).toBe("revoked");
          expect(["committed", "denied"]).toContain(results[0]);
        } else {
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(results);
        }
        expect(
          await isolated.sql(
            `SELECT version FROM public.budgets WHERE id = '${budget}'`,
          ),
        ).toBe(results[0] === "committed" ? "2" : "1");
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(results[0] === "committed" ? "1" : "0");
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.budget_access WHERE budget_id = '${budget}' AND user_id = '${id(4)}'`,
          ),
        ).toBe(results[1] === "revoked" ? "0" : "1");
      } finally {
        await isolated.dispose();
      }
    },
  );
});
