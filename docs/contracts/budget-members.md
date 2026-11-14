# Accepted budget-member read

Status: verified 07.1 core/hosted SQL dependency. The scoped platform read owner,
retained sharing UI, invitations and member mutations remain subsequent slices.
See [executed evidence](../plans/migration/evidence/07.1-members-read.md).

`public.fn_budget_members_read({ budgetId })` returns one stable hosted snapshot.
Current authenticated identity and instance membership precede request validation.
Only the exact budget ID is accepted; caller identity and requested privilege are
never client-supplied. An owner may read sharing details. View/edit members require
`share_details_visible_to_all`; instance administration gives no extra budget access.
Missing/foreign budgets and hidden details return denied, not an invented empty list.

The result contains the requested budget ID, server-derived actor ID, current budget
version, visibility flag and accepted membership rows. Each row has user ID, nullable
email, view/edit/owner role, membership version, UTC millisecond creation instant
and active status. Active requires both the existing active-identity predicate and
current instance membership. Retained inactive grants stay visible as inactive;
soft-deleted email projections remain null. This read does not convert roles or
assert that every retained owner can currently sign in.

Rows sort deterministically by case-folded email with binary collation, null emails
last, then identity. There is no commercial member cap. Other budgets, unshared
instance users, public usernames, invitation records/digests, Auth metadata,
credentials and financial rows are absent. Pending invitations require their own
later lifecycle/read; this accepted roster must not simulate an empty invitation list.

The stable definer fixes its search path to `pg_catalog` and schema-qualifies its
data and authorization functions. Only the hosted authenticated role can execute
it; current authorization still applies inside the function. Anonymous/service
execution and direct membership-table reads remain denied. Migration 0172 is hosted
only; local sharing stays absent. No table, backup-content or financial write changes.

`packages/core/src/budget-members.ts` owns strict inferred schemas, exact request/
authenticated-actor binding and detached immutable snapshots. Unknown fields,
malformed email/date/identity, unsafe versions, duplicate members, a missing or
inactive caller and hidden non-owner details fail validation. Null email is an
explicit unavailable identity label, never a public-profile fallback. Presentation
and translation belong to the future retained UI.

Member mutation authorization, co-owner equality, last-owner protection, role-change
conflicts, exact uncertain replay and scope invalidation remain transactional
requirements of the next dependencies. A read receipt grants no new authority.
No-email invitations, copied single-use links, instance provisioning and resets
must keep budget ownership, instance administration and management authority distinct.
