# Budget financial collection reads

## Selected-history archived payments

`readHistoryTransactions(context, { budgetId, historyId, expectedVersion,
expectedScopeRevision })` reads complete actual archived payment entities for one
history record. The caller pins both versions from its complete occurrence read;
the adapter never silently rebases them. Original history remains in that complete
snapshot, and durable undo intent verifies exact payment membership and values.

Shared migration `0148` adds hardened stable `fn_history_transactions_read`.
Each page checks current session, instance membership and budget reader authority.
Missing and foreign history return the same not-found response. Stale history or
scope versions return a conflict. View/Edit/Owner can inspect protected payments;
existing mutation authorization still refuses protected rows.

The raw request adds nullable `afterId`. Responses include minimal history target
metadata, current permission/revision, exact total, cursor/next cursor and at most
100 actual transaction entities. Existing page-byte/envelope protections apply.
A cursor must belong to this history; no total-count quota is imposed. Strict
assembly requires ascending unique rows, stable target/versions/permission/counts
and a complete traversal. It handles empty and detached history without inventing
payment values. Shared pure count progression also serves complete occurrence reads.

The platform owns sequential transport, cancellation, request cleanup and retired
session fencing; publication occurs only after complete assembly and a final scope
check. Errors remain distinct from successful empty results. Deferred native
transport explicitly reports unavailable. See the
[archived-payment evidence](../plans/migration/evidence/06.4-history-transactions.md).

## Coherent occurrence snapshot

`readBudgetOccurrences(context, { budgetId })` returns current accounts,
categories, complete flow/schedule aggregates, occurrence changes, open payments
and frozen history with one budget permission and scope revision. It includes
payments without customization rows. Archived payments and detached current
payments are excluded from open inputs; inert payments retain their identity but
do not contribute to projection. Historical transaction IDs and frozen context
remain authoritative. Every current closed marker requires matching history.

Shared migration `0146` adds the stable hardened `fn_budget_occurrences_read`
endpoint. Each page rechecks the current authenticated session, instance membership
and budget reader permission using the existing private context helper. View,
Edit and Owner can read; unrelated administrators cannot. Private family selection
and existing entity serializers run only behind that authority. No row, balance,
revision, event, mutation receipt, table privilege or backup format changes.

The raw request has `budgetId`, one of six explicit `family` values, nullable
`afterId` and nullable `expectedScopeRevision`. Continuations require the expected
revision and an existing cursor in that same budget and family. A committed writer
makes stale continuations fail. Rows sort by canonical UUID. Each response echoes
the cursor and includes an exact total and next cursor. Pages contain at most 100
records and normally stay below 1 MiB, accounting for UTF-8 bytes and envelope
space. A single larger record may use the existing 8 MiB transport envelope; an
individual record that cannot fit is refused, never truncated. There is no total
resource-count quota.

The platform admits at most three concurrent family traversals. Pure contracts
validate advancing cursors, stable counts, complete families, unique identities,
parent relationships, closed history and one permission/revision before exposing
the complete snapshot. Revision or assembly disagreement permits one full restart;
persistent disagreement is a retryable error. Failure or cancellation aborts sibling
requests, fences late replies and releases owned request slots, including when a
transport ignores cancellation. Session and connection changes invalidate the
work. Deferred native dispatch remains explicitly unavailable.

`projectBudgetOccurrences` maps validated persisted rows into the shared
history-aware projection. Existing integer-money, date and occurrence calculators
own the financial behavior. Due-date bounds apply to open occurrences; all supplied
history remains separate for explicit consumer filtering. This read and projection
are prerequisites for scoped Planner state and retained UI.

## Retained occurrence lifetime

`createBudgetOccurrenceCollection` begins with current entry authority and revision
but no financial snapshot. Loading therefore differs from a complete empty read.
Concurrent refresh callers share one request. A successful read replaces all six
families together after strict validation; it cannot move behind the entry or last
complete revision. The copied result is deeply frozen before retention.

Refreshing retains the previous complete snapshot with an explicit refreshing
flag. Transient failure retains it with an error status and sanitized error; it
does not represent fresh successful data. An explicit refresh can retry. Denied,
unauthenticated or membership-required results remove financial data and authority;
the revoked collection cannot be restored by a late reply. Disposal interrupts
noncooperative requests, clears data and listeners, and drains pending work.

`createBudgetOccurrenceSession` reuses the existing budget collection lifetime and
convergence owner. Entry replacement, budget switch or session shutdown retires the
old collection and subscription. Cursor gaps reestablish the entry baseline before
a new complete read. Existing bounded subscription/read retries, foreground refresh
and periodic reconciliation repair silent event loss. Read-only occurrence state
owns no mutations or journal entries. Browser-session composition installs this
owner beside accounts, categories and flows, retires it during session teardown,
and waits for old owned work before admitting a replacement budget entry.

Session reconciliation uses one active read batch and at most six waiting batches.
Independent reads inside a batch still start concurrently; transport admission and
retry bounds are unchanged. Entry prerequisites, personal refresh, financial
cursor reads and public collection refreshes share this owner. Manual and
convergence refreshes coalesce. A cursor batch releases its admission before
joining the collection refresh, avoiding nested queue waits. Aborted queued work
is removed immediately. Generic active effects reject immediately but retain
admission until settlement; self-interrupting collections preserve the terminal
authority failure that caused their synchronous teardown. Changed personal
settings refresh bootstrap before dependent personal reads.

Document departure cancels owned work on both before-unload and page-hide events.
Persisted page restoration reselects the remembered connection without clearing
credential storage. Retired realtime clients receive an inert closed transport;
credential, decode and failure callbacks are fenced to their exact client.
The vendor's retained window listeners are a separate unresolved dependency
cleanup candidate, D1289, not evidence of complete vendor listener removal.

## Browser Planner and first-empty navigation

Open Budget uses the coherent entry destination: Accounts, Categories, Flows,
then Planner. A retryable entry failure is not an empty setup destination.
Financial tabs remain scrollable when translated enlarged labels exceed the
available width. Mounted element-size observation and an owned viewport-resize
listener keep the active tab within that scroll viewport, including rapid returns
to the previous width. Disposal removes both signals and the scheduled frame.
Planner observes the session-owned occurrence collection and
projects only complete snapshots. Loading, empty, refreshing, marked stale error
and denied states remain distinct. Revocation removes financial rows.
Session retirement cancels reads at unload announcement and actual page hiding,
with reconnection on persisted restoration. Archive Save links target an owned
hidden frame for the validated same-origin attachment URL. The frame remains
mounted throughout delivery and is removed with its dialog. This preserves native
streaming without unloading the financial page or retiring its active session.
Background maintenance retains its early signal.

The initial grid and calendar share selected occurrence identity and search.
Running balances and group totals use the complete projection before filtering.
Retained amount, moved-date, progress, category and balance cells use shared pure
utilities. Account headings and flow actions reuse existing committed editors.
Refresh after dismissal waits for the React/Ionic removal lifecycle. Calendar
viewed date and session-time-zone today remain separate; nested date browsing
commits only a chosen day. More-events and settings dialogs use the shared modal
layout. English and Spanish catalogs cover these controls.

Planner mode, forecast years, row-header grouping, calendar daily limit and grid
layout use the existing instance/person-scoped device preferences. Validated
storage completes before publication; failures retain the prior choice and expose
retry. Calendar period view and selected date remain local to the current visit.
Old records without Planner fields remain valid.

Planner keeps one mounted page under `/budgets/:budgetId/planner` while optional
`grid` and `calendar` segments select the view. An explicit supported mode takes
precedence over saved preferences without rewriting them; absent or unknown modes
use the saved mode, then grid. Invalid budget paths or extra segments are refused.
Changing view saves the preference before replacing the route, including retry.
Search and selection survive mode navigation and native back/forward changes.

A link with exactly one canonical lowercase `itemId` and one real date-only
`dueDate` targets the flow and original due date. Selection waits for coherent
current-budget rows; focus uses the occurrence's current payment date. Unmatched
links can become applicable after a later coherent read. Any changed query resets
link tracking, including invalid/unmatched queries, while ordinary refreshes do
not replay an applied link. New matching targets take precedence over a previous
selection. Actual view changes reveal the current selection after the grid or
calendar mounts; a retried preference save follows the same lifecycle. Grid
scrolling uses its registered API module and a focus revision, including rows
outside the rendered viewport. The mounted calendar also remembers consumed
focus revisions, so manually selecting away and back cannot replay an old link
or undo month browsing. Scope replacement cannot revive retired rows.

Calendar daily limits are 3, 5, 10, 20, 30 or all events, with a visible checkmark
on the saved choice. The offline navigation shell accepts only the existing
allowlisted roots and scoped Planner paths; archive and API paths remain excluded.
Native encrypted downloads keep their owned frame and attachment handling.

The portable Planner schema preserves exact optional/null layout facts, fractional
widths, source-budget/account identities and inactive historical columns. Active
layout resolution includes only current account references; it never revives
historical references, even when an account ID matches a live row. Capturing a
complete active layout preserves foreign and historical facts. Reset changes only
the current active layout. Measured widths and column moves preserve unrelated
pinning, sorting and flex metadata. Columns and Row Headers share the standard
settings dialog and existing measured-layout hook.

Hosted migration `0147` extends private device capture/adoption helpers. Explicit
export opt-in captures these choices, including effective defaults for untouched
Planner preferences, without modifying live user settings or scoped device storage. Old
device payloads that omit Planner choices preserve server settings; an explicit
empty Planner object resets them. Recovery offers preferences only after complete
selected projection, validates serialized JSON and numeric bounds, and uses the
projected remapped live/historical account identities. Adoption remains explicit
and scoped to the replacement device. No new archive format or public RPC is added.

Occurrence editing, resolution and historical screens, plus their dependent
toolbar actions, remain subsequent dependencies; this does not complete Planner parity.

## Flows selected by base account or category

`listFlowReferences(context, { budgetId, reference: { kind, id } })` accepts
`account` or `category` and a strict identifier. It uses the existing authorized
`flow.list` transport with only `{ budgetId }`, validates the complete response,
and then selects exact base references through shared pure code. An account query
matches the primary `accountId` only; incoming transfer accounts are excluded.
A category query matches only `categoryId`, excluding descendants and occurrence
overrides. A valid missing or foreign reference produces an empty selection in
the authorized budget. Denied budget access remains a distinct error.

The result preserves permission, scope revision, complete schedules/closed markers
and the collection's established numeric-rank/identifier order. It adds the exact
`reference` descriptor so a partial result fails the canonical complete-collection
schema. Request, row and returned descriptor ownership are detached. Invalid rows
anywhere in the original collection cause failure, including rows that would not
match the filter. Selection runs within the existing response-validation boundary,
with its session lease, cancellation, bounded deadline and guaranteed cleanup.

No new RPC, database migration, storage field or collection owner is introduced.
Deferred native reads retain explicit capability refusal before dispatch. This
implements A091/A092's shared read boundary, not a new mounted control or packaged
native support. See [executed evidence](../plans/migration/evidence/06.4-flow-reference-read.md).

## Independent financial collections

The platform exposes `listAccounts`, `listCategories` and `listFlows` for the
current authenticated hosted session. Each accepts only `{ budgetId }` and returns
that budget identifier, the current budget permission, its nonnegative scope
revision and a complete `items` collection. The existing account, category and
flow schemas validate every entity. Item identifiers are unique and every item
must belong to the returned budget; the adapter also correlates that budget with
the request. Unknown fields, unsafe financial values and malformed responses are
rejected before publication.

Shared migration `0123` adds `fn_accounts_read`, `fn_categories_read` and
`fn_flows_read`. Each hardened definer routine calls the private
`fn_budget_contents_context` validator. The current actor must be authenticated,
have active instance membership and have access to the target budget. View, Edit
and Owner can read; instance administration does not confer budget access. Missing
and inaccessible targets share the denied result. The request cannot supply an
actor, permission or revision. Anonymous and service-role execution is revoked;
client roles cannot call the private helper.

Authorization, budget revision, rows and schedule children use the calling
statement's snapshot through stable functions. Collections sort by numeric rank
then identifier. Existing SQL serializers preserve integer minor units, date-only
schedule fields, UTC instants and entity versions. The reads add no stored field,
mutation, event or backup format; existing financial entity inventories continue
to apply.

The adapter starts independent requests without a shared serial queue. Each uses
the existing instance/person lease, bounded deadline, cancellation and guaranteed
slot cleanup. Wrong-scope or malformed replies become retryable read errors.
Changing the session invalidates late replies. Deferred native reads return
capability unavailable before dispatch; this is a website/PWA implementation
boundary and requires no GCP.

These reads are prerequisites for financial entry and account/category screens.
They do not make grid selection a financial navigation action or declare an
unimplemented destination complete. The next entry controller must start required
reads concurrently, discard stale budget work and distinguish setup requirements
from denied and retryable error states.

## Current whole-budget deletion review

`readBudgetDeletionImpact(context, { budgetId })` dispatches
`budget-deletion.read` to `fn_budget_deletion_read`. One stable authorized snapshot
returns the budget version, budget revision, current owner count and twelve
financial collection counts. Only current owners may inspect it; co-owners can
see the count needed for a refusal. Edit/view access and unrelated instance
administration confer no deletion-review authority. Session or membership
revocation remains distinct from empty content or a retryable transport error.

The separate resource group counts budget-owned files, distinct images with
unexpired or permanent pins, all backup generations, published generations,
queued/running/retry-wait jobs, uncertain jobs and enabled schedules. Published
counts describe catalog state, not independently verified downloadable bytes.
Expired holds do not count as pins, multiple pins do not duplicate an image, and
personal or other-budget resources are excluded. No resource identities or
credentials are returned. The read changes no financial, resource or delivery row.

Strict shared schemas reject extra authority fields, malformed or unsafe counts,
inconsistent subset counts and mismatched budget responses. Parsed values are
detached. The shared adapter fences retired sessions/connections and aborted or
expired requests before publication, releases admission for retry, and refuses
this deferred native capability before dispatch.

This snapshot does not authorize deletion. The current mutation still refuses
populated budgets. The later disposal transaction must recheck sole ownership,
root version, financial revision and independent resource state, preserve existing
encrypted backups and recovery authority, and dispose live resources atomically.
See [executed read evidence](../plans/migration/evidence/06.4-budget-deletion-read.md)
and [disposal audit](../plans/migration/evidence/06.4-budget-disposal-audit.md).

## Current account deletion impact

`readAccountDeletionImpact` accepts only `{ budgetId, accountId }`. Current budget
owners/editors receive the exact account, scope revision, counts and ordered
replacement accounts from one stable statement snapshot. Linked-bank accounts
require ownership. The strict schema checks complete nonnegative safe counts,
same-budget unique replacements and request correlation; the normal session
lease, deadline, cancellation and cleanup apply.

Flows count once when the account is their source, destination or an occurrence
override. Schedules, occurrence changes, transactions and retained history count
through the affected live flow/schedule graph; detached history directly referring
to the account also counts. Replacement eligibility rejects self-transfers from
both base and effective override contexts, respecting explicit null destinations.
This read does not authorize or commit a deletion. The command below rechecks
the reviewed state. The retained confirmation uses this snapshot and states historical retention
explicitly.
No stored field, event or recovery format changes with this read.

## Current category deletion impact

`readCategoryDeletionImpact` accepts only `{ budgetId, categoryId }`. One stable
statement checks the current session, instance membership and budget Edit/Owner
permission, then returns the exact category, its current version, budget revision,
separate reference counts and full eligible replacement snapshots. Viewers and
unrelated instance administrators cannot inspect this deletion analysis. Missing
and inaccessible targets share the denied result.

Counts distinguish direct children, base flows filed under the category,
occurrence changes explicitly overriding that category, and historical rows whose
live category link still names it. Historical rows count even when their live flow
or schedule link is detached. Override-only references never inflate the base-flow
count. Replacement choices are unique, from the same budget and financial type,
and exclude the target and its children; other roots and leaves remain eligible.

The strict schema rejects unsafe counts, malformed entities and ineligible
replacement snapshots. The adapter independently correlates the requested category
and budget, scopes the read to the current session, cancels stale responses and
releases bounded request slots after failure or timeout. Deferred native reads
return capability unavailable before IPC. This is a website/PWA boundary and
requires no GCP.

These counts describe current references; they neither authorize nor perform a
deletion. The subsequent transaction must recheck its reviewed versions, budget
revision, reference graph and current write permissions together. No stored field,
financial value, event or archive format changes with this read.

## Atomic flow deletion

`flow.delete` requires the reviewed flow version and budget revision, and an
explicit nullable replacement containing a different same-budget flow ID and its
reviewed version. A replacement moves only product mappings; it never moves
schedules, history, payments or receipt sync rules. Null explicitly removes those
mappings. The unchanged replacement does not acquire a new version.

The existing public dispatcher checks the current session, instance membership and
budget Edit/Owner authority before receipt replay or mutation. Under the identity
and budget guards, the private deletion helper checks the reviewed versions and
current references, locks affected rows in stable order and refuses exhausted
versions. Missing or inaccessible targets are denied. A missing replacement is a
missing-reference error. Any changed review, constraint failure or revision
exhaustion rolls back the entire operation.

Schedules, occurrence customizations, resolved/deleted position markers and
flow-specific sync rules are removed. History, transactions, receipts and postings
retain their immutable occurrence keys, financial amounts, source identities,
archived links and snapshots. Only their live references detach, with one version
and timestamp update for each changed row. Already detached marker history stays
byte-for-byte unchanged. Account balances and their applied contributions remain
unchanged. Existing protected transaction and historical undo boundaries continue
to apply; deletion does not introduce a new way to reverse detached payments.

One committed revision contains supported flow, occurrence-change, history and
transaction hints and a budget invalidation. The aggregate flow deletion covers
its schedules; the invalidation covers receipt and mapping consumers without
inventing unsupported hint kinds. The flow collection receives exactly one
scoped tombstone and no unrelated financial entities. The durable receipt binds
the request, flow, budget, next root version and next reviewed revision. Current
authority is checked again when replaying an already committed request.

Immutable collection tombstones fence delayed upserts until a complete current
read replaces them. Optimistic deletion hides only the target and reserves the
flow collection while its outcome is pending. The existing scoped journal stores
the complete request before dispatch and retains uncertain outcomes across reload.
Recovery retries that exact command without replaying stale optimism. No stored
field, archive format, table DML privilege or external capability is added.

## Current flow deletion impact

`readFlowDeletionImpact` accepts only `{ budgetId, flowId }`. Current budget
owners/editors receive one stable authorized statement snapshot: the exact complete
flow aggregate, budget revision, dependency counts, changed-attribute counts and
ordered replacement summaries. Each replacement contains its ID, budget, name,
category and version; other flows in the same budget are eligible product-mapping
reassignment choices. The read excludes the target and foreign budgets. Missing
and inaccessible targets share the denied result; instance administration does
not confer budget access.

Counts distinguish schedules, occurrence customizations, resolved/deleted markers,
retained history, transactions, linked receipts, receipt postings, mapped products
and receipt sync rules. History counts through live flow/schedule/change links or
current schedule-position references, so detached live links do not hide retained
marker history. Multiple paths count a historical row only once. Already detached
records with no current reference are outside this impact snapshot; their absence
does not authorize deleting them. Customization counts cover all ten supported
override fields, including explicit null overrides. One customization can change
several attributes, so attribute counts are not summed as a count of records.

The strict shared schema validates safe nonnegative counts, exact schedule/marker
counts against the aggregate, bounded per-attribute counts, and unique same-budget
replacement identities. The adapter independently correlates the requested flow
and budget and applies the existing session lease, cancellation, bounded deadline
and guaranteed request-slot cleanup. Malformed or wrong-scope responses become
retryable read errors. Deferred native dispatch remains explicitly unavailable;
this boundary does not block website/PWA work or require GCP.

This read changes no row, balance, revision, delivery record or archive format.
It provides information for review, not a deletion authorization token. The later
atomic deletion/reassignment command must recheck the current writer, reviewed
versions, scope revision and dependencies together before changing anything.

## Current schedule deletion impact

`readScheduleDeletionImpact` accepts only `{ budgetId, flowId, scheduleId }` and
routes through `schedule-deletion.read` to `fn_schedule_deletion_read`. Current
budget owners/editors receive one stable authorized snapshot of the complete
flow aggregate, budget revision, exact schedule identity and its dependency
counts. Missing, foreign and mismatched targets share the denied result;
instance administration alone provides no budget access.

Counts cover target-schedule occurrence changes, resolved/deleted markers,
history, transactions, linked receipts and receipt postings. Other schedules in
the same flow are excluded from these counts. Historical and financial records
are identified by immutable budget/schedule identity, so partially or fully
detached live links do not hide them. A row reached by several links is counted
once. These retained-record counts do not imply deletion or balance reversal.
Flow-wide product mappings and receipt sync rules are not schedule dependencies.

The strict shared schema validates nonnegative safe counts, aggregate ownership,
target presence and exact marker counts. The adapter correlates all three request
identities and retains session fencing, caller cancellation, bounded deadlines
and guaranteed request-slot cleanup. Malformed or mismatched snapshots become
retryable read errors. Deferred native dispatch remains explicitly unavailable;
the shared SQL function exists in both catalogs.

Shared migration `0137` adds this read with explicit execution grants and a fixed
search path. It writes no financial, reference, revision or delivery row and
changes no stored field or archive format. The read is review information only.
The explicit schedule operation rechecks authority, versions, revision and
dependencies in its complete flow transaction, as described below.

## Schedule timing classification dependency

Shared pure classification treats every changed starting position as a reset,
before considering equal, extended or cleared end bounds. The affected-record
analysis therefore includes all target positions for that change, while excluding
other schedules. Existing cadence, inclusive truncation and unchanged-extension
semantics remain. This is analysis only: it does not authorize dependent edits or
replace persisted historical guards with the analysis's filtered marker arrays.
The reviewed operation below preserves those guards. The
[history-aware pure composition](core-utilities.md#open-occurrences-and-frozen-history)
now excludes closed identities before current calculation and returns frozen
history separately. Authorized coherent reads and Planner consumers remain required.

## Atomic reviewed schedule removal

`flow.update` accepts optional `scheduleRemovals` containing the reviewed budget
revision and a nonempty unique list of schedule IDs with expected child versions.
Every reviewed child must be absent from the complete `patch.schedules` array.
Ordinary updates retain their existing dependency refusal. No removal review is
accepted on another command or without the complete schedule patch.

Shared migration `0138` keeps authorization, the budget lock, root version and
financial metadata eligibility checks in the existing transaction. The private
helper checks the current scope revision and exact same-budget, same-flow child
membership and versions. Current authority is checked before exact receipt replay;
changed request contents cannot reuse an earlier request ID.

Only reviewed definitions, occurrence customizations and position markers are
removed. History loses obsolete live-schedule and customization links; payments,
receipts and postings lose their obsolete live-schedule links. Changed surviving
rows advance once. Immutable schedule/position identities, existing flow links,
historical snapshots, financial contributions, source/import associations and
receipt-posting relationships survive. Fully detached records remain unchanged.
Sibling schedules and flow-wide product mappings and matching rules survive.

Cleanup and the complete remaining save commit together. A later invalid child,
unreviewed dependent omission, stale review, permission refusal or overflow rolls
back every prepared change, including revision, delivery and receipt rows. Timing
changes to retained dependent schedules require the separate explicit timing
review below; removal review alone does not authorize them.

One revision carries supported occurrence-change, history and transaction hints,
the complete flow aggregate and budget invalidation for receipt consumers. The
exact receipt contains the saved aggregate at the next reviewed revision. Existing
scoped collection/journal recovery retries the same complete command after a lost
response, including when a reload already observes the removed child absent.
No stored financial field, archive format, public RPC or dependency is added.

## Preserved open-payment context during removal

Shared migration `0139` archives open payments before schedule, flow or
non-replacement account removal clears their live definitions and customizations.
One private helper reuses the authoritative occurrence context, schedule definition
and category snapshot contracts. Each affected open occurrence receives one fully
detached deleted-history row, retaining its effective source/category/transfer
identities and labels, name, description, due/payment dates and original schedule.
The existing transaction gains its history link; source, receipt, immutable
occurrence identity, date, amount and balance state remain unchanged.

The archive's signed amount reflects applied contributions only. Deferred/inert
values remain on their payment rows without inventing a balance effect. Multiple
payments share one occurrence archive; different positions retain separate
contexts. Safe aggregate bounds are checked before insertion. No balance is
reversed, applied again or moved. Existing closed history remains authoritative;
already detached payments are preserved without inventing missing old context.
No new reopenable marker is created for a removed definition.

Callers retain their existing budget authorization, guard, stable locks, complete
rollback and one version advance for each affected payment. Each new history row
starts at version one and adds exactly one supported hint to the same operation's
revision/delivery/receipt. The helper grants no client execution rights. Account
replacement and category deletion retain their established live-reference and
contribution rules; deleting a category later cannot alter the detached snapshot.
Existing portable history/transaction profiles capture and restore these archives,
including identity remapping, without changing the archive format.

## Retained schedule deletion review

The flow editor reads current schedule impact before staging a persisted child
removal. The readable bilingual dialog shows the affected customization/history,
payment and receipt records, explains staging until Save and keeps unknown reads
distinct from empty counts. Unsaved children need no stored read. Canceling before
Save changes no financial row; the complete save owns reviewed cleanup.

The pure review helper requires the exact omitted child set, unique reviews and
matching budget, flow, root version, child versions and scope revision. Mixed
reviews enter explicit conflict review before dispatch. A SQL conflict refreshes
related collections and reads every current persisted omission in concurrent
batches of three. The shared retry owner retries transient admission refusal once
after admitted reads settle. A newly observed child absent from the draft is shown
in that review before retry. Failure keeps retry disabled until a complete fresh
review succeeds.

The nested dialog owns the parent Save/close controls. Session and permission
changes retire both dialog ownership and outstanding reads, and late results
cannot alter another draft child. An uncertain save preserves the original command
and request ID for journal recovery in the editor or after reload. Its cancellation
does not imply undoing a potentially committed write.

## Budget-entry lifetime

`BrowserSession.ready().budgetEntry` owns a single active financial opening for
that instance and person. `open` starts account/category/flow reads concurrently;
repeating the same pending opening coalesces. A coherent snapshot requires equal
budget identifiers, permissions and revisions. One complete reread can reconcile
an ordinary concurrent change; a second mismatch exposes a bounded retryable
error. Required setup chooses the first empty Accounts, Categories or Flows
segment, otherwise Planner.

A budget switch clears the old snapshot and cancels its work immediately. New
reads wait for the canceled opening to settle so it releases shared adapter slots.
Close followed immediately by reopen follows the same rule. Errors abort unfinished
siblings, clear financial data and preserve denied/authentication/membership states
separately from retryable errors. Explicit retry cannot reuse a failed promise.
Late responses and reentrant selection/disposal cannot publish into a newer
opening. Sign-out, group changes and session teardown dispose the controller;
a fresh sign-in receives a new idle controller.

The entry result is parsed into detached data with a readonly root and readonly
collection arrays. It does not persist budget selection, mutate financial records,
or subscribe financial routes to live updates. Those consumers must use the
existing navigation mutation, financial mutation pipeline and convergence boundary
as their retained screens are implemented. No route placeholder is treated as a
completed destination.

## Account mutation state

The scoped account collection consumes a validated full account read and the
shared mutation pipeline. It confirms create, metadata update, atomic editor save and absolute balance
adjustment only from a committed receipt matching the request ID, budget, target,
next safe version and requested fields. Creation must return version one and no
bank link. Defaulted and normalized input fields are compared after schema parsing.
A malformed or unrelated response is an unknown write outcome, never confirmed data.

Presentation drafts remain separate from complete confirmed entities. New drafts
have no invented committed version or timestamps. Exact decimal ranks determine
order; unranked creation drafts follow ranked rows. Reads and writes retain integer
minor units and existing server authorization. View access cannot start a new write.
A denied read or write clears financial rows and authority immediately; recovery
records remain scoped to their original instance, person and budget.

Each request is persisted atomically before dispatch in the browser journal.
Uncertain delivery retains the original command and identifier across reload;
recovered commands do not optimistically rewrite current rows. Explicit retry
reuses the same request, and only a correlated receipt or definite rejection
retires it. Corrupt storage and failed persistence block new writes until explicit
recovery. A failed journal removal does not reverse a committed receipt: cleanup
remains pending and must succeed before new writes. Read/write journal bounds agree.

The latest accepted individual receipt and the latest complete read have separate
revision markers. Out-of-order receipts reconcile each entity's version, while a
receipt at or below the latest complete read cannot resurrect a missing account.
Reads below a known receipt revision are rejected as stale. Convergence must use
the complete-read marker so an individual write cannot hide unrelated changes.
Reads started before local mutation are fenced; identical reads and in-flight
writes coalesce. Closing the lifetime clears observers and financial state, cancels
work and rejects late publication without erasing durable uncertain requests.

The collection delegates active lifetime and Realtime composition to the owner
below. Account deletion uses the same durable mutation transport.
The retained route, editor and grid consume this boundary as described below.

## Category mutation state

The scoped category collection applies the same shared mutation pipeline to
`category.create`, `category.update`, `category.edit` and `category.reorder`. A committed result must match the exact
request, budget, target, next safe version and every normalized submitted field,
including type, parent, icon and precise rank. Creation requires version one.
Malformed or unrelated receipts remain uncertain writes. The adapter enforces
this correlation before releasing the result to consumers.

Complete reads require unique same-budget categories in a valid two-level tree.
Every non-root category references an existing top-level parent of the same type;
missing parents, cycles and grandchildren are rejected before publication. Exact
rank and identifier ordering is stable. Individual receipts reconcile versions
without assuming a preceding parent receipt has already arrived. Complete-read
and latest-receipt revisions remain separate, fencing stale reads and replay of
categories removed by a newer complete read.

Optimistic creation and metadata/parent changes remain presentation-only. New
rows have no invented committed version, and viewer or revoked authority never
produces writable drafts. The browser journal scopes each atomic request to its
instance, person and budget, persists before dispatch and preserves exact uncertain
commands across reload. Recovery publishes confirmed reads without replaying old
optimistic drafts. Corrupt storage, conflicting saved request identity and failed
cleanup block new writes until explicit recovery. Definite denial clears financial
rows; closing the lifetime cancels work and rejects late publication while keeping
durable recovery records. Reads/writes coalesce and read generations fence old
responses. Active-budget composition and retained tree/editor consumers follow
this collection boundary in the next checkpoint.

## Atomic category ordering

`category.reorder` moves one identified category within its current financial type.
Its complete ordered list carries every category identifier, expected version and
desired parent in that type group. The server requires exact current membership
and versions under the budget lock. Only the dragged category may change parent;
every parent must be a same-type root in the reviewed group. Root subtrees can move
as a unit, but roots with children cannot become children. Hidden search siblings
remain in the complete command.

One SQL statement assigns integer ranks from list position and advances all group
versions. Names, descriptions, icons, financial type, creation times and other type
groups remain unchanged. Existing flows, occurrence overrides and balances remain
intact. Current authority precedes exact replay. Invalid membership, stale versions,
invalid parents and overflow leave no partial ranks, parent changes, events or
receipts. One grouped revision/delivery confirms the complete affected entity set.
The private helper has no application execution grants.

The pure move projection derives the complete tree from confirmed rows, preserving
hidden neighbors and avoiding floating midpoint ranks. Receipts must match every
requested identity, next safe version, parent, type and derived rank regardless of
response order. Optimism changes ranks/parents without inventing versions. Any
pending category mutation in this budget blocks ordering, and ordering blocks other
category writes until resolved. Unknown commands survive journal reopening without
applying stale optimism; explicit retry sends the exact stored request.

The retained category tree exposes pointer, touch and keyboard dragging through
its icon handle. The complete rows and visible neighbors are pinned at pickup;
filtered and collapsed items stay in the complete command. Keyboard arrows change
position/depth, Space drops and Escape cancels. Invalid nesting or cross-type
moves leave data unchanged and explain the refusal. A conflict refreshes current
rows and requires a new gesture. The pending save retains row identity and focus;
authority, route, dialog and search changes cancel the gesture. Cleanup invalidates
the pinned review so a late sensor release cannot dispatch a retired move. All instructions,
announcements and warnings are available in English and Spanish.

## Atomic category editor

`category.edit` submits complete name, description, icon, type and parent fields
under the root's current version. Rank remains unchanged. Changing the type
requires every current child's identifier and version; unchanged-type saves
require an empty child list. The SQL transaction validates the complete current
child set, updates the root and children together and emits one grouped revision.
Child names, descriptions, icons, ranks and creation times remain intact. Live
flow and occurrence-only dependencies still refuse retyping until their coherent
financial reposting protocol is implemented.

A receipt must contain exactly the requested root and reviewed children, each at
its next safe version and in the same budget. Every root field must match, and
every child must retain the root parent and acquire the requested type. Receipt
order does not determine identity. Existing create/update receipts remain strictly
single-entity. A parent edit owns every reviewed child's mutation resource until
its outcome is known, preventing overlapping local edits in either direction.
Optimistic rows present the full type change without inventing committed versions;
reopening retains current confirmed rows and exact uncertain recovery.

The scoped category journal uses the transport's eight-MiB UTF-8 byte bound for
both reads and writes. This is an operational payload bound, not a category-count
quota. Storage failure still blocks dispatch; corrupt records are retained for
explicit recovery. No new transport operation, stored field or backup format is
introduced. The retained category screen consumes this boundary in the next
checkpoint.

## Active budget accounts

`BrowserSession.ready().budgetAccounts` follows the entry controller independently
of page mount. A coherent ready entry creates one scoped account collection and
its journal; loading another budget, closing the entry, invalidation or sign-out
immediately disposes the previous collection, subscription, foreground observer
and timers. Replacement entry awaits the canceled account read/write and cursor
settlement before its three independent reads, preserving the shared adapter's
existing slot bound. The wait itself remains cancelable. Late responses cannot
publish into a replacement budget. Journal
setup failure is visible and bounded; unavailable storage permits reads but blocks
financial writes before dispatch.

The existing convergence controller subscribes to the budget scope. Hints trigger
authorized cursor and account reads; a thirty-second periodic request repairs
silent event loss, and foreground recovery requests another read. Local write
settlement requests reconciliation as well. Convergence advances only from the
collection's complete-read revision, preserving unrelated concurrent accounts.
Without Realtime, the same authorized periodic/foreground reads still run.

A restore hint, explicit budget invalidation or any cursor resync requires a new
coherent account/category/flow entry. Missing history may conceal a restore, so
account-only refresh is insufficient. Repeated resync without progress exposes
explicit retry. Explicit invalidations may reopen at successive revisions, while
a repeated invalidation at the same revision remains bounded. The durable journal
survives reopening.

A budget-specific denial invalidates that financial entry while retaining the
usable authenticated shell. Unauthenticated and membership-required results also
invalidate BrowserSession's ready capabilities. This applies to initial entry
failure as well as subsequent reads or writes. Error messages remain catalog
codes, never raw transport or storage diagnostics.

The entry snapshot remains the opening baseline; account UI subscribes to the
active collection for current rows and permissions.

## Active budget categories and shared financial lifetime

`BrowserSession.ready().budgetCategories` follows the same coherent entry as
`budgetAccounts`. Both delegate lifetime ownership to one shared platform factory;
their typed constructors supply collection validation and scoped journals. Ready
capabilities include both controllers. Loading another budget, closing financial
entry, access denial, sign-out or disposal immediately clears both collections and
cancels their subscriptions, foreground observers, timers and requests.

Replacement entry awaits settlement from both canceled collections and their
cursor reads before admitting its three independent reads. The existing four-call
adapter bound remains unchanged. Exact uncertain account and category commands
survive independently in their own scoped journals, including after sign-out and
fresh sign-in. Late responses cannot publish into a replacement budget. Missing
mutation storage permits reads while blocking new category writes before dispatch.
An invalid complete category tree invalidates financial entry and exposes explicit
retry after corrected data arrives.

Each collection reconciles authorized complete reads through the existing
convergence controller. Hosted observers share the private budget channel. Hints,
periodic reads, foreground return and settled local writes refresh current rows;
complete-read revisions remain separate from individual receipts. Restore and
budget invalidation reopen all financial contents once through the shared entry,
while successive new revisions can reopen again. Existing bounded repeated-resync
and session-wide authority handling remain intact. During a pending save, current
cursor authorization still runs, while its complete collection read waits until
settlement. The last complete-read revision remains unchanged; settlement retries
the fresh read without reporting an ordinary save as a connection interruption.
The retained category screen consumes this session boundary.

## Retained account route and editor

The Budgets toolbar's Accounts action opens `/budgets/:budgetId/accounts` after
persisting the selected budget with the existing navigation command. Missing
metadata loads concurrently with navigation prerequisites. An uncertain selection
requires explicit replay of its original request before financial entry. An
explicit retry refreshes stale selection versions; missing metadata and denied
reads become bounded error states. Leaving the route closes financial work even
when the Ionic outlet retains its page. Full first-empty setup navigation and the
Categories, Flows and Planner destinations remain separate work.

The account grid consumes the session-owned collection, preserving confirmed
rows, optimistic drafts, current authority and live reconciliation. Search matches
account names case-insensitively and preserves rank order. Whitespace-only search
is empty; spaces in a nonblank query remain literal. Search counts use the retained
header badge. Grid columns and settings use the retained presentation and persist
independently from budget-grid settings for the instance and person.

Creation and editing use the shared modal and mutation pipeline. Opening pins
the newest confirmed account, currency and format locale. Money uses shared exact
minor-unit conversion; an edit saves all editor fields atomically. Bank-linked
account types remain disabled. View access has no Save action; losing write rights
closes an existing draft or conflict dialog. Unknown outcomes freeze the draft
and retry the exact journaled command, including after reload. Definite rejection
releases the draft for correction. Repeated version conflicts retain the draft,
read current committed fields and require an explicit reviewed-version retry.

The icon picker keeps selection and search local until Save and resets them on
cancel/reopen. Its bundled catalog has typed English/Spanish labels and search
synonyms. Unknown stored icon identifiers are preserved with a fallback glyph;
personal icon-set editing is not established by this default catalog.

Hosted migration `0125` extends the existing private grid-layout validator to
accept independent account columns in personal export and restore. It adds no
object, grant or financial field and does not change the archive version. Shared
grid schemas reject duplicate columns, invalid widths and
unknown fields. Storage failure preserves the prior visible layout and offers
retry. Categories and
complete 06.2 acceptance remain open.

## Atomic account ordering

`account.reorder` carries a complete unique list of account identifiers and their
expected versions. Shared migration `0126` checks current writer authority,
complete same-budget membership and every expected version under the existing
budget lock. Canonical integer ranks and all next versions commit together with
one batch revision, delivery intent and durable receipt. Rebalancing handles ties
and exhausted fractional precision. Financial fields and bank links stay unchanged;
missing or stale members and version/revision overflow roll back the whole write.
Replay checks current authority and returns the original normalized receipt.

Multi-account receipts validate every identifier, next version and requested
position. Existing single-account commands retain exact one-entity correlation.
State merges each version independently while preserving the complete-read fence.
The scoped journal, exact unknown-outcome retry and separate optimistic rows are
shared with the editor. No archive field or event payload kind is added: existing
account upserts carry each new version with a distinct ordinal in one revision.

The grid maps filtered drop targets into the full confirmed order. Dragging and
icon interaction select a row; ordinary row and keyboard activation toggle it.
An uncertain order blocks further writes until explicit replay. A version conflict
refreshes current rows and leaves a translated notice; another drag creates a new
request with current versions. There is no automatic resubmission of a stale order.

## Transactional account deletion

`account.delete` requires the reviewed account version, full budget scope revision
and an explicit nullable replacement `{ accountId, expectedVersion }`. It accepts
no actor, client-derived amounts or counts. Shared migration `0128` performs
current identity/writer checks and acquires the existing budget lock before exact
replay or mutation. A linked target requires current ownership, including replay
after deletion. Versions and replacement eligibility are rechecked before effects.

Replacement moves base and occurrence-only account references while keeping flow
and schedule identities. Only the stored contribution of live, applied, unarchived
payments follows the replacement, so later payment reversal remains correct.
Opening balance and archived effects do not transfer. A zero net contribution
does not increment the replacement account. All surviving totals stay within safe
integer bounds; any failure rolls back every effect.

Without replacement, affected flows, schedules, occurrence changes, positions and
flow mappings/rules are removed. Recorded transactions, historical snapshots,
receipts and postings remain, with obsolete live references detached. Surviving
account balances do not change: deleting a definition does not reverse payments.
Both paths retain frozen history labels, dates, amounts and occurrence identity.

The removed account is detached from receipts, source identities, import batches
and bank transactions. Pending/review/committing imports become cancelled; finished
imports keep their state. Immutable source namespaces/keys and matching/payment
associations survive, preventing duplicate imports. The linked bank account and
connection remain. Every affected version is checked and incremented once where
needed. One revision/delivery carries account deletion, dependent changes and a
budget invalidation for complete financial/receipt/bank consumer refresh.

The strict committed receipt contains one account tombstone and at most one
surviving replacement row. Its target, versions and reviewed revision are bound
to the request. The tombstone retains the bank link only for current-owner replay
checks; scope events do not expose it. Immutable per-account tombstone versions
reject late upsert receipts until a newer complete read. Optimistic removal hides
the target without inventing replacement balances. Exact uncertain-request
recovery works after reopening an empty account collection.

Real captured removal and replacement graphs pass staging, identity/history
mapping, projection and materialization into native database rows. Restored
balances, history, transaction/receipt/posting/source links and cancelled imports
are independently checked. No stored field or archive format changes.

## Retained account deletion confirmation

The Accounts toolbar and editor open the retained `StandardModalLayout` with
readable fonts, current authorized impact, a replacement selector and the bottom
Delete Account action. Analysis failure blocks deletion and exposes a bounded
retry. The first eligible replacement is selected when flows exist; self-transfer
options are visibly disabled. Removing flows requires the explicit alternate
choice whenever replacement is available. English/Spanish copy distinguishes
removed definitions from retained payments/history and explains balance effects
and unfinished imports.

Confirmation binds the displayed account/replacement versions and complete scope
revision. A version conflict fetches fresh impact, resets the choice to its safe
default and requires another explicit confirmation. Definite failures keep a
visible error. An unknown outcome pins the original command and choice; retry
checks that request, and durable recovery remains available after dialog closure,
financial reentry or browser reload. The account page uses deletion-specific
recovery copy. Permission loss, budget replacement, target disappearance and
sign-out close the dialog and cancel its observations. Loading analysis can be
closed; an active write owns the modal busy state and guaranteed cleanup.

## Retained category editor and financial route

Accounts and Categories share route opening, confirmed budget selection and
session-owned collection lifetimes. Navigation, read errors, denied state and
uncertain selection remain distinct. Leaving or replacing the route drains stale
reads; current viewer rights allow inspection and live write-access loss closes
the editor and conflict review.

The category form pins the complete root/child review at opening. Creating from
a selected child uses its top-level parent and inherited type. Parent choices are
same-budget, same-type roots excluding the category itself; a root with children
cannot select a parent. Changing a root type reviews and commits its complete
child set through the existing atomic command. Conflicts require a fresh explicit
review; unknown outcomes preserve the exact original request through reload.
Financial dependencies still refuse retyping until the coherent posting protocol
exists, while same-type metadata changes remain available.

Name search retains matching ancestors, scoped palette colors use the complete
collection, and collapse, keyboard/icon selection and touch opening retain the
action target. A post-touch compatibility click cannot deselect the row while its
editor is open. English/Spanish forms use the shared modal layout. Retained ordering
uses the complete transaction above. Deletion/replacement and first-empty navigation
remain the next phase owners; no unimplemented destination is presented as completed.

## Current schedule timing review

`readScheduleTimingImpact` accepts `{ budgetId, flowId, scheduleId, timing }`.
Shared migration `0140` reads current writer authority, scope revision and the
complete flow aggregate with child versions in one stable statement snapshot.
The canonical proposal and its reset/truncate/unchanged classification are
returned with counts of affected customizations, resolved/deleted markers,
history, transactions, receipts and postings. Reset affects every stable position;
truncation affects only positions beyond the inclusive cutoff; unchanged timing
reports zero affected records. Detached records retain schedule/position identity.

The strict response recomputes classification, validates target membership and
marker counts, and correlates the exact canonical proposal. Calendar counts are
bounded without enumerating a projection, retain duplicate clamped dates and
reject unsafe position totals. Materialized projection limits remain unchanged.
The adapter retains session cancellation, deadlines and admission cleanup.

This read is preparation for an explicit operation. It does not clear historical
guards, rewrite payment context, authorize a write or permit existing dependent
amount/timing edits. The explicit operations below own those writes; retained
editor review remains required. No stored field, event, archive format or UI
changes in this read slice.

## Mixed flow edits preserve pre-edit archive labels

Migration `0141` archives removed schedules' open payments before the same complete
save updates root labels. A payment retains the effective inherited or overridden
name/description from the reviewed definition, while the surviving flow receives
its edited labels. The original authority, reference, version and revision checks
still apply. A later root constraint failure rolls back archival and all dependent
cleanup. Financial values, existing frozen history and exact replay are unchanged.

## Atomic reviewed schedule timing

Shared migration `0142` extends `flow.update` with optional `scheduleTimings`:
one expected scope revision and a nonempty unique list of `scheduleId`,
`expectedVersion` and exact canonical proposed `timing`. Each target remains in
the complete `patch.schedules` array with that proposal. Timing and removal reviews
must use the same revision and disjoint targets. Additions and root metadata can
share the save. A timing review alone does not authorize a dependent amount change. The amount
operation below provides its separate review; financial root-context changes
remain independently refused.

Current authority, budget lock, root/child versions, same-flow membership and
revision are checked in the write transaction. The private helper recomputes
reset/truncation from the stored definition. Reset affects all target positions;
truncation affects only positions beyond the inclusive cutoff. Extension or
clearing an end bound leaves existing occurrence context intact. An identical
proposal is not accepted as a timing operation.

Before changing definitions or inherited labels, affected open payments receive
frozen historical context. Affected history, payment, receipt and posting rows
lose obsolete live links; affected customizations are removed. Changed surviving
rows advance once. Existing snapshots, financial values, account contributions,
source/import identities and receipt associations survive. Existing closed
position guards remain; any historical key missing a guard gets one, including
newly archived partial payments. Schedule IDs and positions are never recycled to
make an old historical key actionable. Fully detached history stays detached even
when a later edit restores its original timing. Legacy detached payments lacking
a trustworthy archive retain the dependency refusal; no context is invented.

Unaffected history retains undo only when the stored and current non-timing
schedule fields agree and the historical position remains compatible. Cadence or
starting-position resets, affected truncation positions and detached history do
not regain undo. All existing live identity, historical guard, permission,
version, financial-reference and protected-payment checks still apply. A safe
end-bound edit does not bypass linked receipt protection.

Cleanup, the complete save, supported history/transaction/customization hints,
flow aggregate and budget invalidation share one revision, delivery and receipt.
Any later error rolls back the entire operation. Receipt validation checks exact
proposals, next reviewed child versions and the next reviewed revision. Lost
committed replies recover through the existing scoped adapter, collection and
durable journal by retrying the identical command. Restored portable data retains
frozen history, guards and financial associations beside the changed live timing.

This operation changes no stored field, archive format or dependency. Retained
amount and inline timing editors are described below; history-aware occurrence
consumers remain required before feature acceptance.

## Atomic reviewed schedule amounts

Shared migration `0143` adds `scheduleAmounts` to a complete `flow.update` save.
A nonempty unique list binds each retained schedule ID, current child version and
exact safe nonnegative proposed amount to one reviewed scope revision. The amount
must match the retained child in `patch.schedules`. All removal/timing/amount
reviews share a revision. A target reviewed for both timing and amount uses the
same current child version and advances only once; removal targets remain disjoint.

The existing actor, budget lock, root-version and financial root-context checks
remain. Before cleanup, the writer checks amount and timing eligibility separately
against the original dependencies. Reviewing one dimension cannot authorize the
other or erase the evidence needed to refuse it. A private helper checks amount
review versions, scope and membership, rejects a redundant unchanged amount and
repairs any missing guard for a historical key. Legacy detached payments lacking
trustworthy historical context retain refusal.

An amount-only edit changes the planned amount. Existing history and budgeted
snapshots, customizations, payments, balances, source/import identities and receipt
associations remain unchanged, including their versions and live links. Explicit
occurrence amount overrides keep their values; open occurrences without an override
use the new plan. Resolved and deleted positions remain closed.

Undo reverses the frozen historical contribution when requested. It does not use
the newly planned amount to compute reversal. Existing paid transactions remain
applied and reopen with their unchanged payment values. The reopened occurrence
then uses the current planned or overridden amount. Historical identity, live links,
closed guards, compatible timing, current authority/versions, original financial
references and protected receipts/payments continue to govern whether undo is safe.
A timing reset never gains undo merely because an amount review accompanies it.

The complete save and its flow/budget refresh commit in one revision/delivery/
receipt. Mixed timing cleanup archives pre-edit amounts and context. Later failure
rolls back all changes, including repaired historical guards. Exact receipt and
journal recovery bind the original reviews, child advances and scope revision.

## Retained amount editing

Migration `0144` corrects reviewed flow saves to emit ordinary budget `upsert`
refresh hints. A `budget/invalidate` requests complete entry replacement and
would discard a concurrent editor before its explicit conflict retry. Restore,
explicit invalidation and cursor resync keep their complete-entry behavior.

The existing flow editor includes an exact amount review for every persisted
schedule whose normalized amount differs from the selected complete baseline.
Anonymous additions and unchanged amounts need no amount review. The pure
assembler binds current child versions and rejects missing retained identities,
unsafe values and malformed review boundaries. Form command assembly accepts one
coherent review object for removals, timing and amounts; new flows cannot carry
persisted-child reviews.

An amount-only save uses the collection's latest confirmed scope revision. A
mixed removal save retains the explicitly reviewed removal revision, so a stale
destructive review cannot silently become current. Conflicts preserve the draft
and require the existing explicit fresh aggregate review. Only a newly assembled
save receives refreshed versions and a new request ID; an uncertain submitted
command retains its exact original reviews and request through retry or reload.

Amount entry retains its current fields, currency formatting, keyboard behavior
and English/Spanish labels. No additional confirmation is needed because the
operation preserves recorded values. Canceling the draft sends no mutation.
Viewer presentation and live permission loss remain under the existing editor
lifetime. Inline timing review follows below; history-aware occurrence consumers
remain required.

## Informational schedule overview

`readFlowScheduleOverview` accepts only `{ budgetId, flowId }`. Shared migration
`0145` returns the current complete flow aggregate, budget permission, scope
revision and one customization count for each schedule from one stable authorized
snapshot. The exact unique schedule/count set includes zero counts. Each stored
occurrence customization counts once, regardless of how many fields it overrides;
resolved/deleted position counts remain available from the aggregate's existing
closed arrays. No financial, reference, revision, delivery or receipt row changes.

Current budget owners, editors and viewers may read this information. Instance
administration alone grants no budget access; expired sessions, revoked membership
or budget access, and mismatched budget/flow targets are refused. The response is
strictly validated and correlated to the requested budget and flow. Admission,
deadlines, caller/session cancellation and late-response fencing use the existing
platform boundary. Native financial reads retain their explicit unavailable state
until that adapter is implemented and verified.

This overview supplies informational counts for the retained editor. It grants no
write or review authority and cannot accept a proposed timing change. The existing
timing and deletion impact endpoints remain writer-only; their current exact
proposals and revisions still govern explicit operation review. The retained
inline editor below consumes this informational read.

## Retained inline timing review

The mounted flow editor reads one current informational overview and shows
recurring customization/closed counts to all budget readers. Failed or pending
reads remain distinct from zero. Only writers request exact timing consequences.
A changed persisted proposal displays those consequences after the range note
and before starting-position controls. Final Save accepts the displayed proposal;
there is no separate timing-confirmation modal.

Canonical timing changes, including extended or cleared end bounds, bind exact
child identities, child/root versions and one current scope. The pure assembler
rejects absent, duplicate, foreign, stale or incoherent reviews. A mixed save keeps
timing and removal reviews at the same accepted revision; amount review uses that
revision. It never upgrades a previously accepted removal merely because a newer
scope was observed. Unchanged/new children require no timing review.

Name and amount entry, including unfinished money input, do not restart unchanged
timing reads. Obsolete proposals, scope changes, cancellation, permission loss and
sign-out invalidate owned reads and fence late replies. Mixed removal/timing work
shares a three-call admission bound and one transient retry. Save stays disabled
while required timing review is pending or failed; informational failure alone
does not authorize or veto an otherwise valid write.

A newer aggregate or refused stale write enters explicit conflict review. Retry
requires a complete fresh coherent review. Use Server Version remains available
once the current aggregate is loaded even if the draft contains a removed child
or a review fails. Missing retained identities are never recreated or silently
dropped. Uncertain writes retain the identical command and review through editor
retry and reload recovery.

English and Spanish copy distinguishes customization removal, affected record
counts and inclusive truncation. History, payments, balances, receipt associations
and closed-position guards remain preserved; affected live links are retired while
original context survives. Unchanged extensions/cleared bounds explain preservation.
Frontend is `0.0.112`; no migration or archive-format change accompanies this UI.
