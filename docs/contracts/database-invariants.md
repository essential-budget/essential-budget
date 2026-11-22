# Database privileges and financial structure

Status: phase 02.3 in progress. These are database protections under active
verification, not a completed financial command API or product acceptance gate.
The [foundation contract](database-foundation.md) defines migration selection,
initialization-only upgrades, raw types and the disposable database boundary.

## Planner date and rank batches

Migration `0152_occurrence_move` checks the acting identity and current budget
edit/owner permission in the mutation transaction, acquires the shared budget
guard and rechecks permission after waiting. The original scope revision protects
all ordering peers; each target also requires exact original parent/customization
versions and valid open-occurrence membership. Missing, closed, foreign, duplicate
or stale targets reject the whole batch. Stable parent/target lock order composes
with the existing financial writers.

Only `payOnDate` and `sortOrder` overrides change. Original schedule definitions,
due dates, paid dates, unrelated overrides, payments, balances and history remain
intact. Each affected parent advances once, each target customization advances
once, and all entity change rows share one revision and delivery record. The
receipt is stored in that transaction. Exact decimal/date validators and safe
version/revision bounds remain authoritative. Requests and expanded receipts use
the existing 8 MiB transport protection; there is no commercial item quota.

Private input validation has no application-role grants. Only the public entry
point is executable by the intended authenticated/local role, with a hardened
search path. Local recovery enrollment remains a prerequisite. The operation uses
existing occurrence-change storage and archive fields; no backup format changes.

## Resource and privilege matrix

`supabase/access-matrix.json` enumerates every installed application/private
table and routine for nine principals: anonymous, unapproved, unrelated, view,
edit, owner, instance administrator, service provisioning and local application.
The live local and hosted catalogs must match the inventory exactly. Each table
retains its budget, personal, instance or internal resource policy even while
direct access is denied. An instance administrator receives no implicit access
to another budget's data.

Migration `0015_privilege_boundary` removes application-role database/schema
creation, private-schema access, direct table rights and broad/default function
execution. It explicitly handles PUBLIC and known role grants at both global and
schema default levels. Local initialize/bootstrap, authenticated hosted bootstrap and service-role
first-owner provisioning are regranted. Migration `0025` adds the narrow budget
metadata command described below; `0026` through `0028` add account, category and flow
commands. Migration `0030` adds the scoped manual financial commands below.
Jobs and file operations
still have no client entry point. The service
role is not a general financial-data API.

Tests compare effective table/function privileges, attempt direct table reads
and deletes under every principal, and reject public/extensions/schema creation.
The hosted probe independently checks effective schema, table, column and routine
grants plus RLS against actual services. Default tests use synthetic Auth fixtures
and never load hosted credentials.

## Category structure

Migration `0016_category_invariants` preserves two category levels: a root and
its immediate children. Same-budget/type foreign keys, immutable category
identity/scope and a per-budget mutation guard reject self-parenting, cycles,
third levels and nesting a category that already has children. Reparenting a
child or nesting a childless root remains valid. Deleting a referenced parent
requires its later replacement/deletion command; explicit whole-budget deletion
can remove the complete tree.

The private `budget_guards` row is created with each budget. Updating its internal
revision serializes structural decisions and causes a stale Repeatable Read
transaction to abort. Its revision is distinct from the public entity version
and from the client change cursor. Tests establish both competing snapshots
before releasing their synchronization barrier.

## Exact numbers and currency

Migration `0017_financial_input_currency` adds private financial input parsers;
`0021_exact_decimal_contract` corrects quantity input to the canonical decimal
string required by G2. Money must be a JSON number with an exact integer value
within the safe integer range. Fractions are rejected before a bigint cast can
round them. Mathematically integral money forms such as `1.000` or `1e3` remain
valid; numeric money strings are rejected.

Quantities and sort ranks use canonical decimal strings, never JSON numbers.
The shared SQL decimal parser matches the core grammar and eighty-character
bound, rejecting whitespace, exponents, leading/trailing zeros, nonfinite values
and negative zero. Quantity must be positive, within the safe range and exactly
representable with at most eight fractional places. Values such as
`9007199254740990.00000001` remain exact through storage. Later command boundaries
must call these helpers; direct trusted SQL casts do not validate API input.

Sort ranks use unscaled numeric storage with explicit eighty-character canonical
and sixty-fractional-place bounds. They preserve the ranks generated by the shared
ordering utility. A constrained numeric typmod would round before domain checks;
the explicit bound instead rejects excess precision. Canonical output uses
PostgreSQL's [numeric scale functions](https://www.postgresql.org/docs/17/functions-math.html).
D133/D134 preserve the original contract mismatches and reproduced numeric loss.

Currency becomes permanently locked when financial data is first inserted or
updated. This includes a zero-balance account, a pending receipt, a scheduled
amount and an explicitly priced shopping item. Unpriced shopping content and
categories do not lock it. Failed transactions roll back the lock. Removing the
last financial row does not reset it; renaming the budget or retaining the same
currency is allowed. No conversion occurs.

The durable `budget_guards.currency_locked` value is recovery-critical metadata.
Phase 05 must include it in complete backup/restore and independent recovery;
reconstructing it solely from remaining financial rows would lose its meaning.
The budget parent key is locked before its private guard to order currency
changes against first financial entry. Later RPCs still need authorized expected
version/currency validation so stale client inputs cannot silently change units.

## Transfer coherence

Migration `0018_transfer_invariants` derives an internal flow `category_type`
from its referenced category under a key lock. A composite foreign key preserves
that agreement within one budget, and a check constraint relates the type to
destination presence. Income and expense flows have no destination;
transfer flows require a distinct same-budget destination account. Changing a
category cannot invalidate its existing flows. A flow can atomically change both
category and destination to another valid combination. Its identity and budget
remain immutable.

The internal type is always read from the actual category, overriding a supplied
value. It belongs to the raw database contract and is omitted from application
inputs. Income/expense category changes cascade the internal type while retaining
the destination check. PostgreSQL [foreign keys](https://www.postgresql.org/docs/17/ddl-constraints.html#DDL-CONSTRAINTS-FK)
enforce the cross-table relation in both directions. The tests include concurrent
category changes and flow creation under Read Committed and Repeatable Read.

An earlier indexed generated category discriminator caused deadlocks in both
existing category-reparent races. D130 preserves the failed run and diagnostic.
The final design uses the existing category identity/type key, avoiding that
additional indexed generated column and preserving the strict race expectations.

## Remaining work

Authorized account creation, metadata and absolute balance adjustment with exact
account totals are implemented below. Occurrence writes and receipt reversal
remain pending. Budget metadata commands now
implement atomic owner creation, versions and durable receipts as described
below. Trusted fixtures can still construct internal rows directly; application
roles cannot bypass the command. Remaining financial obligations stay in 02.3
and their feature/protocol owners.

Default direct access stays denied while the controlled APIs are built. No
browser, adapter, packaged desktop, full hosted financial operation or backup
acceptance result follows from these SQL protections alone. D106 remains open
for financial RPC, adapter and import enforcement.

## Receipt links and occurrence membership

The next 02.3 increment adds migrations `0019_receipt_link_invariants` and
`0020_occurrence_membership`. Duplicate and adjustment links each form an acyclic
same-budget chain. A private budget guard serializes link decisions, including
opposing concurrent edits. Valid chains and explicit detachment remain allowed;
deleting an original clears its live links without deleting unrelated receipts.
Receipt identity and budget remain immutable. These links do not authorize or
calculate a financial posting.

Linked schedule-position state must match its history's schedule, position and status.
Migration `0154` additionally represents explicitly removed History with a null
marker reference. Its closed state remains, and a serialized deferred constraint
forbids any History at that budget/schedule/position, including concurrent writes
under repeatable-read isolation. Complete reads declare these removed positions
explicitly; ordinary missing History still fails validation. Native backup recovery
applies the same invariant under content version 3. Migration `0156` implements
atomic authorized removal with preserved account state, detached actual manual
payments, safe version successors and exact idempotent receipts. Later timing and
amount edits, plus schedule/flow removal, preserve these payments without
fabricating another archive.
Adapter ownership and mounted delivery remain pending in the
[deletion contract](history-deletion.md).
Transactions, receipt history associations and occurrence changes must identify
the matching history occurrence, rather than merely share its budget. Live flow
and schedule references must agree when present. History identity, budget and
original schedule/position cannot change. Deleting live flows, schedules,
accounts or categories preserves stored labels, amounts and historical occurrence
IDs. Migration `0022` extends that retention proof with complete snapshot checks
and a typed mapper below. The resolution/restoration boundary is described below;
scheduled manual History creation uses the resolution/skip boundary below. The
A116 audit establishes no independent free-form History editing operation.

A source identity can outlive its transaction. While linked, deferred composite
foreign keys require both directions to identify the same pair at commit, and
one source identity can have at most one transaction. Atomic creation/linking is
allowed; incomplete or mismatched pairs fail. Deleting the transaction clears
the live link while preserving its source namespace/key. Distinct legitimate
transactions with identical dates and amounts remain allowed. Import collision,
re-import, request replay and financial effect decisions still belong to the
authorized command/import protocols.

## Complete retained history snapshots

Migration `0022_history_snapshots` enforces the strict shared history read
contract in `packages/core/src/history.ts`. Account snapshots retain identity,
name, type and nullable icon name. Category snapshots also retain direction,
nullable palette index and one original parent label. Schedule snapshots retain
original schedule/flow identities, nonnegative safe-integer planned amount and
the complete one-time, weekly or monthly timing union. Unknown/missing keys,
invalid UUIDs/dates, fractional or unsafe numbers and invalid ancestry fail.
Selections are stored sorted and unique; the shared timing parser performs that
normalization before persistence. Exact integral JSON decimal/exponent spellings
remain valid after range checking.

Live account/category/flow/destination references must agree with their stored
identities while present. Transfers require a distinct destination snapshot.
Snapshots remain complete after live references become null. History names are
nonempty, timestamps have UTC-representable years and exact millisecond precision,
and stored monetary signs are retained rather than inferred from current labels.

The private `eb_private.fn_history_json` mapper returns the complete camel-case
entity, explicit nulls, exact safe money, ISO dates, UTC millisecond timestamps
and ordered transaction IDs. It returns no row for a foreign budget or unknown
history ID. Database fixtures parse its actual result with `historyEntitySchema`,
including a non-UTC session and non-ISO database date display. The mapper has no
client execution grant and does not authorize access by itself. Callers must
authenticate and authorize within the same transaction. Authorized
History reads and the resolution/restoration boundary below provide scoped
scheduled History creation, reversal, versions and receipts. See the
[A116 operation audit](../plans/migration/evidence/06.4-history-creation-audit.md).

## Authorized budget metadata commands

Migration `0025_budget_commands` exposes `public.fn_budget_mutate(request)` to
authenticated hosted callers and the local application role. It derives the
actor from the existing live-session/implicit-identity boundary and requires
instance membership. An ordinary approved member can create a budget and become
its owner atomically. Update and delete require current budget ownership; view,
edit and unrelated instance administration confer no such right. Anonymous and
service-role execution remain denied. All direct table DML remains denied.

The strict shared command schema permits only `budget.create`, `budget.update`
and `budget.delete`. Creation requires explicit name/currency and defaults the
two supported flags to false. Updates preserve omitted fields and reject null
for nonnullable values. Names are trimmed and limited to 200 Unicode characters,
matching database character length; NUL and unpaired surrogates are rejected.
Entity IDs, actor, ownership, generated status, timestamps and version increments
come from the trusted boundary. Asset selection and full budget content
operations retain their feature owners.

Update/delete compare the positive safe `expectedVersion` after authorization
and locking. An accepted write advances the entity version, budget revision,
authorized personal budget-list revisions, identifier-only changes and delivery
intents in one transaction. Deletion also versions any cleared selected-budget
setting and records its invalidation. Exhausted versions or revisions roll back
the entire operation. The server timestamp is recorded with the write; the RPC
response is usable only after the transaction commits. Delivery execution is
still a phase 04 responsibility.

A permanent version mismatch uses SQLSTATE `P0001` and stable message
`EB_VERSION_CONFLICT`. Adapters must map that message to the typed conflict
state; they must not retry the unchanged expected version. Genuine database
serialization failures retain `40001`. This avoids the custom-`40001` retry
behavior described in [Supabase troubleshooting](https://supabase.com/docs/guides/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b).

A receipt is keyed by authenticated actor and `requestId`. Its internal SHA-256
covers the normalized command, including creation defaults and integral expected
version normalization. This is separate from the shared entity-hash protocol.
An identical retry returns the original result without new entities, revisions
or events. Different input with the same actor/request ID fails. Entity receipts
require current ownership on replay; a caller's own deletion tombstone remains
replayable after removal. A deleted budget cannot be recreated by retrying its
old creation request. Historical scope/receipt rows intentionally survive
resource deletion.

Deletion currently permits empty budgets only. Any feature content, retained
file/backup reference, invitation, notification or job requires its later
disposal protocol. This is an explicit dependency conflict, not a silent cascade
through unsupported content. Local mutations fail closed with
`EB_RECOVERY_REQUIRED` until phase 05 supplies verified recovery enrollment;
there is no bypass switch. Hosted RPC success does not establish local readiness.

## Authorization and lifecycle lock order

Migrations `0023_identity_lock_order` and hosted-only `0024` acquire the identity
serialization row in statement-level triggers before affected tuple locks. Shared
membership, user lifecycle and budget deletion use this order; hosted Auth ban,
soft deletion and deletion join it. Commands take the same identity lock before
authorization and then lock the budget parent before dependency reads/writes.
The existing row guards retain their ownership checks. PostgreSQL documents
[statement trigger ordering](https://www.postgresql.org/docs/17/trigger-definition.html)
and the need for a consistent [lock acquisition order](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-DEADLOCKS).

D139 preserves the reproduced row-lock/identity-lock deadlock. Eight ordered
local/hosted-shaped lifecycle races and eight actual command race scenarios
cover both Read Committed and Repeatable Read. Concurrent revocation either
follows an already authorized commit or prevents the later mutation; stale
Repeatable Read snapshots abort. Deadlocks are rejected outcomes. The shared
identity lock intentionally serializes these short database transactions; no
network operation occurs while it is held.

## Authorized account commands and aggregate safety

Migration `0026_account_commands` exposes `public.fn_account_mutate(request)`
for account creation, metadata updates and dedicated absolute balance adjustment.
It requires a live approved identity and current budget edit/owner permission
in the same transaction. Unrelated instance administration, view access, service
credentials and direct table writes cannot bypass that boundary. Local execution
still requires phase 05 recovery enrollment. Bank-link changes and account
replacement/dependent deletion are not exposed by these commands; they remain
06/09 obligations.

Creation requires a name and explicit signed integer minor-unit balance. The
default type is checking, nullable description/icon fields default to null, and
an omitted rank is assigned after the highest existing rank under the budget
lock. Names share the budget's Unicode normalization and 200-character bound;
a unique index preserves case-insensitive account names within each budget
using explicit `pg_catalog.pg_c_utf8` Unicode simple case mapping. This avoids
platform-dependent case conversion under the column/default locale. D143
preserves the reproduced accented-name duplication and correction.
Descriptions support 1,000 Unicode characters. Nullable text retains explicit
null versus empty string. Exact canonical rank strings preserve up to sixty
fractional places. Server metadata and bank-link identity are never writable
through command input.

Metadata patches cannot change balance. `account.adjustBalance` accepts the
new absolute balance, not a client-computed delta. Migration `0124` adds
`account.edit`: one complete name/description/icon/type/absolute-balance save
under one expected version. Nullable input fields are required; rank, bank links
and server metadata cannot be supplied. Validation, aggregate checks, conflict
handling and replay use the same transaction as every other account command.
Updates, edits and adjustments require
an exact positive safe expected version, derive the actor, and return complete
committed entities with explicit nullable fields and UTC millisecond times.
Permanent conflicts use `P0001`/`EB_VERSION_CONFLICT`. Current writing permission
is checked on every replay. Normalized requests share the existing actor/request
receipt namespace with budget commands, including defaults and integral money/
version normalization.

Commands take the common identity lock, then the parent/budget guard and target
account lock before any write. Each accepted command advances the account
version and budget scope revision, writes one identifier-only change and one
delivery intent, and stores its result receipt atomically. Budget metadata
version stays unchanged. Overflow, conflicting versions and duplicate names
roll back the entire operation. Creating even a zero-balance account retains
the existing permanent currency lock.

Checking, savings and grand totals are calculated from authoritative balances
with exact PostgreSQL numeric sums. Every final total must remain within the
safe integer bounds. A metadata type change is checked too. No client-authored
total or balance effect is accepted. The shared `calculateAccountTotals` uses
BigInt-backed `sumMinorUnits`; final aggregate validation is independent of input
order. Running balance calculations retain per-step validation. D142 preserves
the earlier order-dependent cancellation failure. Private mapping/total helpers
remain ungranted; authorized list reads and adapters remain pending. Future
financial/batch commands must preserve the same aggregate invariants.

## Authorized category metadata and tree commands

Migration `0027_category_commands` exposes `public.fn_category_mutate(request)`
for create/update by current approved budget editors and owners. It shares the
identity/budget lock order, durable actor/request namespace and minimal budget
change protocol with account commands. Direct DML, service-role writes, forged
actors and recursive child input remain denied. Local execution stays
recovery-required. Deletion/replacement is not yet exposed.

Creation requires explicit name and income/expense/transfer type. Description,
icon and parent default to null. Omitted order appends within the exact budget,
parent and type group; explicit canonical ranks retain their precision.
Metadata patches distinguish omission, empty text and explicit nullable clearing.
Names/descriptions use the same Unicode text bounds as accounts; name uniqueness
uses explicit `pg_catalog.pg_c_utf8` across the entire budget, including different
parents/types. The result is one complete flat category entity, not a recursive
child aggregate; children remain derived from authorized entities.

Parent selection requires the same budget and effective type. Existing database
guards reject self cycles, third levels and nesting a category that already has
children. Moving or detaching a valid child remains supported. A standalone
category can change type, including a coherent type/parent patch. Retyping a
category with children or live flows returns `EB_DEPENDENCY_CONFLICT`: dependent
retyping needs its later coherent financial protocol and must not change stored
flow meaning silently. Metadata-only edits and unchanged-type writes remain
valid for used categories.

Updates require an expected version and return server timestamps/version after
commit. Permanent conflicts use `P0001`/`EB_VERSION_CONFLICT`. Overflow and every
structural rejection roll back the entity, receipt and revision together.
Replay requires current writing permission. Category-only writes do not lock
budget currency or change the budget metadata version. Tree races under both
isolation levels require one valid outcome without accepting deadlocks.
Authorized list reads, dependent deletion, financial retyping and adapters remain
with their existing feature/protocol owners.

## Atomic category metadata and subtree editor

Migration `0129_category_editor` adds `category.edit` to the existing public
category mutation dispatcher and one private helper without application-role
execution grants. Current identity and budget authority precede exact replay.
The full root fields exclude rank and require explicit nullable values. On a type
change, the submitted child identifiers and versions must equal the complete
current child set under the budget guard. Missing, added, moved or edited children
produce a version conflict; a same-type save cannot submit children.

One statement updates the coherent parent/child tree under the existing immediate
foreign keys and two-level guards. Each affected version advances once with the
same timestamp. Root rank and every child's other metadata remain unchanged.
The existing grouped event routine records one budget revision, one delivery
intent and an identifier-only change for each updated row. The durable receipt
contains the complete affected entities and replays without another write.

Live flow or occurrence-only references on any affected category refuse type
changes, preserving posted direction until the separate financial conversion
protocol exists. Metadata edits remain allowed. Invalid hierarchy, duplicate
names, version exhaustion and revision exhaustion roll back all rows, events and
receipts. The earlier `category.update` command retains its single-row contract
and dependent-type refusal. No stored column or archive representation changes.

## Authorized flow aggregates and stable schedules

Migration `0028_flow_commands` exposes `public.fn_flow_mutate(request)` for
`flow.create` and `flow.update`. Current approved budget editors/owners can write;
an unrelated instance administrator has no implicit budget permission. Service
and anonymous execution and direct table/child DML remain denied. Local writes
remain `EB_RECOVERY_REQUIRED` until the independent recovery enrollment exists.
Authorization and mutation share one transaction and the established identity,
budget parent/guard, flow and child lock order. Root expected versions reject
stale commands with permanent `P0001`/`EB_VERSION_CONFLICT`.

Strict normalized commands reuse Unicode name/description/rank, exact money and
retained schedule timing validation. Flow names are case-insensitively unique
within the budget using explicit `pg_c_utf8`. Root flags default false and a flow
may start without schedules. Arbitrary server fields, derived category direction,
resolution arrays and matching identities are not accepted. Account/category/
transfer references must belong to the same budget; a transfer category requires
a distinct destination, and other category types prohibit one. No balance is
changed by definition editing. Automatic-payment execution is a later job, not
an effect of setting its metadata flag.

Schedule replacement is one aggregate mutation. Existing IDs must belong to the
same flow/budget; new IDs are server generated. Unchanged definitions preserve
child versions and timestamps. Changed children increment safely, and unused
removed children are deleted. Any change/removal of a schedule with occurrence
changes, history, transactions, resolution rows, receipts or receipt postings
returns `EB_DEPENDENCY_CONFLICT`. Checks include stable historical schedule IDs
when live references have been detached. Changing the flow's account, category
or destination similarly refuses existing financial dependencies, including
records whose live schedule has disappeared. Safe metadata updates, unchanged
used children and edits to independent unused children remain available.
Explicit affected-occurrence analysis, reversals, history handling and reposting
retain their 02.3/06 owners; this initial boundary does not silently erase them.

All child changes, root metadata/version, one budget revision/change/delivery and
the actor/request receipt commit together. Any invalid child, dependency,
version/revision overflow or enclosing rollback restores the entire aggregate.
Canonical amounts, integral timing fields and sorted day selections give stable
replay. The same request namespace is shared with other budget commands, and
current write permission is checked before receipt replay. Neither definitions
nor their updates delete durable import identities or historical snapshots.

Complete flat child mappers preserve exact money, date-only values, explicit
nulls and sorted resolution summaries. The public result validates against the
shared flow contract; the calculation converter reuses the existing recurrence
schemas and functions. Feature reads, root/dependent deletion, reversal/reposting,
automatic-payment jobs, adapters and UI mutation acceptance remain pending.

## Authoritative occurrence dates

Migration `0029_occurrence_dates` adds private timing normalization and direct
stable-position lookup for one-time, weekly and monthly definitions. The
position is a positive safe integer. Positions before the schedule start, beyond
the inclusive end date or beyond supported year 9999 return
`EB_OCCURRENCE_NOT_FOUND`; malformed timing/positions return `EB_INVALID_INPUT`.
Selections normalize to sorted unique integers. Month days 31 and 32 can clamp
to the same date while retaining distinct positions. An empty initial period
advances to the first active period before applying the interval, matching the
shared projection contract. Lookup uses bounded arithmetic rather than walking
all previous occurrences. Timing remains authoritative in stored definitions;
this helper is not a client-write entry point.

The private date formatter explicitly uses timestamp without time zone. History,
flow schedule entities and canonical schedule definitions share it, preserving
ISO dates even when a session's zone skipped that entire calendar day. Nulls
remain null; instant fields still format UTC milliseconds. D147 records the
implicit time-zone conversion and its regression. Application principals cannot
execute any of the three new helpers. Financial commands must derive dates using
this lookup and retain the full budget/schedule/position identity required by D146.

## Authorized manual transactions

Migration `0030_transaction_commands` adds current-owner/editor manual
create/update/delete. The current identity/membership and recovery checks,
budget guard, root flow lock and expected flow version protect the whole
financial operation. Update/delete additionally check transaction version and
full budget/flow/schedule/position ownership. Service, anonymous, view,
unapproved and unrelated callers cannot post; instance administration does not
bypass budget permission. Local writes still require the pending recovery
prerequisite. All direct table and private-helper access remains denied.

The occurrence context comes from its stored schedule and explicit overrides.
Authoritative lookup proves the stable position exists. Stored account,
category and nullable transfer overrides determine direction, with same-budget
references and distinct transfer accounts required. History or a resolved/
deleted position closes ordinary manual editing. Category retyping now also
refuses occurrence-only category references: D148 demonstrates why changing the
direction before reversal corrupts the balance. A coherent retyping/override
reposting protocol remains pending.

Manual creation posts its magnitude immediately: income credits, expense
debits, transfer debits the source and credits the destination. Updates apply
only the difference; deletion reverses that row's exact magnitude. Amounts and
all resulting account, checking, savings, grand and active-occurrence totals
must remain safe integers. Exact numeric intermediates avoid row-order overflow;
transfer totals are checked after both account changes. A zero difference does
not change account versions or attribution. Changed accounts record the live
actor, timestamp and version. Payment date and metadata never supply a balance
delta. Posting does not automatically resolve an occurrence.

Only applied manual rows without receipt/history/import links and with their
live schedule intact accept ordinary edit/delete. Reverse posting/source links
are checked too, so changing a source label alone cannot bypass protection.
Receipt, deferred/inert, imported, detached and archived operations retain their
explicit later protocols. Source identities and unrelated transactions are not
deleted as incidental cleanup. Matching content is not a deduplication key;
separate legitimate identical payments remain separate.

The existing one-entity change helper delegates to a private grouped helper.
One successful command advances one budget revision and creates ordered,
identifier-only flow/transaction/changed-account records plus one durable
delivery intent. Deletion includes a versioned transaction tombstone. The
complete committed response and canonical input hash are retained in the shared
actor/request namespace. Replay checks current writer permission, returns the
same receipt and does not repeat effects; changed input rejects. Permanent
expected-version conflicts use `P0001`/`EB_VERSION_CONFLICT`. Any authorization,
input, dependency, aggregate, version/revision or outer-transaction failure rolls
back balances, rows, receipts and change records together.

The focused SQL suite covers full principal and reference boundaries, income/
expense/transfer direction, overrides, nullable fields, dates, exact limits,
partial updates, zero changes, stable identities, grouped events, replay,
protected links and complete rollback. Ten synchronized scenarios cover retries,
competing writes, revocation, cross-flow account overflow and absolute balance
adjustment under Read Committed and Repeatable Read. Deadlocks do not count as
success. No SQL coverage percentage or adapter/product acceptance is claimed.

## Authorized occurrence overrides

`0031_occurrence_changes` exposes `fn_occurrence_mutate(jsonb)` for current budget
owners/editors. Anonymous/service calls, direct DML and private effect-helper
execution remain denied; local financial writes remain recovery-gated. The
identity lock precedes the budget/flow/account locks, and current authority is
checked before request replay. Canonical request receipts share the existing
actor namespace. Update/reset compare both root and override versions, validate
the complete occurrence identity, and refuse closed history or resolution rows.

Set/inherit actions preserve explicit null clearing. Financial context comes
from stored definitions plus the resulting overrides. Changing account,
category or transfer destination reverses and reposts the exact sum of applied
manual payments; planned-amount/metadata edits do not repost payments. The
transaction identities and versions remain unchanged. Protected receipt/import
rows, reverse posting links, attached receipts and detached/incoherent rows
refuse financial reassignment until their dedicated protocols are implemented.

The private account-delta helper validates every account and integer delta,
combines deltas per account, locks in stable order and updates only nonzero net
deltas. Internal deltas may exceed the safe wire bound: swapping transfer sides
can change a valid balance from negative maximum to positive maximum. Every
final individual balance, checking/savings subtotal and grand total must remain
safe. Validation occurs after the complete combined effect; no unsafe stored
value is committed. Versions, timestamps, events, delivery and receipts roll
back with every failed boundary. Reset returns a versioned override tombstone.

The 45 occurrence database cases include null/inheritance, full field mapping,
transfer swaps at the integer limit, four-account reassignment, exact replays,
foreign references, closed history, receipt/import protection, exhaustion and
overflow rollback. Eight synchronized scenarios cover duplicate/competing
changes, writer revocation and concurrent manual posting under both supported
isolation levels. The broader corrected run passes 146 cases in five files.
Full-gate and hosted evidence remain separately recorded in the phase evidence.

## Authorized occurrence resolution and restoration

`0032_occurrence_resolution` exposes narrowly granted
`fn_resolution_mutate(jsonb)`. It uses current actor/membership checks,
identity-before-budget locking, canonical receipts and permanent stale-version
errors. Resolve/skip require an open authoritative occurrence; unresolve requires
the exact live history/flow/schedule/position, matching frozen schedule and
resolution marker. Protected receipt/import rows, attached receipts, reverse
posting links and detached or incoherent transaction membership fail closed.
Their dedicated lifecycle protocols remain later work.

History snapshots and signed amounts come from stored definitions, overrides
and exact transaction sums. Resolving without transactions applies the effective
planned magnitude once. Existing applied manual payments retain their original
balance impact during resolve, skip and restore. Skipping creates no additional
financial effect. Unresolve reverses only a no-transaction resolved amount when
`reverseBalance` is true; false deliberately retains that balance change.
Transfers apply/reverse both sides. All final individual/group totals are safe.

Every archival update includes budget, flow, schedule and position. Transaction
IDs persist while their history link, version and timestamp advance once.
Restoration clears links before removing the matching marker/history, validates
the restored financial context against the frozen original, and returns a
versioned history tombstone. Affected schedule and root flow versions advance
once; unrelated schedules and equal positions remain unchanged. Each command
commits one grouped revision with complete entities and minimal durable events.
Every failure rolls back financial, archival, version, event and receipt state.

The corrected five-file run passes 172 cases, including 51 resolution cases
and ten synchronized scenarios under both isolation levels. It exercises the
full payment/resolve/undo/delete journey, same-flow equal-position schedules,
maximum transfer magnitudes, frozen snapshots, explicit paid/null fields,
missing/foreign/stale targets, protected dependencies, overflow and exhaustion.
Concurrent duplicate resolve/undo, resolve versus skip/posting, and membership
revocation preserve one coherent result. Full-gate and hosted evidence are
tracked separately in the phase record.
