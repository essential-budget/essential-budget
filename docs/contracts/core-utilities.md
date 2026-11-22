# Core utility contracts

## Implemented report routes

`readReportRoute` recognizes strict budget UUID routes for generic Reports,
Account Balances and Category Breakdown. `reportNavigationPattern` admits the
same implemented pages and optional queries for the static offline shell while
excluding API, archive, auth, unknown reports and deeper paths. The platform
reexports a lean subpath for service-worker use. Financial membership, hierarchy,
period navigation and amounts continue through the existing shared utilities.
See [category UI verification](../plans/migration/evidence/06.4-report-category-ui.md).

## Category report display projection

`projectCategoryReport` selects semantic hierarchy levels and individual events
from a prepared report. Disjoint `ownAmount` weights retain hidden terminal
contributions at the nearest visible ancestor or report root. Total amounts,
member rows and original action/History identities remain intact. Separate empty
reasons retain honest UI states. Account membership is selected before projection.
See [category display verification](../plans/migration/evidence/06.4-report-category-display.md).

## Category report hierarchy

`prepareCategoryReport` groups the existing coherent forecast's inclusive expense
rows into frozen account/category/subcategory/flow/event nodes. Shared integer
sums, current/frozen labels, explicit nullable live references and scoped account
visibility retain their existing meanings. Sorting is localized and deterministic;
row payloads remain available for committed editing or frozen History inspection.
This dependency does not yet project hidden hierarchy levels. See
[category hierarchy verification](../plans/migration/evidence/06.4-report-category.md).

## Complete report forecast composition

`prepareReportForecast` reuses shared occurrence presentation, ordinal selection,
labels, date facts and prepared balances. A finite open horizon retains all
recorded archives and complete unfiltered anchors. Period changes reuse this
result. Nested open events and payments are frozen through the shared detached
parser. See [forecast verification](../plans/migration/evidence/06.4-report-forecast.md).

## Prepared report balances

`prepareReportBalances` reuses the shared running calculator once for a coherent
complete open forecast. `reportBalancePeriod` binary-selects inclusive periods,
carries prior balances, includes every visible account and filters visibility
after transfer calculation. Current scoped references, explicit locale, immutable
outputs and safe integer sums remain enforced. Historical rows cannot project
again. See [balance verification](../plans/migration/evidence/06.4-report-balances.md).

## Coherent report display rows

`createReportView` reuses complete report occurrence presentation and strict event
normalization. Current labels use validated current entities and one palette;
History retains recorded labels, parent, icon, transfer destination and palette.
Original events remain beside immutable display metadata, with no name joins or
invented live entities. Shared receipt/draft fencing, exact amounts and separate
read/latest revisions remain unchanged. See
[display verification](../plans/migration/evidence/06.4-report-view.md).

## Saved report device choices

The optional `Preferences.chartPreferences` uses the same strict saved chart schema
as portable settings. Sankey spacing is validated by the schema itself, including
exact decimal layout relationships; the domain wrapper preserves its error contract.
Effective explicit capture adds an empty chart object when no choice exists. Older
omitted device fields remain valid. One scoped locale session persists report
choices before publication and refuses invalid, failed, reentrant, concurrent or
retired writes. See [verification](../plans/migration/evidence/06.4-report-preferences.md).

## Data-aware report navigation

`reportNavigation` reuses strict shared report events and period calculation.
Previous follows actual retained data or an explicit stop-at-current chart mode.
Next checks any future candidate or only the next inclusive interval, with explicit
all/expense/unresolved filters. Paid open occurrences stay reachable; resolved/
deleted archives do not count as unresolved. Optional strict full-budget date
facts preserve anchors when candidates are filtered. Current input errors propagate;
only supported adjacent-bound failures disable a direction. The old five-year
retention cutoff is replaced under T0106/B11/B12. See
[navigation evidence](../plans/migration/evidence/06.4-report-navigation.md).

## Integer report aggregation

`reportDateFacts`, `reportPeriodData` and `upcomingReportExpenses` validate shared
projection input, preserve schedule/ordinal identity and retain original open or
frozen archive sources. Facts precede report filters. Payment dates determine
membership; safe integer effective open/actual archived amounts determine totals.
Transfers/deleted rows contribute no income or expense. Calendar bins include zero
periods; pay periods use occupied days or weeks and clamp the final extent.
Unresolved expense urgency uses explicit current date and includes supplied overdue
open bills only for offset zero. These pure helpers remain unmounted. See
[aggregation evidence](../plans/migration/evidence/06.4-report-aggregates.md).

## Shared report presentation

`presentBudgetReportOccurrences` reuses the same private read/receipt/draft assembly
as Planner. Complete payment-date selection sees calculation-only pending updates,
resets and grouped moves; original payment context remains intact. Strict committed
versions and tombstones, newer-read suppression and current authority retain their
existing owner. The output separates `readRevision` from `latestRevision`, preserves
actual entity values and frozen History, and contains no fabricated complete read
or persisted draft identity. `projectReportOccurrences` validates strict calculation
input before discarding only known window fields for exact ordinal projection.
The complete-read wrapper and Planner API preserve their contracts. See
[presentation evidence](../plans/migration/evidence/06.4-report-presentation.md).

## Deterministic report periods

`getReportPeriodRange` validates `reportPeriodInputSchema` and returns the shared
inclusive `DateRange`. Its explicit base date, saved chart period, integer offset,
income dates and nullable earliest event date keep it independent of wall time.
Calendar periods reuse shared UTC date-only boundaries. Pay periods sort and
deduplicate non-deleted income dates, retain rolling thirty-day fallback and
single-income cadence, and use rounded average gaps only after the final income.
Adjacent extrapolated intervals never repeat or overlap, and the current interval
contains the supplied base date. A clamped early synthetic interval includes
pre-income data. Unsafe arithmetic and unsupported calendar results are rejected.
Callers derive non-deleted income facts from current and frozen archive direction;
separate navigation guards still enforce available data. The platform exposes
this pure helper and its inferred input type. See
[period evidence](../plans/migration/evidence/06.4-report-periods.md).

## Complete date-range report selection

`schedulePositionsInRange` accepts strict inclusive date-only bounds and reuses
shared counting to materialize only selected ordinals. It preserves all cadence,
clamped duplicate and starting-position semantics. The existing 100,000-entry
operational materialization bound remains shared with full generation. Safe final
ordinal validation precedes allocation; empty selections do not falsely overflow.
`schedulePositionsOnDate` delegates to a one-day range without changing its API.

`projectBudgetReportOccurrences` requires a complete validated budget read, adds
customizations moved into the requested payment dates and removes archived keys
before shared exact financial projection. Final payment-date filtering excludes
moved-out rows and independently includes frozen History. It never matches live
replacement entities by name. Its budget/revision/range and selected rows form a
presentation result, not an authoritative read or a write permission. Exact
projection indexes membership and groups positions once while retaining existing
reference, uniqueness and financial guards. See
[report evidence](../plans/migration/evidence/06.4-report-occurrences.md).

## Exact schedule selection for Planner moves

`scheduleDueDateAtPosition` resolves a supported ordinal without generating earlier
dates; nonexistent ordinals return null. `schedulePositionsOnDate` retains every
same-day ordinal, including distinct month-end selections that clamp to one date.
Both reuse existing recurring calendar selection, preserve inclusive schedule
bounds and guard safe integer arithmetic. The existing 100,000-entry generation
bound remains intact.

`calculateSelectedFlowEvents`, `projectSelectedFlowOccurrences` and
`projectBudgetOccurrencePositions` reuse the ordinary financial calculation,
ordering and archive guards for explicit unique identities. Selection does not use
a display date window. `preparePlannerMove` combines regular target-day positions,
all payment-date customizations moved onto that day and the original dragged row;
it removes archived and moved-out peers before shared rank planning. Recovery
context retains compact original semantic identity and dates, including when only
peers need patches. See the
[preparation evidence](../plans/migration/evidence/06.4-planner-move-preparation.md).

Implemented in slice 01.3. Import these exports from `@essential-budget/core`.
The unit suites in `packages/core/tests/` exercise the pure boundary. These
schemas describe calculation inputs and primitives, not complete entity RPCs
or evidence that database permissions and persistence work.

## Pinned History search pages

History search schemas require exact budget/query/status correlation and stable
createdAt/id cursors. Subsequent pages pin both financial revision and existing
reindex generation/cursor/completion. Rows retain actual identities and values;
safe count accounting and complete assembly reject partial, duplicated, surplus,
foreign or silently rebased results. Canonical status sets include empty selection.
The 100-row transport page does not cap total history. Actual indexed SQL and
shared adapter execution remain the next dependency.

## Localized History query terms

`historySearchQuery` preserves raw phrases/operators and recognizes only complete
money/date terms. Money uses the shared currency parser and safe integer minor
units; date recognition follows actual locale order/month labels and shared
date-only validation. Date variants retain an explicit user timezone. Ambiguous
two-digit years and invalid mixed/numeric/date forms remain literal text, while
malformed configuration/text is rejected. The strict wire schema distinguishes
text, money and date so a negative monetary term need not become full-text negation.
The indexed SQL consumer and complete search behavior remain subsequent work.

## Pinned History undo

`historyUndoContext` freezes the original parent alongside exact complete archived
records. Its financial blocker distinguishes missing live targets/markers, affected
timing, changed posting references, protected payments and exhausted versions.
Unchanged or unaffected timing and changed live schedule amounts remain eligible.
Current authority and hidden links remain server enforced.

`historyUndoIntent` carries original parent/history versions and actual payments
into the existing shared unresolve intent. Only a resolved event without archived
payments offers balance reversal; both explicit choices are retained. Paid/deleted
history canonicalizes the unused reversal choice to false. No financial totals or
persisted identities are constructed by these helpers.

## Frozen History inspection

`historyViewBaseline` detaches and freezes the actual recorded history, including
nested labels, ancestry, transfer destination, schedule timing and payment IDs.
Its archived read request pins original history version and complete-read revision.
Missing live definitions do not replace or remove the historical labels.

`historyViewPayments` validates the complete actual archived set against that
original identity and revision. Counts, distinct membership and every payment's
budget/history/parent/schedule/position must match before publication. Empty and
multiple-page sets are supported, and protected rows remain readable. These pure
helpers provide inspection context; they do not infer authority or compute balances.

## Planner resolution context

`occurrenceResolutionContext` pins the complete original occurrence and every
actual payment. It distinguishes financial eligibility from current authority,
requires the no-payment prompt only for range income/expense events, and retains
whether existing payments already affect balances. `occurrenceResolutionIntent`
builds the existing resolve/skip intent with the original parent version and
explicit paid date; it supplies no derived balances or history totals.

`occurrenceTransactionPrefill` uses the original planned amount and pay date,
formatted with the selected currency and locale. Transfers return no prefill.
Opening the editor with that draft does not stage or save it; an explicit Save
captures valid open work once. Zero amounts remain zero and require correction
before a positive manual payment can be saved.

## Staged occurrence transactions

`initialTransactionEditor`, `applyTransactionEditorDraft`,
`removeTransactionEditorRow` and `transactionEditorOperations` retain actual
original payments separately from new local operation identities. Repeated capture
replaces the same new row; existing edits preserve untouched null, empty and
whitespace descriptions. Minimal versioned patches and explicit deletions retain
protected-row checks. `transactionEditorTotal` uses safe minor-unit arithmetic;
`transactionEditorDuplicateCount` supplies an advisory warning without prohibiting
legitimate equal payments.

`rebaseTransactionEditor` applies only explicitly reviewed edits to a current
complete baseline. Missing or newly protected edited originals remain conflicts;
current unedited fields and newly arrived payments survive. `occurrenceEditorIntent`
builds one combined header Save from the original complete occurrence read and
staged rows, retaining the older field-only family when payments are unchanged.
It keeps original posting references while allowing actual newly selected targets
from the current read. Client helpers never manufacture persisted payment IDs,
account balances or committed versions.

`transactionProgress` shares safe progress and color calculations between Planner
and the editor. It distinguishes the retained editor's exact-goal text tone from
Planner's existing text tone, clamps the bar width and preserves the displayed
percentage above one hundred.

## Occurrence mutation state

`initialOccurrenceRecords`, `applyOccurrenceRead`, `applyOccurrenceReceipt` and
`revokeOccurrenceRecords` preserve a singleton complete financial read separately
from validated committed receipts. The complete-read cursor advances only when a
whole snapshot reaches the latest known write revision. Old replay receipts never
regress a newer read, and duplicate request replies must agree. Actual flow,
change and account replies are copied and deeply frozen. A reset retains its exact
deleted identity without modifying the old complete baseline.

`optimisticOccurrenceRows` exposes explicit immutable pending intents alongside
the complete data and committed-unread receipts. It does not create persisted
change IDs, versions or financial balances. Only matching, open original targets
with edit/owner authority get pending presentation; stale parent versions, changed
baselines, closed schedules and newer parent receipts suppress the overlay.
Transactions and historical identities remain in the untouched complete read.

`createOccurrenceCollection` in the platform package binds these contracts to the
existing financial mutation owner and scoped journal. Recovery retains the exact
original intent; only `occurrenceIntentCommand` reaches the RPC. Receipt matching,
parent-flow overlap, unknown-outcome retry, journal recovery and scope disposal use
the shared pipeline. `createBudgetOccurrenceCollection` now preserves the existing
complete-data/status contract as a facade over that owner. Pure
`occurrenceCollectionStatus` and `retainOccurrenceView` keep status precedence and
stable calculation inputs across lifecycle-only notifications. The original
read-only controls remain intact. Browser sessions supply an instance/person/group/
budget-scoped durable journal; absent storage explicitly refuses writes while
allowing reads. Planner consumes the explicit presentation; complete data alone
remains available for new editor baselines. The bilingual occurrence editor now
pins that complete baseline and uses the existing form/intent helpers. Dirty
drafts survive refresh; conflicts require a fresh complete read and explicit retry.
An uncertain command remains unchanged until its exact receipt is recovered.
Date moves reuse shared projection and exact placement helpers. Category stays
locked; view access uses immutable fields. No alternate mutation owner or financial
calculation is introduced.

The shared financial owner retains the actual authority error when read/write
responses revoke access, including a late read after the mutation epoch changes.
Budget denial, missing membership and authentication loss therefore reach their
existing distinct session invalidation paths. Ordinary conflicts remain local
mutation outcomes.

## Explicit occurrence display projection

`budgetOccurrenceProjectionInput` supplies the shared complete-read calculation
input. `presentBudgetOccurrences` combines that input with validated actual receipt
entities and eligible calculation-only pending changes. It returns projected events,
history and presentation account/category/flow metadata, with separate complete-read
and latest revisions. It never returns a new complete snapshot or editor baseline.
Pending set/inherit/reset preserves payment identities and does not invent change
IDs, versions or account effects. Only receipt account entities replace committed
balances. Versions and tombstones prevent stale resurrection; invalid references
fail. Source data and receipt order remain unchanged. Duplicate receipt equality
ignores entity array order while requiring identical financial values.

## Money and validation

`minorUnitsSchema` accepts only safe integer JSON numbers, inclusive of
±9,007,199,254,740,991. `nonnegativeMinorUnitsSchema` narrows magnitudes;
`countSchema`, `positionSchema` and `versionSchema` distinguish zero-based
counts from positive positions and versions. `parseDatabaseInteger` checks
decimal integer text before conversion. `sumMinorUnits` checks every partial
sum with exact integer arithmetic and refuses overflow even if later values
would cancel it. No public result contains a bigint.

`currencySchema` and `NumberUtils.validateCurrencyCode` require a code in the
runtime's `Intl.supportedValuesOf("currency")` list, with exact uppercase
spelling. There is no USD default. `getDecimalPlaces` uses the runtime's
currency precision. The verified runtime reports 162 currencies; other
supported runtimes must execute the same property suite against their lists.

`currencyToMajorUnits(1234, "USD")` returns **decimal text** `"12.34"`.
`decimalToMinorUnits("12.34", "USD")` returns `1234`. The string return
deliberately prevents a floating-point round trip from losing the last minor
unit near the safe-integer ceiling. Both conversion and `formatCurrency`
preserve that ceiling exactly. Input with excess fractional digits, including
trailing fractional zeroes, is rejected rather than rounded.

`currencyToMinorUnits(value, currency, locale)` accepts plain local numbers or
one local currency affix. It validates the locale's digits, decimal separator
and complete grouping pattern. Examples: `"$1,234.56"` / USD / en-US and
`"1.234,56 €"` / EUR / de-DE both return `123456`. Empty input, malformed
grouping, another currency symbol, exponent notation, parentheses, trailing
minus and ambiguous separators fail. Source-specific bank notation belongs
to the explicit import convention in phase 09. `extractNumericValue` returns
validated decimal syntax; conversion additionally checks precision and bounds.
`validateCurrency` returns a stable error code or null, never localized prose.

`DomainError` carries stable codes for invalid input/date/schedule, unsupported
currency, excess precision, overflow and missing/duplicate references. Zod
errors remain structured validation failures. UI and platform boundaries must
translate/map these failures rather than display raw exceptions. Typed
English/Spanish catalog bindings belong to 01.4.

`generateSortValues` and `compareSortRanks` use canonical decimal strings.
Integer slots are preferred; fractional ranks must remain strictly inside
their bounds and distinct. Exhausted precision requires rebalancing, never
duplicate ranks. Rank generation is bounded to 10,000 entries per operation,
80-character wire ranks and 60 fractional places. This bounds one operation,
not the number of records a budget may contain.

## Dates

`dateOnlySchema` accepts real Gregorian `YYYY-MM-DD` dates in years 0001–9999.
`instantSchema` accepts canonical UTC instants with three fractional digits
and `Z`. Date-only values are never interpreted as implicit UTC instants.
`DateUtils` exposes the named functions in `packages/core/src/dates.ts`.

- `toDateAtNoon(dateOnly, timezone)` produces actual noon in the explicit zone.
  A skipped civil date is rejected. `toDateOnlyString(Date, timezone)` and
  `instantToDateOnly(instant, timezone)` extract the corresponding calendar day.
- `dateOnlyToNoonUtc` is the distinct UTC compatibility/calendar boundary.
  `toISO`/`fromISO` deal only in canonical instants. They no longer accept a
  date-only string through an ambiguous instant parser.
- `addTime` handles calendar days/weeks/months/years through date-fns with a
  UTC calendar context. `addInstantHours` separately advances elapsed hours.
  Month/year operations clamp to the destination month, including leap days.
- `getDateRange(value, period)` replaces the five day/week/month/quarter/year
  range methods. Results are inclusive date-only endpoints; weeks begin Sunday.
  No implicit current date, device zone or locale is read.
- `parseUserInput` requires ISO, month-first or day-first format explicitly
  and verifies exact round-trip spelling. Two-digit years are not inferred.
  `formatDate`, range/search formatting and `formatDateTime` require locale;
  instant display also requires timezone. Compact ranges use Intl's locale
  ordering. `formatDateSafe` requires a caller-supplied translated fallback.
- `getStartOfDaySeconds` is an explicitly named instant boundary for queries,
  not schedule normalization. Month-end/day-setting, comparison and inclusive
  or exclusive range helpers validate inputs without mutating them.

Calendar results outside the supported wire range fail. Schedule generation
handles partial weeks at both wire limits before converting selected dates.
No test changes the process timezone in production code.

## Schedules and occurrence projections

`scheduleTimingSchema` is a strict discriminated union: one-time with
`oneTimeDate`, weekly with `startDate`/`intervalEvery`/`weekdays`, or monthly
with `startDate`/`intervalEvery`/`monthDays`. Every variant includes
`startingPosition` and nullable `endDate`. Required dates replace hidden
"today" defaults. Selected days are unique and normalized to ascending order.
Weekdays are 1=Sunday through 7=Saturday; month day 32 means the last day.
`scheduleSchema` adds ID, nonnegative amount and disjoint resolved/deleted
position lists. This nested `timing` shape replaces the flat draft in G2.

`generateScheduleDueDates` returns inclusive date-only selections through the
earlier of the schedule end and explicit horizon. The first active week/month
contains the first eligible selection; subsequent active periods advance by
the interval. Selected month days that clamp to the same day retain separate
positions, preserving attached records. `lastPositionOnOrBefore` uses the same
generator and starting offset. At most 100,000 occurrences are returned by one
call, and intervals are positive bounded integers; callers must bound their
projection windows. A guard failure is an error, not a truncated success.

`calculateEventDateRange` ends the day before the next **distinct** selected
day, including interval gaps; one-time ranges use their explicit end or their
own date. Recurring ranges describe the cadence even when the schedule itself
ends earlier. Missing day selections are rejected rather than fabricated.

`classifyScheduleTimingChange`, `isPositionAffected` and
`analyzeScheduleChange` preserve cadence-reset versus end-date-truncation
behavior. Extending/removing an end preserves existing positions. Shortening
it preserves positions through the inclusive cutoff. Changing the starting
position alone retains the reference's renumber-only classification; combining
it with truncation requires a reset. `getChangesForSchedule` and
`canDeleteScheduleWithoutWarning` concern attached customizations; phase 06
must also account for persisted history in its deletion UX. Analysis returns
facts and safe transaction totals. `formatSchedulePattern` accepts explicit
localized label functions; no mutable global translator remains.

`calculateFlowEvents` validates calculation snapshots with `flowSchema`,
`accountSchema`, `categorySchema` and `occurrenceChangeSchema`. It requires
explicit horizon, nullable lower bound and locale. Positions advance before
window/deletion filtering, independently per schedule. IDs, changes and
transaction IDs must be unique; references must exist in the supplied
authorized snapshot. Null clears nullable overrides; absence preserves them.
Resolved markers take priority over stale status overrides and require
authoritative actual amounts supplied by the history/read adapter.

`calculateOccurrenceAmounts` owns five distinct financial meanings:

| Field              | Meaning                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `plannedAmount`    | Schedule/override magnitude signed by income, expense or outgoing transfer                                      |
| `transactionTotal` | Sum of transaction magnitudes, checked for overflow                                                             |
| `effectiveAmount`  | Unresolved: greater of planned and transaction magnitudes with direction; resolved: authoritative signed actual |
| `remainingAmount`  | Unresolved: unspent planned magnitude with direction; resolved/deleted: zero                                    |
| `balanceAmount`    | Unresolved: remaining projection; resolved: authoritative signed actual; deleted: zero                          |

`projectedAmount` additionally includes deferred transactions not already in
account balances. `getEffectiveAmount` and `projectedRunningAmount` delegate
to this calculation. Zero planned expenses retain expense direction. Deleted
occurrences have no effect. Resolved actuals may be below or above plan.

`calculateFlowRunningTotals` returns new snapshots. Transfers debit source
and credit destination equally; resolved transactions are not applied again.
`addFlowPlannerHeaders` groups already-filtered/sorted events by calendar or
pay periods, excludes transfers from income/expense totals and returns facts
for translated labels. Occurrence ordering is pay date, income/transfer/expense,
exact flow rank, category rank, locale-aware name, stable flow/schedule IDs and
position. Sorting never changes caller-owned arrays.

These are read projections. They do not authorize writes, validate budget
membership or replace transactional PostgreSQL enforcement in phases 02/04.
The input schemas intentionally omit complete persisted entity metadata.

### Durable occurrence mutation intent

The strict internal `occurrenceMutationIntentSchema` extends ordinary commands
with the original pinned change. Budget, flow, schedule, position and expected
version must agree. Creation requires null baseline/version; reset requires the
existing change. Non-incrementable versions and own undefined properties are
refused so JSON persistence cannot erase a receipt-matching presence distinction.
Explicit null remains valid.

`occurrenceIntentCommand` removes internal recovery context and revalidates the
public command. `matchesOccurrenceIntent` retains the original baseline even after
a later complete read removes the reset row. Resource/overlap policy serializes
the parent flow across schedules and positions, since every write versions it.
These helpers do not grant write authority or replace transactional SQL invariants.

Flow and occurrence journals share per-request storage isolated by instance,
person, budget and family. Flow keys/serialization remain unchanged. Conflicting
request reuse, foreign/malformed or oversized records and storage failures surface
without discarding the original record. The shared mutation owner consumes this
contract; active browser-session and editor integration remain required.

### Pinned occurrence editor forms

`occurrenceFormBaseline` validates a complete budget snapshot and the original
budget/flow/schedule/position/due-date identity. It rejects closed or stale targets
and pins detached, deeply immutable flow/schedule data plus the original change
and read revision. Shared bounded date-position counting handles the first
calendar date and multiple clipped month-end selections without regenerating the
full forecast. Call this once when opening; later reads must not replace a dirty
draft's baseline.

Drafts initialize from planned schedule/override amounts rather than payment
summaries. Shared currency utilities parse localized input, enforce integer minor
units and preserve zero. Name/description normalization, current same-budget
accounts and the locked effective category are checked before save. Explicit null
descriptions/destinations retain their meaning; transfer destinations must be
present and distinct from the source.

Commands keep original versions, inherit reverted overrides and preserve untouched
fields. Description clearing remains an explicit empty-string override. Returning
to scheduled removes the paid-date override. Category and transaction IDs are
never rewritten by this form. A clean effective form produces no write; existing
redundant overrides can be removed by a save. Reset exists only for a pinned change.

A changed payment date uses the earliest eligible peer's exact decimal rank minus
one half-step. Current identity, other dates and closed events are excluded. Empty
dates inherit the base rank. Returning to the original due date removes a differing
rank override while retaining an already matching rank. `precedingSortRank` uses
shared exact decimal arithmetic and rejects unrepresentable values. The form does
not authorize writes or calculate committed balances. Durable intent and mutation
ownership supply separate contracts; actual browser editor lifecycle remains required.

### Occurrence receipt correlation

`matchesOccurrenceReceipt` validates the ordinary update/reset command, committed
result and pinned existing change (or null). It binds request, budget, flow,
schedule, position and exact next flow/change versions without safe-integer
wrapping. The result schema validates related account identities and budgets;
the matcher does not recompute or authorize financial effects.

Set actions must return their normalized values. Inherit actions must remove the
property, including explicit-undefined properties. Unmentioned overrides retain
both presence and value from the pinned baseline, preserving nulls, zeros, empty
strings and exact sort ranks. New customizations require version one and cannot
introduce unrequested overrides. Reset requires the pinned deleted identity and
next version. Ordering of returned entities is irrelevant; inputs remain unchanged.

The baseline describes the original mutation intent. It must survive durable
unknown-outcome recovery, because a later complete read may already omit a reset
change or contain its newer version. A later snapshot cannot replace that baseline.
The internal durable intent and shared owner preserve this baseline during replay.
Editor composition remains required before exposing an editable browser action.

### Resolution receipt correlation

`matchesResolutionReceipt` validates resolve, skip and undo replies against the
strict original command. Request, budget, flow, schedule, position and next flow
version must match safely. New history must match status, paid date, version one
and source/destination snapshots. Undo must return the exact history tombstone,
next version and reopened target. Returned payments retain their target and the
existing result schema enforces archive/open links.

Skip, zero amounts and archived payments cannot produce new account postings.
Nonzero resolution without payments requires exactly the recorded source and
optional destination. Undo without reversal, or with restored payments, cannot
update accounts. The matcher neither authorizes writes nor recalculates balances.
A tombstone cannot identify undo's original accounts or omitted original payments;
durable intent must retain that history/payment context for further correlation.
Unrelated account mutations can advance account versions and balances, so stale
baseline arithmetic is not an authoritative receipt expectation.

### Durable resolution intent

`resolutionMutationIntentSchema` retains original payment entities and optional
original history for exact archival/restoration recovery. It requires unique,
complete same-target applied manual payments, correct archive/open links, no
protected identities, incrementable versions and exact undo history membership.
`resolutionMutationIntent` returns detached validated context;
`resolutionIntentCommand` removes the baseline and validates the strict public RPC.

`matchesResolutionIntent` adds full original payment value/identity/next-version
checks to command receipt correlation. Only archival links and update timestamps
may change. Undo account membership comes from the original history; skipped,
zero, no-reversal and restored-payment cases require no account postings. Current
account balances and versions are authoritative reply values, never reconstructed
from stale context. These functions neither read storage nor authorize writes.

Current complete occurrence reads contain open payment entities, but archived
history contains only their IDs. The selected-history archived-payment reader now
supplies complete actual entities pinned to the original history version and
complete-read scope revision. Supplying only IDs still fails the context contract;
undo UI composition must pass the original history and actual complete result. The shared
occurrence owner and journal preserve this context through exact retry and scoped
retirement; committed presentation consumes only actual receipt entities.

### Shared occurrence and resolution state

`occurrenceWriteIntentSchema` and `occurrenceWriteResultSchema` compose the existing
strict editor and resolution contracts. `matchesOccurrenceWrite` selects the
family-specific correlation; original named editor contracts remain compatible.
The existing parent-flow resource/overlap helpers accept either family.

`applyOccurrenceReceipt` retains detached, deeply frozen actual replies separately
from complete reads. Equivalent replay normalizes entity and historical payment
ID order. `optimisticOccurrenceRows` requires current pinned open payments or undo
history before exposing pending resolution status. It does not manufacture a
history row, restored payment or account balance. `parseFrozenOccurrenceValue`
parses and freezes owned schema output without a second complete-data clone.

`presentBudgetOccurrences` applies actual history/payment entities with independent
history/customization tombstones. Archival removes linked payments from open
calculation inputs; undo restores their actual identities and values. Unrelated
records, account versions and complete-read cursors retain their existing rules.
Existing update/reset overlays remain calculation-only drafts. These functions
perform no storage, network, authorization or UI effects.

### Open occurrences and frozen history

`projectFlowOccurrences` accepts a budget identity, one authorized current
calculation snapshot and its supplied history records. It returns separate
`openOccurrences` and `history` arrays. The existing calculator still owns open
amounts, date generation, overrides and ordering. No historical amount becomes a
future payment or a new balance contribution.

Before calculation, the composition excludes every resolved/deleted marker,
closed change and supplied historical `(scheduleId, position)` identity. Exclusion
uses local calculation copies; persisted markers and caller-owned inputs remain
unchanged. A timing reset can therefore remove a customization without requiring
an invented actual amount or recreating the closed position from the new cadence.
Matching positions on different schedules remain independent.

History retains its complete original snapshots, dates, amounts, transaction IDs,
nullable live references and metadata. Deleted-payment archives retain their
recorded amounts without treating those values as open spending. Missing live
accounts, categories, schedules or flows do not prevent historical display. The
composition does not fabricate absent history for a closed marker.

Current `from`/`until` retain the calculator's inclusive **due-date** bounds.
All supplied history is returned, even when its original due/payment dates fall
outside that current window. Consumers apply their own explicit historical
date/filter semantics; the composition does not claim a payment-date range query.
History sorts by frozen payment date, original flow identity, schedule identity
and position, independently of mutable live labels and ranks.

Strict parsing rejects foreign-budget history, duplicate historical IDs or keys,
duplicate archived payment ownership, live schedule/archived parent disagreement,
contradictory closed states and payment reassignment to another occurrence. The
existing calculator still rejects malformed or duplicate current identities.
This function cannot establish authorization, snapshot completeness or revision
coherence; the platform read owner must supply those guarantees.

`budgetOccurrencesSchema` validates the complete persisted read composition:
same-budget unique entity IDs, current schedule parents, unique closed keys and
archived payment ownership, matching history for every current closed marker,
and no archived payment in open inputs. `projectBudgetOccurrences` selects strict
calculation fields and combines active payments with optional customizations.
Payment-only occurrences are retained; inert contributions are excluded. Existing
calculators and frozen-history composition retain all money and date semantics.

`budgetOccurrencePageSchema` validates six distinct families with at most 100 rows,
ascending canonical IDs, echoed/next cursors and exact safe counts.
`advanceBudgetOccurrencePage` requires progress consistent with the cursor and
unchanged total, refusing missing tails, overflow and nonadvancing traversal.
`assembleBudgetOccurrencePages` requires complete chains for every family at one
permission and revision, then applies the complete persisted schema. These pure
contracts neither perform IO nor grant authority. The
[platform read](budget-contents.md#coherent-occurrence-snapshot) owns authorized
bounded paging and cancellation.

`initialBudgetOccurrenceRecords` validates entry authority and revision while
keeping data absent. `applyBudgetOccurrenceRead` accepts only a complete same-budget
snapshot at or beyond that revision, copies and deeply freezes its nested JSON,
and replaces current permission and all financial families atomically.
`revokeBudgetOccurrenceRecords` removes data and permission; applying another read
to revoked records is refused. These pure operations own no requests, subscriptions,
financial mutations or new calculation policy.

### Planner display projection

`createPlannerView` validates a complete occurrence snapshot, reuses history-aware
projection and calculates running balances before search. Group headers retain
whole-forecast totals. `filterPlannerRows` matches localized names, descriptions,
accounts, categories and due/payment dates, removing headers without matching
children without recalculating financial values. Account balance lookup uses
stable account identity, including transfer destinations.

Display facts preserve planned versus remaining amounts, payment progress,
original versus moved dates and exact inclusive date ranges. Progress width is
capped at 100%; income reaching its goal is successful, while expense overages
are dangerous. `plannerPeriodUnits` supplies approximate badge units only; it
does not change financial date arithmetic. `plannerForecastEnd` accepts one
through five years and ends on December 31 of the corresponding future year.
`categoryTileTextColor` validates opaque six-digit hexadecimal colors before
choosing contrast text. These utilities own no preference persistence or writes.

### Planner navigation

`readPlannerRoute` validates the scoped budget path and retains its optional raw
view segment. `plannerViewPath` validates identity and mode before producing a
canonical route. `resolvePlannerViewMode` validates saved preferences, gives a
supported URL mode precedence, and otherwise uses the saved choice or grid.
`plannerNavigationPattern` supplies the narrow offline-shell path allowlist; it
never matches archive or API routes.

`readPlannerTarget` requires exactly one lowercase UUID flow identifier and one
valid original due date. Duplicate, missing and malformed target values are
ignored. `advancePlannerNavigation` returns copied navigation memory and an
optional selection/payment-date focus request. It waits for coherent rows, keeps
unmatched links pending, tracks every changed query and avoids replaying applied
links on ordinary reads. A new matching link wins over selection retained across
a mode change. Deferred mode focus survives loading and uses current committed
rows. These pure functions own no history, storage, calendar or grid effects.

### Saved Planner layout

`savedPlannerPreferencesSchema` validates duplicate column identities and sort
priorities for every consumer, including scoped device preferences. Header
numbers retain the existing none/month/week/pay-period/quarter/year mapping;
calendar limits accept null or positive signed 32-bit integers.
`captureDevicePreferences` validates and copies the explicit export choice, filling
untouched Planner defaults while preserving explicit zero/null and saved layouts.
It does not write device preferences or change legacy API omission semantics.

`resolvePlannerGridPreferences` validates the saved record and current budget's
unique account identities. Missing static fields become hidden when a saved grid
exists; newly introduced accounts remain visible. Historical identities remain
inactive even when they match a current account. Explicit sizing wins over the
mobile default. Resolution copies source values without rewriting optional/null
metadata or fractional sizes.

`capturePlannerGridPreferences` requires a complete, unique set of active columns
and preserves inactive columns near their saved neighbors. Stale, foreign,
duplicate and reactivated historical captures fail validation. Library state is
derived separately; column moves preserve widths, while fixed-size measurements
change sizes without erasing flex, pinning or sorting facts. Reset affects only
active columns and cannot reactivate history. These pure operations own no browser
storage, grid instance or financial mutations.

## Canonical identity

`uuidSchema`, `isValidUuid` and `areValidUuids` validate canonical lowercase
UUIDs, including v7. `canonicalizeEntity` sorts object keys while preserving
nulls, empty fields, array order and multiplicity. Only explicitly selected
key-path arrays are omitted. Excluding `account.balance` preserves its sibling
fields. Undefined, Date objects, unsafe/fractional numbers, sparse arrays and
non-JSON values fail; adapters must use the defined wire primitives first.

`hashEntity`/`EntityHasher.hash` returns a versioned SHA-256 value over the
canonical UTF-8 payload with a product/version domain prefix. The known-answer
test independently fixes the bytes and digest. Depth and per-array bounds
prevent unbounded recursive input. This replaces permissive empty-field
removal and nested-parent exclusion; no old hash compatibility is promised
under the fresh-data contract. Bank identity still needs source scope,
multiplicity and canonical-content collision checks in phase 09.

### Archived payment page contracts

`historyTransactionsRequestSchema` pins budget/history IDs and exact history/scope
versions. `historyTransactionPageSchema` validates actual archived entities against
minimal history target metadata, current permission, canonical ascending cursors,
counts and the 100-row bound. `matchesHistoryTransactionPage` correlates every
request field. `advanceHistoryTransactionPage` and
`assembleHistoryTransactionPages` require complete stable traversal; there is no
implicit rebase or partial result. Protected/detached rows remain inspectable.
`advanceReadPageProgress` shares exact count/overflow/completion checks with the
existing budget-occurrence reader. Pure contracts authorize no database access.

### Manual payment receipt correlation

`matchesTransactionReceipt` binds existing create/update/delete contracts to exact
request/budget/flow/open schedule/position and safe next versions. Create/update
requires applied manual/open payments with null protected links. Creation retains
normalized fields and version one; update retains exact identity and supplied
fields; deletion requires the exact next-version tombstone. Zero creation and
metadata-only edits return no account entities. Positive creation requires one or
two accounts. Override account membership and unchanged update fields need original
durable context; the command-only matcher does not infer them from the parent flow.
Current balances and account versions remain authoritative server values. The data
adapter treats a mismatched reply as uncertain for exact retry.

### Durable manual payment intent

`transactionMutationIntentSchema` retains original effective source/destination
account IDs and the complete original payment for update/delete (null for create).
It requires exact original identity/version/target, incrementable versions,
manual/applied/open state and no protected links. The caller supplies actual pinned
occurrence context; the constructor validates and detaches it without authorizing
writes. `transactionIntentCommand` strips the baseline before the strict public RPC.

`matchesTransactionIntent` verifies original creation time and all unedited values
in addition to command receipt facts. Explicit zero, empty description and null are
preserved. Changed amounts require exactly the retained posting accounts; equal or
zero changes require none. No balance/version reconstruction is permitted. Original
context must survive a newer read or deletion during exact recovery; shared owner
and journal adoption remain the next dependency.

### Shared transaction ownership and committed presentation

The occurrence write union accepts customization, resolution and manual-payment
intents/results. Transaction commands use their original-context matcher and the
same parent-flow overlap policy. The shared owner persists the original intent,
strips its baseline for the public transaction capability and preserves exact
recovery under the existing journal keys. Missing capability remains unavailable.

Pending transaction status requires the original open target, effective posting
accounts and exact original payment for update/delete. It does not create payment
rows or balances. Actual committed transactions use versioned upserts and per-kind
tombstones, preserving unrelated entity kinds sharing an ID. Newer complete reads
acknowledge receipts without replacing original uncertain commands. See
[ownership evidence](../plans/migration/evidence/06.4-transaction-ownership.md).

### Pinned transaction form helpers

`transactionFormBaseline` retains the validated original occurrence, selected
actual open payments, category and effective posting accounts. It detaches/freezes
these values and refuses missing or invalid posting references. Protected payments
remain inspectable. `transactionFormEditable` requires an open applied manual row,
no protected links and an incrementable version; it does not authorize a write.

`initialTransactionForm` accepts explicit prefill or a complete payment and uses
shared currency formatting. `transactionFormInput` requires a date-only value,
positive safe minor-unit amount and valid description. Entered text is normalized;
update builders must preserve original fields the user did not edit.
`pendingTransactionForm` distinguishes blank new, invalid and valid open work;
`transactionFormDirty` keeps untouched prefill clean. Persistence and exactly-once
header Save remain responsibilities of the next atomic command and retained UI.
See [form evidence](../plans/migration/evidence/06.4-transaction-form.md).

### Atomic occurrence Save contracts

`occurrenceSaveCommandSchema` declares one original occurrence/flow version,
a nullable field update/reset and explicit create/update/delete payment
operations. Stable operation IDs correlate actual creations without fabricating
persisted IDs. Strict existing field schemas are reused; empty/repeated work is
refused without imposing a commercial item quota.

`occurrenceSaveResultSchema` retains actual changed entities, per-kind deletion
versions and unique creation mappings. It bounds posting membership to four
possible old/new accounts, requires one parent and at most one change transition,
and rejects protected or detached payment upserts. Every version-one payment
requires a creation mapping. Command correlation and durable original context
follow; this schema alone does not verify those relationships. Shared migration
0149 applies final net account effects and the whole Save atomically. See
[protocol and SQL evidence](../plans/migration/evidence/06.4-occurrence-save.md).

### Combined Save receipt correlation

`matchesOccurrenceSaveReceipt` binds the strict combined receipt to its exact
request, open target, operation mappings, requested fields and next versions.
Actual create IDs cannot reuse explicitly edited/deleted original IDs. Multiple
creation/deletion order is irrelevant; missing, extra or mismatched transitions
are refused. `matchesTransactionPayment` shares parsed payment field checks while
single-transaction receipt matching retains its separate account rules.

The adapter preserves uncertainty for malformed/mismatched replies and dispatched
writes retired by sign-out. Original unchanged fields and exact net account
membership remain responsibilities of the next durable combined intent. Neither
matcher manufactures balances or persisted rows. See
[receipt evidence](../plans/migration/evidence/06.4-occurrence-save-receipts.md).

### Durable combined Save intent

`occurrenceSaveIntentSchema` retains the full original flow, nullable customization,
selected actual payments and original account/category references. It binds exact
original target/version context and direct-edit eligibility. Protected rows remain
available for inspection but refuse posting-context movement. Original context must
come from a complete pinned read; validation cannot establish database completeness
or current authority. `occurrenceSaveIntentCommand` strips this context before RPC.

`matchesOccurrenceSaveIntent` verifies original unchanged parent/customization and
payment values, exact reset identity and nonzero final account membership. It reuses
`matchesTransactionOriginal` and occurrence override checks. Exact BigInt sums permit
net-zero effects and repair from oversized original aggregates without intermediate
precision loss. Account balances and versions remain actual SQL values. Explicit
inheritance/null clearing and untouched null/empty/whitespace values stay distinct.
See [original-intent evidence](../plans/migration/evidence/06.4-occurrence-save-intent.md).

### Shared combined Save ownership

The occurrence write union accepts combined intent/results through the original
matcher. The existing financial owner and v1 journal preserve exact original
context, strip it for public dispatch and serialize overlap with all older command
families on the parent flow. Optional budget/session forwarding refuses unavailable
capability explicitly.

Pending combined status binds original parent/customization, all selected payments
independent of order, account identities and category identities/types. It does not
predict balances or fabricate rows. Canonical receipt comparison includes multiple
per-kind tombstones and creation mappings. Existing presentation applies actual
versioned upserts/deletions; only complete reads replace editor baselines. See
[shared-owner evidence](../plans/migration/evidence/06.4-occurrence-save-ownership.md).
