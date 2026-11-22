import { budget, id, json } from "./mutation-fixture.js";

const category = id(7001);
export const account = id(7000),
  flow = id(7002),
  schedule = id(7003),
  history = id(7004),
  transaction = id(7005);
export const request = {
  command: "history.delete",
  requestId: id(7100),
  budgetId: budget,
  historyId: history,
  expectedVersion: 1,
  expectedScopeRevision: 0,
};
export const seed = (status = "resolved", payments = true) => `
  INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${account}','${budget}','Synthetic checking','checking',877);
  INSERT INTO public.categories(id,budget_id,name,type) VALUES('${category}','${budget}','Synthetic expense','expense');
  INSERT INTO public.flows(id,budget_id,name,account_id,category_id) VALUES('${flow}','${budget}','Synthetic flow','${account}','${category}');
  INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${schedule}','${budget}','${flow}',123,'one-time','2026-01-01');
  INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,paid_date,
    name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot)
    VALUES('${history}','${budget}','${flow}','${schedule}','${schedule}',1,'${status}','2026-01-01','2026-01-01',${status === "resolved" ? "'2026-01-01'" : "NULL"},
      'Synthetic archived label',-123,'${account}','${category}',
      ${json({ id: account, name: "Synthetic original checking", type: "checking", iconName: null })},
      eb_private.fn_category_snapshot('${budget}','${category}'),
      eb_private.fn_schedule_definition('${budget}','${schedule}')||jsonb_build_object('flowId','${flow}'));
  INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES('${budget}','${schedule}',1,'${status}','${history}');
  ${payments ? `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state,history_id) VALUES('${transaction}','${budget}','${flow}','${schedule}','${schedule}',1,'2026-01-01',123,'Synthetic preserved payment','manual','applied','${history}');` : ""}
  SET CONSTRAINTS ALL IMMEDIATE;`;
const tables = [
  "accounts",
  "categories",
  "flows",
  "schedules",
  "history",
  "schedule_positions",
  "transactions",
  "occurrence_changes",
  "receipts",
  "receipt_postings",
  "source_identities",
  "bank_transactions",
  "scope_revisions",
  "scope_changes",
  "change_delivery",
  "mutation_receipts",
];
export const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.${table} r)`).join(",")})`;
export const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_history_delete(${json(value)})::text,true);`;
