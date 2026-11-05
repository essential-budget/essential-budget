# Onboarding and explicit sample creation

Status: the shared sample command and its SQL transaction are implemented. The
welcome UI, persisted skip action and bootstrap welcome-state field remain in
Phase 06.1. This contract does not mark onboarding or its browser journey complete.
See the [implementation evidence](../plans/migration/evidence/06.1-onboarding-sample.md).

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
