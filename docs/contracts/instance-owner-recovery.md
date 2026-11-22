# Instance owner recovery

Status: the portable request, original intent, lookup result, issuance receipt, server provider
policy, hosted grant SQL and protected Management handler are implemented and locally verified.
Actual local Auth-service proof, portable state, durable originals, browser transport and grant
operation ownership, current lookup, selected browser-session composition and guided English/Spanish
controls are implemented. Scoped verification is recorded with each slice.
Synthetic provider tests do not establish an actual Management request or deployed recovery capability.
Hosted validation remains deferred.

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
SQL or an arbitrary outbound URL. The protected handler below now enforces these effect boundaries. Synthetic responses verify its
behavior; they do not substitute for actual provider or managed-deployment evidence.

## Protected request handler

`createInstanceOwnerRecoveryHandler` captures only the configured project, public key and bounded
timeout. Its Edge entry does not read deployment secret-key environment variables, and its strict
configuration rejects a supplied deployment secret. Every deliberate lookup, issue or original read
validates the selected project before dispatch, then reads canonical healthy project metadata and
revealed modern secret material through the fixed Management origin. No Management proof is cached.
The key returned by that operation alone authenticates the narrow service RPC. Incoming application
Authorization headers confer no Management authority.

The request body is bounded to 16 KiB, provider replies to 64 KiB and RPC replies to 16 KiB. One overall
deadline bounds the operation. Outbound reads refuse redirects, wrong final URLs and unexpected media
or malformed required fields; failed permissions, masked keys or invalid project identity prevent SQL.
Input/provider byte views are cleared after parsing, and cancellation releases response readers and
late response bodies. Public replies contain only strictly validated, exactly correlated results or
sanitized error codes, with no-store headers. Unknown and malformed effect exceptions cannot echo
credentials or provider diagnostics.

Issuance dispatches one structured RPC and makes no Auth password request. A lost, cancelled or
malformed write reply remains uncertain; the handler does not issue again automatically. A later
original read proves newly supplied Management authority, reconstructs the exact digest-only issue
intent and calls only the read RPC. Absence writes nothing. Read transport failures remain retryable
or cancelled rather than implying mutation uncertainty. A known historical receipt remains historical
and requires the separate temporary-code redemption flow before a password can change.

The hosted function is registered as `instance-owner-recovery` without gateway JWT enforcement so
recovery can start without an application session. Its own Management proof and service-only SQL
remain mandatory. Local registration, build and synthetic effect tests are not a public deployment.

## Hosted grant authority

Hosted migration `0200` extends the existing private reset grant with explicit `member` and `management`
authority kinds. Member grants retain their distinct administrator actor, ordinary-member target,
positive actor versions and credential generation. Managed grants require all actor fields to be null;
no application actor is invented. Each kind has its own strict intent validation and original uniqueness.
The shared digest uniqueness, one active grant per target, thirty-minute lifetime and state constraints
remain in force. Existing member receipt projection excludes managed grants.

Three service-only RPCs accept structured requests: `fn_instance_owner_recovery_lookup`,
`fn_instance_owner_recovery_issue` and `fn_instance_owner_recovery_read`. Lookup returns only an eligible
active administrator snapshot or a distinct nonselection status. It does not create identity, membership
or authority. Issuance acquires the shared identity lock, binds the current instance, checks current
administrator eligibility, canonical email uniqueness, selected versions and credential generation,
and writes the grant atomically. Supersession withdraws older active material. A generic personal-scope
invalidation advances the target's revision without attributing the action to an application actor.
No management token, fetched key, raw capability or password is accepted by these RPCs.

The exact managed original is retained privately by instance/request ID. Repeating an existing issue
or reading it returns its immutable receipt; changed intent is refused. The original read accepts the
digest-only issue command, reconstructed from the transient read request by the protected server. An
absent original returns null and writes nothing. Target retirement does not erase historical issuance
or renew authority. Ordinary authenticated administrator issuance/reads cannot access managed originals,
and all direct private table/helper access remains denied to application and service roles.

Both reservation and the final password transaction share one current-authority predicate. It requires
an active administrator target for managed grants and the unchanged current administrator/ordinary-member
relationship for member grants. Existing lifecycle and credential observers permanently retire grants;
restoring a prior role or value cannot reactivate them. The existing single-attempt reservation and atomic
password, credential generation, session retirement and historical outcome transaction remain one
implementation. Management issuance neither writes a password nor issues an application session.

## Durable selected-connection history

`instance-owner-recovery-state` defines strict immutable records scoped to project and remembered
connection. Every original retains its exact instance, request, target snapshot and digest; Management
authority does not require an invented application actor. Records reject Management credentials,
elevated keys, raw reset codes, passwords and extra authority fields. Receipts must match the exact
original. A later absence cannot erase an observed receipt, and changed intent or historical receipt
is an error. Selection construction checks the selected project and found target, but it never replaces
fresh server proof. Original-read construction takes newly supplied credentials; explicit server times
bound transient material display without asserting current grant usability.

The browser journal persists an original before accepting a historical receipt. It appends separately
addressed records rather than overwriting existing material, preserving conflicts between concurrent
tabs for explicit recovery failure. Histories group by instance/request within the connection and
require a matching original before exposing observations. Reads validate complete records, scope and
content address, with a 4,096-code-unit per-value bound. Captured Storage methods prevent later method
replacement from changing an existing journal. Storage failures remain sanitized and retryable through
an explicit operation. The journal itself performs no network or password operation and stores no
Management token or temporary code. Actual Chromium/WebKit controls verify reload and cross-tab behavior.

## Selected-project browser transport

`createHostedInstanceOwnerRecovery` captures the selected public connection and fetch operation.
Separate lookup, issue and original-read methods reject wrong commands or project identity before
credentials can leave their transient owner. Requests use only the public key header at the fixed
project Edge endpoint, with no application Authorization, cookies or referrer. The browser performs
no direct Management request and stores no credentials.

Each encoded request and response is bounded to 16 KiB, including JSON escape expansion. A fifteen-
second browser deadline combines caller, connection and cleanup signals. Replies require exact final
URL, no redirect, JSON media and no-store policy, followed by strict result parsing and correlation.
Null is valid only for an exact original read. An issuance dispatch callback can retire before fetch;
after possible dispatch, lost/cancelled/malformed replies remain uncertain and do not automatically
reissue. Reads and lookups retain retryable/cancelled errors. Cleanup cancels late bodies and releases
stalled readers without awaiting uncooperative producer cleanup. Private diagnostics are sanitized.
Actual Chromium/WebKit requests verify these browser boundaries against controlled responses, not a
live Management service. Fresh server proof remains required for every request.

## Scoped grant operation ownership

`createInstanceOwnerRecoverySession` owns issuance, historical reads, transient material and explicit
receipt storage repair for one selected connection view. It captures its scope and effects without
requiring an application actor. Selection and supplied credentials are validated and detached before
callbacks or asynchronous work. Generated capability material must satisfy the existing schema and
canonical digest. The exact credential-free original is saved before the shared mutation pipeline
can dispatch; only the transport callback marks possible issuance. Snapshots never contain Management
authority or raw reset material.

Restored originals remain read-only. A historical receipt or absent read cannot authorize another
issuance. Every deliberate original read takes newly supplied credentials, even when local receipt
storage needs repair. Validated unsaved receipts survive in memory, and `repairReceipt` retries only
journal writes. Reconciliation derives saved flags from records actually read, so removed Storage
entries become repairable without losing the historical receipt or sending another issuance.
Instance/request identity keeps separate histories distinct. Code display uses only view-owned
material within its original server interval; it does not assert current server authority.

Close invalidates the view epoch before aborting and clearing material. Disposal also retires parent
and event subscriptions. Cancelled dispatched writes remain uncertain; late results, concurrent
gestures and reentrant callbacks cannot revive a retired operation. Ordinary credential denial permits
newly supplied Management authority. The browser composition below supplies current lookup selection
and retires this owner when the selected connection/account changes, while allowing signed-out recovery.

## Current selection and browser lifetime

`createInstanceOwnerRecoveryLookupSession` owns a transient current-project selection. Each deliberate
lookup captures its own supplied credentials, validates command/project, supersedes older work and
matches the returned project/request/email before publishing. Found, missing, ambiguous and ineligible
results remain distinct. Invalid input clears the old selection. Public state contains no request or
Management credential; errors have strict sanitized shapes. A new lookup never reuses an earlier
credential's result, including a same-email retry. Caller, parent, close and disposal invalidate epochs
before aborting, including uncooperative reads/schedulers and reentrant notifications.

`createBrowserInstanceOwnerRecoveryView` composes this selection with grant operations and the real
journal. Issuance can use only its current ready eligible selection. A replacement lookup first clears
old transient grant material and pending work, without deleting durable history. Original reads and
receipt storage repair remain separate explicit operations. Closing clears both selection and private
material; final disposal removes subscriptions and prevents reentry.

The selected browser session exposes lazy `ownerRecovery()` access when mutation storage is available.
Stable signed-out identity is sufficient; no application credential is read or transmitted. Account
or session replacement, unknown/failed Auth inspection, sign-out, disconnect, selection replacement,
final disposal and failed cross-tab Auth storage inspection retire private views and pending work.
A stable refresh retains the view. Management history remains scoped to project/connection across Auth
identities, and a different remembered connection cannot see it. This history conveys no authority;
every network operation still requires newly supplied proof. A lost dispatched issuance remains an
exact original for read-only recovery, and late replies cannot repopulate a retired view.

## Guided owner controls

The selected group exposes `/owner-recovery` from its signed-out screen and stable-account menu.
Its route owner is acquired in an effect, keyed by connection and Auth identity, with a visible retry
when access cannot be acquired. Leaving the active route unmounts its private controls and closes the
view. The route is included in offline navigation; local history loads without issuing any request.

Lookup, grant confirmation and original-read forms use StandardModalLayout, semantic POST submission,
shared request cleanup and complete typed English/Spanish labels. The displayed project identifies
where Management proof will be sent. Credential input is local to the active form, supports paste
and deliberate visibility, and is cleared on dispatch/close; retirement unmounts it. Each operation
asks for newly supplied proof. Current found selection enables explicit confirmation of a new code;
missing, ambiguous and ineligible accounts cannot issue. A saved original after a failed issue prevents
form replay and directs the user to exact-original history checks.

History distinguishes an observed issuance receipt, absent result and uncertain operation. A receipt
never claims a current usable code or a completed password change. Original reads use fresh proof;
unsaved receipts have a separate storage-only action that needs none. Code display reuses the existing
shared modal, temporary-code encoding and redemption flow through a narrow material-access contract.
Only view-owned material in its original server interval can be shown. Password choice remains in the
existing reset route, followed by fresh sign-in. No second password implementation is introduced.

## Remaining effects and controls

The protected Management transport implements live proof for every lookup, issue and original read.
Database service privileges alone cannot establish how a remote caller obtained its key; the server
boundary owns that proof. Actual provider authentication remains deferred. The
[actual local Auth proof](../plans/migration/evidence/07.1-instance-owner-recovery-auth.md) verifies
managed-grant execution on schema 0200 with the pinned candidate runtime: no issuer application session,
unchanged historical issuance, nonce/replay rejection, atomic password/session outcomes, maintenance,
self-update ordering and original refusal. Thirteen controlled managed races pass. The known refresh
deadlock rolls back the reset and is followed by durable refusal; it is not a successful reset or a
deadlock fix. Actual Auth requests do not establish Management authentication or hosted deployment.

Reuse the existing single-dispatch reset handler, temporary code and redemption ownership. A temporary
reset code remains transient; the durable journal stores only exact digest intent and validated
historical outcomes. Guided translated controls clear private fields on dispatch, close and
retirement, recover uncertainty only through an exact original read, and require fresh sign-in after a
committed reset. No hosted or end-to-end owner-recovery pass is established by SQL fixture tests.
