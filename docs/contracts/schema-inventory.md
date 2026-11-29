# Effective schema and target invariants

## Upgrade function staging

Hosted migration `0205` adds the private `eb_private.upgrade_function_stage`, one function stage
record per upgrade lease term keyed by its epoch, and its guard routine
`eb_private.fn_upgrade_function_stage_guard()`, with no client privileges. The guard refuses
deletes, truncation and a changed epoch, and allows a write only while the lease is held and live at
that row's epoch, locking the lease row `FOR SHARE` while it checks; named checks require a positive epoch, an object record and a record naming the
same epoch. Resource, access and portable inventories and generated hosted types agree; the table is
excluded from portable content as installation metadata. Hosted schema is `0205`; local schema
remains `0188`; portable content remains version 3. All 117 current tables have explicit portable
classifications. See the [hosted provisioning contract](hosted-provisioning.md#upgrade-function-staging).

## Instance upgrade lease

Hosted migration `0204` adds the private single-row `eb_private.upgrade_lease`, seeded free at epoch
0, its guard routine `eb_private.fn_upgrade_lease_guard()`, and the lease routines
`fn_acquire_upgrade_lease`, `fn_renew_upgrade_lease`, `fn_release_upgrade_lease` and the fence
`fn_require_upgrade_lease`, with no client privileges. Resource, access and portable inventories
and generated hosted types agree; the table is excluded from portable content as installation
metadata. Hosted schema is `0204`; local schema remains `0188`; portable content remains version 3.
All 116 current tables have explicit portable classifications. See the
[hosted provisioning contract](hosted-provisioning.md#upgrade-lease).

## Instance release ledger

Hosted migration `0203` adds the private append-only `eb_private.release_ledger` and its guard
routine `eb_private.fn_release_ledger_guard()`, with no client privileges. Resource, access and
portable inventories and generated hosted types agree; the table is excluded from portable content
as installation metadata. Hosted schema is `0203`; local schema remains `0188`; portable content
remains version 3. All 115 current tables have explicit portable classifications. See the
[hosted provisioning contract](hosted-provisioning.md#release-ledger).

## Hosted setup origin

The fixed project-creation initializer creates `eb_setup.origin` before application
migrations. Its single row contains protocol version, a server-generated origin UUID,
creation timestamp and an optional exact public setup intent/project claim. The namespace
is runtime-owned installation metadata, separate from the public/eb_private application
catalogs and portable financial content. The application migration count, database versions
and backup content version do not change.

PUBLIC, anon, authenticated and service_role have no schema, table or function privileges. The
Management database boundary binds a claim through parameters and the same advisory lock
used by migrations. A conflicting run/build cannot replace the first claim. Initialization
requires a new namespace; replay cannot erase existing origin evidence. No credentials,
financial data or ordinary application API is added. The initializer also installs the private
`eb_setup.apply_migrations(text,jsonb)` SECURITY INVOKER helper. It runs release-owned migration
SQL with bound claim data and grants no extra database authority. The initializer remains one
atomic 1,002-byte command; an absent bridge in an existing origin is not silently installed.
The shared migration lock and an origin row lock bind initial migration to its original claim.
See the
[hosted provisioning contract](hosted-provisioning.md#remote-setup-origin-and-claim).

## Protected instance email configuration

Hosted migration `0202` adds two private instance configuration/receipt tables and eight routines.
Current administration, live sessions, exact original input and reviewed versions guard replacement
and disable; protected consumption additionally binds an invitation reservation. Exact resource/grant
inventories and generated hosted types agree. Local schema remains `0188`; portable content remains
version 3. All 114 current tables have explicit portable classifications, including credential/recovery
exclusions. Previously omitted private identity records and routine/runtime entries are reconciled in
D1991 without altering implementation grants. See the
[configuration contract](instance-email-configuration.md) and
[executed SQL evidence](../plans/migration/evidence/07.1-instance-email-configuration-sql.md).

## Atomic explicit sharing mode

Hosted migration `0201` adds `public.fn_budget_sharing_mode_set(jsonb)` with authenticated-only
execution, current owner checks and one transaction for reviewed Personal cleanup or Shared
grouping. Exact resource/grant inventories and generated hosted types agree; local schema stays
at `0188`. No table, column or backup content change. See the
[mode contract](budget-sharing-mode.md) and
[executed SQL evidence](../plans/migration/evidence/07.1-budget-sharing-mode-sql.md).

## Recipient invitation metadata

Shared migration 0175 adds nullable `recipient_id`, `recipient_email` and `declined_at`
to `public.invitations`, with targeted account cleanup and exclusive terminal decline.
Hosted 0176 adds the authenticated recipient read and refreshes the exact complete
recovery schema guard. Both raw catalogs and complete access/resource/portable
inventories agree. Invitations remain excluded access grants; unknown columns still
fail the guard and backup content version remains 3. Private inviter blocking remains
required by the corrected source dispositions, with its storage and commands pending.
See [the invitation contract](budget-invitations.md).

## Shared grouped planning mutation

Migration `0166` adds private `fn_occurrence_batch_input` and
`fn_occurrence_group_mutate` routines plus public `fn_occurrence_batch`. The existing
Planner command now delegates to that engine without changing its signature,
validator or request fingerprint. Private helpers grant no application execution;
the public command grants only the appropriate hosted or local application role
and enforces current membership, recovery prerequisites and budget edit authority.
No table, column, event shape or backup format changes. Access/resource inventories
and both raw catalogs match. See [executed evidence](../plans/migration/evidence/06.4-occurrence-batch-sql.md).

Status: G1 inventory established in slice 01.2 on 2026-10-16. The [phase 02.1 structural baseline](database-foundation.md) is complete with twelve shared migrations, 67 application tables and four routines on PostgreSQL 17. The [source-target reconciliation](inventory/schema-targets.csv) accounts for all 355 observed objects and preserves every pending protocol/projection/platform replacement. The complete phase 02 authorization and hostile-client gate remains in progress; no security pass is claimed.

## Financial collection reads

Shared migration `0156` adds the private strict History deletion validator and
authenticated atomic command. Existing actor/budget guards, exhaustive resource
ownership, hosted grants and both raw catalogs cover the new signatures. Its timing
and amount helpers share a private predicate for explicit removed-History manual
payments without relaxing legacy orphan refusal. Eight earlier Phase 06.4 routine ownership entries are reconciled
with their existing grants and actual tests. See the
[deletion contract](history-deletion.md); adapter ownership and mounted delivery
remain pending.

Shared migration `0154` makes `schedule_positions.history_id` nullable for explicit
History removal and adds one private serialized deferred invariant. Linked markers
retain their composite foreign key. Complete flow reads expose a nonempty
`removedHistoryPositions` list only where needed, and complete-read validation
requires the corresponding History to be absent. Hosted migration `0155` advances
new budget captures to content version 3 while preserving older immutable captures
and strict version-1/version-2 row codecs. Both generated catalogs, resource/access
inventories and portable dispositions include the change. Client deletion dispatch
remains pending; see the [deletion contract](history-deletion.md).

Shared migration `0123` adds three budget-authorized account/category/flow read
routines and one private context validator. Authority, revision, entities and flow
schedule children share the calling statement snapshot. Exact resource/access
inventories and both generated catalogs include the new functions. The prior
hosted-only grid validator is also reconciled with its actual denied client grants.
No table, column, event or backup representation is added. See the
[financial read contract](budget-contents.md).

## Persisted personal/shared budget state

Shared migration `0119` adds `budgets.sharing_mode` with a nonnull Personal default
and a closed Personal/Shared constraint. Existing budgets with multiple current
members are backfilled as Shared once; later membership changes do not infer or
reset the setting. Existing permission checks continue to govern access.

Hosted migration `0120` adds `backup_snapshots.content_version`, preserving version
1 for captured generations and using version 2 for new captures. Both generated
catalogs, portable field dispositions and private codec access inventories include
the additions. Strict versioned source validation and compatible destination
projection preserve old recovery sets. Migration `0121` includes the setting in authorized reads and newly committed
receipts while retaining exact historical receipt replay. The grouped grid remains
next; see [storage evidence](../plans/migration/evidence/06.2-budget-sharing-storage.md).

## Budget ownership read and deletion refusal

Shared migration `0118` adds `public.fn_budget_ownership_read(jsonb)` and strengthens
the existing budget mutator. Only an active current owner can read the target's
owner count and budget version. The result contains no owner identities. The exact
resource/access inventories and both generated catalogs include the routine;
anonymous and service execution remain denied. Deletion checks the current owner
count while holding the shared identity serialization row, including protection
against stale Repeatable Read snapshots. No table or stored field is added.
See [ownership evidence](../plans/migration/evidence/06.2-budget-ownership.md).

## Native installation metadata

Phase 03.3 adds `eb_private.native_installation` only during authenticated native
initialization. Its single row binds a physical installation UUID separately
from the shared logical instance/user identity. The native supervisor owns this
table; public clients receive no schema or table grant. No secret value is
stored in it. Hosted migrations and portable feature records do not include it.

The native cluster also has an `eb_supervisor` authority and an `eb_local_login`
credential role. The latter is non-inheriting and receives only membership in
the shared non-login `eb_local_app` role and database connection permission.
The fixed native client selects that application role. Creation, physical
binding and implicit identity commit together; replay never rotates credentials.
Tests retain zero budgets and database-enforced recovery refusal.

Physical recovery in phase 05 must reconcile installation binding and fresh
native credentials without depending on the original keychain. Current startup
does not implement restored-machine rebinding or unbacked existing-data upgrades.
See [native lifecycle evidence](../plans/migration/evidence/03.3-supervisor-lifecycle.md).

## Implemented personal-secret addition

Hosted-only migration `0037` adds `eb_private.personal_secret_bindings` and
`personal_secret_authorizations` plus twelve routines. Their owner is the acting
person, never a budget owner or an instance administrator selecting someone else.
The complete hosted inventory contains 73 application/private tables and 102
routines; every entry has an explicit scope, runtime and test owner in the
resource inventory/access matrix. Local raw types are generated separately and
exclude this hosted-only protocol. Managed Vault objects remain provider-owned
prerequisites, outside the application catalog.

Bindings reference actual encrypted Vault rows. One-use grants bind a live user,
Auth session, provider, operation and expiry. All application table DML stays
private. Anonymous/authenticated roles cannot access raw Vault; the trusted
service role retains the declared managed helper surface. The
[secret contract](files-and-secrets.md) and [executed evidence](../plans/migration/evidence/02.4-files-secrets.md)
record current behavior, future consumers and the complete-gate status.

## Authority and scope

The approved read-only SQL input was replayed into disposable, network-isolated PostgreSQL. Two PostgreSQL 17 attempts stopped after migration 27 because the reference requires unavailable UUIDv7 generation (D105). After correcting the inspection ledger setup (D107), two PostgreSQL 18.6 replays applied all 154 inputs. The resulting catalog, rather than generated application types, is the inventory authority. Both successful databases contained zero users and zero budgets and were removed with ownership and absence checks. See [executed evidence](../plans/migration/evidence/01.2-behavior-schema.md).

The [object manifest](inventory/schema-objects.csv) enumerates all 112 top-level relations, 159 non-extension routines and 84 non-internal triggers on those relations, with a disposition, reason, implementation phase and verification obligation. Relation names in that manifest are observed schema identifiers, not promised new API names. Partition children and their index/trigger clones belong to their parent family's replacement; no partition emulation is retained. Two custom enums describe transaction source and receipt evidence provenance. Extension-owned objects and the disposable identity guard are outside the product inventory.

The reference has four partitioned roots: occurrence changes, history, transactions and legacy bank transactions. It installs `btree_gist`, `pg_stat_statements`, `pg_trgm`, `pgcrypto` and `uuid-ossp`, in addition to PL/pgSQL. The new shared baseline uses ordinary tables and only the approved `pg_trgm` extension. PostgreSQL 18 inspection does not change the common PostgreSQL 17 target. The tested target UUID policy resolves D105 under L26 without adding an extension.

Only one top-level relation in the inspected catalog enables RLS. Existing server repositories supply substantial authorization and financial behavior. Consequently, replay success says nothing about suitability for direct authenticated clients. Port the behavior into authorized transactional RPCs, restrictive grants, RLS and constraints; never expose these original tables with their original privileges.

## Retained relation families

All names below describe target responsibilities. Final SQL names use snake_case, routines use `fn_`, indexes use `idx_`, and constraints receive stable names. Every mutable aggregate exposes a positive version; API mapping is defined in [G2](data-boundary.md). Child mutations advance their aggregate version when the parent read model changes.

| Family             | Relations and retained responsibilities                                                               | Ownership and dependencies                                                                                                             | Owner        |
| ------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Identity           | Users; personal settings; budget ordering                                                             | Auth UUID online; fixed implicit identity locally. No public profile, commercial tier, signup geography or staff flag                  | 02, 07, 12   |
| Membership         | Instance members/admin roles; budget access; invitation tokens; minimal access audit                  | Instance administration is separate from budget owner. Invitations are expiring, single-use and revocable; only token digests persist  | 02, 07       |
| Budget             | Budgets; accounts; categories                                                                         | Currency chosen at creation; same-budget references; category tree; ordered presentation; retained theme/icon selection                | 02, 06       |
| Scheduling         | Flows; schedules; weekday/month-day selections; resolved/deleted positions                            | Schedules belong to a flow; stable `(scheduleId, position)` identity; structural edits must preserve resolved identities               | 01.3, 02, 06 |
| Occurrences        | Occurrence changes; transactions; history; import identity guards                                     | Budget permission. History snapshots survive deleting a flow/account/category; explicit budget deletion removes its financial records  | 02, 06, 09   |
| Banking            | Connections; external accounts; imported transactions; source identities; sync checkpoints            | Budget/account authorization plus acting-person secret ownership. SimpleFIN and files replace the legacy provider and partitions       | 02, 09       |
| Receipts           | Receipts; lines; transaction-line composition; merchant aliases; parse batches                        | Budget ownership; correction and refund relationships; coherent posting/reversal; immutable image references                           | 02, 10       |
| Product evidence   | Product records; merchant/printed-abbreviation pairings; remembered names; package reads              | Exactly one personal-user or budget owner where both contexts are supported. No ownerless pooled record after deletion                 | 02, 10       |
| Receipt sync       | Product mappings; merchant/product sync rules; proposal cache; job references                         | Versioned taxonomy keys, same-budget flow references; source revision and schema/provider identity bound into proposal cache           | 02, 10       |
| Shopping           | Lists; items; assignment/check state; receipt closeout facts                                          | Budget-owned; assigned/checking users must be eligible members. Personal/manual price enrichment is derived, not a pooled stored price | 02, 10       |
| Recipes            | Recipes; ingredients; images                                                                          | Budget-owned; quantity/servings scaling, source URL and ordered/primary image metadata; no published snapshot reference                | 02, 10       |
| Visual assets      | Personal themes; icon sets/items; overrides; list/cache revisions                                     | Personal ownership; bundled defaults separate from user data. PNG object references replace generated SVG payloads                     | 02, 11       |
| Notifications      | Notifications; preferences; budget-update deduplication; push subscriptions                           | Recipient ownership. Recheck budget rights before generation and delivery. Web Push replaces messaging-service tokens                  | 02, 12       |
| Files and recovery | Immutable object registry; pending deletions; staging; backup generations/manifests/pins              | Owner/scope and hash bind each object. Referenced, active-download and backup-pinned objects cannot be removed                         | 02, 05, 12   |
| Jobs and revisions | Jobs, attempts, leases/fences, cancellation; schedules; mutation receipts; scope revisions/tombstones | Shared SQL-backed protocol; revocation and actor checks at execution and commit; no in-memory-only work queue                          | 02, 04       |
| Instance ledger    | Schema/version ledger and provisioning/upgrade state                                                  | Checksummed build-owned migrations; authorized management transitions, with fresh verified backup before data migration                | 02, 05, 07   |

The last three families include new architecture requirements that have no complete reference equivalent. The object manifest's replacements do not imply those tables already exist. Font catalogs, local diagnostics and update detection use the platform capabilities specified by phases 11–13 rather than copying global server tables.

## Constraint and transaction matrix

| ID  | Required invariant and observed starting point                                                    | Target enforcement and meaningful test                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S01 | Source UUID/defaults vary, including UUIDv7 and random UUIDs                                      | One supported ID policy; schema rebuild and idempotent replay on the target major, collision/format/default controls                                                                                                      |
| S02 | Source money uses 32-bit integers; some API amounts accept fractions (D106)                       | Integer minor-unit columns with checks within ±9,007,199,254,740,991; exact wide intermediate sums; refuse overflow before JSON conversion; direct SQL and both adapter boundary tests                                    |
| S03 | Independent budget/entity FKs do not prove same-budget membership                                 | Composite references or locked authoritative checks for every account, category, transfer, schedule, receipt, list, recipe and mapping edge; authenticated cross-budget insert/update tests                               |
| S04 | Category parent cascade and type codes exist                                                      | No cycles, same budget/type, supported depth, atomic replacement deletion; children/history retain correct labels. Test concurrent reparent and deletion                                                                  |
| S05 | Transfer source differs from destination in the source flow check                                 | Require two distinct same-budget accounts when transfer semantics apply; atomic equal/opposite balance effects, rollback if either side fails                                                                             |
| S06 | Source schedules only partially constrain recurrence combinations                                 | Exactly valid one-time/weekly/monthly forms; positive interval, unique weekdays 1–7 and month days 1–32; ordered start/end; amount nonnegative; position positive. Test malformed SQL clients, leap/DST/short-month cases |
| S07 | Source occurrence uniqueness includes partition flags; schedules carry resolved/deleted positions | One authoritative occurrence identity. Resolve/unresolve, skip, bulk resolve and schedule edits cannot create duplicate history or lose dedup guards; concurrent/retried command tests                                    |
| S08 | Source transaction uniqueness includes date, amount and description                               | Keep distinct legitimate identical transactions through source identity and occurrence membership; no content-only uniqueness. Re-import, reorder, pending-to-posted and collision tests under G6                         |
| S09 | Receipt postings distinguish applied, inert and deferred balance effects                          | Explicit posting state; recompute affected balances/history inside one transaction. Confirm, undo, detach, delete, edit/repost and bank match apply or reverse each financial effect at most once                         |
| S10 | Source history has copied names/hashes and nullable live IDs                                      | Preserve immutable historical labels/amounts after entity deletion; no paid-tier retention. Explicit history edits are authorized financial commands with coherent reversal/reapply                                       |
| S11 | Source access permits `view`, `edit`, `owner`; legacy last-owner trigger can delete a budget      | Viewers cannot mutate; editors cannot escalate; protect the last owner. Deletion is an explicit scoped operation. Race role change against write/invite/delete                                                            |
| S12 | Source versions are inconsistent across families                                                  | Require expected version on updates/deletes, committed row/version in responses, and durable idempotency receipt. Stale, duplicate and unknown-outcome controls; no client-set actor/version increments                   |
| S13 | Product records include checked provenance, GTIN and owner rules                                  | Preserve canonical GTIN/check-digit distinction, unique owner/key and valid paired size/provenance fields. Decoder verification comes only from actual local decoding, never a model's claim                              |
| S14 | Source receipt/list/image ownership has separate foreign keys                                     | Enforce parent/child budget agreement; unique line order, valid quantities, same-currency totals, no refund cycles, at most one primary recipe image; hostile requests and concurrent primary changes                     |
| S15 | Source notification data is JSON with type-specific references                                    | Typed retained kinds, authorized recipient and resource access; no obsolete commercial/public kinds. Delete/revoke races and idempotent digest delivery                                                                   |
| S16 | Source object cleanup and asynchronous work rely on server orchestration                          | Transactional intent plus durable jobs; immutable upload confirmation; safe garbage collection with backup pins. Crash between upload/commit/delete and replacement-machine restore                                       |
| S17 | Source definer routines and trigger-based access are not the new trust boundary                   | Revoke default PUBLIC execution; fixed search paths; narrow caller roles; parameterized SQL; no direct table DML bypass. Exercise real roles, RLS, definer abuse and TOCTOU races                                         |

Do not migrate reference retention quotas, commercial audit/cost tables, public subscriptions/likes/bookmarks, pooled contribution queues, geographic datasets, support desks or moderation flags. Personal tax country/state information remains. Removal must close dependencies in schemas, jobs, bundled defaults, settings and fixtures as listed in [the behavior inventory](behavior-inventory.md).

## Query and deletion contracts

Retain indexed budget/date/status/history search, receipt date/merchant/product search, recipe title/ingredient search, owner asset selection and stable pagination. Search normalization cannot silently discard non-English text. Ordinary-table composite indexes replace partition-pruning machinery. Phase 02/14 must measure a ten-year synthetic dataset; inventory counts are not performance evidence.

Account/category deletion with a valid same-budget replacement reassigns permitted live references atomically; without one, the UI must show the affected live-flow consequences before the authorized deletion. History keeps snapshots. Removing a schedule cannot silently undo prior financial effects. Receipt deletion reverses only its own posted effects, preserves unrelated imported identities, detaches associations and queues eligible files. User deletion preserves shared resources where another owner remains and resolves last-owner obligations explicitly. Account deletion, local erase, group disconnection and project deletion are separate commands.

Schema/backup/event inventories must change together with every implemented field. The executable structural baseline and its four exact routine signatures are implemented. The authorized grant matrix, mapper fixtures and complete S01–S17 checks remain pending in phase 02 and their feature owners. No reference test result is counted as a new-product pass.

## Maintained search-document continuation

Migration `0038` adds five private helpers, derived text/vector maintenance for
seven existing row families, and the missing ingredient/full-document trigram
indexes. There are 38 migrations (33 shared, five hosted); table counts remain
71 local and 73 hosted, with 92 local and 107 hosted routines. Language fields
remain text. Both generated catalogs and every routine's exact grants are checked.
The [search contract](search.md) and [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md)
retain pending reindex, query, adapter and performance obligations.
