# Engineering inventory

Status: initial feasibility scope only. G8 remains incomplete until phase 01 inventories retained behavior, shared utilities, source ownership, and all test layers.

## Dependency dispositions

| Dependency                                                  | Disposition and scope                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Bun 1.3.13 / Node 22.22.3                                   | Approved package manager and compatible test runtime; one root lockfile              |
| Turborepo 2.11.8                                            | Approved root task dispatch; integration deliberately uncached                       |
| TypeScript 5.9.3                                            | Strict checks; within typescript-eslint's declared supported range                   |
| Vitest / coverage-v8 5.0.4                                  | Approved matching unit/integration runner and coverage provider, executed on Node    |
| Vite 8.3.4                                                  | Vitest peer; shared frontend implementation remains pending                          |
| Zod 4.6.7                                                   | Approved runtime validation; types inferred from schemas                             |
| ESLint 10.12.0 / typescript-eslint 8.71.2 / Prettier 3.9.10 | Approved analysis and formatting; exact companion packages in lockfile               |
| Official PostgreSQL 17.11 container                         | Disposable test engine, pinned by image digest; not the native distribution artifact |

These are development/test dependencies; the private feasibility package is not shipped. Registry metadata, compatible runtime/peer ranges, existing empty implementation inventory, and `bun audit` were checked. Package licenses are permissive; complete transitive redistribution/notice review remains pending before release. React, Ionic, SASS, Playwright, Stylelint, Knip, i18next, currency/date libraries, D3, RxJS, and their retained consumers will be inventoried in phase 01, not replaced or silently dropped.

## Source classification

| File under `packages/feasibility`                  | Classification / owner                                       | Evidence                                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `src/disposable-target.ts`                         | Handwritten pure validation and destruction policy; phase 00 | Explicit `src/**/*.ts` unit coverage includes unimported modules; per-file 100% all four metrics              |
| `src/disposable-database.ts`                       | Process/SQL/timer/randomness orchestration; phase 00         | Excluded from pure-unit metric by exact path; real Docker integration tests; no financial/domain calculations |
| `tests/disposable-target.unit.test.ts`             | Nonproduction unit tests and synthetic observations          | Guard success, immutability, malformed and hostile target rejection                                           |
| `tests/disposable-database.integration.test.ts`    | Nonproduction integration scenarios                          | Actual PostgreSQL write/reset and refusal preservation                                                        |
| `vitest.config.ts`, `vitest.integration.config.ts` | Declarative configuration wiring                             | Executed by the test commands                                                                                 |

Root `eslint.config.mjs`, `turbo.json`, manifests, and TypeScript configuration are declarative wiring. No production core/platform/UI/native/Edge source exists in slice 00.1. Complete-source classification enforcement and its negative control are still pending in phase 01; this table alone does not satisfy R37. Coverage scope must grow with every new executable module. No shared product utility is implemented yet.
