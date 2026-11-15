# Copied instance invitations

Status: the portable link and transactional issuance/revocation contracts are verified in 07.1.
Platform recovery, single-use redemption, Auth password setup, mounted join UI and hosted acceptance
remain required. Existing named budget
invitations are separate; a budget owner cannot administer unrelated instance identities.

## Transient link material

`hostedInvitationLinkSchema` requires protocol version 1, the existing strict public connection
metadata, an invitation UUID and a canonical 64-character lowercase hexadecimal token. The eventual
issuer must generate the token from 32 cryptographically random bytes; validation of its shape does
not establish entropy or authority. No password, email, requested role, client expiry or server key
belongs in this payload. Server state must establish current expiry, single use, revocation and scope.

`hostedInvitationLink` reuses `connectionLink` to validate the application origin, then places the
serialized payload only in `#join=`. `parseHostedInvitationLink` requires the root path, that exact
fragment marker, no URL credentials and no query material. Both reuse the existing HTTPS or literal
loopback development-origin policy. Public project reference/key validation remains unchanged.

Input strings are bounded at 8,192 characters and reject whitespace/control characters before URL
parsing; the parsed fragment is bounded at 4,096 characters. These are operational input limits, not
resource quotas. URI decoding, JSON and strict schemas validate untrusted material. Unicode group
labels round trip as data. Parsed values are detached from caller-owned inputs.

Creation and parsing failures expose only `DomainError("invalid_input")`, without retaining the
underlying URL/JSON/schema exception as a cause. Raw link/token material must never enter logs,
ordinary recovery journals or remembered connection metadata. The existing connection-only parser
and persisted-connection schema reject invitation payloads; callers must explicitly separate the
public connection from the transient capability.

This pure contract has no clock, network, storage, credential retrieval, account creation or grant
effect. The current mounted group flow still handles connection-only links. A later join owner must
clear incoming sensitive fragments before rendering, show the intended group/project and require
explicit consent. Possession of a link must never overwrite an existing account's credentials.

See [identity/bootstrap rules](identity-bootstrap.md), [budget invitations](budget-invitations.md) and
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-link.md).

## Transactional issuance and revocation

Hosted migration 0189 exposes `fn_instance_invitation_mutate(jsonb)` only to authenticated callers.
The existing identity serialization boundary checks the live session and instance membership. Current
instance administration is required before historical receipt lookup; budget ownership is insufficient.
No browser or service-role direct table write is introduced. The local schema remains 0188.

`instanceInvitationCommandSchema` accepts only issue request identity plus a canonical token digest,
or revoke request identity plus an invitation UUID and expected version. It rejects client-supplied
actor, instance, role, expiration, password and raw token fields. `instanceInvitationReceiptSchema`
requires explicit actor/instance identity, a positive personal revision and server lifecycle fields.
`matchesInstanceInvitationReceipt` binds those identities and the original request, command and revoke
ID/version. Issue receipts require initial version 1, member intent and exactly 604,800,000 milliseconds
between creation and expiry. Strict UTC instants and integer bounds apply.

Issuance creates existing `join-link` storage with no budget scope or recipient binding and a fixed
168-hour lifetime. This is a security lifetime, not an invitation-count quota. The database stores the
digest; its receipt contains neither digest nor raw token. Reusing a digest under a new request conflicts,
even when the link is terminal. Exact original retries return the same historical receipt without
creating a new row, extending expiry or restoring authority. A reused request with different input
fails. Numeric revoke versions normalize before fingerprinting.

Revocation accepts only a pending instance-scoped join link, including expired pending intent. Current
co-administrators may revoke it. Missing, budget-scoped and terminal rows are denied; stale versions and
safe-integer overflow fail explicitly. Accepted memberships remain intact. Audit roles stay null because
pending intent is being retired. Matching instance-invite history keeps read timestamps and recipient
responses; unacknowledged rows become actioned with incremented versions. Only pending deliveries are
skipped. Sent, uncertain, failed and previously skipped deliveries retain their actual outcomes.

The transaction emits existing personal invalidation for current active administrators and affected
history owners, deduplicating overlapping audiences. It returns the acting administrator's revision.
Any invitation, notice or revision failure rolls back all effects and the receipt together. Committed
receipts are historical confirmation, not proof of current permission or a currently usable link.

The command layer does not generate randomness, persist raw tokens, create Auth accounts or redeem
links. Platform recovery and the protected admission coordinator remain required. See
[executed command evidence](../plans/migration/evidence/07.1-instance-invitation-commands.md).
