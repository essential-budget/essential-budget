# Bulk flow category replacement

The A095 operation replaces the base category of every matching flow in one
budget. It preserves money direction: both categories must have the same type.
It does not rewrite explicit occurrence overrides or frozen History. Accounts,
payments, schedule definitions, closed positions and category definitions retain
their identities and values.

## Command and original review

`flow.replaceCategory` contains only `requestId`, `budgetId`,
`expectedScopeRevision`, `oldCategoryId` and `newCategoryId`. The destination is
required. Actor identity, counts, financial values and original rows are never
accepted as command authority. Shared migration `0157` exposes
`fn_flow_category_replace` and validates current writer authority, the complete
reviewed revision and destination eligibility inside the write transaction.

The shared preparation consumes the complete budget-occurrence read and captures
the original source category, destination category and every matching base flow.
It excludes unrelated parents, payments, History and occurrence overrides from
recovery storage. Parent ordering is deterministic. Original schedules, their
versions and closed-position markers remain part of each captured parent. The
capture is immutable and can be serialized without losing its correlation rules.

Owner/editor access is required for preparation; this client check does not
replace transactional authorization. Missing destinations, changed direction,
foreign or inconsistent rows, stale revisions, duplicate parents and exhausted
version/revision successors are refused. A missing source is valid only
when there are no matching parents. This preserves the retained distinction
between an invalid destination and a valid empty result. Replacing a category
with itself retains the existing operation: each matching parent is counted and
advances once.

## Committed result

The committed result contains `requestId`, `scopeRevision`, `updatedCount`,
flow `entities` and an empty `deleted` array. Count, unique parent identities and
one-budget membership must agree. Every successful batch advances the revision
exactly once, including an empty result, so the operation can enter the existing
positive-revision receipt ledger. Each affected parent version advances exactly
once. An empty batch changes no financial row and must still create a delivery
entry and durable receipt. Exhausted revisions are refused before either outcome.

Original-intent correlation requires the exact complete parent set. Apart from
the replacement category, parent version and update timestamp, every returned
field must match its captured original. This includes creation metadata,
accounts, flags and complete schedules. Partial batches, extra parents, changed
schedules or unrelated financial changes are rejected. Actual SQL tests also
independently verify unchanged tables that do not appear in the receipt, and
exercise later payment reversal for each money direction.

A refreshed read can confirm that the original review still matches; it cannot
silently replace an uncertain request's saved original. The complete-budget owner
retains exact replay and requires explicit fresh review after a definitive conflict.

## Transactional ownership

The RPC acquires the existing identity and budget locks and rechecks current
writer access before exact replay. Normalized input binds the request fingerprint;
the same request returns its original stored result even after references or the
destination change. Changed payloads under the same identifier are refused. An
originally empty replay never moves subsequently created or reassigned flows.

The complete matching parent set is selected and checked under the budget lock.
Every matching parent advances once, followed by one budget invalidation, one
scope revision, one delivery entry and one receipt. An empty selection records
the invalidation and receipt without changing a financial row. Destination
validation is limited to the authorized budget, so an unrelated source category
does not disclose its type. Both transaction isolation levels are covered by
concurrent replay, competing commands, revocation, destination rename and new-flow
controls.

The result must fit the existing 8 MiB RPC transport envelope. An oversized
complete receipt, exhausted version, late delivery failure or any other error
rolls back the whole operation. There is no partial batch or client-derived
financial calculation. Public execution is limited to the appropriate hosted or
local application role, helpers remain private, and local recovery prerequisites
still apply. No table DML grant or archive field is added.

## Adapter and durable ownership

The shared `mutateFlowCategoryReplacement` adapter method dispatches the strict
command through `flow-category-replacement.mutate`. Hosted HTTP uses
`fn_flow_category_replace` with current scoped credentials and bounded request
cleanup. Adapter checks validate the basic receipt; the occurrence owner validates
the full original parent set and unchanged content. Saved originals never enter
RPC input. Deferred native paths fail before credentials or IPC.

The existing scoped occurrence journal retains exact intent across uncertain
outcomes, disposal and newer reads. Pending same-budget writes through the owner
serialize against replacement. Malformed or unrelated dispatched replies preserve
uncertainty; definitive conflicts retire the original and require a fresh review.
Access loss clears visible financial state and disposed scopes ignore late replies.

Canonical rows remain the last complete read. Presentation applies only actual
committed parent entities. Every committed batch, including zero parents, requests
a complete reload; an earlier invalidated read drains first. A failed reload does
not reclassify the committed mutation, and bounded refresh retry remains available.
`settled()` includes reload work. Old replay cannot overwrite a newer complete read.

## Evidence boundary and continuation

The [shared preparation evidence](../plans/migration/evidence/06.4-flow-category-replacement-intent.md)
covers the command, durable original and result-correlation functions. The
[transactional evidence](../plans/migration/evidence/06.4-flow-category-replacement-sql.md)
covers atomic SQL. The
[ownership evidence](../plans/migration/evidence/06.4-flow-category-replacement-owner.md)
covers adapter boundaries, durable recovery and actual SQL round trips. No new
mounted product control is claimed. The standalone A094 account replacement has
additional live-payment accounting requirements and remains separate. Exact
T0088/T0111 mappings and D1437 still need their remaining transactional evidence
before whole acceptance can advance.
