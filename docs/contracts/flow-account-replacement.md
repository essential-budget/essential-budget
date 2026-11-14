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
revision, destination references and allowed account identities. The original-intent
matcher additionally checks the complete affected parent set, exact successor
versions, preserved parent/schedule content except the authorized reference and
update metadata, and exact net changed account membership. It accepts authoritative
account balances and versions without synthesizing them from a stale client read.

## Original intent

`flowAccountReplacementIntent` prepares one complete authorized budget snapshot.
Its private baseline contains affected parents, their open overrides/payments and
only needed account/category references, including the destination and any present
source. Closed markers remain within complete parents; closed overrides, frozen
History and unrelated rows are omitted. The strict public command selector removes
all baseline data before dispatch. Missing unused sources and valid empty batches
remain supported.

The preparation checks current review revision, membership, uniqueness, open
schedule positions, visible reference validity, parent version capacity, transfer
collisions and protected changed payments. Explicit old-account or cleared-transfer
overrides can make a base change financially inert. Unchanged protected payments
remain valid. Moving an untouched payment does not increment its version, so an
exhausted payment version alone is not a blocker. Accounts at their version limit
are allowed when the complete batch has zero net contribution.

`occurrence-posting.ts` now owns the existing shared posting validation, movable
payment predicate and exact net account identity calculation used by ordinary Save
and this batch. Integer contributions aggregate across all original open payment
positions, allowing opposing contributions to cancel and exact intermediate values
above the wire range. Changed per-occurrence totals still have the safe bound.
These helpers correlate membership only; SQL independently enforces final balances,
account-type totals, hidden receipt/source associations and current authority.

A new complete read may confirm the same original baseline after deterministic
ordering, but a changed review, payment, parent, override or relevant account never
rebases the pending request. Serialized originals remain valid for exact retry.
The owner integration follows next; this preparation alone does not dispatch or
persist a request.

## Evidence boundary and continuation

[Executed SQL evidence](../plans/migration/evidence/06.4-flow-account-replacement-sql.md)
covers direct authorization, financial readback, reversal, rollback, replay and
both-isolation concurrency. Helpers remain private; only the appropriate hosted
or local application role can execute the public function, and local recovery
prerequisites still apply. No table DML permission, stored field, backup format or
new application service is introduced.

[Executed original-intent evidence](../plans/migration/evidence/06.4-flow-account-replacement-intent.md)
binds the preparation to complete unit coverage, ordinary Save regressions and
actual committed SQL rows for all three writer roles.

Add shared adapter dispatch and scoped
retry ownership. Preserve uncertain originals across newer reads, serialize
same-budget writes through the existing owner, and reload complete committed state
for nonempty and empty batches without reclassifying a commit after read failure.
No new mounted control, real hosted-service validation or packaged native
acceptance is established by this dependency. Exact T0088/T0111 mappings and D1437
remain open before whole bulk acceptance can advance.
