# Scoped device preference reset

Phase 06.5 exposes **Clear Local Data** with a precise **Reset device preferences**
action. It resets one profile's display preferences on the current device. It is
not an account deletion, backup deletion, or storage reclamation operation.

## Ownership and defaults

`packages/core/src/localization.ts` defines `devicePreferenceDefaults`. A supplied
seed must satisfy the complete strict preferences schema. The result retains only
its language, regional format and appearance, without mutating the seed. Only an
absent seed uses the existing browser-language defaults; malformed supplied seeds
are rejected.

`BrowserApplication` supplies the current validated account-bootstrap defaults.
The guest scope uses browser-language defaults and device appearance. Account,
instance, generation or default changes replace the locale owner. A timezone-only
view preserves that owner and its methods.

`LocaleSession.reset` calls the same scoped `save` method used by other preference
controls. The platform's existing `PreferenceStore` validates the complete value
and atomically replaces its single `preferences:v1:` record. There is no second
storage implementation or enumeration/deletion of storage keys.

The reset removes explicit text scale, date style, budget destination, grid
layouts, Planner/chart preferences, Planner header style and event-count choices.
Their normal defaults then apply. Language, regional format and appearance return
to the scope's defaults. Account timezone and financial dates/amounts stay intact.

## Confirmation and failure

`DevicePreferencesResetCard` uses `StandardModalLayout` and the shared request API.
The translated confirmation names the reset scope and preserved data. Cancel and
Escape leave the record unchanged. Successful dismissal returns native trigger
focus. The request explicitly permits offline execution, forwards its managed
abort signal and presents the existing translated preference-save error on failure.

The shared save method serializes changes, rejects concurrent or retired work,
checks cancellation before persistence, and publishes preferences after persistence.
A failed write restores the previously committed language and preference value.
The same confirmation remains available for an explicit retry. The shared modal's
existing deadline and teardown rules apply; raw storage errors are never displayed.

Changes apply in place. Reset does not reload the document or retire unrelated
session owners. Other profile records, authentication, connection records,
uncertain mutation and restore journals, recovery identities, encrypted backups,
archive staging and offline application files remain untouched. No capacity
reclamation is promised.

## Recovery and later settings

Personal export captures the effective reset defaults through the existing device
preference capture contract. Restoring those preferences requires the separate
explicit device-adoption choice. Account-setting adoption remains independent.
Existing encrypted copies retain their previously captured preferences.

The Settings contents list and cards share this order: Accessibility where
available, Theme, Timezone, Notifications, Date Format, Interface language,
Privacy & Blocking, Linked Accounts, Support & Feedback, Clear Local Data.
Notifications and reviewed problem reporting belong to phase 12, blocking/sharing
to phase 07, and bank connections to phase 09. Their cards show translated
unavailability and disabled actions until those capabilities exist. They do not
pretend that remote lists are empty. Public community-price settings and commercial
quota controls remain removed under the product contract.

The legacy support messaging route is replaced by the planned user-reviewed issue
flow. No message, issue or remote support request is submitted by these cards.
Retained card geometry and typography are verified against adapted read-only
reference fixtures; localization, unavailable states and scoped-reset wording are
explicit adaptations.
