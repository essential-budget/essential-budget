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
accepted as command authority. The eventual transactional implementation must
validate current writer authority, the complete reviewed revision and destination
eligibility inside the write transaction.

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

The prospective result contains `requestId`, `scopeRevision`, `updatedCount`,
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
schedules or unrelated financial changes are rejected. Server-side tests must
also independently verify unchanged tables that do not appear in the receipt.

A refreshed read can confirm that the original review still matches; it cannot
silently replace an uncertain request's saved original. Future ownership must
retain exact replay and require explicit fresh review after a definitive conflict.

## Evidence boundary and continuation

The [shared preparation evidence](../plans/migration/evidence/06.4-flow-category-replacement-intent.md)
covers the command, durable original and result-correlation functions. The public
RPC, exact replay, authorization, rollback, adapter dispatch and mounted ownership
remain subsequent work. No new database permission or product control is claimed.
The standalone A094 account replacement has additional live-payment accounting
requirements and remains separate. Exact T0088/T0111 mappings and D1437 still need
their remaining transactional evidence before whole acceptance can advance.
