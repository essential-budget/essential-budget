import { budget, id } from "./mutation-fixture.js";

export const references = `
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
 ('${id(66)}','${budget}','${id(50)}',12,'one-time','2026-10-02'),
 ('${id(67)}','${budget}','${id(50)}',13,'one-time','2026-10-03'),
 ('${id(68)}','${budget}','${id(50)}',14,'one-time','2026-10-04');
INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
 ('${id(70)}','${budget}','${id(50)}','${id(60)}',1,'{"name":"Synthetic override","description":null,"amount":12,"sortOrder":"2","status":"pending","payOnDate":"2026-10-02","paidDate":null}'),
 ('${id(71)}','${budget}','${id(50)}','${id(68)}',1,'{"amount":4,"accountId":"${id(30)}","categoryId":"${id(40)}","transferToAccountId":null}');
INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot)
 SELECT '${id(280)}','${budget}','${id(50)}','${id(66)}','${id(66)}',1,'resolved','2026-10-02','2026-10-02','Synthetic resolved event',-12,
 account_snapshot,category_snapshot,'{"id":"${id(66)}","flowId":"${id(50)}","amount":12,"timing":{"kind":"one-time","oneTimeDate":"2026-10-02","startingPosition":1,"endDate":null}}'
 FROM public.history WHERE id='${id(90)}';
INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot)
 SELECT '${id(281)}','${budget}','${id(50)}','${id(67)}','${id(67)}',1,'deleted','2026-10-03','2026-10-03','Synthetic deleted event',-13,
 account_snapshot,category_snapshot,'{"id":"${id(67)}","flowId":"${id(50)}","amount":13,"timing":{"kind":"one-time","oneTimeDate":"2026-10-03","startingPosition":1,"endDate":null}}'
 FROM public.history WHERE id='${id(90)}';
INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES
 ('${budget}','${id(66)}',1,'resolved','${id(280)}'),('${budget}','${id(67)}',1,'deleted','${id(281)}');
SET CONSTRAINTS ALL IMMEDIATE;`;
