# Phase 01: Foundation and behavioral contracts

Status: Planned. Requires phase 00's initial harness and platform decisions.

Decisions: L6-L7, L9, L16, L21-L22, L24, L29-L30, L33, L36, L40, L43, L46. Evidence: G1-G7; R5, R16-R20, R26, R28, R32; X7.

## Outcome

Create a buildable monorepo and precise public contracts before feature porting. Documentation is newly written and uses portable new-product names. No private history or identifying reference material enters a commit.

## Incremental slices

### 01.1 Workspace and gates

Create `apps/web`, `apps/desktop`, `packages/core`, and `packages/platform` with explicit dependency direction. Configure Bun workspaces, TypeScript, build orchestration, formatting, lint, style lint, dead-code detection, and lockfiles. Define distinct default-local and opt-in-hosted commands; default tests must never read hosted credentials or addresses.

Set up the local validation entry point and workflow skeleton with shared commands. Build the changed packages before dependent tests. Preserve frontend cache-busting version increments. A mutation smoke gate must exercise actual create/rename/delete requests once the backend contract exists.

### 01.2 Inventory retained behavior and schema

Establish G1-G3, G6, and G7 before consumers are implemented. Enumerate each retained feature, table, function, trigger, API shape, event type, storage object, screen, and relevant existing test. Classify keep, adapt, replace, or exclude with reasons. Record behavioral defects separately so preservation does not include known incorrect behavior.

Inspect the effective schema in an isolated database built from approved inputs, then produce a normalized new-product schema contract. Do not rely on generated types as schema authority. Capture unique/check constraints, cascading behavior, ownership rules, schedule arithmetic, date conventions, and financial invariants.

List every platform-wrapper call and its browser/native replacement. List all removed-feature dependency edges, including shared schemas, bundled defaults, settings, jobs, and test helpers. Delete newly unused imports and dependencies rather than leaving commented code.

### 01.3 Core utilities and type contracts

Port and verify shared money, date, schedule, validation, and pure calculation utilities. Use Zod-inferred types and typed fixtures. Preserve integer minor units; explicitly enforce safe-number bounds for JSON numbers and aggregate arithmetic. Reject overflow rather than accepting imprecise `bigint` serialization.

Property-test every runtime-supported currency code and targeted zero/two/three-decimal currencies. Verify locale-specific input, date-only noon conventions, daylight-saving transitions, leap days, and end-of-month schedules. Separate portable logic from database/network side effects.

### 01.4 Localization and UI foundation

Set up i18next/react-i18next with typed English keys, complete Spanish common/error catalogs, interpolation/plural parity, lazy feature namespaces, and a fixed terminology glossary. Add literal-string checks covering JSX and user-facing props, pseudo-locales, RTL screenshot support, and development-only missing-key logging.

Preserve Ionic/SASS and `StandardModalLayout`, keyboard/accessibility conventions, navigation abstraction, responsive layouts, and the theme boundary. Initialize language once per user session and keep number/date locale separate from interface language.

### 01.5 Repository hygiene from the first commit

Create a precise retired-feature/branding scanner, a privacy/secret check, and third-party license inventory. Scope exceptions to necessary legal notices or external protocol identifiers; do not blanket-ban ordinary words used by supported technologies. Verify clean package identities and public-safe synthetic fixtures.

## Gate

A clean clone builds the skeleton and runs local checks without hosted accounts. All retained inventory items have an implementation owner and test disposition. G1-G3/G6/G7 contain substantive contracts, not headings. Currency/date suites and localization checks pass. Dependency direction is enforced.

Next: phases 02 and 03 in their dependency order.
