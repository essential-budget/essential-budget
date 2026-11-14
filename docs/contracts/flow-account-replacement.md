# Bulk flow account replacement

A094 replaces every matching base primary or transfer account reference within one
budget. The source account remains present. Explicit occurrence overrides and
frozen History retain their original meaning. Only live financial contributions
whose effective posting accounts change move between the old and new accounts;
opening balances and archived contributions remain where they were recorded.

## Atomic command

`flow.replaceAccount` accepts only `requestId`, `budgetId`,
`expectedScopeRevision`, `oldAccountId` and `newAccountId`. The destination must
exist in the authorized budget and differ from the source. A missing unused source
is a valid empty batch. Actor identity, counts, account balances and original rows
are never accepted as command authority. Shared migration `0158` exposes
`fn_flow_account_replace` with private strict normalization.

Current writer authority is checked before and after the existing budget lock,
and before exact replay. Normalized input binds the request identity. A changed
payload or a different recorded command under that identifier is refused. The
complete reviewed budget revision must match before any new write. An exact replay
returns its original committed result even after later references or destination
metadata change, and never applies financial contributions twice.

All matching parents are selected under the budget lock and advance once. Both
primary and transfer references are replaced in the same statement. The operation
rejects a collapsed base transfer or open explicit override, including an override
with no payment. Closed rows keep their frozen financial context.

## Financial ownership

Before changing base references, SQL captures effective contexts for stored open
payment and receipt positions using `fn_open_occurrence_context`. It compares the
same contexts afterward. An explicit account override or cleared transfer can
make a base change financially inert; those overrides are preserved.

When effective posting changes, the existing ordinary occurrence Save protection
boundary applies. Protected bank/receipt/source links, receipt associations,
detached or archived payment links and non-applied rows refuse the whole batch.
Unchanged protected contexts may remain in place. Applied manual contributions
are reversed from their old context and applied to the new context through the
existing `fn_apply_account_deltas` helper. Payment rows themselves do not change.

Deltas aggregate across the complete batch before any account version advances.
Only nonzero net changes advance the old and new account versions. Opposing
contributions can cancel, leaving all account rows unchanged. Internal exact
numeric deltas may exceed the wire range, but each final balance and every account
type/total aggregate must remain a safe integer. Source, destination and unrelated
accounts retain opening and archived contributions. Later payment reversal uses
the new effective accounts, or the preserved explicit override.

History Undo continues to refuse restoration when inherited financial references
now differ from the archive, with complete rollback. If a preexisting explicit
account override preserves the archived context, Undo can reopen it. Reopening an
archived applied payment leaves balances unchanged until that payment is deleted;
reversing a resolved archive without payments restores its original account
contribution directly. Newer open payments remain on their replacement account.

## Committed result

The result contains `requestId`, one positive successor `scopeRevision`,
`updatedCount`, complete flow/account `entities` and an empty `deleted` array.
`updatedCount` counts unique parent flows, independently of account entries. A
nonzero net contribution returns both changed old/new accounts; otherwise it
returns no accounts. No unrelated account, payment, override or History entity is
part of this result. Each changed parent and account has one successor version.

Every success, including a zero-parent result, records one budget invalidation,
one revision, one delivery entry and one durable receipt. A zero-parent result
changes no financial rows. Version exhaustion, transfer collision, protection
failure, unsafe final values, late delivery failure or a complete result exceeding
the existing 8 MiB RPC envelope rolls back the entire transaction.

The shared wire schemas validate counts, uniqueness, same-budget membership,
account-pair shape and bounded values. Basic receipt correlation checks request,
revision, destination references and allowed account identities. Exact original
parent/posting correlation and durable client ownership are the next dependency;
basic command correlation alone cannot establish the complete original parent set.

## Evidence boundary and continuation

[Executed SQL evidence](../plans/migration/evidence/06.4-flow-account-replacement-sql.md)
covers direct authorization, financial readback, reversal, rollback, replay and
both-isolation concurrency. Helpers remain private; only the appropriate hosted
or local application role can execute the public function, and local recovery
prerequisites still apply. No table DML permission, stored field, backup format or
new application service is introduced.

Prepare the complete original intent, then add shared adapter dispatch and scoped
retry ownership. Preserve uncertain originals across newer reads, serialize
same-budget writes through the existing owner, and reload complete committed state
for nonempty and empty batches without reclassifying a commit after read failure.
No new mounted control, real hosted-service validation or packaged native
acceptance is established by this dependency. Exact T0088/T0111 mappings and D1437
remain open before whole bulk acceptance can advance.
