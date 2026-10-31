import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { dataConformance } from "../../packages/platform/probes/data-conformance.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, json } from "./mutation-fixture.js";

let database: DisposableDatabase;
beforeAll(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(fixture);
});
afterAll(async () => {
  if (database) await database.dispose();
});

it("runs every shared data method against actual committed SQL and independent financial readback", async () => {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id(900), mode: "hosted" });
  // Test-only SQL transport. This is shared orchestration/SQL conformance,
  // not native IPC or real hosted HTTP evidence.
  const adapter = createDataAdapter({
    connection,
    scope,
    timeoutMs: 30000,
    transport: {
      async execute(call) {
        const names = {
          bootstrap: "fn_session_bootstrap",
          "budget.mutate": "fn_budget_mutate",
          "budget.list": "fn_budgets_read",
          "account.mutate": "fn_account_mutate",
          "category.mutate": "fn_category_mutate",
          "flow.mutate": "fn_flow_mutate",
          "transaction.mutate": "fn_transaction_mutate",
          "occurrence.mutate": "fn_occurrence_mutate",
          "resolution.mutate": "fn_resolution_mutate",
        };
        call.dispatched();
        const output = await database.sql(`\\set QUIET on
        BEGIN; ${claims()}
        DO $capture$ DECLARE result jsonb; state text; message text;
        BEGIN
          BEGIN
            result := public.${names[call.operation]}(${call.operation === "bootstrap" ? "" : json(call.request)});
            PERFORM set_config('synthetic.adapter',jsonb_build_object('ok',true,'value',result)::text,true);
          EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE, message=MESSAGE_TEXT;
            PERFORM set_config('synthetic.adapter',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
          END;
        END $capture$;
        SELECT current_setting('synthetic.adapter'); COMMIT;`);
        const reply = z
          .discriminatedUnion("ok", [
            z.object({ ok: z.literal(true), value: z.unknown() }),
            z.object({ ok: z.literal(false), error: z.unknown() }),
          ])
          .parse(JSON.parse(output.split("\n").at(-1) ?? ""));
        if (!reply.ok)
          throw databaseFailure(reply.error, {
            authority: "user",
            operation: call.operation === "bootstrap" ? "read" : "mutation",
          });
        return reply.value;
      },
    },
  });
  const session = scope.bind(connection, await adapter.bootstrap(connection));
  const result = await dataConformance(adapter, session);
  expect(result.mutationFamilies).toBe(7);
  const readback = await database.sql(`\\set QUIET on
    SELECT jsonb_build_object(
      'balance',(SELECT balance FROM public.accounts WHERE id=(${json(result.accountId)}#>>'{}')::uuid),
      'flowVersion',(SELECT version FROM public.flows WHERE id=(${json(result.flowId)}#>>'{}')::uuid),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=(${json(result.budgetId)}#>>'{}')::uuid),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=(${json(result.budgetId)}#>>'{}')::uuid));`);
  expect(JSON.parse(readback)).toEqual({
    balance: 1000,
    flowVersion: 6,
    history: 0,
    transactions: 0,
  });
  scope.clear();
});
