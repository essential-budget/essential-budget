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
checks remain in the SQL gate.

## Session and durable recovery

The browser session owns one timezone mutation session per connection generation,
instance and user. Its journal uses atomic per-request keys scoped by the hosted
project, instance and user. Strict command parsing, key/request correlation and a
bounded raw JSON size protect recovery. Changed reuse, malformed records and
storage failures remain visible; recovery never deletes unrecognized data.
Durable storage and an explicit hosted settings version are required before new
writes. Older bootstrap payloads and deferred native clients stay readable but do
not expose an unsupported write capability.

The owner persists the exact command before dispatch through the shared mutation
pipeline. Reentrant submissions share one in-flight promise. Uncertain requests
survive reload and session retirement; a read never retires them. Recovery discovers
other tabs' requests before admitting another save and immediately publishes newly
found pending entries. Multiple recovered intents retry individually without
rebasing their versions. Current scope checks reuse the shared session policy.

A correlated committed receipt retires only its own journal record. Cleanup failures
block replacement writes until recovery succeeds. The receipt does not become the
current timezone: bootstrap remains authoritative even when replay confirms an
older request after a later account change. A known version conflict retires its
failed request and refreshes the current account for explicit UI review.

Post-commit refresh failure stays separate from committed success. Replacement
writes remain blocked until an explicit read succeeds; the confirmed write is never
reissued because a read failed. A read already in flight before commit may require
one additional read to reach the receipt's version/revision floor. Repeated stale
results require explicit retry rather than an unbounded loop. Retirement clears
private in-memory state and listeners, preserving durable pending records.

## Settings and current-date presentation

The retained card follows Theme and stages the twelve translated choices in
StandardModalLayout through the shared request API. The current imported timezone
remains visible even when it is outside those choices; no replacement is implicit.
Both native control state and click admission prevent editing while a request,
journal recovery or required refresh remains unresolved. Retry uses the stored
request exactly. Conflict review keeps the chosen draft and explicitly adopts the
current settings version before a new save. Committed save feedback is distinct
from subsequent refresh failure. Dismissal returns focus to the mounted, enabled
native trigger; unmount cancels its scheduled focus work.

Browser locale ownership depends on the actual session scope and bootstrap
preference seed. An immutable view supplies the current account timezone without
recreating translations or device preferences for timezone-only changes. Settings
catalog readiness follows its translation instance, preserving open drafts during
those changes. Restore, header theme saves and balance feedback depend on their
stable scoped save, translation or preference methods, so a timezone-only view does
not restart or cancel them. Scope replacement still retires the previous private
session.

Mounted date pickers refresh today's bounds when the timezone changes, on visibility
changes and on the existing minute-scale clock convention. Entered dates stay intact.
Planner's current-day marker follows the account zone, including daylight-saving
boundaries; date-only schedules, amounts and balances retain their stored values.

Encrypted personal capture includes timezone in account settings. Recovery keeps
destination settings unless the user explicitly adopts saved account settings.
Device-preference adoption is a separate choice and cannot implicitly select the
account timezone.
