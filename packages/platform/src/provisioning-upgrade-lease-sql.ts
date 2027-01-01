import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";

export const provisioningUpgradeLeaseApply =
  "SELECT pg_catalog.current_setting('eb_setup.upgrade_lease_result')::jsonb AS lease FROM eb_setup.apply_migrations($1::text,$2::jsonb)";

// Each operation runs inside the existing private invoker bridge after the migration lock, the
// same order an upgrade step takes before calling the fence, so the two never deadlock. The
// request carries only the holder and epoch; the lease function owns every rule and the clock.
function operation(call: string) {
  return (
    migrationTransactionPreparation +
    `
SELECT pg_catalog.set_config('eb_setup.upgrade_lease_request',$1::text,true);
DO $upgrade_lease$
DECLARE request jsonb:=pg_catalog.current_setting('eb_setup.upgrade_lease_request')::jsonb;
BEGIN
  PERFORM pg_catalog.set_config('eb_setup.upgrade_lease_result',${call}::text,true);
END $upgrade_lease$;
`
  );
}

export const provisioningUpgradeLeaseAcquire = operation(
  "eb_private.fn_acquire_upgrade_lease((request->>'holder')::uuid)",
);
export const provisioningUpgradeLeaseRenew = operation(
  "eb_private.fn_renew_upgrade_lease((request->>'holder')::uuid,(request->>'epoch')::bigint)",
);
export const provisioningUpgradeLeaseRelease = operation(
  "eb_private.fn_release_upgrade_lease((request->>'holder')::uuid,(request->>'epoch')::bigint)",
);

// The table may be absent, so it is read through query_to_xml, whose fixed text is planned only
// when to_regclass found it. The inner query is an aggregate, so it always returns one row. Status
// comes from the database clock; the holder is never read back.
const leaseRows = `SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(''status'',CASE WHEN l.holder IS NULL THEN ''free'' WHEN l.expires_at>pg_catalog.clock_timestamp() THEN ''held'' ELSE ''expired'' END,''epoch'',l.epoch,''expiresAt'',l.expires_at)) AS v FROM eb_private.upgrade_lease l`;

export const provisioningUpgradeLeaseRead = `SELECT pg_catalog.jsonb_build_object(
'exists', pg_catalog.to_regclass('eb_private.upgrade_lease') IS NOT NULL,
'rows', CASE WHEN pg_catalog.to_regclass('eb_private.upgrade_lease') IS NULL THEN NULL
  ELSE COALESCE((pg_catalog.xpath('/row/v/text()', pg_catalog.query_to_xml('${leaseRows}', false, true, '')))[1]::text::jsonb, '[]'::jsonb) END
) AS lease`;
