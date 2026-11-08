# Phase 02: Database, identity, and security

Status: In progress. Phase 01 is complete for its local foundation gate. Slice 02.1 is complete for the structural baseline; 02.2 identity/bootstrap is complete for its database/hosted scope; 02.3 is complete for the implemented database/hosted privilege and invariant boundary. Continue 02.4 files/secrets and 02.5 search/errors.

Decisions: L2, L5-L6, L8, L26, L28, L36-L41, L46. Evidence: R3-R6, R8, R12, R28, R32; G1-G2; X2, X5, X9, X12, X14.

## Outcome

One shared database model enforces financial correctness and resource authorization independently of the client. Hosted extensions and identity plumbing remain outside the desktop migration set.

## Incremental slices

### 02.1 Baseline and migration selection

Complete for the structural baseline on 2026-10-17. See [executed evidence and exact continuation](evidence/02.1-database-baseline.md) and [implemented database foundation](../../contracts/database-foundation.md). Twelve shared migrations establish 67 application tables, two private ledger tables, four routines, atomic checksum replay and catalog-derived raw types. The full foundation aggregate and 33 database cases pass. All 355 source-object dispositions map to targets or explicit later protocols/projections/platform responsibilities. No financial client API or complete security gate is exposed or passed.

Build a consolidated baseline for retained objects. Use ordinary history/event tables with necessary indexes; avoid unnecessary partitioning. Shared extensions are limited to `pg_trgm`; verify UUID generation on the selected major. Hosted-only Auth, Vault, cron, networking, storage, and realtime hooks have a separate explicit migration manifest.

Test initialization and repeat application safely on disposable instances. Generate database types and compare them with committed output. Record schema/version checksums in the app's own migration ledger without storing secrets in migration SQL.

### 02.2 Identity and bootstrap

Complete for the database/hosted boundary on 2026-10-17. The [contract](../../contracts/identity-bootstrap.md)
and [executed evidence](evidence/02.2-identity-bootstrap.md) cover shared local
identity, hosted Auth/session boundaries, deliberate owner selection and active
owner guards. The local database gate passes 69 cases; extended hosted controls, guarded cleanup
and the complete foundation aggregate pass. No full phase or
product acceptance pass is claimed.

Set online application IDs to Auth IDs and implement hardened user creation. Initialize one local identity without sign-in. Disable public signup before owner provisioning. Make first-owner creation atomic and deliberate, not dependent on an unguarded race between inserts.

Separate personal ownership, budget roles, and instance administration. Define last-owner leave/deletion, co-owner rights, account recovery without email, and user deletion invariants. One bootstrap RPC returns small session-wide state without repeated per-page initialization.

### 02.3 Policies, privileges, and invariant matrix

Complete for the implemented database/hosted privilege and invariant boundary
on 2026-10-18. The [verified evidence](evidence/02.3-database-invariants.md)
covers migrations `0015`–`0032`: privileges, structural invariants, snapshots,
lifecycle locks, authorized financial commands, occurrence overrides and
resolve/skip/unresolve. The full foundation gate passes 416 database cases,
360 unit cases and every remaining check; all 40 pure files meet per-file 100%
across four metrics. Expanded real hosted validation and independent cleanup
pass. The complete matrix covers 71 tables and 72 routines, including denied
direct DML/private execution and explicit resource policies. D139–D151 and
D153/D154 preserve findings and their scoped corrections; D152 remains open.

Unimplemented feature writes stay denied. Local recovery gating, populated
disposal, receipt/import protocols, feature reads and adapters retain their
later-phase owners. This scope does not establish full product acceptance or
complete phase 02. Continue [02.4 files/secrets](#024-files-and-secret-boundaries)
from the [session checkpoint](checkpoint.md).

For each table and function, enumerate allowed actions for unauthenticated, unrelated user, view, edit, budget owner, instance administrator, and service/job roles as applicable. Give non-budget entities their own ownership policy.

Choose controlled RPC-only writes where invariants require coordinated changes, or prove equivalent constraint/trigger enforcement for directly exposed DML. Revoke broad/default function execution, schema creation, and unnecessary table rights. Definer functions use qualified relations, hardened search paths, narrow grants, and explicit resource checks. Never accept a claimed actor ID as authority.

Enforce same-budget foreign references, ownership changes, amount bounds, history consistency, version predicates, and transaction deduplication. Do not accept arbitrary client-computed financial results without validating their domain invariants.

### 02.4 Files and secret boundaries

In progress on `feature/file-secret-boundaries`. Migrations `0033`–`0036`
implement scoped image intents, immutable private Storage, trusted attestation,
current-user confirmation, download pins, reference-safe retirement and bounded
leased cleanup with hosted reconciliation. The complete local gate passes 507
database, 370 unit and 28 integration cases; all 42 pure files meet per-file
100% across four metrics. Actual isolated hosted signed-link expiry, revoked
reader denial, protected retirement, API deletion and controlled late completion
pass with independent cleanup. D165–D169 preserve corrected fixture, probe,
catalog and test assumptions. D157 remains open before production image exposure.
Shared service confirmation/signing/cleanup orchestration and import controls
now pass a further complete local gate: 377 unit, 507 database and 39 integration
cases, with all 44 pure files at per-file 100%. Concrete HTTP/Edge transport now also passes the complete gate with 391 unit,
507 database, 77 integration, 13 component and 12 browser cases; all 47 pure
files meet per-file 100%. Actual deployed handlers pass confirmation, signing,
cleanup and signed-out session classification, with all 40 historical targets
independently absent. D170–D173 are resolved for their recorded scopes.
Personal Vault migration `0037` now passes focused PostgreSQL and actual hosted
ownership, ciphertext, rollback, revocation and observed-log checks. Its complete
local gate passes 394 unit, 567 database, 77 integration, 13 component and 12
browser cases, with all 48 pure files at per-file 100% across four metrics. Its managed trusted-service
model and required REST pool refresh are explicit; native/provider consumers
retain phases 03/08. D157 and 02.5 remain required. See the
[file contract](../../contracts/files-and-secrets.md) and
[02.4 evidence](evidence/02.4-files-secrets.md).

Design private buckets, immutable object IDs, MIME/signature/size validation, short-lived signed URLs, and upload confirmation. Separate personal assets from budget assets. Restrict Vault functions to the intended service role and validate acting-user ownership before key use. Setup and dispatcher secrets never enter migrations, logs, API responses, or fixtures.

### 02.5 Search and translated errors

The initial maintained-document boundary now passes 68 focused database/catalog
cases across both modes, including 44 search cases. Exact local/hosted raw types,
private grants and source inventory are updated. Actual managed search and secret
regression pass with independent cleanup. The complete aggregate passes 611
database, 394 unit, 77 integration, 13 component and 12 browser cases, with all
48 pure files at per-file 100% across four metrics. The stable error continuation
now passes focused unit, PostgreSQL, HTTP-handler and bilingual dialog checks;
all 50 pure files meet per-file 100%. Managed replay and independent cleanup
pass. Its complete aggregate passes 432 unit, 621 database, 78 integration,
13 component and 14 browser cases; final catalog-only follow-up checks pass.
Migration `0039` now adds bounded private reindex database operations. All 55
reindex cases and actual managed replay pass, with independent cleanup. Its
complete corrected aggregate passes 436 unit, 676 database, 78 integration,
13 component and 14 browser cases, with all 51 pure files at per-file 100%. Generic runtime workers and complete adapter
consumers remain required. See the [search contract](../../contracts/search.md)
and [02.5 evidence](evidence/02.5-search-errors.md).

Keep stored search-language names as text with an allowlisted mapping and fallback. Maintain vectors through triggers; reindex through jobs when language changes. Test stemming and trigram partial matching, including languages without stemming support. Avoid stored types that prevent supported major upgrades.

Return stable error codes and parameters, mapped to translated client messages. Preserve G2 shapes, nulls, defaults, dates, and safe integers across both adapters.

## Gate

Automated schema/policy tests cover every application table and executable routine. Test direct table access as well as RPCs, forged cross-budget references, authorized-client invariant bypasses, concurrent revocation, concurrent last-owner changes, and definer abuse. Hosted/local shared behavior matches. No policy matrix row is omitted because normal UI cannot produce that request.

Next: complete phase 03 and begin shared runtime work.
