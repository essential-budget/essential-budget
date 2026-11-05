-- One private serializer query serves coherent capture and pre-admission estimates.
-- No application or service principal can read the view directly.
CREATE VIEW eb_private.backup_source_rows WITH (security_invoker=true) AS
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
SELECT r.id AS source_budget_id,'budget'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'name',r.name,'currency',r.currency,'receipts_first',r.receipts_first,'share_details_visible_to_all',r.share_details_visible_to_all,'is_ai_generated',r.is_ai_generated,'theme_id',r.theme_id,'icon_set_id',r.icon_set_id,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.budgets r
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
REVOKE ALL ON eb_private.backup_source_rows FROM PUBLIC,anon,authenticated,service_role;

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
        '44cbb30f842b62fa7c8f31812a141bc541aa9cabd1804aea9f42bf805b4b63d3',encode(sha256(convert_to(material->>'recipient','UTF8')),'hex'));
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

-- Operational estimate, not a provider plan quota or an allocation guarantee.
-- Four payload copies cover staging, WAL and sort work; per-row allowance covers
-- tuples, indexes, pins and receipts. Keep 64 MiB for database/background work.
CREATE FUNCTION eb_private.fn_backup_capacity_required(target_budget uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE needed numeric;
BEGIN
  IF NOT eb_private.fn_backup_snapshot_schema_valid() THEN RAISE EXCEPTION 'EB_SNAPSHOT_SCHEMA_CHANGED' USING ERRCODE='55000';END IF;
  SELECT 67108864::numeric+COALESCE(sum(octet_length(payload)::numeric*4+2048),0)
    INTO needed FROM eb_private.backup_source_rows WHERE source_budget_id=target_budget;
  IF needed>9007199254740991 THEN RAISE EXCEPTION 'EB_BACKUP_CAPACITY_OVERFLOW' USING ERRCODE='22003';END IF;
  RETURN needed::bigint;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_capacity_required(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_job_settle(target_job_id uuid, claim_token uuid,
  claim_fence bigint, next_state text, failure_code text, expired boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; stamp timestamptz:=clock_timestamp(); outcome_value text;
BEGIN
  IF next_state IS NULL OR next_state NOT IN ('succeeded','failed','cancelled','retry-wait','uncertain')
    OR (failure_code IS NOT NULL AND failure_code NOT IN ('denied','cancelled','conflict','retry_later','unexpected','invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input','backup_storage','backup_capacity_unavailable'))
    OR expired IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target_job_id FOR UPDATE;
  stamp:=clock_timestamp();
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM claim_token
    OR job.fence IS DISTINCT FROM claim_fence
    OR (expired AND job.lease_expires_at>stamp) OR (NOT expired AND job.lease_expires_at<=stamp) THEN RETURN false; END IF;
  IF failure_code IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input') AND job.kind NOT IN ('backup.generate','backup.restore') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF failure_code IN ('backup_storage','backup_capacity_unavailable') AND job.kind<>'backup.generate' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF next_state='retry-wait' AND job.attempts>=job.max_attempts THEN next_state:='failed'; END IF;
  outcome_value:=CASE next_state WHEN 'succeeded' THEN 'succeeded' WHEN 'cancelled' THEN 'cancelled'
    WHEN 'retry-wait' THEN 'retryable-error' WHEN 'uncertain' THEN 'uncertain' ELSE 'permanent-error' END;
  UPDATE public.job_attempts SET outcome=outcome_value,error_code=failure_code,finished_at=stamp
    WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000'; END IF;
  UPDATE public.jobs SET state=next_state,error_code=failure_code,
    lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,
    next_run_at=CASE WHEN next_state='retry-wait' THEN stamp+make_interval(secs=>
      LEAST(300,2^LEAST(job.attempts,8)::integer)*(0.75+random()*0.5)) ELSE next_run_at END,
    cancel_requested_at=CASE WHEN next_state='cancelled' THEN COALESCE(cancel_requested_at,stamp) ELSE cancel_requested_at END,
    finished_at=CASE WHEN next_state IN ('succeeded','failed','cancelled') THEN stamp ELSE NULL END,
    version=version+1,updated_at=date_trunc('milliseconds',stamp)
    WHERE id=job.id AND state='running' AND lease_token=claim_token AND fence=claim_fence;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_job_json(target_job_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('id',j.id,'scope',jsonb_build_object('kind',j.scope_kind,'id',j.scope_id),
    'kind',j.kind,'state',j.state,'attempts',j.attempts,'maxAttempts',j.max_attempts,
    'nextRunAt',to_char(j.next_run_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'progressDone',j.progress_done,'progressTotal',j.progress_total,
    'cancelRequestedAt',to_char(j.cancel_requested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'finishedAt',to_char(j.finished_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'createdAt',to_char(j.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(j.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'version',j.version,
    'error',CASE WHEN j.error_code IS NULL THEN NULL ELSE jsonb_build_object(
      'code',CASE WHEN j.error_code='conflict' THEN 'version_conflict' WHEN j.error_code IN ('denied','cancelled','retry_later') THEN j.error_code WHEN j.kind='backup.generate' AND j.error_code IN ('backup_storage','backup_capacity_unavailable') THEN j.error_code WHEN j.kind IN ('backup.generate','backup.restore') AND j.error_code IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input') THEN j.error_code ELSE 'capability_unavailable' END,
      'parameters','{}'::jsonb,'retryable',j.error_code='retry_later') END)
  FROM public.jobs j WHERE j.id=target_job_id;
$function$;

CREATE OR REPLACE FUNCTION public.fn_backup_job(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; token uuid; fence_value bigint; operation text; failure_code text; disposition text;
  job public.jobs%ROWTYPE; snapshot eb_private.backup_snapshots%ROWTYPE; deadline timestamptz;
  stamp timestamptz; completed bigint; capacity jsonb; required_bytes bigint; phase text; result jsonb; settled boolean;
BEGIN
  operation:=request->>'operation';
  IF operation NOT IN ('next','start','fail') OR operation IS NULL
    OR NOT eb_private.fn_json_object_shape(request,CASE operation WHEN 'next' THEN ARRAY['operation','jobId','claimToken','claimFence']
      WHEN 'start' THEN ARRAY['operation','jobId','claimToken','claimFence','capacity']
      ELSE ARRAY['operation','jobId','claimToken','claimFence','errorCode'] END)
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF operation='fail' AND (jsonb_typeof(request->'errorCode') IS DISTINCT FROM 'string'
    OR request->>'errorCode' NOT IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input','backup_storage','backup_capacity_unavailable')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF operation='start' THEN
    capacity:=request->'capacity';
    IF NOT eb_private.fn_json_object_shape(capacity,ARRAY['availableBytes','totalBytes','sampledAt'])
      OR NOT eb_private.fn_json_integer_valid(capacity->'availableBytes',0,9007199254740991)
      OR NOT eb_private.fn_json_integer_valid(capacity->'totalBytes',1,9007199254740991)
      OR NOT eb_private.fn_json_integer_valid(capacity->'sampledAt',1,9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF (capacity->>'availableBytes')::numeric>(capacity->>'totalBytes')::numeric THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  target:=(request->>'jobId')::uuid;token:=(request->>'claimToken')::uuid;fence_value:=(request->>'claimFence')::numeric::bigint;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token OR job.fence<>fence_value OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost','jobId',target);END IF;
  IF job.kind<>'backup.generate' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.job_attempts WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started') THEN
    RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000';END IF;
  deadline:=job.lease_expires_at;
  BEGIN
    disposition:=eb_private.fn_registered_job_preflight(target);
    stamp:=clock_timestamp();
    UPDATE public.jobs SET heartbeat_at=stamp,lease_expires_at=stamp+interval '30 seconds' WHERE id=target;
    IF disposition='ready' AND operation='fail' THEN disposition:='failed';failure_code:=request->>'errorCode';END IF;
    IF disposition='ready' THEN
      SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE job_id=target;
      IF NOT FOUND THEN
        IF eb_private.fn_recovery_key_json(job.scope_id) IS NULL THEN
          disposition:='failed';failure_code:='recovery_required';
        ELSIF operation='next' THEN
          phase:='capacity';
        ELSIF (capacity->>'sampledAt')::numeric<extract(epoch FROM clock_timestamp())*1000-120000
          OR (capacity->>'sampledAt')::numeric>extract(epoch FROM clock_timestamp())*1000+10000
          OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='eb-backups' AND NOT public
            AND file_size_limit>=4195512
            AND (allowed_mime_types IS NULL OR 'application/octet-stream'=ANY(allowed_mime_types))) THEN
          disposition:='failed';failure_code:='backup_capacity_unavailable';
        ELSE
          required_bytes:=eb_private.fn_backup_capacity_required(job.scope_id);
          IF (capacity->>'availableBytes')::numeric<required_bytes THEN
            disposition:='failed';failure_code:='backup_storage';
          END IF;
        END IF;
        IF disposition='ready' AND phase IS DISTINCT FROM 'capacity' THEN
        result:=eb_private.fn_backup_snapshot_capture(target,token,fence_value);
        CASE result->>'state'
          WHEN 'snapshot-ready' THEN NULL;
          WHEN 'recovery-required' THEN disposition:='failed';failure_code:='recovery_required';
          WHEN 'dependency-required' THEN disposition:='failed';failure_code:='dependency_conflict';
          WHEN 'cancelled' THEN disposition:='cancelled';
          WHEN 'denied' THEN disposition:='denied';
          WHEN 'lease-lost' THEN disposition:='lease-lost';
          ELSE disposition:='failed';failure_code:='unexpected';
        END CASE;
        IF disposition='ready' THEN SELECT * INTO STRICT snapshot FROM eb_private.backup_snapshots WHERE job_id=target;END IF;
        END IF;
      END IF;
      IF disposition='ready' AND phase IS DISTINCT FROM 'capacity' THEN
        IF NOT EXISTS(SELECT 1 FROM public.backup_generations WHERE id=snapshot.generation_id AND state='pending') THEN
          disposition:='failed';failure_code:='unexpected';
        ELSIF NOT EXISTS(SELECT 1 FROM eb_private.backup_upload_progress WHERE generation_id=snapshot.generation_id AND cursor_row IS NULL AND completed_rows=snapshot.row_count AND completed_bytes=snapshot.byte_count) THEN phase:='data';
        ELSIF NOT EXISTS(SELECT 1 FROM eb_private.backup_catalog_progress WHERE generation_id=snapshot.generation_id AND next_position IS NULL) THEN phase:='catalog';
        ELSIF NOT EXISTS(SELECT 1 FROM eb_private.backup_image_progress WHERE generation_id=snapshot.generation_id AND verified_count=snapshot.image_count) THEN phase:='image';
        ELSE
          result:=eb_private.fn_backup_publish(target,token,fence_value);
          CASE result->>'state'
            WHEN 'generation-published' THEN disposition:='complete';
            WHEN 'generation-superseded' THEN disposition:='superseded';
            WHEN 'cancelled' THEN disposition:='cancelled';
            WHEN 'denied' THEN disposition:='denied';
            WHEN 'lease-lost' THEN disposition:='lease-lost';
            ELSE disposition:='failed';failure_code:='unexpected';
          END CASE;
        END IF;
      END IF;
    END IF;
    completed:=eb_private.fn_backup_job_progress(target);
    IF completed<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
    IF completed>job.progress_done THEN
      UPDATE public.jobs SET progress_done=completed,version=version+1,updated_at=date_trunc('milliseconds',clock_timestamp()) WHERE id=target;
    END IF;
    IF disposition='ready' AND phase='capacity' THEN
      result:=jsonb_build_object('state','backup-capacity','jobId',target);
    ELSIF disposition='ready' THEN
      result:=jsonb_build_object('state','backup-work','jobId',target,'generationId',snapshot.generation_id,'phase',phase,'progressDone',completed);
    ELSIF disposition='lease-lost' THEN result:=jsonb_build_object('state','lease-lost','jobId',target);
    ELSE
      IF disposition='complete' THEN
        UPDATE public.jobs SET progress_total=completed WHERE id=target;
        settled:=eb_private.fn_job_settle(target,token,fence_value,'succeeded',NULL,false);
      ELSIF disposition IN ('cancelled','superseded') THEN
        settled:=eb_private.fn_job_settle(target,token,fence_value,'cancelled',CASE disposition WHEN 'cancelled' THEN 'cancelled' ELSE 'conflict' END,false);
      ELSE
        failure_code:=CASE disposition WHEN 'denied' THEN 'denied' WHEN 'invalid' THEN 'unexpected' ELSE COALESCE(failure_code,'unexpected') END;
        settled:=eb_private.fn_job_settle(target,token,fence_value,'failed',failure_code,false);
      END IF;
      IF settled AND disposition='complete' THEN
        SELECT * INTO STRICT snapshot FROM eb_private.backup_snapshots WHERE job_id=target;
        result:=jsonb_build_object('state','complete','jobId',target,'generationId',snapshot.generation_id,'progressDone',completed);
      ELSE
      result:=jsonb_build_object('state',CASE WHEN NOT settled THEN 'lease-lost' WHEN disposition='superseded' THEN 'cancelled' WHEN disposition='invalid' THEN 'failed' ELSE disposition END,'jobId',target);
      END IF;
    END IF;
    -- Even heartbeat refresh and final settlement cannot revive the original expired lease.
    IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_JOB_LATE' USING ERRCODE='P0001';END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_JOB_LATE' THEN RETURN jsonb_build_object('state','lease-lost','jobId',target);END IF;RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_job(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_job(jsonb) TO service_role;
