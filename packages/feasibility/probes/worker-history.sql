-- Owned disposable database only. Every retained financial row has complete
-- independent snapshots; no live schedule or real account is required.
WITH days AS MATERIALIZED (
  SELECT d::date AS day, gen_random_uuid() AS schedule_id
  FROM generate_series('2016-01-01'::timestamp,'2025-12-31'::timestamp,interval '1 day') d
)
INSERT INTO public.history(budget_id,schedule_id,position,status,due_date,pay_on_date,paid_date,
  name,amount,account_snapshot,category_snapshot,schedule_snapshot)
SELECT $1::uuid,schedule_id,1,'resolved',day,day,day,'Synthetic daily history',-100,
  jsonb_build_object('id',gen_random_uuid(),'name','Synthetic retained account','iconName',NULL,'type','checking'),
  jsonb_build_object('id',gen_random_uuid(),'name','Synthetic retained category','iconName',NULL,
    'type','expense','parent',NULL,'paletteIndex',NULL),
  jsonb_build_object('id',schedule_id,'flowId',gen_random_uuid(),'amount',100,
    'timing',jsonb_build_object('kind','one-time','startingPosition',1,'endDate',NULL,'oneTimeDate',day::text))
FROM days;
