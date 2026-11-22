# Copied instance invitations

Status: portable links, transactional issuance/revocation, administrator discovery, scoped command
ownership, protected single-use admission and durable recovery are locally verified in 07.1. Browser
composition binds admission to current Auth and fresh membership reads. Mounted joining now provides
consent, account setup and recovery. Administrator history, issuance/revocation and transient copied
delivery are locally verified; optional email and managed Auth/deployment acceptance remain pending. Named budget invitations are separate;
a budget owner cannot administer unrelated instance identities.

## Transient link material

`hostedInvitationLinkSchema` requires protocol version 1, the existing strict public connection
metadata, an invitation UUID and a canonical 64-character lowercase hexadecimal token. The browser token
capability generates it from 32 cryptographically random bytes; validation of its shape alone does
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
effect. The mounted group flow clears incoming sensitive fragments before asynchronous startup,
shows the intended group/project and requires explicit consent. Possession of a link must never
overwrite an existing account's credentials.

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
links. Scoped platform recovery and the protected admission coordinator remain required. See
[executed command evidence](../plans/migration/evidence/07.1-instance-invitation-commands.md).

## Platform transport and original intent

`DataAdapter.mutateInstanceInvitation` exposes the named `instance-invitation.mutate` operation through
the existing authenticated hosted transport and fixed RPC mapping. Commands validate before dispatch;
receipts validate and correlate to the selected actor and instance before confirmation. A malformed,
private, wrong-instance or mismatched receipt after dispatch remains `transport_outcome_unknown` with
the original request ID. Timeout or lifetime cancellation after dispatch also retains uncertainty.
Pre-dispatch cancellation stays canceled. Existing timer, slot and abort cleanup remain in force.
Database refusals preserve their specific error codes. Local and deferred native-hosted paths refuse
this operation before credentials or IPC; this dependency adds no native runtime support.

`createBrowserInstanceInvitationJournal` captures a validated project/instance/user namespace. It
survives connection-generation changes and reloads while isolating other projects, instances, users
and recovery kinds. Issue entries retain only command/request identity and the digest; revoke entries
retain only command/request identity, invitation ID and expected version. Strict parsing refuses raw
tokens, passwords, authority fields and receipt contents. JSON/schema failures become generic errors
without the source or parser exception. Corrupt records stay available for explicit recovery review.
A 4,096-character bound applies per entry, without a total-record quota.

Exact duplicate persistence is idempotent. A changed body cannot replace existing intent under the
same request. Reads return detached commands and key identity must match the command. Removal requires
an explicit valid request ID. Storage failures propagate without deleting original intent. The journal
performs no automatic retry, account grant, raw-token reconstruction or token replacement.

Actual SQL/adapter/journal verification confirms lost issue and revoke receipts across reloads,
wrong-instance response rejection and current role/membership/session/soft-delete refusal. A later
revocation does not prevent a current administrator from retrieving the original historical issue
receipt, and that replay does not restore the link. A confirmed historical result must be presented
separately from current usability. Scoped command ownership now integrates current-state discovery;
mounted management and protected admission remain required.
See [executed platform evidence](../plans/migration/evidence/07.1-instance-invitation-platform.md).

## Token generation and digest protocol

`instanceInvitationTokenSchema` owns the canonical lowercase 64-character hexadecimal shape and is
reused by copied-link validation. `instanceInvitationTokenMaterialSchema` validates only the strict
transient `{ token, tokenDigest }` shape. It does not establish entropy, authority or correspondence
between arbitrary externally supplied fields. Material belongs only in the active owner, never in
remembered connections, durable command journals, logs or receipts.

`instanceInvitationTokenDigest` validates the token and calculates lowercase hexadecimal SHA-256 of
exactly its UTF-8 text. Protocol version 1 includes no prefix, JSON encoding, newline, normalization
or hex decoding. Fixed independent vectors define this boundary for issuance and eventual redemption.
The existing cryptographic dependency supplies SHA-256 and hex encoding; there is no new library or
custom primitive. Invalid input returns a generic error with no source or cause. The helper clears
its own temporary UTF-8 bytes after hashing.

`createBrowserInstanceInvitationTokens` captures the browser CSPRNG method with its receiver and
returns a synchronous `generate(signal)` capability. Each explicit call requests one fresh 32-byte
buffer, formats the token and computes its digest. Pre-canceled work performs no random operation.
Reentrant cancellation or provider failure returns only canceled/unavailable status and clears the
owned random buffer. Success also clears that buffer before returning detached transient strings.
Missing randomness fails closed; no fallback or automatic generation/reissue is added. The factory
retains no token state between calls and performs no network, account or storage operation.

Clearing owned buffers does not guarantee erasure of immutable JavaScript strings or runtime/provider
internal copies. The future scoped owner must drop transient material when its lifetime ends. The
existing command journal still accepts only the digest/request identity for issuance. Actual SQL
composition verifies generated digest storage and copied-link round trip without raw-token content
in invitation rows, mutation receipts or that journal. This proves no redemption or mounted join.
See [executed token evidence](../plans/migration/evidence/07.1-instance-invitation-token.md).

## Current administrator lifecycle reader

Hosted migration 0190 exposes `fn_instance_invitations_read(jsonb)` only to authenticated callers.
It requires an active Auth session, instance membership and instance administration before validating
or revealing cursor/revision state. Budget ownership is insufficient. The hardened definer uses a
fixed search path and explicit safe fields, with no new direct table read or write grant. Local
schema remains 0188; no persisted column or backup-content format changes.

The strict request contains only `after` and `expectedScopeRevision`. Initial reads may omit a
revision by using null; continuation requires the observed revision. Cursors bind exact canonical UTC
milliseconds and a current instance join-link row ID. Missing, changed, budget-scoped and named
cursors are denied. Revision changes conflict before stale cursor lookup. Responses bind the current
actor and instance, personal revision, original cursor, total count and next cursor.

Each page contains at most 100 rows in descending creation-time and ascending ID order. Safe rows
contain only ID, creator ID, creation/expiry timestamps, accepted/revoked/declined timestamps and
version. Token, digest, email, recipient authority and arbitrary metadata are excluded. Expired and
terminal rows remain visible; wall-clock expiry does not silently change membership of a page.
There is no total retained-invitation quota. Portable schemas reject malformed/expanded responses,
contradictory terminal states, unsafe values, duplicates and incorrect ordering. The matcher binds
actor/instance/request; the existing exact progress helper detects changed totals and incomplete
terminal traversal. Parsed rows are detached from caller input.

The stable function reads authorization, revision, count and lifecycle in one statement snapshot.
A concurrent mutation can leave a response describing the earlier snapshot; future RPC requests must
recheck current authority. An explicitly repeatable-read transaction retains its established snapshot.
This is not a guarantee to revoke already returned data. Issue/revoke commands invalidate current
administrator personal revisions atomically. Future admission/lifecycle commands must preserve that
fanout. Issuer role changes do not turn these raw stored rows into proof of usable invitations; final
admission must independently check current issuer authority, expiry, revocation, scope and single use.

Hosted transport, scoped immutable state, command recovery reconciliation and browser composition are
verified. Protected admission and mounted management remain the next integration work. No account or membership grant is performed here. See
[executed reader evidence](../plans/migration/evidence/07.1-instance-invitations-read.md).

## Hosted read transport and scoped current state

`DataAdapter.readInstanceInvitations` exposes `instance-invitations.read` through the existing hosted
transport and fixed reader RPC. Strict input validates before admission; response identity must match
the captured actor and instance, original cursor and requested revision. Malformed, private or foreign
responses are retryable read failures, never successful empty history. Existing bounded timeout,
request slots, cancellation and cleanup remain in force. Local and deferred native-hosted paths
refuse before credentials, call IDs or IPC. No native reader support is claimed.

`assembleInstanceInvitationsPages` validates and freezes detached lifecycle rows/cursors, preserves one
actor/instance/revision and applies exact progress to each page. It refuses mixed or incomplete
traversal, extra pages after completion and repeated IDs even at different timestamps. The resulting
partial or complete snapshot exposes safe lifecycle only, with the continuation needed for the next
explicit request. It never derives current link usability from a receipt or stored timestamp alone.

`createInstanceInvitationsSession` captures the session context, data method, optional read scheduler
and parent signal. Reads begin only on explicit refresh/load-more. Active reads coalesce; refresh
supersedes continuation and waits for cancellation cleanup before using the scheduler. Each successful
page raises a monotonic personal revision floor. Explicit higher floors withdraw older state; a lower
response fails with retry-later and never triggers an automatic retry loop. Close/invalidation retains
the floor for that lifetime. New instance/user lifetimes receive new owners.

Failures clear all accumulated private pages; denied, unauthenticated and membership-required results
remain distinguishable from read errors. Close withdraws state and permits later explicit refresh.
Disposal or parent retirement permanently cancels reads, drops pages and removes listeners. Reentrant
callbacks cannot publish or return a retired success. Reply objects remain detached and immutable
when callers change their original objects. No token, credential or durable command intent is added
here. Browser composition must route personal invalidations and observed authority/context loss to
the owner; this unmounted dependency does not claim automatic live synchronization.

Actual SQL/adapter/owner tests traverse 220 rows, reject stale continuation after committed revocation,
respect higher revision floors, withdraw on role/membership/session/soft-delete loss and reject a
wrong-instance envelope. See [executed evidence](../plans/migration/evidence/07.1-instance-invitations-platform.md).

## Scoped issue and revoke ownership

`createInstanceInvitationSession` captures the hosted context, parent lifetime and data, journal and
token methods. It owns the current paginated reader and shared mutation pipeline. New commands require
a ready authorized read; new revocation also requires the observed pending row and exact version.
The server remains authoritative. A local owner is refused before effect admission.

A new issue reserves preparation before the token capability runs, validates both strict material and
exact digest correspondence, and persists original digest intent before dispatch. Repeated IDs cannot
generate new material, including originals discovered by a later journal read. Recovery validates all
originals before merging; corrupt or changed records remain stored with a generic recovery error.
Storage failure may occur after persistence: the prepared original remains available for explicit
retry, which persists the same body and never generates another token. Original revoke ID/version
intent is equally fixed. One active write is admitted; unresolved same-row revocations cannot overlap.

Observable snapshots are frozen and omit both raw tokens and digests. Pure helpers expose only safe
intent, compare exact original bodies and classify an issued receipt against an explicit current row
and clock. A missing row in an incomplete page is unknown. Terminal rows, changed receipt metadata,
changed version, expiry or complete absence prevent copying. `linkMaterial` returns retained raw
material only for an explicit action with a ready current pending row. This is a display/copy guard,
not admission authority. Issuer authority and single use must still be checked by final admission.

A valid committed receipt establishes historical outcome, advances the minimum personal revision and
retires durable intent; a bounded current refresh then reconciles lifecycle. Failure to refresh does
not undo the receipt or prove current usability. Journal removal failure leaves a visible recovery
error; later recovery retries cleanup without dispatching another command. Unknown responses preserve
the exact durable original. Retrying an already uncertain command stays uncertain even when authority
is later denied or observers retire the view; a current denial cannot prove the earlier transaction
never committed. Definitive first failures retire the original and discard its raw material.

Close/invalidation advances the view epoch, cancels active work and drops raw material. Observed
authority denial also drops it. Disposal or parent retirement permanently removes private state and
listeners. Reentrant generators, storage callbacks and observers cannot admit work for a retired view,
return retired success or leave busy state stuck. Durable unknown outcomes survive disposal. Reload
recovery has no raw token and requires original-result reconciliation followed by explicit revocation/
reissue if a replacement is wanted. No automatic retry or replacement is performed. Immutable strings
cannot be securely erased; dropping owner references does not erase copies already held by callers.

Actual database/adapter/journal/owner tests cover issue/copy, lost issue and revoke responses, reload,
co-administrator revocation and role/membership/session/soft-delete loss. Public snapshots, SQL rows and
receipts omit raw material. Browser composition is verified; administration controls remain unmounted. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-state.md).

## Authenticated browser administration

`createBrowserInstanceInvitationSession` captures the scoped digest journal, token capability, parent
lifetime, data/scheduler ports and invalidation callback. Construction recovers original intent without
reading invitation history, generating material or dispatching commands. An already-retired parent
cannot read journal storage. Local mode is refused before durable storage. Explicit refresh/load-more
and original retry remain the only paths to their respective effects; no automatic command retry is
introduced. Project/instance/user journal isolation survives connection-generation replacement.

History becomes observed after explicit refresh or any successfully reconciled ready view, including
an original retry before the first refresh. Personal hints refresh only observed history at a monotonic
revision floor. Invalid revision input does not start observation. Close stops observation and drops raw
material; later hints cannot reopen it. Parent retirement or current authority refusal permanently
retires the facade, drops private state and listeners, and retains unknown durable intent.

`createBrowserSession` exposes `ready().instanceInvitations` only for a ready administrator with durable
mutation storage. An unchanged bootstrap preserves the owner. A member role retires it immediately;
later elevation creates a fresh owner without reconstructing raw tokens. An administration-only denial
withdraws that capability and refreshes the existing bootstrap to distinguish role loss from broader
session loss. Ordinary member budget access remains available when bootstrap confirms membership.
Unauthenticated or membership-required refusals dispose all private browser capabilities.

Personal convergence obtains the current role-dependent owner after its cursor/prerequisite batch
drains, alongside independent notification and sharing refreshes. One optional failure cannot prevent
those reads from starting. A retired administration owner's refusal is not promoted into a whole-session
denial. Other transient read failures retain existing bounded convergence recovery. Sign-out, group/user
replacement and parent retirement suppress delayed responses. Bootstrap display state never grants
server authority; every read and write retains its current SQL checks.

This dependency mounts no new controls and performs no Auth account creation, password reset, redemption
or membership grant. Protected admission must be verified before presenting a working copied join flow.
See [executed browser evidence](../plans/migration/evidence/07.1-instance-invitation-browser-session.md).

## Protected single-use admission

The portable contract distinguishes transient `create-account` and `existing-account` requests. Both
carry an original request ID, invitation ID and canonical raw token; only account creation carries
normalized email and a password whose bytes are preserved. Public actor, instance, role, digest, expiry
and proof fields are refused. The protected service computes the existing SHA-256 token digest. Raw
tokens and passwords never enter ordinary journals, SQL enrollment, receipts or exception detail.

Hosted migration 0191 adds a private enrollment table and three narrowly granted functions. Only the
service role can reserve or finalize admission; only authenticated callers can read their own admission
identity. Direct application-role table access and the private helper remain closed. The self-read
obtains actor, live session and instance from gateway claims and managed state without requiring prior
instance membership. Finalization independently repeats current identity/session checks under the
shared identity serialization boundary. Auth confirmation and protected metadata updates participate in
that boundary as well as existing session, email, membership and lifecycle mutations.

Enrollment checks current instance-link scope, digest, issuer administration, expiry and terminal state
before reserving one random UUID v4 and normalized email. The original request fingerprint excludes any
password. Exact enrollment recovery preserves the reserved identity and creation time; changed original
intent or another new-account reservation cannot replace it. Accepted history requires that exact prior
enrollment, including after the accepted account has been deleted. Auth creation itself grants no
membership, and user-editable metadata never supplies authority.

The protected endpoint first reads Auth by the reserved UUID. Only an explicit missing-user response
allows one account-create request with that ID, confirmed email and a server-owned correlation marker.
The response must match the ID, email and exact request/invitation/instance marker. After an uncertain
or conflicting create reply, one bounded read of that same UUID may reconcile success. It never selects
another account by email, updates credentials, automatically repeats creation within the request, or
silently deletes an unjoined account. A retry with different password input cannot change credentials
of the already created account. Existing-email refusal allows the user to sign in and accept separately.

Final admission rechecks live target identity and either the exact enrolled Auth record or the current
authenticated session, then current issuer, instance scope, digest, expiry, revocation and single use.
It preserves an existing member/administrator role without demotion, grants no budget access, accepts
the invitation, writes audit history, retires only matching actionable notices/pending deliveries,
invalidates affected personal scopes and stores a strict correlated receipt in one transaction. Overflow
rolls back the whole grant. An existing authenticated acceptance can win independently of a pending new
account enrollment; a late created account remains unjoined. Both supported isolation levels serialize
competing acceptance, revocation, session/issuer loss and enrolled proof changes.

Historical receipt recovery validates current identity/proof and issuer authority before returning the
original result. It never recreates membership, refreshes expiry or changes credentials. A fresh live
session for the same authenticated actor may reconcile the same original intent because session proof
is checked afresh, separately from its canonical intent fingerprint. Clients must reconcile current
membership after historical success instead of treating an old receipt as current access.

The Edge endpoint uses bounded request/response bodies, captured effects, a total deadline, exact own-
project HTTPS destinations and redirect refusal. Its privileged Auth mode permits only creation and an
exact-ID read. Modern secret keys remain server-side. Deployment disables the platform JWT requirement
for this function because new-account admission authenticates an invitation capability; existing-account
acceptance still verifies a user JWT through the gateway self-read and rechecks its session in SQL.
This requires no new application server or dependency. Narrow public core exports keep unused domain
modules out of the service bundle, preserving the artifact privacy gate without stripping license text.

Local SQL, orchestration and security evidence is complete for this dependency. Actual managed custom-ID
creation, key/header compatibility, deployed acceptance and lost-response behavior remain pending after
the initial Management API read returns 401. No test project was created. Official contracts support the
planned [server-only exact-ID lookup](https://supabase.com/docs/reference/javascript/auth-admin-getuserbyid),
[structured Auth error codes](https://supabase.com/docs/guides/auth/debugging/error-codes) and
[injected modern keys](https://supabase.com/docs/guides/functions/secrets); documentation is not managed
execution evidence. See [executed evidence](../plans/migration/evidence/07.1-instance-admission.md).
Browser transport/recovery, mounted administration/join controls and release acceptance remain pending.

## Browser transport and original recovery

`createHostedInstanceAdmission` binds a selected public connection, lifetime and optional Auth
identity. Its sole destination is the selected project's `functions/v1/instance-admission` endpoint.
New-account calls require the unauthenticated mode and send only the publishable key. Existing-account
calls require a matching current subject/project/session token; no membership prerequisite is assumed.
The boundary captures effect methods, validates transient input, observes dispatch before network IO,
uses one bounded request and validates the exact final URL, JSON/no-store headers and complete receipt.
A request/recipient mismatch, malformed body, lost response or cancellation after dispatch cannot be
reported as successful. The transport never retries or generates a replacement request.

The strict version-1 recovery intent retains connection ID, project reference, original request and
invitation IDs, token digest and either canonical new-account email or existing-account user ID. It
never contains a raw invitation token, password or JWT. Recovery deliberately omits the current Auth
session ID so a new valid session can reconcile the same original domain intent. Re-entry must match
the original token digest and account mode. A supplied retry password does not reset a previously
created account; the original successful creation password is still required to sign in.

`createBrowserInstanceAdmissionJournal` isolates these records by project, connection, account scope
and request ID. It rejects wrong-scope, malformed, oversized or secret-bearing stored records without
silently removing them. A request cannot replace different intent under its ID; separate keys retain
concurrent-tab attempts. Removal addresses only an explicit validated request ID. Storage failures
remain failures, never proof of dispatch or cleanup. Raw link loss requires deliberate re-entry.

The scoped state owner, browser lifecycle composition and mounted join controls remain pending. They
must persist original intent before dispatch, surface explicit recovery and preserve unknown outcomes
through retirement. Successful receipt delivery must not expose current membership: fresh Auth and
bootstrap establish access, including after membership was removed after a historical admission. Keep
original recovery available until that handoff is confirmed. Managed execution remains pending under
D1833; local transport/SQL tests do not establish actual hosted Auth behavior.

## Scoped admission state and durable receipts

`createInstanceAdmissionSession` owns exact originals and committed receipts for one selected
project/account lifetime. Recovery reads validate all records before merging and perform no HTTP work.
Fresh requests persist their nonsecret intent before dispatch through the shared mutation pipeline.
The owner captures effects, prevents overlapping/reentrant operations and fences caller cancellation
as well as lifetime retirement. It never optimistically grants membership or generates a replacement
request. The same scoped invitation requires original recovery; a separately supplied invitation may
proceed while every older original remains available.

The journal retains its existing scoped request keys. Version-1 intent-only records remain readable
without rewriting them during recovery. New version-2 envelopes contain the exact version-1 intent
and either no receipt or one strictly correlated historical receipt. Receipt persistence requires the
original record; a different original or conflicting confirmed result is refused. Replaying a known
original never clears an accepted receipt. Tokens, passwords and JWTs remain absent from both formats.

An accepted HTTP result remains committed success if local receipt persistence fails. The observable
entry retains the receipt and reports that storage still needs recovery. While that receipt remains
in memory, explicit retry only writes the original/receipt locally. A saved receipt survives reload
and needs no password or second HTTP mutation to recover. If receipt storage failed before reload,
the original remains uncertain and requires deliberate token/password re-entry for server recovery.
A changed retry password never resets the previously created account.

Current-access confirmation is a separate action. The owner requires a historical receipt and a
matching project, selected connection, hosted instance and actor in the supplied session context.
Browser composition must supply its actual current bootstrap result and enforce scope replacement;
the owner does not establish freshness or membership from a receipt. Unknown originals and unrelated
receipts cannot be retired through that action. Cleanup failures preserve recovery and remain visible.
Browser composition, mounted consent and actual Auth/bootstrap handoff are the next dependency.

## Browser Auth and fresh bootstrap composition

The browser controller now exposes `admission()` independently of ready membership. The selected
project owns lazy journals, transport and state for either signed-out account creation or the captured
existing Auth user/session. Checking, failed or malformed Auth cannot own a join. Project/account/session
replacement and sign-out retire transient work immediately; durable original requests remain available.
Repeated events for the same Auth session keep its owner. Ordinary budget/admin role loss does not
remove the still-authenticated account's ability to join.

The coordinator captures saved receipts before a new bootstrap owner starts its initial read. It
considers anonymous creation receipts for the current actor and that actor's existing-account records.
After the actual ready result, it re-reads and compares each captured record and confirms matching
project, selected connection, hosted instance and actor. It removes only that exact confirmed request.
Unknown originals, another actor's records, changed receipts, and receipts saved after capture remain
retained. Another tab's completed cleanup does not recreate recovery. Synchronous scope replacement
during capture or cleanup prevents old bootstrap setup and publication.

`reconnectAfterAdmission(requestId)` requires a saved accepted receipt for the current actor, rechecks
the captured Auth/selection after storage reads, and starts a new same-group generation. It does not
promise membership or replay admission. New-account sign-in naturally creates the fresh generation.
A historical receipt cannot clear recovery when membership is now missing. Cached bootstrap retry or
an already pending refresh cannot substitute for the post-admission read.

Read/removal failures preserve recovery and remain local to admission, exposed separately from ready
membership. Retry the known receipt's local persistence first when the state owner reports an unsaved
receipt; reconnect requires the durable result. Mounted join/admin UI, deliberate consent and early
fragment clearing remain the next dependency.

## Mounted joining and transient lifetime

`captureBrowserGroupLinks` removes supported fragments, including malformed payloads, before locale
startup or remembered-group restoration. Public connection consent and invitation consent share
StandardModalLayout; only the validated public connection is remembered. Consent dismissal completes
before selection starts. No admission request occurs before the deliberate Join group action.

Opening a supported join/connection fragment on the current document also enters that startup
flow. The early hash listener reloads the document, allowing the existing synchronous capture to
clear valid or malformed fragments before asynchronous bootstrap. It does not silently select a
remembered account or accept an invitation. Ordinary navigation fragments do not reload the app.
The listener is removed with module disposal. The invitation administration route also has an
offline application shell; private administration still requires current online authority. See
[lifecycle evidence](../plans/migration/evidence/07.1-recovery-pwa-lifecycle.md).

The transient holder lives outside the Auth-keyed application tree, so sign-in does not discard a
pending invitation. `GroupJoinPanel` reacquires the current admission owner after Auth or connection
replacement. Authenticated acceptance is offered only after initial bootstrap settles ready or required,
preventing its remount from interrupting a new request. Existing-account acceptance starts fresh
reconnection before publishing its receipt; new-account acceptance rechecks its flow after publication
before starting sign-in. Wrong-account completion requires switching to the accepted identity.

Recovery selects the exact original request. Unknown creation requires re-entering the original
password; the server never resets a previously created account to a retry password. A known receipt
retries only local persistence. The UI clears submitted passwords and retains neither password nor raw
token in the recovery journal. Cleanup failure remains visible with explicit Retry and Open a group
choices, independently of confirmed access. Cancel, disconnect, route departure and page lifecycle
retirement discard transient flow material; route departure also clears cached input and consent.
A cancelled join leaves its public connection immediately available in the remembered list.

English/Spanish controls reuse Ionic, shared input/error contracts and retained card styling. Joining
uses a scoped single-column card so account choices do not inherit the ordinary sign-in header grid.
See [joining instructions](../user-documentation/joining-a-group.md) and
[executed evidence](../plans/migration/evidence/07.1-instance-admission-ui.md). These local browser/SQL
checks use synthetic Auth and do not establish managed Auth/deployment acceptance.

## Administrator invitation UI and transient delivery

The hosted ready session exposes `instanceInvitations` only under current administrator capability.
`GroupInvitationsPage` mounts the active panel only on `/group-invitations`; leaving a cached Ionic
route closes its owner and clears transient material. Parent disposal and later route cleanup are
idempotent. Ordinary budget ownership does not expose this menu capability.

Shared modal confirmation stages one issue or exact-version revoke request identity. Token generation
starts only after explicit issuance confirmation. Committed receipts confirm writes; historical success
never establishes current link eligibility. The shared lifecycle helper distinguishes pending,
accepted, revoked, declined and expired rows. Current reads and exact receipt correlation determine
whether transient material may be displayed. A changed revoke target requires fresh review.

The delivery capability captures the public connection, owner methods, clipboard method and route
lifetime. It constructs a link only on an explicit display or copy action. Clipboard calls are bounded
to ten seconds, reject overlapping attempts and revalidate the exact current material after completion.
Route retirement, lost authority, expiration or replacement suppress stale success. A native write
already requested cannot be recalled; the application neither reads nor clears unrelated clipboard
contents and never writes a replacement automatically. Manual copying remains available without the
clipboard capability. Displayed text disappears on dialog closure, route departure or lost eligibility.

Durable recovery stores original commands without raw tokens. An uncertain original remains available
for explicit checking, including after reload. Historical receipt recovery cannot regenerate its raw
link. A different explicitly confirmed invitation may proceed while older uncertainty remains;
recovery storage failure blocks new changes until saved actions can be checked. Current administrator
checks remain atomic with the server mutation. No email delivery, member reset, management-authority
owner recovery, resource quota or new authorization grant is introduced by this UI dependency.

See [executed administrator evidence](../plans/migration/evidence/07.1-instance-invitation-ui.md).
