# Onboarding and explicit sample creation

Status: sample creation, hosted welcome state, persisted completion and the
retained welcome UI are implemented. Scoped SQL/platform/unit and native browser
checks pass; final broad browser closeout is recorded in the
[welcome evidence](../plans/migration/evidence/06.1-welcome.md). Mixed-platform
onboarding and Phase 06 remain In progress.

`budget.sample` uses the existing budget mutation boundary and durable request
journal. Its strict input is `requestId` plus `input` containing `name`, supported
`currency`, `language` (`en` or `es`) and a date-only `startDate`. The date is explicit
so uncertain retries cannot silently move schedules to a later day. The last
accepted anchor is `9999-12-01`, allowing an annual December example to remain
within the supported calendar. No identity, balances, category graph, appearance
identifier or derived amount is accepted from the caller.

Only an approved member with no accepted budget access can request a new sample.
Any existing view, edit or owner access makes that initial setup ineligible; this
is not a budget-count limit for ordinary creation. The eligibility check shares the
identity lock and transaction with creation. Exact request replay precedes that
check and still requires current ownership, allowing a lost response to recover
without creating another sample. Competing distinct requests cannot both create a
sample. The translated `sample_budget_exists` refusal directs the user to their
existing budget.

The server creates one checking account, the shared 44-category two-level chart,
30 flows and 31 schedules. It preserves weekly, monthly, last-day, biweekly and
annual examples, progress flags, 27 descriptions and 24 synthetic bank-match
labels. English and Spanish names and explanatory text are complete. All amounts
are synthetic whole currency units multiplied exactly by authoritative currency
precision into integer minor units. Supported zero-, two- and three-digit
currencies are exercised; a separate disposable catalog fixture checks the
four-digit precision boundary without adding an unsupported product currency.

The original public gallery is replaced by bundled defaults. The immutable server
template is version 1; its installed category chart must equal the shared portable
chart in both languages. New template versions require migrations, not edits to
committed migration history. Existing account/category/flow mutations enforce the
same financial and reference invariants used by manual entry.

Creation, owner access, ordering, selection, welcome completion, versions, events
and receipts commit together. The request returns the usual committed budget
receipt, replacing the retired route's count payload. The persisted graph's counts
and complete entity schemas are independently verified. A late flow failure,
personal revision overflow or settings version overflow rolls back the whole
change. Child events and the final personal invalidation remain inside that same
transaction. Replay does not advance selection or settings a second time.

Portable capture and recovery validation/projecting cover all 108 sample rows in
both languages using the existing exported entities. There are no new row types or
external image dependencies. No sample or other budget is created by bootstrap or
manual setup navigation. Local sample writes retain the mandatory recovery gate;
packaged desktop recovery and accepted local financial entry remain deferred.

## Persisted introduction and browser lifetime

Hosted bootstrap includes required `welcomeComplete`. The deferred local protocol
may omit it and normalizes to false. The hosted `onboarding.complete` command has
only a UUID request ID; its correlated receipt contains true `welcomeComplete`,
positive settings version and personal revision. Current Auth and membership are
checked before receipt replay. It changes no financial rows or budget selection.
Repeated completion preserves current settings/events, and late overflow rolls
back the entire change. An imported completed flag at revision zero receives one
initial invalidation so the receipt refers to a genuine committed cursor.

Welcome is decided once when the empty Budgets page mounts after centralized
hydration. First-time users see the introduction; returning users go directly to
choices. Close performs persisted Skip, and manual setup confirms completion
before opening ordinary budget creation. Only explicit sample confirmation creates
sample data. Existing budgets bypass welcome. The original toolbar Back action and
readable presentation are retained, with complete English/Spanish labels.

Settings invalidations refresh authoritative bootstrap and the collection without
replacing the mounted ready UI. Revoked or failed prerequisites remove its ready
capabilities; sign-out and group changes invalidate late work. Pending dismissal
blocks both overlay gestures and toolbar actions, so a queued Escape cannot become
an automatic retry. Uncertain samples retain exact journal commands through reload.
A successful sample refreshes prerequisites and selects its committed budget.
