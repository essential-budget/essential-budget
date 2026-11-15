# Copied instance invitations

Status: the portable link contract is verified in 07.1. Issuance, revocation, single-use redemption,
Auth password setup, mounted join UI and hosted acceptance remain required. Existing named budget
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
