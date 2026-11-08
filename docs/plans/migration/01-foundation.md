# Phase 01: Foundation and behavioral contracts

Status: Complete for the local foundation gate on 2026-10-17. Slices 01.1–01.5 and a clean-clone full aggregate pass. Original-UI preservation remains incomplete (D248); the passing gate covers functional scaffolding only. Product acceptance, remote CI and later feature/platform gates remain pending. Phase 00's deferred keep-alive observations retain their later owner.

Decisions: L6-L7, L9, L16, L21-L22, L24, L29-L30, L33, L36, L40, L43, L46. Evidence: G1-G8; R5, R16-R20, R26, R28, R32, R36-R38; X7.

## Outcome

Create a buildable Turborepo monorepo and precise public contracts before feature porting. Implement the [engineering standards](../../architecture/STANDARDS.md) as executable checks and reviewed design practices. Documentation is newly written and uses portable new-product names. No private history or identifying reference material enters a commit.

## Incremental slices

### 01.1 Workspace and gates

Completed 2026-10-16 for the current shell and local gates. See [executed evidence and limits](evidence/01.1-workspace-gates.md). Matching CI definitions exist; remote execution and the new application's full platform matrix remain unverified.

Create `apps/web`, `apps/desktop`, `packages/core`, and `packages/platform` with explicit dependency direction. Configure Turborepo over Bun workspaces, one root Bun lockfile, a pinned package manager, Vite/React frontend builds, Vitest unit/component suites, strict TypeScript, ESLint, Prettier, Stylelint, and Knip. Pin compatible versions and document any required Node.js runtime for tooling. Retain the standards' approved libraries and utilities; inventory additions and explicit migration replacements. Define distinct default-local and opt-in-hosted commands; default tests must never read hosted credentials or addresses.

Set up the standards' local validation commands and matching CI tasks. Configure task dependencies, inputs, environment, outputs, and coverage artifacts. Prove cold/warm execution and invalidation after a shared source/configuration change. Keep stateful integration/e2e/hosted tasks uncached. Build changed packages before dependent tests. Preserve frontend cache-busting version increments with one pre-build owner outside cacheable build tasks. A mutation smoke gate must exercise actual create/rename/delete requests once the database/platform contract exists.

Establish G8 and the per-file 100% pure-function unit-coverage gate for statements, branches, functions, and lines. Include unimported sources and classify pure code throughout the repository. Prove that an unimported pure module, an uncovered branch, and an unclassified new source file each fail the gate. Separate unit coverage from component/integration/e2e evidence. Publish actual reports and inventory checks through the same local/CI commands; do not mark the gate complete from empty globs or a placeholder test suite.

### 01.2 Inventory retained behavior and schema

Completed 2026-10-16 for the inspected input and inventory scope. See [executed evidence, failed attempts and limits](evidence/01.2-behavior-schema.md), [behavior/test dispositions](../../contracts/behavior-inventory.md) and [effective schema](../../contracts/schema-inventory.md). PostgreSQL 18 was used only to inspect the reference; D105 remains a target PostgreSQL 17 implementation requirement. D106 prevents preserving unsafe or USD-only money boundaries. G1–G3/G6–G8 have substantive contracts; their executable feature/adapter acceptance remains pending.

Establish G1-G3 and G6-G8 before consumers are implemented. Enumerate each retained feature, table, function, trigger, API shape, event type, storage object, screen, and relevant existing test. G8 records technology dispositions, actual shared utility exports/paths, source ownership and pure/effectful classification, coverage scope, and test-layer ownership. Classify keep, adapt, replace, or exclude with reasons. Record behavioral defects separately so preservation does not include known incorrect behavior.

Inspect the effective schema in an isolated database built from approved inputs, then produce a normalized new-product schema contract. Do not rely on generated types as schema authority. Capture unique/check constraints, cascading behavior, ownership rules, schedule arithmetic, date conventions, and financial invariants.

List every platform-wrapper call and its browser/native replacement. List all removed-feature dependency edges, including shared schemas, bundled defaults, settings, jobs, and test helpers. Delete newly unused imports and dependencies rather than leaving commented code.

### 01.3 Core utilities and type contracts

Completed 2026-10-17. See [executed evidence and limits](evidence/01.3-core-utilities.md) and the [implemented core contract](../../contracts/core-utilities.md). The full local foundation aggregate passes with 262 unit cases and all 21 pure TypeScript files at per-file 100% across four metrics. All 162 runtime currencies, four process zones, stable schedule positions, safe projections and explicit identity contracts have scoped evidence. Database/adapter/import enforcement, feature consumers and localization remain pending; no phase or product acceptance gate is passed.

Port and verify shared money, date, schedule, validation, and pure calculation utilities. Use Zod-inferred types and typed fixtures. Preserve integer minor units; explicitly enforce safe-number bounds for JSON numbers and aggregate arithmetic. Reject overflow rather than accepting imprecise `bigint` serialization.

Property-test every runtime-supported currency code and targeted zero/two/three-decimal currencies. Verify locale-specific input, date-only noon conventions, daylight-saving transitions, leap days, and end-of-month schedules. Separate portable logic from database/network side effects.

Review SOLID boundaries and adapter substitutability. Make time, randomness, identifiers, locale, and configuration explicit inputs to pure decisions; inject effect capabilities at orchestration boundaries. Apply the coverage gate to these actual utilities and meaningful edge-case assertions. Record their public exports in G8, and migrate all retained consumers to the shared implementation.

### 01.4 Localization and UI foundation

Completed 2026-10-17. See [executed evidence and limits](evidence/01.4-localization-ui.md), [implemented contract](../../contracts/localization-ui.md) and [terminology](../../contracts/terminology.md). The final local aggregate passes 312 unit cases, per-file 100% coverage for all 26 pure TypeScript files, 13 component, 20 integration and 12 browser cases, native checks, eleven rejection controls and cache controls. D113–D115 are resolved. Financial date-picker/list/multi-header and scoped navigation consumers retain explicit future owners; the current shell is not full feature/device evidence.

Set up i18next/react-i18next with typed English keys, complete Spanish common/error catalogs, interpolation/plural parity, lazy feature namespaces, and a fixed terminology glossary. Add literal-string checks covering JSX and user-facing props, pseudo-locales, RTL screenshot support, and development-only missing-key logging.

Preserve Ionic/SASS and `StandardModalLayout`, keyboard/accessibility conventions, navigation abstraction, responsive layouts, and the theme boundary. Initialize language once per user session and keep number/date locale separate from interface language.

### 01.5 Repository hygiene from the first commit

Completed 2026-10-17; the clean-clone full phase gate passes at `bce757a`. See [executed evidence](evidence/01.5-repository-hygiene.md) and the [hygiene/license contract](../../contracts/repository-hygiene.md). The full local aggregate passes 320 unit cases, all 28 pure TypeScript files at per-file 100%, existing component/integration/browser/native scopes, sixteen hygiene/license rejection controls and cache controls. The inventory covers all 1,219 locked package versions. Final native notices and historical metadata remain publication work.

Create a precise retired-feature/branding scanner, a privacy/secret check, and third-party license inventory. Scope exceptions to necessary legal notices or external protocol identifiers; do not blanket-ban ordinary words used by supported technologies. Verify clean package identities and public-safe synthetic fixtures.

## Gate

A clean clone builds the Turborepo/Bun/Vite skeleton and runs Vitest and local checks without hosted accounts. All retained inventory items have an implementation owner and test disposition. G1-G3/G6-G8 contain substantive contracts, not headings. Currency/date suites, per-file pure-function coverage, negative gate controls, and localization checks pass. Dependency direction and task-cache invalidation are enforced. Local and CI command definitions agree. Record design review and actual foundation evidence for R36-R38; later adapter/native/hosted evidence remains pending until its owning phases run.

Next: phases 02 and 03 in their dependency order.
