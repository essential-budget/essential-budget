# Optional invitation email

Status: portable contracts and atomic hosted reservation/result recovery are locally verified in
Phase 07.1. Provider configuration/transport, protected Edge orchestration, browser recovery, mounted
send UI and managed delivery remain pending. Copied invitations remain usable without email, as required by product choice L13.

## Request and recovery

The strict `instance-invitation.email` request carries one recipient, language, request ID, invitation
ID, expected invitation version and transient raw token. It cannot select authority, sender, provider,
credentials, message content or link origin. Recipient normalization follows hosted identity email
conventions. Malformed input returns sanitized errors without causes or capability material.

`instanceInvitationEmailIntent` records the same exact intent with only the token digest. The platform
must compute that digest; the public request cannot provide one. Durable records never contain a raw
link or token. The later protected reservation must revalidate a live session, current administrator,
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
only in protected server configuration. No new dependency or live provider call is introduced here.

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
response may therefore remain uncertain without any email having been sent. The later UI must explain
uncertainty and require a deliberate new delivery decision rather than silently retrying a provider.
Original-result recovery is private to the initiating current administrator and requires exact intent.
Terminal invitations do not erase historical send evidence.

The external provider call cannot share the database transaction. Reservation establishes authority
for one bounded attempt; concurrent revocation still prevents use of the link. The later Edge handler
must keep the attempt token server-side, validate the current message, call one configured provider
at most once, record its outcome and return only the public receipt. These SQL functions perform no
network send, account creation, invitation consumption or membership/budget grant.

See [executed transaction evidence](../plans/migration/evidence/07.1-instance-invitation-email-attempt.md).
