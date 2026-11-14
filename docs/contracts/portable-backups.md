# Portable recovery sets

## Live private invitation policy

Private invitation blocks remain tied to the live account and group under the
stated recommended policy used for continued implementation. Portable personal
export excludes these identity relationships; recovery preserves any existing
destination block list. `public.invitation_blocks` is classified as excluded
`identity-policy`, with every column still covered by the complete schema guard.
Unknown tables or fields continue to fail closed. No exported row profile or
backup content version changes. See the [private blocking contract](budget-invitations.md#private-invitation-blocking).

This policy does not remove encrypted backups after live-budget deletion. Those
backups remain available under the separate retained-recovery decision.

## Reviewed live-budget disposal

`budget.delete` accepts an optional strict `review` with budget `scopeRevision`
and `resourceToken`. Omitting it preserves the legacy empty-only command. The
reviewed path rechecks current identity/membership, sole ownership, root version,
financial revision and independently changing resources under the established
identity/parent serialization locks. Exact original receipts remain replayable;
a changed request identifier/body never silently reuses a successful deletion.

The same transaction records retained recovery authority, removes receipt postings
before the guarded parent, settles supported jobs, disables schedules, removes
safe terminal notifications with personal invalidations, clears selected settings
and enqueues budget images. It preserves encrypted generations, private snapshot
material, immutable archive identity and backup/active-download pins. Published
backup work settles successfully even if its producer has not acknowledged it;
unpublished cancelled captures remain eligible for the existing bounded discard
service. Other personal credentials, resources and budgets remain untouched.

Pinned images stay confirmed with durable cleanup intents. Cleanup revisits only
explicitly queued images after their live parent is absent and every reference/pin
has released. Unknown active work, uncertain external delivery, populated tables
without a disposal policy and unsupported non-image files fail closed. This does
not add a document/encrypted-key byte cleanup capability. Shared migration 0165
returns the current budget name and four strict blockers from the same policy used
by disposal: unclassified data, unsupported files, unsettled delivery and unsupported
work. The mounted confirmation shows exact affected counts and retained backups,
requires explicit rereview after a stale review, and retries an uncertain original
command without rereading a deleted parent. See
[executed evidence](../plans/migration/evidence/06.4-budget-disposal-ui.md).

## Recovery authority after budget disposal

Shared migration 0160 adds a private operational disposal identity. The internal
recorder requires the current authenticated sole owner, locks identity and parent,
and captures the budget label/currency/version in the disposal transaction. The
record has no live-budget foreign key, no application/service DML or helper grants,
and is excluded from portable financial content. It is not a restored permission.
The reviewed populated-disposal command calls it before parent removal; mounted
confirmation now consumes the same reviewed transaction.

Hosted migration 0161 accepts current live ownership or that recorded deleting
owner only after the live parent is absent. Every access still requires an active
session and current instance membership. A historical generation creator, former
member or unrelated administrator gains no access. A retained record never bypasses
current ownership while a live parent exists. New backup creation continues to
require live-budget ownership through its unchanged guard.

Generation reads/listing, owned job listing, held-download begin/inspect/renew,
export metadata and captured image/object byte predicates use this authority.
Existing exact replay, expiry, release, publication and retirement protections stay
in force. A former owner may release their own hold but cannot read its material.
Deleting live rows must preserve generations, snapshot encrypted recovery material,
files, image pins, publication descriptors and active hold protections.

`listRetainedBudgets(context, { limit, cursor })` exposes only the current user's
removed budgets with published logical generations outside retirement. Its stable
SQL read returns labels, currency, deletion time and published-generation counts,
ordered by deletion time then budget identifier descending. Bounded pages have
strict correlated cursors. It returns no actor identifiers; invalid or discontinuous
pages fail before publication and retired sessions cannot publish late results.
The native capability remains deferred. **Deleted budgets** on the Budgets page
now provides scoped, paginated discovery, including when no live budget remains.
Retained backup management reads generations/jobs concurrently, skips live-key and
creation-journal reads, and refuses new creation/cancellation operations. Existing
held archive download and verified save paths remain unchanged. The complete
recovery tests restore exact balances and image bytes in a fresh browser after
public deletion and source-database destruction. Their Auth/Storage/scheduler peers
are synthetic; they do not establish a new real hosted deployment. See
[executed evidence](../plans/migration/evidence/06.4-budget-disposal-ui.md).

## Report choices in explicit device capture and adoption

Hosted migration 0153 carries validated chart choices through existing personal
settings capture and complete projected device adoption. New explicit captures
include effective empty defaults; old omitted fields preserve saved settings.
An explicit empty object resets chart choices. Adoption returns projected budget/
account identities without remapping twice, preserving inactive historical filters.
It rechecks complete selected projection and authority. Live settings, public RPCs,
private grants and archive format are unchanged. See
[verification](../plans/migration/evidence/06.4-report-preferences.md).

Status: versioned encrypted archives, private hosted capture/publication,
current-owner management/download access, immutable browser staging and indexed
authentication are implemented. Exact row validation, isolated staging, durable
projection, native financial trials, scoped image attestation and atomic durable
restore publication are implemented. The website/PWA exposes localized budget and
personal exports, grouped streamed recovery, explicit device-preference adoption,
startup temporary-job cleanup and passphrase rotation. Replacement-browser tests
remove the original database and profile before recovering saved files. Hosted
backup admission now checks current database space and bucket configuration through
the [capacity contract](hosted-capacity.md). Desktop physical recovery and safe
existing-data upgrade workflows remain separate requirements. Metadata, CRC or
authentication alone never establishes a verified domain restore.

## Budget grouping and content versions

Budget captures introduced by migrations `0119`/`0120` use content version 2 and retain
`sharing_mode` as `personal` or `shared`. This is a budget setting, not a grant;
restoring a shared budget still gives access only to the authenticated restoring
owner. Membership changes do not erase the persisted Shared state. Personal asset
exports retain content version 1 because their row contract is unchanged.

New budget captures after `0154`/`0155` use content version 3. This adds an explicit
nullable `schedule-position.history_id` for a closed occurrence whose History was
removed. Its state and stable ordinal remain; existing History references keep
their exact membership checks. Removed markers cannot coexist with History at
the same ordinal. Complete native recovery enforces that invariant and preserves
detached actual payment amounts without applying balances again.

Each hosted snapshot records its own immutable content version. Existing version-1
and version-2 snapshots, including unfinished catalogs, retain their version and
captured bytes. Export carries that version through to the portable root. Both
hosted and portable readers share the supported-version schema for 1, 2 and 3.
The outer encrypted archive/page formats are unchanged.

Version 1 requires the original budget fields; versions 2 and 3 require the additional
sharing field. Versions 1 and 2 require a nonnull History reference for every
schedule-position row; only version 3 permits the explicit removed marker.
Staging selects the strict field profile from the authenticated
manifest, rejects missing/extra/duplicate fields and keeps source payloads and
byte receipts unchanged. Native source constraint checks use that same profile.
A version-1 destination projection receives Personal state, since no sharing state
was saved in that format. Already projected version-1 sessions receive the same
explicit compatibility conversion during the schema change. Version-2 and version-3
projections preserve the saved setting. No version reconstructs live access grants.

See [grouping storage evidence](../plans/migration/evidence/06.2-budget-sharing-storage.md).
These migration-body checks do not establish the separate verified-backup workflow
for upgrading an existing installation; the bootstrap runner still refuses
populated instances.

## Bundled recovery runtime and offline static assets

The production browser supplies a native disposable recovery Worker to the active
session. Vite owns both its executable and the existing pinned image decoder WASM;
no external decoder host is required. The PWA precaches both plus the unchanged
upstream notices. The artifact gate binds the package version and lock integrity,
installed bytes, byte length, notice bytes and exact emitted WASM destination.

Only the exact bundled decoder response is materialized before cache insertion,
with a 16 MiB streamed cap, two-minute bound and reader cleanup. This handles a
reproduced persistent-cache failure for streamed bytes without changing API,
authentication or financial-route caching. Default precache status policy remains
intact. Native Chromium/WebKit tests verify exact offline decoder/notice hashes,
saved-file image recovery and update behavior. See
[runtime evidence](../plans/migration/evidence/05.5-recovery-runtime.md).

## Grouped recovery and explicit preference candidates

The active session composes selected Files, renewable SQL ownership and isolated
recovery passes. Duplicate sources and multiple personal origins are refused before
further row effects. Every file completes authentication before group projection;
all stages finish projection before any image upload. Exact image metadata, stage,
lease and verified state bind upload receipts. Review counts bind the full selection.
A failed file, lease, scope or callback ends the group and attempts bounded disposal.
Durably admitted jobs retain server ownership when disposal is refused.

The additive `device-preferences` operation reads only the selected projected
personal language, locale, appearance and optional text scale. It rechecks every
selected lease, requires current membership and makes no destination writes. Settings,
notifications and device preferences each require an explicit keep/use-backup choice.
The controller returns a submission receipt and a device candidate; neither is a
claim of durable completion or permission to adopt the candidate before publication.
See [grouped recovery evidence](../plans/migration/evidence/05.5-grouped-restore.md).

## Disposable selected-file recovery

A fresh dedicated Worker owns each selected File and ephemeral passphrase attempt.
The current-session parent owns provisional consumers and Auth. Preparation streams
bounded rows and verifies images locally without transferring them for publication.
A second pass reauthenticates against the exact first manifest and transfers images
only after the caller completes whole-group projection. Every message, held stage,
callback deadline and terminal count is checked; received image buffers are erased
after use, cancellation or rejection, including unexpected-port failures.

The shared decoder preserves its existing resource policy and server compatibility.
Native File, Worker, ZIP, image and cleanup controls pass in both browser engines.
These controls use synthetic provisional consumers; complete SQL group composition,
production asset packaging and recovery UI remain required. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## Renewable staged restore coordination

The active browser session creates one renewable owner per archive. Begin replay
renews before use; later renewal retains immutable source identity and established
selection. Session or connection loss invalidates work. The bounded writer verifies
one part and appends exact 64 KiB chunks, confirms replies, seals rows and resumes
projection from status. Selection totals describe the group; projection totals and
positions belong to each stage. Every selected stage must finish projection before
review. Known restore errors keep their specific product codes, and disposal reports
uncertainty honestly. See [coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## Data and projection before images

The selected archive owns an encrypted descriptor spool. Recovery validates every
source data stream before decrypting or decoding images, regardless of descriptor
order in the authenticated catalog. A cooperative projection callback may complete
bounded steps before images are consumed. Each step and iterator closure is bounded;
there is no whole-restore duration quota. Cancellation preserves original failures
and always disposes the spool and catalog. This boundary does not itself establish
successful SQL projection or atomic publication. See the
[ordered recovery evidence](../plans/migration/evidence/05.5-restore-image-order.md).

## Personal export screen and save handoff

The current session supplies a transient export controller. The existing passphrase
rules, independent retrieval choice and crypto Worker prepare a verified encrypted
identity without enrolling an unrelated budget key. Device preferences are included
only when explicitly selected. Retries retain encrypted material only inside the
open controller and take a fresh capture. Cancellation, dismissal and scope changes
clear the controller and revoke download access.

Registration checks the exact activated app worker, current controller and scope,
then validates its correlated one-use URL. Lookup/acknowledgment and cancellation
are bounded. A user click starts the attachment after capture release. Delivery is
reported as handed to the browser, not an operating-system save. Pending/foreign
cleanup is retained honestly. English/Spanish controls share StandardModalLayout.
See [verification](../plans/migration/evidence/05.5-personal-export-ui.md) and the
[export guide](../user-documentation/personal-export.md).

## Disposable personal export Worker

The active browser session retains Auth credentials and capture renewal. One fresh
Worker receives an active technical owner, immutable capture context and encrypted
recovery material. Strict, sequential messages permit bounded reads of that capture
and current-user image downloads. They cannot request mutations or change the source.
Transferred image bytes belong to the Worker; rejected/late parent results are cleared.
No passphrase or bearer credential is included in the archive Worker's command.

The Worker owns encrypted temporary descriptors, ZIP assembly and full receipt
verification. Its ready notice binds the offer to the exact source, captured counts
and selected key. Parent capture cleanup finishes before delivery handoff. The
retained archive remains tied to the user's session through delivery. Real progress
renews an idle deadline; there is no fixed archive-size or whole-export-time quota.

Completion is accepted only after delivery begins. A correlated terminal receipt
during cancellation proves the Worker ended without turning cancellation into
success. Shutdown remains bounded for a silent Worker. Rejected transferred ports
are closed. Cleanup preserves complete, pending and foreign outcomes; foreign
ownership is not removed. Pending owned jobs remain available to the existing sweep.
Final Worker termination also releases native ownership after cancellation or failure.
Delivery completion means bytes entered the browser stream, not that an OS save was
confirmed. Localized save controls and complete restore UI remain required.
See [verification](../plans/migration/evidence/05.5-personal-export-worker.md).

## Captured personal image access

The browser requests a short-lived image capability from the fixed image service
with the current user's credentials. The service performs current-user authorization,
creates its existing image hold and rechecks access after signing. The browser binds
the response to the captured personal object and exact MIME, size, hash and dimensions.
Only the configured project, exact image path, one token and bounded matching expiry
are accepted. The signed-byte GET carries no user or API credentials, cookies or
referrer and refuses redirects or changed response destinations.

One bounded deadline covers signing, response bodies and byte verification. Bodies
are limited before parsing; verified bytes retain caller ownership. All other owned
byte buffers and late results are cleared. Session changes stop retained readers,
release admission and cancel response bodies. This does not confer image confirmation
or publication authority. Existing current-user SQL policies remain authoritative.

Local composition now verifies all thirteen personal SQL serializers, high-precision
values, device choices, image pin/read operations, immutable capture during live edits,
encryption and independent passphrase recovery after capture cleanup. HTTP gateway
and Storage bytes are synthetic in that test; it is not hosted deployment evidence.
See [verification](../plans/migration/evidence/05.5-personal-image-download.md).

## Personal archive composition

The personal writer accepts an active capture and previously prepared/verified
recovery material. It verifies the encrypted identity digest, then validates each
bounded source fragment's identity, cursor, byte count, checksum, entity offset
and UTF-8 row framing before creating an encrypted data entry. Exact row, byte,
image and per-kind totals bind the final personal root to the capture. Values stay
in their captured representation, including decimal strings and timestamp precision.

Only fixed-shape `file-object` records use the image row collector. Its 4 KiB bound
covers UUIDs, fixed enums, bounded metadata and UTC timestamps; variable-sized user
records are streamed without a row-size quota. Completed image records must belong
to the captured user, have no budget, and identify confirmed images in ascending
order. Downloaded bytes must match exact captured metadata and checksum before
encryption. Ports receive independent metadata copies; changed expectations cannot
make altered image bytes acceptable.

At most 256 descriptors are accumulated before encrypted scratch append. After
sealing and checking counts, reverse reads build forward-linked age catalog pages
without reversing descriptor order within a page. Root creation requires exact
source totals, complete UTF-8 rows and complete scratch exhaustion. Owned plaintext
arrays are cleared on success, failure and late cancellation; immutable JavaScript
strings and cryptographic-library internals are not represented as erasable memory.

Budget and personal composition share one browser owner, ZIP writer and exhaustive
receipt/digest verification. The personal scratch key is dropped before final ZIP
verification. Capture release does not invalidate a completed archive; user-session
end does invalidate retained reads. Native job failure reasons are sanitized before
cancellation propagation so a quota error survives outer streaming cancellation.
Large name inventories retain bounded pending cleanup and continue on later calls.

This contract provides archive composition and local verification. Current-service
image reads, user-facing delivery and full streamed restore/UI composition remain
required. See [actual evidence](../plans/migration/evidence/05.5-personal-archive-writer.md).

## Encrypted temporary part descriptors

Personal archive composition can keep at most 256 descriptors per temporary batch
in the owned browser archive job's fixed `parts.bin` file. Each Worker creates a
fresh nonextractable AES-GCM-256 key; a unique 96-bit IV and authenticated capture
ID/sequence bind each record. The key is never persisted or exported. The bounded
length footer only selects bytes; authentication and strict schema validation
precede use. Sealing checks the exact acknowledged length. Reverse reads preserve
original descriptor order within each batch and require complete exhaustion.

Cancellation, failure or disposal prevents reuse. Native IO receives cancellation
immediately, with settlement bounded to ten seconds so concrete quota failures
survive owner invalidation. Late success cannot revive a closed operation. All
owned encoded/decrypted buffers are cleared; shared portable encryption now clears
its owned plaintext copy on success and failure without changing caller bytes.

The scratch file shares existing exclusive ownership, cleanup and abandoned-job
sweeping. It is not an archive entry. Final exported payloads and catalogs retain
the existing age format. This increment supplies storage for composition; it does
not claim a completed personal archive or recovery screen. See the
[verification evidence](../plans/migration/evidence/05.5-personal-part-spool.md).

## Personal export lifetime

The browser's ready session supplies a personal export lifetime manager. It accepts
only a strict begin request, reuses its exact admission identity, and renews before
allowing encryption to start. Captured metadata and content counts are immutable;
renewal may only extend the lease. The callback receives a frozen captured header,
an abort signal and a current-session/deadline check.

Personal holds renew every fifteen minutes, using a conservative window shorter
than the server's hour lease. Both monotonic and wall time are checked, including
when timers were delayed by suspension; backward clock movement also refuses work.
Each remote operation has a bounded wait. Sign-out, connection changes and caller
cancellation interrupt the consumer. A lost admission reply retains its request ID
for exact retry; it never creates a replacement capture silently.

Cleanup uses a fresh bounded signal after ordinary caller cancellation, but never
sends a request under a different or revoked session. A single bounded discard may
leave work for scheduled maintenance; this returns an unconfirmed release without
throwing away successful output. Callback failures remain the primary failure even
if disposal fails. The slot remains occupied until the cleanup attempt settles.

Budget export uses the same lifetime mechanism with its existing shorter server
lease and unchanged immutable-generation checks. Personal archive encryption and
verified browser delivery remain separate required steps.

## Immutable personal export and browser access

An authenticated personal capture copies all thirteen personal kinds and pins the
captured images in one transaction. It derives the current user and instance from
actual session authority. Explicit device choices affect only archive settings.
No passphrase, private key or bearer token is retained in the capture. The original
capture deadline and current authority must still hold when capture completes.

A request ID and normalized input fingerprint bind exact admission. The small
receipt survives snapshot disposal: retrying an old request returns its original
capture ID and never silently exports newer data. Changed input under that request
ID is rejected. Concurrent requests serialize; a repeatable-read conflict can be
retried with the same request. Another actor or instance cannot use the capture.

Reads return at most 4 MiB from one personal entity and at most 256 completed rows,
with a row/byte cursor, entity offset, SHA-256 and canonical base64. Records and UTF-8
characters may cross fragments. Shared decoding verifies exact bytes, row endings,
checksums and cursor progression before encryption. Renewal extends the capture and
its image holds together, retaining the original deadline through final checks.
A revoked session, expired lease or discarding state cannot read or revive content.

Disposal removes at most 256 combined pins, rows and session records per call and
blocks further reads immediately. Existing scheduled maintenance selects the oldest
eligible restore or personal-export stage and resumes cleanup after browser closure
or sign-out. Active captures are preserved. All private table access and helper
execution remain closed to application/service roles; only authenticated public
RPC execution is granted. The generic service job allowlist is unchanged.

The shared platform exposes personal capture, context, read, renew and discard.
It correlates responses to operation, capture, request and current user; a lost
write reply stays uncertain and a stale read is retryable. Request cleanup and
session invalidation remain guaranteed. Personal encryption, held-session browser
composition, fully verified archive delivery and localized UI follow this boundary.

## Personal source capture boundary

The private personal source reads all thirteen personal kinds for the real current
user. Explicit serializers preserve int8 and numeric values as strings, JSON as
lossless text and timestamps as canonical UTC microseconds. Native field types and
schema inventory are checked; derived search vectors, credentials and operational
tables are excluded. The source validates inert provider choices before returning
settings and refuses unknown credential-bearing fields. Unsupported confirmed
personal documents fail visibly. Pending uploads and existing encrypted backup
objects are not personal image content.

An explicit device preference object can supply language, format locale, appearance
and optional text scale for the archive. Other settings and saved navigation choices
remain intact. The device's system theme maps to the saved device appearance.
Omitted device input preserves stored settings; an explicit device object with no
text scale removes only that saved scale from the archive. Live settings are never
modified by this preparation. Malformed display/device values are refused.

The source checks actual current session authority before and after reading and
remains closed to application and service roles. Migration 0110 composes it into
the immutable capture and public read boundary described above. Encryption and
verified browser delivery remain required for complete personal export.

## Authenticated restored-image delivery

The browser session exposes a bounded upload for one staged image. It snapshots
indexed bytes before asynchronous work, validates the signature and 2 MB bound,
sends the current user's credentials and checks completion against the exact
source/stage identifiers, MIME, byte count and SHA-256. Session or connection loss
cancels requests; a dispatched uncertain write retains its exact retry input.

The binary restore-image endpoint first prepares the reservation through a
current-user RPC. Only then can it read or upload the immutable private object.
Successful new verification requires actual stored readback through the pinned
image decoder, matching signature, dimensions, MIME, size and digest. A lost upload
response is recoverable only through exact stored readback. Existing verified work
replays without uploading again. Service credentials never reach the browser.

Service-only attestation stores matching byte evidence without marking an image
verified. It checks active ownership, instance and the whole selected staging
lease. The final authenticated confirmation requires the actual current Auth
session and matching evidence. It retains the original image deadline even when a
concurrent request renews staging; expiry during verification rolls back. Deleted
sessions may leave isolated evidence but cannot confirm it. No file metadata or
financial row becomes live before the separate atomic publication. Abandoned
reservations use the existing bounded cleanup and non-reuse rules.

## Durable current-session restore commits

After staging, mapping, image verification and explicit preference review, the
current user submits the target stage, immutable request ID and both preference
choices with their current fingerprint. Admission requires the configured, owned
and active SQL schedule. It locks the whole selected group, preserves the earliest
old expiry through final checks, and records a personal restore job plus a durable
receipt. Overlapping active jobs are refused. No access token or passphrase is
stored with the request.

The existing SQL scheduler claims one restore in one transaction and executes it
on a later tick. HTTP pending/backoff does not block that SQL path. A private
transaction-ID-bound context carries only the actual admitted job, token and fence;
restore helpers derive the actor from its captured session and recheck live user,
membership, instance, session expiry, selected archives and claim deadline. Caller
claims, temporary tables and custom session settings cannot create that context.
The generic service claim API does not acquire restore work.

The native graph, restoring-owner access, explicit personal choices, revisions,
publication receipt and successful job settlement commit together. Late failure
rolls all publication effects back before recording failure. Transaction loss leaves
the durable running claim for another scheduler tick. Cancellation before execution
wins; cancellation after success preserves the committed result. Active selected
stages require cancellation before user disposal; expired cleanup stays bounded.
Exact admission replay returns its original job after stage purge. Completion reads
require the current owner and instance and return correlated job/publication facts.

The shared restoreJobs capability validates submission and completion, rejects
unavailable local execution, scopes every request to its user and connection, and
preserves uncertain exact retry behavior. Closing before admission leaves live data
unchanged. Closing after committed admission does not revoke a valid session or
stop the independent job. Signing out or losing actual authorization prevents
remaining execution. Browser image/service orchestration and the complete recovery
screens are separate required work.

## Lease extension deadlines

Append retains the original stage deadline. Whole-selection renewal retains the
earliest original deadline among all selected archives. After extending leases
and completing post-write authorization checks, each operation checks that original
deadline against actual wall-clock time. Expiry rolls back the whole statement,
including fragments, rows, receipts, progress and every selected lease extension.
Exact append replay remains idempotent and does not extend its lease. A failed
extension remains eligible for bounded expiry cleanup.

## Current restore session authority

Restore preparation and publication require a currently active Auth session,
instance membership and the correct stage actor/instance. Session creation,
updates and deletion take the same identity statement lock as user and membership
changes. A transaction with an older REPEATABLE READ snapshot must retry instead
of authorizing a session already revoked by another transaction.

The private restore actor helper reuses existing mutation authorization and then
checks the actual session's not_after against clock_timestamp. This additional
check prevents long native trials or publication from retaining authority merely
because the session was valid when their SQL statement began. Post-write failure
rolls back rows, revisions, receipts and staging disposal together. Service cleanup
of expired/discarding stages remains independent of the former user's session.
No JWT claims are created, no identity is accepted from the browser, and no
service execution grant is added by this authority fix.

## Authenticated staging preparation

A current hosted instance member prepares restores through fn_restore_stage and
the platform RestoreStagingCapability. The strict operation set is begin, append,
finish, select, project, review, status, renew and discard. No request accepts a
caller identity, plaintext passphrase, image-verification claim or publication
operation. Source-budget permissions are not imported or required: valid imported
budgets receive new identities and later explicit restoring-owner access.

Append accepts at most 65,536 decoded bytes with canonical base64 and exact offsets.
Exact retries return original progress. Finishing requires all declared rows;
selection composes source validation, immutable destination mapping, historical IDs
and inactive actor attribution. Projection processes at most 64 rows per request.
Review performs the existing rolled-back native trial, requires verified images,
and reports the current preference fingerprint. It never claims publication.

Status exposes per-kind byte/row progress, source/generation IDs, selected stage
IDs, projection offset and lease expiry, without row payloads or credentials.
Renewal checks every selected archive before extending any lease and cannot revive
expired work. Disposal uses existing bounded 256-record cleanup and preserves
published-image protections. Private maintenance-only controls remain unavailable.

Every request uses current membership and the existing identity transaction lock.
Stages are scoped to their actor and current instance. The shared adapter validates
strict responses and operation/stage/request correlations, aborts stale generations,
releases admission/timers and preserves uncertain outcomes for exact retries.
Native execution of this hosted capability remains unavailable. The existing
service boundary must independently compose image-byte attestation and durable
publication before browser recovery is complete.

## Inert historical actors

Budget attribution records preserve a source-budget namespace and source-actor ID.
They have no authentication/user link and grant no access. All sixteen retained
actor fields have an explicit alternative protected by a same-budget foreign key.
The two required actor fields continue to require exactly one live or inert actor;
requester uniqueness covers both alternatives. Attribution identities cannot change.

Normal authenticated writes replace a superseded historical last modifier with the
actual current actor. Unchecking an item clears only its historical checker while
preserving creator/assignment attribution; explicit conflicting alternatives fail.
Historical identity remains independent of users and membership deletion. Complete
budget deletion cascades safely, while isolated attribution deletion cannot orphan
retained history. Export uses fixed explicit fields and schema/reference profiles.
The prerelease content profile advances with this schema; compatibility with older
unreleased profiles is not claimed. Source actor binding and atomic publication
remain required. See [evidence](../plans/migration/evidence/05.5-portable-attribution.md).

Original actor bindings are keyed by selected source stage and original actor ID.
A selected attribution row is reused only when its source-budget namespace and
source-actor ID match exactly. Actors inherited from an earlier origin retain that
namespace; matching current-login UUIDs never establish authority. A partial origin
index supports that exact lookup. Source rows stay unchanged. Actor allocation and
key reads authorize the full immutable selected group and recheck lease validity.

Collision checks work in either allocation order across staged resources, historical
aliases and actor bindings, with exact selected-row reuse preserved. These checks
are not live-ID reservations; publication must recheck collisions atomically.
Bindings are deleted first within the existing total 256-record cleanup bound, and
their foreign key prevents premature session deletion. See
[actor binding evidence](../plans/migration/evidence/05.5-portable-restore-actors.md).

## Provisional budget projection

Projection reads only previously validated and mapped source rows from an authorized
budget stage. It applies allocated primary keys, scoped retained references, current
restoring-user ownership and inert actor alternatives. It includes budget fields
without catalog foreign keys and two parent references represented through composite
foreign keys. Original attribution source namespaces stay opaque and unchanged.

Historical account, category, parent, transfer-account, schedule and flow IDs are
remapped inside snapshots without changing labels, timing or numeric values. Known
occurrence override references map to selected resources; unknown override fields,
invalid values and missing resource dependencies are rejected. Native snapshot
CHECKs remain valid after mapping. Ready/error bank connections become `needs-auth`;
disabled connections stay disabled and excluded credentials never reappear.

Original rows are untouched and projection remains provisional. Other retained JSON
is preserved at this layer; personal JSON semantics still require review before
publication. Shopping closeout facts, saved import interpretation and receipt
proposals now use the strict shared contracts described below. Financial triggers, image verification, regenerated
derived search fields and atomic publication remain
required. Projection alone does not grant visibility or establish complete recovery.
See [evidence](../plans/migration/evidence/05.5-portable-budget-projection.md).

## Retained shopping closeout facts

A closeout snapshot contains exactly the original `name` and `quantity`. Quantity
is either unknown (`null`) or positive decimal text with at most eight fractional
places, bounded by the existing 9,007,199,254,740,991 quantity maximum. Decimal text,
including trailing zeros, survives unchanged; numeric coercion and rounding are
forbidden. Names retain their original whitespace and Unicode, while blank values
and invalid database text are rejected. Unknown snapshot fields are not discarded.

Projection validates these frozen facts independently of the edited live item.
Existing scoped mapping still remaps the associated receipt and list; original
snapshot facts, actual signed price and planned nonnegative price remain unchanged.
An item with no closeout receives no invented snapshot. Invalid facts reject the
whole projection batch, including earlier rows in that batch. Native validation
recomputes projection and therefore refuses altered private staging as well.

The pure shared schemas and authoritative private SQL validator agree on positive,
negative, null, shape, precision and safe-range boundaries. This implements restore
validation, not shopping closeout mutation/UI or all remaining JSON contracts. See
[closeout evidence](../plans/migration/evidence/05.5-restore-closeout.md).

## Saved import interpretation

The shared version-1 import-options contract stores explicit parser choices only.
CSV choices retain encoding, source-locale evidence, delimiter, skipped preamble
rows, header presence, column mapping and date/number conventions. Amount mapping
uses one signed column with an explicit positive direction, or separate debit and
credit columns. Date/description/amount columns are distinct; balance cannot reuse
any of them. Reference and source-ID roles can intentionally share a column.
Counters and indices remain safe integers with no silent floating-point rounding.

Date choices distinguish ISO, numeric order and English/Spanish textual months.
An explicit two-digit-year start defines a 100-year window from that year through
start plus 99; a null window does not authorize a guessed pivot. Number choices
record distinct decimal/group separators, parentheses, trailing-minus and currency
notation decisions. Source-locale text is retained evidence, not a substitute for
those explicit choices. OFX/QFX settings retain encoding and a recognized named
timezone. Supported encoding labels are UTF-8, UTF-16LE, UTF-16BE and Windows-1252.
These are saved-choice contracts; format parsing remains a separate phase-09 task.

Empty settings remain exactly empty and do not grant parsing defaults. Configured
settings must match the file source format; manual/provider sources accept no file
interpretation. Unknown keys, including credential or authority fields, are refused.
Projection preserves valid choices unchanged, aborts the whole current batch on
invalid settings, and native revalidation repeats the guard. Native SQL examines
exact JSON numbers before conversion, including fractions near the safe-integer
boundary that an ordinary JavaScript decode could round away.

Raw snapshot capture and row framing remain independent and lossless. Their
large-record/arbitrary-precision fixtures still pass; a captured arbitrary object
does not automatically qualify for semantic restoration. No rows are silently
rewritten or discarded to make the semantic check succeed. See
[import interpretation evidence](../plans/migration/evidence/05.5-restore-import-options.md).

## Retained receipt proposals

The shared version-1 body preserves proposed categories, flows, routing rules,
amount revisions and obsolete-flow review facts. The containing record owns
currency, input revision/digest, provider and taxonomy/schema versions. The body
cannot embed identity, credential or execution authority. All objects are strict;
unsupported versions and incomplete bodies fail rather than receiving invented
defaults. A complete empty proposal is valid.

Labels preserve their original database-valid text and whitespace. Cadence is
weekly, monthly, quarterly or yearly; amount basis is fixed or variable. Amounts
are nonnegative safe integer minor units, independent of currency precision.
Receipt evidence retains its count, ordered first/last dates, observed total and
up to three period totals; the aggregate must also remain a safe integer. Zero
receipts require null dates. Preview counts retain the supported three-period
window. These are cached review facts, not permission to recreate backdated events
or apply a suggested amount without current financial validation.

Proposed category/flow references are unique positive safe integers. Categories
have at most one parent target; a proposed parent must be a top-level proposed
category. Flows select exactly one existing or proposed category. A routing rule
selects at most one existing/proposed flow; both targets null preserves an ignored
rule. Rule keys are unique within merchant/product kind. Amount revision and
obsolete-flow entries are unique by their flow/schedule pair, with no pair in both
sets. PostgreSQL validates exact JSON numbers before any floating-point decode.

A single private reference extractor enumerates existing parent/category, rule
flow and update flow/category/schedule identities. Historical allocation reuses
selected live resources' destination IDs and allocates replay-stable inert aliases
for deleted resources. Every reference occurrence is rewritten consistently; names,
amounts, dates and proposed numeric references remain unchanged. Original authors
continue through inert attribution. No Auth users, grants, live resources or jobs
are created by validation/projection, and the actual financial trial rolls back.
A restored cache entry cannot serve as a fresh actionable request. Future receipt
sync must require new actor-bound authorization, current input revision and live
resource/financial checks before applying reviewed suggestions.

Allocation and projection authorize the full immutable selection, preserve collision
checks and recheck leases before commit. Invalid bodies abort current allocation or
projection without discarding the lossless source. Native validation recomputes the
body and mapped output, rejecting private staging tampering. The extractor uses the
existing set-of-JSONB catalog contract; no private helper is executable by client
or service roles. Generic snapshot capture/framing remains lossless and separate
from semantic eligibility. See
[proposal evidence](../plans/migration/evidence/05.5-restore-receipt-proposals.md).

## Saved display choices

Display preferences accept exactly an unspecified empty object or a version-1
object with optional text scale and default budget destination. Omitted choices
remain omitted; restore never fills defaults. Text scale reuses the frontend's
existing 0.75 through 2 range, including supported fractional values. PostgreSQL
checks original numeric bounds before floating-point conversion.

Budget destinations are typed planner/calendar choices or a supported report ID.
They never carry arbitrary URLs, route text, resource IDs or execution authority.
The retained report set covers subscriptions, account balances, categories,
unresolved expenses, cash-flow bars/diagram and the personal receipt overview,
spending, price, store/savings and recap screens. Removed community comparison
reports and non-destination menu group headings are not accepted.

Personal projection preserves valid choices exactly and rejects unknown fields,
unsupported versions and malformed destinations atomically. Native revalidation
recomputes this guard and the exact projected values. Existing live settings remain
untouched: choosing how to merge or replace settings is still a publication concern.
This increment does not connect the current browser preference store to personal
export, add navigation UI, or complete planner/chart/provider preferences. Those
consumers must adopt the retained contracts when implemented. See
[display preference evidence](../plans/migration/evidence/05.5-restore-display-preferences.md).

## Saved planner choices and account columns

Planner preferences accept an unspecified empty object or version-1 choices for
grid/calendar view, a one-to-five-year forecast and optional grid layout. An ordered
column list preserves field/account identity, visibility, width, flex sizing,
pinning and sorting. Grid sizing retains flex/automatic sizing and whether an
initial automatic sizing has occurred. Omitted values stay omitted; nullable column
state remains distinct from absence. Unsupported system-only columns, duplicate
column identities, duplicate sort positions and sort positions without a direction
fail. Exact positive layout values and integer counters remain within safe bounds.

Stable field columns identify type, category, name, account, amount, due date,
status and automatic payment. Account-balance columns explicitly identify both
source budget and account, independent of row order or display names. The source
budget must appear exactly once in the immutable selected restore set. An existing
live destination budget is not a substitute for that selection. Equal old account
IDs in different selected budgets remain distinct.

One private account-reference extractor feeds historical allocation and personal
projection. Selected live account rows reuse their destination IDs; deleted accounts
receive stable historical aliases within the selected budget stage. Projection maps
both budget and account identities, preserving all other layout facts. Missing
accounts become explicit `historical-account` columns. That variant stays inert
when a later restore includes a live row with a matching source ID; UI consumers
must never activate it by looking up the ID. Active and historical variants for the
same budget/account pair cannot coexist as duplicate columns.

All selected stages are authorized before mapping and rechecked before completion.
Missing source budgets, invalid settings, collisions and late expiry abort the
current transaction without losing earlier staging. Native revalidation recomputes
the mapped layout and rejects altered source or output. Current settings, accounts,
budgets, grants and jobs remain untouched; no publication/merge choice is implied.
The reference extractor and selected-budget resolver stay private. See
[planner preference evidence](../plans/migration/evidence/05.5-restore-planner-preferences.md).

## Saved chart choices and account visibility

Chart preferences accept unspecified `{}` or strict version-1 partial choices.
Supported report IDs and daily/weekly/pay-period/monthly/quarterly/yearly periods
are explicit. Account-balance, cash-flow bars, unresolved-expense, category and
Sankey charts retain hidden account lists using source-budget/account pairs.
A shared account-reference schema and one private family dispatcher keep planner
columns and chart visibility consistent. Duplicate pairs within a list fail;
active and historical variants do not create separate identities.

Optional settings preserve legend dimensions (zero means collapsed), trend and
normalization toggles, date-range/event/name choices, category/Sankey display
levels, Sankey labels/amounts/percentages, receipt spending department/store grouping
and receipt price receipt/product labels. Sankey layout fields explicitly use em
units. Percent precision is zero through four; padding is 0.9375 through 3.75 em,
node width 0.625 through 12.5 em and column spacing 6.25 through 31.25 em. When both
width and spacing are retained, spacing must be at least width plus three em.
Exact numeric validation prevents fractional boundary values from rounding into
validity. Omission stays omission; restore invents neither defaults nor legacy units.

Every account reference resolves through exactly one explicitly selected source
budget. Planner and chart references share stable destination aliases. Identical
old account IDs in different budgets remain distinct. Missing accounts become
historical-account references; already historical variants remain inactive even
when selected source data contains matching live IDs. UI consumers must honor the
variant. All other choices remain unchanged, and native validation recomputes the
projection before accepting the selected graph. Invalid values, unavailable source
budgets, foreign authority or late expiry roll back the current batch. Live settings
remain unchanged pending explicit publication conflicts/merge choices.

The pure extractors are private hardened invoker functions. No saved preference
contains credentials, routes or permission to make a provider call. Browser-local
preferences still need composition with personal export and application settings.
See [chart evidence](../plans/migration/evidence/05.5-restore-chart-preferences.md).

## Saved personal provider choices

Provider preferences accept unspecified `{}` or strict version-1 partial choices.
The optional selected provider is OpenAI, Anthropic, Gemini or Ollama. Each provider
may retain separate model identifiers for structured data, vision and image
generation. Identifiers use nonempty printable non-space ASCII and remain exact:
no trimming, case conversion, fallback selection or inferred default occurs.
Omitted models and empty provider sections remain distinct. There is no commercial
model-count or identifier-length quota in this retained format.

These are saved choices, not evidence that a model exists, remains available or
supports a capability. Even a saved image-generation choice requires fresh runtime
capability checks before use. Model enumeration, live capability discovery and the
provider wire protocol remain phase 08 requirements. The saved format does not
carry keys, secret references, owners, authorization, endpoint URLs, custom headers,
configuration success or cached capability attestations. Local endpoint permissions
and personal credentials must be configured separately after recovery.

Personal projection validates the original JSON and preserves every permitted
choice while remapping settings ownership. Native selected validation recomputes
the projection and refuses changed source or output. Invalid preferences, revoked
authority or late expiry roll back the current batch and cursor; existing personal
settings stay unchanged. The validator is a private hardened invoker function.
No provider request, credential reuse, model probe or capability grant occurs.
See [provider evidence](../plans/migration/evidence/05.5-restore-provider-preferences.md).

## Retained bill-due notification digests

A version-1 digest preserves its date, lead window, ordered bill snapshots and
currency-specific totals. Each bill retains a budget snapshot, flow snapshot,
currency, nonnegative integer minor-unit amount and due date. Repeated occurrences
of the same flow remain distinct ordered entries. Names are retained facts, not
lookups of current resource labels. Empty digests and zero-value bills remain valid.

Totals are checked independently for every currency with exact integer arithmetic.
Missing, duplicated, invented or overflowing totals fail. A digest never adds
amounts across currencies, applies exchange rates or derives a historical amount
from current flow data. Selected source budgets must have the retained bill's
currency; restore refuses a mismatch instead of converting the amount.

Active budget references map only through an explicitly selected source budget.
An unselected budget becomes a historical-budget reference and its flow becomes
historical-flow, preserving the original inert IDs. A selected flow maps only
within that same source budget stage; an unavailable flow becomes historical-flow.
Previously historical references remain inactive even if a selected source now
contains the same ID. An active flow under a historical budget is invalid. This
matches the existing notification policy of retaining unavailable source identity
as inert history rather than borrowing an unrelated live destination.

Native selected validation recomputes these mappings and totals. Invalid source or
projected data, missing authority and late expiry abort the current batch and its
cursor. Current notifications, settings, budgets and flows remain unchanged.
All helpers are private hardened invoker functions. Future notification navigation
must honor historical variants and recheck current access. This increment validates
bill-due parameters only; other notification kinds, scheduling and delivery remain
separate requirements. See [digest evidence](../plans/migration/evidence/05.5-restore-notification-digest.md).

## Retained invitation, access, bank and receipt notices

Thirteen version-1 notice payloads retain invitation/access changes, budget updates
and deletion, member departures, ownership changes, bank authentication/restoration,
receipt price/annual recap and account-removal notices. Each kind has a strict
payload. Actor snapshots contain an explicit historical-user marker, an original
UUID or unknown/null identity, and a retained label. They never resolve to current
membership, permissions or a new Auth identity. Recorded permission changes and
accepted/declined responses remain historical facts; top-level invitation IDs are
still deactivated by personal projection.

Labels, product identifiers, merchant names and optional omissions remain exact.
Receipt amounts use nonnegative integer minor units and a supported currency.
Annual years and counters are bounded integers. Unknown fields, active actor kinds,
embedded credentials, links, unsupported roles/reasons, null optional values and
unsafe counters fail. Saved bank reasons distinguish required login, withdrawn
permission and an ended connection; old commercial lifecycle reasons are excluded.

Bank references map only within an explicitly selected source budget and its
matching connection row. Missing or unselected connections become historical-bank-
connection references with original IDs. Previously historical references stay
inactive even if a selected live row has the same ID. Connection notices do not
reconnect an integration: restored bank rows still require fresh authorization.
Price notices must match a selected source budget's currency; unavailable budget
identity remains historical without converting the archived price.

Unchanged parameter JSON retains its original text. Only a changed bank reference
requires serialization of the projected JSON. Native validation recomputes the
result; malformed payloads, source/output tampering or lost authority roll back the
current batch and cursor. Current notifications, users, grants and credentials
remain untouched. Private validators and projectors are hardened invoker routines.
Bill-due digests use their separate contract; system-message link validation remains
pending. See [notice evidence](../plans/migration/evidence/05.5-restore-notification-notices.md).

## Retained system-message text

System notification parameters use a strict version-1 object with optional `title`
and `message` strings. Missing fields and empty strings remain distinct and are
preserved; presentation supplies its translated fallback title or empty body.
Whitespace and Unicode text are retained exactly. NUL and unpaired surrogates are
not PostgreSQL text. Text resembling markup or a URL remains literal text and must
be rendered through normal text nodes, never HTML or automatic navigation.

The approved behavior displays title/message and has no system-message action
footer or producer/consumer for the former schema-only `actionUrl` field. The new
portable contract therefore accepts no action URL, route, HTML, identity, credential
or permission field. Unknown fields fail validation rather than being discarded.
This does not add external navigation or alter invitation-specific action behavior.

Migration 0098 privately validates system parameters before personal projection.
Original parameter text is unchanged. Native selected validation recomputes the
same check and catches raw or projected tampering; the batch remains atomic and
rechecks current authority. It publishes no notices, settings or financial data.

## Retained theme appearance

Theme data uses a strict version-1 object containing complete `light` and `dark`
variants. Each has named `colors`, `typography` and `grid` objects. Required palette
and grid fields are retained; optional disabled/income colors, the 8–12 entry chart
palette, grid borders/backgrounds and typography adjustments remain absent when
not supplied. Font names retain the supported ASCII letters/digits/space/hyphen
syntax and 1–50 character bound. Heading/body size remains 75–125; weights remain
100–900, including fractional choices. No default or numeric rounding is applied.
The nullable style preset accepts the twenty retained preset identifiers.

Colors accept the 148 named colors plus transparent, the four supported hex lengths,
and retained comma-separated RGB/RGBA/HSL/HSLA forms. RGB channels use matching
integer or percentage units; hue is 0–360, percentages 0–100 and unit alpha 0–1.
Numeric tokens must parse completely, with exact decimal bounds. The retained
subset excludes variables, nested expressions and declarations. CSS whitespace is
only tab, line feed, form feed, carriage return and space. Broader text whitespace
is rejected because both browser engines reject those color values. The
[CSS color syntax](https://www.w3.org/TR/css-color-4/#legacy-color-syntax) supports
the comma-separated unit rules; the contract intentionally retains its existing
bounded subset rather than adding every CSS color feature.

Migration 0099 validates complete theme data and presets during personal projection;
native selected validation recomputes it. Eligible original JSON text, decimal
precision and optional absence remain unchanged. Theme prompts have no supported
producer/consumer in the approved behavior: their existing lossless JSON/null data
remains inert and is never interpreted as markup, a provider request or authority.
A complete theme fixture replaces arbitrary JSON for successful projection. Existing
arbitrary-precision staging checks retain their original JSON explicitly; a new
control confirms ineligible themes stage unchanged but fail semantic projection.

This boundary does not publish assets, select a theme, apply CSS, fetch fonts or
satisfy the later accessibility/font catalog and offline-script gates. Actual UI
application remains behind the shared appearance feature and its validation.

## Interrupted source operations

Recovery restores data, not the execution authority of source jobs. Migration 0100
projects an import batch in `committing` to `review` and a receipt batch in `running`
to `pending`. Counts and retained financial/source facts remain unchanged. A fresh
explicit operation is required to continue work; publication does not enqueue jobs
or reconnect providers.

An icon in `generating` becomes `generated` only when both its retained image
reference and prior generation timestamp exist. Otherwise it becomes `pending`.
The obsolete in-progress attempt's error is cleared; image references, timestamps
and other retained metadata remain. Incomplete prior image data is preserved without
claiming a successful generation. Missing required source image dependencies still
fail rather than being dropped, and actual image-byte verification remains mandatory
before publication. Stable pending/generated/failed icons retain their existing
state and historical error.

All other batch states remain unchanged. Original staged state and payload are
preserved. Native and financial validation recompute the normalized projection;
reinstating an old running state is treated as corruption. Current authority,
atomic batch rollback and exact retry receipts still apply. No job, credential or
provider request is created by this normalization.

## Durable projected rows

A scoped cursor processes at most 64 rows in one transaction. Each projected payload
and key is written together without modifying the original row. Database constraints
reject incomplete pairs, changed allocated IDs and duplicate projected keys. Counts,
cursor progress and the last write receipt commit with the rows. Exact last-batch
retries return the same receipt without advancing; stale/ahead cursors conflict.
Terminal reads preserve the final write receipt for a late acknowledgment retry.

The helper authorizes every selected stage before work and after writes or replay.
A failure in a later row or late lease expiry rolls back the entire current batch;
previous committed batches remain provisional. Independent sessions resume from
committed progress, and concurrent retries serialize to one receipt. Only the
requested stage changes. Existing bounded purge removes projected output with
its original rows. `projected` means this private stage is complete, not that data
has passed financial/image validation or has been published. See
[evidence](../plans/migration/evidence/05.5-durable-budget-projection.md).

## Native projected-row validation

The private provider requires every staged row to have a projected payload/key and
matching committed progress before supplying source rows and synthesized inert
actors. The validator recomputes each projection, checks the exact catalog profile,
and uses actual native table definitions for CHECKs, unique indexes, defaults,
domains and precision. Exact JSON numbers and literal JSON null survive native
conversion. Scoped alternate product keys receive the same complete reference
checks as primary keys; unrelated live rows cannot satisfy missing dependencies.

Occupied destination IDs, altered output, incomplete counts and unknown schema
changes fail before publication. Every selected lease is checked before and after
validation; failure removes owned temporary work without disturbing unrelated
temporary objects. No live data or access grants are written. Live financial
triggers and retained opaque JSON semantics remain
required, as do verified images and atomic publication. See
[evidence](../plans/migration/evidence/05.5-projected-budget-validation.md).

## Personal projection and notification history

All thirteen personal kinds use allocated IDs and restoring-user ownership. Exact
scalars, JSON text and source rows remain intact. Settings, icons, overrides, photos
and product evidence resolve through explicitly selected sources, with complete
composite ownership checks. Last-selected budgets and budget ordering still require
selected budget recovery sets; unavailable required dependencies fail visibly.

Notification budget references map to a selected restored budget when available.
Otherwise the original UUID moves to a separate inert historical field, leaving the
live link empty even if the same UUID exists at the destination. Invitation IDs
always move to a separate inert field; no invitation, secret, grant, user or push
endpoint is restored. Earlier historical alternatives remain unchanged. Native
CHECKs forbid simultaneous live/historical links. Retained kind-specific notification
parameters still require semantic review before publication.

Both source scopes share one bounded projection cursor and exact retry protocol.
Native validation includes every selected stage, synthesized inert actors and the
personal dependencies referenced by budgets. Missing/partial output and duplicate
projected keys across personal origins fail rather than implicitly merging settings.
All wrappers authorize the group and lock it in stable order. Native CHECKs, exact
values, composite/alternate keys and selected-budget ownership are checked together.
Existing personal settings and live assets remain untouched. Financial triggers,
remaining JSON semantics, image bytes and atomic publication are separate gates.
See [evidence](../plans/migration/evidence/05.5-portable-personal-projection.md).

## Rollback-only native financial trial

A private trial first validates the complete selected projected graph. Its fixed
43-kind order covers budget entities and their personal asset/image/product
dependencies; personal settings, ordering and inbox publication remain separate.
Every trial write occurs inside a subtransaction that is rolled back even on success.
The result is never an authorization token or publication receipt. A later commit
must revalidate current authority, complete data and verified image bytes.

Actual native triggers validate category depth, receipt ancestry, file reference
state and financial currency guards. Known nullable receipt ancestry and bank-match
cycles are detached only while inserting, then restored before validation. Deferred
source/transaction and inert-actor relationships are forced before acceptance. The
caller's previous constraint mode survives rollback. Existing account totals,
monetary bounds, schedule timing and open-occurrence context functions verify actual
native rows without applying balance effects again.

Retained native values are compared after trigger execution, including exact JSON,
integer composite keys and the permanent currency decision. Derived search documents
and language normalization use native triggers. A source claiming an unlocked currency
while containing financial data is rejected. Only confirmed image metadata is eligible;
this does not prove stored image bytes. Late expiry, occupied IDs, trigger failures
and early matching rollback signals fail safely. Existing rows, grants and staged
source/projection data remain intact; owned temporary work is removed. See
[evidence](../plans/migration/evidence/05.5-native-restore-trial.md).

## Shared native graph materialization

Migration 0101 extracts the existing 43-kind native financial write path into one
private invoker function. It validates the current selected projection, writes in
dependency order, completes retained cycles, runs actual native triggers and
financial checks, compares every retained native value and rechecks authority.
Its owned temporary table is removed before a successful return. Failure rolls
back the function statement's writes with the caller's transaction.

The financial-validation function calls this same writer inside its existing
mandatory rollback subtransaction, preserving its `native-validated` result and
leaving no live data. An unrelated exception using the private rollback SQLSTATE
must propagate rather than be mistaken for success. Direct internal materialization
writes actual rows inside the caller transaction and returns `materialized`, which
is not a recovery completion receipt. It does not supply idempotent publication;
a repeated direct call must fail on occupied destination IDs.

Neither function is executable by browser or service roles. Final publication must
supply verified image reservations, restoring-owner access, explicit personal
preference conflict handling and durable authenticated receipts before committing.
Personal settings, budget ordering and inbox/preferences remain outside the 43-kind
writer. Existing rollback-only validation does not gain publication authority.

## Explicit current preference decisions

Before publishing a selected personal recovery set, obtain a fresh private review
of the destination user's settings and notification preferences. The review binds
an exact SHA-256 fingerprint to the current actor, instance, target stage, immutable
selection and complete current native preference rows. It includes missing rows,
version/timestamp facts and the ordered unversioned notification-kind overrides.
Timestamp serialization uses function-local UTC and restores the caller timezone;
identical preferences have the same fingerprint across SQL session timezones.
The digest is a conflict check, never authorization or a substitute for rechecking
the current session, membership and every selected stage.

Both choices are required: `settings` and `notifications`, each `keep-current` or
`use-backup`, plus `expectedSha256`. Unknown fields and implicit merge choices fail.
A budget-only selection accepts only keep choices. More than one selected personal
origin fails instead of selecting an arbitrary settings row. Any current snapshot
change requires a new review through the existing version-conflict error. Changes
to another user's preferences do not conflict.

All three preference relations take the existing identity lock before statement
writes. This protects absent rows and unversioned kind overrides as well as normal
updates, and the existing real revision update rejects stale Repeatable Read
snapshots. The private guard retains that transaction lock for later atomic
publication. It neither changes preferences nor grants a publication capability;
publication must apply the explicit choices and advance live versions in the same
transaction. A review or valid decision alone is not a completed restore.

## Atomic private publication

A private publication request supplies a request ID, target stage and the explicit
current-preference decision. Its single transaction verifies all selected image
reservations, invokes the shared 43-kind native writer, grants restoring-user owner
access to each new budget, applies the remaining personal rows and rebuilds live
revisions. Any native failure, conflict, expired selection or lost current authority
rolls back the complete operation, including the receipt and cleanup transition.

`keep-current` preserves destination settings or notification preferences exactly.
`use-backup` applies the selected source values with a fresh live version and update
time; it never resets an existing version to the archive's old version. An absent
archived notification-preference row explicitly resets that category to native
defaults, while preserving a monotonic destination version. Its complete kind-
preference set replaces existing overrides, including an empty set. Inbox rows are
restored as inert history independently of the notification-preference choice.
The transaction creates no notification delivery, source job or provider request.

New budgets receive only restoring-user owner access. Source ordering is retained;
new budgets without source ordering receive the native zero rank. Current budgets,
assets and permissions remain untouched. Affected theme/icon operational revisions
advance. Exact native values are checked after writes; only intentionally fresh
preference versions and timestamps differ from projected source values.

The private actor/instance-bound publication receipt survives staging purge. Exact
retries return the original result after current authentication and membership
checks, even after preference edits or changed budget access. A receipt grants
nothing and never recreates lost access. Changed request content refuses. Selected
stages become discarding only in the same commit, and immutable live file metadata
continues to block retired-stage image cleanup.

A personal `restore` invalidation marker contains identifiers/revisions only. The
shared browser session reboots its prerequisites after an authorized cursor sees
the marker, or when missing cursor history requires a full resync. That starts a
new user/instance generation and disposes old subscriptions and caches while
retaining the mutation journal. The new baseline includes the committed revision.
Current device preference overrides remain independent; their explicit personal
archive export/import composition is still required. The private helper has no
application or service execution grant and is not public restore submission or a
worker-authority boundary. Those remain separate required composition steps.

## Private restored image reservations and cleanup

An image reservation binds the staged source file, allocated destination identity,
and full metadata after verifying its stored projection against the current source
and selected authority. Both personal and budget images use this same protocol.
Only confirmed image sources qualify. All selected stages must remain authorized
and current; the shortest selected expiry bounds each returned work record.
Reservations and verification receipts remain private. No live file metadata,
signed image read, user access or complete restore is published by these helpers.

A trusted verifier must read the immutable stored image, decode it using the existing
image boundary and compare MIME type, byte count, digest and dimensions before SQL
attestation. The SQL helper accepts exact metadata only after reservation, and keeps
the first verification time across retries. It grants no client or service role
direct helper/table access. The trusted upload/decoder runtime now composes these checks as described below;
SQL metadata receipts alone are not actual byte-verification proof.
Completion checks every selected stage, every projected file and every reservation
against the manifest counts and current metadata. It is not a publication receipt.

Cancellation removes at most 256 private records per call and records each image ID
for later deletion before discarding its reservation. Cleanup identities have no
foreign key to the stage and survive its removal. A fenced 30-second claim admits
one eligible image at a time, refusing any active reservation or live file row.
Failed attempts back off to at most five minutes; observed absence schedules another
check after an hour and never discards the identity, because uploads can arrive late.
Stale claims, late expiry and changed eligibility cannot acknowledge deletion.

Every file insert takes the existing identity lock before row work. Retired image IDs
are permanently non-reusable, preventing a delayed storage deletion from reaching a
new unrelated file. Active reservations admit only their exact confirmed native row,
including rollback-only financial trials; ordinary pending uploads cannot occupy an
allocated restore ID. After publication, live metadata blocks restore cleanup even
when staging is purged. Final publication still must verify the full graph, current
authority, actual image attestations and all remaining JSON semantics atomically.
See [evidence](../plans/migration/evidence/05.5-portable-restore-images.md).

## Restored image byte processing

One platform step binds an authorized private image reservation to immutable Storage
and the existing trusted image decoder. Work includes the exact source/destination
IDs, full metadata and shortest selected expiry. Cancellation and lease checks guard
each effect and receipt. A committed verified reservation resumes directly. Otherwise,
the step reads its allocated object; only proven object absence permits source-image
validation and immutable upload. Corrupt existing bytes never trigger an overwrite.

Inputs must be ordinary bounded byte buffers matching the declared count. Indexed
snapshots isolate validation from caller mutation; copied work records isolate ports.
The existing decoder validates actual source pixels, dimensions, MIME and digest.
After upload, actual stored bytes are read and decoded again before SQL attestation.
An uncertain upload response is recovered only by exact durable readback. Verification
receipts must match every identity, metadata field and selected expiry. Revocation
at the SQL boundary denies attestation, while interrupted or late bytes remain tied
to private reservation/cleanup ownership.

Storage uses the existing fixed-project credential and response lifecycle. Paths use
only allocated UUIDs in the image bucket. Uploads disable upsert, bind count/container/
digest and accept only an exact returned key. Readback enforces MIME and byte bounds.
Redirects, missing buckets and generic failures never become success or false absence.
Runtime composition uses explicit authority ports; no public caller can choose an
actor, bucket or path. Public restore/job authorization and scheduled cleanup invocation remain required
before user-facing recovery can publish a complete graph. See
[byte-processing evidence](../plans/migration/evidence/05.5-restored-image-bytes.md).

## Fenced retired image maintenance service

A narrow service-only RPC accepts exact claim or finish requests. It accepts no
actor, stage, bucket or arbitrary path. Anonymous/authenticated roles cannot execute
it, and the service role still cannot read or mutate private cleanup tables or call
private helpers directly. A claim that expires before service handoff rolls back;
unrelated internal failures remain errors. Existing private fencing, permanent
retired identities and published/reserved-file exclusions remain authoritative.

One platform invocation obtains one claim, checks its current lease and deletes only
that image UUID in the fixed image bucket. The existing trusted service exchange
handles credentials, HTTPS origin, redirects, deadlines and bounded bodies. Existing
image deletion validation checks the returned identity. Empty deletion results still
require object-specific absence readback. A present image, missing bucket, generic
404 or failed request never proves absence and schedules a bounded retry instead.

Only exact absence permits a successful fenced completion. Cancelled or uncertain
deletions are not acknowledged; their SQL lease can expire and be reclaimed. A lost
completion reply remains uncertain and is reconciled by SQL state. The permanent
cleanup identity survives every observed absence and supports later uploads. Actual
SQL/transport controls verify late-arrival resweeps, stale claims, cancellation,
remaining bytes after a successful deletion reply and published-file protection.
Scheduled invocation is now composed as described below. See
[cleanup service evidence](../plans/migration/evidence/05.5-restored-image-cleanup.md).

## Scheduled restore maintenance

The service-only `fn_portable_restore_housekeeping` accepts exactly
`{limitRows:256}`. It takes the shared identity lock first, selects one expired or
already discarding stage by expiry/ID with row locking, and invokes the existing
bounded purge. Fresh active stages are untouched. No stage, actor or instance is
caller-selected; no financial plaintext or identity is returned. Cleanup remains
possible after the originating session is revoked. Image reservation deletion
retains permanent cleanup identities before the private staging root disappears.

The existing authenticated job dispatcher performs one purge and one independent
retired-image cleanup, bounded by its absolute invocation deadline. Elapsed work
budgets use monotonic time; image lease checks use explicitly injected UTC time.
After delivery, change pruning, backup maintenance and restore maintenance begin
independently, with one sequential request per path plus at most one job request:
the explicit outbound concurrency bound advances from two to four. A slow backup
request therefore does not prevent restore maintenance from starting. Each path
still obeys its own start threshold, HTTP deadline, cancellation and bounded work.

The private worker response is version 4 and adds a strict `restoreMaintenance`
summary: state, purged-row count, closed-stage count and image disposition. No
claims, paths, actor IDs or diagnostics escape. Unknown purge outcomes are not
replayed in the same invocation; confirmed counts survive later image uncertainty.
Healthy jobs still return success when maintenance reports interruption. Existing
cron authentication and scheduling are reused; local proof does not claim managed
schedule activation. See [scheduled cleanup evidence](../plans/migration/evidence/05.5-restore-housekeeping.md).

## Authenticated browser recovery

A complete structural scan precedes authenticated recovery. Canonical bounded key
headers constrain passphrase derivation; private identity recovery stays inside a
disposable Worker. Root key/count bindings, page and part authentication, exact byte
lengths/digests, contiguous fragment progress and complete entry consumption are
required. Actual image decoding must match declared metadata. Global image-object
uniqueness uses a separate persistent technical namespace from archive part IDs.

Callbacks receive bounded provisional plaintext and must persist or copy it before
acknowledging. Erasable buffers are cleared afterward and on late crypto settlement.
Authenticated data additionally requires exact newline counts, safe contiguous
offsets and strict UTF-8 across part boundaries. Each entity retains bounded counters
and at most three pending UTF-8 bytes; rows may exceed one processing unit. Completion
requires exact row totals and complete newline/code-point endings. JSON syntax,
exhaustive field/dependency validation and authorized atomic commit remain separate
required stages before any restored data becomes live. Explicit wrong-passphrase retry creates
a fresh technical catalog from the original selected file. Cleanup and parent Worker
termination are required; synchronous derivation cannot be preempted by AbortSignal.

## Native logical row validation

The private fixed-schema validator binds every retained field and key to the actual
catalog. It rejects unknown/missing/duplicate fields before JSONB normalization,
including escaped duplicate names. Safe integers and decimals remain text, JSONB
text is parsed natively without JavaScript rounding, and UTC timestamps preserve
six fractional digits. Native composite conversion enforces column domains and
array shape, returning the original wire fields unchanged. All application roles
lack execution; this helper does not authorize staging or publish restored data.

The database handles a captured record larger than 4 MiB without a new row quota.
Future fragment staging must retain the bounded browser-memory contract. Native
composite conversion does not enforce table CHECKs, foreign keys, permissions or
financial invariants; those must pass before atomic publication. The reserved
attribution entity remains rejected until its inert storage codec is implemented.
See [validation evidence](../plans/migration/evidence/05.5-portable-row-validation.md).

## Authorized isolated row staging

The private database stage binds the current actor, membership, instance and exact
manifest. It receives canonical 64 KiB units with contiguous offsets and durable
length/digest receipts. Exact retries return their original result. Unfinished row
fragments stay separate until a newline; PostgreSQL assembles and validates the
native record, preserving split UTF-8 and rows larger than one processing unit.
A duplicate source key or malformed later row rolls back the entire submitted unit.

Source IDs and personal ownership must match the manifest. Dual-scope rows cannot
mix ownership. Exact counts, complete records and the permanent currency guard
are required for `rows-ready`; that state does not establish complete recovery or
permit live publication. Lease checks also run after final writes. Cancellation
and expired cleanup remove at most 256 records per transaction. All tables and
routines remain inaccessible to application/service roles until public transport,
scheduled cleanup and complete restore validation are composed. See
[staging evidence](../plans/migration/evidence/05.5-portable-restore-staging.md).

## Native constraints and explicit source references

Validation locks and authorizes every explicitly selected stage in stable order.
Missing, duplicate, incomplete or ambiguously repeated source selections are refused.
Each entity is checked in an isolated temporary native table with its actual domains,
NOT NULL, CHECK, generated columns and unique indexes. Source values must survive
native conversion unchanged; numeric typmod rounding causes an atomic refusal.
JSONB text is decoded directly, preserving JSON null and arbitrary nested precision.
Temporary tables are dropped and transaction rollback protects failure cleanup.

The fixed reference profile binds all 127 retained foreign keys to the current
catalog. Retained targets must resolve exactly once among selected staged sources,
including composite scope columns and scoped GTIN alternate keys. An unrelated live
destination row cannot satisfy a missing source dependency. Personal ordering and
last-selected-budget settings require the selected budget. Built-in currencies are
validated; ownership, historical actors and invitation identifiers remain explicit
future rewrites and cannot create users or permissions.

All three routines remain private invokers with hardened search paths. Their result
is provisional: native financial triggers, destination ID allocation, inert actor
storage, image validation and authorized atomic publication remain required. No
stage-state transition or financial write is introduced. See
[constraint evidence](../plans/migration/evidence/05.5-portable-restore-constraints.md).

## Stable destination keys

Private mapping validates and locks every selected stage before allocating new
resource IDs. It stores the canonical selection on each stage and refuses a later
changed selection. Exact retries, including concurrent retries, retain the actual
same IDs. Source rows remain unchanged. Allocated IDs cannot duplicate staged IDs,
reuse their original resource ID or alias an existing destination row. Final
publication must repeat collision checks; allocation does not reserve live IDs.

Primary keys use a complete catalog-bound classification: new resource IDs,
authorized destination ownership, selected retained references, selected-budget
references, or unchanged literal key components. Large integer components retain
their original wire precision. Reading a mapped key reauthorizes every selected
stage; cancellation or expiry of any member invalidates the group. Existing bounded
purge deletes mapping metadata with its owning rows and sessions.

A captured bank connection may retain `ready` while excluding its credential.
Only the temporary native constraint copy supplies a fixed non-secret sentinel to
model that original required presence. Source wire fields and live rows remain
unchanged; native owner/state constraints still apply. The sentinel never becomes
a staged credential, mapping value, live secret or outbound authorization. Actual
publication must require fresh bank authorization.

Historical IDs without live source rows, inert actors, complete row projection,
financial triggers, images and atomic publication remain separate requirements.
No application execution or live restore write is enabled. See
[mapping evidence](../plans/migration/evidence/05.5-portable-restore-mapping.md).

## Historical resource identity mapping

Historical schedule references in history, transactions, receipts and postings
remain grouped after their live schedule is deleted. Native-validated history
snapshots also retain account, transfer-account, category, parent-category and flow
identities. Private mapping binds each identity to its source stage and resource
kind. A selected live row uses its already allocated destination ID; a missing row
receives a new inert identity. Equal old IDs in different source budgets remain
separate, and exact concurrent retries retain the same actual IDs.

The private alias table creates no schedule, account, category or flow. Source
snapshots remain unchanged until full authorized row projection is implemented.
Source-ID reuse, duplicate allocation and occupied live destinations are refused;
late lease expiry rolls back allocation. A shared selection helper authorizes and
locks every member for ordinary and historical key reads. Cancellation or expiry
of any selected source invalidates the mapping.

Historical aliases count inside the existing 256-record cleanup bound, before other
staged rows. A foreign key prevents deleting their owning session prematurely.
Inert user attribution, complete row projection, financial invariants, images and
atomic publication remain required. See
[historical mapping evidence](../plans/migration/evidence/05.5-portable-restore-history.md).

## Bounded stored container primitives

The approved ZIP library writes one bounded stored entry at its public global
offset. The platform emits its local bytes and returns a central record of at most
114 bytes; a pure codec emits the final 98-byte single-disk ZIP64 records. The own
profile rejects compression, ZIP encryption, links, comments and extra disks. CRC
and extraction stay with the library. Safe integer arithmetic covers offsets and
counts without a total archive quota. The caller must stage unique opaque names
and directory records on disk, discard partial destinations after failure, then
validate complete ranges and encrypted manifest content before accepting recovery.
Bounded reading and complete browser archive composition are implemented; their
separate recovery and logical-validation obligations remain explicit. See
[ZIP evidence](../plans/migration/evidence/05.5-bounded-zip.md).

## Bounded archive range reader

The platform scans a caller-owned immutable source with an atomic staged-name
reservation. It reads only the fixed end, one central prefix/record and exact local
header/descriptor ranges. Contiguous cursors must cover all local bytes and the
complete directory with exact counts. Entries are provisional until the scan and
encrypted manifest/content validation finish. Early return discards staging.
Each extraction rechecks local metadata, rebases one bounded entry for the approved
library and verifies its CRC. One extraction is admitted at a time. Exact reply
lengths, copied buffers, cancellation and late-response invalidation preserve the
range boundary. Immutable browser selected-file staging and persistent indexed extraction now
implement this boundary. See
[reader evidence](../plans/migration/evidence/05.5-bounded-zip-reader.md).

## Durable internal job execution

The service-only next/start/fail boundary derives phase and progress from committed backup
receipts under an exact running claim. Verified bytes count even before a source row
completes. Publication and job settlement commit together; existing publication wins
over later cancellation or ownership changes. Superseded work cannot replace a newer
good pointer. Every step keeps its original lease deadline, including rollback of a
late heartbeat, capture or publication. Strict replies correlate job identity and
retain ambiguous external outcomes. The scheduler now registers backup work, executing
one data/catalog/image unit per invocation. Verified progress earns continuation beyond
the initial failure allowance; five real stalls still exhaust it. Claim, yield and
cancel reconcile durable publication. Status remains actor-private and current-owner
scoped. Actual isolated Edge execution and independent ciphertext recovery pass.
Public creation/discovery now uses the authenticated scoped adapter described below;
complete recovery interfaces remain unfinished. See [scheduler evidence](../plans/migration/evidence/05.4-backup-scheduler.md) and
[job execution evidence](../plans/migration/evidence/05.4-backup-job-execution.md).

## Public hosted management

Current approved budget owners can create a logical backup job with exact personal
request replay. Authorization is checked again on replay; enrollment is required for
new work. A job receipt identifies durable work, not completed recovery. Published
generations are budget-visible to current co-owners; job discovery remains actor-private.
Retirement-marked generations are excluded. Strict bounded timestamp/UUID pagination
rejects mismatched budgets, ordering, duplicates and cursors at the adapter boundary.
Sign-out invalidates pending responses, and uncertain creation preserves the original
request identity. No Storage paths, service credentials or passphrases enter these RPCs.

Automatic browser hold renewal, archive IO and selected-file storage headroom
preflight are implemented. Logical row/dependency validation, durable atomic restore
and complete backup UI acceptance remain required. See
[management evidence](../plans/migration/evidence/05.4-backup-management.md).

## Captured image copies

A strict captured-image descriptor is bound to immutable confirmed metadata,
completed publication and the current owner's own live generation hold. The
noncacheable endpoint checks authorization before and after private image IO. The
endpoint and scoped client verify exact size, container signature and SHA-256 before
returning owned bytes. These copies preserve previously decoded images; they do not
confirm new untrusted images. Local public-key encryption includes each image in the
portable archive without exposing a passphrase to the endpoint. Actual copy, re-encryption, archive assembly and independent decryption pass.
Recovery additionally uses actual pixel decoding before accepting provisional images. See [image evidence](../plans/migration/evidence/05.5-captured-images.md).

## Authenticated ciphertext download access

The shared adapter exposes begin, inspect, renew and release with exact correlation and
uncertain-outcome handling. The scoped bounded reader posts one ciphertext reference to
a narrow Edge endpoint using the selected user's current token. The endpoint verifies
current approved membership, budget ownership, the person's own live hold, its matching
root pin, durable publication and the verified generation object before and after private
Storage IO. Another owner's hold grants nothing. Direct bucket reads, listing, signing
and writes stay closed even under a broader permissive policy.

Actual byte size, binary MIME, age envelope and SHA-256 are checked before owned bytes
are returned. The POST response must be noncacheable. Redirects and browser credentials
are disabled; cancellation, session invalidation, late replies and bounded deadlines
release resources. Automatic renewal and archive assembly implement their own scoped ownership and
verification requirements.
See [download access evidence](../plans/migration/evidence/05.5-download-access.md).

## Automatic hosted housekeeping

The existing protected scheduler expires bounded holds and selects one eligible purge,
retirement and terminal discard before one independently verified ciphertext-cleanup
unit. Eligibility filtering prevents held older work from starving later eligible work.
The existing current/prior, download, root and live-image protections remain. Metadata
sweeps are atomic; partial confirmed progress survives Storage interruption. Unknown
acknowledgments are not replayed or described as rollback. Cleanup failure retains its
own durable retry and does not fail a healthy job. The private version-three summary
reports counts and disposition without internal identifiers. Actual cron deletion,
late-upload removal and independent retained recovery pass. See
[housekeeping evidence](../plans/migration/evidence/05.4-backup-housekeeping.md).

## Encrypted work units

The implemented `portable-encryption` platform subpath encrypts one owned plaintext
buffer up to 4 MiB using only its public recipient. It returns actual plaintext
and ciphertext sizes and SHA-256 digests. Input is copied before asynchronous
work; shared, detached, empty and oversized buffers are rejected. Independent
calls use fresh randomness. Neither a passphrase nor a private identity is needed.

Own-format preflight accepts one canonical X25519 stanza and exact STREAM chunk
sizes. Maximum output for 4 MiB plaintext is 4,195,512 bytes. Preflight and digests
do not replace authenticated decryption. The independent CLI recovers production
parts using the saved encrypted identity and exact passphrase; altered ciphertext
fails. Archive assembly, metadata binding, scoped browser decryption and atomic
restore remain separate requirements. See [encryption evidence](../plans/migration/evidence/05.4-portable-encryption.md).

## Bounded upload coordination

The private upload step validates captured metadata, encrypted identity digest,
source counts, verified byte offsets and cursor continuity before any new work.
A pending reservation is inspected before another part is encrypted. Exact stored
bytes are verified through the current fenced SQL routine. Proven absent/corrupt
objects can be abandoned, retaining their immutable identities for later cleanup.
Unknown inspection states and transport failures never become absence.

With no pending receipt, the step prepares at most one bounded part, reserves its
opaque identity and exact source/ciphertext metadata, then uploads once and reads
back actual bytes. Lost reservation, upload or verification replies are reconciled
from durable context. Cancellation stops further operations and retains uncertain
receipts. Zero-completed-row fragments still advance verified bytes; completed
source data is distinct from a published or recoverable generation. Complete recovery remains pending. See
[coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## Hosted catalog format

Strict hosted root/page contracts preserve captured metadata, exhaustive counts,
verified data descriptors and pinned immutable live-image references. Pages hold
at most 256 entries with canonical ciphertext links. Data descriptors retain the
producer's 2,048-row and 4 MiB bounds; image references carry validated plaintext
metadata without fabricated encrypted descriptors. Portable exports encrypt image
bytes separately. Root totals, local identity collisions and direct cycles are
checked; durable cross-page uniqueness and publication remain required.

The immutable Storage adapter accepts complete data descriptors or strict catalog
ciphertext references. Both require actual owned-byte envelope, size and digest
verification. Unknown fields cannot turn a malformed data descriptor into a generic
object. See [catalog evidence](../plans/migration/evidence/05.4-hosted-catalog-format.md).

## Durable hosted catalog staging

Catalog preparation begins only after exact terminal data receipts. It constructs
at most 256 authoritative entries per page, from verified data and captured image
metadata, with opaque database-generated identities. Pages link from the last toward
the first, then the root. The exact bounded SQL UTF-8 payload is the encryption input.
Prepared and reserved attempts replay without replacing randomized ciphertext.
Verification advances a link once and discards staged plaintext; abandonment retains
its immutable cleanup identity. Current owner, job and lease checks apply to every
operation, including delayed refusal and transactional rollback after late expiry.

The primitives remain private behind the service-only worker RPC. Actual catalog
upload/readback composition, pinned-image verification and atomic publication are
implemented; cleanup and complete recovery remain required. A completed catalog alone does not
publish a generation or establish full recovery. See
[durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## Bounded catalog upload worker

The worker validates exact bounded base64, UTF-8, JSON and digest evidence, preserving
SQL source spacing through encryption. It binds generation, object, position and
public recipient; roots cannot reuse their first-page ID. One step encrypts a prepared
page/root, reserves its randomized ciphertext, uploads once, reads actual bytes and
submits a fenced exact receipt. Existing reservations are inspected before fresh
encryption. Lost replies reconcile from durable state without overwriting identities;
unknown reads retain reservations, and proven absence/corruption retains abandoned
IDs for cleanup. Current-owner loss, cancellation or late lease expiry cannot advance
catalog progress. See [worker evidence](../plans/migration/evidence/05.4-catalog-worker.md).

## Pinned images and atomic publication

One image operation reads at most 2 MiB from its own project, validates actual MIME,
signatures, pixels, dimensions and digest through the existing trusted decoder, then
compares every property to captured metadata. SQL verifies the retained immutable
pin and current owner/attempt/lease before advancing once. A lost committed reply
resumes from durable progress without re-reading the image. Hosted images remain live
pinned objects; portable exports will encrypt them separately.

Publication checks complete data, catalogs/root, images and pins, then registers the
root, records publication and the previous generation, and switches the pointer in
one transaction. The prior good generation stays intact. Older pending generations
cannot replace newer captures. Committed replays return their original result without
moving the pointer backward. Both inner and outer late-expiry checks protect writes;
replay still requires current owner, job and cancellation authority. Bounded cleanup removes source plaintext
staging while preserving the captured encrypted-key header and verified receipts. See [publication evidence](../plans/migration/evidence/05.4-hosted-publication.md).

## Bounded staging cleanup

After verified publication, service housekeeping deletes at most 256 redundant
captured rows per transaction. It records exact cumulative progress and rolls back
on inconsistent counts or persistence failure. A lost committed reply can resume
with the next bounded batch; completed replay removes zero rows. Pending, unverified
or unreceipted generations remain untouched.

The captured encrypted-key header, all verified ciphertext receipts, live rows,
files, image pins and current/prior generation metadata remain intact. This limited
housekeeping does not depend on the original actor retaining ownership or an active
job lease. It exposes no captured plaintext. Actual encrypted objects still decrypt
after staging is gone. See [cleanup evidence](../plans/migration/evidence/05.4-snapshot-purge.md).
Whole-generation retirement is described below; it preserves active download
holds, late-upload identities and two verified recovery generations.

## Abandoned ciphertext and late arrivals

Each abandoned data/catalog identity is retained independently of its generation
metadata. A service worker claims one due identity, refusing any active data/catalog
receipt, archive registration or generation root. It deletes only the exact canonical
private object path, validates the acknowledgement and independently checks absence.
Present bytes, unknown errors and denied requests never count as absence.

Exact lease tokens and fences guard outcome recording; late inner writes and outer
handoffs roll back. Failures use bounded backoff. Even after successful absence,
the record remains and schedules another check because a timed-out upload can arrive
later. Actual managed validation exercises repeated arrivals and independent recovery
of all published ciphertext afterward. See
[abandoned-object evidence](../plans/migration/evidence/05.4-abandoned-objects.md).
Whole-generation retirement reuses these retained cleanup identities. Scheduled
public job composition remains pending.

## Active downloads

An authenticated begin operation derives the active actor, checks current instance
membership and budget ownership, and atomically holds a published generation and
pins its verified root. Request identity is personal and bound to the exact budget
and generation. Replay never extends a lease; another owner cannot reuse the hold.
The result contains captured metadata, passphrase-encrypted identity and the exact
root ciphertext reference, including after source staging is purged.

Renewal updates the two-minute lease and pin together before the previous deadline.
Final projection expiry withholds material and late writes roll back. Inspection and
renewal recheck ownership; the same active person can release after budget revocation.
Release or expiry retains request identity permanently, preventing revival. Bounded
service expiry releases at most 256 held generations without changing active holds,
current/prior metadata or backup image pins. Generation retirement honors
the holds before deleting any object or pin. This is retention control, with per-object
access, complete archive streaming and public download jobs still pending. See
[download evidence](../plans/migration/evidence/05.4-download-leases.md).

## Bounded retirement

Service-only retirement requires complete staging purge, a terminal producing job
and intact publication/root/archive evidence for the target and two newer retained
generations. Current/prior generations, descendants, shared roots, unresolved
reservations and every unreleased download hold block removal. Expiry alone does
not release a hold.

A durable marker closes new downloads before any constituent removal. Separate
transactions remove at most 256 data receipts, nonroot catalogs or image pins,
recording permanent cleanup identities before deleting receipts. Once those sets
are empty, final metadata and the exact root registration are unlinked atomically.
Persistence failures roll back. The marker survives the generation for stable
completion replay; a lost reply can resume safely.

Metadata unlinking never proves physical absence. Existing cleanup independently
removes old ciphertext and repeated late arrivals. Live images and both retained
recovery sets remain intact and independently decrypt in local and actual managed
verification. See [retirement evidence](../plans/migration/evidence/05.4-generation-retirement.md).

## Unsuccessful generation cleanup

Failed or cancelled unpublished logical budget snapshots can be discarded through
a service-only bounded operation. Nonterminal and succeeded producers, publication
metadata, current pointers, descendants, held downloads and registered file/root
identities prevent discard. Cleanup remains possible after the original actor loses
budget ownership. It never treats an expired job lease as terminal failure.

A durable closure marker precedes separate bounded staging, receipt, catalog and
pin removal. Both discard and verified retirement use the private unlink routine,
while preserving their different eligibility checks. Cleanup identities are retained
before unresolved ciphertext receipts disappear. Live image files remain intact.
Completion replays after generation metadata is gone, and independently observed
Storage absence remains a separate step with future late-arrival checks. Actual
managed validation preserves two independently decryptable good generations through
failure cleanup and a repeated late upload. See
[discard evidence](../plans/migration/evidence/05.4-terminal-discard.md).

## Service-only worker RPC

The hosted worker composes capture, context, read, reserve, verify and abandon,
plus catalog prepare/reserve/verify/abandon, image prepare/verify and publication,
through one fixed own-project RPC. Shared strict request schemas and independent
SQL checks reject unknown operations, fields and unsafe values. Only the service
role can execute the wrapper; private primitives remain inaccessible directly.
The wrapper checks current owner, job attempt, cancellation and lease at the outer
handoff, rolling back inner writes when authority expires. Captured plaintext never
becomes a browser-readable API. Public job registration still awaits lifecycle cleanup and progress-safe runtime
composition. See [RPC evidence](../plans/migration/evidence/05.4-backup-rpc.md).

## Private immutable object transport

The private `eb-backups` bucket accepts bounded binary objects up to 4,195,512
bytes. Generation and part UUIDs determine each opaque path. Browser roles cannot
read, insert, update or delete these objects, including when another permissive
Storage policy exists. Server credentials travel only to the exact configured
project HTTPS origin with redirects refused and bounded deadlines.

Uploads copy and validate ciphertext before asynchronous work and never overwrite
an existing object. A successful upload response does not verify a backup. Readback
checks actual bounded bytes against the canonical envelope and reserved size and
SHA-256. Exact missing-object evidence differs from corrupt bytes and uncertain
transport responses. A lost upload reply is reconciled by readback, without another
upload. Durable progress still requires current fenced SQL authority. The service worker composes this transport and internal publication. See
[Storage evidence](../plans/migration/evidence/05.4-backup-storage.md).

## Private hosted capture

The hosted capture primitive materializes one coherent budget into private ordered
newline-terminated records, using fixed field lists reconciled with
`supabase/portable-inventory.json`. Every current table and column has a reviewed
disposition. A new field cannot silently enter an archive. A changed runtime
profile refuses capture until its serializers and inventory are reviewed.

One identity write lock coordinates current owner authorization, source revision,
recovery-key capture and file references. All retained rows are read in one SQL
statement. Exact integers, decimals and nested JSON are serialized as text;
date-only values remain dates and timestamps retain UTC microseconds. Permanent
currency-lock state is captured independently of remaining financial rows.

Only the exact active job lease, fence and attempt can capture or replay. Replay
also checks current active identity, membership and budget ownership. Cancellation,
missing recovery material and unsupported appearance/document dependencies are
explicit states. An expired lease at completion rolls back the new generation,
header, records and image pins. Captured encrypted key material is independent of
later key changes. Confirmed scoped images remain protected by generation pins.

The primitive creates a pending generation and leaves the current pointer alone.
It is inaccessible to application and service roles and is not yet a registered
public backup job. No API returns these private plaintext records to a browser.
Abandoned-capture cleanup, personal exports and required dependency codecs remain
unfinished parts of the pipeline.

## Bounded immutable reads

The private reader checks current ownership, identity, membership and the exact
active job fence, attempt and lease on every call. It reads at most 256 candidate
record metadata entries and returns at most 4 MiB from one entity. It rechecks
expiry before exposing bytes. Reads never advance a durable cursor or alter the
snapshot. Captured key material remains fixed despite later key changes.

The core decoder verifies canonical base64, exact byte count and SHA-256,
generation/recipient binding, per-entity offsets, completed newline counts and
continuation/terminal cursors. Large records and UTF-8 characters may span chunks;
row decoding and schema validation remain separate obligations. The private
reader remains directly unavailable to application and service roles; the service
worker reaches it only through the fenced wrapper. See [reader evidence](../plans/migration/evidence/05.4-snapshot-reader.md).

The preparation coordinator combines at most eight validated reads into one
same-entity encrypted part under the configured 4 MiB maximum. The read count is
an operational bound, not a total record limit. Next-entity lookahead is discarded
without consuming its cursor. Cancellation, lost authority or invalid content
returns no prepared part. Retrying the same source produces the same plaintext
digest and fresh ciphertext; only a later fenced durable receipt may advance
progress. See [preparation evidence](../plans/migration/evidence/05.4-part-preparation.md).

Hosted catalogs retain captured image references and plaintext metadata. They
are distinct from portable catalogs, whose image descriptors require actual
ciphertext sizes and digests produced during download encryption. Keep immutable
live-image pins instead of duplicating encrypted images in hosted generations.

## Durable hosted upload receipts

Private context reads return the captured key, source metadata, fixed per-kind
counts, committed offsets, durable cursor and at most one pending reservation.
They recheck current authority and lease expiry; no public worker route is enabled.

A reservation binds one opaque immutable ID to exact source start/end, entity
position, completed rows and plaintext/ciphertext sizes and digests. SQL rereads
at most eight bounded fragments and verifies the actual captured plaintext before
recording it. Replaying the same descriptor returns its durable state. Changing
ciphertext under the same ID is refused; an existing pending reservation must be
reconciled before another one is accepted.

Only exact trusted storage-verification metadata advances the source cursor and
counts, once. The Storage transport that obtains and validates those actual bytes
is still pending. Verification is not a claim of complete recoverability. Abandoning
an uncertain object retains its receipt for cleanup, permits a new opaque ID and
prevents a late old receipt from advancing progress. Late expiry rolls back fresh
writes; replay also checks expiry before returning metadata. Current publication
and previous good generations remain untouched. See
[upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## Container and encrypted inventory

A version-one set has binary `key.age`, encrypted `manifest.age` and opaque
lowercase UUID `.age` entries. The ZIP container uses stored entries, without ZIP
compression or encryption. Its sensitive contents are independent binary age
streams. Reject directories, links, unknown names, noncanonical UUIDs, absolute
paths, traversal, duplicate names and local/central header disagreement. Stored
and uncompressed sizes must agree. CRC checks supplement authenticated decryption
and SHA-256; none replaces actual recovery and logical-equality verification.

The encrypted root declares `essential-budget-portable-v1`, content version 1,
generation, source scope/ID, creation time, recovery key ID/recipient/identity
digest, complete per-kind row counts, total parts/images/pages and the first
catalog page. Each link binds an opaque ID, ciphertext size and SHA-256. Verify
those actual bytes before decrypting/accepting a linked page. Unsupported formats
and content versions fail explicitly. Database migration checksums do not serve
as portable content versions.

Catalog pages form an ordered chain, with generation, page ID, position, next
link and at most 256 part descriptors. The last declared page must have no next
link. Each descriptor binds ciphertext and plaintext size/digest. Data descriptors
also name one permitted entity kind, its byte offset and the number of records
completed in that fragment. Image descriptors bind immutable object ID and the
shared validated MIME, dimension, size and digest contract.

One plaintext processing part is at most 4 MiB; its ciphertext allowance is
4 MiB plus 4 KiB. `key.age` retains its 4,096-byte bound. These bound work units,
not total user data or row counts. A record can span parts: intermediate fragments
may complete zero records. Entity byte offsets must be continuous, including
across pages; gaps, overlaps and unsafe integer sums fail. The row codec must
reject trailing/incomplete records and invalid UTF-8/schema data before any live
commit. The metadata contract does not implement that codec yet.

Progress retains only fixed per-kind totals, byte positions and the next page
link. Completion requires every declared count and chain position to match.
Persistent isolated staging must enforce global page/part/object uniqueness and
actual byte/digest verification; the bounded summary is not a substitute. A
consumer must never materialize the full archive or full entry catalog in memory.

## Content and export scope

Budget manifests explicitly count all 39 current budget content kinds, even when
zero: budget and permanent currency guard; accounts/categories/flows/schedules;
occurrence changes/history/positions/transactions/source identities; bank and
import records; product evidence; receipts/images/lines/postings/matches/mappings/
rules/proposals; shopping and recipes; immutable file metadata; inert attribution
and access history. Exactly one budget and guard are required. Preserve
`currencyLocked` even after all financial rows have been deleted.

A separate personal-assets manifest explicitly counts all 13 personal kinds:
settings and budget ordering, themes, icon sets/items/overrides, personal product
evidence, notification preferences/kind preferences/content and immutable files.
Exactly one settings record is required. A budget export does not imply that it
protects the owner's complete personal settings or assets. Referenced appearance
assets require an authorized dependency export and remapping; an unavailable
required dependency must fail visibly, never be silently discarded. The dependency export remains an implementation obligation.

Only confirmed image objects enter this first content contract; each has one
metadata row and one encrypted image part. Unsupported referenced object kinds
must fail visibly until their format and recovery codec are implemented. No
existing file is deleted or last good generation replaced by that failure.

## Destination ownership and references

The restore coordinator must authorize the acting destination user afresh and
allocate new destination resource IDs. Reject any occupied target ID or duplicate
mapping; never merge into an existing same-ID budget implicitly. Multi-budget
selection consists of explicit source recovery sets and a complete selected
reference mapping. Unselected sets grant nothing and remain untouched.

New budget ownership and personal asset ownership belong to the authorized
restoring user. Historical actor/source IDs survive only as encrypted inert
attribution; they do not create users, impersonate the restoring user, or populate
live foreign-user permissions. Re-establish sharing through fresh invitations.
Access history may survive as inert historical data, never executable grants.

Never restore passwords, Auth sessions/tokens, provider/Vault credentials, push
endpoints, invitation secrets, worker leases or operational delivery state.
Bank connection descriptions/import evidence may survive, but credentials and
secret references do not; require fresh authorization before any network sync.
Settings codecs must use explicit nonsecret fields. Rebuild derived caches,
search indexes and operational revisions. Validate financial invariants and
logical equality after authorized ID remapping; metadata totals alone do not
prove correct balances or complete referenced data.

## Consistent generations and next implementation

Choose an immutable snapshot strategy and prove it before implementing chunked
export. The next implementation will measure a single transactional materialized
snapshot with current owner authorization, exact key capture, all retained scoped
rows and immutable image pins. Concurrent edits/deletes must yield one coherent
recoverable state. If runtime/transaction limits invalidate that strategy, retain
the previous generation and revisit the strategy; do not substitute unrelated
paginated reads of changing live tables.

Only after all encrypted parts, pages, images and recovery material verify may a
transaction replace `backup_current`. Keep the previous good generation on every
earlier failure. Restore writes into isolated staging and validates all entries,
rows, identities and references before one authorized atomic live commit.

## Browser download lifecycle

The shared platform coordinator renews a replayed begin before export, then renews
at 45-second intervals measured from request start. A conservative 119-second local
deadline rejects suspension and clock rollback; current SQL authorization remains
mandatory for every byte read. Export code checks the captured hold before each
read/write and completion. Cancellation or stale scope aborts work. A bounded fresh
cleanup attempt reports confirmation honestly and cannot replace the original
export failure. Unknown begin identity is retained for exact retry; expiry handles
unconfirmed holds. See [verification](../plans/migration/evidence/05.5-download-renewal.md).
