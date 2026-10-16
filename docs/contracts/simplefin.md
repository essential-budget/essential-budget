# SimpleFIN contract

Checked 2026-10-16. G5 covers L11 and the phase 09 adapter; no personal bank
connection or import has been implemented. The protocol and current endpoint
observations disagree in ways that must remain explicit.

## Version and service evidence

The [official protocol](https://www.simplefin.org/protocol.html) describes a
version 2 draft dated 2026-03-19. Version 2 adds `connections`, account
`conn_id` and structured `errlist`; version 1's `errors` and organization
shape are older contracts. `/info` advertises version prefixes, and an
`accounts` request can select a version explicitly. Draft documentation alone
does not establish deployed support.

The production `/simplefin/info` endpoint returned HTTP 302 to the beta site's
root during the public probe. Redirects were refused before a claim or
credential-bearing request. A separate explicit beta-demo probe obtained
`versions: ["1.0"]`, claimed its official demo token, and read three synthetic
accounts with version 1. That response had legacy `errors`, no `connections`
or `errlist`, and no account `conn_id`. No version 2 or production-account
success is claimed. D093 tracks the discrepancy; the [slice evidence](../plans/migration/evidence/00.5-external-capabilities.md)
preserves commands and boundaries.

Phase 09 must verify the intended version 2 connection/error contract against
the production service. Unsupported or inconsistent versions yield a service
error, never silent parsing with another version. The version 1 demo is
diagnostic evidence, not authorization to substitute that schema or the beta
service for the approved integration. If production requires a compatibility
adapter, record its identity mapping and obtain direction before changing the
contract. Recheck the production endpoint before enabling real connections.

## Claim, identity and data

A setup token encodes a one-use claim URL. POSTing it returns an Access URL
containing Basic credentials. Claim failure 403 requires a new token and may
indicate prior use. `/accounts` reports 402 for payment requirements and 403
for authentication/revocation. Account amounts and balances are decimal
strings; timestamps are Unix seconds; transaction identity is scoped to its
account. Version 2 account identity is scoped to a connection. Pending
transactions can have `posted: 0`; absent `pending` means false. The requested
date range includes its start and excludes its end.
[Protocol fields and endpoints](https://www.simplefin.org/protocol.html).

The new implementation namespaces source identities by the user's connection,
selected protocol version, institution/connection and account. A transition
between versions requires an explicit mapping, preventing duplicate history
or merging two logins at the same institution. Preserve source IDs and source
decimals until validated conversion through the shared currency utilities.
Reject unsupported/custom currencies and budget currency mismatches without
fetching a custom-currency URL. Missing transactions never mean an empty bank
history; partial errors never delete existing data. Treat source labels as text.

## Destination and secret policy

Validate canonical HTTPS URLs before any claim or authenticated request.
Use an explicit reviewed Bridge hostname set, port 443 and expected paths;
reject lookalike suffixes, IP literals, credentials in claim URLs, fragments,
unexpected query fields and ambiguous encodings. Validate resolved addresses
at the native/server connection boundary to prevent private-address or DNS
rebinding requests. Never accept an arbitrary host just because it came from
a pasted Base64 token or claim response.

Extract Access URL credentials into the acting person's Vault/native keychain
entry. The stored nonsecret endpoint omits userinfo. Send Basic authentication
only to that approved origin; reject all redirects, including same-origin
redirects, until an explicit reviewed contract allows them. Do not log tokens,
Access URLs, Basic headers, account data or raw provider errors. A successful
claim with a lost response is uncertain: do not repeatedly consume the token.
No financial request is made from a browser.

## Request budget and schedules

The [Bridge developer guide](https://beta-bridge.simplefin.org/info/developers)
documents at most 24 expected requests per day, replenishment over time,
separate all-account and individual-account quotas, windows up to 90 days,
institution-dependent available history, staggered scheduling and approximately
five-day overlap. Repeated excess can disable a token. These limits do not
authorize multiplying parallel account requests to evade the overall budget.

The product uses a shared durable connection-level budget across scheduled,
manual, backfill and retry work. Start with a few jittered syncs daily and
reserve allowance before dispatch under the job lease/transaction contract.
Record attempted requests even when their outcome is unknown. Honor explicit
throttling and surface stale/reconnect/payment states. Backfill bounded windows,
overlap recent data, and deduplicate through canonical transaction identity.
Protocol errors and successful subsets remain distinguishable.

## Required phase 09 fixtures

Test version 2 and rejection of incompatible version 1 payloads; malformed/used tokens; cross-origin,
private-address and redirect refusal; exact decimal conversion; repeated and
overlapping imports; identical transactions with distinct IDs; pending-to-posted
changes; two bank logins; missing/partial account data; 402/403/429; durable
budget exhaustion and concurrent jobs; cancellation and revoked permissions.
Use synthetic fixtures. Authorized live verification remains separate from
default local tests and cannot use customer data or unapproved paid access.
