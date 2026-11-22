/** Runs after the shared transaction lock and before any application DDL. Claim values stay bound data. */
export const provisioningMigrationGuard = `SELECT pg_catalog.set_config('eb_setup.migration_claim', $1::text, true);
DO $origin$
DECLARE expected jsonb := pg_catalog.current_setting('eb_setup.migration_claim')::jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM eb_setup.origin
    WHERE singleton AND format=1
    AND origin_id::text = expected->>'originId'
    AND pg_catalog.date_trunc('milliseconds', created_at) = (expected->>'createdAt')::timestamptz
    AND intent IS NOT NULL AND project IS NOT NULL
    AND intent = expected->'intent' AND project = expected->'project'
    FOR UPDATE
  ) THEN RAISE EXCEPTION 'EB_PROVISIONING_ORIGIN_MISMATCH'; END IF;
END $origin$;
`;

export const provisioningMigrationApply =
  "SELECT true AS committed FROM eb_setup.apply_migrations($1::text, $2::jsonb)";
