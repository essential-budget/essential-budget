-- Shared synthetic transaction body for disposable PostgreSQL and managed hosting.
-- The caller supplies the history/search fixture and rolls back this whole body.
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',u.id,'role','authenticated','session_id',s.id)::text,true)
  FROM public.users u JOIN auth.sessions s ON s.user_id=u.id
  JOIN eb_private.identity_state i ON i.first_owner_id=u.id LIMIT 1;
INSERT INTO public.budget_access(budget_id,user_id,role)
  SELECT '00000000-0000-4000-8000-000000000001',eb_private.fn_current_actor(),'owner' ON CONFLICT DO NOTHING;
INSERT INTO public.scope_revisions(kind,id) VALUES ('budget','00000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
DO $checks$
DECLARE resource text; field text; scope jsonb; request jsonb; receipt jsonb; newer jsonb;
  result jsonb; claim uuid:=gen_random_uuid(); before_rows jsonb; after_rows jsonb; valid boolean;
BEGIN
  IF eb_private.fn_current_actor() IS NULL THEN RAISE EXCEPTION 'Synthetic active owner missing'; END IF;
  FOREACH resource IN ARRAY ARRAY['history','user_themes','icon_sets','receipts','receipt_lines','recipes','recipe_ingredients'] LOOP
    field:=CASE resource WHEN 'receipts' THEN 'merchant_raw' WHEN 'receipt_lines' THEN 'raw_text' WHEN 'recipes' THEN 'title' ELSE 'name' END;
    EXECUTE format('UPDATE public.%I SET %I=''Gatos pequeños'',search_language=''english''',resource,field);
    EXECUTE format('SELECT jsonb_agg(to_jsonb(t)-ARRAY[''search_language'',''search_text'',''search_vector''] ORDER BY id) FROM public.%I t',resource) INTO before_rows;
    scope:=CASE WHEN resource IN ('user_themes','icon_sets') THEN jsonb_build_object('kind','personal')
      ELSE jsonb_build_object('kind','budget','budgetId','00000000-0000-4000-8000-000000000001') END;
    request:=jsonb_build_object('requestId',gen_random_uuid(),'scope',scope,'resource',resource,'language','es-MX');
    receipt:=eb_private.fn_search_reindex_request(request);
    IF receipt->>'language'<>'spanish' OR receipt->>'generation'<>'1' THEN RAISE EXCEPTION 'Reindex receipt differs'; END IF;
    UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token=claim,
      heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=(receipt->>'jobId')::uuid;
    result:=eb_private.fn_search_reindex_batch((receipt->>'jobId')::uuid,claim,1,1);
    IF result<>jsonb_build_object('state','progress','processed',1,'done',1) THEN RAISE EXCEPTION 'Bounded first page differs'; END IF;
    result:=eb_private.fn_search_reindex_batch((receipt->>'jobId')::uuid,claim,1,1);
    IF result<>jsonb_build_object('state','complete','processed',0,'done',1) THEN RAISE EXCEPTION 'Completion page differs'; END IF;
    IF eb_private.fn_search_reindex_batch((receipt->>'jobId')::uuid,gen_random_uuid(),1,1)<>jsonb_build_object('state','lease-lost') THEN
      RAISE EXCEPTION 'Replaced claim accepted'; END IF;
    EXECUTE format('SELECT bool_and(search_language=''spanish'' AND search_vector @@ plainto_tsquery(''pg_catalog.spanish'',''gato pequeño'')) FROM public.%I',resource) INTO valid;
    EXECUTE format('SELECT jsonb_agg(to_jsonb(t)-ARRAY[''search_language'',''search_text'',''search_vector''] ORDER BY id) FROM public.%I t',resource) INTO after_rows;
    IF valid IS DISTINCT FROM true OR before_rows IS DISTINCT FROM after_rows THEN RAISE EXCEPTION 'Derived document or business preservation differs'; END IF;
    newer:=eb_private.fn_search_reindex_request(request || jsonb_build_object('requestId',gen_random_uuid(),'language','en'));
    IF newer->>'generation'<>'2' OR eb_private.fn_search_reindex_request(request)<>receipt THEN RAISE EXCEPTION 'Generation or replay differs'; END IF;
    IF eb_private.fn_search_reindex_batch((receipt->>'jobId')::uuid,claim,1,1)<>jsonb_build_object('state','superseded') THEN
      RAISE EXCEPTION 'Old generation accepted'; END IF;
    UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token=claim,
      heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=(newer->>'jobId')::uuid;
    IF eb_private.fn_search_reindex_batch((newer->>'jobId')::uuid,claim,1,200)<>jsonb_build_object('state','complete','processed',1,'done',1) THEN
      RAISE EXCEPTION 'New generation page differs'; END IF;
  END LOOP;
END $checks$;

CREATE FUNCTION pg_temp.delay_search_progress() RETURNS trigger LANGUAGE plpgsql AS $delay$
BEGIN PERFORM pg_sleep(0.2); RETURN NEW; END $delay$;
CREATE TRIGGER synthetic_search_delay BEFORE UPDATE ON public.jobs FOR EACH ROW
  WHEN (NEW.progress_done<>OLD.progress_done) EXECUTE FUNCTION pg_temp.delay_search_progress();
DO $expiry$
DECLARE receipt jsonb; claim uuid:=gen_random_uuid(); result jsonb;
BEGIN
  receipt:=eb_private.fn_search_reindex_request(jsonb_build_object('requestId',gen_random_uuid(),
    'scope',jsonb_build_object('kind','budget','budgetId','00000000-0000-4000-8000-000000000001'),'resource','recipes','language','es'));
  UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token=claim,
    heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '0.1 seconds' WHERE id=(receipt->>'jobId')::uuid;
  result:=eb_private.fn_search_reindex_batch((receipt->>'jobId')::uuid,claim,1,200);
  IF result<>jsonb_build_object('state','lease-lost') OR EXISTS(SELECT 1 FROM public.recipes WHERE search_language<>'english')
    OR EXISTS(SELECT 1 FROM public.jobs WHERE id=(receipt->>'jobId')::uuid AND progress_done<>0)
    OR EXISTS(SELECT 1 FROM eb_private.search_reindex_targets WHERE job_id=(receipt->>'jobId')::uuid AND (after_id IS NOT NULL OR completed)) THEN
    RAISE EXCEPTION 'Lease expiry did not roll back the entire page'; END IF;
END $expiry$;
