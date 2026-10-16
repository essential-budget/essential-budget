# Migration session checkpoint

Updated 2026-10-16 UTC. Start here in a fresh session, then read `AGENTS.md`,
the engineering standards, product contract, acceptance matrix and active phase
plan. The [execution guide](README.md) and approved contracts govern the work.

## Completed milestone

**Slices 00.1–00.4 are complete. Slice 00.5 is next.** Phase 00 has not passed;
the separate 10-day observations and phase 01 have not started.

The slice 00.4 completion is on `feature/recovery-feasibility`, following
completed 00.3 at `a11532a`. Preserve this branch and its history. The final
source scope is 143 non-Markdown files with aggregate SHA-256
`b5d84a6952e78ef0aad4baf10f986f60a1ff7de41f3705f5a2f2bdfb59843c87`.

Actual verification:

- Local gate: 174 unit cases, seven pure TypeScript files at 100% for all four
  metrics, Rust per-file LLVM coverage and four rejection controls, lint,
  five TypeScript configurations and 14 integration cases pass.
- Recovery: 12 age/CLI interoperability cases; native full/incremental recovery
  on macOS arm64, Linux arm64/x64 and Windows x64; nine hosted measurements and
  six controls pass.
- Browser: 11 cases pass, including actual OPFS corruption refusal, cleanup and
  intact retry. Native host/offline cloud controls pass.
- Current physical Android: six cases pass in 2.2 minutes, including near-1 GB
  independent ZIP integrity and real storage-pressure recovery.
- Current physical iPhone and iPad: all three scenarios pass on each device.
  Both saved 1,000,244,893-byte archives independently pass SHA-256, ZIP CRC
  and age-header verification on cloud hosts.
- All device reservations are terminal. All Android/verifier VMs, disks,
  firewalls, subnets, networks and Apple test buckets are independently absent.
  No cloud controller remains active.

The [00.4 evidence](evidence/00.4-recovery-progress.md) preserves commands,
measurements, failed attempts, source/package receipts and coverage limits.
Do not repeat completed proofs without a relevant change or unresolved concern.

## Exact next action

Create `feature/external-capabilities` from the completed 00.4 commit and begin
[phase 00, slice 00.5](00-feasibility.md#005-close-external-capability-uncertainties):

1. Recheck official provider structured-output/image capabilities, browser
   loopback permissions, native secret storage, font delivery and SimpleFIN.
2. Inspect the approved implementation reference read-only for context; write
   the new repository's contracts without private identifiers or copied history.
3. Discover the local hosted-validation handoff through `AGENTS.md`. Plan and
   start separate 10-day self-ping-only and desktop-origin-only observations
   when their minimal pieces exist. Preserve actual elapsed evidence; a short
   successful probe does not complete either observation.
4. Follow phase dependencies and complete each slice's implementation, checks,
   review, documentation and evidence before committing or marking it complete.

Exact private ledgers, package paths, source receipts and logs remain in the
ignored `.local/recovery-approved-session-state.json`. The renewed cloud login
was verified and is saved by the CLI; Google can still require interactive
reauthentication. No organization session policy was changed.

## Unresolved issues and limits

D092 (missing stored-byte readback) is resolved. D090 retains unexplained earlier
Apple pressure variation; current strict refusal/cleanup/retry proofs pass on
both devices. D071 and D079 retain earlier sparse-diagnostic Safari failures.
Do not claim that later success establishes their original causes. Carry these
observations into subsequent product device/regression work.

D091 concerns identifying metadata in seven earlier local commits. New commits
use the project-neutral identity recorded in the private checkpoint. Existing
history must remain unchanged; publication treatment requires a later developer
decision. Other recorded defects retain their assigned implementation scopes.

Complete product recovery sets, physical low-memory termination, mid-copy Apple
cancellation, current release-device coverage and complete local/CI enforcement
remain later-phase gates. No product acceptance row passes solely from fixtures.

## Continuing authorization

Use conventional branches and commit completed, verified slices. Do not commit
to `main`, rewrite history, add a remote, push or publish. Prefer cloud builds
and storage. Use authorized test resources with synthetic data and keep
Supabase on the free plan. Phones and tablets receive a PWA; the native mobile
fixture exists only for testing, with no mobile store account required of users.

The developer requested this fresh-session milestone after current tests and
cleanup. Resume at 00.5; do not restart 00.4 or launch duplicate device jobs.
