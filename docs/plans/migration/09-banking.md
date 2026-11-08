# Phase 09: Bank imports, SimpleFIN, matching, and Resolve

Status: Planned. Requires phases 04 and 06; coordinate shared transaction contracts with phase 10.

Decisions: L11, L36, L39-L40. Evidence: R5, R14-R16, R23, R28; G5-G6.

## Outcome

Users can populate and reconcile accounts manually, through worldwide file imports, or through optional SimpleFIN without duplicate financial effects.

## Incremental slices

### 09.1 Canonical transaction contract

Define transaction identity, source/account association, minor-unit amounts, currency, dates, pending/posted status, payee/memo, and balance semantics. Separate source identifiers from app entities. Preserve the matching/Resolve domain rules and stable deduplication guards.

Specify safe integer bounds and exact decimal-string parsing without intermediate floating-point dollar arithmetic. Validate all related account/budget references and permissions in SQL.

### 09.2 CSV/OFX/QFX import

Implement local parsing with explicit file/record limits and shared Zod validation. CSV provides mapping, delimiter/decimal/date interpretation, preview, errors, and currency confirmation/rejection. OFX/QFX handle the supported SGML/XML forms and transaction/balance fields with pinned parser dependencies.

Commit at least three public-safe representative fixtures per type. Prefer synthetic reconstructions of format structures over actual customer exports. Deduplicate repeated imports while preserving legitimate same-date/same-amount transactions. Test overlapping exports, missing stable IDs, reordered rows, encodings, timezone boundaries, malformed input, and partial failures.

Commit imports transactionally or as idempotent validated batches with explicit progress and retry semantics. Never leave an apparently successful half-import.

### 09.3 SimpleFIN connection and sync

Verify the current protocol before implementation. Handle setup-token claim, access URL validation, credential storage, connection/account identity, balances, pending transactions, optional fields, subscription errors, authorization errors, and missing-data responses.

Treat provider-supplied URLs and redirects as untrusted. Prevent credential forwarding to an unexpected host or address. Online credentials remain in Vault; local credentials remain in protected native storage.

Schedule a few jittered syncs per day, track request budget durably, overlap recent data, and walk historical windows within published limits. A retry or concurrent runner must not exceed the provider request allowance. Show initial backfill progress and lapsed/reconnect states without corrupting existing data.

### 09.4 Matching, Resolve, and balances

Port deterministic matching, manual matching, bulk resolution, account balance updates, and related UI. Test pending-to-posted transitions and re-imports without repeated history entries. Share the appropriate pure matching logic with receipt-to-budget features, but do not conflate distinct source identities.

Run concurrency tests for repeated syncs, a user resolving during sync, account deletion/replacement, and revoked access. Extend backup and realtime coverage for all added data.

## Gate

All format fixtures, exact-money tests, duplicate cases, matching regression tests, and real mutation round trips pass on both adapters. SimpleFIN contract tests run locally; record a live validation when credentials/account access are available. UI clearly states regional bank coverage while preserving worldwide file import.
