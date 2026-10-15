# Migration execution guide

Status: phase 00 in progress. Slices 00.1 and 00.2 are complete. Slice 00.3 provisioning is next. No product acceptance gate has passed.

This is the execution entry point for Essential Budget. The [product contract](product-contract.md) records decisions L1-L48. The [acceptance matrix](acceptance-matrix.md) assigns requirements R1-R38, evidence G1-G8, and research X1-X15 to concrete phases. Decisions are preserved unless the developer explicitly changes them.

The [engineering standards](../../architecture/STANDARDS.md) apply to every slice and phase. Read them before implementation or review. Phase 01 establishes the engineering inventory and proves the local/CI quality gates; every later phase maintains their evidence. Writing the standards does not satisfy R36-R38.

## Confirmed planning decisions

- Use Turborepo over Bun workspaces, Vite for the shared frontend, and Vitest for TypeScript unit/component tests. Preserve the established technology and utility baseline except for explicit migration replacements. Apply SOLID design, prefer pure domain functions, and enforce 100% unit coverage of handwritten pure functions as defined in the standards.
- Real hosted validation may run whenever it reduces risk, including before implementation is far advanced or source is published. The developer can create the Supabase account before phase 00. Use disposable projects and synthetic data. Account creation is not a prerequisite for writing code or running the default local test suite.
- Local onboarding requires a backup passphrase before financial data entry. Users choose a strong memorable passphrase and confirm an independent recovery method, such as a password manager available from another device or a printed recovery sheet kept separately. Recovery must not depend on the original computer, keychain, browser profile, or sign-in session.
- The backup files must also survive the failed machine. Explain the limits of a same-drive backup folder and offer an external or cloud-synced destination without requiring a cloud account.
- Paid platform signing remains excluded. Public publication and release actions remain developer-controlled. Authorization to test hosted services is not authorization to publish this repository, add a remote, purchase a service, or launch the product.

## Plans and dependency order

| Phase | Plan                                                                 | Requires                                                   | Status      |
| ----- | -------------------------------------------------------------------- | ---------------------------------------------------------- | ----------- |
| 00    | [Feasibility and test harness](00-feasibility.md)                    | None                                                       | In progress |
| 01    | [Foundation and contracts](01-foundation.md)                         | 00 initial proof                                           | Planned     |
| 02    | [Database, identity, and security](02-database-security.md)          | 01                                                         | Planned     |
| 03    | [Desktop runtime and adapters](03-desktop-adapters.md)               | 00, 01, 02 minimal schema                                  | Planned     |
| 04    | [Mutations, realtime, and durable jobs](04-shared-runtime.md)        | 02, 03                                                     | Planned     |
| 05    | [Backups, encryption, and restore](05-data-protection.md)            | 02, 03, 04                                                 | Planned     |
| 06    | [Core budgeting](06-core-budgeting.md)                               | 02-05                                                      | Planned     |
| 07    | [Groups, sharing, and provisioning](07-groups.md)                    | 02-06; early setup proof in 00                             | Planned     |
| 08    | [Provider integrations](08-ai-integrations.md)                       | 01-04; settings shell in 06                                | Planned     |
| 09    | [Bank imports and matching](09-banking.md)                           | 04, 06                                                     | Planned     |
| 10    | [Receipts, shopping, and recipes](10-receipts-shopping.md)           | 05, 06, 08, 09 matching contract                           | Planned     |
| 11    | [Themes, icons, and fonts](11-themes-icons.md)                       | 05, 06, 08                                                 | Planned     |
| 12    | [Notifications and account lifecycle](12-notifications-lifecycle.md) | 04, 06, 07, 10                                             | Planned     |
| 13    | [Updates, packaging, and web hosting](13-distribution.md)            | 00 proofs, 03, 05, 07; all shipped features for final gate | Planned     |
| 14    | [Documentation and release readiness](14-public-release.md)          | All earlier phases                                         | Planned     |

Work in the numbered slices inside each plan. Phase 00 is a set of small proofs, not an attempt to implement the whole application. Hosted probes continue when the relevant feature exists; they do not replace local contract tests. Long observations such as the 10-day keep-alive experiment begin as early as useful.

Do not treat phases 06, 08, 09, 10, and 11 as independent: receipt parsing and icon generation need providers; matching needs budgets; every data feature needs backup coverage and the shared runtime. One active integration stream is the default. Parallel implementation is optional only when expressly directed and contracts and write ownership are clear.

## Required slice record

Every slice records its scope, changed public contracts, applicable standards, dependency/utility decisions, test files and commands, actual results, pure-code coverage scope and metrics, design/security/recovery checks, documentation/localization changes, outstanding issues, and the next precise action. Record the tested commit or tree and environment without machine-local paths or personal identifiers. Use a small evidence file under `docs/plans/migration/evidence/` only when there is actual evidence to record.

A slice is complete only when its relevant gates pass and its diff is reviewed. A skipped or unavailable required check remains pending. A failed proof that changes product behavior, privacy, platform coverage, cost, or a locked choice returns to the developer; it is not quietly replaced with a weaker requirement.

Retain regression coverage when changing implementation. Classify existing behavior defects separately from intended behavior so feature parity does not require copying known failures. Keep private reference mappings outside committed artifacts; publish only the resulting behavior contracts and synthetic fixtures.

## Completion boundaries

1. **Implementation complete:** all feature and local acceptance work is complete, hosted assumptions have been exercised, and only explicitly identified publication-dependent checks remain.
2. **Source ready to publish:** history and artifacts pass privacy, secret, license, and repository checks; setup instructions work from a clean clone. The developer decides when to publish. This alone is not a production-readiness claim.
3. **Production release ready:** real hosted setup and access controls, provider checks, supported-device recovery/install/update tests, language review, and the actual release pipeline and artifact verification pass. No required evidence is marked planned, skipped, or stub-only.

The initial repository intentionally has no remote. Source publication can be a clearly labeled release candidate if actual public distribution checks still remain. Stable release and broad sharing wait for the final gate.

## Starting a new implementation session

Read `AGENTS.md`, the engineering standards, this guide, the product contract, and the acceptance matrix. Resume at the checkpoint below. Application workspaces and production build scripts have not been created; the native build commands exercise a disposable test fixture.

Current checkpoint: [00.2 native completion](evidence/00.2-native-progress.md#resumption-checkpoint), following completed [00.1](evidence/00.1-environment.md). Mac arm64, Linux arm64/x64, and Windows x64 family scenarios pass in their recorded scopes. The final public Windows workflow and fresh Linux arm64 minimum-runtime replay passed with independently verified VM/disk/network cleanup; no controller or cloud proof remains active. The developer's fully disconnected Mac run passed on 2026-10-15; its receipt, native log, and current executable/scenario hashes were verified. Slice 00.2 is complete within its feasibility scope.

Continue 00.3 on the conventional branch. The Management API token was absent at the latest check; secure local entry and scoped-token instructions have been supplied. Re-read the local handoff and check the credential store before hosted access. The supplied direct database route was unreachable, so database authentication/version remain unverified. The earlier Auth settings preflight returned signup enabled. No provisioning or 10-day experiment has started. Supported desktop devices, real installers/OS prompts, ordinary window-manager close, production ACLs, dependency/redistribution issues, and complete production source/CI gates retain their later owning-phase requirements. No product acceptance row is passed, and no remote or publication exists.
