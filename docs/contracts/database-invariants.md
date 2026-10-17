# Database privileges and financial structure

Status: phase 02.3 in progress. These are database protections under active
verification, not a completed financial command API or product acceptance gate.
The [foundation contract](database-foundation.md) defines migration selection,
initialization-only upgrades, raw types and the disposable database boundary.

## Resource and privilege matrix

`supabase/access-matrix.json` enumerates every installed application/private
table and routine for nine principals: anonymous, unapproved, unrelated, view,
edit, owner, instance administrator, service provisioning and local application.
The live local and hosted catalogs must match the inventory exactly. Each table
retains its budget, personal, instance or internal resource policy even while
direct access is denied. An instance administrator receives no implicit access
to another budget's data.

Migration `0015_privilege_boundary` removes application-role database/schema
creation, private-schema access, direct table rights and broad/default function
execution. It explicitly handles PUBLIC and known role grants at both global and
schema default levels. Only local initialize/bootstrap, authenticated hosted
bootstrap and service-role first-owner provisioning are regranted. Financial
commands, jobs and file operations have no client entry point yet. The service
role is not a general financial-data API.

Tests compare effective table/function privileges, attempt direct table reads
and deletes under every principal, and reject public/extensions/schema creation.
The hosted probe independently checks effective schema, table, column and routine
grants plus RLS against actual services. Default tests use synthetic Auth fixtures
and never load hosted credentials.

## Category structure

Migration `0016_category_invariants` preserves two category levels: a root and
its immediate children. Same-budget/type foreign keys, immutable category
identity/scope and a per-budget mutation guard reject self-parenting, cycles,
third levels and nesting a category that already has children. Reparenting a
child or nesting a childless root remains valid. Deleting a referenced parent
requires its later replacement/deletion command; explicit whole-budget deletion
can remove the complete tree.

The private `budget_guards` row is created with each budget. Updating its internal
revision serializes structural decisions and causes a stale Repeatable Read
transaction to abort. Its revision is distinct from the public entity version
and from the client change cursor. Tests establish both competing snapshots
before releasing their synchronization barrier.

## Exact numbers and currency

Migration `0017_financial_input_currency` adds private JSON numeric parsers.
Money must be a JSON number with an exact integer value within the safe integer
range. Fractions are rejected before a bigint cast can round them. Quantity must
be positive, within the safe range and exactly representable with at most eight
decimal places before storage assignment. Numeric strings, nulls, arrays and
objects are rejected. Mathematically integral forms such as `1.000` or `1e3`
remain valid. The later command boundary must invoke these parsers; direct
trusted SQL casts are not a substitute for input validation.

Currency becomes permanently locked when financial data is first inserted or
updated. This includes a zero-balance account, a pending receipt, a scheduled
amount and an explicitly priced shopping item. Unpriced shopping content and
categories do not lock it. Failed transactions roll back the lock. Removing the
last financial row does not reset it; renaming the budget or retaining the same
currency is allowed. No conversion occurs.

The durable `budget_guards.currency_locked` value is recovery-critical metadata.
Phase 05 must include it in complete backup/restore and independent recovery;
reconstructing it solely from remaining financial rows would lose its meaning.
The budget parent key is locked before its private guard to order currency
changes against first financial entry. Later RPCs still need authorized expected
version/currency validation so stale client inputs cannot silently change units.

## Transfer coherence

Migration `0018_transfer_invariants` derives an internal flow `category_type`
from its referenced category under a key lock. A composite foreign key preserves
that agreement within one budget, and a check constraint relates the type to
destination presence. Income and expense flows have no destination;
transfer flows require a distinct same-budget destination account. Changing a
category cannot invalidate its existing flows. A flow can atomically change both
category and destination to another valid combination. Its identity and budget
remain immutable.

The internal type is always read from the actual category, overriding a supplied
value. It belongs to the raw database contract and is omitted from application
inputs. Income/expense category changes cascade the internal type while retaining
the destination check. PostgreSQL [foreign keys](https://www.postgresql.org/docs/17/ddl-constraints.html#DDL-CONSTRAINTS-FK)
enforce the cross-table relation in both directions. The tests include concurrent
category changes and flow creation under Read Committed and Repeatable Read.

An earlier indexed generated category discriminator caused deadlocks in both
existing category-reparent races. D130 preserves the failed run and diagnostic.
The final design uses the existing category identity/type key, avoiding that
additional indexed generated column and preserving the strict race expectations.

## Remaining work

This checkpoint does not yet expose authorized financial writes or establish
complete history/snapshot consistency, aggregate arithmetic, receipt reversal,
refund-cycle prevention, transactional version predicates or mutation receipts.
Initial creation of a budget and its owner must become one authorized command;
trusted fixtures can currently create a budget without an owner. Existing
last-active-owner guards cover subsequent ownership loss, not that initial
command. These obligations remain in 02.3 and their feature/protocol owners.

Default direct access stays denied while the controlled APIs are built. No
browser, adapter, packaged desktop, full hosted financial operation or backup
acceptance result follows from these SQL protections alone. D106 remains open
for financial RPC, adapter and import enforcement.
