# Accepted budget-member read

Status: verified 07.1 core/hosted SQL and scoped platform read dependencies.
Retained sharing UI and invitation commands remain subsequent slices. The
[recipient invitation read](budget-invitations.md) is verified separately. The
[transactional commands and durable state owner](budget-member-lifecycle.md) are
verified separately.
See [SQL evidence](../plans/migration/evidence/07.1-members-read.md) and
[platform evidence](../plans/migration/evidence/07.1-members-owner.md).

`public.fn_budget_members_read({ budgetId })` returns one stable hosted snapshot.
Current authenticated identity and instance membership precede request validation.
Only the exact budget ID is accepted; caller identity and requested privilege are
never client-supplied. An owner may read sharing details. View/edit members require
`share_details_visible_to_all`; instance administration gives no extra budget access.
Missing/foreign budgets and hidden details return denied, not an invented empty list.

The result contains the requested budget ID, server-derived actor ID, current budget
version, nonnegative budget scope revision, visibility flag and accepted membership rows. Each row has user ID, nullable
email, view/edit/owner role, membership version, UTC millisecond creation instant
and active status. Active requires both the existing active-identity predicate and
current instance membership. Retained inactive grants stay visible as inactive;
soft-deleted email projections remain null. This read does not convert roles or
assert that every retained owner can currently sign in.

Rows sort deterministically by case-folded email with binary collation, null emails
last, then identity. There is no commercial member cap. Other budgets, unshared
instance users, public usernames, invitation records/digests, Auth metadata,
credentials and financial rows are absent. Pending invitations use their own
[recipient read](budget-invitations.md); this accepted roster never simulates an empty
invitation list. The invitation lifecycle and scoped transport remain pending.

The stable definer fixes its search path to `pg_catalog` and schema-qualifies its
data and authorization functions. Only the hosted authenticated role can execute
it; current authorization still applies inside the function. Anonymous/service
execution and direct membership-table reads remain denied. Migration 0172 is hosted
only; migration 0174 extends that stable read with the existing revision and the
established zero fallback when no revision row exists. Current read contracts require 0174. Local sharing stays absent. No table, backup-content or financial write changes.

`packages/core/src/budget-members.ts` owns strict inferred schemas, exact request/
authenticated-actor binding and detached immutable snapshots. Unknown fields,
malformed email/date/identity, unsafe versions, duplicate members, a missing or
inactive caller and hidden non-owner details fail validation. Null email is an
explicit unavailable identity label, never a public-profile fallback. Presentation
and translation belong to the future retained UI.

Member mutation authorization, co-owner equality, last-owner protection, role-change
conflicts, exact uncertain replay and scope invalidation are now enforced by the
separate transactional command dependency and scoped state owner. Mounted realtime/
UI composition remains next. A read receipt grants no new authority.
No-email invitations, copied single-use links, instance provisioning and resets
must keep budget ownership, instance administration and management authority distinct.

## Platform ownership

`readBudgetMembers` accepts only the strict budget request and dispatches
`budget-members.read` through the existing authenticated hosted transport. The
adapter checks both current actor and requested budget after decoding, using its
existing session leases, read admission, cancellation and bounded deadline.
Invalid input is refused before dispatch. Malformed or foreign replies are
retryable errors; denied/unauthenticated/membership-required remain distinct.
Deferred local and native hosted paths refuse before credential or IPC effects.

`createBudgetMembersSession` captures one validated session and budget, detaches
and freezes the request, and deduplicates pending refreshes. Each refresh clears
previous private rows before reading. Ready data is detached and frozen; loading,
denied, retryable error, idle and closed states remain explicit. Closing,
invalidation and disposal abort work and clear the roster immediately. Reopening
waits for canceled work to settle, and late replies cannot replace a newer result.
Existing shared read batches bound queued work; saturation requires explicit retry.

The composition caller must supply the lifetime signal for that exact instance,
user and budget and retire it on scope loss, including while the roster is idle.
This owner does not independently observe browser navigation or subscribe to
server changes. Future mounted composition must connect access invalidation,
refresh and lifetime disposal. Neither this read nor a cached roster authorizes a
mutation. The existing SQL read rechecks current authority on every request.

## Current state versus historical confirmation

Membership commands advance the existing budget scope revision without changing
budget metadata version. Removed and recreated grants can begin at member version
one again. The new revision is read in the same stable snapshot as authorization
and membership. The mutation owner refreshes current authorized state
and fences stale replies with that cursor; an older committed removal receipt must
never delete a newer grant locally. The platform/journal dependency and actual SQL
rejoin scenario are recorded in [executed evidence](../plans/migration/evidence/07.1-member-client-boundary.md).

The reader's `refresh(minimumRevision)` accepts a safe nonnegative budget floor.
That floor never falls within the same lifetime, including across close/reopen.
Raising it during a deduplicated read prevents an older result from publishing.
Invalid floors fail before dispatch; stale replies require explicit retry. The
mutation state owner raises this floor from observed current snapshots and committed
receipts, and separately reconciles current parent permission/metadata/visibility.
See [executed state evidence](../plans/migration/evidence/07.1-member-state.md).

Publication observers can announce a newer revision while a read is still pending.
The reader now clears its older published roster immediately, preserves the exact
active promise and rechecks the floor before acknowledgement. Both member and
invitation readers have failed controls and corrected coverage in the
[scoped invitation evidence](../plans/migration/evidence/07.1-invitations-owner.md).
