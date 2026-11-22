# Optional invitation email

Status: portable contracts, atomic hosted reservation/result recovery and configured SMTP/Resend Edge
orchestration, browser recovery and administrator composition are locally verified in Phase 07.1.
Mounted English/Spanish send consent and original-result recovery are also locally verified.
Guided English/Spanish email configuration is locally verified; managed delivery remains pending. Copied invitations remain usable without email.

The [guided configuration contracts](instance-email-configuration.md) now define shared provider
validation, versioned administration choices and credential-free original recovery. Protected SQL, saved-settings runtime selection, the client boundary and scoped configuration ownership are verified locally; mounted configuration controls are also locally verified.

## Request and recovery

The strict `instance-invitation.email` request carries one recipient, language, request ID, invitation
ID, expected invitation version and transient raw token. It cannot select authority, sender, provider,
credentials, message content or link origin. Recipient normalization follows hosted identity email
conventions. Malformed input returns sanitized errors without causes or capability material.

`instanceInvitationEmailIntent` records the same exact intent with only the token digest. The platform
must compute that digest; the public request cannot provide one. Durable records never contain a raw
link or token. The protected reservation revalidates a live session, current administrator,
active issuer, token digest and current invitation lifecycle/version atomically with recording the
attempt. This core contract performs no authorization or side effects by itself.

Receipt correlation binds actor, instance, original request, invitation, expected version, recipient
and language. An `attempting` result has no completion timestamp. `accepted`, `rejected` and `unknown`
require a timestamp at or after the attempt. Provider acceptance does not mean inbox delivery, current
link validity or membership. Unknown delivery must remain distinguishable from rejection. Recovery
must inspect the original attempt rather than silently repeating an irreversible send.

## Message and provider boundary

The server supplies trusted connection metadata and application origin. A validated current row must
match the exact invitation/version and still be pending at the explicit clock. The existing link
builder puts capability material only in the fragment. Shared DateUtils formats expiry in UTC and
typed English/Spanish catalogs supply the complete message. The subject is fixed; group names cannot
contain control/direction characters. Plain text avoids HTML injection. The message grants no budget
access and asks the recipient to review the group before choosing how to join.

The runtime blocks outbound SMTP ports 25 and 587; configured SMTP therefore needs a supported
encrypted submission endpoint. See [Supabase runtime limits](https://supabase.com/docs/guides/functions/limits).
Resend accepts a plain-text message through its [send endpoint](https://resend.com/docs/api-reference/emails/send-email),
but its [idempotency window](https://resend.com/docs/dashboard/emails/idempotency-keys) is 24 hours.
Application recovery must not assume indefinite provider deduplication. Provider credentials belong
only in protected server configuration. Configured adapters are described below; no real email is used by local verification.

See [executed contract evidence](../plans/migration/evidence/07.1-instance-invitation-email-contract.md)
and the [existing copied invitation contract](instance-invitations.md).

## Atomic reservation and original outcome

Hosted migration 0193 adds the private `instance_invitation_emails` record and three public RPCs with
separate execution privileges. `fn_instance_invitation_email_reserve` and
`fn_instance_invitation_email_finish` are service-only; `fn_instance_invitation_email_read` accepts
only authenticated callers and derives the initiating actor from current claims. Private helpers and
the table grant no direct access to anonymous, authenticated or service roles.

The reserve service receives digest-only intent and authority from the gateway-authenticated self
read. It holds the existing identity fence and locks the matching Auth session row against deletion
or deadline changes through commit. Current active identity, live session, instance and administrator
membership are rechecked. A fresh attempt also requires the existing token digest, active issuer,
pending unexpired invitation and exact version. Permission and reservation share one transaction.
The private row preserves exact canonical intent and its fingerprint, actor/instance/request,
original attempt time, random attempt token and outcome; it contains no raw invitation capability.

Only a fresh committed reservation returns `dispatch: true`, the private attempt token and the current
invitation row. An exact replay returns `dispatch: false` and the original receipt without another
permit. A changed payload under the same request is rejected. Current authority still gates replay;
a replacement live session can inspect the original request without changing its intent. Both replay
and public recovery refuse an attempt retained under a different instance identity.

Finish binds the same actor, instance, request and private attempt token. It records accepted,
rejected or unknown once. Identical completion may repeat; changing a completed outcome is refused.
Recording an already-authorized external fact after role loss or invitation revocation grants no
new permission. Provider acceptance remains distinct from inbox delivery or membership.

An unfinished attempt reads as unknown after thirty seconds; that read neither rewrites the attempt
nor reissues its permit. Late completion can still establish the same original result. A lost reserve
response may therefore remain uncertain without any email having been sent. The mounted UI explains
uncertainty and requires a deliberate new delivery decision rather than silently retrying a provider.
Original-result recovery is private to the initiating current administrator and requires exact intent.
Terminal invitations do not erase historical send evidence.

The external provider call cannot share the database transaction. Reservation establishes authority
for one bounded attempt; concurrent revocation still prevents use of the link. The Edge handler
keeps the attempt token server-side, validates the current message, calls one configured provider
at most once, records its outcome and returns only the public receipt. These SQL functions perform no
network send, account creation, invitation consumption or membership/budget grant.

See [executed transaction evidence](../plans/migration/evidence/07.1-instance-invitation-email-attempt.md).

## Protected configured delivery

`instance-invitation-email` is an authenticated Edge endpoint. It accepts only the strict transient
request and obtains self identity through the authenticated database gateway. The service reserves
current authority, checks exact committed permit correlation and builds the message from trusted
configuration and current invitation state. An existing result returns immediately without sending.
After one provider attempt, a separate bounded completion records the original external fact even
if the browser disconnects. The response contains only a matching committed public receipt. Failed
or lost completion remains uncertain. Missing configuration answers browser preflight and then returns
a sanitized capability refusal; copied delivery is independent of this endpoint.

Protected `EB_INVITATION_EMAIL` JSON supplies `connectionId`, `groupName`, `appOrigin` and `provider`.
Public project reference/key are derived from the existing service environment. The origin must be
HTTPS and cannot carry credentials, path, query or fragment. `provider` is a strict object with
`provider: "resend"`, canonical `sender`, `apiKey` and optional bounded `timeoutMs`, or `provider: "smtp"`,
canonical `sender`, DNS `host`, supported `port`, `security: "tls" | "starttls"`, `username`, `password`
and optional bounded `timeoutMs`. Secrets are server-only; clients cannot supply these fields. This
is a deployment contract, not a completed nontechnical configuration flow. Default tests never load
hosted credentials. Implementation and tests do not authorize actual email delivery.

SMTP resolves once, refuses any nonpublic/special or noncanonical answer and pins the checked address
while preserving the original TLS hostname. Certificate checks and TLS 1.2 or newer are mandatory;
STARTTLS cannot fall back to plaintext. DNS, connection, protocol and whole-attempt waits are bounded,
and cancellation closes the actual active connection. One recipient, plain text, a fixed EHLO name,
disabled file/URL content access and disabled protocol logging constrain the maintained client.
See [SMTP configuration and TLS behavior](https://nodemailer.com/smtp).

Resend uses only `https://api.resend.com/emails`, rejects redirects and unexpected response origins,
and bounds JSON before interpreting structured outcomes. The idempotency key scopes instance, actor
and request; application recovery does not depend on its retention. A positive provider ID confirms
acceptance. Known structured rejection is separate from malformed responses, conflicts, network loss
and ambiguous server failures, which remain unknown. SMTP requires the exact accepted recipient and
positive final response. Neither adapter retries or switches providers. No raw provider diagnostic,
credential, link or token is stored in attempt metadata or returned to the browser. See
[provider error categories](https://resend.com/docs/api-reference/errors).

See [executed provider and handler evidence](../plans/migration/evidence/07.1-instance-invitation-email-provider.md).

## Browser delivery and original recovery

The scoped transport captures project, connection, instance, user and Auth session. Credentials must
match that identity before either fixed destination is called. Sending uses the protected email Edge
endpoint with transient raw material; checking uses only `fn_instance_invitation_email_read` with
strict digest intent. Both use bounded, uncached requests with redirects refused and exact public
receipt correlation. Original reads cannot dispatch provider mail. An absent result is distinct from
known rejection and never authorizes an automatic resend.

The browser journal stores one immutable original per project/instance/actor/request and appends
public observations under separate keys. An older tab cannot erase a confirmed result with an earlier
attempting or unknown observation. Unknown may later resolve to the same original committed fact;
contradictory known outcomes fail closed. Neither storage nor public snapshots contain raw link/token
material, private attempt tokens or provider credentials. Saved receipts are recovery observations,
not authorization: authoritative reads and sends still require current SQL permission.

The view owner writes original intent before the shared mutation pipeline dispatches. Known success
survives a local receipt-save failure, and persistence can retry without another send. Reload and
explicit original checks read saved intent; they never recreate raw material or call the send endpoint.
Close aborts transient work and clears visible state while retaining durable originals. Permanent
retirement closes admission before notifying observers, preventing reentrant work or late outcomes
from restoring recipient state. Authority loss retires the capability and notifies its containing
session. The production administrator capability now owns both lifetimes; translated mounted controls now use that capability.

See [executed browser recovery evidence](../plans/migration/evidence/07.1-instance-invitation-email-browser.md).

## Current administrator composition

The production browser session supplies the selected connection, captured Auth session and credential
owner, fixed fetch effect and clock to its administrator invitation capability. The email owner shares
that capability's child lifetime. Current administrator loss retires administration while preserving
ordinary group membership and budgets; identity or membership loss retires all private capabilities.
Route close clears both views and transient invitation material while retaining durable originals.

The strict browser choice contains only issuance request ID, delivery request ID, recipient and
language. At explicit send time, the existing invitation owner validates its currently retained issue
material against the current row and expiry. The matching committed issue supplies invitation version.
Callers cannot inject raw tokens, invitation IDs/versions, actors or provider settings through this
choice. A lost or retired raw token cannot be recreated by selecting historical recovery. Captured
configuration and effects cannot be replaced by changing caller-owned objects after construction.

The optional email facet exposes snapshots, subscription, saved recovery, explicit send and original
read. Missing email configuration does not disable copying. Mounted bilingual consent, display states
and actual PWA email journeys are locally verified. See
[executed composition evidence](../plans/migration/evidence/07.1-instance-invitation-email-composition.md).

## Mounted send consent and original recovery

A currently usable issued invitation with retained material offers Send invitation email. The shared
modal requires one valid recipient and English/Spanish email language before explicit confirmation.
It preserves an oversized pasted address and disables sending instead of silently truncating it into
a different address. Validation remains in the shared strict schema; the UI reports translated errors.
The form closes when its source invitation changes, expires or is revoked, and with route/session/role
retirement. The shared modal deadline accommodates the existing bounded send transport.

Invitation emails shows sending/checking, attempting, accepted, rejected, unknown and absent-original
states separately. Check original result never creates another delivery request. A known receipt whose
local save failed remains visible and can retry persistence without another provider call. A reloaded
page can inspect saved originals without retaining or recreating the raw link. Another send is a separate
explicit decision using current retained material and a new request ID; no recovery action resends.

Actual Chromium/WebKit tests use real disposable SQL and the protected handler with synthetic Auth and
provider effects. They do not establish managed gateway behavior or actual inbox delivery. See
[executed UI evidence](../plans/migration/evidence/07.1-instance-invitation-email-ui.md).
