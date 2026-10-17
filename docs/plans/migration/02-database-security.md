# Phase 02: Database, identity, and security

Status: In progress. Phase 01 is complete for its local foundation gate. Slice 02.1 has a verified first checkpoint; the complete retained baseline and later identity/security slices remain pending.

Decisions: L2, L5-L6, L8, L26, L28, L36-L41, L46. Evidence: R3-R6, R8, R12, R28, R32; G1-G2; X2, X5, X9, X12, X14.

## Outcome

One shared database model enforces financial correctness and resource authorization independently of the client. Hosted extensions and identity plumbing remain outside the desktop migration set.

## Incremental slices

### 02.1 Baseline and migration selection

First checkpoint verified 2026-10-17; slice remains In progress. See [executed evidence and exact continuation](evidence/02.1-database-baseline.md) and [implemented database foundation](../../contracts/database-foundation.md). Four shared migrations establish 18 application tables, the guarded checksum ledger, PostgreSQL 17 UUIDv7 and live catalog types. The full foundation aggregate and ten real database cases pass. Remaining banking/receipt/product, shopping/recipe, asset/file/recovery, notification and job/revision families must be completed and reconciled before this slice ends. No financial client access is exposed.

Build a consolidated baseline for retained objects. Use ordinary history/event tables with necessary indexes; avoid unnecessary partitioning. Shared extensions are limited to `pg_trgm`; verify UUID generation on the selected major. Hosted-only Auth, Vault, cron, networking, storage, and realtime hooks have a separate explicit migration manifest.

Test initialization and repeat application safely on disposable instances. Generate database types and compare them with committed output. Record schema/version checksums in the app's own migration ledger without storing secrets in migration SQL.

### 02.2 Identity and bootstrap

Set online application IDs to Auth IDs and implement hardened user creation. Initialize one local identity without sign-in. Disable public signup before owner provisioning. Make first-owner creation atomic and deliberate, not dependent on an unguarded race between inserts.

Separate personal ownership, budget roles, and instance administration. Define last-owner leave/deletion, co-owner rights, account recovery without email, and user deletion invariants. One bootstrap RPC returns small session-wide state without repeated per-page initialization.

### 02.3 Policies, privileges, and invariant matrix

For each table and function, enumerate allowed actions for unauthenticated, unrelated user, view, edit, budget owner, instance administrator, and service/job roles as applicable. Give non-budget entities their own ownership policy.

Choose controlled RPC-only writes where invariants require coordinated changes, or prove equivalent constraint/trigger enforcement for directly exposed DML. Revoke broad/default function execution, schema creation, and unnecessary table rights. Definer functions use qualified relations, hardened search paths, narrow grants, and explicit resource checks. Never accept a claimed actor ID as authority.

Enforce same-budget foreign references, ownership changes, amount bounds, history consistency, version predicates, and transaction deduplication. Do not accept arbitrary client-computed financial results without validating their domain invariants.

### 02.4 Files and secret boundaries

Design private buckets, immutable object IDs, MIME/signature/size validation, short-lived signed URLs, and upload confirmation. Separate personal assets from budget assets. Restrict Vault functions to the intended service role and validate acting-user ownership before key use. Setup and dispatcher secrets never enter migrations, logs, API responses, or fixtures.

### 02.5 Search and translated errors

Keep stored search-language names as text with an allowlisted mapping and fallback. Maintain vectors through triggers; reindex through jobs when language changes. Test stemming and trigram partial matching, including languages without stemming support. Avoid stored types that prevent supported major upgrades.

Return stable error codes and parameters, mapped to translated client messages. Preserve G2 shapes, nulls, defaults, dates, and safe integers across both adapters.

## Gate

Automated schema/policy tests cover every application table and executable routine. Test direct table access as well as RPCs, forged cross-budget references, authorized-client invariant bypasses, concurrent revocation, concurrent last-owner changes, and definer abuse. Hosted/local shared behavior matches. No policy matrix row is omitted because normal UI cannot produce that request.

Next: complete phase 03 and begin shared runtime work.
