# Hosted backup capacity observations

The server can read current database-volume capacity through the project's
supported Metrics API using its existing secret key. No Management API token,
separate cloud service or browser-held privileged credential is needed for this
operation. Supabase documents the secret-key Basic authentication contract and
minute refresh cadence in its [metrics setup](https://supabase.com/docs/guides/observability/metrics/vendor-agnostic)
and [collector guide](https://supabase.com/docs/guides/observability/metrics/grafana-self-hosted).

`packages/platform/src/server/hosted-capacity.ts` owns the observation. Its shared
HTTP exchange permits Basic credentials only on the exact configured project's
canonical HTTPS metrics path, with GET, no request body and no user credential.
Redirects are refused. The existing bounded request/response lifecycle cancels
late responses and releases streams. Only successful Prometheus text is accepted,
with a 2 MiB response bound. Provider bodies and credentials are never returned
as application errors.

The pure policy selects the database data volume and correlates project, database
service, instance and filesystem labels. It requires available bytes, total bytes,
read-only/device health and a provider observation time. Other volumes cannot
substitute for the database volume. Duplicate, missing, mismatched, malformed,
nonfinite or unsafe measurements fail closed. Available bytes cannot exceed total
bytes, and a read-only or failed device cannot report usable capacity. Samples
must be no older than two minutes and no more than ten seconds ahead of the
explicit server clock. Optional per-series timestamps receive the same check.
These are operational freshness bounds, not resource quotas. The parser follows
the relevant [Prometheus text format](https://prometheus.io/docs/instrumenting/exposition_formats/)
and supports scientific notation, label escapes and label-order variation.

Filesystem availability is an observation, not a reservation. Concurrent database
writes can consume space after a successful check. Object storage has a separate
contract: Supabase's [storage usage allowance](https://supabase.com/docs/guides/platform/manage-your-usage/storage-size)
is based on time-weighted billing usage, not live free bytes. Do not subtract
current object sizes from a hardcoded commercial allowance and call that available
space. Provider configuration checks, meaningful failures and preserving the last
completed generation remain necessary.

The first job step now requests an observation before creating a snapshot,
generation or image pin. The server reads metrics, then submits the observation
with the original job token and fence. SQL rechecks current ownership, identity,
claim and sample freshness in the admission transaction. A lost admission reply
is reconciled through the existing snapshot, without measuring or capturing again.
Cancellation prevents subsequent admission or failure settlement from the caller.

The estimate and capture share a private view containing the existing 39 source
serializers. The view is not materialized and grants no application role direct
access. The estimate reserves 64 MiB plus four times serialized payload bytes and
2,048 bytes per row for staging, WAL, sorting, tuples, indexes, pins and receipts.
These allowances are an operational estimate rather than guaranteed allocation.
Safe numeric bounds and the original lease deadline remain enforced. Estimation
does not create a partial backup or erase an existing generation.

Admission also requires the private backup bucket, an explicit file-size limit
large enough for the largest encrypted part, and compatible MIME restrictions.
Insufficient observed database space fails with `backup_storage`. Missing, stale
or invalid observations and incompatible bucket configuration fail with
`backup_capacity_unavailable`. Both have English and Spanish messages and preserve
the prior completed generation. After resolving the problem, the owner can submit
a new backup request. Existing immutable-upload verification still handles storage
writes; this check cannot promise future database or object-store capacity.

Default integration and browser checks use synthetic metrics and disposable local
PostgreSQL. Provider HTTP evidence belongs to the reader checkpoint; composed
admission in a real hosted function remains a separate opt-in validation.
