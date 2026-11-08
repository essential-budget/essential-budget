# Personal budget selection and ordering

Status: shared SQL, browser contracts and a scoped durable controller are
implemented in 06.2. The retained budget grid is the next consumer. Packaged
native operation mapping remains deferred; its adapter returns an explicit
unavailable capability for these operations.

Grouping uses the explicit `budgets.sharing_mode` setting. Storage, versioned
recovery and authorized read/new-receipt propagation are implemented. Current
reads require the field; historical receipts remain exact and cause a bounded
refresh when they lack complete details. A Shared budget can have one current
member, so neither owner permission nor member count is a grouping rule. See
[storage evidence](../plans/migration/evidence/06.2-budget-sharing-storage.md) and
[read compatibility](../plans/migration/evidence/06.2-budget-sharing-reads.md).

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

## Browser controller and recovery

The session owns one lazily loaded navigation controller. Immutable confirmed
state is distinct from optimistic selection/order and uncertain commands. Writes
use the shared mutation pipeline, validate the whole command before dispatch, and
persist its exact UUID/payload first. Concurrent identical requests share one
operation; another intent waits while the earlier result is uncertain. A matching
committed receipt retires its journal. Older receipt replay cannot replace a newer
confirmed read or rewind either authoritative version.

Each browser journal record has its own atomic key scoped to instance and person,
so another tab's intent survives reload. Recovered commands require explicit exact
retry and do not appear optimistically. Corrupt, oversized or mismatched records
remain retained and block writes with a separate recovery error. A failed cleanup
also blocks new writes until explicit recovery can finish it. Readable server data
remains available; an authoritative read never silently retires an unknown write.

Settings hints refresh prerequisites, loaded navigation and budget rows
concurrently. An unopened navigation controller adds no network read. The
`bootstrap.refresh` operation uses the existing bootstrap RPC within an already
established hosted session. Initial bootstrap still replaces its binding; a
successful same-session refresh preserves independent reads and writes. Revoked,
failed, malformed or identity-changing refreshes invalidate that binding. An old
refresh cannot invalidate a newer bootstrap. Sign-out and group changes close the
controller and discard late responses without erasing uncertain journal records.

See the [controller evidence](../plans/migration/evidence/06.2-budget-navigation-session.md).

## Grouped budget list and device layout

The retained list groups budgets only from confirmed saved Personal/Shared state.
A shared budget with one owner remains Shared. A row awaiting complete details
uses an updating group. Row selection previews list actions; opening a financial
destination remains a separate consumer. Within-group dragging uses the existing
durable reorder command and preserves other groups' positions. Cross-group,
pending and stale-order attempts cannot write.

Device column layouts are instance/person-scoped presentation preferences. Their
closed version-2 contract contains four unique column identifiers, order/visibility,
sizing mode and bounded integral widths for fixed sizing. The control column is
not stored. Writes persist before publication and retain explicit retry on failure.
Personal export can capture the layout with other device preferences; restore adopts
it only when the person selects that existing option. No budget authority derives
from a device layout. See the [grid evidence](../plans/migration/evidence/06.2-budget-grid.md).

## Responsive list actions

Toolbar actions use actual measured widths and retained left-first priority.
Overflow entries retain the same current permissions and pending-write guards.
Hidden measurement buttons are inert. More Options supports keyboard and touch;
choosing an action waits for the overflow modal's dismissal before opening the
feature. Resizing away the menu restores focus to an enabled visible action.
No action executes after unmount or after its latest permissions disable it.
See the [toolbar evidence](../plans/migration/evidence/06.2-budget-toolbar.md).
