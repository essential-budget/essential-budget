# Recipient pending budget invitations

Status: verified 07.1 core, hosted SQL, transport and scoped personal read owner.
Commands and mounted sharing UI remain pending. See [executed evidence](../plans/migration/evidence/07.1-invitations-read.md).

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

The scoped platform read is verified below. Next implement transactional invitation
issue/respond/cancel, exact durable
retries, private blocking/notification effects, personal/shared transitions and retained
UI. Copied expiring single-use joins, optional email, bulk responses, reset/recovery,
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
