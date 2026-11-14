-- One current policy supplies both owner-visible blockers and mutation refusal.
CREATE FUNCTION eb_private.fn_budget_disposal_blockers(target_budget uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE table_name text;has_content boolean;unclassified boolean:=false;
BEGIN
  FOR table_name IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='budget_id' AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind='r' AND a.atttypid='uuid'::regtype
      AND c.relname<>ALL(ARRAY['access_audit','accounts','backup_generations','bank_accounts','bank_connections','bank_sync_checkpoints','bank_transactions','budget_access','budget_attributions','categories','file_objects','flows','history','import_batches','invitations','merchant_aliases','notifications','occurrence_changes','package_reads','product_mappings','product_names','product_pairings','product_records','receipt_batches','receipt_images','receipt_lines','receipt_match_dismissals','receipt_posting_lines','receipt_postings','receipt_sync_proposals','receipt_sync_rules','receipts','recipe_images','recipe_ingredients','recipes','schedule_positions','schedules','shopping_items','shopping_lists','source_identities','transactions','user_budget_sort']) ORDER BY c.relname LOOP
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1)',table_name) INTO has_content USING target_budget;
    IF has_content THEN unclassified:=true;EXIT;END IF;
  END LOOP;
  RETURN jsonb_build_object(
    'unclassifiedData',unclassified,
    'unsupportedFiles',EXISTS(SELECT 1 FROM public.file_objects f WHERE f.budget_id=target_budget AND f.kind<>'image'
    AND NOT (f.kind='archive-part' AND EXISTS(SELECT 1 FROM public.backup_generations g WHERE g.budget_id=target_budget AND g.manifest_object_id=f.id))),
    'unsettledDeliveries',EXISTS(SELECT 1 FROM public.notification_deliveries d JOIN public.notifications n ON n.id=d.notification_id
    LEFT JOIN public.jobs j ON j.id=d.job_id WHERE n.budget_id=target_budget
      AND (d.state IN ('pending','uncertain') OR j.state IN ('queued','retry-wait','running','uncertain'))),
    'unsupportedWork',EXISTS(SELECT 1 FROM public.jobs WHERE scope_kind='budget' AND scope_id=target_budget
      AND (state='uncertain' OR (state IN ('queued','running','retry-wait') AND kind<>'search.reindex'
        AND (kind<>'backup.generate' OR to_regprocedure('eb_private.fn_registered_job_preflight(uuid)') IS NULL))))
  );
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_budget_disposal_blockers(uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_budget_disposal_blockers(uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;

CREATE OR REPLACE FUNCTION eb_private.fn_dispose_budget_contents(target_budget uuid,review jsonb,request_id_value uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; current_revision bigint; item uuid; recipient uuid; notice_recipients uuid[];
  personal_revision bigint; stamp timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  PERFORM 1 FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF (SELECT count(*) FROM public.budget_access WHERE budget_id=target_budget AND role='owner')<>1 THEN
    RAISE EXCEPTION 'EB_BUDGET_HAS_COOWNERS' USING ERRCODE='23514';END IF;
  SELECT revision INTO current_revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget FOR UPDATE;
  IF current_revision IS DISTINCT FROM (review->>'scopeRevision')::bigint
    OR eb_private.fn_budget_disposal_token(target_budget) IS DISTINCT FROM review->>'resourceToken' THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  IF eb_private.fn_budget_disposal_blockers(target_budget)<>'{"unclassifiedData":false,"unsupportedFiles":false,"unsettledDeliveries":false,"unsupportedWork":false}'::jsonb THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  PERFORM eb_private.fn_record_budget_disposal(target_budget);
  FOR item IN SELECT id FROM public.jobs WHERE scope_kind='budget' AND scope_id=target_budget
    AND state IN ('queued','retry-wait','running','uncertain') ORDER BY id FOR UPDATE LOOP
    PERFORM eb_private.fn_dispose_budget_job(item);
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.job_schedules WHERE scope_kind='budget' AND scope_id=target_budget AND enabled AND version>=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  stamp:=date_trunc('milliseconds',clock_timestamp());
  UPDATE public.job_schedules SET enabled=false,version=version+1,updated_at=stamp
    WHERE scope_kind='budget' AND scope_id=target_budget AND enabled;
  SELECT COALESCE(array_agg(DISTINCT recipient_id ORDER BY recipient_id),'{}'::uuid[]) INTO notice_recipients
    FROM public.notifications WHERE budget_id=target_budget;
  DELETE FROM public.notifications WHERE budget_id=target_budget;
  FOREACH recipient IN ARRAY notice_recipients LOOP
    INSERT INTO public.scope_revisions(kind,id) VALUES('personal',recipient) ON CONFLICT DO NOTHING;
    UPDATE public.scope_revisions SET revision=revision+1,updated_at=stamp
      WHERE kind='personal' AND id=recipient AND revision<9007199254740991 RETURNING revision INTO personal_revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
      VALUES('personal',recipient,personal_revision,1,'notification',recipient,personal_revision,'invalidate',request_id_value,stamp);
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',recipient,personal_revision);
  END LOOP;
  INSERT INTO public.pending_object_deletions(object_id)
    SELECT id FROM public.file_objects WHERE budget_id=target_budget AND kind='image' ON CONFLICT DO NOTHING;
  -- Receipt posting foreign-key updates must run while the guarded budget still exists.
  DELETE FROM public.receipt_postings WHERE budget_id=target_budget;
END $function$;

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
    'blockers',eb_private.fn_budget_disposal_blockers(target),
    'name',(SELECT name FROM public.budgets WHERE id=target),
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
