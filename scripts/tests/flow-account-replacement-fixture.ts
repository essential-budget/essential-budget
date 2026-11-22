import { budget, id, json } from "./mutation-fixture.js";
import {
  seed as categorySeed,
  account,
  flow,
  secondFlow,
  unrelatedFlow,
  openSchedule,
  openPayment,
  snapshot,
  completeRead,
} from "./flow-category-replacement-fixture.js";
export {
  account,
  flow,
  secondFlow,
  unrelatedFlow,
  openSchedule,
  openPayment,
  snapshot,
  completeRead,
};
export const destination = id(7900),
  otherAccount = id(7901),
  transferCategory = id(7902),
  transferFlow = id(7903),
  transferSchedule = id(7904),
  transferPayment = id(7905);
export const request = {
  command: "flow.replaceAccount",
  requestId: id(7950),
  budgetId: budget,
  expectedScopeRevision: 0,
  oldAccountId: account,
  newAccountId: destination,
};
export const seed = `${categorySeed}
  INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES
    ('${destination}','${budget}','Synthetic destination','checking',1000),
    ('${otherAccount}','${budget}','Synthetic transfer source','checking',960);
  UPDATE public.flows SET account_id='${otherAccount}' WHERE id='${unrelatedFlow}';
  INSERT INTO public.categories(id,budget_id,name,type) VALUES('${transferCategory}','${budget}','Synthetic transfer','transfer');
  INSERT INTO public.flows(id,budget_id,name,account_id,category_id,transfer_to_account_id)
    VALUES('${transferFlow}','${budget}','Synthetic incoming transfer','${otherAccount}','${transferCategory}','${account}');
  INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date)
    VALUES('${transferSchedule}','${budget}','${transferFlow}',40,'one-time','2026-02-01');
  INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
    VALUES('${transferPayment}','${budget}','${transferFlow}','${transferSchedule}','${transferSchedule}',1,'2026-02-01',40,'manual','applied');
  UPDATE public.accounts SET balance=892 WHERE id='${account}';
  SET CONSTRAINTS ALL IMMEDIATE;`;
export const unchangedSnapshot = `(${snapshot}-ARRAY['flows','accounts','scope_revisions','scope_changes','change_delivery','mutation_receipts'])`;
export const balances = `jsonb_build_object('source',(SELECT balance FROM public.accounts WHERE id='${account}'),
  'destination',(SELECT balance FROM public.accounts WHERE id='${destination}'),
  'other',(SELECT balance FROM public.accounts WHERE id='${otherAccount}'))`;
export const save = (value: unknown = request) =>
  `DO $save$ BEGIN PERFORM set_config('synthetic.result',public.fn_flow_account_replace(${json(value)})::text,true);END $save$;`;
