# Change notification and reconciliation contract

Status: G7 established in slice 01.2. Phase 04 owns implementation and two-adapter delivery/reconciliation tests; phase 02 owns transactional revisions and access enforcement. No new-product realtime pass is claimed here.

## Envelope and authority

Online delivery uses authorized private Broadcast. Local delivery uses an in-process bus with the same domain envelope. A change carries protocol version, scope kind/ID, entity kind/ID, operation, entity version, scope revision and optional mutation request ID. Operations are upsert, delete and invalidate. Batched envelopes contain bounded lists of those identifiers/versions. They contain no financial rows, names, amounts, image URLs, invitation tokens, credentials, raw errors or provider outputs.

Private channel admission and each subsequent fetch are authorized independently. Budget topics require current membership; personal topics require the current user; instance-control topics require their explicit role. The local implicit identity uses equivalent scope checks. An entity identifier never grants access. Membership revocation forces authorization refresh, removes affected subscriptions/caches and cancels stale work even if the final event is lost.

The SQL mutation atomically commits entities, versions, a scope revision, tombstone/change records and the durable mutation receipt. Its RPC result confirms the caller's own write. Broadcast is an invalidation hint; it cannot settle or veto the mutation. An aborted transaction emits no committed change. Publisher failure after commit is recoverable through revisions.

Reviewed complete flow saves use ordinary flow and budget `upsert` refresh hints
from migration `0144`, alongside any affected historical or financial identities.
These changes refresh authorized collections while retaining an open editor and
its explicit conflict review. A budget `invalidate` has a stronger meaning:
replace the complete entry and retire its collections. Restore, explicit budget
invalidation and cursor resync retain that behavior. Ordinary schedule amount,
timing and removal edits must not use it merely to request a projection refresh.

## Complete retained event matrix

| Entity/change family                                        | Scope                                                              | Invalidate/refetch                                                                                                                     | Owning phases |
| ----------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Budget and deletion                                         | Budget plus authorized personal budget-list scope                  | Bootstrap budget list, home, current workspace; deletion removes access/caches and invalidates selected budget                         | 04, 06        |
| Account and balance attribution                             | Budget                                                             | Account list, planner balances, history/report projections, home tiles; authorized RPC/read supplies actor and delta for balance toast | 04, 06        |
| Category                                                    | Budget                                                             | Category tree, flow/planner labels, reports; historical snapshots stay intact                                                          | 04, 06        |
| Flow / schedule                                             | Budget                                                             | Flow list/details, occurrence projections, planner and reports; rescheduling also invalidates affected resolution state                | 04, 06        |
| Occurrence change / transaction / history                   | Budget                                                             | Planner, history/search, account balances, matching, receipt associations and dependent reports                                        | 04, 06, 09    |
| Membership / invitation / access change                     | Affected personal scope and authorized budget scope                | Member list, invitations, permissions, budget list, active subscriptions; denied access clears data immediately                        | 04, 07        |
| User/session/settings / instance switch                     | Personal or explicit instance-control scope                        | Bootstrap preferences, language, selected resources and capabilities; advance generation and discard old responses                     | 04, 07, 12    |
| Bank connection / external account / imported transactions  | Budget and owning person's secret-status scope as applicable       | Bank status, imports/matching, account links, sync progress; secrets never included                                                    | 04, 09        |
| Receipt / lines / association / reversal                    | Budget                                                             | Receipt list/detail, planner/history/balances, report aggregates, price watch, shopping closeout                                       | 04, 10        |
| Receipt batch / parse / sync progress                       | Authorized job scope within budget                                 | Fetch job progress and affected receipt IDs; terminal state invalidates receipts, mappings and financial projections                   | 04, 10        |
| Product evidence / remembered name / pairing / package read | Budget or personal owner                                           | Product capture, receipt display/search, personal price reports, list/recipe enrichment                                                | 04, 10        |
| Mapping / sync rule / proposal                              | Budget                                                             | Mapping UI, sync residue/proposal, list budget forecast; reject cached proposal from older input revision                              | 04, 10        |
| Shopping list / item / closeout                             | Budget                                                             | List headers/counts, details, basket, assignment, store comparison and budget forecast                                                 | 04, 10        |
| Recipe / ingredient / photo                                 | Budget                                                             | Recipe list/search/detail, costs, image gallery and recipe-to-list preview                                                             | 04, 10        |
| Theme / icon set / item / override                          | Personal owner; affected authorized resource selection when needed | Personal pickers, active theme/icon cache, preview; no public catalog fan-out                                                          | 04, 11        |
| Generation job / pending asset                              | Personal owner                                                     | Generation progress/preview/confirmation; fetch authorized immutable object separately                                                 | 04, 11        |
| Notification / preferences / read/action state              | Personal recipient                                                 | Notification list/badge, home tiles, scheduling preferences                                                                            | 04, 12        |
| Files / backup generation / maintenance job                 | Authorized owner/scope                                             | Backup progress/recovery lists, file availability and storage status; no storage path payload                                          | 04, 05, 12    |

## Reference event dispositions

The inspected union contains these event families. Adapt `budget`, `account`, `category`, `flow`, `flow-event`, `history`, `theme`, `icon-set`, `notification`, `receipt`, `shopping-list`, `shopping-list-item`, `recipe` and `product-mapping` into the identifier-only matrix above. Replace `bulk` and `composite` payloads with bounded invalidation batches. Replace `receipt-bulk`, `receipt-batch`, `receipt-sync` and `icon-generation-progress` with affected IDs and durable job versions. Replace `plaid_transactions_fetched`, `plaid_item_updated` and `plaid_item_deleted` with source-neutral banking changes. Replace `user:disabled` with authoritative session/membership invalidation. Remove `subscription`, `ai-quota` and `credit-balance`. Replace `app-update` with service-worker/signed-updater detection under phase 13, separate from financial data events.

SSE heartbeats, Redis publication, server broadcast-to-all, transport correlation trackers and full entity payload serializers are replaced. Preserve their relevant loss, ordering, cleanup and race scenarios. Own-action suppression must not swallow a later authoritative change merely because it shares a correlation ID.

## Reconciliation and lifecycle

The normal authorized-session delivery target is three seconds (R7). Phase 04 must measure it and publish a bounded missed-event recovery policy; neither bound is proven by this inventory.

Coalesce short bursts by scope/entity, retain the highest version, and bound queue size and concurrent fetches. A gap, overflow, reconnect, foreground return or unknown protocol version triggers bounded authorized revision reconciliation. Apply a contiguous cursor only after its associated fetch/tombstones succeed. Older responses cannot overwrite newer committed state or resurrect a deleted row.

Tombstones carry kind, ID, deletion version and scope revision. Their retention is an operational bound with a full-resync fallback when a client cursor is too old. A full resync must reconcile absence, not merely merge present rows. The selected retention and batch constants must be documented and tested in phase 04; no indefinite tombstone or transport-delivery guarantee is assumed.

All caches, queues, fetches, subscriptions, pending mutations and jobs are namespaced by instance, user and generation. Sign-out or group switch advances the generation, aborts work where possible and ignores late replies. Same entity IDs restored into another group cannot collide. Resume/reconnect starts independent prerequisites concurrently and distinguishes denied, setup-required and failed reads with bounded retry.

Required tests: real private-channel unauthorized denial; commit/rollback publication; duplicate/out-of-order/lost events; two-session conflicts; stale delete/refetch; reconnect gap and expired cursor; hidden/visible lifecycle; burst overflow; permission revocation during queued fetch/job/mutation; group switch with identical IDs; caller confirmation when no event arrives. Both adapters run the same behavioral scenarios. Actual hosted Broadcast and packaged local evidence remain separate from mocked component and pure reducer coverage.

## Implemented browser budget convergence (04.3)

The [browser realtime increment](../plans/migration/evidence/04.3-browser-realtime.md)
implements private scoped subscriptions and the first collection consumer. Topics
are `eb:v1:<scope-kind>:<scope-id>`. Publication is deferred until transaction end;
minimal identifiers are bounded at 200 per envelope. An oversized revision produces
a scoped reconciliation control. Managed delivery UUID metadata is validated before
being removed from the strict domain envelope.

Budget consumers batch at 100 ms and serialize authorized complete-list reads.
The applied personal cursor advances only after read application; it never adopts
a budget mutation receipt's separate revision. Thirty-second polling repairs silent
loss, with a ten-second read deadline and a foreground recovery request after
suspension. Local real-SQL browser measurements are 389 ms for a forwarded committed
notification and 30,026 ms for silent loss on a still-connected socket. These do not
establish managed-service latency or an operating-system background timer guarantee.

Unknown writes keep their durable operation IDs during reconciliation. Revoked rows
are removed and membership invalidation clears the session's financial state.
The [managed proof](../plans/migration/evidence/04.3-hosted-realtime.md) passes actual
private-only admission, 130 ms identifier publication, revoked reads/new joins and
uncooperative expiry, with independent cleanup. Durable outbox maintenance, full
event-family consumers and native delivery remain pending. Best-effort `realtime.send` does not
acknowledge delivery and cannot retire outbox rows.

## Personal job identifiers (04.4)

Migration `0043` publishes `job` identifiers on the requesting actor's personal
scope when public job versions change. Enqueue, claim, progress and terminal state
changes share transactional revisions/outbox rows. Heartbeats alone emit nothing.
Payloads contain no claim, parameters, diagnostics or progress details; authorized
`JobCapability.read` supplies the strict status after current resource checks.
Cancellation receipts remain the source of write confirmation. Current tests verify
local/hosted SQL schemas, strict core envelopes and the scoped adapter. Actual
managed job dispatch and retained job UI consumers remain required in
[capability evidence](../plans/migration/evidence/04.4-job-capability.md).
