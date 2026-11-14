# Accepted budget-member commands

Status: verified 07.1 portable contract and hosted SQL dependency. Platform mutation
ownership and retained UI are subsequent work. See
[executed evidence](../plans/migration/evidence/07.1-member-commands.md).

`public.fn_budget_member_mutate` accepts three strict commands:

| Command                  | Fields besides command                             | Authority and behavior                                                                                                           |
| ------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `budget-member.role.set` | requestId, budgetId, userId, expectedVersion, role | Current owner changes an accepted member to view/edit/owner. Another owner's grant is protected, including no-op requests.       |
| `budget-member.remove`   | requestId, budgetId, userId, expectedVersion       | Current owner removes an accepted non-owner, or their own owner grant when another active owner has current instance membership. |
| `budget-member.leave`    | requestId, budgetId                                | Current view/edit member leaves their own budget. The actor is server-derived. Owners use the versioned removal action.          |

Non-owner leave works when sharing details are hidden; it does not require a
roster read or expose another member's version. A concurrent promotion to owner
prevents this leave command from removing the newly owned grant. Owner-managed
commands require the current membership version. Self-demotion requires another
active owner with current instance membership. Role assignment requires an active
target with current instance membership; removal can discard an inactive non-owner
grant. Instance administration grants no budget-management rights.

The existing identity serialization row is acquired before current Auth/session,
instance membership and budget authority checks and before row locks. Membership
and identity lifecycle writers use that same ordering. Its real revision update
rejects stale Repeatable Read snapshots. Strict input validation rejects extra
identity, email or privilege fields. Integral JSON version spellings are normalized
for the request fingerprint. All writes, permission checks, audits, invalidations
and the receipt are one transaction.

Changed roles advance the membership version once. A role no-op retains that
version and creates no change audit; its committed request still produces a fresh
budget/affected-person invalidation and a stable receipt. Removal returns the
adjacent tombstone version. Safe-integer overflow rolls the entire action back.
The budget's financial rows, metadata version, explicit personal/shared grouping,
other grants, invitations and backup history are not deleted by these commands.

Removal clears only that person's selected budget when it matches the removed
grant, advances the settings version safely and emits a settings invalidation.
The existing foreign keys remove that person's associated sort row. Other budget
selections and grants remain intact. The access audit records server-derived actor,
subject, action and previous/next roles. Budget and affected-person change hints
contain identifiers, operation, version and request correlation, never roster
emails or financial data. A removed person receives their personal invalidation
even after budget-channel access is lost. Current reads and worker authority checks
refuse the removed or demoted rights.

## Receipts and retries

Receipts contain command, requestId, budgetId, actorId, userId, previousRole, nullable
resulting role, memberVersion and scopeRevision. They contain no email, tokens,
Auth metadata or financial rows. Core schemas validate strict fields and safe
values, prohibit impossible co-owner histories and bind exact command/actor/target/
budget/version changes. Owner-managed self-actions must begin as owner; another
owner cannot be their target. Leave receipts identify only their non-owner actor.
A receipt describes the committed past action and grants no current access.

Receipts are isolated by actor and request ID. Reusing an ID for a different
normalized command fails. Active identity and instance membership are required
before any replay. Replaying another-member action additionally requires current
budget-owner authority. Exact self-action receipts remain confirmable after that
action removes or demotes its own grant; this returns only the historical receipt,
without reading the roster or restoring access. Rejoining later does not cause an
old leave retry to remove the new grant. The eventual durable owner must preserve
that distinction and refresh authorized current state after confirmation.

The function is hosted-only, a hardened definer with `pg_catalog` search path and
schema-qualified resources. Only authenticated execution is granted; anonymous,
service and direct membership DML stay denied. Existing guard triggers are unchanged.
There is no new table, backup format, commercial quota, transport or dependency.

## Remaining sharing lifecycle

This covers A042 role changes, the accepted-member portion of A043 removal and
A052 non-owner leave at the core/SQL boundary. Pending invitation cancellation in
A043 is separate. A039 invitations/acceptance, A046/A047 personal/shared transitions,
other retained sharing reads, notifications/blocking and complete UI still require
their own implementation and evidence. No-email copied single-use joins and
owner-assisted reset/recovery remain required. Budget ownership, instance
administration and proven management authority must stay distinct.
