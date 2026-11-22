-- Owner-only review uses one stable snapshot and reveals no resource identities.
-- Counts are descriptive; disposal must recheck every dependency transactionally.
CREATE FUNCTION public.fn_budget_deletion_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb; target uuid;
BEGIN
  context:=eb_private.fn_budget_contents_context(request);
  IF context->>'permission'<>'owner' THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  target:=(context->>'budgetId')::uuid;
  RETURN context || jsonb_build_object(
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
REVOKE ALL ON FUNCTION public.fn_budget_deletion_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_budget_deletion_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_deletion_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_deletion_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;
