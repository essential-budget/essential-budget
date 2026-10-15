# Phase 00: Feasibility and executable test harness

Status: In progress. Slices 00.1, 00.2, and 00.3 complete. Native family proofs pass on macOS arm64, Linux arm64/x64, and Windows x64, including fully disconnected Mac startup. The complete hosted provisioning proof passes, including valid restricted-token denial, minimal Realtime authorization, authenticated function access, and independently audited cleanup. The shared local Management API scenario passes against real PostgreSQL. Slice 00.4 is next. Dependencies: none. See [environment evidence](evidence/00.1-environment.md), [native completion](evidence/00.2-native-progress.md#resumption-checkpoint), [hosted completion](evidence/00.3-hosted-preflight.md#current-checkpoint), [Linux evidence](evidence/00.2-linux-progress.md), and [Windows evidence](evidence/00.2-windows-progress.md#passing-complete-public-workflow). No phase gate has passed.

Decisions: L1-L7, L19, L23, L26-L28, L31-L32, L35, L44-L48. Evidence: R1, R2, R26, R27, R37-R38; X1-X6, X8, X10-X15.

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

Recheck provider structured-output/image capabilities, browser loopback permissions, secret storage, font delivery, and the supported SimpleFIN protocol against official sources. Begin the separate 10-day keep-alive experiments when the minimal hosted pieces exist: self-ping only and desktop-origin activity only. Preserve the elapsed observation; a short successful probe is not equivalent.

## Gate

Commit public-safe scripts, minimal fixtures, dated official-source notes, measurements, and the chosen harness. Every hard architectural dependency is either proven or explicitly recorded as a blocker with a required decision. Never mark all research passed because one operating system worked.

Next: phase 01; continue device and hosted observations as their dependencies become available.
