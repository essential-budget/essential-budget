# Local branch consolidation

Verified 2026-11-06. The developer requested consolidation into `main` before
pushing. This changes the local integration baseline; it does not complete a
product phase or authorize publication to an unspecified remote.

## History and resolution

The integration branch starts at `feature/pwa-runtime` (`258be0c`), which already
contains 32 other local branch tips. It merges
`feature/windows-database-resources` (`bc795c6`) and
`feature/linux-database-credentials` (`623e4d1`) with ordinary merge commits.
No history is rewritten. All 35 pre-existing branch tips are retained in the
resulting history. The final verified integration becomes local `main`.

The Windows merge has no tree changes: its documentation is already mirrored in
the PWA baseline. The Linux merge includes its committed native credentials,
application composition, resource relocation, lifecycle fixtures and tests.
All 35 affected implementation/configuration files outside the explicitly merged
root inventories match the Linux branch exactly. Current PWA runtime code,
database migrations and frontend version **0.0.108** remain unchanged.

Root task declarations and source/license inventories retain both strands.
Documentation conflicts retain the newer session and package evidence, all
current defect resolutions, and the Linux engineering descriptions. In
particular, D509 remains resolved rather than being restored to the open list.

The original Windows, Linux and PWA worktrees retain their exact tracked and
untracked file contents, staged diff and HEAD. Uncommitted desktop drafts remain
in their original worktrees and are not part of this consolidation.

## Executed checks

- `bun install --frozen-lockfile` succeeds without changing the lockfile.
- `bun run format:check` and `bun run check:source` pass.
- `node scripts/run-local.mjs build build:image-services lint lint:styles
type-check check:types check:lint check:source check:unused check:coverage
test:component` passes all 24 tasks without cache hits, including 1,394 unit
  tests, 28 component tests, web/desktop frontend builds and Edge builds.
- All 200 pure TypeScript files meet per-file 100% statements, branches,
  functions and lines, including unimported source.
- `node scripts/run-local.mjs probe:coverage` passes the 98-case native policy
  suite and two probe cases. All 22 pure Rust files meet per-file 100% LLVM
  regions, branches, functions and lines. Both owners reject all four negative
  controls, including unimported source.
- `node scripts/run-local.mjs check:native` passes five tasks, with two dependency
  cache hits and actual native execution. It includes warning-denying analysis,
  native builds, 42 Rust tests, one compile-fail documentation case and the
  portable native controls. The resource-permission and environment cases that
  require Windows are explicitly skipped on macOS; they are not passing Windows
  evidence.
- Separate locked/offline analysis and builds of the resource/runtime/local
  baseline binaries pass. Three Linux credential refusal/completeness controls
  pass, and the resource suite reports fourteen passes and one Windows-only skip.
- `python3 scripts/gate-controls.py` passes all fourteen rejection controls,
  including unclassified C source.
- `bun run --cwd apps/web test:e2e tests/e2e/packaged-probe.spec.ts` passes all five
  browser probe cases. `bun run test:e2e:smoke` passes all twenty real PostgreSQL
  mutation/recovery browser cases.
- Corrected `bun run check:hygiene-artifacts` passes all 103 built artifacts;
  `bun run check:hygiene-controls` passes nineteen rejection controls. License
  verification covers 1,282 exact locked versions. `bun run report:coverage`
  produces the portable report.

The first combined artifact scan fails because the reviewed image-decoder WASM
lists only its web output destination. D1180 preserves that finding. The desktop
output is byte-identical to the existing reviewed 15,447,097-byte package and web
output. Its exact destination is added without changing the pinned digest,
package version, license review or rejection rules. The corrected scan and
negative controls pass. Original and corrected logs remain in
`.local/consolidation/` in the integration checkout.

## Limits and continuation

This is consolidation evidence, not a new full product acceptance run. Full SQL,
platform integration and feature-browser suites retain their recorded PWA
checkpoint results; no new complete run is claimed. Actual Linux Secret Service,
Linux initializer/package matrices and Windows packaged execution are not rerun
on this macOS host. Their existing evidence and pending obligations remain.

Phase 06.2, 06.3 and Phase 06 remain In progress. The next application slice is
atomic flow deletion with optional product-mapping reassignment, exact recovery
and the retained bilingual confirmation. Migration `0136` and defect `D1181` are
next. Start future implementation branches from `main`; preserve the original
desktop drafts until their separate review and validation. No remote, push,
public deployment or release is included in this checkpoint.
