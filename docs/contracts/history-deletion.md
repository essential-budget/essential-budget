# Explicit History deletion

Status: shared command, original-context preparation and receipt schemas are
implemented. Atomic SQL, adapter dispatch, durable mutation ownership and mounted
confirmation remain pending. This contract does not establish a working deletion
control or complete A119/T0106 acceptance.

## Retained behavior

A119 removes one explicitly selected History record. It leaves account balances
unchanged and does not restore the scheduled occurrence. Undo remains the separate
operation that reopens an occurrence and, where supported, offers balance reversal.
Historical records are retained without commercial, age or count-based pruning.
T0106's replacement requires explicit deletion, preserved snapshots and performance
evidence. The retained write-permission cases require owner/editor success and
viewer, unaccepted, revoked and unrelated-user refusal.

## Implemented shared boundary

`historyDeletionContext` captures an existing complete budget read and its complete
archived-payment read through the existing History inspection helpers. The budget
revision, History version, original identity, frozen labels and complete actual
payments must agree. The resulting context is detached from caller-owned input
and deeply frozen. Current names, amounts and live parent availability do not
replace the recorded values. A later refresh cannot silently rebase confirmation.

`historyDeletionIntent` retains that original History and its exact payment set
for durable recovery. It refuses missing, duplicated, replaced or foreign payments,
incorrect occurrence membership, exhausted versions and protected payment sources.
Only applied manual payments without a receipt or import identity qualify for this
command. Source-backed payment and receipt transitions retain their dedicated
banking/receipt dependencies. Hidden reverse links remain a server responsibility.

`historyDeletionIntentCommand` selects only `command: "history.delete"`,
`requestId`, `budgetId`, `historyId`, `expectedVersion` and
`expectedScopeRevision`. Original archive content, actor IDs, calculated balances
and Undo choices are not accepted command fields. History version and budget
revision must leave room for one safe integer successor.

`historyDeletionResultSchema` accepts one versioned History tombstone with its
budget identity and no replacement entities. `matchesHistoryDeletionReceipt`
requires the exact request, budget and History identities and exactly the next
History version and budget revision. This matches the intended one-transaction
scope invalidation. Receipt correlation establishes identity and sequencing; the
pending SQL tests must independently establish financial and authorization effects.

Read preparation does not grant mutation permission. The mounted owner must use
the current session capability and committed database response, retain the exact
uncertain command for retry and reload the full budget after invalidation.

## Required atomic implementation

The current `schedule_positions.history_id` is non-null and restricts History
deletion. Transactions and receipts also have restrictive History references.
Removing those references alone would break the complete-read marker contract
or allow an occurrence to reappear. The next dependency must explicitly represent
a closed position whose History has been removed, preserve that closure through
projection, schedule changes and complete backup/restore, and maintain the existing
strong checks for every position whose History still exists.

The command must acquire the established identity/budget guards, recheck current
edit authority after waiting, compare the reviewed scope and History versions,
inspect actual stored payments and hidden receipt/import links, and perform all
writes and receipt publication in one transaction. Exact retries return the original
receipt only after current authorization; changed requests cannot reuse its ID.

Applied manual payment identities, amounts, dates, descriptions and financial
effects must survive deletion. They must not become open payments, acquire current
replacement references, or be archived again by unrelated definition cleanup.
No account balance or balance version changes. The new closure, detached payments,
remaining occurrence customization and original stable ordinal must agree, including
after live parent removal or schedule timing changes. Protected dependencies fail
atomically until their dedicated transition is supported.

Required evidence includes exact database state before/after, malformed and hostile
requests, all permission classes, stale/revoked/replayed commands, concurrent
deletion/Undo/payment changes, safe integer limits, rollback, both adapters,
complete backup recovery and mounted bilingual confirmation. These checks are
pending; the shared unit tests do not replace them.
