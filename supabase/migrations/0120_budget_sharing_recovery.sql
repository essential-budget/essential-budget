-- Captured generations keep their original wire contract, including those whose
-- catalog has not yet been built. Only new snapshots use content version 2.
ALTER TABLE eb_private.backup_snapshots ADD COLUMN content_version integer NOT NULL DEFAULT 1
  CHECK (content_version IN (1,2));
ALTER TABLE eb_private.backup_snapshots ALTER COLUMN content_version SET DEFAULT 2;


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
    $profile${"eb_private.budget_guards":{"budget_id":"uuid","currency_locked":"bool","lock_revision":"int8"},"public.access_audit":{"action":"text","actor_attribution_id":"uuid?","actor_id":"uuid?","budget_id":"uuid?","created_at":"timestamptz","id":"uuid","next_role":"text?","previous_role":"text?","subject_attribution_id":"uuid?","subject_id":"uuid?"},"public.accounts":{"balance":"int8","bank_account_id":"uuid?","budget_id":"uuid","created_at":"timestamptz","description":"text?","icon_name":"text?","id":"uuid","last_modified_by":"uuid?","last_modified_by_attribution_id":"uuid?","name":"text","sort_order":"numeric","type":"text","updated_at":"timestamptz","version":"int8"},"public.asset_revisions":{"asset_id":"uuid?","kind":"text","owner_user_id":"uuid","revision":"int8","updated_at":"timestamptz"},"public.backup_current":{"generation_id":"uuid","scope":"text","scope_id":"uuid"},"public.backup_generations":{"budget_id":"uuid?","created_at":"timestamptz","format_version":"int8","id":"uuid","key_fingerprint":"text","kind":"text","manifest_object_id":"uuid?","manifest_owner_user_id":"uuid?","manifest_sha256":"text?","owner_user_id":"uuid","parent_id":"uuid?","published_at":"timestamptz?","schema_checksum":"text","scope":"text","scope_id":"uuid?","state":"text","verified_at":"timestamptz?","version":"int8"},"public.bank_accounts":{"available_balance":"int8?","balance":"int8?","balance_at":"timestamptz?","budget_id":"uuid","connection_id":"uuid","created_at":"timestamptz","currency":"text","external_id":"text","hidden":"bool","id":"uuid","name":"text","updated_at":"timestamptz","version":"int8"},"public.bank_connections":{"budget_id":"uuid","created_at":"timestamptz","id":"uuid","institution_domain":"text?","institution_name":"text?","last_error_code":"text?","owner_user_id":"uuid?","protocol_version":"text?","provider":"text","secret_ref":"uuid?","state":"text","updated_at":"timestamptz","version":"int8"},"public.bank_sync_checkpoints":{"budget_id":"uuid","connection_id":"uuid","last_attempt_at":"timestamptz?","last_success_at":"timestamptz?","next_attempt_at":"timestamptz?","source_revision":"text?","synced_through":"date?","version":"int8"},"public.bank_transactions":{"account_id":"uuid?","amount":"int8","balance_evidence":"int8?","bank_account_id":"uuid?","batch_id":"uuid?","budget_id":"uuid","created_at":"timestamptz","currency":"text","description":"text","id":"uuid","matched_transaction_id":"uuid?","merchant_id":"text?","merchant_name":"text?","occurred_at":"timestamptz?","payee_name":"text?","pending":"bool","pending_source_key":"text?","posted_date":"date","reference":"text?","source_identity_id":"uuid","source_kind":"text","source_revision":"text?","updated_at":"timestamptz","version":"int8"},"public.budget_access":{"budget_id":"uuid","created_at":"timestamptz","role":"text","user_id":"uuid","version":"int8"},"public.budget_attributions":{"budget_id":"uuid","id":"uuid","source_actor_id":"uuid","source_budget_id":"uuid"},"public.budgets":{"created_at":"timestamptz","currency":"text","icon_set_id":"uuid?","id":"uuid","is_ai_generated":"bool","name":"text","receipts_first":"bool","share_details_visible_to_all":"bool","sharing_mode":"text","theme_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.categories":{"budget_id":"uuid","created_at":"timestamptz","description":"text?","icon_name":"text?","id":"uuid","name":"text","parent_id":"uuid?","sort_order":"numeric","type":"text","updated_at":"timestamptz","version":"int8"},"public.change_delivery":{"attempts":"int8","claim_fence":"int8","claim_token":"uuid?","delivered_at":"timestamptz?","last_error_code":"text?","lease_expires_at":"timestamptz?","next_attempt_at":"timestamptz","revision":"int8","scope_id":"uuid","scope_kind":"text"},"public.currencies":{"code":"text","minor_digits":"int4"},"public.file_objects":{"budget_id":"uuid?","byte_size":"int8","confirmed_at":"timestamptz?","created_at":"timestamptz","height":"int4?","id":"uuid","kind":"text","mime_type":"text","owner_user_id":"uuid?","sha256":"text","state":"text","width":"int4?"},"public.flows":{"account_id":"uuid","auto_pay":"bool","bank_description":"text?","budget_id":"uuid","category_id":"uuid","category_type":"text","created_at":"timestamptz","description":"text?","id":"uuid","name":"text","show_progress":"bool","sort_order":"numeric","spans_period":"bool","transfer_to_account_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.history":{"account_id":"uuid?","account_snapshot":"jsonb","amount":"int8","budget_id":"uuid","budgeted_amount":"int8?","category_id":"uuid?","category_snapshot":"jsonb","change_id":"uuid?","created_at":"timestamptz","description":"text?","due_date":"date","flow_id":"uuid?","id":"uuid","live_schedule_id":"uuid?","name":"text","paid_date":"date?","pay_on_date":"date","position":"int8","schedule_id":"uuid","schedule_snapshot":"jsonb","search_language":"text","search_text":"text","search_vector":"tsvector?","status":"text","track_actuals":"bool","transfer_snapshot":"jsonb?","transfer_to_account_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.icon_set_items":{"category":"text?","corner_smoothing":"int4?","created_at":"timestamptz","description":"text","error_code":"text?","expanded_description":"text?","generated_at":"timestamptz?","icon_set_id":"uuid","id":"uuid","key":"text","name":"text","object_id":"uuid?","owner_user_id":"uuid","status":"text","tags":"text[]","updated_at":"timestamptz","version":"int8"},"public.icon_sets":{"corner_smoothing":"int4","created_at":"timestamptz","description":"text?","icon_style":"text?","id":"uuid","line_thickness":"text","name":"text","owner_user_id":"uuid","search_language":"text","search_text":"text","search_vector":"tsvector?","updated_at":"timestamptz","use_defaults":"bool","version":"int8"},"public.import_batches":{"account_id":"uuid?","budget_id":"uuid","committed_count":"int8","created_at":"timestamptz","currency":"text","error_count":"int8","file_sha256":"text?","id":"uuid","options":"jsonb","requested_by":"uuid?","requested_by_attribution_id":"uuid?","row_count":"int8","source_account_key":"text","source_format":"text?","source_kind":"text","state":"text","updated_at":"timestamptz","version":"int8"},"public.instance_members":{"created_at":"timestamptz","role":"text","user_id":"uuid","version":"int8"},"public.invitations":{"accepted_at":"timestamptz?","accepted_by":"uuid?","budget_id":"uuid?","budget_role":"text?","created_at":"timestamptz","created_by":"uuid","expires_at":"timestamptz","id":"uuid","revoked_at":"timestamptz?","token_digest":"text","version":"int8"},"public.job_attempts":{"attempt":"int8","error_code":"text?","external_operation_key":"text?","fence":"int8","finished_at":"timestamptz?","job_id":"uuid","outcome":"text","progress_at_start":"int8","provider_receipt_sha256":"text?","started_at":"timestamptz"},"public.job_schedules":{"actor_id":"uuid","cadence":"text","created_at":"timestamptz","enabled":"bool","hour":"int2?","id":"uuid","interval_seconds":"int8?","job_kind":"text","key":"text","last_run_at":"timestamptz?","missed_policy":"text","next_run_at":"timestamptz","parameters":"jsonb","scope_id":"uuid","scope_kind":"text","timezone":"text","updated_at":"timestamptz","version":"int8","weekday":"int2?"},"public.jobs":{"actor_id":"uuid","attempts":"int8","cancel_requested_at":"timestamptz?","created_at":"timestamptz","error_code":"text?","fence":"int8","finished_at":"timestamptz?","heartbeat_at":"timestamptz?","id":"uuid","idempotency_key":"text","input_revision":"int8","kind":"text","lease_expires_at":"timestamptz?","lease_token":"uuid?","max_attempts":"int8","next_run_at":"timestamptz","parameters":"jsonb","priority":"int4","progress_done":"int8","progress_total":"int8?","scope_id":"uuid","scope_kind":"text","state":"text","updated_at":"timestamptz","version":"int8"},"public.merchant_aliases":{"bank_descriptor":"text","budget_id":"uuid","confirmed_count":"int8","created_at":"timestamptz","id":"uuid","receipt_merchant":"text","updated_at":"timestamptz","version":"int8"},"public.mutation_receipts":{"actor_id":"uuid","command":"text","committed_revision":"int8","created_at":"timestamptz","input_sha256":"text","request_id":"uuid","result":"jsonb","scope_id":"uuid","scope_kind":"text"},"public.notification_dedup":{"key":"text","kind":"text","last_notified_at":"timestamptz","notification_id":"uuid?","recipient_id":"uuid"},"public.notification_deliveries":{"channel":"text","created_at":"timestamptz","error_code":"text?","id":"uuid","job_id":"uuid?","notification_id":"uuid","push_subscription_id":"uuid?","recipient_id":"uuid","sent_at":"timestamptz?","state":"text","target_key":"text","updated_at":"timestamptz"},"public.notification_kind_preferences":{"enabled":"bool","kind":"text","user_id":"uuid"},"public.notification_preferences":{"delivery_hour":"int2","digest_frequency":"text","digest_weekday":"int2","include_past_due":"bool","push_enabled":"bool","timezone":"text","updated_at":"timestamptz","user_id":"uuid","version":"int8"},"public.notifications":{"actioned_at":"timestamptz?","budget_id":"uuid?","created_at":"timestamptz","historical_budget_id":"uuid?","historical_invitation_id":"uuid?","id":"uuid","invitation_id":"uuid?","kind":"text","parameters":"jsonb","read_at":"timestamptz?","recipient_id":"uuid","response":"text?","updated_at":"timestamptz","version":"int8"},"public.object_pins":{"created_at":"timestamptz","download_id":"uuid?","expires_at":"timestamptz?","generation_id":"uuid?","id":"uuid","job_id":"uuid?","kind":"text","object_id":"uuid"},"public.occurrence_changes":{"budget_id":"uuid","created_at":"timestamptz","flow_id":"uuid","id":"uuid","patch":"jsonb","position":"int8","schedule_id":"uuid","updated_at":"timestamptz","version":"int8"},"public.package_reads":{"actor_attribution_id":"uuid?","actor_id":"uuid?","budget_id":"uuid","created_at":"timestamptz","id":"uuid","name":"text?","pack_count":"int8?","photo_sha256":"text","provider_model":"text","size_quantity":"numeric?","size_unit":"text?"},"public.pending_object_deletions":{"attempts":"int8","claim_id":"uuid?","created_at":"timestamptz","last_error_code":"text?","lease_expires_at":"timestamptz?","next_attempt_at":"timestamptz","object_id":"uuid"},"public.product_mappings":{"budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","flow_id":"uuid","id":"uuid","product_key":"text","source":"text","taxonomy_version":"int8","updated_at":"timestamptz","version":"int8"},"public.product_names":{"abbreviation":"text?","budget_id":"uuid?","created_at":"timestamptz","gtin":"text?","id":"uuid","merchant_key":"text?","name":"text","owner_user_id":"uuid?","provenance":"text","updated_at":"timestamptz","version":"int8"},"public.product_pairings":{"abbreviation":"text","budget_id":"uuid?","created_at":"timestamptz","gtin":"text","id":"uuid","merchant_key":"text","owner_user_id":"uuid?","provenance":"text","updated_at":"timestamptz","version":"int8"},"public.product_records":{"budget_id":"uuid?","created_at":"timestamptz","gtin":"text","gtin_provenance":"text","id":"uuid","name":"text?","name_provenance":"text?","owner_user_id":"uuid?","pack_count":"int8?","photo_id":"uuid?","photo_provenance":"text?","size_provenance":"text?","size_quantity":"numeric?","size_unit":"text?","updated_at":"timestamptz","version":"int8"},"public.push_subscriptions":{"created_at":"timestamptz","enabled":"bool","endpoint_sha256":"text","expires_at":"timestamptz?","id":"uuid","last_error_code":"text?","last_success_at":"timestamptz?","owner_user_id":"uuid","secret_ref":"uuid","updated_at":"timestamptz","version":"int8"},"public.receipt_batches":{"budget_id":"uuid","created_at":"timestamptz","id":"uuid","requested_by":"uuid?","requested_by_attribution_id":"uuid?","state":"text","updated_at":"timestamptz","version":"int8"},"public.receipt_images":{"budget_id":"uuid","object_id":"uuid","position":"int8","receipt_id":"uuid"},"public.receipt_lines":{"brand":"text?","budget_id":"uuid","category_hint":"text?","created_at":"timestamptz","discount":"bool","id":"uuid","line_number":"int8","name":"text?","printed_product_code":"text?","product_key":"text?","quantity":"numeric?","raw_text":"text","receipt_id":"uuid","search_language":"text","search_text":"text","search_vector":"tsvector?","size_provenance":"text","tax_deductible":"bool","taxable":"bool?","taxonomy_version":"int8","total_price":"int8","unit":"text?","unit_price":"int8?"},"public.receipt_match_dismissals":{"budget_id":"uuid","created_at":"timestamptz","receipt_id":"uuid","source_identity_id":"uuid"},"public.receipt_posting_lines":{"amount":"int8","budget_id":"uuid","line_id":"uuid","posting_id":"uuid","receipt_id":"uuid"},"public.receipt_postings":{"amount":"int8","budget_id":"uuid","created_at":"timestamptz","flow_id":"uuid?","id":"uuid","live_schedule_id":"uuid?","position":"int8?","receipt_id":"uuid","schedule_id":"uuid?","state":"text","transaction_id":"uuid?","updated_at":"timestamptz","version":"int8"},"public.receipt_sync_proposals":{"budget_id":"uuid","created_at":"timestamptz","currency":"text","expires_at":"timestamptz","id":"uuid","input_revision":"int8","input_sha256":"text","proposal":"jsonb","provider_model":"text","requested_by":"uuid?","requested_by_attribution_id":"uuid?","schema_version":"int8","taxonomy_version":"int8"},"public.receipt_sync_rules":{"budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","flow_id":"uuid?","id":"uuid","kind":"text","rule_key":"text","source":"text","taxonomy_version":"int8","updated_at":"timestamptz","version":"int8"},"public.receipts":{"adjusts_receipt_id":"uuid?","association_kind":"text?","batch_id":"uuid?","budget_id":"uuid","confidence":"numeric?","corrected":"bool","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","currency":"text","date":"date?","duplicate_of_id":"uuid?","fingerprint":"text?","history_id":"uuid?","id":"uuid","image_phash":"text?","live_schedule_id":"uuid?","matched_bank_transaction_id":"uuid?","merchant_normalized":"text?","merchant_raw":"text?","paid_from_account_id":"uuid?","parse_error_code":"text?","parse_status":"text","position":"int8?","provider_model":"text?","reviewed":"bool","schedule_id":"uuid?","search_language":"text","search_text":"text","search_vector":"tsvector?","source":"text","source_document_id":"uuid?","store_address_raw":"text?","store_city":"text?","store_country":"text?","store_postal":"text?","store_state":"text?","subtotal":"int8?","tax":"int8?","taxability_basis":"text","thumbnail_id":"uuid?","tip":"int8?","total":"int8?","updated_at":"timestamptz","version":"int8"},"public.recipe_images":{"budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","id":"uuid","is_primary":"bool","object_id":"uuid","recipe_id":"uuid","sort_order":"numeric","updated_at":"timestamptz","version":"int8"},"public.recipe_ingredients":{"brand":"text?","budget_id":"uuid","category_hint":"text?","created_at":"timestamptz","id":"uuid","name":"text","note":"text?","product_key":"text?","quantity":"numeric?","raw_input":"text?","recipe_id":"uuid","search_language":"text","search_text":"text","search_vector":"tsvector?","sort_order":"numeric","taxonomy_version":"int8","unit":"text?"},"public.recipes":{"archived":"bool","budget_id":"uuid","cook_minutes":"int8?","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","id":"uuid","instructions":"text?","prep_minutes":"int8?","search_language":"text","search_text":"text","search_vector":"tsvector?","servings":"int8?","sort_order":"numeric","source_url":"text?","title":"text","updated_at":"timestamptz","version":"int8"},"public.schedule_positions":{"budget_id":"uuid","history_id":"uuid","position":"int8","schedule_id":"uuid","state":"text"},"public.schedules":{"amount":"int8","budget_id":"uuid","created_at":"timestamptz","end_date":"date?","flow_id":"uuid","id":"uuid","interval_every":"int4?","kind":"text","month_days":"int2[]","one_time_date":"date?","start_date":"date?","starting_position":"int8","updated_at":"timestamptz","version":"int8","weekdays":"int2[]"},"public.scope_changes":{"created_at":"timestamptz","entity_id":"uuid","entity_kind":"text","entity_version":"int8","operation":"text","ordinal":"int8","request_id":"uuid?","revision":"int8","scope_id":"uuid","scope_kind":"text"},"public.scope_revisions":{"id":"uuid","kind":"text","minimum_retained_revision":"int8","revision":"int8","updated_at":"timestamptz"},"public.shopping_items":{"actual_unit_price":"int8?","added_by":"uuid?","added_by_attribution_id":"uuid?","assigned_to":"uuid?","assigned_to_attribution_id":"uuid?","brand":"text?","budget_id":"uuid","category_hint":"text?","checked":"bool","checked_at":"timestamptz?","checked_by":"uuid?","checked_by_attribution_id":"uuid?","closed_out_receipt_id":"uuid?","closeout_snapshot":"jsonb?","created_at":"timestamptz","id":"uuid","list_id":"uuid","manual_unit_price":"int8?","name":"text","note":"text?","planned_unit_price":"int8?","product_key":"text?","quantity":"numeric?","raw_input":"text?","sort_order":"numeric","taxonomy_version":"int8","unit":"text?","updated_at":"timestamptz","version":"int8"},"public.shopping_lists":{"archived":"bool","budget_id":"uuid","created_at":"timestamptz","created_by":"uuid?","created_by_attribution_id":"uuid?","id":"uuid","name":"text","sort_order":"numeric","updated_at":"timestamptz","version":"int8"},"public.source_identities":{"account_id":"uuid?","budget_id":"uuid","canonical_content":"jsonb","hash_version":"int4","id":"uuid","imported_at":"timestamptz","source":"text","source_account_key":"text","source_key":"text","transaction_id":"uuid?"},"public.transactions":{"amount":"int8","balance_state":"text","budget_id":"uuid","created_at":"timestamptz","date":"date","description":"text?","flow_id":"uuid?","history_id":"uuid?","id":"uuid","live_schedule_id":"uuid?","position":"int8","receipt_id":"uuid?","schedule_id":"uuid","source":"text","source_identity":"uuid?","updated_at":"timestamptz","version":"int8"},"public.upload_staging":{"actor_id":"uuid","created_at":"timestamptz","expires_at":"timestamptz","object_id":"uuid","request_id":"uuid","verified_at":"timestamptz?"},"public.user_budget_sort":{"budget_id":"uuid","sort_order":"numeric","user_id":"uuid","version":"int8"},"public.user_icon_overrides":{"base_icon_id":"uuid?","category":"text?","created_at":"timestamptz","description":"text?","icon_set_id":"uuid","id":"uuid","is_addition":"bool","is_hidden":"bool","key":"text","name":"text?","object_id":"uuid?","owner_user_id":"uuid","tags":"text[]","updated_at":"timestamptz","version":"int8"},"public.user_settings":{"ai_enabled":"bool","ai_reasoning_level":"text","appearance":"text","chart_preferences":"jsonb","date_format":"text","display_preferences":"jsonb","format_locale":"text","icon_set_id":"uuid?","interface_language":"text","last_selected_budget_id":"uuid?","max_events_per_day":"int4?","planner_header_type":"int2","planner_preferences":"jsonb","provider_preferences":"jsonb","search_language":"text","single_tap_edit":"bool","theme_id":"uuid?","timezone":"text","updated_at":"timestamptz","user_id":"uuid","version":"int8","welcome_complete":"bool"},"public.user_themes":{"created_at":"timestamptz","description":"text?","id":"uuid","is_ai_generated":"bool","name":"text","owner_user_id":"uuid","prompts":"jsonb?","search_language":"text","search_text":"text","search_vector":"tsvector?","style_preset":"text?","theme_data":"jsonb","updated_at":"timestamptz","version":"int8"},"public.users":{"created_at":"timestamptz","disabled_at":"timestamptz?","email":"text?","id":"uuid","updated_at":"timestamptz","version":"int8"}}$profile$::jsonb FROM sources;
$function$;

CREATE OR REPLACE VIEW eb_private.backup_source_rows WITH (security_invoker=true) AS
SELECT b.id AS source_budget_id,'budget-guard'::text AS entity,jsonb_build_array(b.id::text) AS record_key,(jsonb_build_object('budget_id',b.id,'currency_locked',COALESCE(r.currency_locked,false)))::text||E'\n' AS payload FROM public.budgets b LEFT JOIN eb_private.budget_guards r ON r.budget_id=b.id
UNION ALL
SELECT r.budget_id AS source_budget_id,'access-history'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'actor_id',r.actor_id,'subject_id',r.subject_id,'action',r.action,'previous_role',r.previous_role,'next_role',r.next_role,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'actor_attribution_id',r.actor_attribution_id,'subject_attribution_id',r.subject_attribution_id))::text||E'\n' AS payload FROM public.access_audit r
UNION ALL
SELECT r.budget_id AS source_budget_id,'account'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'name',r.name,'description',r.description,'balance',r.balance::text,'type',r.type,'icon_name',r.icon_name,'sort_order',r.sort_order::text,'bank_account_id',r.bank_account_id,'last_modified_by',r.last_modified_by,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'last_modified_by_attribution_id',r.last_modified_by_attribution_id))::text||E'\n' AS payload FROM public.accounts r
UNION ALL
SELECT r.budget_id AS source_budget_id,'bank-account'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'connection_id',r.connection_id,'external_id',r.external_id,'name',r.name,'currency',r.currency,'balance',r.balance::text,'available_balance',r.available_balance::text,'balance_at',to_char(r.balance_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'hidden',r.hidden,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.bank_accounts r
UNION ALL
SELECT r.budget_id AS source_budget_id,'bank-connection'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'owner_user_id',r.owner_user_id,'provider',r.provider,'state',r.state,'protocol_version',r.protocol_version,'institution_name',r.institution_name,'institution_domain',r.institution_domain,'last_error_code',r.last_error_code,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.bank_connections r
UNION ALL
SELECT r.budget_id AS source_budget_id,'bank-sync-checkpoint'::text AS entity,jsonb_build_array(r.connection_id::text) AS record_key,(jsonb_build_object('connection_id',r.connection_id,'budget_id',r.budget_id,'synced_through',r.synced_through::text,'last_success_at',to_char(r.last_success_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'last_attempt_at',to_char(r.last_attempt_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'next_attempt_at',to_char(r.next_attempt_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'source_revision',r.source_revision,'version',r.version::text))::text||E'\n' AS payload FROM public.bank_sync_checkpoints r
UNION ALL
SELECT r.budget_id AS source_budget_id,'bank-transaction'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'bank_account_id',r.bank_account_id,'account_id',r.account_id,'batch_id',r.batch_id,'source_identity_id',r.source_identity_id,'source_kind',r.source_kind,'source_revision',r.source_revision,'pending_source_key',r.pending_source_key,'posted_date',r.posted_date::text,'occurred_at',to_char(r.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'description',r.description,'amount',r.amount::text,'currency',r.currency,'pending',r.pending,'payee_name',r.payee_name,'merchant_name',r.merchant_name,'merchant_id',r.merchant_id,'reference',r.reference,'balance_evidence',r.balance_evidence::text,'matched_transaction_id',r.matched_transaction_id,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.bank_transactions r
UNION ALL
SELECT r.id AS source_budget_id,'budget'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'name',r.name,'currency',r.currency,'receipts_first',r.receipts_first,'share_details_visible_to_all',r.share_details_visible_to_all,'sharing_mode',r.sharing_mode,'is_ai_generated',r.is_ai_generated,'theme_id',r.theme_id,'icon_set_id',r.icon_set_id,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.budgets r
UNION ALL
SELECT r.budget_id AS source_budget_id,'category'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'parent_id',r.parent_id,'type',r.type,'name',r.name,'description',r.description,'icon_name',r.icon_name,'sort_order',r.sort_order::text,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.categories r
UNION ALL
SELECT r.budget_id AS source_budget_id,'file-object'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'kind',r.kind,'state',r.state,'mime_type',r.mime_type,'sha256',r.sha256,'byte_size',r.byte_size::text,'width',r.width,'height',r.height,'confirmed_at',to_char(r.confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))::text||E'\n' AS payload FROM public.file_objects r WHERE r.kind='image' AND r.state='confirmed'
UNION ALL
SELECT r.budget_id AS source_budget_id,'flow'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'account_id',r.account_id,'category_id',r.category_id,'transfer_to_account_id',r.transfer_to_account_id,'name',r.name,'description',r.description,'bank_description',r.bank_description,'auto_pay',r.auto_pay,'show_progress',r.show_progress,'spans_period',r.spans_period,'sort_order',r.sort_order::text,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'category_type',r.category_type))::text||E'\n' AS payload FROM public.flows r
UNION ALL
SELECT r.budget_id AS source_budget_id,'history'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'flow_id',r.flow_id,'schedule_id',r.schedule_id,'live_schedule_id',r.live_schedule_id,'position',r.position::text,'status',r.status,'due_date',r.due_date::text,'pay_on_date',r.pay_on_date::text,'paid_date',r.paid_date::text,'name',r.name,'description',r.description,'amount',r.amount::text,'budgeted_amount',r.budgeted_amount::text,'account_id',r.account_id,'category_id',r.category_id,'transfer_to_account_id',r.transfer_to_account_id,'account_snapshot',r.account_snapshot::text,'category_snapshot',r.category_snapshot::text,'transfer_snapshot',r.transfer_snapshot::text,'schedule_snapshot',r.schedule_snapshot::text,'change_id',r.change_id,'track_actuals',r.track_actuals,'search_language',r.search_language,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.history r
UNION ALL
SELECT r.budget_id AS source_budget_id,'import-batch'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'account_id',r.account_id,'source_account_key',r.source_account_key,'source_kind',r.source_kind,'source_format',r.source_format,'file_sha256',r.file_sha256,'currency',r.currency,'options',r.options::text,'state',r.state,'row_count',r.row_count::text,'error_count',r.error_count::text,'committed_count',r.committed_count::text,'requested_by',r.requested_by,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'requested_by_attribution_id',r.requested_by_attribution_id))::text||E'\n' AS payload FROM public.import_batches r
UNION ALL
SELECT r.budget_id AS source_budget_id,'merchant-alias'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'receipt_merchant',r.receipt_merchant,'bank_descriptor',r.bank_descriptor,'confirmed_count',r.confirmed_count::text,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.merchant_aliases r
UNION ALL
SELECT r.budget_id AS source_budget_id,'occurrence-change'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'flow_id',r.flow_id,'schedule_id',r.schedule_id,'position',r.position::text,'patch',r.patch::text,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.occurrence_changes r
UNION ALL
SELECT r.budget_id AS source_budget_id,'package-read'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'actor_id',r.actor_id,'budget_id',r.budget_id,'photo_sha256',r.photo_sha256,'name',r.name,'size_quantity',r.size_quantity::text,'size_unit',r.size_unit,'pack_count',r.pack_count::text,'provider_model',r.provider_model,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'actor_attribution_id',r.actor_attribution_id))::text||E'\n' AS payload FROM public.package_reads r
UNION ALL
SELECT r.budget_id AS source_budget_id,'product-mapping'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'product_key',r.product_key,'taxonomy_version',r.taxonomy_version::text,'flow_id',r.flow_id,'source',r.source,'created_by',r.created_by,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'created_by_attribution_id',r.created_by_attribution_id))::text||E'\n' AS payload FROM public.product_mappings r
UNION ALL
SELECT r.budget_id AS source_budget_id,'product-name'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'gtin',r.gtin,'merchant_key',r.merchant_key,'abbreviation',r.abbreviation,'name',r.name,'provenance',r.provenance,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.product_names r
UNION ALL
SELECT r.budget_id AS source_budget_id,'product-pairing'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'merchant_key',r.merchant_key,'abbreviation',r.abbreviation,'gtin',r.gtin,'provenance',r.provenance,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.product_pairings r
UNION ALL
SELECT r.budget_id AS source_budget_id,'product-record'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'gtin',r.gtin,'gtin_provenance',r.gtin_provenance,'name',r.name,'name_provenance',r.name_provenance,'size_quantity',r.size_quantity::text,'size_unit',r.size_unit,'pack_count',r.pack_count::text,'size_provenance',r.size_provenance,'photo_id',r.photo_id,'photo_provenance',r.photo_provenance,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.product_records r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-batch'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'requested_by',r.requested_by,'state',r.state,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'requested_by_attribution_id',r.requested_by_attribution_id))::text||E'\n' AS payload FROM public.receipt_batches r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-image'::text AS entity,jsonb_build_array(r.receipt_id::text,r.position::text) AS record_key,(jsonb_build_object('receipt_id',r.receipt_id,'budget_id',r.budget_id,'object_id',r.object_id,'position',r.position::text))::text||E'\n' AS payload FROM public.receipt_images r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-line'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'receipt_id',r.receipt_id,'line_number',r.line_number::text,'raw_text',r.raw_text,'name',r.name,'brand',r.brand,'product_key',r.product_key,'taxonomy_version',r.taxonomy_version::text,'printed_product_code',r.printed_product_code,'quantity',r.quantity::text,'unit',r.unit,'unit_price',r.unit_price::text,'total_price',r.total_price::text,'discount',r.discount,'taxable',r.taxable,'tax_deductible',r.tax_deductible,'category_hint',r.category_hint,'size_provenance',r.size_provenance,'search_language',r.search_language,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'search_text',r.search_text))::text||E'\n' AS payload FROM public.receipt_lines r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-match-dismissal'::text AS entity,jsonb_build_array(r.receipt_id::text,r.source_identity_id::text) AS record_key,(jsonb_build_object('receipt_id',r.receipt_id,'budget_id',r.budget_id,'source_identity_id',r.source_identity_id,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))::text||E'\n' AS payload FROM public.receipt_match_dismissals r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-posting-line'::text AS entity,jsonb_build_array(r.posting_id::text,r.line_id::text) AS record_key,(jsonb_build_object('posting_id',r.posting_id,'budget_id',r.budget_id,'receipt_id',r.receipt_id,'line_id',r.line_id,'amount',r.amount::text))::text||E'\n' AS payload FROM public.receipt_posting_lines r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-posting'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'receipt_id',r.receipt_id,'flow_id',r.flow_id,'schedule_id',r.schedule_id,'live_schedule_id',r.live_schedule_id,'position',r.position::text,'transaction_id',r.transaction_id,'amount',r.amount::text,'state',r.state,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.receipt_postings r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'date',r.date::text,'merchant_raw',r.merchant_raw,'merchant_normalized',r.merchant_normalized,'store_address_raw',r.store_address_raw,'store_city',r.store_city,'store_state',r.store_state,'store_postal',r.store_postal,'store_country',r.store_country,'currency',r.currency,'subtotal',r.subtotal::text,'tax',r.tax::text,'tip',r.tip::text,'total',r.total::text,'parse_status',r.parse_status,'parse_error_code',r.parse_error_code,'reviewed',r.reviewed,'corrected',r.corrected,'taxability_basis',r.taxability_basis,'thumbnail_id',r.thumbnail_id,'source_document_id',r.source_document_id,'source',r.source,'batch_id',r.batch_id,'duplicate_of_id',r.duplicate_of_id,'adjusts_receipt_id',r.adjusts_receipt_id,'fingerprint',r.fingerprint,'image_phash',r.image_phash,'provider_model',r.provider_model,'confidence',r.confidence::text,'schedule_id',r.schedule_id,'live_schedule_id',r.live_schedule_id,'position',r.position::text,'history_id',r.history_id,'association_kind',r.association_kind,'matched_bank_transaction_id',r.matched_bank_transaction_id,'paid_from_account_id',r.paid_from_account_id,'created_by',r.created_by,'search_language',r.search_language,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) || jsonb_build_object('updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'search_text',r.search_text,'created_by_attribution_id',r.created_by_attribution_id))::text||E'\n' AS payload FROM public.receipts r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-sync-proposal'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'requested_by',r.requested_by,'input_revision',r.input_revision::text,'input_sha256',r.input_sha256,'schema_version',r.schema_version::text,'taxonomy_version',r.taxonomy_version::text,'currency',r.currency,'provider_model',r.provider_model,'proposal',r.proposal::text,'expires_at',to_char(r.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'requested_by_attribution_id',r.requested_by_attribution_id))::text||E'\n' AS payload FROM public.receipt_sync_proposals r
UNION ALL
SELECT r.budget_id AS source_budget_id,'receipt-sync-rule'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'kind',r.kind,'rule_key',r.rule_key,'taxonomy_version',r.taxonomy_version::text,'flow_id',r.flow_id,'source',r.source,'created_by',r.created_by,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'created_by_attribution_id',r.created_by_attribution_id))::text||E'\n' AS payload FROM public.receipt_sync_rules r
UNION ALL
SELECT r.budget_id AS source_budget_id,'recipe-image'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'recipe_id',r.recipe_id,'object_id',r.object_id,'sort_order',r.sort_order::text,'is_primary',r.is_primary,'created_by',r.created_by,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'created_by_attribution_id',r.created_by_attribution_id))::text||E'\n' AS payload FROM public.recipe_images r
UNION ALL
SELECT r.budget_id AS source_budget_id,'recipe-ingredient'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'recipe_id',r.recipe_id,'name',r.name,'raw_input',r.raw_input,'product_key',r.product_key,'taxonomy_version',r.taxonomy_version::text,'brand',r.brand,'quantity',r.quantity::text,'unit',r.unit,'category_hint',r.category_hint,'note',r.note,'sort_order',r.sort_order::text,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'search_language',r.search_language,'search_text',r.search_text))::text||E'\n' AS payload FROM public.recipe_ingredients r
UNION ALL
SELECT r.budget_id AS source_budget_id,'recipe'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'title',r.title,'instructions',r.instructions,'servings',r.servings::text,'prep_minutes',r.prep_minutes::text,'cook_minutes',r.cook_minutes::text,'source_url',r.source_url,'created_by',r.created_by,'archived',r.archived,'sort_order',r.sort_order::text,'search_language',r.search_language,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'search_text',r.search_text,'created_by_attribution_id',r.created_by_attribution_id))::text||E'\n' AS payload FROM public.recipes r
UNION ALL
SELECT r.budget_id AS source_budget_id,'schedule-position'::text AS entity,jsonb_build_array(r.schedule_id::text,r.position::text) AS record_key,(jsonb_build_object('budget_id',r.budget_id,'schedule_id',r.schedule_id,'position',r.position::text,'state',r.state,'history_id',r.history_id))::text||E'\n' AS payload FROM public.schedule_positions r
UNION ALL
SELECT r.budget_id AS source_budget_id,'schedule'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'flow_id',r.flow_id,'amount',r.amount::text,'kind',r.kind,'interval_every',r.interval_every,'one_time_date',r.one_time_date::text,'start_date',r.start_date::text,'end_date',r.end_date::text,'weekdays',r.weekdays,'month_days',r.month_days,'starting_position',r.starting_position::text,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.schedules r
UNION ALL
SELECT r.budget_id AS source_budget_id,'shopping-item'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'list_id',r.list_id,'name',r.name,'raw_input',r.raw_input,'product_key',r.product_key,'taxonomy_version',r.taxonomy_version::text,'brand',r.brand,'quantity',r.quantity::text,'unit',r.unit,'category_hint',r.category_hint,'note',r.note,'checked',r.checked,'checked_by',r.checked_by,'checked_at',to_char(r.checked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'added_by',r.added_by,'assigned_to',r.assigned_to,'manual_unit_price',r.manual_unit_price::text,'closed_out_receipt_id',r.closed_out_receipt_id,'actual_unit_price',r.actual_unit_price::text,'planned_unit_price',r.planned_unit_price::text,'closeout_snapshot',r.closeout_snapshot::text,'sort_order',r.sort_order::text,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'checked_by_attribution_id',r.checked_by_attribution_id,'added_by_attribution_id',r.added_by_attribution_id,'assigned_to_attribution_id',r.assigned_to_attribution_id))::text||E'\n' AS payload FROM public.shopping_items r
UNION ALL
SELECT r.budget_id AS source_budget_id,'shopping-list'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'name',r.name,'archived',r.archived,'sort_order',r.sort_order::text,'created_by',r.created_by,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'created_by_attribution_id',r.created_by_attribution_id))::text||E'\n' AS payload FROM public.shopping_lists r
UNION ALL
SELECT r.budget_id AS source_budget_id,'source-identity'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'account_id',r.account_id,'source',r.source,'source_key',r.source_key,'transaction_id',r.transaction_id,'imported_at',to_char(r.imported_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'source_account_key',r.source_account_key,'hash_version',r.hash_version,'canonical_content',r.canonical_content::text))::text||E'\n' AS payload FROM public.source_identities r
UNION ALL
SELECT r.budget_id AS source_budget_id,'transaction'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'flow_id',r.flow_id,'schedule_id',r.schedule_id,'live_schedule_id',r.live_schedule_id,'position',r.position::text,'date',r.date::text,'amount',r.amount::text,'description',r.description,'source',r.source,'source_identity',r.source_identity,'receipt_id',r.receipt_id,'history_id',r.history_id,'balance_state',r.balance_state,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.transactions r
UNION ALL
SELECT r.budget_id AS source_budget_id,'attribution'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'budget_id',r.budget_id,'source_budget_id',r.source_budget_id,'source_actor_id',r.source_actor_id))::text||E'\n' AS payload FROM public.budget_attributions r;

CREATE OR REPLACE FUNCTION eb_private.fn_backup_snapshot_capture(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; target uuid; generation uuid; material jsonb; guard boolean;
  rows_value bigint; bytes_value bigint; images_value bigint; snapshot eb_private.backup_snapshots%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target_job FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token
    OR job.fence IS DISTINCT FROM fence_value OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF job.kind<>'backup.generate' OR job.scope_kind<>'budget' OR job.parameters<>'{}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM public.job_attempts WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF job.cancel_requested_at IS NOT NULL THEN RETURN jsonb_build_object('state','cancelled'); END IF;
  target:=job.scope_id;
  IF NOT eb_private.fn_identity_active(job.actor_id)
    OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=job.actor_id)
    OR NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
      WHERE a.user_id=job.actor_id AND a.budget_id=target AND a.role='owner') THEN
    RETURN jsonb_build_object('state','denied'); END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE job_id=job.id;
  IF FOUND THEN RETURN jsonb_build_object('state','snapshot-ready','generationId',snapshot.generation_id,
    'rowCount',snapshot.row_count,'byteCount',snapshot.byte_count,'imageCount',snapshot.image_count); END IF;
  IF NOT eb_private.fn_backup_snapshot_schema_valid() THEN RAISE EXCEPTION 'EB_SNAPSHOT_SCHEMA_CHANGED' USING ERRCODE='55000'; END IF;
  SELECT eb_private.fn_recovery_key_json(target) INTO material;
  IF material IS NULL THEN RETURN jsonb_build_object('state','recovery-required'); END IF;
  -- Required appearance dependencies and nonimage documents need their own codec.
  -- Fail visibly instead of publishing a set that drops a referenced resource.
  IF EXISTS(SELECT 1 FROM public.budgets WHERE id=target AND (theme_id IS NOT NULL OR icon_set_id IS NOT NULL))
    OR EXISTS(SELECT 1 FROM public.file_objects WHERE budget_id=target AND state='confirmed' AND kind='document') THEN
    RETURN jsonb_build_object('state','dependency-required'); END IF;
  BEGIN
    INSERT INTO eb_private.budget_guards(budget_id) VALUES(target) ON CONFLICT DO NOTHING;
    SELECT currency_locked INTO guard FROM eb_private.budget_guards WHERE budget_id=target;
    generation:=public.fn_uuid_v7();
    INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,format_version,schema_checksum,key_fingerprint)
      VALUES(generation,job.actor_id,target,'budget','logical',1,
        '3b24d32d307e01e8ac6429a7b4d30ef6f154a8b7bf418810a8603573458734c0',encode(sha256(convert_to(material->>'recipient','UTF8')),'hex'));
    INSERT INTO eb_private.backup_snapshots(generation_id,job_id,budget_id,actor_id,source_revision,currency_locked,recovery_material)
      VALUES(generation,job.id,target,job.actor_id,
        COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target),0),guard,material);
    -- Every retained source row is read by this one statement snapshot.
    WITH source AS MATERIALIZED (
      SELECT entity,record_key,payload FROM eb_private.backup_source_rows WHERE source_budget_id=target
    ) INSERT INTO eb_private.backup_snapshot_rows(generation_id,ordinal,entity,record_key,payload)
      SELECT generation,row_number() OVER(ORDER BY entity,record_key),entity,record_key,payload FROM source;
    -- File writers/retirement take the same identity lock; pins also enforce confirmed state.
    INSERT INTO public.object_pins(object_id,kind,generation_id)
      SELECT id,'backup',generation FROM public.file_objects
      WHERE budget_id=target AND kind='image' AND state='confirmed' ORDER BY id;
    SELECT count(*),COALESCE(sum(byte_size),0) INTO rows_value,bytes_value FROM eb_private.backup_snapshot_rows WHERE generation_id=generation;
    SELECT count(*) INTO images_value FROM public.object_pins WHERE generation_id=generation;
    IF job.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_SNAPSHOT_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    UPDATE eb_private.backup_snapshots SET row_count=rows_value,byte_count=bytes_value,image_count=images_value,
      captured_at=date_trunc('milliseconds',clock_timestamp()) WHERE generation_id=generation;
    RETURN jsonb_build_object('state','snapshot-ready','generationId',generation,'rowCount',rows_value,'byteCount',bytes_value,'imageCount',images_value);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_SNAPSHOT_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
    RAISE;
  END;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_backup_catalog_prepare(target_job uuid,token uuid,fence_value bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE authority jsonb; snapshot eb_private.backup_snapshots%ROWTYPE; upload eb_private.backup_upload_progress%ROWTYPE;
  progress eb_private.backup_catalog_progress%ROWTYPE; pending uuid; object_id uuid; body jsonb; payload text; result jsonb;
  total_entries bigint; page_count_value bigint; first_entry bigint; first_image_ordinal bigint; entries jsonb; counts jsonb;
BEGIN
  authority:=eb_private.fn_backup_upload_authorize(target_job,token,fence_value);
  IF authority->>'state'<>'authorized' THEN RETURN authority; END IF;
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=(authority->>'generationId')::uuid;
  SELECT * INTO upload FROM eb_private.backup_upload_progress WHERE generation_id=snapshot.generation_id FOR UPDATE;
  IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF NOT FOUND OR upload.cursor_row IS NOT NULL OR upload.completed_rows<>snapshot.row_count
    OR upload.completed_bytes<>snapshot.byte_count OR upload.part_count<1
    OR EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE generation_id=snapshot.generation_id AND state='reserved') THEN
    RETURN jsonb_build_object('state','data-required'); END IF;
  total_entries:=upload.part_count+snapshot.image_count;
  IF total_entries>9007199254740991 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  page_count_value:=(total_entries+255)/256;
  BEGIN
    INSERT INTO eb_private.backup_catalog_progress(generation_id,page_count,next_position)
      VALUES(snapshot.generation_id,page_count_value,page_count_value) ON CONFLICT DO NOTHING;
    SELECT * INTO progress FROM eb_private.backup_catalog_progress WHERE generation_id=snapshot.generation_id FOR UPDATE;
    IF progress.page_count<>page_count_value THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
    IF progress.next_position IS NULL THEN
      result:=jsonb_build_object('state','catalog-complete','generationId',snapshot.generation_id,'root',progress.next_link);
    ELSE
      SELECT id INTO pending FROM eb_private.backup_catalog_objects WHERE generation_id=snapshot.generation_id AND state IN ('prepared','reserved');
      IF FOUND THEN result:=eb_private.fn_backup_catalog_reply(pending);
      ELSE
        object_id:=public.fn_uuid_v7();
        IF EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE id=object_id)
          OR EXISTS(SELECT 1 FROM public.file_objects WHERE id=object_id) THEN
          RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
        IF progress.next_position=0 THEN
          SELECT jsonb_object_agg(kind,COALESCE(found.rows,0)) INTO counts FROM unnest(ARRAY[
            'budget','budget-guard','account','category','flow','schedule','occurrence-change','history','schedule-position','transaction',
            'source-identity','bank-connection','bank-account','import-batch','bank-transaction','bank-sync-checkpoint','product-record',
            'product-pairing','product-name','package-read','receipt-batch','receipt','receipt-image','receipt-line','receipt-posting',
            'receipt-posting-line','receipt-match-dismissal','merchant-alias','product-mapping','receipt-sync-rule','receipt-sync-proposal',
            'shopping-list','shopping-item','recipe','recipe-ingredient','recipe-image','file-object','attribution','access-history'
          ]) kind LEFT JOIN (SELECT entity,count(*) AS rows FROM eb_private.backup_snapshot_rows
            WHERE generation_id=snapshot.generation_id GROUP BY entity) found ON found.entity=kind;
          body:=jsonb_build_object('format','essential-budget-hosted-v1','contentVersion',snapshot.content_version,'scope','budget',
            'generationId',snapshot.generation_id,'sourceId',snapshot.budget_id,'sourceRevision',snapshot.source_revision,
            'capturedAt',to_char(snapshot.captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'currencyLocked',snapshot.currency_locked,'key',jsonb_build_object('keyId',snapshot.recovery_material->'keyId',
              'recipient',snapshot.recovery_material->'recipient','identitySha256',snapshot.recovery_material->'identitySha256'),
            'firstPage',progress.next_link,'pageCount',progress.page_count,'dataPartCount',upload.part_count,'imageCount',snapshot.image_count,
            'rowCount',snapshot.row_count,'byteCount',snapshot.byte_count,'contents',counts);
        ELSE
          first_entry:=(progress.next_position-1)*256+1;
          SELECT min(ordinal) INTO first_image_ordinal FROM eb_private.backup_snapshot_rows
            WHERE generation_id=snapshot.generation_id AND entity='file-object';
          SELECT jsonb_agg(entry ORDER BY ordinal) INTO entries FROM (
            SELECT p.position AS ordinal,jsonb_build_object('kind','data','id',p.id,'entity',p.descriptor->'entity',
              'offset',p.descriptor->'offset','rows',p.descriptor->'rows','plaintextBytes',p.descriptor->'plaintextBytes',
              'plaintextSha256',p.descriptor->'plaintextSha256','ciphertextBytes',p.descriptor->'ciphertextBytes',
              'ciphertextSha256',p.descriptor->'ciphertextSha256') AS entry
            FROM eb_private.backup_upload_parts p WHERE p.generation_id=snapshot.generation_id AND p.state='verified'
              AND p.position BETWEEN first_entry AND first_entry+255
            UNION ALL
            SELECT upload.part_count+r.ordinal-first_image_ordinal+1,jsonb_build_object('kind','image-reference',
              'objectId',r.payload::jsonb->'id','metadata',jsonb_build_object('mimeType',r.payload::jsonb->'mime_type',
                'byteSize',(r.payload::jsonb->>'byte_size')::bigint,'sha256',r.payload::jsonb->'sha256',
                'width',r.payload::jsonb->'width','height',r.payload::jsonb->'height'))
            FROM eb_private.backup_snapshot_rows r WHERE r.generation_id=snapshot.generation_id AND r.entity='file-object'
              AND r.ordinal BETWEEN first_image_ordinal+greatest(0,first_entry-upload.part_count-1)
                AND first_image_ordinal+first_entry+254-upload.part_count
          ) ordered_entries;
          IF jsonb_array_length(entries) IS DISTINCT FROM least(256,total_entries-first_entry+1) THEN
            RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000'; END IF;
          body:=jsonb_build_object('format','essential-budget-hosted-page-v1','generationId',snapshot.generation_id,
            'id',object_id,'position',progress.next_position,'nextPage',progress.next_link,'entries',entries);
        END IF;
        payload:=body::text;
        IF octet_length(payload) NOT BETWEEN 1 AND 262144 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        INSERT INTO eb_private.backup_catalog_objects(id,generation_id,position,plaintext,plaintext_bytes,plaintext_sha256)
          VALUES(object_id,snapshot.generation_id,progress.next_position,payload,octet_length(payload),
            encode(sha256(convert_to(payload,'UTF8')),'hex'));
        result:=eb_private.fn_backup_catalog_reply(object_id);
      END IF;
    END IF;
    IF (authority->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_LEASE_LOST' USING ERRCODE='P0001'; END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost'); END IF; RAISE;
  END;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_backup_export_context(generation uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE snapshot eb_private.backup_snapshots%ROWTYPE; progress eb_private.backup_upload_progress%ROWTYPE;
  catalog eb_private.backup_catalog_progress%ROWTYPE; first_page eb_private.backup_catalog_objects%ROWTYPE;
  counts jsonb; rows_value numeric; bytes_value numeric; parts_value bigint; images_value bigint;
BEGIN
  SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE generation_id=generation;
  SELECT * INTO progress FROM eb_private.backup_upload_progress WHERE generation_id=generation;
  SELECT * INTO catalog FROM eb_private.backup_catalog_progress WHERE generation_id=generation;
  SELECT * INTO first_page FROM eb_private.backup_catalog_objects WHERE generation_id=generation AND position=1 AND state='verified';
  IF snapshot.generation_id IS NULL OR progress.generation_id IS NULL OR catalog.generation_id IS NULL OR first_page.id IS NULL
    OR progress.cursor_row IS NOT NULL OR catalog.next_position IS NOT NULL THEN RETURN NULL;END IF;
  SELECT count(*),COALESCE(sum((descriptor->>'rows')::bigint),0),COALESCE(sum((descriptor->>'plaintextBytes')::bigint),0)
    INTO parts_value,rows_value,bytes_value FROM eb_private.backup_upload_parts WHERE generation_id=generation AND state='verified';
  SELECT count(*) INTO images_value FROM public.object_pins p JOIN public.file_objects f ON f.id=p.object_id
    WHERE p.generation_id=generation AND p.kind='backup' AND f.kind='image' AND f.state='confirmed' AND f.budget_id=snapshot.budget_id;
  IF parts_value<>progress.part_count OR parts_value<1 OR rows_value<>snapshot.row_count OR bytes_value<>snapshot.byte_count
    OR rows_value<>progress.completed_rows OR bytes_value<>progress.completed_bytes OR images_value<>snapshot.image_count
    OR parts_value+images_value>9007199254740991 OR catalog.page_count<>(parts_value+images_value+255)/256 THEN RETURN NULL;END IF;
  SELECT jsonb_object_agg(kind,COALESCE(found.rows,0)) INTO counts FROM unnest(ARRAY[
    'budget','budget-guard','account','category','flow','schedule','occurrence-change','history','schedule-position','transaction',
    'source-identity','bank-connection','bank-account','import-batch','bank-transaction','bank-sync-checkpoint','product-record',
    'product-pairing','product-name','package-read','receipt-batch','receipt','receipt-image','receipt-line','receipt-posting',
    'receipt-posting-line','receipt-match-dismissal','merchant-alias','product-mapping','receipt-sync-rule','receipt-sync-proposal',
    'shopping-list','shopping-item','recipe','recipe-ingredient','recipe-image','file-object','attribution','access-history'
  ]) kind LEFT JOIN (SELECT descriptor->>'entity' AS entity,sum((descriptor->>'rows')::bigint) AS rows
    FROM eb_private.backup_upload_parts WHERE generation_id=generation AND state='verified' GROUP BY descriptor->>'entity') found ON found.entity=kind;
  RETURN jsonb_build_object('format','essential-budget-hosted-v1','contentVersion',snapshot.content_version,'scope','budget',
    'generationId',generation,'sourceId',snapshot.budget_id,'sourceRevision',snapshot.source_revision,
    'capturedAt',to_char(snapshot.captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'currencyLocked',snapshot.currency_locked,'key',jsonb_build_object('keyId',snapshot.recovery_material->'keyId',
      'recipient',snapshot.recovery_material->'recipient','identitySha256',snapshot.recovery_material->'identitySha256'),
    'firstPage',jsonb_build_object('id',first_page.id,'ciphertextBytes',first_page.ciphertext_bytes,'ciphertextSha256',first_page.ciphertext_sha256),
    'pageCount',catalog.page_count,'dataPartCount',parts_value,'imageCount',snapshot.image_count,
    'rowCount',snapshot.row_count,'byteCount',snapshot.byte_count,'contents',counts);
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_manifest_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE keys text[]; kinds text[]; field record; total numeric:=0; positive integer:=0; pages bigint; parts bigint; images bigint;
BEGIN
  keys:=ARRAY['format','contentVersion','generationId','createdAt','sourceId','key','firstPage','pageCount','partCount','imageCount','scope','contents'];
  IF value->>'scope'='budget' THEN keys:=keys||'currencyLocked'::text;
  ELSIF value->>'scope' IS DISTINCT FROM 'personal-assets' THEN RETURN false; END IF;
  IF NOT eb_private.fn_json_object_shape(value,keys)
    OR value->'format' IS DISTINCT FROM '"essential-budget-portable-v1"'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'contentVersion',1,2)
    OR NOT eb_private.fn_json_uuid_valid(value->'generationId') OR NOT eb_private.fn_json_uuid_valid(value->'sourceId')
    OR jsonb_typeof(value->'createdAt') IS DISTINCT FROM 'string'
    OR value->>'createdAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    OR to_char((value->>'createdAt')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>value->>'createdAt'
    OR NOT eb_private.fn_json_object_shape(value->'key',ARRAY['keyId','recipient','identitySha256'])
    OR NOT eb_private.fn_json_uuid_valid(value->'key'->'keyId')
    OR jsonb_typeof(value->'key'->'recipient') IS DISTINCT FROM 'string'
    OR value->'key'->>'recipient' !~ '^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$'
    OR jsonb_typeof(value->'key'->'identitySha256') IS DISTINCT FROM 'string'
    OR value->'key'->>'identitySha256' !~ '^[a-f0-9]{64}$'
    OR NOT eb_private.fn_json_object_shape(value->'firstPage',ARRAY['id','ciphertextBytes','ciphertextSha256'])
    OR NOT eb_private.fn_json_uuid_valid(value->'firstPage'->'id')
    OR NOT eb_private.fn_json_integer_valid(value->'firstPage'->'ciphertextBytes',1,4198400)
    OR jsonb_typeof(value->'firstPage'->'ciphertextSha256') IS DISTINCT FROM 'string'
    OR value->'firstPage'->>'ciphertextSha256' !~ '^[a-f0-9]{64}$'
    OR NOT eb_private.fn_json_integer_valid(value->'pageCount',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(value->'partCount',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(value->'imageCount',0,9007199254740991) THEN RETURN false; END IF;
  SELECT array_agg(key ORDER BY key) INTO kinds FROM jsonb_each(eb_private.fn_portable_row_profile()) p
    WHERE p.value->>'scope' IN ('dual',CASE WHEN fn_portable_restore_manifest_valid.value->>'scope'='budget' THEN 'budget' ELSE 'personal' END);
  IF NOT eb_private.fn_json_object_shape(value->'contents',kinds) THEN RETURN false; END IF;
  FOR field IN SELECT key,v FROM jsonb_each(value->'contents') f(key,v) LOOP
    IF NOT eb_private.fn_json_integer_valid(field.v,0,9007199254740991) THEN RETURN false; END IF;
    total:=total+(field.v#>>'{}')::numeric;
    IF (field.v#>>'{}')::numeric>0 THEN positive:=positive+1; END IF;
  END LOOP;
  IF value->>'scope'='budget' THEN
    IF value->'contents'->'budget'<>'1'::jsonb OR value->'contents'->'budget-guard'<>'1'::jsonb
      OR jsonb_typeof(value->'currencyLocked') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
  ELSIF value->'contents'->'user-settings'<>'1'::jsonb THEN RETURN false; END IF;
  pages:=(value->>'pageCount')::numeric::bigint;parts:=(value->>'partCount')::numeric::bigint;images:=(value->>'imageCount')::numeric::bigint;
  RETURN total<=9007199254740991 AND pages>=ceil(parts::numeric/256) AND pages<=parts
    AND 2+pages::numeric+parts<=9007199254740991 AND parts-images>=positive
    AND images=(value->'contents'->>'file-object')::numeric;
EXCEPTION WHEN data_exception THEN RETURN false;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_append(target uuid,kind text,at_byte bigint,encoded text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE; stream eb_private.portable_restore_streams%ROWTYPE;
  prior eb_private.portable_restore_receipts%ROWTYPE; bytes bytea; digest text; size integer; cursor_value integer:=1; boundary integer;
  prefix bytea; wire jsonb; profile jsonb; source_key_value jsonb; source uuid; ownership text; result jsonb;
BEGIN
  IF target IS NULL OR kind IS NULL OR at_byte IS NULL OR at_byte NOT BETWEEN 0 AND 9007199254740991
    OR encoded IS NULL OR octet_length(encoded) NOT BETWEEN 4 AND 87384 THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  bytes:=decode(encoded,'base64');size:=octet_length(bytes);
  IF size NOT BETWEEN 1 AND 65536 OR replace(encode(bytes,'base64'),E'\n','')<>encoded OR at_byte::numeric+size>9007199254740991 THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_portable_restore_require(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  SELECT * INTO stream FROM eb_private.portable_restore_streams WHERE stage_id=target AND entity=kind;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  digest:=encode(sha256(bytes),'hex');
  SELECT * INTO prior FROM eb_private.portable_restore_receipts WHERE stage_id=target AND entity=kind AND byte_offset=at_byte;
  IF FOUND THEN
    IF prior.byte_count<>size OR prior.sha256<>digest THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    PERFORM eb_private.fn_portable_restore_require(target);
    RETURN prior.result;
  END IF;
  IF stage.state<>'receiving' OR stream.byte_count<>at_byte THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  source:=(stage.manifest->>'sourceId')::uuid;profile:=eb_private.fn_portable_row_profile()->kind;
  WHILE cursor_value<=size LOOP
    boundary:=position(decode('0a','hex') IN substring(bytes FROM cursor_value));
    IF boundary=0 THEN
      INSERT INTO eb_private.portable_restore_fragments(stage_id,entity,byte_offset,payload)
        VALUES(target,kind,at_byte+cursor_value-1,replace(encode(substring(bytes FROM cursor_value),'base64'),E'\n',''));
      stream.pending_bytes:=stream.pending_bytes+size-cursor_value+1;
      EXIT;
    END IF;
    SELECT COALESCE(string_agg(decode(f.payload,'base64'),''::bytea ORDER BY f.byte_offset),''::bytea) INTO prefix
      FROM eb_private.portable_restore_fragments f WHERE stage_id=target AND entity=kind;
    IF octet_length(prefix)<>stream.pending_bytes THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    wire:=eb_private.fn_portable_row_validate_version(kind,stage.manifest->>'scope',convert_from(prefix||substring(bytes FROM cursor_value FOR boundary-1),'UTF8'),(stage.manifest->>'contentVersion')::integer);
    IF stage.manifest->>'scope'='budget' THEN
      IF (kind='budget' AND (wire->>'id')::uuid IS DISTINCT FROM source)
        OR (wire ? 'budget_id' AND (wire->>'budget_id')::uuid IS DISTINCT FROM source)
        OR (profile->>'scope'='dual' AND wire->'owner_user_id'<>'null'::jsonb) THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    ELSE
      FOR ownership IN SELECT jsonb_array_elements_text(profile->'ownership') LOOP
        IF (wire->>ownership)::uuid IS DISTINCT FROM source THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      END LOOP;
      IF profile->>'scope'='dual' AND wire->'budget_id'<>'null'::jsonb THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    END IF;
    stream.row_count:=stream.row_count+1;
    IF stream.row_count>(stage.manifest->'contents'->>kind)::numeric THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    SELECT jsonb_agg(wire->k.name ORDER BY k.ordinality) INTO source_key_value
      FROM jsonb_array_elements_text(profile->'key') WITH ORDINALITY AS k(name,ordinality);
    INSERT INTO eb_private.portable_restore_rows(stage_id,entity,ordinal,source_key,payload)
      VALUES(target,kind,stream.row_count,source_key_value,wire);
    DELETE FROM eb_private.portable_restore_fragments WHERE stage_id=target AND entity=kind;
    stream.pending_bytes:=0;cursor_value:=cursor_value+boundary;
  END LOOP;
  UPDATE eb_private.portable_restore_streams SET byte_count=at_byte+size,row_count=stream.row_count,pending_bytes=stream.pending_bytes
    WHERE stage_id=target AND entity=kind;
  result:=jsonb_build_object('stageId',target,'entity',kind,'nextOffset',at_byte+size,'rows',stream.row_count,'pendingBytes',stream.pending_bytes);
  INSERT INTO eb_private.portable_restore_receipts(stage_id,entity,byte_offset,byte_count,sha256,result) VALUES(target,kind,at_byte,size,digest,result);
  PERFORM eb_private.fn_portable_restore_require(target);
  UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=target;
  PERFORM eb_private.fn_portable_restore_require(target);
  -- The extension cannot replace evidence that the original processing lease held.
  IF stage.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN result;
EXCEPTION WHEN data_exception OR check_violation OR not_null_violation OR unique_violation THEN
  IF SQLERRM='EB_DUPLICATE_REQUEST_MISMATCH' THEN RAISE; END IF;
  RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_project_budget_row(target uuid,kind text,original_key jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; selected_id uuid; actor uuid; source_budget uuid; destination_budget uuid;
  definition jsonb; source jsonb; result jsonb; field record; reference jsonb; candidate uuid;
  destination uuid; matches bigint; resolved boolean; alternative text; snapshot jsonb; component record;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT actor_id,(manifest->>'sourceId')::uuid INTO actor,source_budget FROM eb_private.portable_restore_sessions
    WHERE id=target AND manifest->>'scope'='budget';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  definition:=eb_private.fn_portable_row_profile()->kind;
  IF definition IS NULL OR definition->>'scope' NOT IN ('budget','dual') OR original_key IS NULL THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  SELECT payload INTO source FROM eb_private.portable_restore_rows WHERE stage_id=target AND entity=kind AND source_key=original_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  SELECT destination_id INTO destination_budget FROM eb_private.portable_restore_rows
    WHERE stage_id=target AND entity='budget' AND source_key=jsonb_build_array(source_budget);
  IF destination_budget IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  result:=source;
  -- Keep authenticated source rows unchanged; only the destination projection
  -- supplies the state absent from version 1. No grants are reconstructed.
  IF kind='budget' AND (SELECT manifest->>'contentVersion' FROM eb_private.portable_restore_sessions WHERE id=target)='1' THEN
    result:=result||'{"sharing_mode":"personal"}'::jsonb;
  END IF;
  FOR field IN SELECT key AS name,value#>>'{}' AS type FROM jsonb_each(definition->'columns') WHERE value#>>'{}' IN ('uuid','uuid?') LOOP
    IF source->>field.name IS NULL THEN CONTINUE; END IF;
    destination:=NULL;
    IF kind='attribution' AND field.name IN ('source_budget_id','source_actor_id') THEN CONTINUE;
    ELSIF field.name='id' AND definition->'key'='["id"]'::jsonb THEN
      destination:=(eb_private.fn_portable_restore_key(target,kind,original_key)->>0)::uuid;
    ELSIF definition->'ownership' ? field.name THEN destination:=actor;
    ELSIF definition->'attribution' ? field.name THEN
      alternative:=CASE WHEN field.name IN ('actor_id','subject_id') THEN left(field.name,-3) ELSE field.name END||'_attribution_id';
      IF NOT definition->'columns' ? alternative THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      result:=jsonb_set(result,ARRAY[field.name],'null'::jsonb);
      result:=jsonb_set(result,ARRAY[alternative],to_jsonb(eb_private.fn_portable_restore_actor_key(target,(source->>field.name)::uuid)));
      CONTINUE;
    ELSIF field.name='budget_id' THEN
      IF source->>field.name<>source_budget::text THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      destination:=destination_budget;
    ELSIF kind='occurrence-change' AND field.name='flow_id' THEN
      destination:=(eb_private.fn_portable_restore_key(target,'flow',jsonb_build_array(source->field.name))->>0)::uuid;
    ELSIF kind='receipt-posting-line' AND field.name='receipt_id' THEN
      destination:=(eb_private.fn_portable_restore_key(target,'receipt',jsonb_build_array(source->field.name))->>0)::uuid;
    ELSIF field.name='schedule_id' AND kind IN ('history','transaction','receipt','receipt-posting') THEN
      destination:=eb_private.fn_portable_restore_history_key(target,'schedule',(source->>field.name)::uuid);
    ELSE
      resolved:=false;
      FOR reference IN SELECT value FROM jsonb_array_elements(eb_private.fn_portable_reference_profile())
        WHERE value->>'source'=kind AND value->>'mode'='retained'
          AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(value->'sourceColumns') WITH ORDINALITY c(name,position)
            WHERE c.name=field.name AND value->'targetColumns'->>(c.position::integer-1)='id') LOOP
        IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(reference->'sourceColumns') c(name) WHERE source->>c.name IS NULL) THEN CONTINUE;END IF;
        SELECT count(*),(array_agg(r.destination_id))[1] INTO matches,candidate FROM eb_private.portable_restore_rows r
          WHERE r.stage_id=ANY(chosen) AND r.entity=reference->>'target'
            AND r.source_key=jsonb_build_array(source->field.name)
            AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(reference->'targetColumns') WITH ORDINALITY c(name,position)
              WHERE r.payload->>c.name IS DISTINCT FROM source->>(reference->'sourceColumns'->>(c.position::integer-1)));
        IF matches<>1 OR candidate IS NULL OR (resolved AND destination<>candidate) THEN
          RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503'; END IF;
        destination:=candidate;resolved:=true;
      END LOOP;
      IF NOT resolved THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    END IF;
    IF destination IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    result:=jsonb_set(result,ARRAY[field.name],to_jsonb(destination));
  END LOOP;
  IF kind='import-batch' AND NOT eb_private.fn_bank_import_options_valid((source->>'options')::jsonb,source->>'source_kind',source->>'source_format') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF kind='shopping-item' AND source->>'closeout_snapshot' IS NOT NULL
    AND NOT eb_private.fn_shopping_closeout_snapshot_valid((source->>'closeout_snapshot')::jsonb) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF kind='receipt-sync-proposal' THEN
    snapshot:=(source->>'proposal')::jsonb;
    IF NOT eb_private.fn_receipt_proposal_valid(snapshot,(source->>'schema_version')::bigint) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    FOR component IN SELECT r.value FROM eb_private.fn_receipt_proposal_references(snapshot,(source->>'schema_version')::bigint) r(value) LOOP
      snapshot:=jsonb_set(snapshot,ARRAY(SELECT jsonb_array_elements_text(component.value->'path')),
        to_jsonb(eb_private.fn_portable_restore_history_key(target,component.value->>'entity',(component.value->>'sourceId')::uuid)));
    END LOOP;
    IF NOT eb_private.fn_receipt_proposal_valid(snapshot,(source->>'schema_version')::bigint) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=jsonb_set(result,'{proposal}',to_jsonb(snapshot::text));
  ELSIF kind='history' THEN
    FOR component IN SELECT * FROM (VALUES
      ('account_snapshot','account'),('transfer_snapshot','account'),('category_snapshot','category'),('schedule_snapshot','schedule')) c(name,entity) LOOP
      IF source->>component.name IS NULL THEN CONTINUE;END IF;
      snapshot:=(source->>component.name)::jsonb;
      IF NOT eb_private.fn_history_snapshot_valid(snapshot,component.entity) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      snapshot:=jsonb_set(snapshot,'{id}',to_jsonb(eb_private.fn_portable_restore_history_key(target,component.entity,(snapshot->>'id')::uuid)));
      IF component.entity='category' AND snapshot->'parent'<>'null'::jsonb THEN
        snapshot:=jsonb_set(snapshot,'{parent,id}',to_jsonb(eb_private.fn_portable_restore_history_key(target,'category',(snapshot->'parent'->>'id')::uuid)));
      ELSIF component.entity='schedule' THEN
        snapshot:=jsonb_set(snapshot,'{flowId}',to_jsonb(eb_private.fn_portable_restore_history_key(target,'flow',(snapshot->>'flowId')::uuid)));
      END IF;
      IF NOT eb_private.fn_history_snapshot_valid(snapshot,component.entity) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      result:=jsonb_set(result,ARRAY[component.name],to_jsonb(snapshot::text));
    END LOOP;
  ELSIF kind='occurrence-change' THEN
    snapshot:=eb_private.fn_occurrence_overrides((source->>'patch')::jsonb);
    FOR component IN SELECT * FROM (VALUES ('accountId','account'),('categoryId','category'),('transferToAccountId','account')) c(name,entity) LOOP
      IF snapshot->>component.name IS NULL THEN CONTINUE;END IF;
      snapshot:=jsonb_set(snapshot,ARRAY[component.name],eb_private.fn_portable_restore_key(target,component.entity,jsonb_build_array(snapshot->component.name))->0);
    END LOOP;
    result:=jsonb_set(result,'{patch}',to_jsonb(snapshot::text));
  ELSIF kind='bank-connection' THEN
    result:=jsonb_set(result,'{state}',to_jsonb(CASE WHEN source->>'owner_user_id' IS NULL OR source->>'state'='disabled' THEN 'disabled'::text ELSE 'needs-auth'::text END));
  END IF;
  -- Source jobs are not restored. Retain data for a fresh explicit operation.
  IF kind='import-batch' AND source->>'state'='committing' THEN result:=jsonb_set(result,'{state}','"review"');
  ELSIF kind='receipt-batch' AND source->>'state'='running' THEN result:=jsonb_set(result,'{state}','"pending"');END IF;
  PERFORM eb_private.fn_portable_row_validate(kind,'budget',result::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

-- Preserve progress of already projected version-1 sessions across this upgrade.
-- Source payloads, stream offsets and exact byte receipts remain untouched.
UPDATE eb_private.portable_restore_rows r SET projected_payload=r.projected_payload||'{"sharing_mode":"personal"}'::jsonb
  FROM eb_private.portable_restore_sessions s
  WHERE r.stage_id=s.id AND s.manifest->>'contentVersion'='1' AND r.entity='budget'
    AND r.projected_payload IS NOT NULL;


-- Validate original source fields against their captured wire version. New table
-- defaults apply only to the disposable constraint check, never source payloads.
CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_native_rows(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE stage eb_private.portable_restore_sessions%ROWTYPE; stream record; profile jsonb;
  temporary_name text; columns text; projection text; unchanged text; inserted bigint; total public.nonnegative_integer:=0; entities integer:=0;
BEGIN
  PERFORM eb_private.fn_portable_restore_require(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  IF stage.state<>'rows-ready' THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  FOR stream IN SELECT entity,row_count FROM eb_private.portable_restore_streams WHERE stage_id=target ORDER BY entity LOOP
    profile:=eb_private.fn_portable_row_profile_version((stage.manifest->>'contentVersion')::integer)->stream.entity;
    IF profile IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    temporary_name:='portable_check_'||replace(public.fn_uuid_v7()::text,'-','');
    EXECUTE format('CREATE TEMP TABLE pg_temp.%I (LIKE %I.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING INDEXES) ON COMMIT DROP',
      temporary_name,profile->>'schema',profile->>'table');
    -- Direct JSONB casts preserve JSON null as a value, distinct from SQL NULL.
    -- They also preserve nested numeric precision without a JavaScript conversion.
    SELECT string_agg(format('%I',key),',' ORDER BY key),
      string_agg(CASE WHEN value#>>'{}' IN ('jsonb','jsonb?') THEN format('(s.payload->>%L)::jsonb',key)
        ELSE format('r.%I',key) END,',' ORDER BY key),
      string_agg(CASE rtrim(value#>>'{}','?')
        WHEN 'jsonb' THEN 'true'
        WHEN 'numeric' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::numeric',key,key)
        WHEN 'int8' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::bigint',key,key)
        WHEN 'timestamptz' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::timestamptz',key,key)
        WHEN 'date' THEN format('r.%I IS NOT DISTINCT FROM (s.payload->>%L)::date',key,key)
        ELSE format('COALESCE(to_jsonb(r.%I),''null''::jsonb) IS NOT DISTINCT FROM s.payload->%L',key,key)
        END,' AND ' ORDER BY key) INTO columns,projection,unchanged FROM jsonb_each(profile->'columns');
    -- A ready source necessarily had a credential, which portable data excludes.
    -- A non-secret sentinel exists only in this disposable native check. It never
    -- enters source staging, a mapping, a live connection or an outbound request.
    IF stream.entity='bank-connection' THEN
      columns:=columns||',secret_ref';
      projection:=projection||',CASE WHEN r.state=''ready'' THEN ''00000000-0000-0000-0000-000000000000''::uuid ELSE NULL END';
    END IF;
    -- Typmods can round before CHECK/domain evaluation. Reject any value-changing
    -- conversion; the exact expected row count makes filtering an atomic refusal.
    EXECUTE format('INSERT INTO pg_temp.%I (%s) SELECT %s FROM eb_private.portable_restore_rows s
      CROSS JOIN LATERAL jsonb_populate_record(NULL::%I.%I,s.payload) r WHERE s.stage_id=$1 AND s.entity=$2 AND %s',
      temporary_name,columns,projection,profile->>'schema',profile->>'table',unchanged) USING target,stream.entity;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    IF inserted<>stream.row_count THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    total:=total+inserted;entities:=entities+1;
    EXECUTE format('DROP TABLE pg_temp.%I',temporary_name);
    PERFORM eb_private.fn_portable_restore_require(target);
  END LOOP;
  RETURN jsonb_build_object('stageId',target,'rows',total,'entities',entities);
EXCEPTION WHEN data_exception OR integrity_constraint_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;
