/** Build-owned project initializer; no caller input is embedded in SQL. */
export const provisioningOriginInitializer = `BEGIN;
CREATE SCHEMA eb_setup;
REVOKE ALL ON SCHEMA eb_setup FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE eb_setup.origin (
singleton boolean PRIMARY KEY CHECK(singleton),
format smallint NOT NULL DEFAULT 1 CHECK(format=1),
origin_id uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
intent jsonb, project jsonb,stage jsonb,
CHECK((intent IS NULL AND project IS NULL) OR
(intent IS NOT NULL AND project IS NOT NULL AND
pg_catalog.jsonb_typeof(intent)='object' AND pg_catalog.jsonb_typeof(project)='object'))
);
REVOKE ALL ON eb_setup.origin FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO eb_setup.origin(singleton) VALUES(true);
CREATE FUNCTION eb_setup.apply_migrations(q text,b jsonb)RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET standard_conforming_strings=on AS $$BEGIN EXECUTE q USING b;END$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA eb_setup FROM PUBLIC,anon,authenticated,service_role;
COMMIT;`;

export const provisioningOriginRead = `SELECT format, origin_id, created_at, intent, project
FROM eb_setup.origin WHERE singleton`;

/** Same migration lock and exact original nonce/claim bind every replay to one remote run. */
export const provisioningOriginClaim = `UPDATE eb_setup.origin AS origin
SET intent=$2::jsonb, project=$3::jsonb
FROM (SELECT pg_catalog.pg_advisory_xact_lock(736298104171::bigint)) AS fence
WHERE origin.singleton AND origin.format=1 AND origin.origin_id=$1::uuid
AND (origin.intent IS NULL OR (origin.intent=$2::jsonb AND origin.project=$3::jsonb))
RETURNING origin.format, origin.origin_id, origin.created_at, origin.intent, origin.project`;
