-- Pin independently changing resources that a financial budget revision does not cover.
-- Row digests avoid publishing resource identifiers, payloads or worker claims.
CREATE FUNCTION eb_private.fn_budget_disposal_token(target_budget uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC'
AS $function$
  WITH files AS MATERIALIZED (SELECT * FROM public.file_objects WHERE budget_id=target_budget),
  notices AS MATERIALIZED (SELECT * FROM public.notifications WHERE budget_id=target_budget),
  deliveries AS MATERIALIZED (SELECT * FROM public.notification_deliveries WHERE notification_id IN (SELECT id FROM notices)),
  work AS MATERIALIZED (SELECT * FROM public.jobs WHERE (scope_kind='budget' AND scope_id=target_budget)
    OR id IN (SELECT job_id FROM deliveries WHERE job_id IS NOT NULL))
  SELECT encode(sha256(convert_to(jsonb_build_object(
    'format','budget-disposal-review-v1','budgetId',target_budget,
    'files',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(f)::text,'UTF8')),'hex') ORDER BY id) FROM files f),'[]'::jsonb),
    'uploads',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') ORDER BY object_id) FROM public.upload_staging s WHERE object_id IN (SELECT id FROM files)),'[]'::jsonb),
    'cleanup',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex') ORDER BY object_id) FROM public.pending_object_deletions d WHERE object_id IN (SELECT id FROM files)),'[]'::jsonb),
    'pins',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex') ORDER BY id) FROM public.object_pins p WHERE object_id IN (SELECT id FROM files)),'[]'::jsonb),
    'generations',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(g)::text,'UTF8')),'hex') ORDER BY id) FROM public.backup_generations g WHERE budget_id=target_budget),'[]'::jsonb),
    'current',COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY generation_id) FROM public.backup_current c WHERE scope='budget' AND scope_id=target_budget),'[]'::jsonb),
    -- Heartbeat maintenance does not change the reviewed claim or cancellation fence.
    'jobs',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to((to_jsonb(j)-ARRAY['heartbeat_at','lease_expires_at','updated_at'])::text,'UTF8')),'hex') ORDER BY id) FROM work j),'[]'::jsonb),
    'attempts',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(a)::text,'UTF8')),'hex') ORDER BY job_id,attempt) FROM public.job_attempts a WHERE job_id IN (SELECT id FROM work)),'[]'::jsonb),
    'schedules',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') ORDER BY id) FROM public.job_schedules s WHERE scope_kind='budget' AND scope_id=target_budget),'[]'::jsonb),
    -- Inbox read/action state and personal message contents do not change disposal membership.
    'notifications',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(jsonb_build_object('id',n.id,'recipientId',n.recipient_id,'kind',n.kind,'budgetId',n.budget_id,'invitationId',n.invitation_id)::text,'UTF8')),'hex') ORDER BY id) FROM notices n),'[]'::jsonb),
    'deliveries',COALESCE((SELECT jsonb_agg(encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex') ORDER BY id) FROM deliveries d),'[]'::jsonb)
  )::text,'UTF8')),'hex');
$function$;
REVOKE ALL ON FUNCTION eb_private.fn_budget_disposal_token(uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_budget_disposal_token(uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;

CREATE OR REPLACE FUNCTION public.fn_budget_deletion_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb; target uuid;
BEGIN
  context:=eb_private.fn_budget_contents_context(request);
  IF context->>'permission'<>'owner' THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  target:=(context->>'budgetId')::uuid;
  RETURN context || jsonb_build_object(
    'resourceToken',eb_private.fn_budget_disposal_token(target),
    'version',(SELECT version FROM public.budgets WHERE id=target),
    'ownerCount',(SELECT count(*) FROM public.budget_access WHERE budget_id=target AND role='owner'),
    'affected',jsonb_build_object(
      'accounts',(SELECT count(*) FROM public.accounts WHERE budget_id=target),
      'categories',(SELECT count(*) FROM public.categories WHERE budget_id=target),
      'flows',(SELECT count(*) FROM public.flows WHERE budget_id=target),
      'schedules',(SELECT count(*) FROM public.schedules WHERE budget_id=target),
      'occurrenceChanges',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id=target),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=target),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=target),
      'receipts',(SELECT count(*) FROM public.receipts WHERE budget_id=target),
      'shoppingLists',(SELECT count(*) FROM public.shopping_lists WHERE budget_id=target),
      'recipes',(SELECT count(*) FROM public.recipes WHERE budget_id=target),
      'bankConnections',(SELECT count(*) FROM public.bank_connections WHERE budget_id=target),
      'bankTransactions',(SELECT count(*) FROM public.bank_transactions WHERE budget_id=target)
    ),
    'resources',jsonb_build_object(
      'files',(SELECT count(*) FROM public.file_objects WHERE budget_id=target),
      'pinnedImages',(SELECT count(*) FROM public.file_objects f WHERE f.budget_id=target AND f.kind='image'
        AND EXISTS(SELECT 1 FROM public.object_pins p WHERE p.object_id=f.id AND (p.expires_at IS NULL OR p.expires_at>CURRENT_TIMESTAMP))),
      'backupGenerations',(SELECT count(*) FROM public.backup_generations WHERE budget_id=target),
      'publishedBackups',(SELECT count(*) FROM public.backup_generations WHERE budget_id=target AND state='published'),
      'activeJobs',(SELECT count(*) FROM public.jobs WHERE scope_kind='budget' AND scope_id=target AND state IN ('queued','running','retry-wait')),
      'uncertainJobs',(SELECT count(*) FROM public.jobs WHERE scope_kind='budget' AND scope_id=target AND state='uncertain'),
      'enabledJobSchedules',(SELECT count(*) FROM public.job_schedules WHERE scope_kind='budget' AND scope_id=target AND enabled)
    )
  );
END $function$;
