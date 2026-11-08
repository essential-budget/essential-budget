import { budget, id } from "./mutation-fixture.js";

export const request = { budgetId: budget, accountId: id(30) };
export const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES
  ('${id(30)}','${budget}','Synthetic original','checking',-125,1),
  ('${id(31)}','${budget}','Synthetic transfer peer','checking',500,4),
  ('${id(32)}','${budget}','Synthetic override peer','savings',100,3),
  ('${id(33)}','${budget}','Synthetic safe replacement','checking',0,2);
INSERT INTO public.categories(id,budget_id,name,type) VALUES
  ('${id(40)}','${budget}','Synthetic expense','expense'),('${id(41)}','${budget}','Synthetic transfer','transfer');
INSERT INTO public.flows(id,budget_id,account_id,category_id,transfer_to_account_id,name) VALUES
  ('${id(50)}','${budget}','${id(30)}','${id(40)}',NULL,'Synthetic source'),
  ('${id(51)}','${budget}','${id(31)}','${id(41)}','${id(30)}','Synthetic destination'),
  ('${id(52)}','${budget}','${id(31)}','${id(40)}',NULL,'Synthetic override source'),
  ('${id(53)}','${budget}','${id(32)}','${id(41)}','${id(31)}','Synthetic overridden transfer'),
  ('${id(54)}','${budget}','${id(32)}','${id(40)}',NULL,'Synthetic unrelated'),
  ('${id(55)}','${budget}','${id(32)}','${id(41)}','${id(31)}','Synthetic override destination');
`;
// Each flow has one distinct occurrence; the three override-only flows must not disappear from impact.
export const schedules = [50, 51, 52, 53, 54, 55]
  .map(
    (n) =>
      `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
  ('${id(n + 10)}','${budget}','${id(n)}',10,'one-time','2026-10-01');`,
  )
  .join("\n");
export const dependencies = `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
 ('${id(72)}','${budget}','${id(52)}','${id(62)}',1,'{"accountId":"${id(30)}"}'),
 ('${id(73)}','${budget}','${id(53)}','${id(63)}',1,'{"accountId":"${id(30)}"}'),
 ('${id(75)}','${budget}','${id(55)}','${id(65)}',1,'{"transferToAccountId":"${id(30)}"}');
INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES
 ('${id(80)}','${budget}','${id(50)}','${id(60)}','${id(60)}',1,'2026-10-01',10,'manual','applied'),
 ('${id(84)}','${budget}','${id(54)}','${id(64)}','${id(64)}',1,'2026-10-01',10,'manual','applied');
INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot) VALUES
 ('${id(90)}','${budget}','${id(52)}','${id(62)}','${id(62)}',1,'resolved','2026-10-01','2026-10-01','Synthetic retained history',-10,'${id(30)}','${id(40)}',
 '{"id":"${id(30)}","name":"Synthetic original label","type":"checking","iconName":null}',
 '{"id":"${id(40)}","name":"Synthetic original category","type":"expense","iconName":null,"parent":null,"paletteIndex":null}',
 '{"id":"${id(62)}","flowId":"${id(52)}","amount":10,"timing":{"kind":"one-time","oneTimeDate":"2026-10-01","startingPosition":1,"endDate":null}}'),
 ('${id(91)}','${budget}',NULL,'${id(69)}',NULL,1,'resolved','2026-10-01','2026-10-01','Synthetic detached history',-20,'${id(30)}',NULL,
 '{"id":"${id(30)}","name":"Synthetic older label","type":"checking","iconName":null}',
 '{"id":"${id(49)}","name":"Synthetic older category","type":"expense","iconName":null,"parent":null,"paletteIndex":null}',
 '{"id":"${id(69)}","flowId":"${id(59)}","amount":20,"timing":{"kind":"one-time","oneTimeDate":"2026-10-01","startingPosition":1,"endDate":null}}');`;

/** Financial/source links remain mutually consistent before the command begins. */
export const relations = `INSERT INTO public.source_identities(id,budget_id,account_id,source,source_account_key,source_key,canonical_content)
 VALUES ('${id(220)}','${budget}','${id(30)}','file','synthetic-original-namespace','synthetic-row-1','{"amount":-10,"description":"Synthetic imported payment"}');
UPDATE public.transactions SET source='bank-reconciled',source_identity='${id(220)}' WHERE id='${id(80)}';
UPDATE public.source_identities SET transaction_id='${id(80)}' WHERE id='${id(220)}';
INSERT INTO public.import_batches(id,budget_id,account_id,source_account_key,source_kind,currency,state)
 VALUES ('${id(210)}','${budget}','${id(30)}','synthetic-original-namespace','manual','JPY','review');
INSERT INTO public.bank_transactions(id,budget_id,account_id,batch_id,source_identity_id,source_kind,posted_date,description,amount,currency,matched_transaction_id)
 VALUES ('${id(221)}','${budget}','${id(30)}','${id(210)}','${id(220)}','file','2026-10-01','Synthetic imported payment',-10,'JPY','${id(80)}');
INSERT INTO public.receipts(id,budget_id,currency,schedule_id,live_schedule_id,position,paid_from_account_id,matched_bank_transaction_id)
 VALUES ('${id(230)}','${budget}','JPY','${id(60)}','${id(60)}',1,'${id(30)}','${id(221)}');
UPDATE public.transactions SET receipt_id='${id(230)}' WHERE id='${id(80)}';
INSERT INTO public.receipt_postings(id,budget_id,receipt_id,flow_id,schedule_id,live_schedule_id,position,transaction_id,amount,state)
 VALUES ('${id(231)}','${budget}','${id(230)}','${id(50)}','${id(60)}','${id(60)}',1,'${id(80)}',10,'applied');
INSERT INTO public.product_mappings(id,budget_id,product_key,flow_id)
 VALUES ('${id(240)}','${budget}','synthetic-product','${id(50)}');
INSERT INTO public.receipt_sync_rules(id,budget_id,kind,rule_key,flow_id)
 VALUES ('${id(241)}','${budget}','merchant','synthetic-merchant','${id(50)}');
SET CONSTRAINTS ALL IMMEDIATE;`;
