# Pending desktop work committed and integrated

Verified 2026-11-06 following the developer's explicit request to commit the
pending changes and merge them into `main`. This follows the earlier
[committed-history consolidation](branch-consolidation.md) at `98516ac`.

## Scope and history

The original drafts are committed without changing their file contents:

- `a404a04` on `feature/windows-database-resources`: 26 files covering Windows
  application/lifecycle wiring, initializer ownership, native cleanup controls,
  bounded progress diagnostics, and the reviewed postmaster startup correction.
- `67debfe` on `feature/linux-database-credentials`: ten files covering Linux
  DEB/AppImage verification, digest-pinned packaging tools, resource preservation,
  thirteen filesystem controls, exact URL-exception tests and documentation.

Both source worktrees become clean. Their commits merge through
`feature/pending-desktop-integration`, starting from `main`; the verified result
fast-forwards `main` without rewriting existing history or committing directly
on `main`. Commits use the neutral project maintainer identity.

Shared startup conflicts retain macOS, Linux and Windows branches. Linux retains
its cancellable Secret Service factory; Windows uses native credentials and its
installation locations; both keep database storage separate from WebView files.
The shared fixture retains scheduled CSP-compatible initialization and the
bounded Windows diagnostic observer. Task/inventory conflicts retain every
platform control, and both package-byte and AppImage URL tests remain present.

Application UI, `packages/core`, `packages/platform`, database migrations and
frontend version **0.0.108** are unchanged. No product acceptance row advances.

## Executed checks

Before committing, both original drafts pass formatting and source/privacy/
license checks. Windows passes six initializer-hold controls, 41 cleanup controls,
seven result-completeness controls, native coverage and both Windows compiler
targets. Linux passes thirteen AppImage controls, seven result-completeness
controls and seven focused hygiene unit tests. File fingerprints confirm that
these commits capture the original pending contents exactly.

For the combined implementation:

- The build/static/component graph passes 23 of 24 tasks without cache hits,
  including frontend and Edge builds, lint, type checking, source boundaries and
  all 28 component tests. Its coverage task fails on the unchanged five-second
  restore-chunk timeout already tracked as D944: 1,394 unit passes and one failure.
- The separate unchanged coverage command, `node scripts/run-local.mjs
check:coverage`, passes all 1,395 units across 183 files in a 10.953-second graph.
  Two build dependencies are cached; coverage executes. All 200 pure TypeScript
  files meet per-file 100% statements, branches, functions and lines, including
  unimported source. No deadline or assertion is weakened. The original failed
  graph remains failed, and D944 remains open.
- `node scripts/run-local.mjs probe:coverage` passes 100 native policy tests and
  two probe tests. All 22 pure Rust files meet per-file 100% LLVM regions,
  branches, functions and lines. Both owners reject all four negative controls,
  including unimported source.
- `node scripts/run-local.mjs check:native` passes five tasks in 32.332 seconds,
  with four dependency cache hits and actual native execution. It includes
  warning-denying analysis, native builds, 42 Rust tests, one compile-fail
  documentation case and all portable control families. The Windows-only
  permission and environment cases are explicitly skipped on macOS.
- Locked/offline, warning-denying analysis passes for both
  `x86_64-pc-windows-msvc` and `x86_64-pc-windows-gnu`. Each target checks the
  library and bins with `resource-tools,runtime-probe`, both with and without
  `local-baseline`.
- Instrumented macOS application analysis passes with `native-lifecycle-test`.
  Its copied local database resources match all 700 original files; the compiled
  manifest trust check remains enabled. This is compilation, not packaged runtime
  execution.
- `bun run --cwd apps/web test:e2e tests/e2e/packaged-probe.spec.ts` passes all five
  probe cases. `bun run test:e2e:smoke` passes all twenty real PostgreSQL mutation/
  recovery browser cases in a 90.778-second graph without cache hits.
- Artifact hygiene passes all 103 generated frontend/Edge artifacts with seven
  exact source exceptions. Final formatting, source/privacy/license checks and
  diff review pass. Source classification covers 1,391 files; the license gate
  retains 1,282 exact locked versions. The portable coverage report is regenerated.

Original draft logs remain in `.local/pending-desktop/` in their respective
checkouts. Combined logs, including the original timeout and unchanged successful
rerun, are in `.local/pending-desktop/` in `.local/main-worktree`.

## Remaining limits

Actual Windows supervisor and packaged matrices, Linux AppImage execution,
minimum-runtime GUI proof and redistribution obligations remain pending with their
existing owners. D487/D499 are not closed by compilation or portable tests, and
D496's separate Unix candidate is unchanged. No hosted credentials or cloud
resources are used. This is not a full SQL/platform/feature-browser acceptance run.

The primary repository checkout is now on `main`; the integration checkout is
retained for its evidence. Future implementation starts on a new conventional
branch from `main`. Phase 03 validation stays deferred; Phase 06.2, 06.3 and Phase
06 remain In progress. The next application slice remains atomic flow deletion,
optional product-mapping reassignment, exact recovery and the bilingual
confirmation. Migration `0136` and defect `D1181` remain next. No remote is
configured, and no push or public release occurs.
