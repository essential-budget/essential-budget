# Phase 04: Mutations, realtime, bootstrap, and durable jobs

Status: In progress for the website/PWA track, through actual managed 04.4 worker/scheduler execution and scoped 04.5 recovery/runtime measurements.
Requires the implemented phase 02 database/identity boundary and phase 03.1 shared/hosted adapter.
By developer direction on 2026-10-31, unfinished native phase 03 verification is
deferred until the PWA works completely and does not block this browser track.
Native execution remains required when desktop work resumes.

Decisions: L2-L4, L37, L39-L42. Evidence: R4, R6-R9, R22, R26; G2, G7; X3-X4.

## Outcome

All features use one reliable mutation/state contract and one durable job mechanism before their individual implementations start.

## Incremental slices

### 04.1 Session and state lifecycle

The [browser bootstrap increment](evidence/04.1-browser-session.md) implements a
shared session owner with immutable hydration, deduplicated reads, separate required
and error states, explicit retries and scope-bound cancellation. The complete
browser foundation check passes without desktop/GCP tasks. Browser Auth and
navigation composition, feature caches/queues/subscriptions and the real mutation
smoke remain required; this increment does not complete the whole slice.

The [browser Auth increment](evidence/04.1-browser-auth.md) now composes selected
project identity, Auth persistence/refresh, account-scoped navigation/preferences
and bootstrap. Browser sign-in, reload, group transitions and cross-tab sign-out
are verified locally with the real SDK. Collection queues/reconciliation, realtime
subscriptions and the real mutation smoke remain required before completing 04.1.

Hydrate shared prerequisites once, deduplicate concurrent callers, and reset on sign-out, account changes, and group changes. Namespace caches, mutation queues, optimistic operations, and subscriptions by instance/user/resource. Invalidate responses from earlier generations.

Test hydrated state with no fallback request; concurrent fallback callers; sign-out/group-switch races; explicit unknown/checking/ready/required/error states; bounded timeout/retry; public signed-out behavior; and owner/non-owner paths. Inspect a request trace to verify independent reads are concurrent.

### 04.2 Mutations and reconciliation

Preserve the developer-facing request API, optimistic creates/deletes and updates, conflict resolution, modal error propagation, and guaranteed settled cleanup. Use operation IDs and committed RPC responses; define uncertain outcomes after a dropped response and retries without duplicate financial writes.

Reuse pure state/reconciliation responsibilities while removing transport-specific dependencies. Ensure stale reads cannot resurrect deletes or overwrite newer revisions. Test two writers, duplicate submissions, responses/events in every order, cancellation, and rollback after genuine rejection.

The [browser mutation increment](evidence/04.2-browser-mutations.md) implements
shared request/pipeline lifetimes, authorized budget reads, confirmed reconciliation,
manual budget dialogs and durable recovery of unknown browser writes. Four real
browser/PostgreSQL smoke cases pass alongside the existing 25 browser cases.
Complete retained feature consumers, realtime ordering and deferred native parity
remain required; no whole-phase or mixed-platform acceptance pass is claimed.

### 04.3 Realtime and convergence

The [browser realtime increment](evidence/04.3-browser-realtime.md) implements
private scoped subscriptions, deferred transactional identifier publication and
bounded authorized budget reconciliation. Local SDK, SQL and browser checks cover
ordering, silent loss, revocation and cleanup. The subsequent
[managed proof](evidence/04.3-hosted-realtime.md) passes actual private-only admission,
130 ms committed delivery, revocation and uncooperative token expiry. Durable outbox
maintenance, complete feature consumers and native parity remain open. This checkpoint is a continuation point, not phase completion.

Implement private budget and personal channels with database-triggered minimal payloads. Use safe text comparison for topics and no client broadcast privilege. Authorize user-owned events separately from budget events. Batch changed IDs by type and fetch through the same mapped read path as initial load.

Define collection revisions or an equivalent durable change/tombstone mechanism so loaded collections discover new rows and deletions. Reconnect refetch alone is insufficient: add a bounded reconciliation path for an event silently dropped while the socket stays connected. Specify normal three-second delivery and a separate measured recovery bound.

Handle revocation events promptly in cooperative clients, invalidate state, and enforce server-side access on every read. Test an uncooperative subscriber through token expiry. Configure the hosted private-only setting and verify public/forged joins fail.

### 04.4 Durable claim and execution protocol

The [managed worker increment](evidence/04.4-managed-worker.md) now passes actual
isolated Supabase scheduling, interrupted ten-year job recovery, stale fences,
revocation, acknowledged HTTP publication, retention and redirect/header controls.
All 993 SQL cases, nine browser/SQL smoke cases and 32 controller controls pass;
all 84 pure TypeScript files retain four-metric 100% coverage. Eight observed normal
shutdowns report at most 217 ms CPU and 15,257,911 bytes memory. Source/bundle hashes
remain unchanged; independent inventories confirm cleanup. Continue directly into
05.1 hosted backup-key setup and browser recovery, then retained website/PWA
features. D600 browser owner provisioning remains open. No whole acceptance row
advances; desktop/GCP work stays deferred.

The [browser cursor and worker cleanup increment](evidence/04.4-cursor-runtime.md)
now consumes authorized cursors, recovers from pruned history through full reads,
and bounds fresh-session recovery without losing uncertain writes. The worker
performs one bounded cleanup after delivery under its existing deadline. All 28
browser cases, nine browser/SQL smoke cases, 45 focused SQL cases, 249 integration
cases and 583 unit cases pass; all 84 pure files meet four-metric 100%. Combined
actual managed proof remains next; no whole acceptance row advances.

The [acknowledged retention/cursor increment](evidence/04.4-change-retention.md)
implements bounded old-hint cleanup and current-authority cursor/full-resync reads.
All 120 final focused SQL cases, 579 unit cases, 239 integration cases and eight
browser/SQL smoke cases pass. The earlier full regression records 965 passes and
one subsequently corrected fixture failure. All 82 pure files meet four-metric
100%. Automatic maintenance, browser cursor composition and actual managed proof
remain next; no whole acceptance row advances.

The [bounded HTTP delivery increment](evidence/04.4-delivery-runtime.md) now
publishes private identifier batches, requires the exact empty HTTP 202 response,
and settles only the claimed fences. Jobs and delivery run independently under
one absolute deadline. All 239 integration cases and 575 unit cases pass; all 81
pure files meet four-metric 100% coverage. Actual managed acknowledgement,
retention/full resync and runtime budgets remain pending; no whole row advances.

The [fenced delivery increment](evidence/04.4-change-delivery.md) implements leased
outbox claims, exact acknowledgements, bounded retries and shared minimal message
construction. All 922 SQL cases pass, alongside strict core coverage and platform
regressions. HTTP publication, retention/full resync and actual managed execution
remain required. Continue directly into the prepared bounded HTTP composition.

The [private scheduler increment](evidence/04.4-hosted-scheduler.md) implements
owner-only Vault configuration, owned cron activation/deactivation, bounded
asynchronous requests and sanitized transport recovery. Its complete SQL replay
passes 867 cases; the final deactivation repair passes all 70 focused scheduler,
catalog and privilege cases. Actual managed transport validation and activation
remain required before cron acceptance. Continue acknowledged outbox delivery.

The [hosted dispatcher increment](evidence/04.4-hosted-dispatch.md) adds bounded
service-authorized execution, strict fixed RPCs and progress-safe yield. All 212
platform integration and 562 unit cases pass, with complete pure coverage and
build/type/lint checks. Cron wiring, acknowledged delivery/retention and combined
actual managed execution remain required. This is a continuation checkpoint.

The [continuation increment](evidence/04.4-job-continuation.md) adds service-only
fenced yield with authoritative progress snapshots, preserved cursors and bounded
failure allowance. Focused SQL, unit/coverage, static/build and browser smoke pass;
its complete regression passes 824 SQL cases with independent cleanup. Hosted
cron composition and actual runtime proof remain required.

The subsequent [user job capability](evidence/04.4-job-capability.md) adds authorized
read/cancel, common request replay, reindex enqueue and personal job events through
the scoped platform adapter. Focused SQL, integration, unit/coverage and static
checks pass; the complete regression passes 782 SQL and eight browser/SQL smoke
cases with independent cleanup. Hosted dispatch/cron, maintenance,
retained UI consumers, external effects and native execution remain required.

The [SQL worker increment](evidence/04.4-sql-worker.md) implements atomic bounded
claims, leases, fencing, attempt outcomes and execution-time authorization for the
existing reindex consumer. All 45 worker cases and 24 catalog/privilege cases pass;
the complete regression also passes all 750 SQL cases and eight browser/SQL smoke
cases with independent cleanup. Public status/cancellation is covered by the subsequent increment above. Hosted
dispatch/cron, outbox maintenance, external-effect reconciliation and deferred
native execution remain required. This does not complete the slice.

Implement jobs with explicit states, requesting identity/resource, attempts, next-run time, priority, claim expiry, claim token, heartbeat where needed, and terminal errors. Claim atomically using row locks; fence every completion/progress write so an expired worker cannot overwrite a newer attempt.

Define per-operation idempotency or reconciliation. External requests can succeed before a worker crashes: do not blindly repeat paid generation or duplicate financial changes. Record uncertain outcomes and provider support limits. Bound retries with backoff/jitter and visible recovery; interactive work takes priority over backfill.

Recheck current permissions at execution/commit, handle revoked/deleted users and resources, and support cancellation. Use the same state machine with hosted cron/dispatcher and local launch/interval runners. SQL-only long jobs run under narrow privileges and still validate the recorded actor/resource.

### 04.5 Fault injection and runtime budgets

Kill workers after claim, after an external response, and before completion persistence. Test duplicate cron deliveries, overlapping local runners, lease expiry, stale completions, cancellation, and permission revocation. Clean stale staging, cron history, and orphaned job artifacts through bounded maintenance.

Measure hosted CPU/time/memory and direct RPC duration on a ten-year synthetic dataset. Long operations become jobs; do not use unbounded service privileges to hide slow ordinary requests.

Retained UI follow-up from 01.4: T0545 requires scoped navigation requests and unsubscribe behavior at bootstrap; T0546 requires permission/workflow-specific dismissal with actual mutation/setup consumers. Use the implemented navigation/modal boundaries and retain their lifecycle tests. The foundation shell does not prove these consumer scenarios.

## Gate

The real create/rename/delete smoke passes on both adapters. All state-transition and event-type contracts have tests, including lost events and uncertain mutation results. Security and concurrency tests pass without live provider credentials. Job-dependent features may now begin.
