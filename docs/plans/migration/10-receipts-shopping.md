# Phase 10: Personal receipts, shopping lists, and recipes

Status: Planned. Requires phases 05-06, 08, and phase 09's matching contract.

Decisions: L9, L12, L28, L34, L36, L39, L46. Evidence: R10-R13, R16, R21, R23, R28, R32; X7, X9.

## Outcome

Retain the full personal receipt and shopping experience with no dependency on pooled or geographic comparison data. This phase has separate feature slices; it is not one large completion claim.

## Incremental slices

### 10.1 Capture, images, and receipt records

Implement camera/file input, supported live preview, crop/processing, image signature/MIME/dimension/size checks, immutable storage, upload confirmation, and deletion coordination. Map each platform capability explicitly; do not depend on a mobile wrapper being present.

Implement receipt creation/editing, merchant/store/country, currency, dates, totals, tax, discounts, and line items. Validate calculations and foreign references server-side. Test refunds, duplicate scans, missing images, malformed input, permissions, and interrupted uploads.

### 10.2 Parsing and package capture

Connect vision parsing and front-of-package reading to the provider and job contracts. Keep barcode decoding on-device. Preserve printed names and user corrections consistently across views and reports. Provider output remains untrusted even when structurally valid.

Test alternate languages, poor images, unsupported models, no credentials, denied browser-local access, invalid output, priority over backfills, cancellation, and retry without duplicate receipts or charges where provider idempotency is available.

### 10.3 Receipt-to-budget sync

Implement product mappings, line-item matching, deterministic sync, conflict review, and bulk backfill. Preserve transaction identity and typed/user-corrected values. Test a crash after external work, duplicate job delivery, concurrent manual Resolve, changed schedules, and a revoked editor.

Budget changes, history, receipt sync markers, and deduplication records must commit coherently. Extend portable and physical backup fixtures before marking the feature done.

### 10.4 Personal reports and recap

Individually implement spending, price list/history, price watch, annual recap, tax report, refunds, overview, and store-only savings. Compare every retained chart/filter/drilldown with its behavioral contract.

Remove area/pooled price series, geographic medians, contributor/share-consent state, and comparisons depending on other instances. Do not leave an empty tab or an unexplained missing chart. Preserve store-country where tax reporting requires it.

Test consistent display names, corrected line items, currency/locale formatting, date boundaries, empty/large budgets, and report totals. Reports and notifications must use the same authoritative personal data rules.

### 10.5 Shopping lists

Implement list/item CRUD, quantities/units, product mappings, completion, sorting, and recipe-to-list operations. Preserve collaborative changes through the shared mutation/realtime layer. Verify permissions, duplicates, concurrent edits, and bulk changes.

### 10.6 Recipes and recipe photos

Implement recipe CRUD, ingredients/units, photos, links to lists, and personal mappings. Remove public-photo moderation dependencies. Recipe-image deletion, budget deletion, backup retention, and orphan cleanup share the same file lifecycle contract.

Retained UI follow-up from 01.4: T0634/T0931/T0932/T1022 require transparent list surfaces, page-background rows/separators, static heading contrast and no-double-inset geometry on actual receipt, shopping and recipe pages, including enlarged text and installed-device acceptance. Foundation shell checks do not replace these feature regressions.

## Gate

Every named report and subfeature has a test disposition and applicable two-adapter coverage. Run real mutation smoke, provider invalid-output cases, end-to-end scan/edit/sync/resolve, shopping/recipe flows, image recovery, and pseudo-locale/responsive/accessibility checks. Complete feature docs and screenshots incrementally, using only synthetic personal data.
