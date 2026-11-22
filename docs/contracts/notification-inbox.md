# Personal notification history

Status: the 07.1 reader, platform, scoped-state, read-command SQL, command-platform and scoped-action dependencies are verified. The hosted owner
serves immutable pages through the authenticated DataAdapter. See [reader evidence](../plans/migration/evidence/07.1-notification-inbox-read.md),
[platform evidence](../plans/migration/evidence/07.1-notification-inbox-platform.md) and
[state evidence](../plans/migration/evidence/07.1-notification-inbox-state.md).
[Read-command SQL evidence](../plans/migration/evidence/07.1-notification-read-commands.md) covers
exact personal acknowledgements. [Command platform evidence](../plans/migration/evidence/07.1-notification-read-platform.md)
covers authenticated mutations and durable recovery. [Scoped action evidence](../plans/migration/evidence/07.1-notification-read-state.md)
adds exact optimistic display and current reconciliation. Captured bulk actions, browser composition
and retained mounted UI are verified below. Outbound delivery and diagnostics remain separate later
requirements; full notification acceptance is not claimed.

## History and authority

`notificationInboxItemSchema` exposes versioned personal history using the existing
notice, bill-due digest and system-text contracts. Digest validation preserves exact
integer minor units and separate totals for each currency. Unknown fields, unsupported
payload versions and malformed content are rejected. System text stays literal text.

Live and historical budget IDs are mutually exclusive, as are live and historical
invitation IDs. Historical actor and resource snapshots convey no current access.
Personal history remains readable after budget access is removed; the reader never
fetches current financial rows to enrich those facts. Invitation responses remain
private historical metadata, including accepted, declined and declined-and-blocked
outcomes. A response requires an action timestamp and an invitation notice kind.

Neither history nor an invitation ID authorizes a response or financial navigation.
The existing pending-offer capability still supplies current identity, role and version
for explicit invitation consent. Current budget access must authorize navigation.
Private blocking and delivery suppression do not erase retained personal history.

## Authenticated pages

`fn_notifications_read` derives the recipient from the current identity and requires
current instance membership. It accepts only `after` and `expectedScopeRevision`.
Clients cannot select another recipient, expand the projection or choose a resource
quota. The shared implementation uses the implicit local identity or hosted Auth
boundary already selected by the installation.

The response carries the actor, personal revision, echoed cursor, next cursor, total
and unread counts, and validated items. Ordering is creation time descending, then
ID ascending, matching the existing inbox index. A continuation requires the observed
personal revision and a cursor that identifies an existing row owned by the actor at
that exact timestamp. Revision drift returns a conflict before cursor lookup. A
missing or foreign cursor is denied without disclosing another recipient's metadata.

Pages contain at most 100 items and target 1 MiB of actual UTF-8 JSON, including the
envelope and a complete next cursor. One larger valid notice may occupy a page up to
8 MiB. An oversized single notice produces an error, never a successful truncation.
These operational bounds do not cap retained notification counts. Invalid own content
fails the read; invalid content belonging to another recipient is not inspected.

The strict page schema rejects duplicate IDs, incorrect ordering, contradictory counts
and mismatched next cursors. `matchesNotificationInboxPage` also binds actor, original
cursor and expected revision. `advanceNotificationInboxPage` reuses shared exact
page-progress accounting to reject incomplete or mixed traversals without introducing
a total resource quota. It does not mutate the supplied request or page.

## SQL boundary and remaining work

Shared migration 0187 adds the reader and installs the same three existing payload
validators on both runtimes. Earlier restore migrations installed those validators
only for hosted databases; their validation behavior is retained. The reader is stable,
uses a hardened definer search path, and grants execution only to the authenticated or
restricted local application role. Direct validator execution and notification table
reads/writes remain unavailable to those clients. Reading never changes read state,
creates deliveries, grants access or increments personal revisions.

Database catalog generation and regression checks must cover both migration selections.
Synthetic hosted-schema SQL does not establish managed-service acceptance, and local
SQL does not establish packaged desktop acceptance. Backup content remains version 3;
no stored-data shape or recovery format changes in this dependency.

The existing realtime delivery dispatcher publishes change hints. User notification
delivery remains separate and must recheck live authority, recipient preferences,
private blocking and optional channel configuration before sending. Captured bulk actions and retained UI are verified below. Outbound delivery remains required
before complete notification acceptance.

## Platform read boundary

`DataAdapter.readNotificationInbox(context, request, options)` validates a strict request and
captures detached context and cursor values before dispatch. The named `notifications.read`
operation maps to the existing authenticated `fn_notifications_read` endpoint. The shared hosted
transport uses the selected person's credential, prevents redirects, bounds JSON bytes and keeps
credentials out of cached requests. This operation is read-only.

The adapter revalidates the returned page and binds its actor, cursor and expected personal
revision to the original request. Malformed or mismatched replies produce a retryable error;
they never become an empty successful history. SQL denial, membership/session loss and revision
conflict retain their typed outcomes. Cancellation, session replacement and timeout abort the
old read and release admission and timers. A retry must be explicit.

Local adapter dispatch and both deferred native transports return capability unavailable before
credential retrieval or IPC. Shared local SQL validation is separate from packaged native
integration. Current pages do not mark anything read, authorize invitation responses or grant
access to historical budgets. Read state, authenticated commands and scoped writes are verified; captured bulk actions and mounted UI are verified below.

## Scoped private history

`createNotificationInboxSession` captures the hosted context, data method, optional read scheduler
and parent lifetime. Its initial idle state contains no history. `refresh(minimumRevision)` reads
the first page and replaces any prior traversal. `loadMore()` explicitly reads the next owned
cursor at the same revision. Active work coalesces; a refresh supersedes a continuation. A complete
history returns its current immutable snapshot without another read. There is no automatic retry
loop or total history quota.

`assembleNotificationInboxPages` reuses existing strict pages, exact traversal accounting and
recursive snapshot freezing. Every page has the same actor, revision, total and unread counts.
Repeated identities, mixed cursors and incomplete completion are rejected. Combined read and
unread rows cannot exceed the declared totals, so a complete history has exact unread counts.
Caller-owned replies remain unchanged and cannot later mutate retained snapshots.

The owner's minimum revision never moves backward, including after close or failure. A stale,
malformed, mismatched or conflicted continuation clears all private pages. Authorization failures
produce denied state; other failures produce error state. Both differ from empty authorized
history. Recovery is an explicit refresh. Published snapshots are checked again after reentrant
subscribers run, so newer revisions or closure cannot leave a stale successful result.

`close()` cancels work and clears the view while allowing a later refresh. `invalidate()` clears
private state with a typed failure. Parent abort or `dispose()` permanently closes the lifetime,
removes listeners and prevents later effects. Replacement is installed before aborting old work;
publication checks preserve disposal or a newer transition triggered by abort callbacks. The
owner does not mark notifications read or authorize any action on historical resource IDs.

## Exact personal read-state commands

`notification.mark-read` carries a request ID and one to 100 unique notification ID/version
pairs. The bound limits one atomic request, not total history. Single-row and selected-all actions
use the same contract. Bulk processing captures the original unread selection, excludes synthesized
update notices and reports ordered partial outcomes across batches. No predicate-based server action
silently includes notices that arrived later.

Shared 0188 adds `fn_notifications_mark_read`. It derives current identity and instance membership
through the existing mutation actor and identity lock. All selected rows must belong to that actor;
instance administration grants no authority over another person's notifications. Every expected
version is checked before writing. Foreign/missing targets, stale versions and exhausted version or
revision capacity roll back the entire request. Budget access removal does not erase personal history
or prevent acknowledging it. Local SQL retains the existing recovery prerequisite.

Only selected unread rows receive a read timestamp, updated timestamp and one version increment.
Already-read timestamps and versions remain unchanged. Invitation action/response metadata, payloads
and resource grants stay intact. A changing request commits one personal revision and private
invalidation with its receipt. A pure no-op adds no invalidation unless a zero personal cursor needs
its first positive receipt revision. The same existing private invalidation helper is installed on
both schema targets with unchanged behavior and restricted execution.

Strict receipts bind actor, request ID, ordered target identities, exact changed/no-op version deltas
and changed count. Integral numeric versions are normalized before request fingerprinting. The same
actor/request/body replays the original committed receipt; changed selection, order or versions under
that request ID are refused. Current authority is checked before replay. Receipts remain historical
after row cleanup and never restore later-removed access. Account deletion removes personal history,
retains committed mutation receipts and denies subsequent replay by the deleted identity.

The platform mutation, durable journal and scoped action owner are verified below; captured bulk actions and mounted UI are verified below.
The SQL command changes no stored row shape or backup format; backup content remains version 3.

## Read-command transport and recovery journal

`DataAdapter.markNotificationsRead` accepts the strict command through the existing shared mutation
boundary. The `notification-read.mutate` operation maps to authenticated `fn_notifications_mark_read`.
Context and nested targets are validated and detached before dispatch. Returned receipts must match
the original actor, request ID, ordered selection and exact changed/no-op version deltas. A malformed
or mismatched reply after dispatch remains uncertain. Confirmed SQL refusal retains its typed error.
Cancellation or scope retirement prevents a late result from publishing and releases admission/timers.
An exact retry is explicit; no automatic replay is introduced.

The hosted transport retains its existing credential, destination, redirect and bounded-response
protections. The local adapter and both deferred native transports refuse before credentials or IPC.
Shared local SQL evidence is independent of native command integration.

`createBrowserNotificationReadJournal` stores only original request IDs and ordered notification
ID/version selections. Its namespace binds project, instance and user, preserving recovery across
connection/generation changes without crossing identities or other journal kinds. It captures that
namespace before caller context mutation and detaches nested values on write and every read.

Stored values require strict schema and key/request binding. Malformed, oversized, identity-bearing
or expanded records produce an error without deletion or overwrite. Existing request IDs cannot
acquire changed targets, order or versions. A 16 KiB serialized-input bound accommodates the full
hundred-target maximum; there is no total record quota. Storage failures remain visible. Cleanup
accepts only a validated request ID and is explicit after a trusted acknowledgement.

Actual SQL recovery leaves later content versions and newly arrived unread notices intact. Current
session, membership and identity checks still precede replay; an inaccessible historical receipt
does not justify deleting uncertain intent. The scoped owner is verified below; captured bulk actions are verified below and browser composition is verified below; mounted UI is verified below.

## Scoped read actions

`createNotificationReadSession` captures its hosted context, data/journal methods, scheduler and
parent lifetime. It composes the existing paginated inbox, shared mutation pipeline and durable
journal. Initial recovery loads strict original intent without sending a mutation or optimistically
changing history. `refresh(minimumRevision)` and `loadMore()` retain the reader's exact page/revision
contract. Failed reads withdraw history, distinguishing denied/error states from authorized empty data.

New `markRead` calls require every selected ID and observed version in the current inbox. A missing
row is denied; a changed version conflicts. Pending selections cannot overlap. Identical active
requests coalesce, while disjoint commands serialize through the personal mutation pipeline.
`optimisticNotificationReads` projects read/pending flags and decrements only exact matching unread
rows, once each. It preserves unseen counts, copies/freezes output and never fabricates read timestamps,
versions, revisions, invitation actions or financial access. Stored commands and nested target lists
remain immutable. Synchronous journal callbacks cannot recursively admit another write.

Committed receipts must match the original actor, request and ordered targets. They retire confirmed
intent and raise the minimum personal revision; fresh inbox reads determine current state. Later
content and arrivals remain intact on original retry. A committed result stays successful if current
reads or journal cleanup fail; those failures remain separately visible and retryable. Confirmed
version conflicts retain original intent for review. Uncertain results remain durable and require
explicit `retry(requestId)`; a current authorization refusal does not prove the original write failed.

`close()` cancels reads and clears private view data while preserving pending write/recovery state.
Only an explicit refresh reopens the view; refused continuation cannot reopen it after a late receipt.
Clearing a ready inbox enters loading, including between queued writes. Parent abort or disposal
retires effects, clears private memory and leaves uncertain durable records intact. Reentrant ready
subscribers, abort callbacks and journal callbacks cannot overwrite closed or newer state.

Captured bulk orchestration is verified below; browser composition is verified below and retained UI is verified below. Synthesized update
notices do not participate in persisted read commands; they remain unread until the update applies.

## Captured read batches

`notificationReadBatchCommands` captures unread persisted IDs and observed versions from a complete,
consistent inbox traversal. It requires exact total/unread counts, no next cursor and one unique
request ID for every group of at most 100 targets. It preserves original order, deeply freezes each
command and excludes read rows. Empty/all-read history creates no command. Repeated request IDs or
targets, malformed values, inconsistent counts and unfinished traversal are refused. The per-command
limit bounds atomic work; it does not cap history or the number of commands.

`markMany` validates every command against the original observed inbox before any new persistence.
It reserves all original request IDs and targets against competing actions, coalesces identical active
selections and serializes individual commands through the existing journal and mutation pipeline.
Admission remains bound to that original immutable selection when earlier receipts restart pagination.
Every SQL call independently rechecks current identity, ownership and exact versions. New arrivals
never join the batch, and changed targets are never silently rebased.

`notificationReadBatchResult` preserves original command order and exact receipt binding. Its counts
refer to selected notifications: succeeded, changed, failed and uncertain. Unbound/malformed receipts
remain uncertain. Confirmed authentication or membership loss stops later dispatch. Closing the view
preserves admitted work without reopening private history; disposal cancels unstarted requests and
leaves only dispatched uncertainty durable. Unknown writes require explicit original-request retry;
current reads and cleanup failures never rewrite a trusted committed outcome.

Progress exposes total/completed command counts and selected-target count. Reentrant subscribers
cannot replace another admitted batch or bypass target reservations. Current page reads, historical
receipts, invitation consent and current financial access remain separate contracts.

## Browser notification ownership

`createPersonalNotificationsSession` captures the authenticated context, parent lifetime, invalidation
callback, data methods, shared scheduler and project/instance/user journal namespace. Construction
recovers strict durable intent without a data read or mutation. Explicit refresh begins observation;
personal hints refresh only observed history at a monotonic revision. Closing withdraws observation,
and refused continuation cannot reopen it. Existing read/write/recovery methods preserve their exact
contracts, including original batch admission and explicit uncertain-request retry.

Current authentication, membership or ownership refusal disposes private notification state and reports
one typed invalidation to the browser. An ordinary read error stays separately retryable. Known read
authority failures retain their original typed outcome after invalidation. Parent retirement cancels
late effects and removes subscriptions without deleting uncertain durable commands. Replacement owners
recover only the same project/instance/user namespace; no automatic write occurs.

`BrowserSession.ready().notifications` is available when durable mutation storage is available. It adds
no bootstrap prerequisite or eager history request and remains stable across ordinary bootstrap refresh.
Sign-out, connection/group replacement, invalidation and disposal retire it with the existing private
state. The existing personal convergence path refreshes it after the cursor scheduler slot drains,
alongside independent sharing work. Notification errors cannot prevent that sharing refresh from
starting. All outcomes settle before the convergence clock advances or reports failure.

Acknowledging history does not respond to invitations, grant budget access or change navigation.
Current invitation consent and financial readers remain independent. Mounted translated surfaces and synthesized PWA updates are verified below; outbound delivery remains required.

## Mounted browser presentation

The authenticated `NotificationCenter` observes the existing optional owner after the current
application host commits. Its global bell dialog uses `StandardModalLayout`; queued destinations
navigate only after dismissal. Context and selection are scoped to connection, generation, instance
and user. Sign-out/current authority loss retires mounted private history while durable unknown
requests remain recoverable only in their original scope. The browser capability itself remains lazy.

The page, bell and Home share validated content and current counts. The bell counts unread notices;
Home counts all retained notices and previews at most five stored rows, with the full page reachable.
The preview bound does not cap history. Default wide selection and Home navigation do not acknowledge
a notice. Explicit list selection can mark the current unread version. Compact layouts expand inline;
wide layouts use list/detail columns after measuring the mounted container. English/Spanish copy,
locale dates and exact minor-unit currency formatting cover all fifteen stored kinds. Stored text is
rendered as plain text. Bill digests keep currencies separate and provide accessible disclosure.

Mark-all first completes one consistent traversal and captures original unread IDs/versions. Surface
retirement or a superseding refresh cancels capture before admission. Admitted batches remain owned by
the browser session and retain ordered committed, failed and uncertain target counts across page
restarts. Later arrivals are excluded. Recovery retries only the stored original command; no read,
reload or UI remount automatically replays an uncertain write. Errors and denied state are distinct
from authorized empty history, with explicit bounded refresh paths.

Invitation actions use the current invitation owner and exact consent independently of historical
notification payloads. Its controller/dialog stays mounted outside transient row presentation, so
read acknowledgement, regrouping or a history refresh cannot erase an open confirmation. Current offer
changes still invalidate consent. Historical budget links show navigation only when the current budget
reader supplies access; stored IDs and read receipts never grant financial rights.

The existing page-wide PWA owner supplies one synthesized update notice. It remains unread until
explicit application, is excluded from every persisted read command and adds one to both visible
counts. This UI creates no second service-worker owner and no implicit reload. The actual built worker
serves the notification shell offline without retaining financial history in its cache.

Phase 12.3 still owns the redacted diagnostics/error-log surface. Full notification preferences,
production and outbound delivery retain their 12.1/12.2 requirements; this UI does not complete them.
See [executed UI evidence](../plans/migration/evidence/07.1-notification-ui.md).
