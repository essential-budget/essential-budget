# Instance owner recovery

Status: the portable request, original intent, lookup result, issuance receipt and server provider
policy are implemented. The Management transport, service-only SQL, browser state and guided controls
remain dependent work. This contract does not establish a deployed recovery capability or a passing
Management-service request. Hosted validation remains deferred.

## Separate recovery authority

Owner recovery requires current Management authority for the selected hosted project and targets an
already active instance administrator. An application session, ordinary membership, budget ownership,
public project key or project metadata read cannot authorize it. Recovery creates no account, role or
membership. The existing [member reset](instance-member-recovery.md) remains a separate administrator
capability for ordinary members.

The transient credential shape contains the exact twenty-letter project reference and an unmodified,
bounded printable-ASCII management token. Shape validation never establishes authority. Every lookup,
issue and original read must prove the supplied credential afresh. Another authorized token for the
same project may recover an exact original on another computer without the prior application session
or email delivery. Ordinary use of a group does not depend on retaining this management credential.

## Portable protocol

`packages/core/src/instance-owner-recovery.ts` owns strict schemas and inferred immutable types.

| Operation                        | Request and result                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instance-owner-recovery.lookup` | Transient project/token, request ID and normalized email. The result binds project, instance, request and canonical email, with distinct `not-found`, `ambiguous`, `ineligible` or `found` status. A found result includes exact target ID, canonical email and safe positive user/membership versions. |
| `instance-owner-recovery.issue`  | Transient project/token plus the exact instance, request ID, selected target snapshot and capability digest. The durable intent excludes the management token. No client-supplied actor, role, active flag, expiry, credential generation, raw reset capability or password is accepted.                |
| `instance-owner-recovery.read`   | The same transient credential and exact original issuance fields. Reconstruction changes only the command back to the original issue operation. It cannot create or renew a grant.                                                                                                                      |

A lookup match is correlation only; service-only SQL must establish the target's current administrator
eligibility. A receipt binds the project, instance, original request and every target field. It contains
the reset ID, server issue/expiry instants and scope revision, with exactly thirty elapsed minutes
between issue and expiry. It contains no actor, management token, elevated project key, capability
digest, raw capability or password. Parsing returns detached immutable targets and sanitized domain
errors. A historical receipt proves neither present authority nor current grant usability.

## Provider policy and required effects

`packages/platform/src/server/instance-owner-recovery-policy.ts` constructs only fixed HTTPS GET
descriptors for the configured project's Management metadata and revealed API keys. The supplied
token appears only in a transient Authorization header. Project replies must contain the exact
canonical `ref` and `ACTIVE_HEALTHY` status; deprecated `id` and unrelated metadata are not trusted.
Key replies project only type and revealed material. The first secret-key entry must contain a valid
modern elevated key; absent, masked, legacy or public material is refused. The shared hosted-service
validator is reused without relaxing its existing bounds.

The current [project-read API](https://supabase.com/docs/reference/api/v1-get-project) requires project
read permission. The [revealed-key API](https://supabase.com/docs/reference/api/v1-get-project-api-keys)
uses `reveal=true` and requires API Keys Read plus API Key Secrets Read for scoped tokens. The
[token permissions](https://supabase.com/docs/guides/platform/personal-access-tokens) and
[API-key guidance](https://supabase.com/docs/guides/getting-started/api-keys) describe their distinct
authority. Provider documentation was reviewed on 2026-11-16.

Implementation inference: use the key actually revealed by that supplied token to authenticate the
narrow service-only recovery RPC. A metadata read or claimed token scope is insufficient; the deployed
service credential cannot substitute for this proof. The transport must reject redirects, bound
response bodies and deadlines, suppress private provider diagnostics, and keep all credentials out of
browser replies, persistent storage and logs. It must expose structured parameters, never arbitrary
SQL or an arbitrary outbound URL. These effect requirements remain pending until implemented and
tested; the pure request descriptor cannot enforce network behavior by itself.

## Dependent implementation

Extend the private reset grant with an explicit authority kind while preserving ordinary member
issuance, current identity checks, exact originals, supersession and expiry. A managed grant has no
invented application actor. Service-only issuance must validate the current instance and administrator
target, versions and credential generation in the same transaction as the write. Ordinary application
issuance and reads must remain unable to access managed grants. Permanent retirement must survive
identity revoke/restore cycles, and historical receipts must remain readable without restoring access.

Reuse the existing single-dispatch reset handler, attempt state and atomic password/session fence.
Do not add a second password-writing implementation. A temporary reset code remains transient; the
durable journal stores only exact digest intent and validated historical outcomes. Guided translated
controls will clear private fields on dispatch, close and retirement, recover uncertainty only through
an exact original read, and require fresh sign-in after a committed reset.
