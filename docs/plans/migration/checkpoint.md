# Migration session checkpoint

Updated 2026-10-16 UTC. Start here in a fresh session, then read `AGENTS.md`,
the engineering standards, product contract, acceptance matrix and active phase
plan. The [execution guide](README.md) and approved contracts govern the work.

## Current milestone

**Phase 01, slice 01.1 is complete on `feature/workspace-foundation`.
The next implementation task is slice 01.2, retained behavior and schema
inventory.** Slices 00.1–00.4 are complete at `2925df3`; the reviewed 00.5
capability work and observation deferral are committed at `6c1904c`. Phase 00
retains its explicit deferred scopes, and phase 01 remains In progress.
No product acceptance row is Passed.

The approved reference and migration context were supplied and inspected
read-only. Provider, font and external-capability behavior is reconciled in
new contracts. Full feature/schema inventory remains next; never copy private
reference documentation, identifiers or history into this repository.

[01.1 evidence](evidence/01.1-workspace-gates.md) records the reviewed source
receipt, failed attempts, actual commands and limitations. Current results:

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

Continue with [phase 01, slice 01.2](01-foundation.md#012-inventory-retained-behavior-and-schema):

1. Read the standards and existing G1–G8 contracts. Inspect the approved
   reference read-only to enumerate retained features, screens, schema
   objects, API/event/storage shapes, platform-wrapper calls and relevant
   regression tests. Its location was supplied outside this repository.
2. Record keep/adapt/replace/exclude dispositions and implementation/test
   owners, including every retired-feature dependency edge. Extend G8 with
   actual utility/public-export paths as they become implemented; no shared
   money/date/modal/mutation API has been ported yet.
3. Inspect the effective schema in a positively identified isolated database
   built from approved inputs. Normalize constraints, ownership, cascades,
   schedules, date conventions and financial invariants into new-product
   contracts. Generated types alone are not schema authority.
4. Keep documented failures and unavailable checks explicit. Run applicable
   gates, review privacy and the complete diff, update evidence and checkpoint,
   and commit the verified slice using the project-neutral identity.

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

Use conventional branches and commit completed, verified slices. Do not commit
to `main`, rewrite history, add a remote, push or publish. Prefer cloud builds
and storage. Use authorized test resources with synthetic data and keep
Supabase on the free plan. Phones/tablets receive the PWA; no mobile store
account is required of users. Resume this checkpoint without repeating 00.4
or restarting the deferred keep-alive observations.
