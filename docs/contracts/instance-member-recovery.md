# Instance member recovery

Status: target lookup, credential generations, grant issuance and browser administration ownership,
private attempts, the final credential transaction fence, protected service handler and redemption
browser transport, durable redemption records, scoped redemption ownership, browser composition and
translated administrator/member controls are implemented and locally verified. Managed validation
stays deferred. The
[identity contract](identity-bootstrap.md#separate-ownership-and-lifecycle-rules) keeps member reset
separate from management-authority recovery of the instance owner. Email is optional.

The [Auth transaction contract](instance-member-reset-auth.md) and
[full-schema concurrency evidence](../plans/migration/evidence/07.1-instance-member-reset-product-races.md)
record actual local requests on the pinned candidate. D1906-D1909 retain original stable failures and
supported-deployment follow-up. The handler refuses unsupported versions before reservation; a health
version match does not attest a managed build. Implementation continues through the website/PWA track.

Hosted migration 0200 adds explicit Management grants to the same private reset/attempt/fence
implementation. Ordinary member issuance still requires its distinct administrator actor and member
target; managed originals remain service-only and target active administrators. See the
[owner-recovery SQL contract](instance-owner-recovery.md#hosted-grant-authority).

Hosted migration `0195` now records private credential generations under the shared identity lock.
Credential changes, deletion and eventual recreation advance a safe counter without copying credentials;
transaction rollback restores both. Clients have no direct access. This is one reset-fence input,
not reset authorization or execution. See the [lifecycle contract](instance-member-reset-auth.md#private-credential-lifecycle-generations).

## Grant issuance transport and original reads

The shared DataAdapter exposes `issueInstanceMemberReset` and `readInstanceMemberResetIssue` through
separate authenticated hosted RPCs. Both validate exact original intent and actor/instance/target
correlation. The read returns the immutable original receipt or `null`, never renews a grant and never
calls Auth. A missing original is not definitive refusal of a potentially delayed write. Lost or
malformed write replies remain uncertain; malformed read replies remain retryable. Cancellation and
account/group replacement retire in-flight effects, while current SQL authorization governs recovery.
Local/deferred native paths refuse before credentials or IPC. See the
[executed transport evidence](../plans/migration/evidence/07.1-instance-member-reset-platform.md).

Transient capability ownership and scoped browser administration compose this transport below.
The protected handler below owns execution. Historical issuance is not current redemption authority.

## Durable issuance records

The browser issuance journal captures project, instance and administrator identity and retains only
the exact digest-only issuance intent and its historical public receipt. It uses the canonical target
email and versions required by the existing original-read contract, and stores no raw capability,
password, session token or redemption request. All decoded scopes, intents, targets and receipts are
strictly validated, detached and immutable. A receipt must correlate to every original field and its
actor/instance; a receipt without its original entry is refused.

Originals and observations have content-addressed append-only keys. Matching writes are idempotent;
conflicting concurrent intents or receipts keep separate records and fail recovery validation, rather
than silently overwriting evidence. A confirmed receipt survives an older intent-only observation.
Its expiry, supersession or later missing server read cannot turn historical issuance into a new grant.
Malformed, oversized, moved or private records fail closed. Storage failures expose only retryable
sanitized errors. Explicit later retry can reread storage; the journal performs no network request,
issuance retry or automatic deletion.

The scoped grant owner uses these primitives to persist before dispatch, keep raw material transient
and use only the original reader after uncertainty or reload. Storage establishes neither current
administrator authority nor grant usability. See the
[journal evidence](../plans/migration/evidence/07.1-instance-member-reset-issue-journal.md).

## Scoped grant ownership

`createInstanceMemberResetIssueSession` owns one hosted administrator view. Its portable selection
helper accepts only an exact actor/instance-correlated, found, active ordinary member other than the
actor. SQL still authorizes issuance against current identity, membership and versions. The owner
captures its ports and selection before external effects, verifies generated 32-byte hexadecimal
material against its digest, saves exact intent before the shared mutation pipeline dispatches, and
keeps raw capability strings solely in transient ownership. Public immutable snapshots contain target,
original status, historical receipt and sanitized errors; no token or digest is published in state.

Only a validated matching receipt enables explicit retrieval of locally owned material, bounded by
the original issue/expiry timestamps. Retrieval makes no claim that the grant remains active. Reload
cannot reconstruct material. An uncertain/reloaded original is never reissued: explicit recovery calls
the existing original reader, and absence remains separate from definitive refusal. Known historical
receipts survive absent later reads. A storage failure after a committed reply keeps the receipt in
memory and exposes an explicit storage-only repair path. A new deliberate request withdraws older
locally owned material for its target while keeping historical records.

A later history reload derives saved flags from records actually present in browser storage. If a
record has been removed while its validated receipt remains in memory, that receipt becomes unsaved
and the recovery warning appears. Save result restores only the local original/receipt; it performs
no server read, capability generation or issuance. The warning clears only after every retained
receipt is saved, including after a failed repair. See the
[lifecycle evidence](../plans/migration/evidence/07.1-recovery-pwa-lifecycle.md).

Route close, disposal, parent retirement and current authority refusal clear transient entries and
material, interrupt effects and suppress late replies. Close permits explicit reopening; disposal is
permanent. The owner guards synchronous generation, storage, publication and cleanup callbacks so
retirement wins before a receipt can return. Read cancellation remains distinct from retryable errors
and post-dispatch write uncertainty. Error codes are validated even for thrown domain errors; private
diagnostics never become public state. Storage failure does not imply lost authority.

Actual SQL integration covers original-only recovery after owner replacement, role/session loss,
supersession and stale selection refusal with no automatic write. See the
[scoped ownership evidence](../plans/migration/evidence/07.1-instance-member-reset-issue-state.md).

## Browser composition

`createBrowserInstanceMemberReset` joins lookup, scoped grants, the browser journal and captured secure
capability generation. Issuance takes only a request ID and the current ready lookup selection.
Beginning another lookup clears previous selection and transient material before admitting the new
request. Closing retires both owners and allows deliberate reopening; disposal is permanent.
Synchronous observers cannot start issuance during the combined retirement transition.

The authenticated browser session exposes reset administration only for current administrators with
mutation storage. Role loss disposes the old owner while ordinary membership and budget access remain.
Lookup or grant authority denial refreshes bootstrap; missing authentication or membership clears
private session capabilities. Account replacement and cross-tab sign-out retire the old lookup and
grant owner and suppress late results. The constructor is lazy: no lookup, storage read or token
creation runs until requested.

Actual Chromium/WebKit Storage and SQL-backed controls establish digest-only persistence, reload
history without material, a lost committed reply recovered only by original read, storage failure
preventing dispatch and cross-tab sign-out. These use a test-only minimal browser entry, not mounted
product reset controls or managed Auth. See the
[browser composition evidence](../plans/migration/evidence/07.1-instance-member-reset-browser.md).
Mounted controls still require redemption transport and scoped original recovery. Credential dispatch
is owned by the protected handler below and remains subject to supported runtime validation.

## Portable reset contracts

`instance-member-reset` now defines strict, immutable issuance, historical issuance receipts,
transient redemption, original-only recovery and public outcome shapes. These are portable contracts;
the schemas themselves expose no RPC, credential-writing endpoint, UI or new authority.

Issuance contains a request ID, digest and the exact selected target ID, canonical email and safe
user/membership versions. It accepts no actor, instance, role, active flag, credential generation,
expiry, password or raw token. SQL must establish current authority and lifecycle independently.
The receipt binds the original request, target snapshot, current actor and instance, excludes self
targets and has exactly 30 minutes between server issuance and expiry, including across UTC midnight.
The receipt is historical evidence; it grants no redemption permit and proves no password change.

Redemption accepts only the original reset/request IDs, a canonical 32-byte hexadecimal capability
and the member's chosen password. Reusing the temporary capability verbatim as the replacement is
rejected. Password bytes are preserved with the existing password input
bounds; Auth still enforces its configured password policy. Schema validation does not prove token
randomness. The platform must generate fresh CSPRNG material and compute the digest; raw credentials
never enter journals, receipts, notifications or parser diagnostics. Ordinary sign-in must never
accept this temporary recovery capability as an Auth password.

The separate recovery request accepts the original IDs and raw capability, and rejects passwords,
digests offered as authority and retry instructions. Persistable intent contains only the original
IDs and a separately computed digest; that intent cannot authenticate a recovery read. After losing
transient material, a member must deliberately supply it again to check the original. Recovery is a
read, never a repeat of redemption. No client helper in this dependency dispatches either operation.

Public original outcomes are `absent`, `attempting`, `committed` and `refused`, bound to exact reset,
request and instance IDs. A timestamped completion cannot predate its attempt. Transport uncertainty
stays distinct from these durable facts. In particular, `absent` does not authorize redispatch, and
`refused` requires a definitive server fence that prevents a delayed write from committing. Timeout
alone cannot establish refusal. Outcomes contain no target private data, credential generation, raw
material or caller authority. Even `committed` does not establish a current password or membership.

All boundary parsers emit only the existing sanitized `invalid_input` domain error; raw schema
diagnostics are not an error cause. Nested target snapshots are detached and frozen. Correlation
checks validate both input and output before comparing every original and scope field. Existing
English/Spanish domain-error messages apply; feature copy belongs with the later mounted controls.
See [executed contract evidence](../plans/migration/evidence/07.1-instance-member-reset-contract.md).

## Protected grant issuance

Hosted migration `0196` adds `fn_instance_member_reset_issue` and its separate original-receipt reader,
both executable only by `authenticated`. Issuance acquires the shared identity serialization lock,
requires current instance administration and a live Auth session, and rechecks session expiry with
the wall clock after waiting. Budget ownership grants no issuance authority. The selected target must
be a different, active ordinary instance member with the exact canonical email and current user and
membership versions. A second matching member refuses selection; this check reads at most two matches.
An ordinary instance member who owns a budget remains an eligible target. Self and administrator
targets retain the separate recovery path.

The private `instance_member_resets` table stores the normalized digest-only original, exact issuer
versions, issuer/target credential generations, server identity, issue/expiry times and retirement
state. It stores no password, password hash or raw capability. The grant expires exactly thirty elapsed
minutes after server issuance, independent of the session time zone. Only one grant per target can
remain active. A deliberate new issuance supersedes an older active grant across administrators;
a capability digest cannot be reused to extend its lifetime. No arbitrary count or retention quota
is imposed. Original records survive identity deletion so their authority cannot be recreated by
reusing an Auth UUID. The final fence below rechecks captured generations with current authority.

The existing mutation receipt binds the actor/request/command and normalized intent fingerprint.
Repeating the same original returns its immutable receipt without another grant, scope event or
credential write. A changed original or collision with another mutation command is refused. The
receipt excludes its digest and private authority fields. Issuance and the issuer's existing personal
convergence event commit together; an overflow or failure rolls back supersession and every new row.
No password, Auth session, budget role or instance membership changes during issuance.

Identity email/version/disabled changes, instance membership changes and Auth ban/deletion changes
permanently retire affected issuer/target grants. Revoke-and-restore sequences cannot reactivate an
old grant, even if their final values match. Credential changes retire grants at transaction commit
when their captured counter differs from the final generation. Issuance after a credential change in
the same transaction captures the new generation and survives that retirement observer. Transaction
rollback restores both the identity/credential change and its grant retirement. No-op updates and
unrelated settings do not retire grants.

An issued capability is delegated authority for its bounded lifetime, subject to current issuer and
target identity checks. Issuer sign-out alone does not revoke an already delivered capability; later
issuance and original-receipt reads still require a current administrator session. Changing the
issuer's password, membership or identity retires the grant. The original-receipt reader exposes only
the requesting administrator's exact original, returns null when absent, checks installation identity,
and never creates or renews a grant. A historical receipt proves neither current authority nor a
password change. Normal read snapshot limits still apply.

Private table DML and helper execution remain denied to clients and service-role callers. The local
schema and portable backup content are unchanged. Migration 0198 consumes the matching attempt and
grant before retiring other credential-bound grants. The protected handler and actual Auth race
evidence below extend the original issuance dependency without giving clients direct DML.

## Private attempt reservation

Hosted migration `0197` adds private `instance_member_reset_attempts` and reservation/original-read
helpers. They have no execution grants to anonymous, authenticated or service roles, and install no
public endpoint or credential-writing operation. A later protected handler must establish capability
possession before using the internal digest boundary. Persisted browser digests are not public recovery
authority. Raw capabilities, chosen passwords and credential hashes never enter attempt state.

Reservation takes the shared identity lock and rechecks the exact grant/digest, installation, active
state, issue/expiry window, current issuer administration, ordinary target membership, versions,
credential generations, active identities and unique canonical email. The wall clock is read after
lock waits. Issuer sign-out alone leaves an already delegated grant eligible. A Repeatable Read
snapshot invalidated by another identity-lock update cannot retain stale reservation authority.

One grant has at most one original attempt. Only its initial reservation returns a generated private
nonce and dispatch permit. Repeating that request returns the original outcome without a nonce or
permit; another request for the grant is refused. Rollback removes the reservation. An original read
accepts exact correlation only, writes nothing and returns absent when that original does not exist.
No age, expiry, supersession, identity deletion, credential change or lost response renews an attempt
or turns uncertainty into definitive refusal.

Outcome serialization exposes only the original reset/request IDs, instance, state and timestamps.
Stored terminal timestamps must be finite, millisecond-aligned and no earlier than reservation.
The original 0197 dependency has no completion writer: its serialization controls use owner-only
synthetic rows. Migration 0198 below supplies the credential-transaction completion writer and
serializes explicit refusal against late writes; real Auth evidence exercises those transitions.
See the [reservation evidence](../plans/migration/evidence/07.1-instance-member-reset-attempts.md).

## Current administrator target lookup

Hosted migration 0194 adds `fn_instance_member_lookup(jsonb)`, executable only by `authenticated`.
The hardened stable definer uses `search_path=pg_catalog`. A current active Auth session, current
instance membership and administrator role are required before request validation or enumeration.
A budget owner without instance administration has no lookup authority. Anonymous and service roles
receive no execution grant; no direct table privilege is added.

The strict portable request accepts only `email`. Parsing trims and lowercases one syntactically valid
address, preserving the 254-character limit without truncation. SQL accepts only that canonical form.
The response binds exact canonical email, actor ID and instance ID. Its status is `found`, `not-found`
or `ambiguous`. A found target contains only user ID, safe positive user/membership versions, canonical
email, instance role and active status. Parsed requests, results and targets are detached and immutable.
Strict schemas reject extra fields, malformed values and mismatched target addresses. Sanitized parser
errors retain no input, private fields or underlying cause.

Selection joins application users to current instance membership through the existing canonical-email
index. A missing or nonmember account returns `not-found` without identity details. Two matching member
identities return `ambiguous` without selecting either; inactive matches still count toward ambiguity.
Stored email casing is normalized. Soft-deleted Auth users lose their projected email; removed members
and changed addresses disappear from the original selection. Disabled or banned matching members can
be identified with `active=false`; an expired ban does not permanently disable them. An administrator
can inspect an administrator target, but that fact grants no reset permission.

Authorization and returned facts share one database statement snapshot. Concurrent changes may leave
an authorized response describing the previous state; a later request must recheck current authority.
A repeatable-read transaction retains its established snapshot. Lookup cannot revoke data already
returned, and it is never evidence that a later credential mutation is authorized. No passwords,
Auth metadata, financial data, invitation tokens or reset capabilities are read or changed.

## Final credential transaction and protected handler

Migration 0198 revalidates the grant, installation, issuer/target lifecycle and versions, credential
generations, expiry and reserved nonce under the identity serialization lock. Credential/session
statement observations establish commit-time authority independently of audit logging. Reset must
retire every target session; an ordinary self change must retain its live calling session. Unmarked
credential maintenance preserves its existing generation behavior. Commit consumes the exact original
and grant, removes the protected marker and clears observations atomically. Rollback restores them.
Explicit refusal takes the same lock, preserves committed outcomes and fences delayed reset writes.
See the [application fence evidence](../plans/migration/evidence/07.1-instance-member-reset-fence.md).

Migration 0199 grants only `service_role` three public RPCs: reserve, read and refuse. Private helpers
remain inaccessible. The reservation's versioned winning permit includes its authoritative target
and nonce; duplicates include neither. Read is stable and never reserves or settles. The Edge handler
validates bounded raw capability input and derives its digest internally. For a fresh original it
requires the exactly exercised Auth health version before reserving and sends at most one password
request. Existing originals and explicit recovery use only the read RPC.

Auth HTTP success or failure alone does not establish completion. The handler follows its single
credential dispatch with an independent bounded refusal call, even after client cancellation. SQL
returns committed or durably refused; unavailable or malformed settlement remains uncertain. Process
interruption or a lost reservation reply may require separately authorized service maintenance using
the exact digest-only original. Public recovery cannot perform that settlement or repeat Auth.
Capabilities, passwords, private permits and Auth response bodies never enter public outcomes or
persisted state. See the [handler evidence](../plans/migration/evidence/07.1-instance-member-reset-handler.md).

## Pre-session redemption transport

`createHostedInstanceMemberReset` exposes separate redemption and original-only recovery methods for
one selected project lifetime. It captures configuration/effects and uses the publishable key without
requiring a user session. Raw capabilities and passwords stay in transient, strictly validated requests;
recovery rejects passwords and digest authority. The transport has no storage or automatic retry.

The bounded no-store JSON response must match the original reset/request IDs and every known instance
binding. The first response may establish the instance for scoped ownership. Native composite abort
signals retire requests on caller cancellation, project lifetime or deadline and perform final cleanup.
A dispatched write remains uncertain after cancellation or a lost/malformed response; a read exposes
cancelled or retryable failure separately. An absent read never causes redemption. Provider diagnostics
and raw abort reasons are sanitized. Actual Chromium/WebKit controls and protected-handler orchestration
are recorded in the [transport evidence](../plans/migration/evidence/07.1-instance-member-reset-transport.md).

## Durable redemption originals

`instance-member-reset-recovery` defines strict immutable records scoped to project, connection and
account, with null user ownership for the signed-out view. They store exact digest-only intent and
historical outcomes. The first outcome binds the instance. Merge preserves attempts and terminal facts
over stale observations, refuses changed attempt clocks and detects conflicting terminal states,
timestamps or instances. Capability re-entry reconstructs only the original read after matching the
platform-computed digest. Neither storage nor the digest provides public recovery authority.

`createBrowserInstanceMemberResetJournal` captures its scope and Storage ports. Canonical content
addresses preserve overlapping originals and observations instead of overwriting either. Exact original
entries are required before observations, and contradictions or malformed/private records fail closed
without deletion. Identical writes are idempotent. Storage failures are sanitized and explicitly
retryable. No raw capability, password, session token, automatic network retry or credential-writing
instruction enters the journal. See the [journal evidence](../plans/migration/evidence/07.1-instance-member-reset-journal.md).

## Scoped redemption ownership

`createInstanceMemberResetSession` saves exact intent before dispatch through the shared mutation
pipeline. Restored or uncertain originals stay recovery-only. Deliberate transient capability re-entry
permits only the original read, with the first observed instance binding later responses. Monotonic
merging preserves historical outcomes, including absent results that never authorize another write.
Snapshots omit capability/password/digest material. Known results returned for a duplicate request are
historical originals, not assertions about a newly supplied password.

Storage failures retain validated outcomes in memory and expose explicit storage-only repair. Reads
merge current durable evidence before further operations. Exclusive ownership and epoch/lifetime guards
fence callbacks, cancellation, close, disposal and late replies. Closing permits deliberate reopening;
disposal retires the view permanently. A reset failure does not itself invalidate Auth. See the
[owner evidence](../plans/migration/evidence/07.1-instance-member-reset-session.md).

## Browser redemption composition

`createBrowserInstanceMemberResetRedemption` creates the existing owner lazily for a captured selected
connection and stable Auth identity. Signed-out and account histories stay separate; the same user and
session retain ownership through refresh. Account/session replacement or unstable Auth state retires
held views. Reentrant access is blocked during retirement, and an unavailable Auth observation requires
explicit retry. No credentials method, automatic reset or automatic network recovery is introduced.

The browser session exposes `memberReset()` with mutation storage and retires it at sign-out start,
selection replacement, disconnect, disposal or failed cross-tab Auth storage inspection. Fresh access
waits for sign-out settlement and preserves journal history. Native Chromium/WebKit fetch and Storage
verify reload recovery, identity/connection replacement, late-response suppression and storage-only
repair. See the [composition evidence](../plans/migration/evidence/07.1-instance-member-reset-redemption.md).

## Required continuation

Mount translated administrator issuance and member redemption/recovery controls. A recovered absent original does not authorize redispatch. Keep
capability re-entry transient, bind every later outcome to its original instance, and use fresh sign-in
and bootstrap after a committed historical reset. Complete separately authorized operational settlement
for interrupted originals and supported deployed-runtime validation. Management-authority owner
recovery remains separate; neither hosted validation nor desktop work blocks other website/PWA slices.

## Authenticated platform and scoped selection

The `instance-member.lookup` operation uses `lookupInstanceMember` and the existing authenticated
hosted RPC transport. A successful transport bootstrap establishes the account/instance context before
lookup; an adapter scope alone cannot bypass that requirement. Strict schemas normalize the requested
address and reject malformed/private output. Exact actor, instance and email correlation rejects a
well-shaped reply for another request. The established total deadline, session lease, cancellation,
no-store HTTP, redirect refusal and sanitized error policy apply. Local and deferred native transports
refuse before credentials, IPC, dispatch or call-ID allocation. No automatic retry is introduced.

`createInstanceMemberLookupSession` captures detached context, lifetime, read method and optional batch
scheduler. It coalesces only a currently active lookup for the same normalized address. Every fresh
explicit lookup after settlement reads current SQL again. Beginning a different request or supplying
invalid input withdraws previous selection immediately. A result can be found, missing or ambiguous;
all are authorized ready states, while denied/session/membership failures remain distinct from retryable
errors. Request, result, target, state and sanitized error fields are immutable. No raw credentials,
Auth metadata or financial data enter the owner, and no selection is persisted.

Replacement interrupts the prior read and observes its eventual settlement. Epoch checks fence
synchronous abort and publication callbacks, so a callback that closes, invalidates, disposes or starts
new work wins over the retired operation. A ready publication cannot subsequently return a retired
selection. Close clears transient state while allowing deliberate reopening; disposal permanently
removes parent/listener ownership. Authority invalidation clears selection, and explicit retry must
pass current SQL authorization again. Batch admission is bounded by the shared scheduler; cancellation
removes queued reads before dispatch. Late or uncooperative replies cannot repopulate a retired view.

Eight new disposable SQL controls exercise the actual adapter and owner with normalized selection,
missing/nonmember accounts, new duplicate ambiguity, changed target versions/active status, actor role/
membership/session loss and foreign-instance relabeling with explicit retry. These use synthetic
transactional fixtures and do not establish hosted gateway or managed Auth acceptance. See
[platform evidence](../plans/migration/evidence/07.1-instance-member-lookup-platform.md).

## Mounted administrator and member recovery

The website exposes `/group-member-recovery` to current instance administrators and `/reset-password`
to stable selected-connection identities, including signed-out members. Both compose the existing
platform owners. Leaving a route closes its view; connection/account/session retirement removes
transient fields and displayed material while keeping the correct scoped durable originals.

An administrator looks up the exact email and confirms issuance for an active ordinary member other
than themselves. The confirmation explains 30-minute expiry and supersession. The read-only code
appears only while the scoped owner still holds unexpired material. Closing its modal clears the
rendered value, and expiry withdraws it. History can read the exact original receipt or repair its
local storage, but cannot recreate raw material after route departure or reload. A deliberate new
issuance requires another confirmation.

Manual transfer uses `eb-reset-v1:<projectReference>:<resetId>:<token>`. Portable strict validation
bounds the complete input before parsing, verifies its version and selected project, and returns
immutable transient material. It is neither a URL nor a sign-in password. No capability or new
password is saved in settings, history or query/fragment navigation. The reset form accepts password
manager paste, uses `new-password`, provides explicit visibility control and clears private fields
before dispatch or dismissal.

Every new submission keeps its assigned request identity. A restored or uncertain original offers
only explicit capability re-entry for the original read; it has no password field. Entering an already
known grant in a new form directs the member to history without another write. A failed outcome save
retains the validated result and offers storage-only repair. Local history reload performs no network
reset. Historical committed copy requires fresh sign-in with the current password; it does not assert
that newly entered material succeeded or that current membership remains available.

English and Spanish controls use the shared modal and mutation APIs, visible labels, named POST forms,
native constraints, localized focused errors and field-level error associations. The new routes are
registered in offline navigation. This shell support does not make a reset available offline.
The [user instructions](../user-documentation/password-recovery.md) describe manual transfer,
original recovery, local storage repair and the distinction between historical results and access.
