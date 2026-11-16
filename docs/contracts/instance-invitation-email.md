# Optional invitation email

Status: portable request, recovery, receipt and message contracts verified in Phase 07.1. Server
reservation, provider configuration/transport, browser recovery, mounted send UI and managed delivery
remain pending. Copied invitations remain usable without email, as required by product choice L13.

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
