# Migration session checkpoint

Updated 2026-10-16 UTC. Start here in a fresh session, then read `AGENTS.md`,
the engineering standards, product contract, acceptance matrix and active phase
plan. The [execution guide](README.md) and approved contracts govern the work.

## Current milestone

**Slices 00.1–00.4 are complete at `2925df3`. Slice 00.5 is in progress on
`feature/external-capabilities`.** Its additions remain uncommitted. Preserve
this working tree and its deferred observation evidence. Phase 00 has not passed
and phase 01 has not started, but its initial-harness/platform prerequisites
are established. **The next implementation task is phase 01, slice 01.1;
do not wait for the ten-day observations.**

The approved reference and migration context were supplied and inspected
read-only. Provider, font and external-capability behavior is reconciled in the
new contracts without copying private documentation or identifiers. Full
feature/schema inventory remains phase 01 work.

Current results:

- Dated [provider wire contracts](../../contracts/provider-wire-formats.md),
  [SimpleFIN contract](../../contracts/simplefin.md), and [external capability
  boundaries](../../contracts/external-capabilities.md).
- `bun run verify` passes: 182 unit cases; all eight pure TypeScript files at
  100% statements, branches, functions and lines; Rust per-file LLVM coverage
  and four rejection controls; formatting, lint, five TypeScript configurations
  and 19 integration cases, including ten offline Python boundary controls.
- `bun run probe:loopback` passes four real Chrome permission/CORS cases.
  Native macOS synthetic keychain lifecycle, public font delivery and the
  explicit synthetic SimpleFIN beta demo pass within their documented limits.
- D093 remains open: production SimpleFIN endpoints redirect/refuse access and
  the beta demo advertises version 1 despite the version 2 draft. No production
  or version 2 integration passes. D094 fixes the browser-context fixture;
  D095 corrects a historical Ollama image-capability claim.

[00.5 evidence](evidence/00.5-external-capabilities.md) preserves exact commands,
failed attempts, coverage, source receipt, limitations and experiment design.
No provider inference, paid usage, shipped UI or product acceptance is claimed.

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

Continue with [phase 01, slice 01.1](01-foundation.md#011-workspace-and-gates):
establish the application/core/platform workspace and executable local/CI gates,
using the existing verified tooling and initial platform decisions. Read the
standards and inventory before implementation. The dependency table requires
phase 00's initial proof, not completed keep-alive observations. The phase 00
plan explicitly allows hosted observations to continue as their dependencies
become available. D096 records the corrected checkpoint scheduling error.

Keep X15 observation outcomes explicitly deferred, not passed. D093 restricts
the later bank integration, not the workspace or core/platform boundaries.
Use the restored spare slot for authorized isolated migration tests when needed;
verify target identity and cleanup. Do not replay completed native/device proofs.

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
font catalog/offline glyph coverage, production bank adapters and complete
local/CI enforcement remain later-phase work.

## Continuing authorization

Use conventional branches and commit completed, verified slices. Do not commit
to `main`, rewrite history, add a remote, push or publish. Prefer cloud builds
and storage. Use authorized test resources with synthetic data and keep
Supabase on the free plan. Phones/tablets receive the PWA; no mobile store
account is required of users. Resume this checkpoint without repeating 00.4
or restarting the deferred keep-alive observations.
