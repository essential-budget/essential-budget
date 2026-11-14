# Recipient pending budget invitations

Status: verified 07.1 recipient core, hosted SQL, transport and scoped personal
read owner, plus pending cancellation and budget sharing-list core/SQL. Other
commands, sharing-list/cancellation transport and durable state, and mounted UI
remain pending. See [executed evidence](../plans/migration/evidence/07.1-invitations-read.md).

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

Invitation metadata establishes no budget authority. A later accept/decline command
must recheck its own current authorization and lifecycle atomically. The read does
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
requirements explicitly. Their implementation remains pending. Public-profile,
moderation and commercial branches stay excluded. Plain decline and decline with
blocking must remain indistinguishable to the inviter.

The recipient platform read is verified below. Next connect the budget sharing
list and cancellation to scoped durable client state, then implement issuance,
responses, pending role changes, private blocking/notification effects, Personal/Shared
transitions and retained UI. Copied expiring single-use joins, optional email, bulk responses, reset/recovery,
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
no invitation action or budget authority. Transactional commands and durable uncertain
intent ownership are next, followed by the retained UI and join/reset workflows.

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
The command still needs platform transport, exact durable intent ownership and
retained UI. Issuance, responses, private blocking and pending role changes remain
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
Platform transport, actual caller lifetime/realtime ownership and retained UI are
next. This supplies the pending read portion of A040 without completing its UI or
other invitation commands.
