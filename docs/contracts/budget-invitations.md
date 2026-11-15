# Budget invitations and pending sharing details

Status: verified 07.1 recipient and sharing reads, owner issuance/role/binding and
cancellation, private blocks, and their transport/scoped state dependencies. Recipient
accept/decline with optional private blocking now has verified core, hosted SQL, transport
and a personal durable journal with scoped response state, partial bulk outcomes and actual
browser personal lifetime/realtime composition. Retained UI, budget sharing composition,
delivery and remaining sharing/identity workflows stay pending.
See [response evidence](../plans/migration/evidence/07.1-invitation-response.md).

`public.fn_pending_budget_invitations_read({})` derives the recipient from the
current active Auth session and requires current instance membership. Input has no
recipient, email, budget or privilege selector. Receiving an invitation requires
no existing budget grant. Instance administration cannot read another person's
inbox. Missing identity and missing instance membership remain distinct failures.

The stable response binds the authenticated actor and existing personal scope
revision to invitation ID, budget ID/name, inviter ID/nullable email, view/edit/owner
role, creation/expiry instants and safe version. Rows sort by newest creation first,
then invitation ID. Empty inboxes are valid. The read excludes instance invitations,
unbound recipients, accepted, declined, revoked and expired invitations. Expiration
uses the SQL statement time. No commercial inbox cap is introduced.

Invitation metadata establishes no budget authority. The accept/decline command
rechecks its own current authorization and lifecycle atomically. The read does
not assert that the inviter still holds command authority. Raw tokens, token digests,
other invitees, private blocking state, public usernames, Auth metadata and financial
records never enter this response. The core contract rejects additional or malformed
fields, duplicate invitation IDs, unsafe integers and invalid timestamp ordering;
published snapshots are detached and frozen.

Shared migration 0175 adds nullable explicit recipient identity, retained target
email and decline time to the existing invitation table. It does not infer recipients
for legacy rows. Email-only and unbound invitations remain unbound until an authorized
lifecycle command explicitly establishes the intended identity. Changing an account's
email does not reassign an existing identity-bound invitation. Target account deletion
cascades its invitation rows; existing notification links become null while surviving
personal notification history remains intact. Terminal decline cannot coexist with
acceptance or revocation. Direct client DML remains denied.

Hosted migration 0176 adds only authenticated execution of the hardened stable read
and updates the exact complete-schema recovery guard for those three columns. The
guard still refuses unknown columns, including on excluded tables. Invitations remain
excluded access grants in the portable inventory; exported row profiles, serializers
and backup content version 3 do not change. Restored notification invitation IDs
remain inert historical references. Existing encrypted backups remain available
after live-budget deletion under the recorded product decision.

The retained invitation audit also establishes private decline-and-block, personal
block-list management, notification suppression and pending notification recovery
on unblock. A030-A032, T0083 and the observed block storage/predicate now retain these
requirements explicitly. The private core/storage/command boundary, platform ownership and issuer/response SQL
integration are verified below; actual application wiring and retained UI remain pending. Public-profile,
moderation and commercial branches stay excluded. Plain decline and decline with
blocking must remain indistinguishable to the inviter.

Recipient and budget sharing reads, durable cancellation/private-block state and
issuance/pending-role SQL, transport and scoped ownership are verified below. Next
complete recipient response transport/state and delivery integration,
Personal/Shared transitions and retained UI. Copied expiring single-use joins, optional email, bulk responses, reset/recovery,
closed signup and separate budget/instance/management authority remain required.

## Scoped platform ownership

`pending-budget-invitations.read` dispatches through the existing DataAdapter and
hosted RPC policy. Strict empty input and authenticated actor binding apply before
publication. Local adapter and both native transports reject the deferred capability
before admission, credentials or IPC. See [platform evidence](../plans/migration/evidence/07.1-invitations-owner.md).

`createPendingBudgetInvitationsSession` owns one caller-supplied instance/user lifetime.
It captures detached context, deduplicates concurrent/reentrant reads, uses existing
bounded admission, clears private rows on loading or errors and publishes immutable
snapshots. An empty result is ready. Close, invalidation and disposal cancel work;
retired or foreign replies cannot repopulate it. The personal revision floor advances
from requested and observed revisions and survives close/invalidation. A subscriber
raising that floor during publication clears the older result immediately and prevents
its acknowledgement. Explicit retry is bounded; no automatic retry is introduced.

The owner remains unmounted. Its actual caller must retire the supplied lifetime on
account/group changes and connect personal realtime/foreground invalidation. It grants
no invitation action or budget authority. Cancellation ownership is verified below;
other transactional commands, retained UI and join/reset workflows remain required.

## Pending invitation cancellation

`public.fn_budget_invitation_cancel` accepts the strict command
`budget-invitation.cancel` with request ID, budget ID, invitation ID and expected
invitation version. It serializes identity before checking current active session,
instance membership and budget ownership. Instance administration supplies no
budget-owner bypass. Another owner's pending invitation can be canceled; an
accepted co-owner grant is a separate resource and remains protected.

Only a pending invitation in that exact budget can be canceled. Expired pending
rows and unbound email targets are cancelable without assigning a recipient.
Accepted, declined, already revoked, missing, instance-only and foreign-budget
rows produce the same denial for a fresh command. A stale pending version produces
a conflict. Cancellation advances the invitation version once and keeps the row's
history. Accepted grants, financial state, selected budget, sort order and explicit
Personal/Shared grouping are unchanged.

The transaction records an access-audit revocation with null previous/next roles:
it does not claim to remove accepted access. Matching recipient/budget/invitation
notices become actioned without fabricating an accepted/declined response or marking
them read. Already-actioned notices, dedup history and unrelated notices remain.
Only pending matching deliveries become skipped; sent/uncertain/failed history is
preserved. Later delivery workers must independently recheck live invitation
authority before attempting delivery. No access-revoked notice is created for a
pending invitee. Private blocking state is never returned or changed.

The existing budget revision advances with a same-version budget hint; a personal
hint reaches the explicit recipient even without budget access. An unbound target
uses the acting owner's personal scope. Hints contain identifiers and versions.
Consumers must refresh current invitation state rather than rely on a changed
budget entity version. Overflow rolls back the invitation, notices, delivery,
audit, hints and receipt together.

The committed receipt binds the command/request/budget/invitation/actor, exact next
invitation version, cancellation instant and budget revision. An exact retry returns
the same historical receipt, including after target-account deletion; it does not
reapply a write. Reuse with different normalized input or another command is refused.
Current active identity, instance membership and budget ownership remain required
on replay, including after budget deletion or owner loss. Core matching rejects
foreign identities, extra/private fields and impossible version increments.

Hosted migration 0177 adds a hardened authenticated-only routine with no table,
portable row or backup format change. Direct table writes and service/anonymous
execution remain denied. See [executed cancellation evidence](../plans/migration/evidence/07.1-invitation-cancel.md).
The scoped mutation owner and retained UI remain pending; transport and journal
storage are verified below. Issuance, responses, private blocking and pending roles remain
subsequent; this is the pending-cancellation portion of A043 only.

## Budget-scoped pending sharing list

`public.fn_budget_sharing_invitations_read({ budgetId })` serves pending entries
under the retained full-sharing-list policy. Current active Auth/session and
instance membership are required, along with accepted access to that exact budget.
Owners always pass visibility; view/edit members require the saved
`shareDetailsVisibleToAll` setting. A pending invitation, matching email or instance
administration does not supply budget access. This is separate from the current
recipient's personal inbox.

The strict envelope binds actor and budget to current permission, budget version,
budget scope revision and visibility. Rows carry invitation ID, explicit nullable
recipient ID, nullable display email, inviter ID/nullable email, role, creation and
expiry instants, and safe invitation version. Display email uses the current bound
account email with retained target fallback; it never assigns identity by email.
Legacy unbound/unknown recipients and inactive targets remain pending. Deleting a
recipient removes only its linked invitations under the existing foreign key.

Rows exclude accepted, declined, revoked, instance-only and foreign-budget entries.
Expired pending invitations remain visible for management; this read does not
authorize acceptance. Pending owner invitations do not count as accepted ownership.
Ordering is owner/edit/view, then creation instant and invitation ID. An empty list
is valid and no commercial cap is introduced. Tokens, digests, private blocking
status, public usernames and financial rows stay out. A decline with blocking is
indistinguishable from plain decline in this list.

The stable function uses the existing budget revision with zero fallback and writes
nothing, including in a read-only transaction. Cancellation's same-version budget
invalidation advances that revision and removes the canceled row from a fresh read.
The recipient personal cursor remains a separate scope. Core validation rejects
additional fields, duplicate invitation IDs, invalid identities/times/integers and
nonowner responses with hidden details. Snapshots detach and freeze each row.

Hosted 0178 adds only the hardened authenticated read; both exact privilege
inventories and the hosted raw catalog include it. Prior migrations, local catalog,
row structure, complete recovery column guard and backup content version are
unchanged. See [executed list evidence](../plans/migration/evidence/07.1-sharing-invitations.md).
Scoped list ownership and transport are verified below; actual caller lifetime/
realtime composition and retained UI remain required. This supplies the pending read portion of A040 without completing its UI or
other invitation commands.

## Platform transport and cancellation storage

`readBudgetSharingInvitations` dispatches `budget-sharing-invitations.read` to the
existing hosted read. It validates strict input and binds the entire response to
the authenticated actor and requested budget. A malformed/foreign reply is a retry
failure; denial remains distinct from a valid empty list. `cancelBudgetInvitation`
dispatches `budget-invitation-cancel.mutate` to the cancellation RPC. The `.mutate`
suffix intentionally uses existing dispatched-write uncertainty handling.

Cancellation validates input before dispatch and confirms only an exact committed
receipt bound to actor, request, budget, invitation and version increment. Malformed,
private or mismatched replies cannot confirm another action. Current account/group
retirement, aborts and deadlines reject late replies; a dispatched uncertain result
retains its request ID for an explicit exact retry. No automatic retry is introduced.
Confirmed database refusal/conflict keeps its normal meaning. All paths use existing
admission, deadline, credential and cleanup ownership.

The local adapter and both native transports refuse these deferred operations before
transport admission, credentials or IPC. Hosted requests use the established current
user transport with exact RPC bodies, no redirects and no credential logging.

`createBrowserBudgetInvitationCancelJournal` stores strict cancellation commands
under hosted-origin/instance/user/budget/request keys. Connection generations and
reloads do not erase them; identical restored IDs in another scope do not collide.
Only request/budget/invitation IDs, command and expected version are stored, with no
tokens, email or roster. Replacing an existing request with different intent fails.
Malformed, oversized, foreign or key-mismatched records and storage failures surface
without silent deletion. Unrelated records stay untouched; removal targets only the
matching validated request key. The length bound protects storage parsing, not a
commercial invitation quota.

See [executed platform evidence](../plans/migration/evidence/07.1-invitation-platform.md).
Scoped ownership now composes these boundaries as described below.

## Scoped sharing and durable cancellation ownership

`createBudgetSharingInvitationsSession` captures strict immutable instance/user/budget
scope and owns a bounded, deduplicated read. Observed and requested budget revision
floors survive close and invalidation. Denial, errors and retirement clear private
metadata. Reentrant publication cannot acknowledge a result below a newly announced
floor. An empty authorized list is ready. This budget cursor is independent of the
recipient inbox's personal cursor.

`createBudgetInvitationCancelSession` owns exact commands, uncertain recovery and
conflicts using the shared mutation pipeline. It persists before dispatch and admits
new cancellation only from its current owner list. Server authority remains decisive.
An uncertain entry blocks replacement for the same invitation; explicit retry uses
the original request and expected version. Reload never automatically dispatches.
Unknown outcomes and denied replays remain uncertain; server-confirmed initial refusal
or a safe pre-dispatch deadline retires intent. Exact conflict drafts remain visible.

Only an exact actor-bound receipt confirms past intent. It never supplies current
permission or rows. A fresh authorized read runs after earlier reads drain and must
meet the highest requested, observed or receipt budget revision. Current permission
and saved sharing visibility come directly from that read, without comparing a
personal budget-collection cursor. An old receipt cannot hide a newer invitation.
Independent pending cancellations reconcile once saving entries settle.

Pure optimistic presentation filters only an exact pending budget/invitation/version
from a current owner list. Uncertain/reloaded intent does not hide current rows.
Accepted membership is outside this state and remains untouched. Journal corruption
and storage failures surface; cleanup failure never replaces a known commit, and
cleanup can retry independently. Retirement clears in-memory private state while
keeping unresolved durable intent recoverable.

These owners remain unmounted. Actual callers must retire instance/user/budget
lifetimes, connect budget realtime and foreground invalidation, and surface recovery,
conflict and refresh failures through the shared translated UI. No automatic writes,
new SQL grants, backup schema or frontend version changes are introduced. See
[executed state evidence](../plans/migration/evidence/07.1-invitation-state.md).

## Private invitation blocking

Shared migration 0179 adds `public.invitation_blocks`, a private live relationship
between its owner and a blocked user. Each pair is unique, self-blocking is refused,
and deleting either live identity removes the relationship. Nullable reasons retain
`manual` and `declined-invitation`; public-profile moderation is excluded. RLS and
explicit revocations deny direct application/service table access. The private
reverse predicate has no application/service execution grant.

Hosted 0180 exposes only the current active instance member's list and commands.
`fn_invitation_blocks_read({})` accepts no identity or budget selector. Its stable,
read-only response binds the actor and personal revision to block identity, target,
current nullable email, nullable reason, creation instant and safe version. Inactive
targets remain visible; another user or instance administrator cannot select the
owner's list. No public username or reverse blocking status is returned. Core
snapshots are strictly validated, detached and frozen.

`fn_invitation_block_mutate` serializes identity before current authorization and
keeps changes, notices, hints and receipts in one transaction. `invitation-block.add`
binds a request ID, blocked user ID and explicit nullable reason. An existing pair
succeeds without replacing its original identity, reason, time or version. A legacy
zero personal cursor advances once so the historical receipt has a valid committed
revision. Fresh adds skip only matching pending invitation deliveries; existing
inbox read/action/response history, sent or uncertain deliveries, invitation status,
accepted membership and budget data remain unchanged.

`invitation-block.remove` also requires the exact block ID and expected version.
A stale request cannot remove a later re-block whose version starts again at one.
Removal restores missing notices only for still-pending, unexpired, explicitly
addressed budget invitations from that inviter. Accepted, declined, revoked,
expired, instance-only and other-recipient entries are excluded. Existing unactioned
notices and permanent dedup records prevent duplication and resurrection of deleted
inbox items. Restored notices use the existing typed payload and current inviter
email, with stable identifier fallback when email is absent. Unblocking creates no
outbound delivery work by itself.

Both commands use exact actor/request fingerprints and historical receipts. Replay
requires current active identity and instance membership, but never reapplies an
old add/remove after later policy changes. A new request for an old block ID is
denied. Personal invalidation uses the existing settings channel and current
settings version without placing the blocked target in a realtime hint. Future
platform ownership must refresh the private list on this personal revision; the
receipt never establishes the current list. Overflow rolls back all effects.

Continuation uses the stated recommended recovery policy: private blocks remain
live account/group identity policy. Portable recovery neither recreates source
relationships nor modifies the destination list. The inventory marks this exact
relation `identity-policy`; the complete backup guard still binds every column
and rejects unknown schema changes. Exported row profiles and content version 3
remain unchanged. This choice is independent of retaining encrypted backups after
live-budget deletion.

Issuance, pending role changes, decline-and-block and later notification workers
must use the private predicate inside their authorized transaction. Inviter-visible
responses must not distinguish blocked recipients, including plain decline versus
decline-and-block. Those integrations, actual personal invalidation and the
retained block-management UI remain required. This boundary alone does not complete
A030-A032, T0083 or phase 07.1.

## Private block platform boundary

`readInvitationBlocks` and `mutateInvitationBlock` use the existing DataAdapter and
hosted transport. The strict read accepts only an empty request and validates the
current authenticated actor before returning detached rows. Add/remove writes use
`invitation-block.mutate`; its suffix retains the shared dispatched-write uncertainty
policy. Only exact actor/request/subject/command receipts confirm a write, including
exact removed-block identity/version. Historical successful adds can retain an older
reason and creation time. Malformed/private/foreign replies never establish success.

Both methods share bounded admission/deadlines, caller/session/connection retirement,
explicit retry, committed error handling and guaranteed cleanup. Local and both
native transports refuse this deferred capability before credentials, IPC or
admission. No new SQL endpoint or application server is introduced.

`createBrowserInvitationBlockJournal` captures hosted project/instance/user scope
and persists strict minimal commands by request ID. Add retains the explicit reason;
remove retains exact block ID and expected version. No email, token, receipt or
private list is stored. Generation changes and reloads retain unresolved intent;
other origins, instances or users cannot read or remove it. Self-targeting, unknown
fields, mismatched request keys, corrupted JSON and oversized records are refused.
Storage read/write/removal failures remain visible, and malformed intent is not
silently deleted or replaced. A changed request cannot overwrite an existing intent.

The actual SQL adapter scenario loses a committed unblock reply, retains its journal,
expires the current synthetic Auth session, then restores that session and creates a
new block. Replaying the old remove confirms its original receipt without removing
the new block; an old add replay likewise leaves current policy unchanged. A fresh
request for the old block is denied. Independent readback verifies only the current
actor's list, one recovered notice, unchanged accepted access, budget revision and
invitation status. This is local SQL evidence, not a real hosted Auth deployment.

The journal does not dispatch or reconcile commands by itself. The scoped personal
state owner below combines it with the shared mutation pipeline, fresh reads,
monotonic personal revision, unresolved uncertain retries and caller lifetime.
Personal realtime/foreground invalidation and the translated management UI remain
required. See [executed evidence](../plans/migration/evidence/07.1-invitation-block-platform.md).

## Scoped private block state

`createInvitationBlocksSession` captures validated instance/user context and an
empty read request. It deduplicates bounded reads, freezes detached list snapshots,
clears private rows on loading/refusal/retirement and accepts an empty authorized
list. Requested and observed personal revision floors survive close/invalidation.
Publication rechecks both lifetime and revision after observers run; a reentrant
newer revision cannot acknowledge an older snapshot. Explicit retries are bounded.

`createInvitationBlockMutationSession` composes that reader, the exact personal
journal and existing mutation pipeline. A new command requires a current list;
missing/loading/error state is retryable, while denied state remains denied.
Self-targeting and malformed commands fail before persistence. Durable intent is
saved before dispatch; the same saving command deduplicates and an unresolved
command prevents a different request for that target. Independent targets may save
concurrently and refresh after all saving work settles.

Pure presentation hides only a saving remove's exact block ID, target and version.
An unconfirmed add stays in the pending intent list without inventing a server row
identity. Recovered or uncertain commands never suppress confirmed rows. Only exact
receipts confirm historical intent. Post-commit reads wait for older reads to drain
and enforce the highest requested, observed or committed personal revision. An old
add cannot recreate a subsequently removed block, and an old remove cannot hide a
new block. Returned reason/time for an already-blocked add retain server history.

Uncertain retries remain unresolved after current authorization refusal. Known
conflicts retain submitted versions; strict corruption and storage failures stay
visible. A journal cleanup failure or read failure does not replace a known commit.
Disposal aborts work, clears private memory/listeners and retains unresolved durable
intent for a later authorized owner. The real SQL case verifies lost committed
unblock, subsequent re-block and exact retry against independent current readback.

These owners remain unmounted. The caller must retire the supplied lifetime on
account/group changes and wire personal settings/realtime/foreground invalidation.
Issuer, pending-role, response and delivery integration plus the translated retained
UI remain required. See [executed evidence](../plans/migration/evidence/07.1-invitation-block-state.md).

## Pending invitation role intent

`public.fn_budget_invitation_role_set` accepts `budget-invitation.role.set`, request
ID, budget ID, invitation ID, expected invitation version and view/edit/owner role.
The active authenticated actor and current instance membership are checked after
identity serialization, then current budget ownership is required. Instance
administration does not bypass ownership. These checks also precede receipt replay.
Missing, foreign-budget, instance-only, accepted, declined and revoked invitations
share the same denial. Expired pending entries can be edited without renewing expiry.
An unbound email invitation stays unbound; no account or grant is created.

Every valid fresh command advances the invitation version exactly once, including
a submitted unchanged role. The retained UI may avoid submitting unchanged choices.
An exact retry returns its historical receipt without another write. Reusing the
request for changed input is refused; normalized integer versions identify the same
intent. Another edit or cancellation cannot be overwritten with a stale version.
Current owner loss, session loss, instance removal or budget deletion denies replay;
target deletion does not erase a previously committed receipt for a still-authorized
owner. Historical role receipts never replace current invitation reads.

Accepted grants, co-owner/last-owner protections, financial records, grouping,
selection and sort order remain unchanged. An `invite` audit records previous and
next pending roles; it never represents an accepted membership change. Existing
matching unactioned invitation notices receive current typed role/budget metadata
while retaining original issuer attribution. Read/action/response state and unrelated
or actioned notices stay unchanged. No `access-changed` notice, restored deleted
notice or new delivery job is created; permanent dedup remains intact.

Private recipient blocks against either the changing owner or original issuer skip
matching pending deliveries. Sent, uncertain, failed and already skipped history
remain untouched. Receipt shape and revision behavior never disclose blocking.
Delivery workers still must load current notice content and recheck live authority
before attempting delivery. Existing budget and recipient personal invalidation
advance independently of the unchanged budget entity version. An unbound invitation
uses the acting owner's personal scope. Any version/cursor overflow rolls back all
state, audit, notice, delivery, hint and receipt changes.

Core matching binds actor/request/budget/invitation/requested role and exactly one
version increment, rejecting malformed, private or extra fields. Hosted 0181 adds
only this hardened authenticated function. Direct invitation writes remain closed;
local/service/anonymous execution is unavailable. No table, backup row or content
version changes. See [executed evidence](../plans/migration/evidence/07.1-invitation-role.md).
Transport, durable ownership, actual invalidation and retained UI remain required.

The retained issuance audit confirms nullable/optional named-invitation expiry and
email/role requests without a TTL. Copied expiring single-use joins are a separate
locked flow. Repeated email issuance can update pending intent or reopen declined
intent, but must never reset independent accepted grants. New issuance must handle
duplicate email ambiguity without arbitrary identity selection or automatic email
rebinding, and must not provision Auth or instance membership under budget-owner
authority. The issuance contract/storage implementation is the next dependency.

## Named invitation issuance

`public.fn_budget_invitation_issue` accepts `budget-invitation.issue`, request ID,
budget ID, email and view/edit/owner role. Email is trimmed, case-folded and validated
within the existing 254-character input boundary. Current active Auth/session,
instance membership and budget ownership are required inside identity serialization,
including for exact historical replay. Instance administration gives no owner bypass.
The caller cannot supply recipient identity, actor, token, expiry or block status.

Shared 0182 adds explicit `invitation_kind`. Existing rows remain `join-link` and
require a token digest and expiry. `named` rows require budget/target email and have
no token digest. New issuance sets no expiry; a retained explicit named expiry remains
valid only after creation. No fixed TTL or expiry on issuer ownership loss is inferred.
Both core read rows now accept nullable expiry. Recipient eligibility and unblock
recovery include null or future expiry; owner management still includes expired
pending rows. Copied expiring single-use joins remain a distinct subsequent flow.

Public identity insertion/email updates and Auth email updates acquire the shared
identity lock before row locks. A nonunique case-folded email index supports a lookup
bounded to two matches. No match creates explicit unbound intent; multiple matches
and self-invitation are refused. No Auth account or instance membership is provisioned.
An already accepted member must use the separate member-role workflow. Financial data,
accepted grants, budget version, explicit Personal/Shared state, selection and sorting
are unchanged.

A same-email, same-role named pending invitation returns its existing identity,
version, creation time, expiry, original issuer and recipient binding as duplicate
success, without another notice or audit. A different role conflicts and requires the
current expected-version role command. Email ownership changes never move a bound
invitation to another account; an existing bound target under a different pending
email also conflicts. An unbound invitation remains unbound if a matching account
appears later. Explicit authorized recipient binding remains required before that
identity can receive or respond to the invitation; group joining and signup authority
stay separate.

Declined/revoked history remains intact; later issuance creates a new invitation ID.
Accepted history never resets a current grant. Partial uniqueness guards apply to
active named budget/email and budget/bound-recipient pairs. Exact same-request replay
returns the original receipt without recreating prior intent, even after re-invitation
or target deletion, but current owner/session/instance authority remains mandatory.
Every fresh request, including duplicate success, records a positive budget revision
and a personal invalidation for the retained recipient or acting owner when unbound.

Only newly created intent receives an invite audit and at most one typed in-app notice
with permanent dedup. A recipient block against the issuer suppresses that notice;
response shape and revision behavior reveal no block status. Recipient reads retain
pending intent, consistent with the retained reference. Unblock can recover a never-
created notice for a nonexpiring invitation. Duplicate issuance never recreates deleted
notices or bypasses dedup. Outbound email/push delivery remains a separate worker
integration that must recheck live authority; this function dispatches no delivery.

Strict core receipts bind actor/request/budget/email/role and distinguish new identity
from existing pending intent. New receipts require invitation version one and null
expiry. All validation, uniqueness, overflow and authorization failures roll back
invitation, notice, audit, hint and receipt together. Direct client DML and anonymous/
service execution stay closed. Hosted 0183 updates the exact complete-schema guard;
portable inventory still excludes invitations as access grants, with all changed
columns explicit. Backup content version 3 and portable row serializers are unchanged.
Actual capture excludes named intent, and restore publication preserves destination
invitations without granting access to restored budgets. See
[executed evidence](../plans/migration/evidence/07.1-invitation-issue.md).

Issuance and pending-role transport, durable state and retained UI remain subsequent.
Explicit unbound-recipient binding, acceptance/decline with private blocking, bulk
responses, delivery, Personal/Shared transitions and closed no-email join/reset/recovery
flows remain required before 07.1 completion.

## Named issuance and pending-role platform boundary

`issueBudgetInvitation` and `setBudgetInvitationRole` use the existing DataAdapter,
mutation admission, cancellation and authenticated hosted RPC transport. Their
`.mutate` operation suffixes preserve uncertain outcomes after dispatch. Core schemas
normalize issuance email and reject extra identity/private fields before transport.
Only detached strict receipts matching the authenticated actor and exact command can
confirm success. Issuance validates the new server identity without inventing an ID
before commit; a role change must match the existing invitation and exact next version.
Local adapter and both native transports refuse these deferred capabilities before
admission, credentials, call IDs or IPC.

Separate browser journals retain minimum exact issuance and role intent by hosted
origin, instance, user, budget and command kind. Issuance requires its normalized email
and role; role intent retains the invitation ID and original expected version. Reloads,
tabs and session generations share the intended durable namespace. Mutating caller
context cannot redirect an existing journal. Changed intent, private fields, foreign
keys, oversized records and corrupt JSON fail without silently deleting recovery data.
Storage failures remain visible. These browser records are not encrypted backups and
do not grant access; authenticated current-owner SQL remains authoritative on retry.

The actual adapter recovery scenario loses committed issuance and role responses.
Session expiry refuses issuance replay while retaining intent. A second owner changes
the pending role; later cancellation and re-invitation establish a different row.
Exact historical receipts confirm the old operations while fresh sharing reads retain
the new role or replacement identity. Independent SQL checks preserve accepted grants,
terminal history and one notice per newly issued invitation. See
[executed evidence](../plans/migration/evidence/07.1-invitation-write-platform.md).

These boundaries remain unmounted. Scoped command ownership and monotonic revision
behavior are described below. Actual lifetime/realtime wiring and retained translated
UI remain required.
Explicit recipient binding, accept/decline/private blocking, bulk partial responses,
delivery, Personal/Shared transitions and closed join/reset/recovery workflows remain
separate required work. Live deletion retains encrypted backups; private blocks stay
live identity policy excluded from portable recovery.

## Scoped issuance and pending-role state

`createBudgetInvitationWriteSession` owns one hosted instance/user/budget lifetime
and composes the existing sharing reader, shared mutation pipeline and separate issue/
role journals. Context and journal ports are captured before recovery. New commands
require a current owner list and durable persistence before dispatch. Exact repeated
calls share one in-flight promise; changed request reuse and unresolved overlapping
targets are refused. Independent targets can proceed concurrently.

The measured core write contract owns strict command/receipt unions, exact matching,
local target overlap and immutable presentation. Issuance never creates a local row
or server identifier. A saving role change affects presentation only for the same
budget, invitation and expected version; all committed identity/version/time metadata
stays intact. Recovered uncertain commands are not optimistic. Read-visible current
state alone does not confirm which request committed or retire its uncertain journal.

Recovery validates each journal's command kind and budget. Conflicting reused request
IDs, foreign data and corruption stop writes without silent deletion. Cleanup retains
command kind and removes only the confirmed journal intent. Explicit retries preserve
original uncertainty through denied authority and keep the separate retry refusal.
Confirmed conflicts retain exact original intent for review. Storage cleanup and read
failure cannot replace a known successful committed receipt.

Requested, observed and committed revisions raise one monotonic floor. Reads started
before writes drain before fresh post-write reads; old receipts cannot replace newer
roles, permissions or invitation identity. Reentrant publication cannot acknowledge a
stale floor or reopen retired state. Actual supplied lifetime retirement clears private
rows, pending/conflict memory and listeners, while unresolved durable intent survives.
No automatic write retry is introduced.

The actual SQL owner scenario loses issuance and role replies, expires the caller's
Auth session, replaces the scoped owner and changes role from a second owner. Later
cancellation and re-invitation create another ID. Exact old retries leave current
sharing, accepted grants, terminal history and notice counts intact. See
[executed evidence](../plans/migration/evidence/07.1-invitation-write-state.md).

The owner remains unmounted. Its caller must connect actual account/group lifetime,
budget invalidation and retained translated UI. Explicit recipient binding, responses/
private blocking, bulk partial responses, delivery, Personal/Shared transitions and
closed join/reset/recovery remain required. Encrypted backups remain available after
live-budget deletion; private blocks remain live identity policy outside portable recovery.

## Explicit unbound recipient binding

Hosted 0184 adds `public.fn_budget_invitation_bind` with only `command`, `requestId`,
`budgetId`, `invitationId` and `expectedVersion`. The command is `budget-invitation.bind`.
The core strict receipt binds command/request/budget/invitation, authenticated actor,
nonself recipient, exact next invitation version, committed timestamp and budget scope
revision. No caller-selected identity, email, role, token or private block state is accepted.

The current budget owner explicitly resolves a previously unbound named invitation.
The retained sharing action resolves identity during owner action; recipient responses
already require linked identity. This new command adapts that behavior to fixed Auth
identity and closed admission. It does not infer an automatic login/account-appearance
hook, provide email-based reassignment or create Auth/instance membership. An existing
nonmember or disabled identity may remain named intent; current active identity and
instance membership are still required to receive/respond. Binding grants no accepted
budget access.

The existing identity lock precedes authority, budget and invitation checks. Only a
pending unbound named invitation with the exact version is eligible. Copied join links,
expired/terminal/missing intent, unknown or ambiguous email, self, already accepted
members and overlapping pending named identities are refused. Lookup uses the existing
lowercase email index and reads at most two matches. It binds the retained email's
unique current identity without changing the email, original issuer, role, creation or
expiry. Already-bound identity is immutable even after an email change. Safe version and
cursor overflow roll the entire action back.

One transaction commits the new identity/version, invite-classified audit, deduplicated
notice, budget and recipient-personal invalidation, and exact historical receipt. Notices
retain original inviter attribution; private blocks against the actor or original issuer
suppress a new notice without changing the visible receipt. Existing actionable notices
and permanent dedup history remain intact. No delivery job or accepted grant is created.
Current owner/session authority precedes receipt replay; old success cannot overwrite
later role/cancellation or resurrect a deleted recipient/invitation.

Both raw catalogs are regenerated; only the hosted routine catalog changes. Table shapes,
portable backup content version 3 and excluded destination invitation/block policy remain
unchanged. Existing encrypted backups remain after live-budget deletion. See
[executed evidence](../plans/migration/evidence/07.1-invitation-bind.md). Binding transport,
durable journal, scoped state and retained UI are next; recipient responses/private block,
bulk partial results, delivery and remaining identity lifecycle still prevent 07.1 completion.

## Binding transport and scoped ownership

`budget-invitation-bind.mutate` uses the existing hosted operation policy and
`DataAdapter.bindBudgetInvitation`. Strict command parsing runs before dispatch; the
complete receipt must match current actor, command/request, budget, invitation and exact
next version. A malformed or mismatched dispatched reply stays uncertain. Native local
and native hosted transports refuse before credentials, call IDs or IPC.

`createBrowserBudgetInvitationBindJournal` stores only the original minimal command.
Its kind/project/instance/user/budget namespace is distinct from issuance and role, even
for reused request IDs. It captures context, validates every recovered record, retains
corrupt/foreign bytes on refusal and keeps storage errors visible. It never stores chosen
recipient identity, token, receipt or private block state.

The existing `createBudgetInvitationWriteSession` now captures three journal ports and
routes exact persistence/cleanup by command kind. New binding requires a current owner
read and durable persistence before dispatch. Binding overlaps role intent by invitation
ID and issuance by the current retained email; independent targets can still proceed.
Recovered commands never dispatch automatically, and binding creates no optimistic
recipient, role or version. Historical success is rechecked through the exact core matcher
and cannot replace current rows. Existing monotonic read floors, earlier-read drain,
reentrancy, explicit retry, original uncertainty plus retry error, retirement and known
success despite cleanup/read failure remain unchanged.

Actual SQL verification loses a committed binding response, expires the session, replaces
the scoped owner, changes role and cancels/re-invites. The old receipt retires only its
binding intent while current sharing retains the replacement identity, role/version and
accepted grants. Other journal kinds survive binding cleanup. See
[executed evidence](../plans/migration/evidence/07.1-invitation-bind-platform.md).
Actual application lifetime/realtime/foreground wiring and retained translated UI remain
required. Recipient responses/private blocking, bulk partial results, delivery,
Personal/Shared transitions and closed join/reset/recovery still prevent 07.1 completion.
Existing encrypted backups remain available after live-budget deletion; private blocks
remain live destination policy outside portable content.

## Recipient response transactions

Shared 0185 permits the `decline` audit action and private `declined_blocked` notification
history. Hosted 0186 adds `public.fn_budget_invitation_respond`. Its strict command is
`budget-invitation.respond` with `requestId`, `budgetId`, `invitationId`, `expectedVersion`,
`expectedRole`, `action` (`accept` or `decline`) and `blockInviter`. Acceptance requires
`blockInviter=false`. Input cannot select an actor, recipient, notification or block target.
The role field records consent to the current offer; SQL independently derives granted
permission from the locked invitation.

The identity lock precedes current active session and instance membership checks. New
responses require an explicitly bound recipient, matching budget, live pending invitation,
exact safe version and matching offered role. Email changes never transfer recipient
identity. No Auth provisioning or instance admission occurs. Existing bound live join
intent can respond, but token redemption, account setup and copied-link onboarding remain
separate work. Owner-issued intent survives a later issuer role change unless explicitly
changed or canceled. Terminal, expired, unbound and foreign intent is denied.

Acceptance creates exactly one version-1 accepted grant and records accepting identity/time.
An independent accepted grant causes refusal; it is never overwritten or reset. Decline
records only terminal decline and preserves any independent grant. Each advances invitation
version once. Saved Personal/Shared mode, selected budget and unrelated grants are preserved.
Matching unactioned notices require the exact recipient, budget, invitation and budget-invite
kind. Response sets action time, fills read time only when absent, advances notice version
and preserves already actioned history. Pending matching deliveries retire; sent/uncertain
history remains intact. Audit, grant/status, notice, delivery, optional block, invalidation
and receipt form one transaction, including late-overflow rollback.

Plain decline and decline with blocking have identical owner-visible invitation, audit and
budget invalidation. Only the recipient's private notice stores `declined_blocked` instead
of `declined`. Blocking targets the original issuer and shares the established private
insertion/delivery-suppression helper; an existing block retains its ID, reason and version.
Self-blocking is refused. A newly inserted block emits the existing personal settings hint.
The helper has no application/service execution grant. Current public block add/remove
receipt and unblock behavior remain unchanged.

The strict receipt contains command/request/budget/invitation identity, actor, response and
block intent, offered role, next invitation version, response time and **personal** revision.
`memberVersion` is exactly 1 for acceptance and null for decline. No budget revision, block
ID or foreign private policy is exposed. Exact receipt matching binds all consent fields
and precisely one invitation-version increment. Current actor/session/membership checks
precede personal historical replay. Later access/role changes, invitation/budget deletion
or unblock do not prevent the same acknowledgement, and retry never restores removed
access, intent or blocks. Changed input under a used request ID is refused.

Portable columns, row profiles and content version 3 remain unchanged. Actual restore
publication preserves accepted, declined and declined_blocked notice history as inert
recipient history; it cannot create live invitations, blocks or delivery. Decline audits
restore with inert actor/subject attribution and do not grant access. Existing destination
block policy remains untouched. These checks establish current migrated-schema behavior,
not compatibility with older schemas that reject newly permitted text values.

Response transport, a personal durable journal and scoped write state are verified below.
Per-item partial bulk responses are verified below; retained translated UI remains next. The retained bulk action has no block
option. Invalid or expired notice dismissal requires its own authorized inbox behavior;
this response command cannot mutate arbitrary notifications. No whole sharing acceptance
row advances. See [executed evidence](../plans/migration/evidence/07.1-invitation-response.md).

## Recipient response transport and durable intent

`budget-invitation-response.mutate` routes through the existing DataAdapter method
`respondBudgetInvitation` and hosted RPC `fn_budget_invitation_respond`. The strict input
and receipt schemas preserve action, block choice and offered-role consent. The exact
matcher binds current authenticated actor, command/request, budget, invitation, role, action,
block choice and precisely one invitation-version increment. Dispatched malformed or
mismatched replies remain unknown. Confirmed SQL errors preserve their safe code/request
identity. Local adapter and both deferred native transports refuse before credentials,
call IDs, IPC or dispatch. The personal receipt revision is never a budget revision.

`createBrowserBudgetInvitationResponseJournal` persists only exact response intent in a
captured kind/project/instance/user namespace. Browser origin encloses the storage. Request
ID keys must match parsed values. Identical writes are idempotent; changed budget, invitation,
version, offered role, action or block choice under the same ID cannot overwrite consent.
It stores no issuer identity/email, token, receipt or private block row. Scope mutation,
other users/instances/projects and other journal kinds cannot redirect cleanup. Read records
are detached; oversized, malformed or foreign records fail without erasing bytes. Storage
errors stay visible, and records never dispatch automatically. Generation/connection changes
and reloads for the same authenticated identity retain explicit recovery intent.

Actual SQL verification loses a committed acceptance reply, expires the current session,
reloads the journal, changes/removes accepted access and reissues the invitation. Retrying
returns the original acknowledgement while current reads retain the replacement offer and
removed access. Another lost decline-with-block reply is retried after unblock and another
offer; no block is recreated, private notice history remains correct, and current role/ID
survive. This establishes transport and durable intent, not a mounted response write owner.
See [executed evidence](../plans/migration/evidence/07.1-invitation-response-platform.md).

The personal reader, mutation pipeline and journal are now composed by the scoped owner
below. Bulk actions use individual commands and partial results, without bulk blocking. Actual translated UI, delivery and remaining 07.1 lifecycle stay pending.

## Scoped recipient response state

`createBudgetInvitationResponseSession` belongs to one established hosted instance/user
lifetime. It detaches and freezes context and captures parent lifetime plus journal/data
methods before effects start. Replacing caller options cannot redirect persistence, reads,
dispatch or cleanup. The existing personal pending reader remains the authoritative source;
the mutation pipeline owns request execution and cancellation.

Published state separates current inbox/rows, pending saving or uncertain consent, conflicts,
recovery errors, refresh requirements/errors and closure. `optimisticBudgetInvitationResponses`
hides only a row matching budget, invitation ID, expected version and offered role. It returns
detached frozen rows and never invents a grant, block, role or identity. Historical recovery
has no optimistic suppression. New responses require the relevant offer in the current
inbox; SQL remains the final role/version/lifecycle authority. Identical in-flight requests
share execution, changed consent under a reused ID refuses, and another unresolved request
for the same invitation cannot race it. Independent targets remain separate.

Exact intent persists before dispatch. Recovery never automatically sends; explicit retry
may reconcile historical intent even when its offer is gone. Known receipts retire intent,
advance a monotonic personal revision floor and trigger an authorized refresh. Cleanup or
refresh failure cannot turn a known commit into an uncertain result; failed journal cleanup
is retained for cleanup-only retry. Unknown outcomes retain their original identity and stay
unknown after denied, expired-session or conflicting retries, with a separate safe retry
error. Confirmed initial conflicts retain original consent and refresh the current offer.

Older reads drain before replacement reads. Raised revision floors, reentrant observers,
simultaneous independent targets and invalidation cannot publish stale authority. Private
rows clear on failed reads and retirement. Disposal aborts effects, removes listeners and
clears private in-memory state while durable recovery survives. Native/local ownership refuses.

Actual SQL disposes and replaces the response owner after lost committed replies. Session
expiry preserves uncertainty; later access removal, unblock and replacement offers survive
explicit historical replay. Current rows retain the replacement ID/role, no grant or block is
recreated, and recipient history stays intact. These checks do not claim mounted application
lifecycle/realtime behavior or actual hosted HTTP. See
[executed evidence](../plans/migration/evidence/07.1-invitation-response-state.md).

Per-item partial bulk outcomes are verified below. Actual translated UI and lifetime/
invalidation wiring remain next. Delivery, Personal/Shared, copied single-use joins and
reset/recovery remain required. Existing encrypted backups stay available after live deletion;
private blocks remain live destination policy outside portable recovery.

## Partial bulk recipient responses

The retained bulk choices are accept all and decline all, with confirmation before declining.
They have no bulk block option. `budgetInvitationResponseBatchSchema` parses, detaches and
freezes the entire ordered command list before effects. It requires one action, no blocking,
unique request IDs and unique invitation IDs, retaining each offered role/version and budget.
Empty lists return empty results; there is no commercial item quota. Input never includes
notification selectors. Stale notice dismissal remains a separate authorized concern.

The personal owner's `respondMany` installs batch ownership before dispatch or reentrant
observation. Identical active batches share their promise; different active batches refuse.
Groups of two call the existing scalar response path and settle before the next group, so
current authorized reads can reconcile between groups. This bounds concurrent effects without
inventing a second SQL implementation, journal or all-or-nothing batch transaction. Each item
retains the same durable-before-dispatch, collision, current-inbox and exact-consent rules.

`budgetInvitationResponseBatchResult` preserves input order and independently binds each
successful receipt to the original command and current actor. It returns immutable items and
separate succeeded, failed and uncertain counts. Malformed/inexact acknowledgements and
untrusted thrown diagnostics remain uncertain with sanitized request-correlated errors.
Known successes stay successful if another item fails or later read/cleanup/lifetime work
fails. Only queued undispatched work is cancelled on retirement; dispatched uncertainty keeps
its durable original intent. No failed or uncertain item is marked accepted/declined because
another item succeeds. Repeating a batch with recovered uncertainty does not dispatch it;
explicit single-item retry reconciles the original request.

Actual SQL mixed-outcome verification returns two known successes, two failures and one
uncertainty across five offers. The third acceptance committed but its reply was lost, so the
database correctly contains three grants, receipts and audits. Replacing the owner and
retrying only that original request adds no grant, receipt or audit; the stale-role offer
remains current. This verifies per-item state/SQL, not mounted bulk UI or hosted HTTP. See
[executed evidence](../plans/migration/evidence/07.1-invitation-response-bulk.md).

Actual personal browser lifetime and invalidation are verified below. Retained translated
recipient UI and budget-scoped sharing composition/UI remain next. Delivery, Personal/Shared, copied single-use joins and
reset/recovery remain required. Retained encrypted backups survive live deletion; private
blocks stay destination policy outside portable recovery.

## Browser-owned personal sharing

`createPersonalSharingSession` captures detached context, parent lifetime, data methods,
scheduler and reconciliation callbacks. It constructs fixed private response/block journals
and immutable owner options. The new boundary cannot be redirected through later caller
option replacement; the unchanged general block-owner candidate D1736 remains separately
open. `BrowserSession.ready()` exposes optional `personalSharing` only when durable storage
is available. It does not use a volatile persistence fallback or add bootstrap prerequisites.
Construction performs no network reads; each feature becomes observed when explicitly used.

Public invitation and block capabilities retain exact scalar/bulk consent, recovery and
current-policy behavior. Same in-flight writes share their post-write reconciliation. Empty
bulk results add no access read. Responses, including uncertain outcomes, refresh current
budget access and observed block policy; block mutations refresh an observed inbox. Exact
receipts and current personal snapshots raise the related read's revision floor. Known bulk
receipts still establish that floor if fresh inbox reconciliation fails. Related errors do
not replace a known receipt or original unknown outcome. Only explicit original requests
can retry durable uncertainty.

Observed private reads start concurrently within one shared scheduling slot and drain before
it releases. Child owners do not recursively schedule behind that slot. Personal convergence
first completes its existing cursor/budget/navigation batch, then refreshes observed sharing
at the current personal revision. Settings hints preserve prerequisite ordering and stable
owners; periodic empty windows still reconcile observed sharing. Personal revisions are
never interpreted as budget revisions.

Transient optional read failures retain the ready browser and clear only affected private
snapshots. Personal unauthenticated, membership-required or denied states retire both owners
and all browser data through the existing authority-loss path. Sign-out, group/project switch,
bootstrap loss and disposal fence old reads/writes, clear private memory and retain durable
intent. Fresh sign-in constructs new owners that recover without automatically dispatching.
Fixed composition options preserve the existing child lifecycle guards.

Actual Auth-client/private-realtime integration verifies construction, storage absence,
acceptance access refresh, lost response/block replies across sign-out/sign-in, late-read
fencing, membership loss, transient failure and concurrent personal/settings convergence.
Separate actual SQL verifies current grants after mixed responses, replacement-owner replay,
private block add/remove and matching inbox revisions. Neither establishes actual hosted
HTTP service validation or mounted recipient UI. See
[executed evidence](../plans/migration/evidence/07.1-personal-sharing-session.md).

Next ship translated recipient invitations and private blocking settings, then budget-scoped
member/invitation composition and sharing controls. Delivery, Personal/Shared, copied
single-use joins, stale notice dismissal and reset/recovery remain required.

## Recipient controls and private settings

`/invitations` is a dedicated pending-offer page, linked from Menu when the personal sharing
capability is available. It is not the complete notification inbox. The page shows budget,
inviter email or an unavailable-account fallback, and offered View/Edit/Owner permission.
Individual accept/decline and explicit decline-and-block capture request ID, budget/invitation
identity, offered role and version before confirmation. Refreshed drift disables the staged
choice; server conflicts preserve the old consent and require explicit review. No new role is
accepted implicitly. Bulk accept/decline captures each offer, confirms the selected responses,
never includes blocking, and reports ordered committed, failed and uncertain items. Explicit
recovery updates only the matching result; it never retries the entire partially committed set.

Recovery rows survive a missing old offer and use safe available consent without adding PII to
the durable journal. Conflicts remain until explicitly reviewed and dismissed. Known commit,
unknown outcome, persistence cleanup and current-read failure remain separate. All dialogs use
StandardModalLayout and all visible copy uses complete typed English/Spanish catalogs.

The existing Privacy & Blocking settings anchor now mounts the private block list. Exact block
ID, blocked account and version are captured for confirmed unblock; changed/recreated policy
requires a new review. Blocking suppresses invitation delivery, not pending-offer visibility or
existing budget access. Private policy is never exposed to budget owners. Browser lifetime owns
both capabilities; route exit retires forms only. Account/project/generation replacement removes
private forms/results and prevents late request publication. Missing durability is explicit.

The service-worker allowlist supports direct invitation navigation. Without authenticated
bootstrap, an offline reload shows the existing guest presentation and no private invitation
rows or acceptance controls. Browser tests use actual disposable PostgreSQL and synthetic
Auth/Realtime peers; they do not establish managed-service authorization. Budget-scoped sharing
composition/controls, complete notifications/delivery, Personal/Shared transitions, copied joins
and remaining identity recovery remain outstanding. See
[executed evidence](../plans/migration/evidence/07.1-invitation-recipient-ui.md).

## Browser-owned budget sharing

`BrowserSession.ready().budgetSharing` is optional and requires durable browser mutation
storage. `forBudget(budgetId)` returns the stable sharing owner for that authenticated scope;
it does not select or open a financial budget, start reads, or subscribe. Explicit refresh,
mutation or retry admits observed sharing and its budget channel. Missing storage provides no
volatile fallback. Route/modal closure must not dispose the shared owner. Global scope changes
retire every owner and private snapshot while preserving exact durable recovery commands.

The member, invitation-write and cancellation owners keep their existing journals and
transactional RPCs. Composition captures context, parent lifetime, storage methods, data ports
and callbacks. Independent reads start concurrently within one batch; children do not queue a
nested batch. Invitation rows wait for matching current parent permission, budget version and
shared-detail visibility. Parent authority changes and uncertain self changes clear private
rows promptly. Hidden shared details remain distinct from a nonowner's allowed leave action.

Member refresh now accepts a monotonic budget revision floor and explicit invalidation.
Known receipt/current snapshot floors flow to related observed owners. If concurrent snapshots
differ, the coordinator permits at most two reconciliation attempts before visible retry.
A confirmed write stays confirmed when cleanup or current reads fail. Unknown outcomes retain
the original command and require explicit retry; a historical receipt never recreates current
membership or a replaced invitation. The separate journals cannot overwrite each other's intent.

Budget Realtime cursors release their scheduled batch before dependent sharing reads. Personal
access convergence refreshes observed budget owners without passing its unrelated personal
revision number. Budget denial clears only that budget's private details; instance membership
or authentication failure retires the browser session. A revoked budget is not resubscribed
while absent from current access. Transient optional failures stay on their sharing owner.

The composition dependency originally recovered only a known budget ID after access removal.
The mounted UI below adds scoped journal discovery and a reachable recovery entry. Complete
sharing/identity acceptance still requires remaining delivery and join/reset workflows. See
[composition evidence](../plans/migration/evidence/07.1-budget-sharing-session.md).

## Budget-sharing controls and recovery

The authenticated budget-sharing route renders accepted members separately from pending intent.
Toolbar and grid actions do not select financial navigation, including double-clicks. Stable
session owners remain alive across route closure; scope keys retire private forms and results.
All dialogs use StandardModalLayout and clear only through onClose after dismissal. A failed save
keeps the dialog open; users close it before reaching page-level retry/conflict controls.

Member email/fallback rows use the shared immutable action policy. Other co-owners are protected,
inactive ordinary members can be removed but cannot receive role changes, and self-demotion or
self-removal requires another active owner. These conditions are rechecked after staging. Exact
member/offer identity, version and role are captured; current drift requires new consent. Hidden
sharing details retain allowed nonowner leave. Visibility uses the existing budget update journal
and requires ready owner authority without unresolved member changes. SQL remains authoritative.

Named offers normalize email and preserve the explicitly reviewed role. Linking an unbound named
offer requires confirmation and current version; it grants no membership. Pending-role changes and
cancellation also use exact versions and never alter accepted access. Personal/Shared grouping is
not inferred from member counts or changed implicitly by issuance/acceptance. Complete typed
English/Spanish catalogs and [user guidance](../user-documentation/budget-sharing.md) accompany
these controls.

Sharing requests discovers only the current project/instance/user's five existing member and
invitation journals. Captured storage methods and validated key/command identities protect the
boundary; corrupt namespaces are reported without deletion. No recovery command runs automatically.
Missing-budget labels disclose no stale name. Explicit retry uses the original request even after
access removal or signing out and back in. Known receipts remain distinct from failed current reads
or cleanup. Budget-setting uncertainty remains recoverable from Budgets and the known sharing route.

Direct sharing/recovery navigation is included in the service-worker allowlist. Offline startup
cannot publish private rows or offer writes before authenticated bootstrap. Twelve actual browser/
disposable SQL journeys and eighteen budget grid/toolbar journeys with original behavioral assertions pass across Chromium
and WebKit. Auth/Realtime peers are synthetic; no managed-service or packaged-desktop acceptance
is implied. See [executed evidence](../plans/migration/evidence/07.1-budget-sharing-ui.md).
