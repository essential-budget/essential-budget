import { budget, id, json } from "./mutation-fixture.js";
import {
  account,
  flow,
  seed as historySeed,
  snapshot as completeSnapshot,
} from "./history-deletion-fixture.js";

export { account, flow };
export const sourceCategory = id(7001),
  destination = id(7600),
  otherCategory = id(7601),
  incomeCategory = id(7602),
  secondFlow = id(7603),
  openSchedule = id(7604),
  openPayment = id(7605),
  unrelatedFlow = id(7606);
const otherSchedule = id(7608);
export const request = {
  command: "flow.replaceCategory",
  requestId: id(7700),
  budgetId: budget,
  expectedScopeRevision: 0,
  oldCategoryId: sourceCategory,
  newCategoryId: destination,
};
export const seed = `${historySeed()}
  INSERT INTO public.categories(id,budget_id,name,type) VALUES
    ('${destination}','${budget}','Synthetic replacement','expense'),
    ('${otherCategory}','${budget}','Synthetic override','expense'),
    ('${incomeCategory}','${budget}','Synthetic income','income');
  INSERT INTO public.flows(id,budget_id,name,account_id,category_id) VALUES
    ('${secondFlow}','${budget}','Synthetic second flow','${account}','${sourceCategory}'),
    ('${unrelatedFlow}','${budget}','Synthetic unrelated flow','${account}','${destination}');
  INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${openSchedule}','${budget}','${flow}',100,'one-time','2026-02-01'),
    ('${otherSchedule}','${budget}','${unrelatedFlow}',20,'one-time','2026-02-01');
  INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
    ('${id(7607)}','${budget}','${flow}','${openSchedule}',1,${json({ categoryId: otherCategory })}),
    ('${id(7609)}','${budget}','${unrelatedFlow}','${otherSchedule}',1,${json({ categoryId: sourceCategory })});
  INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
    VALUES('${openPayment}','${budget}','${flow}','${openSchedule}','${openSchedule}',1,'2026-02-01',25,'manual','applied');
  UPDATE public.accounts SET balance=852 WHERE id='${account}';
  SET CONSTRAINTS ALL IMMEDIATE;`;
export const snapshot = completeSnapshot;
export const financialSnapshot = `(${snapshot}-ARRAY['flows','scope_revisions','scope_changes','change_delivery','mutation_receipts'])`;
export const completeRead = `jsonb_build_object('budgetId','${budget}','permission','edit','scopeRevision',
  (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
  'accounts',(SELECT jsonb_agg(eb_private.fn_account_json('${budget}',id) ORDER BY id) FROM public.accounts WHERE budget_id='${budget}'),
  'categories',(SELECT jsonb_agg(eb_private.fn_category_json('${budget}',id) ORDER BY id) FROM public.categories WHERE budget_id='${budget}'),
  'flows',(SELECT COALESCE(jsonb_agg(eb_private.fn_flow_json('${budget}',id) ORDER BY id),'[]'::jsonb) FROM public.flows WHERE budget_id='${budget}'),
  'changes',(SELECT COALESCE(jsonb_agg(eb_private.fn_occurrence_change_json('${budget}',id) ORDER BY id),'[]'::jsonb) FROM public.occurrence_changes WHERE budget_id='${budget}'),
  'openTransactions',(SELECT COALESCE(jsonb_agg(eb_private.fn_transaction_json('${budget}',id) ORDER BY id),'[]'::jsonb) FROM public.transactions WHERE budget_id='${budget}' AND history_id IS NULL AND live_schedule_id IS NOT NULL),
  'history',(SELECT COALESCE(jsonb_agg(eb_private.fn_history_json('${budget}',id) ORDER BY id),'[]'::jsonb) FROM public.history WHERE budget_id='${budget}'))`;
export const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_flow_category_replace(${json(value)})::text,true);`;
