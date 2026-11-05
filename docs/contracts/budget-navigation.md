# Personal budget selection and ordering

Status: shared SQL and browser platform contracts implemented in 06.2. The retained
budget grid and its durable mutation controller are the next consumer. Packaged
native operation mapping remains deferred; its adapter returns an explicit
unavailable capability for these operations.

`budget-navigation.read` accepts an empty request and returns the current person's
selected budget, complete ordered budget IDs, settings version and personal
revision. Selection is nullable and otherwise belongs to that collection. The
response contains no financial rows or another person's navigation. The existing
budget collection and bootstrap use the same order.

`budget.select` carries a request UUID, expected settings version and nullable
budget ID. `budget.reorder` carries the same envelope and the complete unique list
of authorized budget IDs in the desired order. Instance administrators cannot
select inaccessible budgets; view-only members can change their own navigation.
Clients cannot supply an acting user or change another person's settings.

Both writes check current Auth, membership and all referenced budget rights in the
mutation transaction, including before exact receipt replay. A reused request ID
with a different action or normalized input is refused. A new write requires the
current settings version. Omitted authorized budgets cause a conflict so a stale
list cannot discard newly granted access. Reordering materializes contiguous ranks
only when order changes; it preserves other users' ranks and all financial rows.
Selection and ordering compete on the same personal version. A changed operation
advances it once; an unchanged operation preserves it. Both return a correlated
committed receipt with the resulting selection, order, version and positive cursor.

An unchanged operation with no prior personal revision establishes a genuine
cursor. Otherwise no-op writes do not emit another invalidation. Changed writes
atomically publish a current-user settings invalidation and delivery entry with
the receipt. Late version or revision overflow rolls back settings, sort rows,
events and receipts together. A replay returns its original receipt even after a
later write; the consumer must preserve the newer authoritative state when it
reconciles that older receipt. Existing scope invalidation and uncertain-write
handling remain mandatory.

No table, column, financial invariant, portable kind or archive version is added.
Existing `user-settings` and `user-budget-sort` rows already belong to personal
backup projection. The SQL regression verifies that committed selection, ranks
and sort versions appear in that closed source. Existing export source/capture
checks remain separate from packaged replacement-machine recovery.

See the [06.2 navigation evidence](../plans/migration/evidence/06.2-budget-navigation.md)
for measured scope, commands and remaining consumers.
