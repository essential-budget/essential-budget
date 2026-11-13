# Explicit History deletion

Status: shared preparation, closed-position storage/recovery, the public atomic
command, hosted adapter dispatch, durable ownership and bilingual confirmation
are implemented and verified for the website/PWA path. This contract does not by
itself establish complete A119/T0106 acceptance.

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
scope invalidation. Receipt correlation establishes identity and sequencing.
The executed database tests independently verify financial and authorization effects.

Read preparation does not grant mutation permission. The shared owner uses current
session capability and the committed database response. It retains the exact
uncertain command for retry and reloads the full budget after confirmation.

## Closed positions after removal

Migration `0154` permits a null `schedule_positions.history_id` to represent a
closed ordinal whose History was explicitly removed. The resolved/deleted state
remains unchanged. The existing composite foreign key still checks every linked
record's exact budget, schedule, position and state. Deferred constraints reject
coexistence of a removed marker and any History at that ordinal, in either insertion
order. The shared operational budget write guard prevents stale repeatable-read
transactions from both committing. Budget-cascade cleanup remains valid.

Persisted schedule entities include `removedHistoryPositions` only when nonempty.
Its unique ordinals must be a subset of the schedule's resolved/deleted positions.
Complete reads require History to be absent for precisely those declared removals
and retain the existing exact History checks elsewhere. The array is copied and
frozen with the flow. Calculation continues to exclude every closed position
through the original status arrays; no synthetic History or second payment is
created. Removing the live schedule also removes its obsolete position guards.

Content version 3 preserves this nullable marker through complete capture, identity
mapping and native materialization. Older versions still require a nonnull History
reference. Both hosted and portable metadata readers use one supported-version
schema. Migration `0155` advances only new captures; unfinished old catalogs and
their captured payloads keep their original version. See
[portable recovery formats](portable-backups.md#budget-grouping-and-content-versions).

## Atomic command

Shared migration `0156` exposes `public.fn_history_delete(jsonb)` only to the
applicable authenticated runtime role. Its private validator accepts exactly the
six shared command fields and canonicalizes integral version numbers. The existing
identity guard and current mutation actor prerequisite run first. Budget edit or
owner authority is checked before and after acquiring the budget guard, including
before returning a stored receipt. An existing request ID can return only its
original canonical command's receipt.

The History row and reviewed budget revision must still match. The command locks
stored associated transactions and inspects manual/applied state, exact occurrence
membership, receipt links/postings, source identities and reverse bank matches.
Open payments at the selected closed key cannot be silently detached. Unsupported
protected dependencies refuse the whole transaction. Fully detached unrelated
payments remain unchanged.

Eligible actual payments retain their IDs, amounts, dates, descriptions, source
and financial effects. Their flow, live schedule and History owners become null;
the original schedule/ordinal remain and their versions advance once. Account
rows and balances are not written. If the original schedule still exists, the
command retains the same resolved/deleted closed ordinal, including after a prior
timing reset detached its live History link. The exact old marker is replaced
within the same guarded transaction so immediate constraints also remain valid;
no open state commits. A missing original schedule needs no obsolete marker.
The affected schedule and flow versions advance safely.

The committed result contains only the exact History tombstone. One scope revision
publishes affected flow/transaction versions, the History deletion and a complete
budget invalidation. The receipt is inserted in that transaction. A failure even
at receipt insertion rolls back all earlier effects. The required consumer must
reload complete state and must not infer balance changes from the tombstone.

Later reviewed timing and planned-amount changes share a private predicate for
fully detached applied manual payments at explicit removed-History markers.
Unknown legacy orphan refusal remains unchanged. The marker stays closed through
both kinds of change, including a combined save; explicit later schedule/flow
removal clears its obsolete guard without re-archiving the preserved
payments. Content-version-3 capture and native recovery preserve the result without
replaying financial effects.

## Durable client ownership

The shared adapter exposes `mutateHistoryDeletion` through
`history-deletion.mutate`; hosted dispatch calls `fn_history_delete` with only the
strict public command. Both deferred native transports refuse before credentials
or IPC. The existing occurrence journal stores original History and complete
payments, keeping exact uncertain retries after refresh, disposal and recovery.
Complete-revision deletion and grouped moves serialize every same-budget write.
Definitive conflicts retire the old request and require a newly reviewed intent.

Pending presentation preserves the recorded History. A committed tombstone removes
it from History/report calculation while retaining the original closed ordinal.
Canonical flows, payments, account balances and timestamps remain untouched until
a complete read. A stale read already running at commit is drained before the
replacement starts; `settled()` includes that replacement. Failed reloads remain
read errors with bounded refresh retry, never an uncertain committed deletion.
Current access loss clears visible state and stale replies cannot restore it.

## Mounted confirmation

History's toolbar and event inspection open the same explicit StandardModalLayout
confirmation. Report inspection reuses it. It displays the original recorded name,
date, amount and actual payment count, with complete English and Spanish
explanations of permanent History/report removal, unchanged balances, preserved
payments and the closed occurrence. There is no reversal choice. Known protected
payments or exhausted versions explain why confirmation is disabled; a surviving
live parent and Undo eligibility are not prerequisites.

The shared History request hook preserves both Undo and deletion's original
intent. An uncertain deletion retains its exact request and original label across
selection, reload and retry. A definitive conflict reads a fresh complete archive
and requires an explicit reviewed retry with a new request ID. A failed review
offers bounded read retry. Choosing the current version returns to inspection.
Current edit authority gates dispatch; scope retirement suppresses late UI
callbacks. Both History and report entry points fence dismissal by their owning
target epoch, so an older dialog cannot close a replacement.

## Verification and remaining delivery

Database verification is recorded in
[atomic deletion evidence](../plans/migration/evidence/06.4-history-deletion-sql.md).
[Durable client evidence](../plans/migration/evidence/06.4-history-deletion-owner.md)
records exact retry ownership, access-loss cleanup, complete reload and the hosted
request boundary. [Mounted confirmation evidence](../plans/migration/evidence/06.4-history-deletion-ui.md)
records bilingual controls, independent financial readback and exact recovery in
both browser engines. Native delivery remains on the deferred desktop track.
A119/T0106 retain their broader acceptance obligations. These dependencies alone
do not establish completed feature acceptance.
