# Engineering standards

Status: required implementation contract. Feasibility work has started; the complete automated gates below must be built and proven during foundation work. Their presence in this document is not evidence that they pass.

Read this document before implementing or reviewing a change. It applies to new, migrated, and adapted code across every application, package, native component, and hosted function. The [product contract](../plans/migration/product-contract.md) defines product scope and the [execution guide](../plans/migration/README.md) defines phase order. Every phase inherits these standards.

## Approved technology baseline

Preserve the established technologies and reusable behavior unless the product contract explicitly replaces them. A change needs a concrete compatibility, security, maintenance, or product reason, documented impact, and verification. Return proposed changes to locked technology choices to the developer before adopting them.

| Responsibility                 | Required choice and scope                                                                                                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo                       | Turborepo over Bun workspaces, with applications in `apps/*` and reusable packages in `packages/*`.                                                                                                                 |
| Package management and scripts | Bun, one root `bun.lock`, a pinned package-manager version, and reproducible frozen-lockfile installs in CI. Use `bun run` for repository commands.                                                                 |
| Frontend build                 | Vite with the React plugin for the shared web and desktop frontend. Preserve the Vite PWA/Workbox approach for browser installation and updates.                                                                    |
| UI                             | Ionic 8, React 19, TypeScript, SASS, and existing Ionic-compatible routing. Preserve established components and navigation behavior. No Tailwind or replacement component framework.                                |
| Types and validation           | Strict TypeScript and Zod. Infer schema types with `z.infer`; validate at trust boundaries. No `any`, unchecked casts, or suppressed type errors to bypass a contract.                                              |
| Dates and money                | Shared `DateUtils` and `NumberUtils` responsibilities; reuse `date-fns`, `date-fns-tz`, and `decimal.js` where their existing responsibilities apply. Money storage and arithmetic remain safe integer minor units. |
| Charts and state               | Preserve D3 and existing RxJS/state/reconciliation responsibilities where retained features use them. Avoid introducing a parallel state or chart system.                                                           |
| Unit and component tests       | Vitest; React Testing Library, user-event, and jest-dom for component behavior. Use a matching Vitest coverage provider version, initially `@vitest/coverage-v8` on its supported runtime.                          |
| Browser end-to-end tests       | Playwright, including real mutation smoke and security scenarios.                                                                                                                                                   |
| Formatting and analysis        | ESLint, Prettier, Stylelint, TypeScript checks, and Knip, with shared configurations and enforcement across applicable workspaces.                                                                                  |
| Localization                   | The approved i18next/react-i18next implementation with typed keys and complete English and Spanish catalogs.                                                                                                        |
| Native desktop                 | Tauri 2, Rust/Cargo, supervised native PostgreSQL, and the supported native test harness proven in phase 00. Native tests supplement Vitest and Playwright.                                                         |
| Online platform                | Supabase PostgreSQL, Auth, Storage, private Broadcast, and scoped Edge Functions using their supported runtime. Shared logic remains portable TypeScript.                                                           |

Bun remains the package manager and script entry point. Run Vite, Vitest, and coverage on a compatible supported JavaScript runtime; do not force a runtime flag that breaks tooling or substitute `bun test` for Vitest suites. Document required Node.js versions where tools need them. Cargo and the hosted Edge runtime serve the already approved native and hosted boundaries.

The migration deliberately replaces the previous application server, authentication/realtime transports, and native mobile wrapper with the platform contract. Do not bring retired infrastructure, administration, billing, or integrations into the dependency graph. Retain other feature libraries when the inventory establishes a retained consumer; do not copy the entire dependency manifest indiscriminately.

Exact tested versions belong in manifests and lockfiles. Check supported combinations and security advisories during foundation work and before release. Add dependencies only after checking existing code and libraries, platform support, maintenance, licensing, security, bundle impact, and testability. Record retained, replaced, removed, and newly required libraries with reasons in the phase 01 engineering inventory.

## Workspace boundaries and task execution

Use the [planned repository layout](../plans/migration/product-contract.md#repository-layout-to-build). `packages/core` owns portable domain logic and schemas. `packages/platform` exposes capabilities and contains platform implementations. Applications consume those contracts. Core must not import application, UI, database-client, native, or hosted-runtime modules. Feature UI must not choose its own transport. The desktop shell consumes the same Vite-built feature UI without a second implementation.

Declare internal dependencies explicitly using workspace dependencies and public package exports. Enforce import direction and reject cycles and private cross-package imports. Extract cohesive shared modules where they should change together; avoid a general-purpose dumping ground or abstractions created only to remove similar-looking lines.

Root scripts dispatch workspace tasks through Turborepo. Define build dependencies, inputs, environment inputs, and outputs so changes to shared source, configuration, schemas, and lockfiles invalidate dependent results. Give output and coverage directories clear ownership. Integrate Cargo and Edge checks through explicit tasks and supported runners; do not pretend a TypeScript build verifies those environments.

Disable caching for stateful integration/e2e/hosted validation, migrations, provisioning, and publication tasks. Development processes are persistent and uncached. Cache only deterministic tasks with complete inputs. Final clean-environment and release evidence must include actual uncached execution. Keep credentials, private fixtures, and secret-bearing logs out of caches. Remote caching is optional and cannot be required to contribute.

Preserve frontend cache-busting version advancement. Version generation must have one owner and happen before dependent build hashes are calculated; do not put an untracked version mutation inside a cacheable build or increment it concurrently in multiple workspaces.

Use the official [workspace guidance](https://turborepo.dev/docs/crafting-your-repository/structuring-a-repository) and [task configuration guidance](https://turborepo.dev/docs/crafting-your-repository/configuring-tasks) when implementing the graph. Verify cold runs, warm runs, and invalidation after a shared dependency changes.

## Design and testability

Apply SOLID principles to functions and modules as well as classes:

- **Single responsibility:** keep each module focused on one cohesive responsibility and reason to change.
- **Open/closed:** extend providers and platform capabilities through established contracts when a real variation exists.
- **Substitutability:** adapters satisfy the same observable behavior, authorization, errors, and lifecycle contracts; verify them with shared contract tests.
- **Interface segregation:** consumers depend on the capabilities they use, without unrelated methods or broad service objects.
- **Dependency inversion:** domain decisions depend on explicit inputs and small contracts. Supply effect implementations at application composition boundaries.

Prefer pure functions for calculations, parsing, validation, matching, scheduling, reducers, conflict decisions, and job state transitions. A pure function returns the same result for the same explicit inputs, does not mutate caller-owned values, and performs no observable side effects. Pass the current time, random values, identifiers, locale, timezone, and configuration explicitly when they influence a result. Avoid hidden mutable global state and import-time initialization.

Keep database, network, filesystem, keychain, timers, notifications, and UI effects in small orchestration boundaries. Inject effect capabilities where needed. Do not duplicate domain rules between TypeScript, SQL, and native code; PostgreSQL must independently enforce its authoritative security and financial invariants. Share behavior contracts and fixtures where multiple enforcement layers are required.

Keep code straightforward. Prefer explicit errors and typed results, bounded retries, cancellation, idempotency, and guaranteed cleanup. Delete dead code and newly unused imports. Review interfaces for real consumers rather than introducing a class hierarchy or generic framework in anticipation of hypothetical needs.

## Required shared utilities and product conventions

The following names identify retained responsibilities. Phase 01 records their actual new-repository exports and paths in `docs/contracts/engineering-inventory.md` as they are implemented; this document does not imply that those modules exist yet.

| Responsibility          | Required behavior                                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money                   | Reuse `NumberUtils.formatCurrency`, `currencyToMinorUnits`, and `currencyToMajorUnits` responsibilities. Do not hand-roll currency scaling or formatting. Validate currency, precision, and safe integer bounds, including aggregates. |
| Dates                   | Reuse `DateUtils` and the established date-only noon conventions. Distinguish instants, date-only values, and user timezones. Do not introduce midnight normalization or raw date arithmetic for schedules.                            |
| Schemas                 | Share Zod contracts and inferred types; keep database/API mapping explicit and tested across both adapters.                                                                                                                            |
| Mutations               | Preserve `useApiRequest`, `requestOrThrow`, and `executeMutation` behavior, correlation, optimism, conflict handling, and cleanup. Adapt confirmation to committed RPC responses under the new platform contract.                      |
| Navigation and dialogs  | Reuse `useNavigation` and `StandardModalLayout`; use accessible role/label-based tests and shared dialog behavior.                                                                                                                     |
| Bootstrap and state     | One owner loads session prerequisites. Scope caches, in-flight work, subscriptions, and jobs by instance/user generation; invalidate stale responses after account or group changes.                                                   |
| Errors and localization | Stable error codes and parameters, shared translation and notification paths, typed keys, accessible recoverable states, and no swallowed failures.                                                                                    |

Parameterize SQL, enforce reads and writes with the correct resource policy, and make authorization plus mutation atomic. Harden function privileges and search paths. Test hostile authenticated requests, not only UI-produced requests. Never trust client-supplied identity or derived financial values.

Follow the approved recovery and secrets contracts. Validate uploads and outbound destinations. Do not write credentials or personal data to logs, fixtures, screenshots, caches, or public artifacts. Use reviewed cryptographic libraries instead of custom cryptographic primitives.

Preserve UI lifecycle, accessibility, keyboard/focus, responsive layout, localization, and observer timing requirements. Start independent reads concurrently, distinguish errors from denied/required states, and bound retry/loading paths. Use American English for English user-facing text and no em dashes in `docs/user-documentation/`.

Port the approved reference UI from its existing components and SASS. Preserve
its layout, typography, spacing, colors, icons, navigation, dialogs and responsive
behavior. Do not recreate retained screens or introduce a new visual design.
Adapt platform bindings, localization, approved feature removals and documented
defect corrections while retaining the presentation. New setup or recovery
states must use the retained visual components. Review comparable synthetic
screens at matching viewport, theme and text size; behavior tests alone do not
establish visual preservation. Temporary foundation screens are test scaffolding,
not completed product UI.

## Pure-function unit coverage

All handwritten pure functions require **100% statements, branches, functions, and lines from unit tests**, enforced per source file. For Rust, use **100% LLVM regions, branches, functions, and lines** under the native measurement decision below. This applies throughout the repository, including pure logic outside `packages/core`. Extract pure domain logic from mixed UI/IO modules into cohesive modules where practical. A mixed module retaining pure domain functions remains in the per-file coverage scope until they are extracted; its location cannot remove them from the obligation.

Phase 01 establishes a reviewed source inventory and coverage rules that include unimported production files. Reconcile that inventory with all application/package/function/native source additions. Unclassified source blocks the gate. Broad core-domain inclusion plus explicit classification of other modules must prevent a newly added calculation from disappearing merely because it lacks a naming suffix or test import.

Use a dedicated Vitest unit-coverage run with explicit source inclusion and per-file thresholds for the applicable pure modules. Keep component, integration, and e2e coverage separate from this evidence. Vitest's [coverage configuration](https://vitest.dev/config/coverage) documents explicit inclusion and per-file enforcement; verify the pinned version and prove the behavior with negative controls.

Exclude only non-production tests/fixtures, generated/vendor code, type-only declarations, or non-executable wiring with a precise documented classification. Do not exclude handwritten runtime schemas, parsing, guards, callbacks, or difficult branches as boilerplate. Do not lower thresholds, add ignore directives, classify pure code as effectful, or remove valid behavior to obtain a passing number. An instrumentation limitation requires documented evidence and a resolved measurement approach before claiming compliance.

Pure native logic has the same obligation using native unit tests and suitable coverage tooling. On 2026-10-14 the developer approved Rust-specific measurement: enforce 100% LLVM regions, branches, functions, and lines per pure source file, including unimported source. LLVM regions are the selected Rust metric, not a claim to measure statements. TypeScript retains statements, branches, functions, and lines. Native negative controls must reject uncovered branches, entirely unimported pure modules, and unclassified source. Phase 00/03 must prove measurement and enforcement before relying on them; approval of this measurement approach alone is not passing evidence. A Vitest report cannot cover Rust. Keep portable domain logic in TypeScript instead of duplicating it in native code.

Tests assert behavior against independently specified outcomes, including empty/invalid input, boundary values, overflow, rounding rules, leap years, daylight-saving changes, immutability, and deterministic replay where relevant. Use property-based tests for financial/date/parser invariants and record reproducible seeds. Do not mock the pure function under test or duplicate its algorithm as the expected result. Coverage is necessary evidence, not proof of correctness.

Before phase 01 passes, demonstrate that the gate fails for an entirely unimported pure module, an uncovered branch, and a source file omitted from classification. Restore the valid implementation after each negative control. Recheck gate behavior when coverage tooling, inventory rules, or task caching changes.

## Integration, end-to-end, and operational tests

- **Components:** use Vitest and React Testing Library for interaction, accessibility semantics, validation, loading/errors, and lifecycle behavior. Mock only external boundaries needed for the test.
- **Integration:** exercise real disposable PostgreSQL and the local service stack. Cover schema constraints, grants/RLS, RPCs, transactions/rollback, storage policies, both adapters, version conflicts, retries, duplicate requests, revocation, and concurrency. Share behavioral scenarios without replacing actual adapters with mocks.
- **End-to-end:** run Playwright user journeys against the working application and local stack. Include create/rename/delete mutation smoke, authorization, imports, sharing, error recovery, backup/restore, and each feature's applicable acceptance scenarios.
- **Native and hosted:** exercise packaged desktop behavior through the phase 00 native harness, including offline startup, filesystem/keychain access, crash recovery, install/update, and replacement-machine restore. Run authorized real hosted checks at the phases that need them. Browser mocks and fixture replays cannot replace these checks.
- **Release:** verify supported platforms/browsers, accessibility, localization, performance with representative synthetic data, security boundaries, upgrades, and recovery as specified by the acceptance matrix.

Default tests run without hosted credentials or paid services and reject accidental live-service access. External provider fixtures must cover documented success/failure contracts; live checks remain separate. Isolate test data and resources, bound waits, and use deterministic synchronization. A passing retry does not erase an unexplained failure; track it and obtain the required evidence. Do not mark skipped, quarantined, unavailable, or stub-only required checks as passing.

## Change and phase completion gates

Each slice records applicable standards, changed contracts/utilities/dependencies, test files, commands, actual results, coverage scope and metrics, design/security review, remaining issues, and the tested revision. Preserve regression tests or replace them with equivalent behavioral evidence in the same change. Update the engineering inventory when source ownership or coverage classification changes.

Foundation work implements these command contracts through root scripts and Turborepo tasks; they are planned names until scripts exist:

| Command contract                                             | Required purpose                                                                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `bun run format:check`, `bun run lint`, `bun run type-check` | Formatting, TypeScript/style analysis, dependency boundaries, and applicable runtime type checks.                                    |
| `bun run test:unit`, `bun run test:coverage`                 | Vitest unit suites and the complete pure-function coverage gate, plus applicable native checks through explicit tasks.               |
| `bun run test:integration`                                   | Real local database/platform integration contracts.                                                                                  |
| `bun run test:e2e:smoke`, `bun run test:e2e`                 | Actual mutation round trips and applicable browser scenarios; document the separate native command after its proof.                  |
| `bun run build`, `bun run verify`                            | Build affected deliverables and aggregate required local checks; full validation includes every applicable workspace and test layer. |

Local hooks and CI invoke the same gate implementations. Fast changed-scope checks may support development, but required dependency consumers and full phase/release gates cannot be skipped. CI jobs for platform-specific checks must run on suitable workers. Hosted verification is opt-in and separately evidenced. Apply formatting/link/content checks to documentation-only work; runtime, dependency, or build changes require the relevant tests, lint, type checking, and builds.

Review each diff for correctness, clarity, SOLID boundaries, regressions, authorization, data integrity, accessibility, and test quality. Report failures and unavailable checks explicitly. A phase is complete only when its gates and inherited standards have evidence; the [acceptance matrix](../plans/migration/acceptance-matrix.md) tracks enforcement separately from writing this document. Product-scope changes require a documented developer decision rather than silent weakening of a gate.
