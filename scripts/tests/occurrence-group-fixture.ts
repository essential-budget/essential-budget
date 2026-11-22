import { budget, id, json } from "./mutation-fixture.js";
import {
  seed as historySeed,
  snapshot as state,
} from "./history-deletion-fixture.js";
import { occurrenceBatchCommandSchema } from "../../packages/core/src/occurrence-batch.js";
export { state };
export const plannerSeed = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${id(30)}','${budget}','Synthetic checking','checking',1000),('${id(31)}','${budget}','Synthetic savings','savings',2000);
INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(40)}','${budget}','Synthetic expense','expense');
INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ${[50, 51, 52].map((n) => `('${id(n)}','${budget}','${id(30)}','${id(40)}','Synthetic flow ${n}')`).join(",")};
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days) VALUES ('${id(60)}','${budget}','${id(50)}',100,'monthly','2026-01-01',1,ARRAY[1]::smallint[]),('${id(61)}','${budget}','${id(50)}',100,'monthly','2026-01-02',1,ARRAY[2]::smallint[]);
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(62)}','${budget}','${id(51)}',100,'one-time','2026-01-03'),('${id(63)}','${budget}','${id(52)}',100,'one-time','2026-01-04');
INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(70)}','${budget}','${id(50)}','${id(60)}',1,'{"name":"Synthetic original","description":"Keep note","amount":125,"paidDate":"2026-01-05","status":"pending","sortOrder":"9"}'),('${id(71)}','${budget}','${id(52)}','${id(63)}',1,'{"description":"Unrelated"}');
INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES ('${id(80)}','${budget}','${id(50)}','${id(60)}','${id(60)}',1,'2026-01-05',25,'Keep payment','manual','applied');`;
export const seed =
  plannerSeed +
  `UPDATE public.accounts SET name='Synthetic planning checking' WHERE id='${id(30)}';
   UPDATE public.categories SET name='Synthetic planning expense' WHERE id='${id(40)}';` +
  historySeed();
export const financial = `(${state}-ARRAY['flows','occurrence_changes','scope_revisions','scope_changes','change_delivery','mutation_receipts'])`;
export const first = {
  flowId: id(50),
  scheduleId: id(60),
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: 1,
  patch: {
    amount: { operation: "set", value: 11000 },
    sortOrder: { operation: "set", value: "10" },
  },
};
export const request = occurrenceBatchCommandSchema.parse({
  command: "occurrence.batchUpdate",
  requestId: id(800),
  budgetId: budget,
  expectedScopeRevision: 0,
  changes: [
    first,
    {
      ...first,
      scheduleId: id(61),
      expectedVersion: null,
      patch: {
        amount: { operation: "set", value: 11500 },
        sortOrder: { operation: "set", value: "20" },
        payOnDate: { operation: "set", value: "2026-02-10" },
        paidDate: { operation: "set", value: null },
      },
    },
    {
      ...first,
      flowId: id(51),
      scheduleId: id(62),
      expectedVersion: null,
      patch: {
        amount: { operation: "inherit" },
        sortOrder: { operation: "inherit" },
        payOnDate: { operation: "set", value: "2026-02-12" },
        paidDate: { operation: "set", value: "2026-02-13" },
      },
    },
  ],
});
export const completeRead = `jsonb_build_object('budgetId','${budget}','permission','owner','scopeRevision',
  COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),0),
  ${[
    ["accounts", "accounts", "fn_account_json", ""],
    ["categories", "categories", "fn_category_json", ""],
    ["flows", "flows", "fn_flow_json", ""],
    ["changes", "occurrence_changes", "fn_occurrence_change_json", ""],
    [
      "openTransactions",
      "transactions",
      "fn_transaction_json",
      "AND history_id IS NULL AND live_schedule_id IS NOT NULL",
    ],
    ["history", "history", "fn_history_json", ""],
  ]
    .map(
      ([field, table, mapper, where]) =>
        `'${field}',(SELECT COALESCE(jsonb_agg(eb_private.${mapper}('${budget}',id) ORDER BY id),'[]'::jsonb) FROM public.${table} WHERE budget_id='${budget}' ${where})`,
    )
    .join(",")})`;
export const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_occurrence_batch(${json(value)})::text,true);`;
