# Phase 00: Feasibility and executable test harness

Status: In progress. Slices 00.1–00.4 are complete. Slice 00.5 has dated external contracts and scoped capability proofs. The developer deferred both keep-alive observations until migration implementation is complete; the disposable self-ping project was deleted and the spare slot restored. Read-only reference reconciliation is complete for this slice. No phase gate has passed. Dependencies: none. See the [session checkpoint](checkpoint.md), [00.5 evidence](evidence/00.5-external-capabilities.md) and [completed recovery evidence](evidence/00.4-recovery-progress.md).

Decisions: L1-L7, L19, L23, L26-L28, L31-L32, L35, L44-L48. Evidence: R1, R2, R26, R27, R37-R38; X1-X6, X8, X10-X15.

Latest device checkpoint, 2026-10-16 UTC: The final current-source physical Android regression passes all six cases. The same signed readback package passes archive download, generation/save-prompt cancellation, physical storage refusal, staging cleanup, release and retry on both iPhone and iPad. Both saved 1,000,244,893-byte Apple archives independently pass cloud SHA-256, ZIP CRC and age-header verification. All device reservations are terminal, all verifier/Android host resources and Apple buckets are independently absent. D092 is resolved; D090 retains the unexplained earlier pressure variation without converting failed attempts into passes. No mid-copy Apple cancellation, current-iPadOS release coverage or physical low-memory termination is claimed.

## Outcome

Replace important untested assumptions with small reproducible proofs before committing the feature architecture to them. A successful prototype is evidence for a contract, not production implementation.

## Incremental slices

### 00.1 Inventory the environment and inputs

- Read the [engineering standards](../../architecture/STANDARDS.md), execution guide, and product contract. Verify available operating systems, Docker, Bun, compatible Node.js tooling, Rust, C build tools, native webview prerequisites, disk space, and test-device access. Preserve the Turborepo/Bun/Vite/Vitest baseline in prototypes that become implementation.
- Confirm the approved read-only implementation reference is available outside this repository. If absent, request its location; do not invent parity contracts. Never commit its identifying paths or private material.
- Establish isolated disposable local test databases and a positive target-identification guard for reset commands. Do not touch existing application data.
- Record which checks can run here and which require a separate machine. Do not downgrade supported-platform requirements because this machine cannot run them.

### 00.2 Prove the native harness and database package

- Choose a supported Tauri automation route. Prove one packaged window, native command, file dialog substitute/test seam, database write, shutdown, and relaunch on each OS family.
- Use browser tests for browser behavior and a native harness for native behavior. Reuse scenario logic where practical; do not promise one Playwright driver for every platform.
- Pin tested Tauri 2.x and database builds. Verify official source checksums, minimal dependencies, target OS floors, resource packaging, non-ASCII/space paths, and offline startup.
- Prove test-driver features are absent from production builds. Identify the separate real installer/OS-prompt checks that automation cannot substitute.
- Prove native unit/coverage tooling for handwritten pure logic, including branch measurement, and record how it joins the shared quality gate. Shared domain logic remains TypeScript. Any unsupported required metric stays an explicit gap; do not claim native coverage from browser tests.

### 00.3 Exercise real provisioning early

- A developer Supabase account may be created before this phase. Use isolated projects with synthetic data and scoped credentials supplied through a secure local mechanism, never in documents or fixtures.
- Recheck the official OpenAPI contract for project creation, health, migrations, function deployment, Auth/Realtime configuration, keys, pause/resume, and deletion. Record request schemas, actual required permissions, retry/idempotency behavior, and API stability.
- Prove minimal project creation, private-channel enforcement, signup disabled, owner bootstrap, and one deployed authenticated function. Test missing permissions and a failed/retried migration or function upload.
- Derive the local Management API substitute from observed contracts. Run the same contract scenarios locally and hosted.
- A separate Cloudflare validation address can precede public launch; use synthetic data and a test-specific redirect configuration. Do not add a repository remote or publish a release as a side effect of this proof.

### 00.4 Bound backup and browser risk

- Prove streamed age encryption and CLI interoperability, encrypted identity recovery, browser Worker memory failure handling, and native full/incremental verification.
- Measure representative hosted-runtime encryption and image-encoding CPU/memory, then choose conservative part limits. Do not infer hosted CPU guarantees solely from laptop benchmarks.
- Exercise streamed downloads using the supported save-picker or OPFS path on real iPhone/iPad/Android with a near-1 GB synthetic archive. Test low storage and canceled downloads.
- If a required mobile path fails, record the finding and obtain a product decision before replacing it with a desktop-only instruction.

### 00.5 Close external capability uncertainties

Recheck provider structured-output/image capabilities, browser loopback permissions, secret storage, font delivery, and the supported SimpleFIN protocol against official sources. Prepare separate 10-day keep-alive experiments: self-ping only and desktop-origin activity only. Developer direction on 2026-10-16 defers their execution until migration implementation is complete; this supersedes the earlier early-start schedule. Preserve actual elapsed evidence when they run; a short successful probe is not equivalent.

Current result: provider wire, SimpleFIN and external capability contracts are
recorded under `docs/contracts`. Native macOS keychain, Chrome permission/CORS,
font delivery and the explicit SimpleFIN beta demo have scoped passing proofs.
D093 preserves production endpoint/version uncertainty. The self-ping project
was deleted at the developer's direction after the resource audit confirmed
that it occupied the spare project slot needed for disposable migration tests.
Deletion, complete-list absence and an independent account audit pass; the
existing validation project remains healthy and unchanged. The short run did
not complete an observation, and the desktop arm never started.
The approved reference was inspected read-only and the external contracts were
reconciled. Keep X15 elapsed outcomes deferred to post-migration validation in
14.5. Continue with 01.1 using the established initial harness/platform proofs;
no keep-alive project should occupy migration test capacity in the meantime.

## Gate

Commit public-safe scripts, minimal fixtures, dated official-source notes, measurements, and the chosen harness. Every hard architectural dependency is either proven or explicitly recorded as a blocker with a required decision. Never mark all research passed because one operating system worked.

Next: phase 01. Continue applicable device/hosted feature checks as dependencies become available; the ten-day keep-alive observations specifically remain deferred until migration implementation is complete.
