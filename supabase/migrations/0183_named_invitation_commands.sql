-- Serialize Auth email changes before row locks and the public identity mirror.
CREATE TRIGGER tr_auth_users_01_email_lock BEFORE INSERT OR UPDATE OF email ON auth.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();

CREATE OR REPLACE FUNCTION public.fn_pending_budget_invitations_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid; result jsonb;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF NOT eb_private.fn_json_object_shape(request,ARRAY[]::text[]) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT jsonb_build_object(
    'actorId',actor,
    'scopeRevision',COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id=actor),0),
    'invitations',COALESCE(jsonb_agg(jsonb_build_object(
      'id',i.id,'budgetId',i.budget_id,'budgetName',b.name,
      'inviterId',i.created_by,'inviterEmail',u.email,'role',i.budget_role,
      'createdAt',to_char(i.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'expiresAt',to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'version',i.version
    ) ORDER BY i.created_at DESC,i.id),'[]'::jsonb)
  ) INTO result
    FROM public.invitations i JOIN public.budgets b ON b.id=i.budget_id
    JOIN public.users u ON u.id=i.created_by
    WHERE i.recipient_id=actor AND i.accepted_at IS NULL AND i.revoked_at IS NULL
      AND i.declined_at IS NULL AND (i.expires_at IS NULL OR i.expires_at>statement_timestamp());
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_pending_budget_invitations_read(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_pending_budget_invitations_read(jsonb) TO authenticated;


CREATE OR REPLACE FUNCTION public.fn_invitation_block_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; mutation_request_id uuid; normalized jsonb; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; current_block public.invitation_blocks%ROWTYPE;
  added boolean:=false; revision bigint; next_version bigint; restored_count bigint:=0; result jsonb;
  written_at timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF jsonb_typeof(request) IS DISTINCT FROM 'object'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'blockedUserId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF request->>'command'='invitation-block.add' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','blockedUserId','reason'])
      OR NOT COALESCE(request->'reason'='null'::jsonb OR request->>'reason'=ANY(ARRAY['declined-invitation','manual']),false) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    normalized:=request;
  ELSIF request->>'command'='invitation-block.remove' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','blockedUserId','blockId','expectedVersion'])
      OR NOT eb_private.fn_json_uuid_valid(request->'blockId')
      OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    normalized:=jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(normalized->>'blockedUserId')::uuid;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  IF target=actor THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>normalized->>'command' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_block FROM public.invitation_blocks WHERE owner_user_id=actor AND blocked_user_id=target FOR UPDATE;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF normalized->>'command'='invitation-block.add' THEN
    IF NOT FOUND THEN
      IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=target) THEN
        RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
      INSERT INTO public.invitation_blocks(owner_user_id,blocked_user_id,reason,created_at)
        VALUES(actor,target,normalized->>'reason',written_at) RETURNING * INTO current_block;
      added:=true;
      -- Existing inbox history stays intact. Undispatched deliveries stop privately.
      UPDATE public.notification_deliveries d SET state='skipped',error_code='invitation_blocked',updated_at=written_at
        FROM public.notifications n JOIN public.invitations i ON i.id=n.invitation_id
        WHERE d.notification_id=n.id AND d.recipient_id=actor AND n.recipient_id=actor
          AND n.kind='budget-invite' AND n.budget_id=i.budget_id AND i.recipient_id=actor
          AND i.created_by=target AND d.state='pending';
      revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);
    ELSE
      SELECT s.revision INTO STRICT revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=actor;
      IF revision=0 THEN revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);END IF;
    END IF;
    result:=jsonb_build_object('command','invitation-block.add','requestId',mutation_request_id,'actorId',actor,
      'blockedUserId',target,'blockId',current_block.id,'blockVersion',current_block.version,'scopeRevision',revision,
      'created',added,'reason',current_block.reason,
      'createdAt',to_char(current_block.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  ELSE
    IF NOT FOUND OR current_block.id<>(normalized->>'blockId')::uuid THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF current_block.version<>(normalized->>'expectedVersion')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    IF current_block.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    next_version:=current_block.version+1;
    DELETE FROM public.invitation_blocks WHERE id=current_block.id AND owner_user_id=actor;
    -- Recover only never-created notices; permanent delivery dedup survives inbox deletion.
    WITH restored AS (
      INSERT INTO public.notifications(recipient_id,kind,budget_id,invitation_id,parameters,created_at,updated_at)
      SELECT actor,'budget-invite',i.budget_id,i.id,
        jsonb_build_object('version',1,'budgetName',b.name,'permission',i.budget_role,
          'actor',jsonb_build_object('kind','historical-user','id',target,'label',COALESCE(u.email,u.id::text))),written_at,written_at
      FROM public.invitations i JOIN public.budgets b ON b.id=i.budget_id JOIN public.users u ON u.id=i.created_by
      WHERE i.recipient_id=actor AND i.created_by=target AND i.budget_id IS NOT NULL
        AND i.accepted_at IS NULL AND i.declined_at IS NULL AND i.revoked_at IS NULL AND (i.expires_at IS NULL OR i.expires_at>written_at)
        AND NOT EXISTS(SELECT 1 FROM public.notifications n WHERE n.recipient_id=actor AND n.kind='budget-invite'
          AND n.budget_id=i.budget_id AND n.invitation_id=i.id AND n.actioned_at IS NULL)
        AND NOT EXISTS(SELECT 1 FROM public.notification_dedup d WHERE d.recipient_id=actor AND d.kind='budget-invite'
          AND d.key='budget-invite:'||i.id::text)
      ORDER BY i.created_at,i.id
      RETURNING id,recipient_id,kind,invitation_id
    )
    INSERT INTO public.notification_dedup(recipient_id,kind,key,notification_id,last_notified_at)
      SELECT recipient_id,kind,'budget-invite:'||invitation_id::text,id,written_at FROM restored;
    GET DIAGNOSTICS restored_count=ROW_COUNT;
    revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);
    result:=jsonb_build_object('command','invitation-block.remove','requestId',mutation_request_id,'actorId',actor,
      'blockedUserId',target,'blockId',current_block.id,'blockVersion',next_version,'scopeRevision',revision,
      'removedAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'restoredNotices',restored_count);
  END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,normalized->>'command',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_invitation_block_mutate(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_invitation_block_mutate(jsonb) TO authenticated;

-- The complete schema guard also binds excluded access-grant columns.
CREATE OR REPLACE FUNCTION eb_private.fn_backup_snapshot_schema_valid() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  WITH relations AS (
    SELECT c.oid,n.nspname||'.'||c.relname AS source
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname='public' OR (n.nspname='eb_private' AND c.relname='budget_guards'))
      AND c.relkind IN ('r','p','v','m','f')
      AND NOT EXISTS(SELECT 1 FROM pg_depend dep WHERE dep.objid=c.oid AND dep.classid='pg_class'::regclass AND dep.deptype='e')
  ), columns AS (
    SELECT n.nspname||'.'||c.relname AS source,a.attname AS name,
      COALESCE(element_base.typname,element.typname,base.typname,t.typname)::text ||
      CASE WHEN COALESCE(base.typelem,t.typelem)<>0 THEN '[]' ELSE '' END ||
      CASE WHEN NOT (a.attnotnull OR t.typnotnull) THEN '?' ELSE '' END AS type
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_type t ON t.oid=a.atttypid LEFT JOIN pg_type base ON base.oid=NULLIF(t.typbasetype,0)
    LEFT JOIN pg_type element ON element.oid=NULLIF(COALESCE(base.typelem,t.typelem),0)
    LEFT JOIN pg_type element_base ON element_base.oid=NULLIF(element.typbasetype,0)
    WHERE (n.nspname='public' OR (n.nspname='eb_private' AND c.relname='budget_guards'))
      AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped
      AND NOT EXISTS(SELECT 1 FROM pg_depend dep WHERE dep.objid=c.oid AND dep.classid='pg_class'::regclass AND dep.deptype='e')
  ), sources AS (
    SELECT r.source,COALESCE(jsonb_object_agg(c.name,c.type) FILTER(WHERE c.name IS NOT NULL),'{}'::jsonb) AS columns
    FROM relations r LEFT JOIN columns c ON c.source=r.source GROUP BY r.source
  )
  SELECT COALESCE(jsonb_object_agg(source,columns),'{}'::jsonb)=
    $profile${"eb_private.budget_guards":{"budget_id":"uuid","currency_locked":"bool","lock_revision":"int8"},"public.access_audit":{"action":"text","actor_attribution_id":"uuid?","actor_id":"uuid?","budget_id":"uuid?","created_at":"timestamptz","id":"uuid","next_role":"text?","previous_role":"text?","subject_attribution_id":"uuid?","subject_id":"uuid?"},"public.accounts":{"balance":"int8","bank_account_id":"uuid?","budget_id":"uuid","created_at":"timestamptz","description":"text?","icon_name":"text?","id":"uuid","last_modified_by":"uuid?","last_modified_by_attribution_id":"uuid?","name":"text","sort_order":"numeric","type":"text","updated_at":"timestamptz","version":"int8"},"public.asset_revisions":{"asset_id":"uuid?","kind":"text","owner_user_id":"uuid","revision":"int8","updated_at":"timestamptz"},"public.backup_current":{"generation_id":"uuid","scope":"text","scope_id":"uuid"},"public.backup_generations":{"budget_id":"uuid?","created_at":"timestamptz","format_version":"int8","id":"uuid","key_fingerprint":"text","kind":"text","manifest_object_id":"uuid?","manifest_owner_user_id":"uuid?","manifest_sha256":"text?","owner_user_id":"uuid","parent_id":"uuid?","published_at":"timestamptz?","schema_checksum":"text","scope":"text","scope_id":"uuid?","state":"text","verified_at":"timestamptz?","version":"int8"},"public.bank_accounts":{"available_balance":"int8?","balance":"int8?","balance_at":"timestamptz?","budget_id":"uuid","connection_id":"uuid","created_at":"timestamptz","currency":"text","external_id":"text","hidden":"bool","id":"uuid","name":"text","updated_at":"timestamptz","version":"int8"},"public.bank_connections":{"budget_id":"uuid","created_at":"timestamptz","id":"uuid","institution_domain":"text?","institution_name":"text?","last_error_code":"text?","owner_user_id":"uuid?","protocol_version":"text?","provider":"text","secret_ref":"uuid?","state":"text","updated_at":"timestamptz","version":"int8"},"public.bank_sync_checkpoints":{"budget_id":"uuid","connection_id":"uuid","last_attempt_at":"timestamptz?","last_success_at":"timestamptz?","next_attempt_at":"timestamptz?","source_revision":"text?","synced_through":"date?","version":"int8"},"public.bank_transactions":{"account_id":"uuid?","amount":"int8","balance_evidence":"int8?","bank_account_id":"uuid?","batch_id":"uuid?","budget_id":"uuid","created_at":"timestamptz","currency":"text","description":"text","id":"uuid","matched_transaction_id":"uuid?","merchant_id":"text?","merchant_name":"text?","occurred_at":"timestamptz?","payee_name":"text?","pending":"bool","pending_source_key":"text?","posted_date":"date","reference":"text?","source_identity_id":"uuid","source_kind":"text","source_revision":"text?","updated_at":"timestamptz","version":"int8"},"public.budget_access":{"budget_id":"uuid","created_at":"timestamptz","role":"text","user_id":"uuid","version":"int8"},"public.budget_attributions":{"budget_id":"uuid","id":"uuid","source_actor_id":"uuid","source_budget_id":"uuid"},"public.budgets":{"created_at":"timestamptz","currency":"text","icon_set_id":"uuid?","id":"uuid","is_ai_generated":"bool","name":"text","receipts_first":"bool","share_details_visible_to_all":"bool","sharing_mode":"text","theme_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.categories":{"budget_id":"uuid","created_at":"timestamptz","description":"text?","icon_name":"text?","id":"uuid","name":"text","parent_id":"uuid?","sort_order":"numeric","type":"text","updated_at":"timestamptz","version":"int8"},"public.change_delivery":{"attempts":"int8","claim_fence":"int8","claim_token":"uuid?","delivered_at":"timestamptz?","last_error_code":"text?","lease_expires_at":"timestamptz?","next_attempt_at":"timestamptz","revision":"int8","scope_id":"uuid","scope_kind":"text"},"public.currencies":{"code":"text","minor_digits":"int4"},"public.file_objects":{"budget_id":"uuid?","byte_size":"int8","confirmed_at":"timestamptz?","created_at":"timestamptz","height":"int4?","id":"uuid","kind":"text","mime_type":"text","owner_user_id":"uuid?","sha256":"text","state":"text","width":"int4?"},"public.flows":{"account_id":"uuid","auto_pay":"bool","bank_description":"text?","budget_id":"uuid","category_id":"uuid","category_type":"text","created_at":"timestamptz","description":"text?","id":"uuid","name":"text","show_progress":"bool","sort_order":"numeric","spans_period":"bool","transfer_to_account_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.history":{"account_id":"uuid?","account_snapshot":"jsonb","amount":"int8","budget_id":"uuid","budgeted_amount":"int8?","category_id":"uuid?","category_snapshot":"jsonb","change_id":"uuid?","created_at":"timestamptz","description":"text?","due_date":"date","flow_id":"uuid?","id":"uuid","live_schedule_id":"uuid?","name":"text","paid_date":"date?","pay_on_date":"date","position":"int8","schedule_id":"uuid","schedule_snapshot":"jsonb","search_language":"text","search_text":"text","search_vector":"tsvector?","status":"text","track_actuals":"bool","transfer_snapshot":"jsonb?","transfer_to_account_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.icon_set_items":{"category":"text?","corner_smoothing":"int4?","created_at":"timestamptz","description":"text","error_code":"text?","expanded_description":"text?","generated_at":"timestamptz?","icon_set_id":"uuid","id":"uuid","key":"text","name":"text","object_id":"uuid?","owner_user_id":"uuid","status":"text","tags":"text[]","updated_at":"timestamptz","version":"int8"},"public.icon_sets":{"corner_smoothing":"int4","created_at":"timestamptz","description":"text?","icon_style":"text?","id":"uuid","line_thickness":"text","name":"text","owner_user_id":"uuid","search_language":"text","search_text":"text","search_vector":"tsvector?","updated_at":"timestamptz","use_defaults":"bool","version":"int8"},"public.import_batches":{"account_id":"uuid?","budget_id":"uuid","committed_count":"int8","created_at":"timestamptz","currency":"text","error_count":"int8","file_sha256":"text?","id":"uuid","options":"jsonb","requested_by":"uuid?","requested_by_attribution_id":"uuid?","row_count":"int8","source_account_key":"text","source_format":"text?","source_kind":"text","state":"text","updated_at":"timestamptz","version":"int8"},"public.instance_members":{"created_at":"timestamptz","role":"text","user_id":"uuid","version":"int8"},"public.invitation_blocks":{"blocked_user_id":"uuid","created_at":"timestamptz","id":"uuid","owner_user_id":"uuid","reason":"text?","version":"int8"},"public.invitations":{"accepted_at":"timestamptz?","accepted_by":"uuid?","budget_id":"uuid?","budget_role":"text?","created_at":"timestamptz","created_by":"uuid","declined_at":"timestamptz?","expires_at":"timestamptz?","id":"uuid","invitation_kind":"text","recipient_email":"text?","recipient_id":"uuid?","revoked_at":"timestamptz?","token_digest":"text?","version":"int8"},"public.job_attempts":{"attempt":"int8","error_code":"text?","external_operation_key":"text?","fence":"int8","finished_at":"timestamptz?","job_id":"uuid","outcome":"text","progress_at_start":"int8","provider_receipt_sha256":"text?","started_at":"timestamptz"},"public.job_schedules":{"actor_id":"uuid","cadence":"text","created_at":"timestamptz","enabled":"bool","hour":"int2?","id":"uuid","interval_seconds":"int8?","job_kind":"text","key":"text","last_run_at":"timestamptz?","missed_policy":"text","next_run_at":"timestamptz","parameters":"jsonb","scope_id":"uuid","scope_kind":"text","timezone":"text","updated_at":"timestamptz","version":"int8","weekday":"int2?"},"public.jobs":{"actor_id":"uuid","attempts":"int8","cancel_requested_at":"timestamptz?","created_at":"timestamptz","error_code":"text?","fence":"int8","finished_at":"timestamptz?","heartbeat_at":"timestamptz?","id":"uuid","idempotency_key":"text","input_revision":"int8","kind":"text","lease_expires_at":"timestamptz?","lease_token":"uuid?","max_attempts":"int8","next_run_at":"timestamptz","parameters":"jsonb","priority":"int4","progress_done":"int8","progress_total":"int8?","scope_id":"uuid","scope_kind":"text","state":"text","updated_at":"timestamptz","version":"int8"},"public.merchant_aliases":{"bank_descriptor":"text","budget_id":"uuid","confirmed_count":"int8","created_at":"timestamptz","id":"uuid","receipt_merchant":"text","updated_at":"timestamptz","version":"int8"},"public.mutation_receipts":{"actor_id":"uuid","command":"text","committed_revision":"int8","created_at":"timestamptz","input_sha256":"text","request_id":"uuid","result":"jsonb","scope_id":"uuid","scope_kind":"text"},"public.notification_dedup":{"key":"text","kind":"text","last_notified_at":"timestamptz","notification_id":"uuid?","recipient_id":"uuid"},"public.notification_deliveries":{"channel":"text","created_at":"timestamptz","error_code":"text?","id":"uuid","job_id":"uuid?","notification_id":"uuid","push_subscription_id":"uuid?","recipient_id":"uuid","sent_at":"timestamptz?","state":"text","target_key":"text","updated_at":"timestamptz"},"public.notification_kind_preferences":{"enabled":"bool","kind":"text","user_id":"uuid"},"public.notification_preferences":{"delivery_hour":"int2","digest_frequency":"text","digest_weekday":"int2","include_past_due":"bool","push_enabled":"bool","timezone":"text","updated_at":"timestamptz","user_id":"uuid","version":"int8"},"public.notifications":{"actioned_at":"timestamptz?","budget_id":"uuid?","created_at":"timestamptz","historical_budget_id":"uuid?","historical_invitation_id":"uuid?","id":"uuid","invitation_id":"uuid?","kind":"text","parameters":"jsonb","read_at":"timestamptz?","recipient_id":"uuid","response":"text?","updated_at":"timestamptz","version":"int8"},"public.object_pins":{"created_at":"timestamptz","download_id":"uuid?","expires_at":"timestamptz?","generation_id":"uuid?","id":"uuid","job_id":"uuid?","kind":"text","object_id":"uuid"},"public.occurrence_changes":{"budget_id":"uuid","created_at":"timestamptz","flow_id":"uuid","id":"uuid","patch":"jsonb","position":"int8","schedule_id":"uuid","updated_at":"timestamptz","version":"int8"},"public.package_reads":{"actor_attribution_id":"uuid?","actor_id":"uuid?","budget_id":"uuid","created_at":"timestamptz","id":"uuid","name":"text?","pack_count":"int8?","photo_sha256":"text","provider_model":"text","size_quantity":"numeric?","size_unit":"text?"},"public.pending_object_deletions":{"attempts":"int8","claim_id":"uuid?","created_at":"timestamptz","last_error_code":"text?","lease_expires_at":"timestamptz?","next_attempt_at":"timestamptz","object_id":"uuid"},"public.product_mappings":{"budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","flow_id":"uuid","id":"uuid","product_key":"text","source":"text","taxonomy_version":"int8","updated_at":"timestamptz","version":"int8"},"public.product_names":{"abbreviation":"text?","budget_id":"uuid?","created_at":"timestamptz","gtin":"text?","id":"uuid","merchant_key":"text?","name":"text","owner_user_id":"uuid?","provenance":"text","updated_at":"timestamptz","version":"int8"},"public.product_pairings":{"abbreviation":"text","budget_id":"uuid?","created_at":"timestamptz","gtin":"text","id":"uuid","merchant_key":"text","owner_user_id":"uuid?","provenance":"text","updated_at":"timestamptz","version":"int8"},"public.product_records":{"budget_id":"uuid?","created_at":"timestamptz","gtin":"text","gtin_provenance":"text","id":"uuid","name":"text?","name_provenance":"text?","owner_user_id":"uuid?","pack_count":"int8?","photo_id":"uuid?","photo_provenance":"text?","size_provenance":"text?","size_quantity":"numeric?","size_unit":"text?","updated_at":"timestamptz","version":"int8"},"public.push_subscriptions":{"created_at":"timestamptz","enabled":"bool","endpoint_sha256":"text","expires_at":"timestamptz?","id":"uuid","last_error_code":"text?","last_success_at":"timestamptz?","owner_user_id":"uuid","secret_ref":"uuid","updated_at":"timestamptz","version":"int8"},"public.receipt_batches":{"budget_id":"uuid","created_at":"timestamptz","id":"uuid","requested_by":"uuid?","requested_by_attribution_id":"uuid?","state":"text","updated_at":"timestamptz","version":"int8"},"public.receipt_images":{"budget_id":"uuid","object_id":"uuid","position":"int8","receipt_id":"uuid"},"public.receipt_lines":{"brand":"text?","budget_id":"uuid","category_hint":"text?","created_at":"timestamptz","discount":"bool","id":"uuid","line_number":"int8","name":"text?","printed_product_code":"text?","product_key":"text?","quantity":"numeric?","raw_text":"text","receipt_id":"uuid","search_language":"text","search_text":"text","search_vector":"tsvector?","size_provenance":"text","tax_deductible":"bool","taxable":"bool?","taxonomy_version":"int8","total_price":"int8","unit":"text?","unit_price":"int8?"},"public.receipt_match_dismissals":{"budget_id":"uuid","created_at":"timestamptz","receipt_id":"uuid","source_identity_id":"uuid"},"public.receipt_posting_lines":{"amount":"int8","budget_id":"uuid","line_id":"uuid","posting_id":"uuid","receipt_id":"uuid"},"public.receipt_postings":{"amount":"int8","budget_id":"uuid","created_at":"timestamptz","flow_id":"uuid?","id":"uuid","live_schedule_id":"uuid?","position":"int8?","receipt_id":"uuid","schedule_id":"uuid?","state":"text","transaction_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.receipt_sync_proposals":{"budget_id":"uuid","created_at":"timestamptz","currency":"text","expires_at":"timestamptz","id":"uuid","input_revision":"int8","input_sha256":"text","proposal":"jsonb","provider_model":"text","requested_by":"uuid?","requested_by_attribution_id":"uuid?","schema_version":"int8","taxonomy_version":"int8"},"public.receipt_sync_rules":{"budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","flow_id":"uuid?","id":"uuid","kind":"text","rule_key":"text","source":"text","taxonomy_version":"int8","updated_at":"timestamptz","version":"int8"},"public.receipts":{"adjusts_receipt_id":"uuid?","association_kind":"text?","batch_id":"uuid?","budget_id":"uuid","confidence":"numeric?","corrected":"bool","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","currency":"text","date":"date?","duplicate_of_id":"uuid?","fingerprint":"text?","history_id":"uuid?","id":"uuid","image_phash":"text?","live_schedule_id":"uuid?","matched_bank_transaction_id":"uuid?","merchant_normalized":"text?","merchant_raw":"text?","paid_from_account_id":"uuid?","parse_error_code":"text?","parse_status":"text","position":"int8?","provider_model":"text?","reviewed":"bool","schedule_id":"uuid?","search_language":"text","search_text":"text","search_vector":"tsvector?","source":"text","source_document_id":"uuid?","store_address_raw":"text?","store_city":"text?","store_country":"text?","store_postal":"text?","store_state":"text?","subtotal":"int8?","tax":"int8?","taxability_basis":"text","thumbnail_id":"uuid?","tip":"int8?","total":"int8?","updated_at":"timestamptz","version":"int8"},"public.recipe_images":{"budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","id":"uuid","is_primary":"bool","object_id":"uuid","recipe_id":"uuid","sort_order":"numeric","updated_at":"timestamptz","version":"int8"},"public.recipe_ingredients":{"brand":"text?","budget_id":"uuid","category_hint":"text?","created_at":"timestamptz","id":"uuid","name":"text","note":"text?","product_key":"text?","quantity":"numeric?","raw_input":"text?","recipe_id":"uuid","search_language":"text","search_text":"text","search_vector":"tsvector?","sort_order":"numeric","taxonomy_version":"int8","unit":"text?"},"public.recipes":{"archived":"bool","budget_id":"uuid","cook_minutes":"int8?","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","id":"uuid","instructions":"text?","prep_minutes":"int8?","search_language":"text","search_text":"text","search_vector":"tsvector?","servings":"int8?","sort_order":"numeric","source_url":"text?","title":"text","updated_at":"timestamptz","version":"int8"},"public.schedule_positions":{"budget_id":"uuid","history_id":"uuid?","position":"int8","schedule_id":"uuid","state":"text"},"public.schedules":{"amount":"int8","budget_id":"uuid","created_at":"timestamptz","end_date":"date?","flow_id":"uuid","id":"uuid","interval_every":"int4?","kind":"text","month_days":"int2[]","one_time_date":"date?","start_date":"date?","starting_position":"int8","updated_at":"timestamptz","version":"int8","weekdays":"int2[]"},"public.scope_changes":{"created_at":"timestamptz","entity_id":"uuid","entity_kind":"text","entity_version":"int8","operation":"text","ordinal":"int8","request_id":"uuid?","revision":"int8","scope_id":"uuid","scope_kind":"text"},"public.scope_revisions":{"id":"uuid","kind":"text","minimum_retained_revision":"int8","revision":"int8","updated_at":"timestamptz"},"public.shopping_items":{"actual_unit_price":"int8?","added_by":"uuid?","added_by_attribution_id":"uuid?","assigned_to":"uuid?","assigned_to_attribution_id":"uuid?","brand":"text?","budget_id":"uuid","category_hint":"text?","checked":"bool","checked_at":"timestamptz?","checked_by":"uuid?","checked_by_attribution_id":"uuid?","closed_out_receipt_id":"uuid?","closeout_snapshot":"jsonb?","created_at":"timestamptz","id":"uuid","list_id":"uuid","manual_unit_price":"int8?","name":"text","note":"text?","planned_unit_price":"int8?","product_key":"text?","quantity":"numeric?","raw_input":"text?","sort_order":"numeric","taxonomy_version":"int8","unit":"text?","updated_at":"timestamptz","version":"int8"},"public.shopping_lists":{"archived":"bool","budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","id":"uuid","name":"text","sort_order":"numeric","updated_at":"timestamptz","version":"int8"},"public.source_identities":{"account_id":"uuid?","budget_id":"uuid","canonical_content":"jsonb","hash_version":"int4","id":"uuid","imported_at":"timestamptz","source":"text","source_account_key":"text","source_key":"text","transaction_id":"uuid?"},"public.transactions":{"amount":"int8","balance_state":"text","budget_id":"uuid","created_at":"timestamptz","date":"date","description":"text?","flow_id":"uuid?","history_id":"uuid?","id":"uuid","live_schedule_id":"uuid?","position":"int8","receipt_id":"uuid?","schedule_id":"uuid","source":"text","source_identity":"uuid?","updated_at":"timestamptz","version":"int8"},"public.upload_staging":{"actor_id":"uuid","created_at":"timestamptz","expires_at":"timestamptz","object_id":"uuid","request_id":"uuid","verified_at":"timestamptz?"},"public.user_budget_sort":{"budget_id":"uuid","sort_order":"numeric","user_id":"uuid","version":"int8"},"public.user_icon_overrides":{"base_icon_id":"uuid?","category":"text?","created_at":"timestamptz","description":"text?","icon_set_id":"uuid","id":"uuid","is_addition":"bool","is_hidden":"bool","key":"text","name":"text?","object_id":"uuid?","owner_user_id":"uuid","tags":"text[]","updated_at":"timestamptz","version":"int8"},"public.user_settings":{"ai_enabled":"bool","ai_reasoning_level":"text","appearance":"text","chart_preferences":"jsonb","date_format":"text","display_preferences":"jsonb","format_locale":"text","icon_set_id":"uuid?","interface_language":"text","last_selected_budget_id":"uuid?","max_events_per_day":"int4?","planner_header_type":"int2","planner_preferences":"jsonb","provider_preferences":"jsonb","search_language":"text","single_tap_edit":"bool","theme_id":"uuid?","timezone":"text","updated_at":"timestamptz","user_id":"uuid","version":"int8","welcome_complete":"bool"},"public.user_themes":{"created_at":"timestamptz","description":"text?","id":"uuid","is_ai_generated":"bool","name":"text","owner_user_id":"uuid","prompts":"jsonb?","search_language":"text","search_text":"text","search_vector":"tsvector?","style_preset":"text?","theme_data":"jsonb","updated_at":"timestamptz","version":"int8"},"public.users":{"created_at":"timestamptz","disabled_at":"timestamptz?","email":"text?","id":"uuid","updated_at":"timestamptz","version":"int8"}}$profile$::jsonb FROM sources;
$function$;

-- Named budget intent never provisions an Auth identity or an instance membership.
CREATE FUNCTION public.fn_budget_invitation_issue(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid; target_budget uuid; mutation_request_id uuid; target_user uuid; matched_users bigint;
  email_value text; normalized jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  current_budget public.budgets%ROWTYPE; invitation public.invitations%ROWTYPE;
  written_at timestamptz; revision bigint; created boolean:=false; notice_id uuid; result jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','email','role'])
    OR request->>'command' IS DISTINCT FROM 'budget-invitation.issue'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR jsonb_typeof(request->'email') IS DISTINCT FROM 'string'
    OR jsonb_typeof(request->'role') IS DISTINCT FROM 'string'
    OR request->>'role' NOT IN ('view','edit','owner') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  email_value:=lower(btrim(request->>'email'));
  IF length(email_value)>254 OR email_value !~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$ THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  normalized:=jsonb_set(request,'{email}',to_jsonb(email_value));
  target_budget:=(normalized->>'budgetId')::uuid;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'budget-invitation.issue' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_budget FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  -- Email insertion/changes hold the same statement-level identity lock first.
  SELECT count(*),(array_agg(id))[1] INTO matched_users,target_user
    FROM (SELECT id FROM public.users WHERE lower(email)=email_value LIMIT 2) matches;
  IF matched_users>1 OR target_user=actor THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=target_user) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT * INTO invitation FROM public.invitations WHERE budget_id=target_budget
    AND invitation_kind='named' AND recipient_email=email_value
    AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL FOR UPDATE;
  IF FOUND THEN
    IF invitation.budget_role<>normalized->>'role'
      OR (invitation.recipient_id IS NOT NULL AND invitation.recipient_id IS DISTINCT FROM target_user) THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    -- Preserve unbound identity and original issuer/time/version on duplicate issue.
  ELSE
    IF target_user IS NOT NULL AND EXISTS(SELECT 1 FROM public.invitations WHERE budget_id=target_budget
      AND invitation_kind='named' AND recipient_id=target_user
      AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL) THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    written_at:=date_trunc('milliseconds',clock_timestamp());
    INSERT INTO public.invitations(invitation_kind,token_digest,budget_id,budget_role,created_by,
      recipient_id,recipient_email,created_at,expires_at)
      VALUES('named',NULL,target_budget,normalized->>'role',actor,target_user,email_value,written_at,NULL)
      RETURNING * INTO invitation;
    created:=true;
    INSERT INTO public.access_audit(budget_id,actor_id,subject_id,action,previous_role,next_role,created_at)
      VALUES(target_budget,actor,target_user,'invite',NULL,invitation.budget_role,written_at);
    IF target_user IS NOT NULL AND NOT eb_private.fn_invitation_is_blocked(target_user,actor) THEN
      INSERT INTO public.notifications(recipient_id,kind,budget_id,invitation_id,parameters,created_at,updated_at)
        VALUES(target_user,'budget-invite',target_budget,invitation.id,
          jsonb_build_object('version',1,'budgetName',current_budget.name,'permission',invitation.budget_role,
            'actor',jsonb_build_object('kind','historical-user','id',actor,
              'label',(SELECT COALESCE(email,id::text) FROM public.users WHERE id=actor))),written_at,written_at)
        RETURNING id INTO notice_id;
      INSERT INTO public.notification_dedup(recipient_id,kind,key,notification_id,last_notified_at)
        VALUES(target_user,'budget-invite','budget-invite:'||invitation.id::text,notice_id,written_at);
    END IF;
  END IF;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  revision:=eb_private.fn_record_budget_change(target_budget,current_budget.version,'upsert',mutation_request_id,
    ARRAY[coalesce(invitation.recipient_id,actor)]);
  result:=jsonb_build_object('command','budget-invitation.issue','requestId',mutation_request_id,
    'budgetId',target_budget,'actorId',actor,'invitationId',invitation.id,'recipientId',invitation.recipient_id,
    'email',email_value,'role',invitation.budget_role,'created',created,'invitationVersion',invitation.version,
    'createdAt',to_char(invitation.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt',to_char(invitation.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'budget-invitation.issue',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_budget_invitation_issue(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_invitation_issue(jsonb) TO authenticated;
