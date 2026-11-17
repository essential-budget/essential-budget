import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";

export const provisioningVaultPreflight =
  "SELECT eb_private.fn_secret_logging_safe() AS logging_safe";
export const provisioningVaultApply =
  "SELECT pg_catalog.current_setting('eb_setup.vault_configured')::boolean AS configured FROM eb_setup.apply_migrations($1::text,$2::jsonb)";

/** Initial configuration or exact readback only; a working or conflicting configuration is never replaced. */
export const provisioningVaultCommit =
  migrationTransactionPreparation +
  `
SELECT pg_catalog.set_config('eb_setup.vault_request',$1::text,true);
DO $vault_setup$
DECLARE request jsonb:=pg_catalog.current_setting('eb_setup.vault_request')::jsonb;
  expected jsonb:=request->'origin'; current_origin eb_setup.origin%ROWTYPE;
  history jsonb; installation jsonb; configuration eb_private.hosted_dispatch%ROWTYPE;
  existing_owner uuid; stored_secret text;
BEGIN
  PERFORM pg_catalog.set_config('eb_setup.vault_configured','false',true);
  IF NOT eb_private.fn_secret_logging_safe() THEN
    RAISE EXCEPTION 'EB_SECRET_LOGGING_UNSAFE';
  END IF;
  SELECT * INTO STRICT current_origin FROM eb_setup.origin WHERE singleton FOR UPDATE;
  IF current_origin.format<>1
    OR current_origin.origin_id::text IS DISTINCT FROM expected->>'originId'
    OR pg_catalog.date_trunc('milliseconds',current_origin.created_at) IS DISTINCT FROM (expected->>'createdAt')::timestamptz
    OR current_origin.intent IS NULL OR current_origin.project IS NULL
    OR current_origin.intent IS DISTINCT FROM expected->'intent'
    OR current_origin.project IS DISTINCT FROM expected->'project' THEN
    RAISE EXCEPTION 'EB_PROVISIONING_ORIGIN_MISMATCH';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('singleton',i.singleton,'mode',i.mode)),'[]'::jsonb)
    INTO installation FROM eb_private.installation i;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.id,'ordinal',m.ordinal,'scope',m.scope,'checksum',m.checksum) ORDER BY m.ordinal),'[]'::jsonb)
    INTO history FROM eb_private.schema_migrations m;
  IF installation IS DISTINCT FROM '[{"singleton":true,"mode":"hosted"}]'::jsonb
    OR history IS DISTINCT FROM request->'ledger' THEN
    RAISE EXCEPTION 'EB_PROVISIONING_LEDGER_MISMATCH';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('essential-budget:hosted-dispatch',0));
  SELECT * INTO configuration FROM eb_private.hosted_dispatch WHERE singleton FOR UPDATE;
  IF FOUND THEN
    SELECT decrypted_secret INTO stored_secret FROM vault.decrypted_secrets WHERE id=configuration.vault_id;
    IF configuration.project_reference IS DISTINCT FROM expected->'project'->>'reference'
      OR configuration.publishable_key IS DISTINCT FROM request->'keys'->>'publishableKey'
      OR stored_secret IS NULL OR stored_secret IS DISTINCT FROM request->'keys'->>'secretKey' THEN
      RETURN;
    END IF;
  ELSE
    SELECT first_owner_id INTO STRICT existing_owner FROM eb_private.identity_state WHERE singleton FOR UPDATE;
    IF existing_owner IS NOT NULL THEN RETURN; END IF;
    PERFORM eb_private.fn_hosted_dispatch_configure(expected->'project'->>'reference',
      request->'keys'->>'publishableKey',request->'keys'->>'secretKey');
    IF NOT EXISTS(SELECT 1 FROM eb_private.hosted_dispatch d JOIN vault.decrypted_secrets v ON v.id=d.vault_id
      WHERE d.singleton AND d.project_reference=expected->'project'->>'reference'
      AND d.publishable_key=request->'keys'->>'publishableKey'
      AND v.decrypted_secret=request->'keys'->>'secretKey' AND NOT d.enabled AND d.cron_job_id IS NULL) THEN
      RAISE EXCEPTION 'EB_PROVISIONING_VAULT_UNCONFIRMED';
    END IF;
  END IF;
  PERFORM pg_catalog.set_config('eb_setup.vault_configured','true',true);
END $vault_setup$;
`;
