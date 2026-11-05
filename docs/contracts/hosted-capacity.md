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

This increment supplies the server observation boundary. It does not yet connect
backup-job admission to a capacity estimate or fulfill the complete 05.4 headroom
gate. Continue with authorized, current-claim estimation and admission before the
first immutable snapshot. Preserve bounded retries, current-owner authorization,
the existing previous-generation guarantee and localized failure reasons. Test
insufficient, unavailable, stale and concurrently changed capacity without hosted
credentials in the default gate. Actual hosted execution remains opt-in.
