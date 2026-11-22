# Repository working agreements

## Start here

Read [the engineering standards](docs/architecture/STANDARDS.md), `docs/plans/migration/README.md`, `product-contract.md`, `acceptance-matrix.md`, and the active phase plan before implementing or reviewing changes. The standards are the shared engineering and testing contract for every phase, including migrated code. The repository starts as planning only. Never describe planned checks as passing tests.

Work through the phase dependencies and their numbered slices. A slice ends with its tests, review, documentation, and evidence, not merely its code. Update the phase status and acceptance matrix truthfully. Leave a precise resumption checkpoint when stopping. Do not silently drop requirements, weaken tests, or change locked product choices to make a gate pass.

An approved reference implementation may be inspected read-only when supplied by the developer outside this repository. Use it to establish user behavior, data contracts, and relevant regression coverage. Do not copy its documentation or history, or record its identifying names, paths, customer data, or credentials in this repository. Write product documentation from the new implementation.

## Continuous implementation

The developer has directed continuous implementation through the website/PWA
track before returning to desktop work. A passing checkpoint, completed slice,
commit, or context compaction is a continuation point, not a reason to stop.
Proceed directly to the next authorized dependency or numbered slice, preserving
quality gates and accurate evidence. Keep progress updates concise and current.
Report each phase when it begins and when it completes. Distinguish completed
slices from full phase completion, and carry this reporting preference across sessions.
Stop only for an explicit developer stop or a concrete blocker that requires
information or authorization not already provided. Do not ask again for existing
authorization. Preserve this priority and the exact next action across sessions.
GCP and deferred desktop validation are not blockers for website/PWA completion.

## Privacy

Do not record developer identity, a specific GitHub username, or machine-local absolute paths in project artifacts. Use repository-relative paths and `developer-authorized GitHub account` where an account must be described.

Never record development-tool or model provenance in code, documents, configuration, fixtures, commits, or release material. No generated-by lines, authorship footers, or tool co-author trailers. Names of services and models are appropriate only when describing supported application behavior or integrations.

Use synthetic data by default. Review screenshots, logs, archives, fixtures, history, and release artifacts for secrets and private information before publication.

Before opt-in hosted validation, check for a local-only handoff at the path returned by `git rev-parse --git-path hosted-validation.md`. If present, follow its OS credential-store retrieval instructions without printing credentials or copying project identifiers into tracked artifacts. This metadata is absent from fresh clones by design. Default local tests must not load it or use hosted credentials.

## Authorization and git

Always use a conventional branch such as `feature/budget-import` or `fix/backup-recovery`. The initial planning branch is `release/1-0-0`. Never commit directly to `main`, force-push, or rewrite history.

Use one dedicated branch for each phase. Before starting implementation in a subsequent phase, complete the current phase's required review, documentation, evidence, and validation; open a pull request; merge it into `main`; and update the next phase branch from that merged `main`. Do not stack phase branches or defer phase integration.

The planning bootstrap authorizes creating this local repository and committing these plans. Local implementation commits are permitted under the migration's execution authorization; record meaningful verified slices. A remote, pushes, pull requests, public hosting, and release publication remain developer-controlled actions. Real hosted validation is authorized when useful, using isolated test resources and developer-provided accounts. Test hosting is separate from public launch. Do not infer authorization for paid usage or production/customer data.

Do not deploy manually to production or run destructive production migrations. Release and production migration procedures must go through the approved automated workflows. Destructive local test commands must positively identify a disposable test database.

## Architecture and security

Use Turborepo over Bun workspaces, Vite for the shared frontend, and Vitest for TypeScript unit/component tests. Preserve the approved technology baseline and shared utilities in the standards. The agreed native and hosted runtimes supplement this tooling. Changes to locked choices require a concrete reason and developer direction.

Use `packages/core` for portable schemas, calculations, prompts, and provider contracts. Use `packages/platform` as the only feature-facing boundary for data, realtime, files, secrets, jobs, and backups. The clients share UI; platform differences belong behind explicit capabilities.

Online data uses Supabase PostgreSQL, Auth, Storage, Realtime, and narrowly scoped Edge Functions. Local desktop data uses supervised native PostgreSQL, local files, and an OS keychain. Do not introduce an application server or a second implementation of shared business logic.

Search existing code before adding functionality. Infer Zod types with `z.infer`; avoid `any`. Validate untrusted input at every trust boundary. Parameterize SQL. Mutations and their authorization checks belong in one transaction; never separate permission checks from the write. Apply the correct resource policy: budget permissions for budget entities, personal ownership for user-owned entities, and explicit instance administration permissions.

RLS is necessary but insufficient. Restrict table DML and function execution appropriately; harden definer functions and their search paths. Database invariants must hold for a hostile but authenticated client. Never trust client-supplied identity or derived financial data.

All money remains integer minor units in storage, schemas, and arithmetic. Use the shared currency utilities at display/input boundaries and verify safe integer bounds. Use shared date utilities for date-only arithmetic and normalize database dates consistently.

No unsafe HTML injection. Validate image signatures, dimensions, MIME type, and the 2 MB limit. Secret-bearing outbound requests must validate destination URLs and redirect behavior. Do not recreate commercial resource quotas; operational retry bounds, concurrency limits, and security protections remain necessary.

## UI and state

Keep Ionic, React, TypeScript, and SASS; no Tailwind. All dialogs use `StandardModalLayout`. Preserve the shared mutation API, optimistic behavior, conflicts, and guaranteed cleanup while confirming writes from committed RPC responses.

Bootstrap owns session-wide prerequisites. Scope state, requests, caches, subscriptions, and jobs to the instance and user; invalidate stale responses after sign-out or group changes. Start independent reads concurrently. Errors are distinct from denied/required states and must have bounded retry paths.

Mount observer targets before observation begins. Coordinate layout and animation with the actual lifecycle. Do not introduce render-time state updates or replay initial animations on unrelated renders.

Translate UI, validation, notifications, and generated sample labels as each feature is implemented. Ship complete English and Spanish catalogs with typed keys. Use American English for English product copy. No em dashes in `docs/user-documentation/`.

## Data protection

Local onboarding requires a backup passphrase and an independent recovery method before financial data entry. A replacement computer must restore from a complete backup set and the passphrase without the original keychain or installation. Never make a local convenience key the sole recovery method.

Backups require consistency, integrity, verified recovery, and images as well as rows. Existing data is never migrated without a fresh verified backup. Incrementals require a valid base; otherwise take a full backup. Explain that backups stored only on the same drive do not protect against losing that drive.

## Verification and handoff

Apply the standards' SOLID and pure-function design requirements. Run checks appropriate to the slice: formatting, lint, type checking, relevant unit/integration/e2e tests, and builds for runtime changes. Enforce the standards' per-file 100% pure-function unit-coverage gate, including unimported source and all four language-appropriate metrics: statements/branches/functions/lines for TypeScript and LLVM regions/branches/functions/lines for Rust. Add tests for meaningful failure and security boundaries. Browser mocks do not replace packaged desktop or hosted-service evidence. Record coverage scope and actual results; unavailable enforcement remains pending.

The frontend version must advance for shipped UI changes; never revert an automatic cache-busting bump as cleanup. Preserve mutation round-trip smoke tests in the local gate and release workflow.

Review each diff for correctness, regressions, security, and coverage before handing it off. Report commands, failures, unavailable checks, and unresolved uncertainty. Log defect candidates in `docs/defects/defects.md`; move fixed or dismissed entries to `docs/defects/defects-resolved.md`, preserving permanent sequential IDs and original findings. Do not fix unrelated findings without direction.
