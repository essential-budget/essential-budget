# Account timezone mutation

Timezone is an account setting owned by bootstrap. The date-format preference is
separately scoped to the current device. The portable `timezoneCommandSchema`
accepts only `timezone.set`, a request UUID, the expected settings version and a
retained timezone choice. It accepts no caller-supplied user or budget identity.

The twelve retained choices are UTC, America/New_York, America/Chicago,
America/Denver, America/Phoenix, America/Los_Angeles, America/Anchorage,
Pacific/Honolulu, Europe/London, Europe/Paris, Asia/Tokyo and Australia/Sydney.
Existing imported timezone values remain readable through the general bootstrap
schema and are never silently rewritten. The new command and SQL use the same
selection domain; arbitrary offset strings and unsupported names are refused.

## Transaction and receipt

Hosted migration 0171 exposes `fn_timezone_mutate` to authenticated callers only,
with a hardened definer search path. The existing identity lock serializes it with
identity/membership changes. Current Auth and instance membership are checked before
receipt replay. The settings row is locked and its version checked in the same
transaction as the update. Only timezone, version and update timestamp change.
Financial entities, date-only schedules, appearance and other personal fields stay
unchanged. Direct authenticated settings DML remains unavailable.

A changed choice increments the settings version and personal revision, emits the
existing settings invalidation/change delivery, and records a receipt atomically.
A no-op preserves established versions and cursors; an imported zero cursor gets a
real positive invalidation cursor. Version/cursor overflow rolls back the entire
operation. Competing changes with the same expected version cannot both commit.
The version covers the whole settings row, so another personal-setting change may
require a current bootstrap and explicit conflict review.

The receipt includes request ID, actual user ID, selected timezone, settings
version and personal revision. The platform validates actor/request/choice and a
same-or-next committed version before confirming success. A dispatched malformed
or mismatched receipt is an uncertain outcome. Exact request replay returns its
original receipt even after later changes; changed payloads or command reuse with
the same request ID fail. An old replay must not overwrite newer bootstrap state.

## Bootstrap and recovery

Hosted bootstrap supplies `settingsVersion` alongside timezone. Older payloads may
omit the version; parsing never invents one. The native protocol remains explicitly
unavailable for this new command until its deferred implementation. Shared SQL
schema and backup content version do not change.

Personal export already captures the account timezone. A current SQL regression
sets it through the new command, captures recovery data, changes the live timezone,
and verifies that the captured value stays immutable. Existing capture/adoption
checks remain in the SQL gate. This dependency adds no settings control or durable
pending-request owner. Those follow next with scoped journal recovery, committed
bootstrap refresh, explicit conflict/retry and retained English/Spanish UI.
