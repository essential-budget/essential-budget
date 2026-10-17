# Migration session checkpoint

Updated 2026-10-17 UTC. Start here in a fresh session, then read `AGENTS.md`,
the engineering standards, product contract, acceptance matrix and active phase
plan. The [execution guide](README.md) and approved contracts govern the work.

## Current milestone

**Phase 02.1 is complete for the structural baseline on
`feature/database-baseline`. Continue 02.2 identity/bootstrap.** Twelve shared
migrations establish 67 application tables, two private ledger tables and four
routines, with checksummed atomic replay, PostgreSQL 17 UUIDv7 and catalog-derived
raw types. [02.1 evidence](evidence/02.1-database-baseline.md) and the
[database foundation contract](../../contracts/database-foundation.md) state the
implementation limits. All 355 source-object dispositions are reconciled to
actual storage or explicit remaining responsibilities. No financial API or full
phase 02 security gate has passed.

The full foundation aggregate passes 327 unit cases, all 30 pure TypeScript files
at per-file 100%, 33 PostgreSQL cases, existing 20 integration/13 component/
12 browser cases, native checks, all rejection controls and cache controls.
Source classification covers 217 files; frontend version is `0.0.15`. Preserve
automatic increments. Final quantity-precision review and all 33 database cases
pass again; no disposable database container remains.
D105 is resolved for UUID generation; D106 retains RPC/adapter/import obligations.
D118–D120 preserve review/type corrections. D121 records interrupted test cleanup.
D122/D123 preserve retained preference and nullable receipt identity corrections.
File/backup metadata does not prove recovery; job storage does not prove fencing;
notification metadata does not prove authorized delivery.

Phase 01 is complete at `dc4fc66`, with 01.5 implementation `bce757a` and its
clean-clone gate. Earlier slice commits and evidence remain linked below.
Phase 00 retains its explicit deferrals. No product acceptance row is Passed.

[01.5 evidence](evidence/01.5-repository-hygiene.md) and the
[hygiene/license contract](../../contracts/repository-hygiene.md) describe source
and built-output checks, exact exceptions/binary receipts and the complete
1,219-entry lockfile license inventory. The local aggregate passes 320 unit
cases, all 28 pure TypeScript files at per-file 100%, native coverage/four
controls, 13 component, 20 integration and 12 browser cases, eleven foundation
controls, sixteen hygiene controls and cache controls. Classified source count: 187. Frontend version: `0.0.11`; preserve automatic bumps. D116/D117 preserve
corrected license collection and reviewed upstream-URL findings.

[01.4 evidence](evidence/01.4-localization-ui.md) preserves the scoped
English/Spanish preferences, lazy localization, formatting/appearance boundary,
shared accessible modal and navigation proof. Financial date-picker/list/
multi-header, scoped navigation/workflow dismissal and feature localization
consumers retain owners in the regression ledger and phase plans. D113–D115
preserve corrected dialog naming, landmarks and enlarged-text controls.
D098/D100 and the actual mutation smoke remain pending in their assigned phases.
The shell is not full feature, packaged desktop, physical-device or remote-CI
acceptance. No hosted credential or resource was used for foundation work.

[01.3 evidence](evidence/01.3-core-utilities.md) preserves nine pure core modules,
262 unit cases, all 21 then-current pure TypeScript files at per-file 100%,
all 162 runtime currencies and four process zones. D106 remains open for
SQL/adapter/import enforcement; D110–D112 preserve corrected schedule, identity
and duplicate-export findings. The new foundation gate retains those cases.

[01.2 evidence](evidence/01.2-behavior-schema.md) records the inspected input,
failed attempts, scoped results and private receipt locations. G1–G3/G6–G8 now
contain substantive contracts and implementation/test dispositions. The
[behavior inventory](../../contracts/behavior-inventory.md) maps 49 feature
areas, 355 schema objects, 347 route declarations, 1,152 test files, 89 wrapper
calls and 172 utility exports/public methods. Reference source was read-only;
private paths, documentation/history, customer data and credentials are absent
from tracked artifacts.

Two PostgreSQL 17 replays failed at the UUIDv7 dependency (D105). Two corrected
PostgreSQL 18 reference inspections applied all 154 migrations and verified
zero users/budgets; guarded cleanup and final absence passed. PostgreSQL 18
was only an inspection environment. The product remains on PostgreSQL 17 with
the approved shared extension/UUID policy. D106 records USD-only budget and
unsafe money boundaries: core guards are now corrected in 01.3; 02/09 enforcement remains. D107–D109 preserve corrected
inspection-ledger, stale-handoff and CSV line-ending findings. No hosted resource or credential
was used and no long observation was restarted.

[01.1 evidence](evidence/01.1-workspace-gates.md) records the reviewed source
receipt, failed attempts, actual commands and limitations. Historical 01.1 results:

- Shared Ionic/React/Vite web and Tauri desktop shell; core/platform public
  boundaries; pinned Bun/Node/Cargo tooling; strict types, lint/style/unused
  checks; repository-wide classification of 140 handwritten source files.
- `bun run verify:foundation` passes: 190 unit cases; twelve pure TypeScript
  files individually at 100% statements/branches/functions/lines; native
  LLVM coverage with four rejection controls; 19 integration cases; two
  component cases and two real built Chromium shell cases; macOS native
  formatting, warning-denying Clippy and offline executable build.
- Eight foundation rejection controls and cold/warm/restored-output/shared
  source/shared-configuration cache controls pass sequentially. A fresh
  source copy installs frozen dependencies and executes all four builds.
- Frontend version is `0.0.2`. Keep automatic version changes. Local hook
  installed; matching CI definitions exist but have not run remotely.
- D098 is an unpatched development-tool dependency advisory; `bun audit`
  is not passing. D100 retains the Ionic bundle warning. D099/D101–D104
  preserve corrected configuration, build and verification findings.

`bun run test:e2e:smoke` deliberately fails until the actual database/platform
create/rename/delete contract exists. Phases 02/04 must implement and attach
it to the local/release gates. Rendering the shell does not satisfy mutation
verification. Browser/native lifecycle, localization and full adapter evidence
remain in their owning phases. No hosted credentials or resources were used
for 01.1. Private logs/receipts are in `.local/foundation/`; portable coverage
summaries are in `.reports/`.

## Keep-alive observations deferred by developer direction

On 2026-10-16 the developer directed that keep-alive tests wait until the
migration is complete if they consume capacity needed for migration work.
The existing validation project was healthy, but the experiment occupied the
only spare slot needed for isolated provisioning tests. Both ten-day arms are
therefore deferred until migration implementation is complete. Do not restart
them during the migration or because the old collection deadline arrives.

The self arm began at 2026-10-16 11:39:10.191337 UTC and was stopped at
2026-10-16 13:30:04.306210 UTC. It did not complete ten days and supplies no
keep-alive effectiveness result. Guarded deletion returned HTTP 200; complete
organization-list absence and an independent account-list audit both passed.
The original validation project remains ACTIVE_HEALTHY and unchanged. There
is now one active project and one free slot for isolated migration tests.
Deleting the disposable project also removed its hosted schedule. No local
watcher, login item or external scheduler had been installed.

The desktop arm never started. Private historical pointer:
`.local/external-capabilities/observation-state.json`; it now records deferral
and completed cleanup. Exact identities/source snapshots/HTTP receipts remain
in the Git metadata `hosted-runs` ledger. Never reuse the deleted run as a new
observation or count its preflight as a ten-day result. Credentials remain in
the OS credential store through the local-only handoff in `AGENTS.md`.

## Exact next action

1. Continue [phase 02.2](02-database-security.md#022-identity-and-bootstrap):
   implement deliberate atomic first-owner provisioning, Auth-matching hosted
   users, local implicit identity, last-owner/user-deletion rules and one small
   bootstrap response. Preserve no-email recovery and separate instance/budget
   permissions.
2. Keep shared and hosted-only migrations explicit; reconcile the resource
   inventory, source-target dispositions, raw types and real security tests with
   every added capability. No default test may load hosted credentials.
3. Continue 02.3's role matrix and transactional authorization, then 02.4/02.5
   file/secret and search/error boundaries. Keep each capability denied until
   its complete authorized protocol and hostile-client cases exist.
4. Preserve D106's fractional/aggregate/mapper/import work and actual mutation
   smoke requirements. Existing-data upgrades remain blocked without the later
   fresh verified backup protocol. No manual production migration is authorized.
5. Run database scenarios after static checks. After an interrupted run inspect
   owned disposable resources and verify cleanup under D121; do not delete an
   arbitrary listed container. D091's publication decision remains deferred.

The prior foundation clean clone retains its own automatic `0.0.12` bump.
Current implementation receipts/logs are in `.local/database-baseline/`;
foundation receipts remain in `.local/hygiene/`. No hosted handoff or long
observation is used by the default checks.

No ten-day observation is needed to proceed. D093 restricts later production
bank integration, not workspace/schema inventory. Use the restored spare
slot only for authorized isolated tests when needed, with target identity and
cleanup checks. Do not replay completed native/device proofs or restart
keep-alive observations during migration implementation.

## Observation follow-up after migration implementation

The deferred checks are owned by [14.5](14-public-release.md#145-hosted-and-release-candidate-acceptance).
Only after migration implementation is complete:

1. Reconcile the fixtures with the implemented keep-alive mechanisms and
   cadence. The earlier six-hour fixture cannot prove a once-daily policy.
2. Create a fresh isolated self-only arm, preserve ten actual days, collect
   status before touching data, and verify guarded cleanup. Never resume a
   paused arm to make it pass.
3. Run a separate fresh desktop-only arm for ten actual days using the native
   desktop path. Record sleep, network loss and uncertain attempts honestly.
4. Record real outcomes and update X15/release evidence. Deferral is a scheduling
   decision, not a passing test or removal of the verification requirement.

Historical commands are in the [00.5 evidence](evidence/00.5-external-capabilities.md).
No observation, collection or restart is currently scheduled.

## Preserved earlier work and limits

Completed [00.4 recovery evidence](evidence/00.4-recovery-progress.md) remains
valid: native recovery on macOS, Linux and Windows; hosted resource proofs;
physical Android and Apple storage/cancellation/readback; independent archive
integrity and verified test-resource cleanup. Do not redo these without a
relevant change or unresolved concern. Older private receipts remain in
`.local/recovery-approved-session-state.json`.

D090 retains earlier Apple pressure variation; D071/D079 retain earlier sparse
Safari failures. Later passing cases do not establish their original causes.
D091 concerns identifying metadata in seven earlier local commits. Use the
project-neutral commit identity from the private handoff; never rewrite history.
Publication treatment still needs a later developer decision. Other defects
retain their assigned implementation scopes.

Packaged secret handover, full browser/OS support, provider live calls, complete
font catalog/offline glyph coverage, production bank adapters and remote CI execution and complete
product enforcement remain later-phase work.

## Continuing authorization

Continue across milestones without stopping unless a concrete answer is needed.
Use conventional branches and commit completed, verified slices. Do not commit
to `main`, rewrite history, add a remote, push or publish. Prefer cloud builds
and storage. Use authorized test resources with synthetic data and keep
Supabase on the free plan. Phones/tablets receive the PWA; no mobile store
account is required of users. Resume this checkpoint without repeating 00.4
or restarting the deferred keep-alive observations.
