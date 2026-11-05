# Resolved defects

## D952: Capacity HTTP fixtures misstate token and response-header behavior

The first focused capacity/service integration run has 23 passes and two failures
across three suites (2.688-second graph). A malformed synthetic user token correctly
fails as unauthenticated before the metrics credential-mode check, while the test
expects invalid_input. A string Response with an empty header initializer receives
an automatic text/plain content type, so it correctly passes the text contract
instead of exercising a missing-header refusal. Preserve the original failures in
`.local/hosted-capacity-focused.log`. Use a syntactically valid synthetic token for
the mode mismatch, keep a separate malformed-token assertion, and construct a byte
response for genuinely absent content type. Production restrictions stay unchanged.

Corrected fixtures pass all 25 affected capacity, storage and worker integration
cases across three suites (897-millisecond graph, one cached build). Malformed and
valid-token mode refusals remain distinct; absent headers use a byte response.
Production credential, MIME and error boundaries are unchanged. No test deadline
or assertion is removed. D953 is next unused.

## D899 — Registration can post after a synchronous controller-change cancellation

The first personal export UI integration run passes six cases and fails four in
6.13 seconds (8.33-second graph). A registration lookup dispatches controllerchange
and resolves in the same turn. The lookup result wins the promise race, and the
new registrar posts an offer despite cancellation. Recheck the deadline after
lookup before validating or transferring ports. Preserve the no-post assertion.
Original log: `.local/personal-export-ui-integrations-first.log`.

## D900 — New download registrar maps schema refusals to generic storage failure

The same first run refuses malformed acknowledgment fields and redundant workers,
but maps Zod validation errors to recovery_failed instead of invalid_input. Preserve
strict refusal and classify schema errors explicitly at the new registration
boundary; do not expose validation diagnostics or payloads.

## D901 — Retry fixture resolves the previous archive before its new handoff

The same first run times out the expired-offer retry case at its unchanged
five-second deadline. The fixture waits for the run call count, which advances
before the new registration handoff installs its completion resolver. Wait for
the observable ready state before completing the second archive. Do not increase
the deadline or remove the same-key/fresh-capture assertions.

## D902 — New browser recovery fixture widens captured row buffers

The first static UI graph passes five tasks and fails root types in 12.343 seconds:
the expected captured-row map uses Uint8Array with ArrayBufferLike while the
independent recovery fixture requires owned ArrayBuffer bytes. Type the existing
TextEncoder output precisely. No shared buffers or casts are introduced.
Original log: `.local/personal-export-ui-static-first.log`.

## D903 — Draft browser cleanup assertion checks the wrong identifier and level

Review of the new UI browser test finds its initial absence assertion compares a
capture ID with OPFS root children. Archive jobs have their own IDs under the
owned staging namespace, so this cannot detect retained export files. Enumerate
the actual staging namespace and require it to be empty after delivery. This is a
review finding before the new browser run, not observed cleanup failure.

D902 follow-up: the first replacement targeted a multiline declaration while the
file used one line. The repeated static run still rejects the unchanged buffer
type; `.local/personal-export-ui-static-corrected.log` is not corrected proof.
Apply a checked replacement to the actual declaration before rerunning.

## D904 — New registrar fixture uses a constructor value as an ambient type

The package graph passes ten tasks and all 25 existing component cases, then
platform test types reject MessageChannel as a type in the channel cleanup list
(8.707-second graph). Use InstanceType of the native constructor, matching this
package's ES-only ambient contract. Browser execution did not start because the
sequential gate stopped on this failure. Original log:
`.local/personal-export-ui-packages.log`.

## D905 — WebKit export UI receives an unconfirmed transport result

The first actual UI run passes both Chromium languages but fails both WebKit
languages before the Save link appears (71.757-second graph). WebKit displays the
retry form with transport_outcome_unknown. Preserve the unchanged twenty-second
readiness assertion, the original log and copied browser results; collect bounded
synthetic operation-stage diagnostics before assigning a root cause. This run does
not prove a working WebKit UI or a production transport defect.
Original log: `.local/personal-export-ui-browser-first.log`.

D905 investigation: moving interception to the browser context still fails the
unchanged WebKit case (31.036 seconds). Read-only fetch instrumentation records
successful bootstrap before control, then network failures for change reads and
personal export; only bootstrap reaches the synthetic handler. The diagnostic run
fails in 33.73 seconds. Replace route interception with a disposable local HTTPS
gateway accepting only the synthetic project and app origin. Keep real service
worker code, destination validation, CORS and native response URLs. This is test
infrastructure, not a production exception or hosted validation claim.

## D906 — Native gateway fixture invokes an unlisted system certificate binary

The gateway's first static graph passes four tasks, then unused-dependency checking
rejects openssl as an unlisted binary (6.989 seconds). The repository already uses
this system utility for local TLS verification. Declare the root fixture's exact
system-binary dependency and document its disposable certificate purpose; retain
all unused-source/dependency checks. No browser run began after the failed gate.
Original log: `.local/personal-export-ui-gateway-static.log`.

## D907 — Gateway socket cleanup assumes a narrower Node connection type

The next static graph passes five tasks, then root types reject an HTTP connection
stream in a Socket-only cleanup set (8.507 seconds). The fixture only needs the
shared Duplex destroy/close surface, which also covers TLS and TCP sockets. Use
that precise common type without casting or dropping any cleanup owner.
Original log: `.local/personal-export-ui-gateway-static-corrected.log`.

## D908 — Native gateway duplicates differently cased no-store response headers

The first native-gateway WebKit run reaches seven RPC requests and captures rows,
resolving the prior network interception failure, but rejects image signing before
the byte download (31.854-second graph). The fixture combines an uppercase default
Cache-Control with the handler's lowercase cache-control. A separate native HTTP
counterexample returns the joined value "no-store, no-store", which the production
image boundary correctly refuses. Merge via the case-insensitive Headers API;
retain the strict production check. Original logs:
`.local/personal-export-ui-gateway-browser.log` and
`.local/personal-export-ui-header-counterexample.log`.

D905/D908 verification: all four English/Spanish native UI flows pass in Chromium
and WebKit in 32.8 seconds (39.363-second graph). Each uses actual local SQL,
production crypto/archive workers, the production service worker, credential-free
image bytes and a saved attachment recovered independently after capture removal.
No runtime destination, header or deadline check was relaxed.

## D909 — New gateway teardown can skip another owned resource after close failure

Review finds sequential gateway listener cleanup can skip the second listener and
certificate directory if the first close fails; the outer fixture can likewise
skip its browser profile after gateway failure. Attempt both listener closures,
always remove the owned certificate directory, and put profile removal in its own
finally. This is a review finding, not an observed leaked resource in the passing
browser run. Keep teardown failures visible.

## D910 — Native cancellation fixture uses a browser option absent from Node ambient fetch

Expanded cancellation controls fail root types at two direct browser fetch calls:
Node's RequestInit ambient declaration omits cache (11.913-second graph, five tasks
passed). Preserve the actual no-store requests with an explicitly inferred browser
options object passed through the structural fetch boundary. No assertion or
production cache behavior changes; browser execution had not begun.
Original log: `.local/personal-export-ui-final-static.log`.

D899–D910 resolution: all ten registrar/controller controls and all 144 affected
integration cases pass. Final static and package types/lint/builds pass, and all
eight expanded native Chromium/WebKit UI cases pass with unchanged deadlines,
actual source equality, precise refusals and cleanup assertions. Original failed
and unchanged runs remain separately identified above and in the UI evidence.

## D898 — Failed Worker notice accepts an unexpected transferred port

Boundary review finds that failed notices bypass the port-count check, leaving an
unexpected transferred port outside the parent's ownership cleanup. The added
control fails while ten host cases pass in 1.85 seconds (2.131-second graph, one
cached task): the parent propagates the claimed failure instead of rejecting the
malformed notice. Require zero ports on failure and close every rejected transfer.
Preserve `.local/personal-worker-port-counterexample.log` and both the refusal and
closure assertions.

## D897 — Worker completion can arrive before the delivery handoff

The same focused host run reproduces premature success: a valid ready notice
followed immediately by complete resolves the export before the parent begins
delivery. Require the parent delivery transition before accepting completion.
Preserve the regression and `.local/personal-worker-host-counterexamples.log`.

## D896 — Cancelled parent ignores an already-ended Worker completion receipt

All eight corrected native Worker browser scenarios pass, but both delivery sign-out
cases spend an unnecessary ten seconds waiting for shutdown. A focused control
confirms that the parent ignores the Worker's valid terminal completion after
cancellation and waits for its lost-peer fallback. The host graph passes eight
cases and fails this control plus D897 in 1.82 seconds (one of two uncached tasks,
3.937-second graph). Accept the correlated terminal receipt only as evidence the
Worker ended; preserve the cancelled user result and the fallback for a truly
silent Worker. Original log: `.local/personal-worker-host-counterexamples.log`.
An unchanged repeat after a refused edit has the same eight passes/two failures
in 1.81 seconds (2.092-second graph, one cached), preserved separately in
`.local/personal-worker-host-unchanged.log`; it is not corrected-source evidence.

## D895 — Personal source fixture compares object insertion order as cursor identity

The first actual Worker graph passes both assembly-cancellation controls but fails
six of eight cases in 19.6 seconds (two of three uncached tasks, 24.241-second
graph). The synthetic source compares raw JSON serialization, so validated Worker
requests with identical fields but schema-defined property order are rejected. A
focused regression reproduces this: thirteen writer cases pass and the new strict
canonicalized-cursor case fails in 5.01 seconds (7.138-second graph). Canonicalize
both sides with the same strict request schema; preserve exact cursor, limit, export
identity, unknown-field refusal and independent archive recovery. Logs:
`.local/personal-worker-browser-first.log`, retained browser result directory and
`.local/personal-worker-cursor-counterexample.log`.

## D894 — Worker delivery recovery fixture bypasses the scanner entry contract

The first package graph passes twelve of fourteen uncached tasks in 11.112 seconds,
then platform fixture type checking rejects a two-argument scanner call and direct
entry offsets. Use the existing object input, duplicate-name reservation and
verified entry reader. Preserve `.local/personal-worker-packages-first.log` and
independent passphrase/source recovery assertions. No production parser changes
are required.

## D893 — Export Worker completion omits an existing ownership cleanup outcome

The first Worker static graph passes two of four uncached tasks in 4.751 seconds,
then platform compilation rejects the new cleanup receipt type. Existing owned
archive disposal can report `foreign` as well as `pending` or `complete`. Preserve
all three outcomes in the Worker protocol rather than asserting cleanup succeeded
or retrying removal of foreign ownership. Preserve
`.local/personal-worker-static-first.log`; unit coverage did not execute.

Resolution for D893–D898: strict message/ownership types preserve existing cleanup
outcomes; fixtures use validated entry reads and canonical strict cursor equality.
The parent accepts terminal shutdown evidence after cancellation without reporting
success, requires delivery before completion and closes unexpected transferred ports.
All eleven host controls, 110 affected integration cases and 1,179 units pass. Original
failures remain preserved. See [complete evidence](../plans/migration/evidence/05.5-personal-export-worker.md).

## D892 — Composed image fixture assumes the wrong signing transport headers

The corrected database graph passes 75 cases and fails the new archive case in
53.54 seconds (53.803-second uncached graph). Bounded diagnostics show successful
capture, immutable row read and actual image pin before signing fails. The fixture
expects no Authorization header on the service-side signing call, while the
existing image transport sends its fixed service credential there. Match that
existing server contract while keeping browser signed-byte GETs credential-free.
Preserve `.local/personal-image-download-sql-corrected.log` and the two bounded
`.local/personal-image-download-sql-diagnostic` logs. No production policy changes
are justified by this fixture mismatch.

## D891 — SQL image fixture attempts to update immutable confirmed metadata

The first composed database run fails setup and skips its one case in 3.09
seconds (3.349-second uncached graph). A guarded disposable diagnostic confirms
`EB_IMMUTABLE_FILE`: the fixture updates confirmed image metadata after insertion.
Parameterize the synthetic seed so its original insert carries actual image
metadata. Preserve the production immutability guard and the original seed
defaults. Logs: `.local/personal-image-download-sql-first.log` and
`.local/personal-image-download-seed-diagnostic.log`.

## D890 — SQL archive fixture overlooks the capture release receipt wrapper

The first composed static graph passes five of seven uncached tasks in 11.577
seconds, then root type checking rejects direct access to the held-session result.
The capture session returns both a value and a release receipt. Destructure both
and assert confirmed release before independent recovery. The interrupted coverage
execution is not a completed pass. Preserve
`.local/personal-image-download-static-composed.log`.

## D889 — Browser image fixture omits the signing response cache contract

The first image/session integration graph passes 27 of 28 cases in 2.54 seconds
(one of two uncached graph tasks succeeds in 4.583 seconds). The new session
fixture uses a generic Auth response without the image service's required
`Cache-Control: no-store` header, so the production transport correctly refuses
it. Add that header only to the signing fixture; preserve the production check
and the existing bad-header control. Preserve
`.local/personal-image-download-integration-first.log`.

## D888 — Image HTTP fixture assumes an unavailable global body type

The next package graph passes nine of ten uncached tasks in 7.879 seconds, but the
platform fixture refers to the unavailable global `BodyInit`. Infer the parameter
from the existing Response constructor instead of adding browser globals to the
portable platform type boundary. Preserve
`.local/personal-image-download-packages-final.log` and rerun the package gate.

## D887 — Image-copy regression fixture does not narrow the observed native result

The next package graph fails core test type checking because a native spy result
is not narrowed before its byte predicate, producing an implicit untyped parameter.
Three of seven uncached tasks succeed in 4.873 seconds. Treat the observed value
as unknown and require an actual Uint8Array before inspection. Preserve the same
owned-buffer assertion and `.local/personal-image-download-packages-corrected.log`.

## D886 — Personal image descriptor inference keeps a runtime-only import declaration

After browser wiring, the complete static graph passes, but the package graph
fails core lint because `imageVerificationSchema` is used only through `z.infer`
and requires a type-only import. Four of ten tasks succeed, two cached, in 3.659
seconds. Use `import type` without changing runtime behavior or validation, then
rerun package and integration gates. Preserve
`.local/personal-image-download-packages-wired.log`.

## D885 — Image transport reaches the unused-source gate before consumer wiring

The first corrected static graph stops at the unused-source check because the new
personal image transport has not yet been connected to browser-session composition
or its fixtures. Four of seven uncached tasks succeed in 8.287 seconds. Unit
execution is interrupted; no complete corrected coverage pass is claimed. Connect
the capability and current-session consumer, then rerun the full gate without
adding an exclusion. Preserve `.local/personal-image-download-static-corrected.log`.

## D884 — Captured-image validation retains its owned copy after refusal

Review while connecting personal image reads finds that the shared captured-image
validator copies caller bytes, then throws on a bad signature or checksum without
clearing that owned copy. The caller can clear its input but cannot reach the
validator's second copy. Add controls observing the actual allocated image copy
on both refusal paths; preserve caller bytes and successful returned ownership.
This concerns in-memory cleanup, not evidence of a persisted plaintext image.

The counterexample coverage run passes 1,172 cases and fails both new erasure
assertions in 7.55 seconds (two successful uncached tasks of three,
11.831-second graph). Both observed owned copies retain image bytes after refusal.
Preserve `.local/personal-image-download-buffer-counterexample.log`; add guaranteed
failure cleanup and retain original caller-ownership and success controls.

Resolution for D884–D892: shared image validation clears its owned failure copy;
current-session composition consumes the image transport; imports and native type
inference satisfy unchanged gates. Fixtures now supply the actual signing cache
contract, inspect the capture release receipt, insert valid immutable metadata and
match the existing service signing headers. Caller ownership, strict destinations,
credential-free byte GETs and every failure assertion remain intact. All 1,175
units, 135 affected integrations and 76 actual SQL cases pass. Independent recovery
checks all thirteen personal kinds and exact image bytes after capture cleanup.
See [complete evidence](../plans/migration/evidence/05.5-personal-image-download.md).

## D883 — Large personal archive fixture expects one bounded cleanup pass

The first real personal export graph passes four of ten cases and fails six in
28.8 seconds (33.071-second graph). Both 257-part cases complete independent
recovery but fail the fixture's immediate-complete cleanup assertion. Existing job
cleanup purges at most one bounded name page per call; this archive requires a
second pass, as the existing budget fixture already permits. Keep the bounded
production protocol and make this fixture assert the pending transition, bounded
completion and independent file/index absence. Preserve
`.local/personal-archive-writer-browser-first.log` and its original error contexts.

## D882 — Personal archive composition hides native quota errors after owner invalidation

The same first browser graph fails both scratch and archive quota assertions in
Chromium and WebKit. The spool itself preserves native failure, but the surrounding
writer composes storage cancellation into its held signal and can replace the
specific failure with cancellation. Add a focused counterexample at both the
archive append and scratch append boundaries, preserve bounded native settlement,
and retain cancellation and late-result cleanup. Do not weaken the specific quota
expectations. Preserve `.local/personal-archive-writer-browser-first.log`.

Resolution for D882–D883: the focused failure is reproduced with eleven passes
and one failure in 4.81 seconds (6.907-second graph). Bounded native settlement
preserves concrete writer errors, and browser jobs retain only sanitized platform
failure reasons for outer composition. Actual user-session cancellation still wins.
The corrected focused twelve cases pass; expanded integration passes 96 cases/nine
suites. Large-archive cleanup explicitly asserts pending then complete over two
bounded calls. All 110 expanded Chromium/WebKit cases pass, including original
quota and cleanup failures and all retained budget/writer/job controls. See
[complete evidence](../plans/migration/evidence/05.5-personal-archive-writer.md).

## D881 — Spool cancellation can hide the concrete native storage failure

The first actual Chromium/WebKit graph passes 42 of 44 cases in 46.3 seconds
(50.528-second graph). Both new quota controls fail their specific-error assertion;
round trip, tampering, cancellation and existing owned-storage/export controls pass.
Review finds that native archive writes invalidate their owner before rejecting,
so the spool's cancellation race can win over the concrete storage error. Add a
counterexample preserving `recovery_storage` when the native owner closes first,
then correct bounded settlement without reviving cancelled work. Preserve
`.local/personal-part-spool-browser-first.log` and its original error contexts.

## D880 — Spool crypto fixture narrows a broad native parameter union with casts

The corrected spool package graph passes nine of ten tasks, two cached, in 6.381
seconds, but type checking rejects two casts from the native algorithm union to
specific typed-array AES-GCM parameters. Validate the observed call parameters
with a strict schema instead. The runtime integration run independently passes
all 68 cases/six suites in 4.45 seconds (6.463-second graph); this does not convert
the failed type gate into a pass. Preserve `.local/personal-part-spool-packages-corrected.log`
and `.local/personal-part-spool-integration-first.log`.

## D879 — Spool fixtures retain unused cancellation parameters and a placeholder result

The first spool package graph fails lint on three unused signal parameters in the
memory storage fixture and an overwritten empty result in the browser fixture.
Seven of ten tasks succeed, with two cached, in 4.549 seconds. Have the synthetic
storage honor cancellation before effects and declare the result without a dummy
assignment. Preserve `.local/personal-part-spool-packages-first.log`; production
spool behavior is unchanged by these fixture corrections.

## D878 — Temporary spool declarations cross the platform type boundary incorrectly

The first spool static graph stops in the platform build after two successful
uncached tasks of four in 4.521 seconds. Inferred public AbortSignal declarations
cannot be named, CryptoKey is unavailable as a platform global type, and the native
append method returns a byte count instead of the spool port's void result. Add
explicit portable interfaces, infer the crypto key from the existing runtime API,
and adapt the append result without changing IO behavior. Preserve
`.local/personal-part-spool-static-first.log`; unit/coverage execution is not claimed
for this failed graph.

## D877 — Shared portable encryption does not clear its owned plaintext copy

Review before personal archive assembly finds that `encryptPortableBytes` snapshots
caller bytes into an owned buffer but does not erase that buffer after success or
failure. Caller cleanup cannot clear this second copy. Add regression controls that
observe the buffer passed to the actual encryption boundary while retaining exact
independent decryption and caller-ownership checks. Clear owned memory in guaranteed
cleanup before using this helper in the personal writer. This concerns in-memory
plaintext lifetime; no plaintext file or leaked archive is established.

The counterexample run passes five original cases and fails both new buffer-erasure
assertions in 0.463 seconds (2.547-second graph). The retained owned buffer still
contains the three synthetic plaintext bytes after either settlement. Preserve
`.local/personal-archive-encryption-counterexample.log`; guaranteed `finally`
cleanup is now added and must pass both original and regression controls.

Resolution for D877–D881: guaranteed owned plaintext cleanup, explicit platform
interfaces, cancellation-aware fixtures, schema-validated crypto parameters and
bounded native settlement are implemented. All 71 affected integration cases/six
suites pass; fourteen spool cases include original specific-error counterexamples
and cancellation bounds. All 44 actual Chromium/WebKit storage cases pass, including
both quota controls. Static and package gates pass, including all 1,160 units and
153 per-file four-metric 100% pure coverage gates. Original findings and failed runs
remain above. See [complete evidence](../plans/migration/evidence/05.5-personal-part-spool.md).

## D876 — Personal export session retains an unused destructured operation

The first session package graph fails platform lint on an unused operation binding
while removing the already validated RPC envelope from capture metadata. Seven of
ten tasks finish successfully in 4.551 seconds; two tasks are cached. Use the shared
context schema to strip the known envelope after strict response correlation,
then rerun the package gate. Preserve `.local/personal-export-session-packages-first.log`.

Resolution: parse the already correlated reply through the shared context schema,
stripping only the known operation envelope. Corrected package checks pass ten
tasks/two cached in 6.145 seconds; final composition checks pass ten tasks/three
cached in 5.562 seconds. All 78 affected integration cases pass, including original
budget lifetime controls. No runtime validation is weakened.

## D875 — Personal disposal fixture mixes a mutation with statement-snapshot readback

The first immutable capture/source graph passes 22 of 23 cases across two suites
in 10.48 seconds (10.793-second graph). The second purge reports absent, but a
count subquery in the same SELECT sees the earlier statement snapshot. Execute
purge and exact replay in separate statements before reading retained session and
receipt counts. Preserve `.local/personal-export-capture-sql-first.log` and the
expected zero session/one durable receipt result; production code is unchanged.

Resolution: separate purge, replay and readback statements preserve the correct
zero-session/one-receipt assertion. Production SQL is unchanged. The expanded
capture/source run passes all 27 cases in 11.62 seconds; the final compatibility
run passes all 154 cases/ten suites in 100.66 seconds, including the durable replay
and bounded cleanup controls. The original failure remains recorded above.

## D868 — Personal export fixture uses an unsupported image provenance

The initial personal source SQL graph has one pass/nine failures in 4.90 seconds
(5.231-second graph). Eight failures occur while seeding product_records because
photo_provenance uses typed, while the authoritative constraint permits camera_read
or remembered. Correct the synthetic photo provenance without changing product
constraints or assertions. Preserve `.local/personal-export-source-sql-first.log`.

Resolution: The fixture uses camera_read for the synthetic photo; authoritative product constraints are unchanged. Final affected verification passes all 74 SQL cases/six suites in 41.88 seconds (42.144-second graph).

## D869 — Personal source table returns exceed the existing catalog type contract

The same first graph's serializer-inventory case rejects two record return types.
The catalog intentionally models scalar and set-of-scalar routines. Use the existing
private set-of-JSONB row-envelope pattern for both personal source helpers instead
of broadening the catalog or skipping inventory checks. Preserve the complete
thirteen-kind field binding and lossless row assertions.

Resolution: Both private source helpers return the established set-of-JSONB envelopes. All thirteen field serializers and complete catalog inventories pass without changing catalog types. Final affected verification passes all 74 SQL cases/six suites in 41.88 seconds (42.144-second graph).

## D870 — Personal exact-number fixture exceeds the live version domain

The second source graph has eight passes/two failures in 4.87 seconds
(5.167-second graph). One fixture assigns maximum int8 to the live positive_integer
version domain, whose safe-integer bound is lower. Use the actual maximum live
version while retaining beyond-safe precision inside lossless JSON and decimal
fields. Do not weaken the domain. Preserve `.local/personal-export-source-sql-corrected.log`.

Resolution: The live version fixture uses 9007199254740991. JSON beyond safe integer precision, decimal strings, Unicode and UTC microseconds retain exact independent assertions. Final affected verification passes all 74 SQL cases/six suites in 41.88 seconds (42.144-second graph).

## D871 — Personal source fixture expects a generic denial for missing membership

The same second graph correctly refuses the removed member with
EB_MEMBERSHIP_REQUIRED, while the new fixture expects EB_DENIED. Preserve the
shared distinct required-state contract and correct the fixture expectation.
The active-session and missing-membership refusals remain mandatory.

Resolution: The test requires EB_MEMBERSHIP_REQUIRED for missing membership. Revoked-session refusal remains separately tested. Final affected verification passes all 74 SQL cases/six suites in 41.88 seconds (42.144-second graph).

## D872 — Personal source rejects retained encrypted backup objects as unsupported content

Review finds the new nonimage guard includes archive-part and encrypted-key objects.
Those objects are operational backup content, not unsupported personal documents.
The existing budget source excludes them. The twelve-case operational control reproduces a confirmed personal archive
part preventing source capture (ten passes/two failures). Retain document refusal
and ignore operational backup objects in the personal source as well.

Resolution: Confirmed archive-part and encrypted-key objects are excluded; confirmed documents still refuse capture, and pending documents are ignored. The original counterexample now passes. Final affected verification passes all 74 SQL cases/six suites in 41.88 seconds (42.144-second graph).

## D873 — Late-expiry instrumentation embeds JSON text as SQL code

The twelve-case operational control graph has ten passes/two failures in 5.13
seconds (5.411-second graph). D872 is reproduced as EB_DEPENDENCY_REQUIRED for an
operational archive part. The other failure is a fixture syntax error: its injected
sleep uses a JSON string representation instead of a quoted SQL string. Use the
existing SQL quote helper; retain the same instrumentation point and actual
post-read session-expiry assertion. Preserve
`.local/personal-export-source-sql-operational-control.log`.

Resolution: The fixture uses the shared SQL quote helper. The real session deadline passes after row reading/device composition and the final source authority check refuses it. Final affected verification passes all 74 SQL cases/six suites in 41.88 seconds (42.144-second graph).

## D874 — Personal source can carry credential fields inside provider preferences

Review finds the explicit source serializer copies provider_preferences JSON
without applying its existing strict inert-choice validator. Dedicated secret
columns are excluded, but a malformed saved object could still contain credential
fields. Reproduce refusal of a synthetic apiKey field, then use the existing
provider validator before returning personal settings. Preserve the stored value
and reject the export instead of silently deleting fields.

Resolution: The source applies the existing strict provider validator before returning settings. The synthetic apiKey counterexample now refuses export and preserves stored settings. Final affected verification passes all 74 SQL cases/six suites in 41.88 seconds (42.144-second graph).

## D863: restore image deadline fixture applies timezone conversion to an interval

The first image API SQL run passes seventeen cases and fails one in 8.81 seconds
(9.117-second graph). The caller-extension rejection fixture omits parentheses
around timestamp plus interval, so PostgreSQL resolves AT TIME ZONE against the
interval and raises undefined_function before reaching the assertion. Parenthesize
the timestamp expression; preserve the exact refusal assertion and unchanged
production SQL. Keep `.local/restore-image-api-sql-first.log`.

Resolution: All eighteen corrected SQL cases pass in 8.38 seconds (8.661-second graph), and all eighteen pass again in the broad affected graph. Only the timestamp fixture expression changes.

## D864: restored-image endpoint flattens worker errors to a generic retry

Review finds the image worker returns validated platform errors while the HTTP
failure mapper accepts DomainError. The first endpoint integration confirms four
failures/seven passes in 0.337 seconds (2.340-second graph): initial/final denial,
corrupt stored bytes and MIME mismatch return HTTP 503 instead of their specific
403/400 responses. Normalize known platform errors to DomainError at the endpoint
boundary while retaining sanitized unknown failure behavior. Keep
`.local/restore-image-api-handler-first.log` and the original assertions.

Resolution: Known worker errors now normalize to DomainError at the endpoint. All 81 final platform integration cases pass, preserving original denial and invalid-image assertions.

## D865 — Restored image SQL and service composition fails before confirmation

The first real SQL/decoder composition graph fails all three cases in 7.44 seconds
(7.710-second graph): valid bytes, deleted-session confirmation and corrupt stored
readback all return 503 instead of their expected outcomes. Preserve
`.local/restore-image-api-composition.log`. Trace the first failing boundary and
retain the authorization and stored-byte assertions while correcting it.

Resolution: The diagnostic identifies the authenticated Storage read route omitted by the fixture. Route assertions now match the actual separate read/upload paths. All three final real SQL/decoder composition cases pass; credentials, roles and byte checks remain.

## D866 — Restored-image Edge entry is missing from the unused-code entry inventory

The first complete static graph stops with four successful tasks of seven in
7.468 seconds because Knip reports the new restore-image Edge entry as unused.
It is built and configured for hosted invocation, but the explicit platform entry
inventory still lists only the four previous endpoints. Add the actual runtime
entry, retaining unused-code enforcement. Preserve `.local/restore-image-api-static.log`.

Resolution: The new runtime entry is explicitly registered with the existing Edge entries. Corrected static passes all seven uncached tasks, including Knip, and final root lint/types/source/unused passes six uncached tasks.

## D867 — SQL composition fixture implicitly casts boolean output through PostgreSQL text

After the Storage route correction, the broad image graph has 302 passes/two
composition failures across 304 cases/eighteen suites in 163.50 seconds
(163.772-second graph). A targeted diagnostic has one pass/two failures in 7.18
seconds (7.457-second graph) and exposes SQLSTATE 22P02 at the successful service
attestation result: assigning its boolean directly to a jsonb variable uses the
PostgreSQL text representation rather than JSON. Capture every RPC result with
explicit to_jsonb, retaining the true-result, role and publication assertions.
Preserve `.local/restore-image-api-sql.log` and
`.local/restore-image-api-composition-sql-diagnostic.log`. Production SQL and handler
bytes are unchanged by this fixture correction.

Resolution: The fixture explicitly captures RPC results with to_jsonb. All three real SQL/decoder cases pass in 7.94 seconds (8.215-second graph), with unchanged production SQL/handler bytes. The original 302-pass/two-failure broad run remains recorded.

## D855: restore completion lookup has an ambiguous request reference

The initial durable restore SQL suite passes seventeen cases and fails eight
(11.90 seconds; 12.185-second graph). Five failures expose an unqualified request
parameter colliding with the admission table's request column in fn_restore_result.
Qualify the parameter and preserve the original `.local/restore-jobs-sql-first.log`.

Resolved in the durable restore job increment. The corrected 25-case job suite passes. All expanded 31 job controls and the real adapter round trip pass in the wider graph and again in the final 60-case affected graph. The original finding and failed run remain recorded.

## D856: restore admission accepts a disabled underlying cron job

The same first suite reproduces admission succeeding when hosted configuration is
enabled but its owned cron job is inactive. Ownership validation intentionally
checks identity and command, not active state. Restore admission needs an explicit
active schedule check; the fixture's anticipated unavailable code also needs to
match the actual enforced contract. Do not count configuration alone as execution.

Resolved in the durable restore job increment. The corrected 25-case job suite passes. All expanded 31 job controls and the real adapter round trip pass in the wider graph and again in the final 60-case affected graph. The original finding and failed run remain recorded.

## D857: expired restore admission assumes its running claim also expired

The first suite shortens an admitted request deadline while its running job lease
remains valid. The runner passes expired=true to settlement, which correctly refuses
with EB_JOB_LEASE_LOST. Derive that argument from the actual claim deadline so the
expired admission can settle failure without publishing.

Resolved in the durable restore job increment. The corrected 25-case job suite passes. All expanded 31 job controls and the real adapter round trip pass in the wider graph and again in the final 60-case affected graph. The original finding and failed run remain recorded.

## D858: restore SQL fixture reads the role-reset command instead of its result

The first suite's generic-claim assertion receives RESET because the fixture puts
RESET ROLE after the final SELECT. Preserve the assertion and move final readback
after role cleanup or let the enclosing rollback reset the role. A second completion
readback uses the same ordering and must be corrected before rerunning.

Resolved in the durable restore job increment. The corrected 25-case job suite passes. All expanded 31 job controls and the real adapter round trip pass in the wider graph and again in the final 60-case affected graph. The original finding and failed run remain recorded.

## D859: durable restore integration fixture crosses a private package boundary

The initial static graph fails source boundaries before any task completes
(0.951 seconds). The platform integration imports two private core test files.
Keep platform synthetic values local and retain public product imports. Review also
moves the real SQL adapter fixture's existing scope.clear after the new job calls,
so those calls execute in the intended live session. Preserve
`.local/restore-jobs-static.log`; no interrupted coverage is passing evidence.

Resolved in the durable restore job increment. The corrected static graph passes seven uncached tasks, including all 1,150 units and 150 per-file pure coverage gates. Final inventory lint/types/source and platform lint/types also pass. The original finding and failed run remain recorded.

## D860: restore hosted transport fixture supplies a malformed synthetic token

The first platform integration run passes 47 cases and fails the new hosted RPC
case with unauthenticated (0.999 seconds; 2.976-second graph). Its placeholder token
does not satisfy the existing hosted credential shape. Supply the established
synthetic JWT structure with matching user, session, audience and issuer; keep
production credential validation unchanged. This remains a transport fixture,
not a hosted signature-verification claim. Preserve `.local/restore-jobs-integrations.log`.

Resolved in the durable restore job increment. All 48 corrected integrations across four suites pass in 0.987 seconds (1.256-second graph). Production credential validation is unchanged. The original finding and failed run remain recorded.

## D861: durable restore access matrix omits its new private resources

The wider SQL graph has 415 passes/ten failures across 425 cases and 21 suites in
177.70 seconds (177.973-second graph). Nine policy assertions find the two new
private tables missing from the independent access matrix. Review also finds the
five new routine entries absent there. The installed grants and resource inventory
already contain them; update the independent matrix with no direct table grants,
private helper denial and only the intended authenticated entry points. Preserve
`.local/restore-jobs-sql.log`; do not claim a passing full wide rerun.

Resolved in the durable restore job increment. All 60 corrected affected SQL cases across five suites pass in 43.59 seconds (43.856-second graph). Production SQL and application bytes are unchanged from the 415-pass/ten-failure wide graph. The original finding and failed run remain recorded.

## D862: portable catalog refusal control retains the old table count

The same wide SQL run's tenth failure expects 99 tables after rolling back its
synthetic added table. The real catalog now has 101. The negative unclassified-table
assertion itself still passes. Update only the exact post-cleanup count and retain
its negative control; no production schema or portable classification change is
needed for this correction.

Resolved in the durable restore job increment. All 60 corrected affected SQL cases across five suites pass in 43.59 seconds (43.856-second graph). Production SQL and application bytes are unchanged from the 415-pass/ten-failure wide graph. The original finding and failed run remain recorded.

## D854: lease extension may outlive its previously checked deadline

Review of current staging renewal finds that all old leases are checked before
an UPDATE extends them, but only the new leases are checked afterward. A deadline
could pass while that UPDATE or an intervening trigger runs; the operation would
then revive previously expired work. Append uses a similar extension sequence.
A deterministic delayed-update counterexample now reproduces both paths: renew and
append return allowed after their original deadline, failing the refusal assertion.
Preserve `.local/restore-lease-counterexample.log`. Add deterministic
mid-extension expiry controls and preserve the prior deadline through the final
check before relying on extension for durable job admission. Existing before-call
expiry tests alone do not establish this boundary.

Resolved in migration 0106: append preserves its original deadline and renewal
preserves the earliest selected deadline through the final post-write checks.
Both unchanged counterexamples now refuse. Nine regression cases cover row and
fragment rollback, selected peers, post-extension authorization delays, exact
replay, healthy renewal and later cleanup. All 158 affected SQL cases/ten suites
pass in 79.41 seconds (79.677-second graph). The original failure remains recorded.

## D853: the expanded expiry fixture omits its begin helper import

The first session-fencing static graph completes five tasks and fails root type
checking in 10.99 seconds after an added expiry control calls begin without its
fixture import. Coverage is interrupted with exit 130 and is not passing evidence.
Add the existing fixture import, retaining the new begin-expiry assertion, and
rerun the static and affected SQL checks. Production SQL is unchanged by this fix.

Resolution: all 360 affected database cases/fifteen suites pass in 135.13 seconds
(135.400-second graph), including both isolation levels and expiry during a single
statement. The original standalone revocation control now refuses access. The
corrected static graph passes seven uncached tasks; all 1,144 units and 149 per-file
pure coverage gates pass. Existing cleanup, grants, publication and scheduled-job
behavior remain covered without weakening identity or financial checks.

## D852: a stale restore snapshot retains a revoked Auth session

A deterministic disposable PostgreSQL counterexample establishes a REPEATABLE READ
snapshot, deletes its Auth session in another committed transaction, then requests
restore-stage status. The request succeeds although the session was already revoked.
The control expected refusal and fails with observed allowed. Preserve
`.local/restore-session-counterexample.log`. Managed session lifecycle writes lack
the identity statement lock used by users and membership, so this snapshot does not
see a serialization conflict. Add session lifecycle serialization and regressions.
Also check wall-clock expiry during long restore statements without changing global
mutation authorization or fabricating a user identity for future durable workers.

Resolution: all 360 affected database cases/fifteen suites pass in 135.13 seconds
(135.400-second graph), including both isolation levels and expiry during a single
statement. The original standalone revocation control now refuses access. The
corrected static graph passes seven uncached tasks; all 1,144 units and 149 per-file
pure coverage gates pass. Existing cleanup, grants, publication and scheduled-job
behavior remain covered without weakening identity or financial checks.

## D851: the staging transport fixture omits its explicit cache type

The first package graph completes nine tasks and fails platform test type checking
in 7.718 seconds. The synthetic fetch callback reads cache from the runtime's
RequestInit type, which does not include that field. Match the existing transport
contract's explicit no-store intersection; retain the assertion and runtime policy.

Resolution: the fixture matches the production contract without relaxing types or
assertions. Corrected static/package checks and all 61 relevant platform integration
cases pass. The 242-case database graph also passes, including the actual committed
adapter journey through all nine restore preparation operations.

## D850: the database adapter fixture lacks the restore staging operation

The first staging API static graph fails root type checking after five of seven
tasks complete in 10.94 seconds. The public operation union now includes
restore.stage.mutate, but the disposable database adapter fixture's exhaustive
RPC map omits it. Add the actual public RPC mapping and retain the strict union;
rerun the checks. Coverage was interrupted and is not passing evidence.

Resolution: the fixture matches the production contract without relaxing types or
assertions. Corrected static/package checks and all 61 relevant platform integration
cases pass. The 242-case database graph also passes, including the actual committed
adapter journey through all nine restore preparation operations.

## D849: the publication receipt is missing from the portable table inventory

Found 2026-11-04 in the same publication regression graph: the retained-reference
inventory cannot classify the new private receipt table's actor foreign key because
the table has not yet been explicitly excluded as operational state. The actual
retained graph still has 144 references; the receipt is not portable financial data.
Add its exact eight columns to the excluded inventory and advance the catalog's
expected total to 99 tables. Preserve the refusal for any future unclassified table
and every retained-key assertion. The complete graph records 556 passes/two failures across 558 cases/33 suites
in 258.87 seconds (259.158-second graph). The exact operational exclusion and
99-table expectation are added; all 144 retained references remain unchanged.
Corrected schema/constraint proof follows.

## D848: private restore table inventory still expects the pre-publication count

Found 2026-11-04 during the publication regression graph: the existing staging
privilege case expects nine private restore tables although the durable publication
receipt adds a tenth. It fails at the exact count before checking function and role
privileges. All 26 publication cases pass. The complete graph has 556 passes/two failures across 558 cases/33 suites in
258.87 seconds (259.158-second graph), with D849 accounting for the other refusal.
Only the expected table count advances to ten; every RLS, hardened invoker and
no-execute/no-DML assertion remains. Corrected affected-suite proof follows.

All 69 corrected schema/staging/constraint/publication/baseline cases across five
suites pass in 40.74 seconds (41.001-second graph). Inventory static checks pass
seven uncached tasks in 13.494 seconds. No production SQL/application byte changes
after the first wide graph; its 556 passes/two failures remain recorded.

## D847: a restore fixture assumed padded text for a native zero sort rank

Found 2026-11-04 in the first publication SQL suite: nineteen cases pass and the
budget-only case fails because native zero is rendered `0`, not the fixture's
assumed eight-place text. The run takes 9.61 seconds (9.898-second graph). This is
not a stored-value change. The assertion now compares the actual numeric rank to
zero directly; ownership, untouched preference and inbox assertions remain. No
production code changes for this correction. Complete publication proof follows.

## D846: preference fixtures omitted initialized rows and the expanded lock inventory

Found 2026-11-04 in the first complete decision graph: 187 cases pass and six fail
across 193 cases/twelve suites in 133.07 seconds (133.35-second graph). Four hosted
lock-order cases stop at their exact trigger inventory because it lacks the three
new hosted preference statement locks. The local cases pass. Two new preference
cases incorrectly assume Auth initialization leaves notification preferences absent;
the real Auth synchronization creates that row at version one.

The exact hosted trigger inventory now includes the three new triggers, with its
local inventory and every race assertion unchanged. The stable-review expectation
reflects the actual initialized version. Existing-row change coverage updates the
real row; a separate missing-row control deliberately removes it before review and
then proves a first insert conflicts. Production remains unchanged after the wide
run. The corrected graph and its original failures are recorded separately.

All 194 cases in the corrected twelve-suite graph pass in 135.72 seconds
(136.011-second graph), including 25 preference cases and all eight lifecycle races.
The production hash remains unchanged between wide runs. D844's canonical timezone
and caller-timezone-restoration cases pass in that same graph; D845's original
setup refusal remains recorded independently.

## D844: preference review hashes may depend on database session timezone

Found 2026-11-04 during review of the new private preference snapshot boundary.
Native `to_jsonb` timestamp serialization can depend on the SQL session timezone.
The same current preferences could therefore receive a different fingerprint in
another session without a user edit, causing a false conflict. A real database
counterexample changes only the session timezone between review and recheck.
The corrected counterexample reaches the intended assertion failure in 2.30 seconds
(2.566-second graph), with twenty cases intentionally unselected. The helper now
sets UTC only for its function call. The same assertion remains, and a separate
check verifies restoration of the caller timezone. Final regression proof follows;
the original setup failure is retained as D845.

## D845: preference counterexample used an invalid synthetic configuration name

Found 2026-11-04 in the first D844 counterexample: its one selected case fails
before the intended assertion because PostgreSQL rejects a hyphen in the custom
configuration name. Twenty cases are intentionally unselected. The run takes
2.53 seconds (2.813-second graph). Replace the test-only name with an underscore;
production and the timezone assertion remain unchanged. The repeated counterexample
must establish D844 independently; this setup failure is not its proof.

## D843: combined interrupted-state native/financial control refuses one graph

The first corrected-state regression records 213 passes and one failure across
214 cases/eleven suites in 97.23 seconds (97.501-second graph). Eight of nine new
controls pass. The combined native/financial/replay case returns
`EB_RECOVERY_INVALID` for one of its three fixtures; the loop does not identify
which graph or validation phase. Preserve `.local/restore-state-sql.log`.

Status: Investigating. Identify the specific graph and refusal phase before changing
production or expectations. Preserve native financial assertions and all three
fixture variants; do not infer success from the other state checks.

Follow-up: named cases isolate the failure to budget batches; both icon graphs pass.
The synthetic budget declares currency unlocked despite containing an import batch,
which actual native inserts permanently lock. Add an explicit shared-fixture currency
flag for matching manifest/control rows. Preserve the old unlocked fixture as a
negative financial-trial control. Production and original state assertions stay.
An intermediate edit omits forwarding the new fixture flag; lint refuses the unused
parameter before SQL runs. Forwarding is corrected and checks are repeated.

Resolution: the shared fixture now accepts an explicit currency lock flag for
both manifest and guard row. Its default behavior remains unchanged. The budget
fixture uses the truthful locked value, while a new negative control preserves the
old unlocked source and proves native validation passes but the financial trial
refuses it. All twelve state controls and 54 staging/native/constraint compatibility
checks pass in 33.89 seconds (34.254-second graph). Only test setup/diagnostics
change after the wide SQL run; production bytes and the original state assertions
stay unchanged. Root lint/types plus builds pass four uncached tasks in 8.824
seconds after the intermediate unused-parameter refusal. D843 is resolved.

## D841: restored transient states claim source work that no longer exists

The current personal projection copies `generating` icon state although restore
never recreates the source generation job. A real PostgreSQL counterexample returns
`generating|f|t|generating` where an interrupted image-less icon should become
pending, clear its obsolete attempt error and retain its original source history.
Budget projection also copies running receipt batches and committing imports; the
first combined counterexample cannot reach those assertions because of D842.
Preserve `.local/restore-state-before.log` (two failures, 2.43 seconds).

The corrected fixtures reach both expected assertion failures in 2.48 seconds
(2.757-second graph): `committing|running` instead of `review|pending`, and the
original icon mismatch. Source jobs remain absent.

Status: Fix under verification. Reset transient batch states to resumable data states and icon
state to pending, or generated when a retained completed image exists. Preserve
counts, images, timestamps and original staged rows. Do not create or resume jobs,
spend provider credits, or infer execution authority from restored metadata.

Resolution: migration 0100 returns committing imports to review, running receipt
batches to pending and generating icons to a retained completed image or pending
state. Source rows, completed counts and image/timestamp facts remain. Stable
states and historical errors stay unchanged; no job or provider request is created.
All twelve corrected state controls pass, including actual native/financial trials,
exact replay, tamper rejection and late-expiry rollback. The 66-case corrected
compatibility graph passes on unchanged production bytes after the D843 fixture
correction. D841 is resolved; initial expected failures remain recorded.

## D842: interrupted batch fixture omits current attribution fields

The first batch-state counterexample fails source validation before asserting state.
Its import and receipt fixtures omit required nullable `requested_by_attribution_id`
fields from the current portable profile. This is a fixture defect and does not
prove the intended state mismatch. The icon counterexample independently reaches
its expected assertion failure. Preserve the initial run under D841.

Status: Fix under verification. Add explicit null attribution IDs to both fixtures
without changing production or state assertions, then repeat the counterexamples.

Resolution: both nullable attribution fields are explicit. The repeat reaches the
intended batch and icon assertion failures in 2.48 seconds (2.757-second graph),
with no production or state-assertion change. D842 is resolved as a fixture issue;
D841 remains open until the corrected behavior passes.

## D839: general text trimming admits color values rejected by both browser engines

The initial theme validator uses JavaScript text trimming for outer and component
whitespace, with an equivalent SQL whitespace list. A real Chromium/WebKit control
shows both engines reject colors containing nonbreaking space, vertical tab or BOM
where the validator accepts them. Such values could restore but fail when applied
as CSS. The initial static graph passes, so schema-only agreement does not expose
this browser mismatch. Preserve `.local/restore-theme-css-diagnostic.log`.

Status: Fix under verification. Restrict color whitespace to CSS tab, line feed,
form feed, carriage return and space in both validators; retain original eligible
text. Add both-engine regression controls to the PWA gate. Re-run static coverage,
database agreement and browser checks after the correction.

Resolution: both validators now admit only CSS whitespace while retaining eligible
original text. Unit and SQL agreement cover every relevant whitespace code point.
Four real Chromium/WebKit cases verify valid colors unchanged and reject the
reported values, partial alpha numbers and mixed comma-separated RGB units. The
complete PWA gate passes thirteen cases, with the existing Chromium installation
check intentionally skipped in WebKit, in 23.6 seconds (24.059-second graph).
D839 is resolved; both the initial diagnostic and corrected evidence are retained.

## D840: theme SQL validator leaves a JSON column ambiguous with its parameter

The first theme regression records 143 passes and thirteen failures across 156
cases/twelve suites in 75.88 seconds (76.157-second graph). Theme execution reaches
unqualified `value` columns in two `jsonb_each` loops; PostgreSQL cannot distinguish
them from the validator's `value` argument. Catalog creation and static checks do
not execute those loop queries. Preserve `.local/restore-theme-sql.log`.

Status: Fix under verification. Qualify both loop columns and the filter with an
explicit alias, preserving every validation condition. Regenerate catalogs and
rerun the complete affected SQL graph on corrected production bytes.

Resolution: both JSON loop queries now qualify their columns and filter. Both
catalogs regenerate. Root lint/types/source plus builds pass five uncached tasks
in 7.456 seconds; package/Edge checks pass ten tasks, two cached, in 6.743 seconds.
The complete rerun passes all 156 cases/twelve suites in 80.47 seconds
(80.736-second graph), including every failed theme/native case. Validation rules,
assertions and deadlines remain unchanged. D840 is resolved.

## D838: rounded-JSON control installs its native constraint before the intended phase

The first event-notice regression records 138 passes and one failure across 139
cases/eleven suites in 88.82 seconds (89.093-second graph). All twelve new notice
controls pass. The added rounded-decimal counterexample installs its synthetic
native CHECK before staging/mapping, so source validation correctly refuses the
rounded value before the projected-native refusal assertion runs. Its positive
exact-decimal control passes.

Status: Fix under verification. Install the synthetic CHECK after projection for
the rounded counterexample, then retain the exact native refusal and temporary
cleanup assertions. Production source remains unchanged.

Resolution: install the synthetic constraint after staging and projection, so the
rounded-value control reaches the intended native validation boundary. No production
code or refusal assertion changes. All seventeen personal-projection controls pass
in 9.24 seconds (9.556-second graph), including the exact decimal success, rounded
decimal refusal and original oversized notification JSON rejection. Root lint/types
and dependency builds pass four uncached tasks in 7.194 seconds. D838 is resolved.

## D837: digest fixture identities use a different numbering representation

The first 126-case digest regression records 123 passes and three failures in
81.65 seconds (81.922-second graph). The core digest fixture builds UUID suffixes
from hexadecimal numbers while the shared database fixture uses decimal digits.
Its purported selected budgets and flows therefore resolve as unselected history,
causing mapping expectations and the currency-mismatch refusal to fail. The native
selection check alone passes but does not prove the intended selected-reference
path with those mismatched IDs.

Status: Fix under verification. Use the shared decimal-digit convention and rerun
all digest controls, keeping mapping, currency, native and historical assertions
intact. Production schema and SQL bytes remain unchanged.

Resolution: Fixture UUID suffixes now use the shared decimal-digit convention.
All ten corrected digest controls pass in 5.74 seconds (5.998-second graph),
including selected references, currency mismatch, complete native validation and
inactive variants. All 1,030 units pass again. Production bytes and every assertion
are unchanged; the first wide run remains recorded as 123 passes/three failures.
See [digest evidence](../plans/migration/evidence/05.5-restore-notification-digest.md).

## D836: model identifier end anchor can accept a trailing line terminator

Review of the initial personal-provider schema finds that JavaScript's dollar end
anchor can match before a final line terminator. A positive printable-character
pattern can therefore accept a model ID ending in a newline while SQL rejects it.
The initial fixtures check internal newlines but omit terminal newline/CRLF cases.

Status: Fix under verification. Require a nonempty string with no characters
outside printable non-space ASCII, and add terminal newline, carriage return and
CRLF cases to shared unit and actual database agreement controls.

Resolution: The guard now requires nonempty text and rejects every non-printable
or space character. All 985 units and 116 SQL cases pass, including all byte-range
characters and terminal newline/CR/CRLF agreement. No identifier is normalized and
no assertion is removed. See [provider evidence](../plans/migration/evidence/05.5-restore-provider-preferences.md).

## D835: shared preference guard has an ambiguous procedural CASE expression

The first chart migration catalog check fails while compiling the personal restore
projection. Its unparenthesized Boolean CASE in an IF condition is parsed as an
incomplete procedural expression. The entire hosted migration transaction rolls
back; no catalog refresh or restore evidence can be claimed from that run.

Status: Resolved. Parenthesize both Boolean CASE expressions and
rerun real catalog generation and the affected restore controls. An intermediate
local retry also refuses the pending migration checksum update before connecting.

Resolution: Both CASE expressions are parenthesized and the migration ledger is
refreshed. Local/hosted catalogs regenerate successfully. All 208 SQL cases across
thirteen suites pass, including strict chart semantics, planner regression, native
revalidation, privilege denials and rollback. See [chart evidence](../plans/migration/evidence/05.5-restore-chart-preferences.md).

## D834: staging privilege control still expects the previous private routine count

The twelve-suite planner regression runs 196 cases: 195 pass, and the existing
staging privilege control expects 34 private restore routines while the new
selected-budget resolver correctly raises the exact count to 35. Both hardened
invoker predicates return true. Preserve the count/invoker/search-path checks and
all following role-denial assertions; update only the reviewed expected count,
then rerun the staging and planner security controls. The full initial graph is
not a passing result. Preserve `.local/restore-planner-sql-final.log`.

Resolution: The exact count is updated to 35 for the new private selected-budget resolver. All 28 planner/staging controls pass in 18.48 seconds, including the unchanged invoker/search-path and all client/service role-denial assertions. The initial full graph remains recorded as 195 passes/one stale fixture failure; production bytes are unchanged. See [planner evidence](../plans/migration/evidence/05.5-restore-planner-preferences.md).

## D833: deleted planner account preferences initially lack a durable inert marker

Review after the first eleven planner SQL controls pass finds that missing account
columns receive a non-live historical alias but retain the active account column
kind. A later restore with a matching selected live identity could interpret that
old preference as an active account column. Historical layout facts must not regain
meaning merely because an ID exists. Add a distinct historical-account variant,
demote missing references during projection and preserve already historical variants
even when selected live data has the same source ID. Verify both cases and exact
native revalidation before resolving. Preserve the initial SQL evidence without
claiming it covered this newly identified boundary.

Resolution: Missing accounts project as explicit historical-account columns. Previously historical columns remain inactive even when their source ID matches a selected live account. The twelfth planner SQL control verifies both cases, and all 28 final planner/staging controls pass alongside native revalidation. Core tests cover historical variants and duplicate active/historical identities. See [planner evidence](../plans/migration/evidence/05.5-restore-planner-preferences.md).

## D832: proposal reference helper initially uses an unsupported catalog return type

The first hosted catalog generation fails validation because the new private
reference extractor returns an anonymous PostgreSQL record. The shared catalog
contract intentionally rejects unsupported raw result types; the local catalog
had already regenerated unchanged. The initial 41 proposal SQL controls pass, but
that is not complete type-generation evidence. Keep the strict catalog gate and
use the existing set-of-JSONB private boundary for the validated path/entity/UUID
reference records. Regenerate both catalogs and rerun the affected SQL and static
checks before resolving.

Resolution: The extractor returns validated path/entity/UUID objects through the
existing set-of-JSONB result contract. Both actual catalogs regenerate; the local
catalog is unchanged. All 245 affected SQL cases across fifteen suites and all
841 units pass; 138 pure files meet per-file four-metric 100%. No unsupported
catalog type is admitted. See [proposal evidence](../plans/migration/evidence/05.5-restore-receipt-proposals.md).

## D829: scheduled restore migration initially omitted from source classification

The first static/coverage graph stops at the source inventory gate because
`0088_restore_housekeeping.sql` has no classification. Zero tasks complete;
coverage does not run to completion. Add the transactional migration as an effect
boundary with disposable database verification, retain the gate, and rerun the
complete static/coverage graph. Preserve
`.local/restore-housekeeping-static-initial.log`.

Resolution: The migration is explicitly classified as a transactional effect boundary. The final seven-task static graph passes, including all 800 units and all 134 pure files at four-metric 100%. See [maintenance evidence](../plans/migration/evidence/05.5-restore-housekeeping.md).

## D830: maintenance concurrency control retains the previous two-request expectation

The first integration graph runs 614 cases: 613 pass and the worker concurrency
control fails because independent maintenance reaches three simultaneous requests
while the earlier test expects two. The new orchestration deliberately permits
three sequential maintenance paths plus one job path, at most four calls, so
restore progress does not wait for a slow backup response. Preserve an explicit
limit: hold the job call open until all three maintenance requests overlap and
assert exactly four, followed by zero active calls and timers. This is an
intentional operational concurrency change, not evidence from the initial failed
control. Preserve `.local/restore-housekeeping-integration-initial.log`.

Resolution: The revised control holds the job request for five milliseconds while all three maintenance paths overlap, asserts exactly four active requests, and verifies zero remaining calls/timers. An intermediate twenty-millisecond fixture delay exceeded its ten-millisecond request timeout and produced a 503; that second full run retains 613 passes/one failed fixture. All 25 final worker/maintenance integrations pass without changing production deadlines or weakening their checks. See [maintenance evidence](../plans/migration/evidence/05.5-restore-housekeeping.md).

## D831: service-role race fixture cannot establish its shared barrier snapshot

The first maintenance SQL graph runs 106 cases: 105 pass and the new concurrent
worker control times out before its barrier releases. The fixture switches to the
service role before the shared helper reads the owner-only budget table to establish
a snapshot. That role intentionally has no direct table read. Keep the permission
restriction; establish the test barrier first and switch roles immediately before
the actual maintenance RPC. Add a direct denial assertion and rerun both real
service workers. Preserve `.local/restore-housekeeping-sql-initial.log`.

Resolution: The fixture establishes its shared barrier before switching each actual RPC to the service role. Direct budget-table access is explicitly denied. All 106 affected SQL cases pass, including concurrent service workers and the real SQL/HTTP scheduled composition. See [maintenance evidence](../plans/migration/evidence/05.5-restore-housekeeping.md).

## D826 — Root SQL image fixture resolves a dependency owned by the platform package

The first integrated static/coverage graph fails unused-dependency checking because
the new root SQL test directly resolves the image decoder WASM package, which is
declared by the platform workspace. The graph interrupts coverage before completion;
that run supplies no passing coverage result. Keep dependency enforcement intact.
Move decoder test initialization into a reusable platform-owned fixture and call it
from SQL and platform integration tests, without adding an unnecessary root runtime
dependency or ignoring the diagnostic.

Resolution: A platform-owned test fixture resolves its declared WASM dependency and initializes the existing decoder. Both the SQL and platform tests reuse it. Dependency checks, root types and complete pure coverage pass; twelve corrected integrations and four final real SQL controls pass. See [byte-processing evidence](../plans/migration/evidence/05.5-restored-image-bytes.md).

## D827 — SQL transport fixture uses a browser-only response body type

The corrected static graph reaches root type checking and reports that `BodyInit`
is unavailable in the Node-only script configuration. Coverage is interrupted again
and is not a passing result. Infer the accepted body from the actual `Response`
constructor, retaining the existing script environment rather than adding DOM globals.

Resolution: The fixture infers its body type from the actual Response constructor. Root type checking and all 789 units pass with per-file four-metric 100% coverage for all 130 pure files. See [byte-processing evidence](../plans/migration/evidence/05.5-restored-image-bytes.md).

## D828 — Focused SQL verification overlaps a dependency rebuild

A focused SQL retry fails during module import with zero tests because a concurrent
integration task rebuilds the core package while SQL loads its exports. The earlier
48-case SQL run passes and the new initializer's twelve integration cases pass.
Serialize verification that depends on freshly built package output: finish the
static/build graph, then run SQL and integration checks without overlapping rebuilds.
Do not classify this aborted import as a database or image-validation result.

Resolution: Verification runs after dependent package builds complete. All four final real-database byte controls pass in 4.90 seconds; the corrected initializer integration passes all twelve cases. No overlapping build result is treated as passing. See [byte-processing evidence](../plans/migration/evidence/05.5-restored-image-bytes.md).

## D825 — Hosted lock-order controls fail after adding the private image deletion lock

The frozen full image graph reports four failed hosted lock-order controls while
all four local counterparts pass. The hosted control compares the exact enabled
statement-lock trigger inventory before running its races; its expected list does
not yet include the newly added private image-reservation delete lock. Preserve the
frozen run until completion, inspect its final assertion, then update the exact
inventory if confirmed and rerun every lock-order race. Do not weaken the inventory
comparison or count skipped race work as passing.

Resolution: The full graph confirms only the missing private deletion-lock entry in all four hosted failures (1,538 other cases pass). The exact expected inventory now includes it; all eight local/hosted races pass in 21.16 seconds. No production SQL or other implementation bytes changed. See [image staging evidence](../plans/migration/evidence/05.5-portable-restore-images.md).

## D823 — Restored image migration duplicates the existing file lock trigger

The first image database attempt fails migration setup before running its 37 cases.
A bounded disposable diagnostic reports SQLSTATE 42710: the file statement lock
trigger already exists for updates and deletes. Replace that trigger in the new
migration with one covering inserts, updates and deletes; do not remove the earlier
protection or change historical migration bytes.

Resolution: The new migration replaces the existing trigger with insert/update/delete coverage. The corrected expanded graph passes all 63 checks, including normal image intents, restore native trials and cleanup. See [image staging evidence](../plans/migration/evidence/05.5-portable-restore-images.md).

## D824 — Image reservation fixtures observe their command's pre-write snapshot

After the trigger correction, 35 image controls pass and two scope cases fail:
returned reservations are correct but a scalar subquery in the same SELECT observes
zero reservations. Run the write in its own SQL command, then inspect the durable
row count and exact replay. Preserve the requirement for one private reservation
and zero live file metadata; do not weaken the expected count.

Resolution: The fixtures write before the assertion command, then verify exact replay and one private reservation with zero live metadata in both scopes. All 63 expanded checks pass. See [image staging evidence](../plans/migration/evidence/05.5-portable-restore-images.md).

## D797 — Actual snapshot-to-staging controls fail before completing their proof

The first staging database graph reports eleven passes and two failures in 9.17
seconds. Both failures involve actual captured rows, including the record larger
than 4 MiB; independent row, authorization, replay, rollback, cleanup and privilege
controls pass. The disposable wrapper intentionally hides process diagnostics.
Capture a bounded SQLSTATE/message from a second rolled-back synthetic transaction
to identify the failing boundary without exposing database statements or payloads.

D797 diagnosis: the focused diagnostic fails both controls in 3.54 seconds with
eleven unrelated cases skipped, observing the expected recovery-invalid 22023.
The actual snapshot table already requires a final newline; both new fixtures
append a second newline and therefore submit an empty record. Pass the original
captured bytes unchanged. Preserve strict empty-record refusal and the bounded
synthetic diagnostic. The large-row proof must still traverse actual 64 KiB units.

Resolution: The fixtures submit captured bytes without a second newline. Both actual-snapshot and 5 MiB unit-assembly controls pass; empty-record rejection remains unchanged. All 55 relevant database checks pass. See
[staging evidence](../plans/migration/evidence/05.5-portable-restore-staging.md).

## D798 — Portable schema drift control retains the previous total table count

The second staging database graph reports 51 passes and one failure in 38.88
seconds. All thirteen staging controls and both catalog/privilege suites pass.
After rejecting and removing its deliberately unclassified table, the portable
schema control still expects 88 tables instead of 93, omitting the five newly
classified private staging tables. Update the exact expected count while retaining
all field/type/key checks and the deliberate unclassified-table rejection.

Resolution: The drift control now expects all 93 classified tables, with its deliberate unknown-table rejection and exhaustive inventory comparisons intact. All 55 relevant database checks pass. See
[staging evidence](../plans/migration/evidence/05.5-portable-restore-staging.md).

## D791 — First portable row proof assumes the wrong profile count and ignores transaction output

The first focused database graph reports six passes and three failures in 10.716
seconds. Its profile equality check succeeds, but the extra fixture count expects
46 instead of the actual 47 retained entities. Its snapshot equality check returns
true inside a transaction, but the assertion expects only that scalar and ignores
command tags and the capture receipt. Assert the actual profile count and parse the
specific verified result while retaining the snapshot-ready receipt and rollback.
The third failure concerns invalid native values and is investigated separately.

Resolution: The fixture asserts all 47 retained profiles and parses the true scalar result alongside the snapshot-ready receipt and rollback. All 39 focused database checks pass. See
[row-validation evidence](../plans/migration/evidence/05.5-portable-row-validation.md).

## D792 — Native portable row domain rejection does not reach the expected recovery error

The first database graph's exact scalar/precision test fails while exercising invalid
native values. The row validator currently sanitizes data exceptions but composite
conversion also enforces native domain constraints, which have distinct SQL error
classes. Capture the actual rejection code with a synthetic database-only control
before adjusting error handling. Preserve operational/system errors separately;
never suppress a native domain violation or accept the invalid row.

D792 diagnostic evidence: the focused database control reports SQLSTATE 23514
(check_violation), not the required sanitized 22023. The diagnostic graph fails in
2.375 seconds, with nine unrelated cases skipped. Handle native check/not-null
constraint violations alongside data exceptions, retaining rejection and the
independent exact-code control; operational/system errors are not swallowed.

Resolution: Native check/not-null violations remain rejected and are sanitized to the recovery-invalid 22023 code. The independent exact-code control passes. All 39 focused database checks pass. See
[row-validation evidence](../plans/migration/evidence/05.5-portable-row-validation.md).

## D793 — Portable validation migration omitted from source classification

The first static graph stops at source inventory validation in 359 milliseconds,
with zero of three tasks completed. The new test is classified but its migration
is missing. Classify the migration, enumerate the three private helpers in the
resource and privilege inventories, and verify both catalog modes.

Resolution: The migration and all three private routines are classified. Both raw catalogs and the complete local/hosted privilege matrix pass. All 39 focused database checks pass. See
[row-validation evidence](../plans/migration/evidence/05.5-portable-row-validation.md).

## D794 — Personal preference positive fixture uses an invalid native kind

The second database graph reports fourteen passes and one failure in 15.47
seconds. The array cases complete, but the adjacent positive preference fixture
uses `synthetic`, which the existing notification-kind domain excludes. Use the
actual supported `system` value and retain an explicit rejection case for the
invalid value. Native domain enforcement must remain intact.

Resolution: The positive personal preference fixture uses the supported system kind; the invalid synthetic kind remains an explicit rejection case. All 39 focused database checks pass. See
[row-validation evidence](../plans/migration/evidence/05.5-portable-row-validation.md).

## D790 — Row-framing iterator control does not match the native iterator return type

The first row-framing package graph fails strict type checking after 4.894 seconds,
with two of six tasks successful. Its adversarial typed-array fixture uses a generator
whose return type is void, while the native iterator returns undefined. Return an
actual alternate typed-array iterator instead; keep the hostile-iterator assertion
and strict compiler settings. Production framing must continue reading native indexed
bytes without invoking caller-provided iteration or subarray methods.

Resolution: The adversarial fixture returns a native alternate iterator, while production framing reads indexed native bytes. Strict package types, all 782 units, per-file four-metric coverage and all twenty recovery integration controls pass. See
[row-framing evidence](../plans/migration/evidence/05.5-portable-row-framing.md).

## D782 — Draft authenticated recovery can replace typed failures after owner invalidation

Review of the new recovery composition finds that its generic cancellation check
runs before preserving a typed native storage or retry failure. The catalog can
invalidate its owner while returning that original failure, which would incorrectly
turn quota or lost-acknowledgment results into cancelled. Preserve the concrete typed
failure unless the caller explicitly cancels; keep deadlines and unknown diagnostics
sanitized. Also erase plaintext from crypto promises that settle after cancellation,
and use monotonic elapsed time when synchronous work delays a timer callback.
Verify these boundaries before claiming authenticated recovery complete.

D782 first focused result: thirteen controls pass, but typed quota preservation
still returns cancelled; the graph fails after 22.675 seconds. The catalog's
invalidation signal also wins the generic interruption race before its original
rejection arrives. Isolate caller/deadline cancellation from catalog invalidation
for native catalog calls, await their bounded concrete outcome, and retain immediate
caller cancellation. Preserve this failure and verify the actual native path too.

Resolution: Caller/deadline cancellation is isolated from native invalidation so bounded concrete quota/retry results survive. Actual native image reservations, all eighteen recovery integrations and complete browser recovery pass; late bytes and monotonic deadline controls pass. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D783 — First authenticated recovery fixture fails the unused-parameter lint gate

The second package graph stops after 4.71 seconds with four of six tasks successful
because the manifest callback declares an unused parameter. The first production
package graph passed six uncached tasks in 6.815 seconds. Record actual delivered
manifests in the bounded fixture so their delivery can be asserted; retain the lint
rule and rerun package checks. No failed graph is reported as passing.

Resolution: The fixture records delivered manifests; strict lint and final package checks pass without exclusions. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D784 — Draft recovery fixtures do not preserve typed buffer and overload contracts

The third package graph fails type checking after 4.652 seconds, with five of six
tasks successful and three cached. A copied synthetic map infers a narrower buffer
than encrypted results, a manifest callback accesses budget counts without narrowing
scope, and a delayed decryption spy does not implement the library's stream overload.
Keep the strict types: annotate the fixture map, discriminate the manifest scope and
supply a fully typed delayed library boundary without casts or suppressed errors.

Resolution: The fixture map has the correct typed buffer contract, the budget scope is narrowed, and the delayed boundary implements all library overloads. Final types and all eighteen recovery cases pass without casts or suppressions. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D785 — Browser recovery comparison loses optional-state narrowing inside an image callback

The first browser fixture package graph fails after 9.715 seconds with five of six
tasks successful. Type checking correctly rejects a mutable optional comparison
fixture referenced inside Array.every after an outer assertion. Capture its checked
value in a local constant before comparing bytes; preserve strict null checks.

Resolution: The checked comparison fixture is captured before the nested byte callback. Strict types and actual saved-file recovery pass in both engines. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D786 — Browser decoder resource resolution crosses workspace dependency ownership

The first root/static graph fails unused-dependency checking after 5.099 seconds,
with three of seven tasks successful and two cached; coverage is interrupted.
The root fixture server resolves the decoder WASM dependency owned by the platform
workspace. Move installed resource loading into that workspace and import the
fixture resource loader. Do not duplicate the dependency, suppress the check, or
claim the interrupted coverage run passed.

Resolution: The platform-owned fixture loader resolves its existing decoder dependency. Unused-dependency, source-boundary and actual browser WASM decoding checks pass without duplicated dependencies or suppressions. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D787 — Draft native image reservation control is registered in six test tables

Review finds the same new native image-reservation case inserted into six independent
fixture tables. All thirty-four focused executions pass in 26.7 seconds, three graph
tasks in 30.717 seconds, but ten are redundant engine repetitions and do not represent
additional coverage. Keep the case only in its scoped index table, preserving its
assertions and every existing test; final counts must reflect unique registrations.

Resolution: Only the scoped index table registers the new case. The final browser storage graph passes 188 unique engine executions, retaining all original controls and one image-reservation case per engine. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D788 — Draft strict plaintext decoders silently remove a leading UTF-8 BOM

Review finds the default TextDecoder behavior removes a byte-order mark before
strict private-identity or JSON validation. That accepts bytes the own-format
encoder does not emit and bypasses the intended exact identity-line boundary.
Preserve a decoded BOM so the existing strict identity/JSON parser rejects it;
add explicit byte-prefix controls without relaxing valid UTF-8 handling.

Resolution: Both decoders preserve a BOM for strict downstream rejection. Explicit prefix controls pass; all 775 units and per-file four-metric coverage pass. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D789 — Indexed recovery inventory retains a pending-results sentence after its verified commit

Documentation review finds the engineering inventory still says indexed recovery
smoke/artifact results are pending, while the committed evidence and checkpoint
record their completed passes. Replace that stale sentence using the already
recorded eighteen-smoke and final artifact evidence; preserve historical metrics.

Resolution: The stale inventory sentence now records the eighteen-smoke and artifact passes already preserved in indexed recovery evidence. Documentation links and privacy checks pass. See
[authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## D781 — ZIP traversal masks classified storage and retry failures

Review while composing indexed recovery finds that the existing bounded ZIP reader
turns every source-read or name-reservation exception into recovery_failed. Native
quota and missing-commit-delivery deadlines therefore lose their meaningful typed
classification. Preserve validated platform error codes, keep explicit cancellation
distinct, and continue sanitizing unknown IO diagnostics. Add source and reservation
controls for quota, memory and retry failures while retaining the existing unknown
error and cancellation regressions. Indexed lookup must reuse that same reader.

Resolution: Shared sequential/indexed extraction preserves classified platform failures, prioritizes explicit cancellation and sanitizes unknown diagnostics. All fourteen focused reader controls and the full 554-integration graph pass; actual indexed and saved-file browser recovery passes. See
[indexed recovery evidence](../plans/migration/evidence/05.5-indexed-archive-recovery.md).

## D779 — Selected-file native callback loses the outer nullable-range narrowing

The first selected-file staging package graph fails type checking because the load
callback references a mutable nullable range variable. Preserve
`.local/archive-selection-package-first.log` (two successful tasks of six, 4.401
seconds); the interrupted aggregate is not a pass. Capture the already-validated
expected length as an immutable scalar before installing native callbacks. Keep
strict exact-result validation and compiler checks unchanged.

Resolution: The native load callback captures an immutable checked length. Corrected package checks pass without casts or relaxed typing; all eleven new selection integration cases and both actual engines pass. See
[selected staging evidence](../plans/migration/evidence/05.5-selected-archive-staging.md).

## D780 — Selected-file staging draft masks IO failures and omits margin arithmetic

Initial review finds that the staging catch classifies any aborted job signal as
user cancellation, although failed native writes also invalidate that signal. Keep
explicit caller cancellation distinct and preserve the original classified IO
failure. This is corrected before the first package graph; actual Chromium/WebKit
quota controls subsequently return recovery_storage for both archive and receipt
writes. Later boundary review finds the pure selection plan validates footprint
addition but leaves its sixteen-MiB advisory margin addition to the effect caller.
Validate that safe arithmetic while capturing the selection so invalid sizes cannot
escape as an unclassified preflight exception. Add the exact footprint-safe but
margin-unsafe boundary to the pure regression before final coverage acceptance.

Resolution: Explicit lifetime cancellation no longer masks typed IO failures from an invalidated job. Both actual engines preserve archive/receipt quota classification. The pure selection plan also validates margin addition during initial capture; the exact unsafe boundary is rejected and all 125 pure files retain per-file four-metric 100%. See
[selected staging evidence](../plans/migration/evidence/05.5-selected-archive-staging.md).

## D767 — Web service worker has no application registration consumer

The current web build configures the PWA plugin with injected registration disabled.
Repository search finds no application registration or update consumer. A generated
service worker alone does not activate the installed/offline application or provide
an actual download handler. Complete explicit registration and prompt-based update
ownership when integrating the verified archive download path, preserving the
approved PWA/Workbox baseline and local-only validation. Existing build evidence
must not be treated as proof of active service-worker behavior.

Resolution: Explicit production registration and custom Workbox composition pass actual offline/update controls in both engines. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D768 — Delivery effects assume DOM-specific ambient port types

The first delivery-effect package graph fails because this portable package's
runtime declarations expose MessagePort as a constructor value and MessageEvent
without a generic parameter. The first integration graph repeats these type errors
and is interrupted; neither aggregate passes. Preserve
`.local/archive-delivery-effects-first.log` and
`.local/archive-delivery-integration-first.log`. Infer a minimal native port surface
from the available constructor and use the handler's inferred event shape while
continuing to validate every event payload as untrusted input. Do not add DOM globals
to the portable package or relax type checking.

D768 follow-up: the constructor-based draft still assumes onmessage properties
missing from the installed runtime's MessagePort declaration. The second graph
fails and interrupts its integration task; preserve
`.local/archive-delivery-integration-second.log`. Use the common EventTarget
listener methods, guard the event's data property as unknown, and remove the exact
listeners during cleanup. Real native channels remain the integration boundary.

D768 correction follow-up: the third graph still fails because the edit did not
replace the two formatted event-data expressions. Preserve
`.local/archive-delivery-integration-third.log`. Both actual call sites now guard
`data in event` before passing the unknown payload to the strict parser. Run the
focused type/lint graph before restarting the complete integration suite.

Resolution: Minimal native constructor/EventTarget ports compile without DOM ambient additions or relaxed checks. Nineteen real-channel integration cases and both browser engines pass. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D769 — Draft download service leaves pending registrations outside lifecycle limits

Review of the first service handler finds that its bound counts accepted offers
but not concurrent pending client lookups. Disposal removes accepted offers yet
allows later registration and does not directly abort those pending lookups.
Interrupted registration can also report a retry timeout after session cancellation.
Capture immutable scope/lifetime dependencies, bound pending and accepted work
together, mark disposal terminal, cancel all owned operations and preserve cancellation
classification. Add real-channel service tests for these boundaries before browser
integration. The first handler package check passes; no runtime acceptance is
inferred from that check.

Resolution: Pending and accepted operations share a four-operation bound, disposal is terminal, live native client checks are captured, and cancellation remains distinct. Integration and browser refusal/lifecycle controls pass. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D770 — Unconsumed download offers retain cancelled producer slots

Review after the first twelve actual browser cases finds that producer failure
messages before consumption are left queued on an unstarted service-worker port.
The offer can occupy the per-window slot until its sixty-second expiry despite
known session cancellation. Observe unsolicited producer messages while an offer
is idle, retire it immediately, and detach that observer before stream ownership.
Verify a cancelled producer permits another offer from the same live window.

Resolution: Idle producer messages retire unconsumed offers immediately; exact observer cleanup precedes stream ownership. Same-window slot reuse and actual cancellation controls pass. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D771 — Expanded WebKit download graph has an intermittent stream failure

The first twelve browser cases pass. The expanded graph records fifteen passes
and one WebKit small-archive failure at actual saved-file retrieval:
`FetchEvent.respondWith received an error: [object Object]`. Preserve
`.local/archive-delivery-browser-second.log`; this aggregate is not a pass.
Trace the typed stream failure and native message lifecycle before accepting the
slice. Do not hide the failure with retries or weaken independent saved recovery.

D771 diagnostic follow-up: twenty focused executions record eighteen passes and
two native download failures. A second diagnostic graph records twelve passes
without reproduction. A third stops at a distinct fresh recovery-worker timeout
after twelve passes; preserve all three diagnostic logs and do not substitute
successful repetitions for a root cause or final acceptance.

D771 native cause captured: `.local/pwa-delivery-native-trace.log` records a valid
producer failure reply at offset zero, backed by WebKit `NotReadableError` from
`Blob.arrayBuffer()` on the exclusive source's first complete 8,167-byte range.
The archive had already passed full verification. This is not a transport parser
failure or an unclean service-worker origin. Replace owned-file Blob reads with
bounded checked reads through the already-held exclusive native access handle.
Preserve safe offsets, positive partial progress, cancellation, deadlines, private
byte ownership and uncertain-close handling. The failing graph records fifteen
download passes and one failure; passing PWA/coverage tasks do not change that result.

Resolution: Direct exclusive native-handle reads replace the captured failing Blob path. Strict partial counts, 256 KiB IO bounds, private byte ownership and existing cancellation/cleanup rules remain. Both corrected full browser graphs pass all sixteen delivery cases; the separate D772 recovery stall remains open. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D773 — Initial PWA composition assumes unavailable service-worker ambient declarations

The first PWA package graph fails type checking because the DOM application does
not include the complete native service-worker ambient library. Preserve
`.local/pwa-registration-package-first.log`; the interrupted aggregate is not a
pass. Use the explicit minimal native worker environment already accepted by the
shared adapter, with a typed precache manifest and skip-waiting operation. Do not
add conflicting global libraries or suppress checks. Registration review also
finds first installation can be mistaken for an update after clients.claim, and
a stale toast dismissal can hide a newer prompt. Track controller identity and
restrict dismissal to the explicit user action; verify the lifecycle boundaries.

Resolution: The service worker uses the explicit minimal environment plus its precache manifest. First activation is distinct from updates, and only explicit user dismissal hides prompts. Package and actual browser checks pass. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D774 — PWA lifecycle test filename is outside the component discovery pattern

The corrected PWA package graph passes eleven tasks and the existing twenty-one
component cases, but the new lifecycle file uses a .ts suffix while this suite
collects .component.test.tsx. That aggregate does not verify the four new cases.
Preserve `.local/pwa-registration-package-second.log`. Rename the file to the
established component-test convention, update its inventory entry and require its
actual execution before acceptance. Also retain the external-controller update
prompt when a later native installation event arrives; activation must not clear
a still-running page's need to reload.

Resolution: The lifecycle test uses the collected .component.test.tsx suffix; all four new cases execute, bringing the total to twenty-five. Cross-page reload requirements survive later installation events. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D775 — Cross-page update fixture acts before the receiving page observes the worker

The first built-PWA graph passes both offline-shell and accepted-update controls
in both engines, but both cross-page cases attempt direct skip-waiting before the
other page's registration wrapper observes its waiting worker. Preserve
`.local/pwa-browser-first.log` (four passes, two failures). The readiness expression
also treats an absent registration as ready. Require actual waiting-worker presence
and the second page's visible localized Reload action, then exercise that action
and verify the first page preserves its unsaved synthetic marker until its own
explicit reload. Do not add arbitrary delays or weaken the preserved-state check.

Resolution: The fixture observes an actual waiting worker and uses the receiving page's visible Reload action. Both engines retain the first page's state until its own explicit action. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D776 — Download fixture lacks an explicit service-worker isolation preflight

Review of the intermittent native evidence finds that unique ephemeral ports are
reserved within a test worker, but may be recycled in later executions. The fixture
checks empty OPFS and uses fresh browser profiles, yet does not verify an empty
native registration/cache state before its auto-registration script runs. Serve
an empty landing page, assert zero registrations/caches and no controlling worker,
then load the fixture. Explicitly unregister and clear caches during teardown.
This is an evidence gap; it has not been established as the cause of D771 or D772.

Resolution: An empty landing page establishes zero registrations/caches/controller before automatic setup, alongside empty OPFS. Explicit unregister/cache cleanup passes; this gap is not recorded as D771's native failure cause. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D777 — Native read progress can defer its timer-only deadline

Review of the corrected native archive reader finds that synchronous positive
partial reads can keep the microtask queue busy before the ten-second timeout
callback runs. Bound each native call as before and check monotonic elapsed time
between calls, retaining the timer for stalled asynchronous providers. Verify a
partial read that crosses its deadline without advancing the timer queue fails
with the retry classification and releases admission. An individual synchronous
OS call still requires the owning Worker termination backstop if it does not return.

Resolution: A monotonic deadline check runs before and after bounded native reads, retaining the timer for stalled promises. The regression crosses ten seconds through synchronous partial progress without advancing timer callbacks, then confirms admission/timer cleanup and retry. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D778 — Mutation smoke status locator also matches the new PWA notice

The first final smoke graph fails the lost-response/reload case because its global
status locator matches both the loading status and the PWA registration-failure
toast. This fixture deliberately blocks service workers for routed local SQL tests;
the new notice correctly surfaces that failure. Scope assertions and Retry to the
specific unconfirmed-budget status while preserving the committed-row, same-request,
no-duplicate and cleared-persistence checks. Keep the blocked-registration behavior
visible and leave dedicated actual-PWA coverage enabled. The failed case also reports
a pending routed database call after teardown; preserve the complete failed graph
and verify the corrected complete smoke run before acceptance.

Resolution: The smoke case scopes status and Retry to the unconfirmed budget operation while leaving the independent PWA failure notice visible. All eighteen smoke cases pass with unchanged committed-row, original-request, no-duplicate and persistence assertions. See
[PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## D764 — Export recovery fixture assumes narrower byte and manifest types

The first export-composition package graph fails type checking. The synthetic
ciphertext map requires an ArrayBuffer-backed view while the encryption library's
return type permits a broader backing buffer. A budget-only assertion also accesses
a field on the shared manifest union without narrowing it. Preserve the failed
`.local/portable-budget-export-integration-first.log`; its interrupted aggregate is
not a passing integration result. Copy encrypted bytes into owned fixture storage
and assert the complete scoped result without casts or relaxed compiler options.

Resolution: the fixture stores owned ArrayBuffer-backed copies and checks the complete budget-scoped result. Corrected package checks pass all 518 integration cases without casts or relaxed compiler settings. See
[encrypted export evidence](../plans/migration/evidence/05.5-encrypted-budget-export.md).

## D765 — Draft archive owner does not interrupt metadata when its separate lifetime ends

Review of the first complete archive owner finds that its writer follows the user
session lifetime, while metadata waits follow only the hosted hold. An independently
aborted session lifetime can therefore leave a pending metadata operation waiting
until its separate hold or request deadline ends. Bind both lifetimes during archive
construction and verification, then detach only the completed work signal so hosted
lease release cannot invalidate the retained local archive. Add actual browser
controls for pending metadata cancellation and readback after hold release.

Resolution: construction and verification combine the hold and writer/session cancellation signals. Completed storage keeps its independent user-session lifetime. Both Chromium and WebKit cancel pending metadata on session end, independently decrypt after hold release and refuse subsequent reads after session end. See
[encrypted export evidence](../plans/migration/evidence/05.5-encrypted-budget-export.md).

## D766 — Archive owner binds an unused yielded value

The first archive-owner package graph fails lint because the complete-verification
loop binds an unused yielded value. Preserve
`.local/portable-budget-export-owner-package.log`; the aggregate remains failed.
Drain the iterator explicitly, retain hold checks after each yield and guarantee
iterator return in a finally block. Do not disable the unused-variable rule or
skip any entry verification.

Resolution: explicit iterator draining checks the hold after every yield and guarantees iterator return. Corrected lint, types and build pass; actual complete owner readback passes in both browsers without skipping verification. See
[encrypted export evidence](../plans/migration/evidence/05.5-encrypted-budget-export.md).

## D763 — Draft reverse export accepts absent-entity fragments or missing offset evidence

Review of the unshipped export summary finds that a zero-row fragment for an entity
declared absent can pass its row-total bound. Completion also checks only offset
values that exist, allowing a missing required offset to escape that final check.
Reject every data fragment for an absent entity. Require offset-zero evidence for
every present entity and no offset evidence for absent entities. Add pure failure
controls while retaining exact row, byte, part, image and generation totals.

Resolution: reverse accounting now refuses every fragment for an absent entity.
Completion requires offset-zero evidence for each present entity and no offsets
for absent entities. Meaningful failure controls cover both original findings,
while exact generation, row, byte, image and part checks remain intact. All 756
unit cases pass; all 123 pure files meet per-file four-metric 100%. See
[archive receipt and accounting evidence](../plans/migration/evidence/05.5-archive-receipts.md).

## D720: final receipt inspection assumes an optional empty failure list exists

Found 2026-11-01 after the successful managed run and independent deletion proof:
an ad hoc verification raises `KeyError` when the successful private ledger omits its
optional `failures` member. No source or resource mutation follows that inspection.
The corrected read treats absence as an empty list while still requiring completed
cleanup, unchanged source hashes and independent resource absence. All checks pass;
no local disposable database remains. Preserve
`.local/backup-download-edge-final-receipt-check.json`.

## D715: actual authenticated backup download fails after successful publication

Found 2026-11-01 during the first isolated managed download-access proof. Public
creation, nine Edge units, publication and independent decryption succeed, but the
production authenticated download child fails. Its coarse diagnostic does not yet
identify the failing substep; no download pass is claimed. Preserve the first
controller log, immutable source receipts and diagnostic ledger. Guarded deletion
succeeds and a fresh complete organization listing confirms temporary-project absence
and original-project presence at 2026-11-01T19:53:34.350975+00:00. Add bounded sanitized
substep diagnostics and rerun the same complete scope without weakening assertions.
The second run repeats the failure at the first ciphertext GET: no-hold and active-hold
reads both return HTTP 400, while bootstrap, begin, exact replay and cleanup release
return HTTP 200. The production reader correctly reports unavailable bytes. Independent
absence is confirmed again at 2026-11-01T19:56:12.020244+00:00. A third isolated run
adds restrictive-only request-context diagnostics to distinguish the role, operation
filter and current-actor helper; no production authorization is broadened.
The third complete replay still fails; its transactional diagnostic rolls back with
the refused read. Independent absence passes at 2026-11-01T19:59:40.097470+00:00.
The fourth replay preserves Boolean observations across rollback: current role,
actor and held-object authorization all pass, but the exact operation comparison
fails despite a nonempty operation. Independent absence passes at
2026-11-01T20:03:20.402370+00:00. A separate narrow diagnostic captures the actual
operation `object.get_authenticated_info` for the external authenticated GET; it
does not claim complete download success. That disposable is independently absent
at 2026-11-01T20:04:26.741179+00:00.

Correction in progress: admit that exact managed info operation under the same
current-owner and personal-hold predicate, consistent with the provider's documented
[read policy](https://supabase.com/docs/guides/storage/security/access-control).
Listing, signing, unrelated metadata routes and writes remain denied. The SQL fixture
now preserves the provider's optional operation prefix normalization. Positive and
negative cases cover both permitted read operations and prefixed names. Complete
corrected local and actual managed checks remain pending.

Resolution: the complete final noncacheable Edge replay exits zero with the original
functional assertions intact. All eight ciphertext objects verify; no-hold, post-release,
expired, co-owner and revoked reads are denied, while direct Storage stays closed.
Eight download-worker shutdown observations peak at 100 milliseconds CPU and 14,876,751
bytes memory. Guarded deletion and a fresh complete listing at 2026-11-01T20:29:19.860555+00:00
confirm temporary-project absence and original-project presence. Frozen source hashes
remain unchanged. The earlier failed runs remain preserved.

## D716: managed Storage serves cached ciphertext after a confirmed hold release

Found 2026-11-01 in the corrected actual download replay. The two-operation policy
permits all eight ciphertext objects and the production reader verifies their exact
bytes and digests. Renewal and release return HTTP 200, but rereading the previously
fetched first object also returns HTTP 200 after release. The client's `cache: no-store`
setting does not establish current server authorization through this managed path.
The post-release denial assertion fails and is retained. Preserve the corrected-run
controller log and immutable source receipt. Guarded deletion succeeds; a fresh
complete organization listing confirms disposable absence and original-project presence
at 2026-11-01T20:10:35.793293+00:00.

Correction: keep the bucket closed to direct user reads and use a narrowly scoped
Supabase Edge POST endpoint. It must validate bounded object input, check the existing
current-user SQL hold predicate before and after fetching and verifying one ciphertext
part, return noncacheable bytes and never expose service credentials or signed URLs.
Retain the identical post-release, expiry, co-owner and revocation denial checks.
This follows the approved narrowly scoped Edge boundary; no application server or GCP
resource is introduced. Implementation and complete verification remain pending.

Resolution: the complete final noncacheable Edge replay exits zero with the original
functional assertions intact. All eight ciphertext objects verify; no-hold, post-release,
expired, co-owner and revoked reads are denied, while direct Storage stays closed.
Eight download-worker shutdown observations peak at 100 milliseconds CPU and 14,876,751
bytes memory. Guarded deletion and a fresh complete listing at 2026-11-01T20:29:19.860555+00:00
confirm temporary-project absence and original-project presence. Frozen source hashes
remain unchanged. The earlier failed runs remain preserved.

## D719: download runtime observation reaches the provider analytics rate limit

Found 2026-11-01 after the actual Edge download replay passes all functional assertions:
eight verified ciphertext objects, no-hold and post-release denial, exact replay,
renewal, expiry, co-owner isolation, direct Storage closure and ownership revocation.
Three job-worker shutdown observations pass their CPU/memory bounds. The new download
endpoint has not yet emitted a shutdown observation when five-second analytics polling
receives HTTP 429; the diagnostic retry is also rate-limited. The controller exits 1
and is not reported as a complete pass. Guarded deletion succeeds. Preserve
`.local/hosted-download-edge-controller.log` and its immutable source receipt.

Use a bounded delayed shutdown observation and slower polling for the unchanged download
bundle. Keep the same CPU/memory limits and complete functional assertions. No paid
resource or production timeout is introduced; corrected actual verification is pending.

Resolution: the complete final noncacheable Edge replay exits zero with the original
functional assertions intact. All eight ciphertext objects verify; no-hold, post-release,
expired, co-owner and revoked reads are denied, while direct Storage stays closed.
Eight download-worker shutdown observations peak at 100 milliseconds CPU and 14,876,751
bytes memory. Guarded deletion and a fresh complete listing at 2026-11-01T20:29:19.860555+00:00
confirm temporary-project absence and original-project presence. Frozen source hashes
remain unchanged. The earlier failed runs remain preserved.

## D717: new download endpoint fixture uses a DOM-only header alias

Found 2026-11-01 in the first Edge-correction package run: platform test type checking
rejects `HeadersInit`, which is absent from the Node test configuration. Seven of ten
graph tasks complete in 12.813 seconds before failure interrupts the integration run.
Use the supported `RequestInit` header property type and rerun complete package checks.
Preserve `.local/backup-download-edge-packages-first.log`; no complete pass is claimed.

Resolution: the supported Node header type and complete synthetic response contract
are in place. The corrected complete package graph passes twelve uncached tasks in
14.268 seconds, including all 427 integrations across 45 files, 21 components, builds,
lint, styles and type checking. No production assertion is relaxed.

## D718: stalled download fixture omits the required noncacheable response header

Found in the same first Edge-correction run: the caller-cancellation case returns an
explicit synthetic binary stream without `Cache-Control: no-store`. The client rejects
it before the intended stalled-body cancellation, producing a failed case and an
asynchronously handled rejection warning. Add the actual endpoint response header to
that fixture and retain explicit rejection coverage for a missing cache directive.
Rerun the complete integration suite; do not weaken the production header requirement.

Resolution: the supported Node header type and complete synthetic response contract
are in place. The corrected complete package graph passes twelve uncached tasks in
14.268 seconds, including all 427 integrations across 45 files, 21 components, builds,
lint, styles and type checking. No production assertion is relaxed.

## D714: anonymous Storage policy invokes an authenticated-only helper

Found 2026-11-01 in `.local/backup-download-access-sql-first.log`: the existing
anonymous/broad-policy test fails despite a false authenticated-role guard. An
independent disposable diagnostic reports SQLSTATE 42501 and permission denied for
`fn_backup_object_read_allowed`. Preserve
`.local/backup-download-access-anon-diagnose.log`. PostgreSQL checks function
permissions even when the Boolean role branch cannot allow the row. Separate the
anonymous restrictive policy from the authenticated helper policy, keeping helper
execution authenticated-only and all write/list/sign restrictions intact. Update
the exact restrictive-policy count and rerun both full Storage/download suites.

Resolved with distinct anonymous and authenticated restrictive SELECT policies.
The helper retains authenticated-only execution. All 47 download, Storage and
privilege cases pass in 66.11 seconds (66.369-second graph), including the original
anonymous broad-policy guard. No read/list/sign/write restriction is weakened.

## D713: object-permission fixture parses PostgreSQL boolean text as JSON

Found 2026-11-01 in `.local/backup-download-access-sql-first.log`: the malformed
identity case parses raw PostgreSQL boolean output through a JSON reader. The run
records two failures and 67 passes across five suites in 92.34 seconds
(92.608-second graph). Encode the Boolean as JSON in the fixture query and rerun
the complete download suite. Preserve the failed result.

Resolved by encoding the Boolean with to_jsonb before the fixture JSON reader.
All 24 download cases pass in the corrected complete three-suite SQL run.

## D712: download fixture assigns potentially shared crypto bytes to owned-buffer storage

Found 2026-11-01 in `.local/backup-download-access-packages-second.log`. Test
type checking rejects assigning the crypto library byte result, typed with an
ArrayBufferLike backing, to the fixture owned ArrayBuffer declaration. The graph
fails after seven successful tasks in 11.103 seconds and interrupts integrations.
Copy the small encrypted fixture into owned bytes; do not cast away the backing
buffer distinction. Rerun package type checking and integration tests.

Resolved by copying the encrypted fixture into owned bytes. The complete package
graph passes, including 419 integration and 21 component cases; no cast bypasses
the backing-buffer contract.

## D711: new download HTTP test declares an unused request parameter

Found 2026-11-01 in `.local/backup-download-access-packages-first.log`. Platform
lint rejects the unused request argument and interrupts integration execution.
The graph fails after five successful tasks in 9.371 seconds. Type the mock
function signature separately from its body, preserving recorded request assertions.
No complete integration or package pass is claimed from this interrupted run.

Resolved by typing the mock call signature separately from its used URL argument.
Platform lint and the complete twelve-task package graph pass.

## D710: malformed lease replies are classified as invalid caller input

Found 2026-11-01 in `.local/backup-download-access-packages-first.log`. The
lease adapter correlation test rejects a wrong-request response with invalid
input instead of preserving the uncertain dispatched mutation. Its core validator
throws a domain validation error accepted by the general portable-error parser.
Explicitly translate response-correlation failures to an unknown transport outcome,
retaining the begin request identity; rerun the full adapter suite.

Resolved by translating failed response correlation to an uncertain transport
outcome before the general error classifier. All eleven management/lease adapter
cases and all 419 integrations pass, including retained request identity.

## D709: moved opaque-key helper lacks direct source unit coverage

Found 2026-11-01 in `.local/backup-download-access-static-second.log`: all 710
units pass, but the shared core object file fails the four-metric 100% gate.
Service tests execute the compiled re-export, leaving its moved source helper
uncovered. The graph fails after six successful tasks in 10.182 seconds. Add
direct canonical/invalid identity tests in the core owner and retain the existing
service route checks; do not weaken the all-source coverage gate.

Resolved with direct canonical and malformed identity cases in the owning core
unit suite. All 711 units pass and all 114 pure files retain four-metric 100%.

## D708: authenticated backup reader omits the shared cache request type extension

Found 2026-11-01 in `.local/backup-download-access-static-first.log`. The
platform build rejects the no-store request field under its supported Node HTTP
types and reports subsequent optional-response diagnostics. The graph fails after
two successful tasks in 3.56 seconds; no unit or complete static pass is claimed.
Use the existing explicit `RequestInit` cache extension and separate the required
received response from the optional cleanup reference, then rerun the gate.

Resolved with the existing explicit cache request type and a separate required
response binding. The corrected static graph and all package type checks pass.

## D707: prior backup worker tests require the public creation RPC to remain absent

Found 2026-11-01 in `.local/backup-management-sql-regression.log`: 171 cases
pass and two historical absence assertions fail across eleven suites in 191.26
seconds (191.531-second graph). Public creation is now intentionally implemented.
Update both assertions to require authenticated execution and deny anonymous and
service execution, retaining every worker/private-helper denial and claim check.
Rerun both complete suites; preserve the failed aggregate as failed evidence.

Resolved after both complete worker/scheduler suites pass all 34 cases in
14.31 seconds (14.56-second graph). The new assertions require the exact
public creation grants while preserving every existing worker boundary.

## D706: backup management cleanup restores ownership before clearing a synthetic ban

Found 2026-11-01 in `.local/backup-management-sql-first.log`: 19 management
cases fail after the revocation fixture; 19 cases pass, including the complete
privilege matrix and shared adapter conformance. The graph takes 29.015 seconds.
The independent disposable diagnostic reproduces `EB_INACTIVE_MEMBER` when
cleanup restores ownership while the synthetic Auth user remains banned.
Preserve `.local/backup-management-diagnose.log`. Clear the synthetic ban before
restoring ownership, then rerun the complete management suite without changing
the production authorization boundary.

Resolved after clearing the synthetic ban before restoring ownership. All 21
management SQL cases pass, including both isolation levels and revocation races.
Production authorization and test assertions remain intact.

## D705: shared SQL conformance transport omits new backup routes

Found 2026-11-01 in `.local/backup-management-static-first.log`. Script type
checking rejects indexing the test-only SQL route map with the expanded data
operation union. The graph fails after five successful tasks and interrupts the
unit coverage task; no full static or coverage pass is claimed. Add the four
fixed backup RPC routes and rerun type checking and the shared conformance suite.

Resolved after all seven corrected static tasks pass, including 710 units and
four-metric coverage, and the real shared SQL adapter conformance passes.

## D704: concurrent housekeeping fixture expects work after both rows are already purged

Found 2026-11-01 in the corrected SQL run: two cases fail and 26 pass across two
suites in 29.23 seconds. Under READ COMMITTED, both one-row transactions can commit
and finish the two-row snapshot, so the next automatic selector correctly returns
idle. Bind that expectation to the preceding completion receipts and independently
assert complete cumulative counts with no staging rows. Keep the concurrency and
no-double-counting assertions. Preserve `.local/backup-housekeeping-sql-corrected.log`;
corrected verification remains pending.

Resolved: The final concurrency cases pass at both isolation levels, preserving exact per-transaction counts and independently checking complete totals and empty staging.

## D703: held-generation fixture checks the wrong download-pin relationship

Found 2026-11-01 in the corrected housekeeping SQL run. The held oldest generation
survives and the later eligible generation is removed, but the assertion searches
for a download pin by its backup-generation field. Download pins instead bind through
`download_id` and the generation's root object. Assert that actual relationship,
including the held-generation and root identities, without weakening the protection
check. Preserve the failed log with D704; corrected verification remains pending.

Resolved: The actual download/root relationship is asserted. The held oldest generation survives while the later eligible generation is fully removed in the passing twelve-case suite.

## D702: housekeeping publication fixture skips the empty-image completion receipt

Found 2026-11-01 in the first focused housekeeping SQL run. Seven new cases expect
publication immediately after data/catalog completion, but SQL correctly selects
image work until its durable zero-image completion receipt exists. Run the existing
image-prepare boundary and assert `images-complete` before final publication; retain
the final complete-job assertions. No production shortcut or weakened guard is needed.
The first run has seven failed and 130 passed cases, with a separate privilege-suite
setup failure, in 267.40 seconds. Preserve `.local/backup-housekeeping-sql-first.log`.
Corrected verification remains pending.

Resolved: The fixture obtains and asserts the zero-image completion receipt, then the complete job response. All twelve housekeeping cases pass; production execution remains unchanged.

## D701: housekeeping privilege inventory uses a database role in a persona field

Found 2026-11-01 in the first focused housekeeping SQL run. The access-matrix entry
uses `service_role` instead of the established `service-provisioning` persona, so the
strict policy fixture refuses its input before running cases. Keep the actual SQL
and resource grants restricted to `service_role`; correct only the test-persona
mapping. Preserve the failed log with D702. Corrected privilege verification remains
pending; no privilege pass is claimed from that run.

Resolved: The persona uses service-provisioning while SQL/resource grants remain service_role only. All sixteen installed-resource privilege cases pass.

## D700: housekeeping fixtures violate existing cancellation and download-time invariants

Found 2026-11-01 during pre-run fixture review. The new cancelled-job setup omits
its required cancellation timestamp. Two expiry setups move expiry before creation
without moving the matching download pin, so they would fail existing constraints
before reaching housekeeping. The revoked-owner fixture also uses an unsupported
role label instead of the existing `view` role. Use a valid terminal cancellation,
the existing role and a coherent older
download/pin interval. Preserve production constraints and the actual expiry/rollback
assertions. No failed test run is claimed; corrected verification remains pending.

Resolved: The fixtures use valid cancellation, download/pin time and view-role values. Failed/cancelled discard, expiry-before-retirement and full-sweep rollback pass in the final twelve-case suite.

## D699: isolated scheduler proof deploys a stale Edge bundle

Found 2026-11-01 in the first actual Edge backup proof. Startup, empty-queue and
authorization checks pass, but the first backup invocation returns HTTP 503.
The controller had frozen an older service bundle that lacks the new backup
handler; package library builds do not run the separate Edge build task. This
is a failed deployment-validation attempt, not evidence that the new runtime
executed or passed. Preserve `.local/backup-scheduler-managed-first.log` and the
first private receipt pointer. Guarded deletion succeeds; a fresh complete
organization listing at 15:28:58 UTC confirms temporary-project absence and
original-project presence.

Run the artifact graph, which depends on the actual Edge build, and bind its
successful output to every source input before another isolated deployment.
Require that receipt before provisioning so source hashes alone cannot legitimize
a stale output. Corrected actual Edge execution remains pending.

Resolved: The actual Edge artifact graph rebuilds the dispatcher. A successful
receipt binds 156 inputs and exact output bytes before credentials or provisioning.
The corrected isolated proof completes nine backup invocations, independently decrypts
eight ciphertext objects and observes bounded runtime CPU/memory. Guarded deletion
and a fresh complete listing confirm absence. No production behavior change or
passing claim is inferred from the first attempt.

## D698: scheduler cancellation fixtures read protected tables under the client role

Found 2026-11-01 during pre-run review of the scheduler fixtures. The shared claims
helper switches to the authenticated role, so a new cancellation request cannot
derive its expected version from direct jobs DML/read privileges. Read the version
through the existing authorized job-status RPC and restore the test administrator
role before independent database assertions. Preserve actual client-role cancellation
and exact replay checks. No failed run is claimed; verification remains pending.

Resolved: The fixture reads the expected version through the authorized status RPC
and resets the test role before independent table assertions. All seventeen scheduler
cases and 215 focused SQL cases pass, including current-owner cancellation, exact
replay and fingerprint mismatch. No privilege or production guard is weakened.

## D697: ad hoc privacy preflight mistakes a relative home component path for a machine path

Found 2026-11-01 in the final internal job review. An overbroad path substring
matcher rejects an unchanged repository-relative HomeCard source-inventory key.
Independent comparison confirms the exact line exists in the prior commit and is
relative. No machine-local path was added. Resolved by recognizing absolute path
boundaries while retaining full-document privacy checks and added-content checks.
The corrected privacy and link preflight passes.

## D696: backup-job overflow fixture updates a nonexistent progress record

Found 2026-11-01 in the first focused job execution SQL run: 182 cases pass and
one fails across eight suites in 99.15 seconds (99.407-second graph). Reading
upload context does not create a progress record, so the fixture updates no row
and never reaches the intended overflow guard. Insert the exact synthetic progress
record before asserting the overflow SQLSTATE; preserve the regression guard and
all original assertions. Preserve `.local/backup-job-sql-first.log`. Corrected
verification remains pending.

Resolved: The fixture inserts the exact synthetic progress record. Both the overflow SQLSTATE and unchanged-claim regression assertions pass in the corrected seventeen-case suite and all 184 focused SQL cases.

## D695: backup-job transport fixture retains an unused request argument

Found 2026-11-01 in the first job execution package graph. Platform lint refuses
an unused request argument in the new transport fixture; five tasks pass before
the graph fails in 7.806 seconds, interrupting integration execution. Use the
argument to assert the expected POST method without changing lint rules. Preserve
`.local/backup-job-packages-first.log`; no complete integration pass is claimed.

Resolved: The request argument now asserts POST. All twelve package tasks, including lint, 379 integrations and 21 components, pass.

## D694: backup-job policy fixture assumes JSON property order

Found 2026-11-01 in the first job execution static graph: 698 unit cases pass
and one fails; six of seven tasks pass in 11.73 seconds. The policy correctly
serializes its strict parsed request, but the new fixture compares source property
order as a string. Compare the complete parsed request object while preserving
all destination, method, header and reply-bound assertions. Preserve
`.local/backup-job-static-first.log`; corrected verification is pending.

Resolved: The fixture compares the entire parsed JSON request while retaining all transport assertions. All 699 units and the seven-task static graph pass.

## D693: backup-job regression fixture returns a raw boolean to its JSON reader

Found 2026-11-01 during pre-run review of the new job execution fixture. Its
progress-regression assertion returns a raw SQL boolean to a JSON-only reader.
Convert the predicate with `to_jsonb` and preserve its exact true assertion.
No failing run is claimed; verification remains pending.

Resolved: The predicate is converted with to_jsonb. The exact true assertion passes in the corrected seventeen-case suite and all 184 focused SQL cases.

## D692: discard routine entries are missing from the hosted resource inventory

Found 2026-11-01 in the first actual managed discard run. The access matrix and
local privilege tests include the new functions, but the separate resource
inventory omits the private shared unlink helper and service-only discard RPC.
The managed migration preflight refuses its exact routine-grant comparison before
any backup scenario runs. Preserve `.local/backup-discard-managed-first.log` and
the source-bound private receipt. Guarded deletion succeeds, and a fresh complete
organization listing at 14:31:30 UTC confirms temporary-project absence and the
original project's presence.

The already-active full local run is deliberately interrupted after 285.708 seconds
with exit 130 rather than accepted against a known incomplete inventory. Its exact
inactive disposable container is removed only after isolated-profile, creation-window,
database identity and zero-active-query checks; independent absence passes.
Preserve `.local/backup-discard-database-full.log`,
`.local/backup-discard-full-interruption.json` and
`.local/backup-discard-interruption-cleanup.json`. Add both exact inventory entries
without changing SQL grants. Corrected full and managed verification remain pending.

Resolved: Both exact resource entries now match installed grants. Corrected source enforcement, actual isolated managed validation and all 1,229 full SQL cases across 61 suites pass. Both managed projects and the interrupted local test resource are independently absent.

## D691: failed-upload fixture reads descriptor fields from the pending wrapper

Found 2026-11-01 in the second discard static graph. The new production regression
reads ciphertext metadata from the pending wrapper, whose actual shape is a
position plus descriptor. Type checking rejects five accesses; five tasks pass
before the graph fails in 9.311 seconds. Preserve
`.local/backup-discard-static-reviewed.log`. Use the validated nested descriptor
without assertions or suppressions; corrected verification is pending.

Resolved: The fixture reads the validated nested descriptor without assertions or suppressions. All 694 unit cases, static types, focused production encryption checks and all 1,229 full SQL cases pass.

## D690: discard migration is missing from source classification

Found 2026-11-01 in the first discard static graph. Source enforcement correctly
rejects the new migration as unclassified before the remaining tasks complete;
the graph fails in 190 milliseconds. Preserve `.local/backup-discard-static-first.log`.
Classify the transactional migration explicitly without excluding SQL or relaxing
the inventory gate. Corrected verification is pending.

Resolved: The migration is explicitly classified as effectful SQL. Corrected source enforcement, the complete artifact audit and all 1,229 full SQL cases pass without excluding any source.

## D689: discard fixtures assume raw SQL diagnostics and two repeatable-read commits

Found 2026-11-01 in source review before the first discard test run. New privilege
assertions inspect a process error string even though the disposable boundary hides
raw database diagnostics. A duplicate-batch race also assumes both repeatable-read
transactions commit, although a serialization refusal is legitimate. Preserve the
unexecuted draft in `.local/backup-discard-first-review.ts`.

Use in-database SQLSTATE assertions and explicit serialization handling with a
bounded retry. Require exactly two committed one-row deletions and an unchanged
one-row remainder, without accepting unknown failures. Verification is pending;
no failed run is claimed for this review finding.

Resolved: In-database SQLSTATE assertions and bounded serialization retry preserve exact committed-count checks. All thirteen discard cases and all 1,229 full SQL cases pass.

## D688: retirement cleanup predicate fixture returns a raw SQL boolean to a JSON reader

Found 2026-11-01 in the second focused retirement run: 66 cases pass and one fails
across five suites in 181.27 seconds (181.542-second graph). The final predicate
assertion returns PostgreSQL's raw boolean text to a fixture that expects JSON.
Use `to_jsonb` at the SQL result boundary, preserving the exact predicate and expected
true result. All production encryption/retirement, download, inventory and privilege
cases in that run pass. Preserve `.local/backup-retirement-sql-reviewed.log`;
verification of the corrected fifteen-case suite is pending.

Resolved by converting the predicate result with `to_jsonb`. All fifteen retirement cases and all 1,215 full SQL cases across sixty suites pass; the predicate and expected true value are unchanged.

## D686: retirement fixtures undercount captured image metadata objects

Found 2026-11-01 in the first retirement SQL run. Image-bearing snapshots contain
three data objects plus two catalogs, but several new assertions copy the two-data
expectation from an image-free fixture. Three actual encrypted generations produce
fifteen objects, with ten retained after retiring the oldest. Correct the explicit
fixture counts, including bounded-batch remainders and cleanup identities, while
preserving every image and independent decryption assertion. Preserve
`.local/backup-retirement-sql-first.log`; corrected verification is pending.

Resolved by correcting only the fixture counts and bounded remainders. The production case preserves all image and independent-decryption checks. All 1,215 full SQL cases across sixty suites pass, and actual managed retirement independently retains and decrypts both good generations.

## D684: retirement draft could remove a publication receipt before its job settles

Found 2026-11-01 during preparation of the next retirement increment, before its
promotion or testing. A published older generation can still have a running, queued,
retrying or uncertain producing job. Removing its header and publication receipt
could prevent that job from reconciling completion. Require a terminal producing
job before any retirement marker or batch, preserving existing active-download and
current/prior checks. Add explicit refusal tests for every nonterminal state. This
concerns the unpromoted retirement draft; the download-lease implementation is
unchanged. Retirement verification remains pending.

Resolved by requiring a terminal producing job with a completion timestamp before any retirement marker or batch. The explicit nonterminal-state refusal test and all 1,215 full SQL cases pass; actual managed retirement occurs only after successful fenced settlement.

## D685: document preflight mistakes unchanged upstream links for personal identity

Found 2026-11-01 in the download checkpoint preflight. An ad hoc whole-document
matcher rejects two preexisting public upstream GitHub links in the open defect
register. Neither link identifies the developer; both are present in the prior
commit. No local path or provenance marker is found. Preserve
`.local/backup-download-leases-document-review-first.json`.

Resolved by reviewing the matches against the prior commit, retaining legitimate
upstream evidence, checking every complete document for local paths and checking
all additions for identity or provenance. The established commit guard continues
to enforce the same checks. No privacy exception or source change is introduced.

## D683: root-corruption fixture hits immutable-file enforcement before download validation

Found 2026-11-01 while reviewing the first focused SQL failure. The test attempts to
change a confirmed root digest, which the existing immutable-file trigger forbids.
Isolate this deliberately corrupt state by disabling only that trigger inside each
rolled-back test transaction. Production enforcement remains unchanged. Preserve
`.local/backup-download-leases-sql-first.log`; corrected verification is pending.

Resolved by all 686 unit cases, the seven-task corrected static graph and all 88
focused SQL cases, including the strengthened twenty-case download suite. The
original finding and failed logs remain preserved; no production constraint,
permission or diagnostic-privacy boundary is weakened.

## D682: expired download fixture leaves a later pin creation timestamp

Found 2026-11-01 while reviewing the first focused SQL failure. The fixture moves
the lease creation and expiry into the past, but updates only the root pin expiry.
That violates the existing pin invariant requiring expiry after creation. Move both
synthetic timestamps together without changing the production constraint. Preserve
`.local/backup-download-leases-sql-first.log`; corrected verification is pending.

Resolved by all 686 unit cases, the seven-task corrected static graph and all 88
focused SQL cases, including the strengthened twenty-case download suite. The
original finding and failed logs remain preserved; no production constraint,
permission or diagnostic-privacy boundary is weakened.

## D681: download refusal tests expect deliberately hidden database diagnostics

Found 2026-11-01 in the first focused download SQL run. The deletion and privilege
assertions match raw PostgreSQL error text, but the disposable boundary deliberately
returns only an operation-level error. Assert SQLSTATE inside the database instead,
preserving diagnostic privacy. Strengthen deletion proof by temporarily removing the
current pointer and checking the exact download foreign-key constraint, so the old
pointer constraint cannot provide a false positive. Preserve
`.local/backup-download-leases-sql-first.log`; corrected verification is pending.

Resolved by all 686 unit cases, the seven-task corrected static graph and all 88
focused SQL cases, including the strengthened twenty-case download suite. The
original finding and failed logs remain preserved; no production constraint,
permission or diagnostic-privacy boundary is weakened.

## D680: revocation fixture needs a complete tuple type

Found 2026-11-01 in the second download static graph. Five tasks complete, but
type checking rejects a potentially missing refusal message in a two-element
fixture array; coverage is interrupted. Preserve
`.local/backup-download-leases-static-second.log` and its 7.964-second failure.
Declare the literal pairs as immutable tuples so strict indexed access remains
enforced, without an assertion or suppression on the message value. Verification
is pending.

Resolved by all 686 unit cases, the seven-task corrected static graph and all 88
focused SQL cases, including the strengthened twenty-case download suite. The
original finding and failed logs remain preserved; no production constraint,
permission or diagnostic-privacy boundary is weakened.

## D679: download test preparation omits its publication fixture

Found 2026-11-01 in the first static graph, which fails lint in 1.653 seconds
and cancels remaining tasks. The preparation selects a `beforeAll` import before
the intended helper, producing an empty fixture insertion and unused imports.
Restore the fixture using an end boundary after its start and verify the resulting
source before execution. Include actual image receipts in image-bearing setup.
Preserve `.local/backup-download-leases-static-first.log`; no successful type or
coverage result is established by that run. Corrected verification is pending.

Resolved by all 686 unit cases, the seven-task corrected static graph and all 88
focused SQL cases, including the strengthened twenty-case download suite. The
original finding and failed logs remain preserved; no production constraint,
permission or diagnostic-privacy boundary is weakened.

## D678: download access matrix draft uses a database role instead of test principals

Found 2026-11-01 during pre-test review. The new authenticated download RPC
entry uses `authenticated` in the access matrix, whose execution entries instead
name fixture principals. The raw resource inventory correctly uses database roles.
Correct the access matrix to the established authenticated-principal set and verify
the full privilege suite without changing the RPC grants or owner checks.

Resolved by all 686 unit cases, the seven-task corrected static graph and all 88
focused SQL cases, including the strengthened twenty-case download suite. The
original finding and failed logs remain preserved; no production constraint,
permission or diagnostic-privacy boundary is weakened.

## D677: late-upload readback fixture uses JSON instead of stored binary bytes

Found 2026-11-01 during review after the first abandoned-object package graph
passes 363 integration cases. The synthetic late-arrival branch returns JSON with
JSON MIME at an object path, so it exercises content-type refusal rather than the
intended positive binary-presence boundary. The fixture now returns actual bytes
with `application/octet-stream`; the operation must still record retry and never
claim absence. Preserve the original passing scope in
`.local/backup-object-cleanup-packages-first.log`. Strengthened verification is pending.

Resolved by the strengthened 363-case integration graph, all 80 focused SQL
cases and actual managed late-arrival cleanup with independent recovery. The
original passing scope remains recorded; production refusal rules are unchanged.

## D676: cleanup revocation fixture uses an unsupported role name

Found 2026-11-01 in the first focused SQL run: 43 cases pass and one fails across
five suites in 80.24 seconds (80.496-second graph). The revocation setup uses
`viewer`, but the established database role is `view`. Correct the synthetic
setup without changing the cleanup permission policy. Preserve
`.local/backup-maintenance-sql-first.log`. Its requested privilege-suite filename
also does not exist, so that run provides no complete privilege-matrix evidence;
the corrected invocation explicitly includes `policies.database.test.ts` and
checks all supplied paths before execution. Corrected verification is pending.

Resolved by the corrected twelve-task uncached package graph and all 60 focused
SQL cases, including current-owner changes, corruption refusals and complete
privileges. All 18 browser/database smoke cases also pass. Original findings and
failed-run logs remain preserved; full SQL regression is recorded separately.

## D675: package lint discovers a private proof bundle and an unused fixture parameter

Found 2026-11-01 in the first maintenance package graph, which fails in 11.37
seconds and cancels remaining tasks. The prior managed proof left its compiled
JavaScript inside a package-local scratch directory, where package lint scans it.
The new integration fixture also declares an unused request parameter. Preserve
`.local/backup-maintenance-packages-first.log`. The compiled private proof is now
preserved in a byte-verified compressed archive outside package inputs; its source
and managed receipts remain. The fixture now verifies the actual HTTP method.
No lint suppression or exclusion changes. Corrected package verification is pending.

Resolved by the corrected twelve-task uncached package graph and all 60 focused
SQL cases, including current-owner changes, corruption refusals and complete
privileges. All 18 browser/database smoke cases also pass. Original findings and
failed-run logs remain preserved; full SQL regression is recorded separately.

## D674: corrupt-publication fixture must isolate existing database constraints

Found 2026-11-01 during review of the bounded cleanup tests, before their first
SQL run. The draft attempts to clear verification/publication timestamps while
leaving a published generation, but existing database constraints reject those
states before the new housekeeping guard can run. That would test fixture setup
instead of the intended refusal boundary. Each synthetic corruption control now
removes only its corresponding constraint inside a transaction that is rolled
back, preserving normal invariants and production enforcement. Corrected SQL
verification is pending.

Resolved by the corrected twelve-task uncached package graph and all 60 focused
SQL cases, including current-owner changes, corruption refusals and complete
privileges. All 18 browser/database smoke cases also pass. Original findings and
failed-run logs remain preserved; full SQL regression is recorded separately.

## D673: opt-in publication probe mixes source and package error identities

Pre-launch review of the separate managed publication probe finds an `instanceof`
check against a directly imported error class while production transport imports
its compiled package counterpart. These are distinct runtime constructors. The
publication retry must compare the validated stable error code, as the other
lost-reply controls already do. Corrected before creating any hosted resource;
no failed live run is claimed. Actual managed replay evidence follows.

## D672: image verification target parameter conflicts with the pin column

The first publication SQL graph records 42 passes and three failures in 40.70
seconds (40.952-second graph). Valid image verification reaches a pin query whose
unqualified `object_id` parameter conflicts with the joined table column. An
isolated guarded diagnostic confirms SQLSTATE 42702 and the ambiguous-column
message. Preserve `.local/backup-publication-sql-first.log` and the synthetic
`.local/backup-publication-diagnose.log`. Rename the parameter to `target_object`,
retain the exact captured-image and pin checks, regenerate raw types, and rerun
positive, missing-pin, expiry and actual production image coordination cases.

## D671: image SQL replay fixture emits PostgreSQL boolean text instead of JSON

The first publication SQL run's preparation-replay assertion passes PostgreSQL's
`t` output to a JSON parser and fails with an incomplete JSON value. Both replay
comparisons must emit `to_jsonb(...)`, preserving the same equality assertions.
This fixture correction does not establish the separate valid-verification path;
D672 records that independent production defect. Preserve the original failed run.

## D670: new image integration fixture has an unterminated state object

The first publication formatting pass rejects the new image coordinator fixture
because its nested publication value is missing the outer object closing brace.
Preserve `.local/backup-publication-format-first.log`. The separate seven-task
static graph passes in 11.558 seconds, but does not establish package integration
parsing or execution. Close the fixture object and run the complete scoped package
graph before recording a composed pass.

D670–D672 resolution: the corrected full scoped package graph passes 351 integration
cases and 21 components; the strengthened static graph passes 673 unit cases with
all 104 pure modules at four-metric 100%. All 79 focused SQL cases across seven
suites pass in 95.71 seconds. The production SQL coordinator verifies actual image
bytes and recovers all encrypted data/catalog objects, including lost image and
publication replies. No assertion, pin requirement or authorization check is removed.

D673 resolution: the isolated free managed run passes all five lost-reply controls,
including committed publication. Six actual data objects and two catalog objects
independently decrypt, and one real pinned image is decoded and verified. Independent
SQL confirms one published generation, no pending generation, eight backup objects,
one live image, one pin and one publication receipt. The controller exits successfully;
a fresh complete organization listing independently confirms its temporary project
absent and the single original project retained. No failed live run is claimed.

## D669: catalog integration fixture imports a type-only schema as a runtime value

The first composed package graph fails its platform lint task because the new
catalog fixture uses `catalogResultSchema` only in an inferred TypeScript type.
Preserve `.local/backup-catalog-worker-packages-first.log`; the interrupted
integration/component run is not a pass. Mark the import as type-only and rerun
the complete affected package graph.

## D668: prepared catalog root can reuse its first page identity

Review of the newly promoted work decoder finds that a root response can identify
its own ciphertext object as the first page. Durable SQL already prevents object
ID reuse, but this incoming metadata boundary must reject the direct cycle too.
Bind the root's first-page ID against its distinct work-object ID and add a negative
control while keeping exact source-byte hashes and valid page/root cases. The
initial 665-case unit run passes before this review correction; final checks follow.

Both corrections pass the final seven-task static graph in 11.294 seconds, all
665 unit cases with per-file four-metric 100%, the complete twelve-task package
graph in 11.554 seconds with 341 integrations and 21 components, and 41 focused
SQL cases in 68.12 seconds. The first failed package graph remains recorded; no
interrupted test is counted as passing.

## D667: catalog early refusals omit a post-authorization lease check

Review finds that incomplete-data and missing-object paths can return their result
after an authorization helper has outlived its lease. Successful object responses
already check the final lease and roll back writes. Add the same clock check after
the initial locked read and before early refusals. Prove all four operations with
an authorization delay; preserve late-write rollback and normal missing states.

Resolved 2026-11-01: All four operations recheck the clock after their initial locked read. Delayed authorization returns lease-lost before incomplete-data or missing-object replies; all existing final-write rollback controls also pass. The corrected five-suite replay passes all 48 cases. See [durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## D666: catalog revocation fixture demotes every budget owner

After correcting D664's role name, the focused SQL run still rejects fixture setup:
its budget-wide update removes both owners, correctly hitting the last-owner guard.
Restrict the revocation to the recorded job actor while preserving the independent
owner. Retain all operation denial assertions and the production last-owner rule.
The run records 41 passes and two failures across five suites in 48.05 seconds
(48.31-second graph); D665 is the other failure. Strengthened D663 expiry controls
all pass within the transaction before fixture cleanup.

Resolved 2026-11-01: Revocation updates only the recorded actor, leaving the independent owner intact. All four operations deny the revoked actor while the last-owner invariant remains enabled. The corrected five-suite replay passes all 48 cases. See [durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## D665: portable schema negative-control cleanup retains the old table count

The five-suite catalog replay classifies all new columns and passes its unclassified
field/table rejection controls, but the final cleaned-up catalog still expects 80
tables. The two newly classified private operational tables bring the count to 82.
Update that exact expected total, preserving both negative controls and every column
disposition. The first broader run records 41 passes and two failures in 48.05 seconds.

Resolved 2026-11-01: The exact cleaned-up catalog count is 82. All 898 columns are classified; unclassified-field and unclassified-table negative controls still fail as required before cleanup. The corrected five-suite replay passes all 48 cases. See [durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## D664: catalog authority fixture uses an unsupported budget role

The first real SQL catalog run records ten passes and one failure in 18.19 seconds
(graph 18.452 seconds). The owner-revocation fixture assigns `reader`, while the
approved role is `view`; the existing constraint rejects setup before the denial
assertion. Use the actual role without changing constraints, preserve all four
operation denial checks and rerun the complete focused suites.

Resolved 2026-11-01: The fixture uses the approved view role. D666 separately preserves and corrects its later all-owner update error. The complete current-authority case now passes. The corrected five-suite replay passes all 48 cases. See [durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## D663: catalog expiry controls inspect state after fixture rollback

Review finds that the initial expiry controls compare stored state only after an
outer fixture rollback. That cannot prove the production function rolled back its
own earlier writes. Inspect every object and progress field inside the transaction
after the function returns and before fixture cleanup, then compare against the
prior state. Preserve all four delayed-write controls, including new staging,
reservation, verified links and abandonment. Initial passes do not settle this gate.

Resolved 2026-11-01: All four delayed-write cases inspect every object and progress field after the production refusal and before the outer fixture rollback. State matches the prior snapshot, proving no inner write survives. The corrected five-suite replay passes all 48 cases. See [durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## D662: catalog SQL proof assumes a nonexistent crypto-fixture method

The first staging static graph stops after five of seven tasks in 6.755 seconds:
two assertions call `decrypt`, while the existing scoped fixture exposes
`recoverSummary`. Use its actual independent authenticated decryption and compare
exact recovered byte counts and independently computed plaintext SHA-256. Preserve
real encryption and source-payload parsing; do not expose private identities or
add a second fixture implementation. Interrupted unit coverage is not a pass.

Resolved 2026-11-01: The proof uses the existing authenticated recoverSummary operation and independently hashes the original SQL bytes. Page and root encryption recover the exact byte counts and hashes without exposing a private identity. The corrected five-suite replay passes all 48 cases. See [durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## D661: durable catalog draft calls an unavailable digest extension

Pre-test review finds the draft catalog preparation calls `extensions.digest`,
although the approved database baseline uses built-in PostgreSQL SHA-256. Reuse
`sha256(bytea)` and exact UTF-8 conversion; do not add an extension or dependency.
Require real SQL preparation and independent digest/readback checks before closing.

Resolved 2026-11-01: Catalog preparation uses built-in sha256 on exact UTF-8 bytes. Real SQL page/root preparation and independent encryption/decryption checks pass without adding an extension. The corrected five-suite replay passes all 48 cases. See [durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## D660: hosted catalog draft inherits overly broad portable descriptor limits

Review finds that the initial hosted catalog draft accepts more completed rows
than the producer's eight-read work bound or the plaintext byte count, and inherits
portable page-link size bounds instead of the canonical hosted age envelope.
Require at most 2,048 rows, no more rows than plaintext bytes, and 201–4,195,512-byte
links. These are per-work-unit constraints, not total content quotas. Add hostile
boundary controls and rerun the complete applicable checks before promotion.

Resolved 2026-11-01: Hosted entries now enforce the producer row bound, row-to-byte relation and canonical ciphertext links. The upload-to-catalog projection applies those same checks. Hostile boundaries and the full final static, package and relevant SQL checks pass. See [catalog evidence](../plans/migration/evidence/05.4-hosted-catalog-format.md).

## D659: maximum catalog-page test assumes an unjustified minimum encoded size

The first catalog static run records 658 passing unit cases and one failure in
7.33 seconds (six of seven tasks pass; graph 10.972 seconds). The maximum 256-entry
page encodes to 89,783 bytes, below the fixture's arbitrary 100,000-byte minimum.
The real contract is a bounded complete page, not minimum padding. Assert all 256
entries survive encoding and retain the 256 KiB upper bound and strict maximum
entry-count controls. Preserve the failed run and repeat the complete unit gate.

Resolved 2026-11-01: The maximum page retains all 256 entries below the 256 KiB upper bound. The incorrect padding expectation is removed, while oversized pages and invalid metadata remain rejected. All 659 unit cases pass with all 100 pure files at four-metric 100%. See [catalog evidence](../plans/migration/evidence/05.4-hosted-catalog-format.md).

## D658: actual hosted backup production proof returns invalid input

The second managed run successfully seeds the complete synthetic job and verifies
anonymous and signed-in browser RPC denial, but the production child returns
`invalid_input`. The initial sanitized result does not identify its failing stage.
Cleanup and independent complete organization absence checks pass. Add bounded,
nonsecret stage/operation diagnostics, establish the exact cause, and retain the
failed run before correcting implementation or fixture behavior.

The third run diagnoses the failure after all five real uploads, readbacks and
SQL verifications, including both lost replies. The proof's independent download
passes the full data descriptor to a deliberately strict two-field object-path
contract. Select only its generation and object IDs; retain the strict production
contract. Cleanup and independent absence pass again. Full independent decryption
and tamper rejection still require the corrected complete rerun.

Resolved 2026-11-01: The independent reader supplies only the two allowed object-path fields. The fourth complete managed run decrypts all five real stored objects, verifies 503 records and rejects tampered ciphertext. Both lost replies reconcile. No production input contract changes. See [RPC evidence](../plans/migration/evidence/05.4-backup-rpc.md).

## D657: hosted backup proof omits the synthetic job scope revision

The first isolated managed run applies all migrations and seeds synthetic content,
but its manually inserted backup job is rejected before any upload operation.
Review finds that the fixture creates the budget directly without creating the
scope revision required by the job foreign key. The disposable project is deleted;
an independent complete organization listing confirms absence. The first failed
run remains preserved privately. Add the missing fixture scope and rerun the same
production proof; no application constraint is relaxed.

Resolved 2026-11-01: Adding the synthetic scope revision satisfies the unchanged job foreign key. The complete managed fixture and all production operations pass; cleanup and independent absence are verified. See [RPC evidence](../plans/migration/evidence/05.4-backup-rpc.md).

## D656: private hosted proof starts outside its dependency-owning workspace

Found 2026-11-01 before credentials or hosted resources were accessed. The ignored
root-scope proof cannot resolve the pinned encryption dependency owned by the
platform package. Its empty output then fails the preparation-result parser. Keep
the private proof inside the platform workspace's ignored directory; do not add
a root dependency or change the lockfile. Capture subprocess output in memory and
parse only a successful run. Preserve the failed private preflight and require
the corrected preparation and actual hosted proof.

Resolved 2026-11-01: The private proof runs in its dependency-owning platform workspace. Preparation and the complete managed proof pass without adding dependencies or changing the lockfile. See [RPC evidence](../plans/migration/evidence/05.4-backup-rpc.md).

## D655: full-size snapshot fixture exceeds its disposable SQL output pipe

Found 2026-11-01 in the first coordinator SQL run: 65 cases pass and two fail.
The new large-record case asks the disposable command pipe for a 4 MiB fragment
encoded as base64 JSON, exceeding that fixture's existing 1 MiB output ceiling.
Preparation exposes the expected sanitized recovery failure. Bound this fixture's
individual reads to 512 KiB, within the requested maximum, while retaining the
production eight-read assembly, actual 4 MiB encryption, full 5 MiB record,
independent decryption and four-part terminal assertions. Do not raise the pipe
ceiling or reduce the tested record/part size. Preserve the 57.85-second failed run.

Resolved 2026-11-01: The test port requests at most 512 KiB per SQL read while production assembly retains its eight-read and 4 MiB bounds. The full 5 MiB record, 4 MiB zero-completion fragment, independent decryption and four-part completion all pass in the corrected 67-case replay. The disposable pipe ceiling is unchanged. See [coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## D654: concurrent-edit fixture gives every account the same unique name

Found 2026-11-01 in the first coordinator SQL run. After capturing 500 accounts,
the fixture renames every account identically, violating the existing per-budget
unique-name index before orchestration begins. Keep the post-capture mutation and
all 502 captured records; retain unique suffixes in the changed names. The run
records 65 passes and two failures in 57.85 seconds (58.103-second graph). Require
the corrected complete focused replay rather than discarding either control.

Resolved 2026-11-01: Changed names retain their unique identifiers. The complete 502-record post-capture-mutation, lost-reply and independent-decryption case passes in the corrected 67-case SQL replay. See [coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## D653: explicit upload port overstates the encryption library's buffer type

Found 2026-11-01 in the reviewed coordinator static graph. The pinned encryption
library returns a Uint8Array with the general buffer type, while the new port
requires the narrower ArrayBuffer type. Platform build stops after two of four
tasks in 3.308 seconds. Accept the library's byte-view type at the port; the actual
Storage boundary still rejects shared/detached buffers and copies validated owned
bytes. Do not cast the result or remove those runtime checks. Rerun verification.

Resolved 2026-11-01: The port accepts the actual encryption-library byte-view type. Production Storage still validates owned buffers and rejects shared/detached input. Complete static verification, 319 integration cases and actual 4 MiB SQL-to-Storage decryption pass. See [coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## D652: upload coordinator couples its Storage capability to a concrete adapter

Found 2026-11-01 during review after the seven-task static graph passes in
10.982 seconds. The coordinator derives its port from the concrete HTTP factory,
instead of depending on its two required capabilities. Define that small explicit
port and validate its untrusted inspection result through a pure contract before
verification or abandonment. Unknown states must never become absence. Preserve
the passing preliminary graph and require the revised complete verification.

Resolved 2026-11-01: The coordinator now depends on explicit upload/inspect capabilities. Pure inspection parsing rejects malformed states and mismatched evidence before any abandonment or verification. Unit coverage remains four-metric 100%; all 319 integration and 67 targeted SQL cases pass. See [coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## D651: database transport fixture uses a browser-only body type

Found 2026-11-01 in the second upload-coordinator static graph. The scripts
TypeScript environment exposes the runtime Response constructor but not the DOM
BodyInit name, so the type gate stops the graph after five of seven tasks in
6.885 seconds. Infer the body argument from that actual constructor, as existing
transport fixtures do; do not add browser globals to the scripts environment.
The interrupted coverage run is not passing evidence. Rerun the complete graph.

Resolved 2026-11-01: The fixture body type is inferred from the available Response constructor. Complete static verification and all 67 targeted SQL cases pass without adding browser globals. See [coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## D650: indexed entity count does not retain its TypeScript narrowing

Found 2026-11-01 in the first upload-coordinator static graph. A repeated computed
property read remains possibly undefined after its guard, so core build fails
after one of three tasks in 1.72 seconds. Capture the entity count once and guard
that value; retain the missing-entity refusal without a cast or relaxed schema.
Rerun the complete static graph and coordinator verification.

Resolved 2026-11-01: The entity count is captured once and narrowed without a cast. Both complete static verification and all 67 targeted SQL cases pass. See [coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## D649: Storage policy exports an unused object type

Found 2026-10-31 in the first complete Storage-policy static graph. The unused
export gate rejects an object type with no consumer. Keep the runtime schema
private to its validated key builder and remove the unused type export. Preserve
the failed graph and rerun all required checks.

Resolved 2026-11-01: the unused type export is removed and the runtime key schema is private. The reviewed seven-task static graph passes in 11.432 seconds, including the unused-export gate. Preserve the preceding three-of-seven failure in 5.081 seconds. See [Storage evidence](../plans/migration/evidence/05.4-backup-storage.md).

## D648: ciphertext corruption fixture can accidentally retain a random byte

Found 2026-10-31 during review after all 304 integration cases passed. One input
refusal case writes a constant byte into random ciphertext; that byte can already
have the same value, making the corruption control intermittent. Flip a bit
instead so every run changes the exact ciphertext, without changing assertions.
Require the corrected complete package replay.

Resolved 2026-11-01: the fixture flips a bit, guaranteeing an altered ciphertext byte. The corrected complete package graph passes all twelve tasks and 304 integration cases in 10.939 seconds. The preceding 11.078-second passing run remains evidence of the original fixture limitation, not a substitute for this replay. See [Storage evidence](../plans/migration/evidence/05.4-backup-storage.md).

## D647: shared exchange exposes widened worker response status typing

Found 2026-10-31 in the first Storage static graph. The new bounded response
contract accepts only 200 or 202, while existing fixed worker request plans infer
their status constants as generic numbers. Platform build fails after two tasks.
Retain literal types on those existing constants; do not loosen the response
contract or change runtime status behavior. Rerun static and transport regressions.

Resolved 2026-11-01: fixed worker response statuses retain literal types. No runtime status behavior or validation limit changes. The preliminary correction passes seven static tasks in 10.176 seconds; the final reviewed static graph passes in 11.432 seconds and complete package transport regressions pass. Preserve the original two-task platform build failure in 3.381 seconds. See [Storage evidence](../plans/migration/evidence/05.4-backup-storage.md).

## D646: eight-batch upload fixture computes fractional ciphertext size from a numeric aggregate

Found 2026-10-31 in the reviewed six-suite SQL run: 90 cases pass and the new
eight-batch case fails. PostgreSQL `sum(bigint)` returns numeric, so the fixture
uses numeric division in its integer chunk-size formula and constructs an invalid
receipt. Cast the bounded aggregate to bigint before the calculation; retain the
strict production descriptor validation and all 2,050 source records.

Resolution: The bounded aggregate is cast to bigint before integer sizing. All 2,050 records remain in the fixture; one reservation verifies eight full reader batches and leaves the remaining records resumable. All 91 focused SQL cases pass. See
[upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## D645: upload replay returns metadata without a final lease-expiry check

Found 2026-10-31 during upload review. Fresh writes and context reads recheck
expiry after work, but reservation and completed-receipt replay return after
metadata lookup without the same check. Add expiry checks before those early
returns and test delayed authorization handoff against replay and missing-part
paths. Preserve the distinction between idempotent replay and fresh mutation.

Resolution: Final expiry checks precede receipt, pending and missing-part replies. Delayed authorization handoff controls exercise all six replay/missing paths and return only lease-lost; late write rollback controls also pass. See
[upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## D644: portable catalog regression retains the pre-upload table count

Found 2026-10-31 in the first four-suite upload SQL run: the post-cleanup catalog
assertion expects 78 tables after two reviewed operational tables are added. The
exact schema comparison passes. Update the expected count to 80 while retaining
the unclassified-table refusal; preserve the failed run.

Resolution: The expected table count is 80. Exact table/column comparison and added-table refusal remain enforced; all final catalog cases pass. See
[upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## D643: expired upload test lease violates the heartbeat ordering invariant

Found 2026-10-31 in the first upload SQL run. The expired-lease fixture changes
only expiry, placing it before the fresh heartbeat and triggering the existing
lease constraint before authorization executes. Add an exact constraint control
and move both timestamps into the past, retaining expiry after heartbeat. The
first focused run records 36 passes and two failures, including D644.

Resolution: An exact `ck_jobs_lease` control reproduces the invalid ordering. The corrected fixture moves heartbeat and expiry into the past in valid order; all authority/expiry checks pass in the final 91-case run. See
[upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## D642: first upload static graph omits the new migration from source classification

Found 2026-10-31: `check:source` correctly refuses migration 0053 because its
source-inventory entry is missing. No task in that graph completes. Classify the
transactional migration and rerun the complete graph; retain the failed attempt.

Resolution: The migration is explicitly classified as a transactional effect. The final complete static graph passes with all 697 source files classified. See
[upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## D641: upload descriptor size refinement can throw before returning validation failure

Found 2026-10-31 during review of the upload descriptor contract. Its refinement
calls the checked ciphertext-size helper after nonfatal numeric bound issues;
zero or oversized plaintext could escape `safeParse` as an exception. Guard the
helper input inside the refinement and retain explicit zero/oversize controls.
Require the full pure coverage and static gates before resolving.

Resolution: The refinement now guards the helper input. Zero, fractional and oversized values return validation failure; all 631 units pass and all 93 pure files meet four-metric 100%. See
[upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## D640: encryption cancellation fixture uses the wrong overloaded return type

Found 2026-10-31 in the first preparation package graph. The delayed encryption
fixture assigns a stream-overload resolver to a byte-array callback, so package
type checking fails after ten successful tasks. Use a late rejection to exercise
settlement after cancellation without claiming the wrong overload. Preserve the
failed graph and require a complete corrected package run.

Resolution: the fixture now settles the interrupted encryption with a late
rejection, preserving the cancellation and no-output assertions. All twelve
package tasks pass, including 294 integration and 21 component cases. Final
static and actual SQL preparation checks also pass. See
[preparation evidence](../plans/migration/evidence/05.4-part-preparation.md).

## D639: snapshot reader fixture keeps a runtime schema alias used only as a type

Found 2026-10-31 in the first reader static graph. Lint rejects the local
`cursorSchema` alias because it is used only through type inference. The graph
stops before completing unit coverage and the remaining checks. Export the
inferred cursor type from its core schema and consume that type directly in the
fixture. Preserve the failed log and rerun the complete static graph.

Resolution: export the inferred `SnapshotCursor` type and use it directly in the
fixture. The final seven-task static graph passes, including all 623 units and
91 pure files at four-metric 100%. All 1,057 SQL cases and 18 browser/database
smoke cases also pass. The initial failed graph is retained. See
[reader evidence](../plans/migration/evidence/05.4-snapshot-reader.md).

## D638: maximum-size encryption test times out during a structural byte-array comparison

Found 2026-10-31 in the first portable-encryption package run: 284 integration
cases pass and the combined boundary case reaches the default five-second test
timeout. It compares a 4 MiB typed array with a general structural matcher. Replace
that assertion with an exact native byte comparison while preserving every tested
size, digest, actual decryption and the original timeout. The preceding standalone
library probe completed its maximum-size round trip/corruption check in 141 ms;
that probe alone does not establish the integration failure's cause. Preserve the
failed run and require the corrected complete package execution.

Resolution: the exact native byte comparison retains every asserted byte and all
five boundary sizes. All 285 integration cases pass in the corrected package
run; the boundary case completes in 544 ms without changing its five-second
limit. All three independent CLI cases also pass, including maximum-size
production-part recovery and ciphertext corruption refusal. See
[encryption evidence](../plans/migration/evidence/05.4-portable-encryption.md).

## D637: installed privilege matrix lacks the new private snapshot resources

Found 2026-10-31 in the complete SQL regression. Nine policy cases fail because
`supabase/access-matrix.json` omits both new snapshot tables and both private
functions. The resource and portable inventories were updated, but this separate
matrix was missed. Existing actual grant-denial and catalog checks pass; no
permission broadening is indicated. Add explicit hosted-only entries with no
client read, write or execute grants, then rerun the complete policy suite.
Preserve the original full-regression result and its failed completeness checks.

Resolution: both tables and both functions now have explicit hosted-only entries
with empty read/write/execute grant lists. All 52 final capture, inventory,
baseline and policy cases pass in 26.62 seconds. SQL is unchanged after the full
1,031-pass/nine-failure regression; that result remains recorded rather than
relabeled as a full passing replay. See [snapshot evidence](../plans/migration/evidence/05.4-hosted-snapshot.md).

## D636: serializer inventory assertion omits field names containing digits

Found 2026-10-31 in the final focused snapshot run: 35 cases pass and one fails.
The test's field-name expression excludes digits and therefore misses `sha256`,
although the fixed production serializer includes it. Match the catalog's actual
identifier grammar and retain the complete column comparison. A full regression
was started before this result was inspected; that run is interrupted and cannot
serve as final evidence. Preserve both logs and run the corrected frozen sources.

Resolution: The identifier expression now includes digits. All four actual catalog/serializer cases pass, including every retained field in all 38 serializers. The interrupted full run exits 130 and leaves one positively identified disposable container, which is removed. The subsequent full regression records 1,031 passes and nine separate access-matrix omissions (D637); all 52 final focused cases pass after that inventory correction. See [snapshot evidence](../plans/migration/evidence/05.4-hosted-snapshot.md).

## D635: runtime snapshot profile overlooks empty and nonordinary relations

Found 2026-10-31 during snapshot review. The initial runtime profile derives table
identities from ordinary-table columns, so a newly introduced zero-column table,
partitioned parent or view could be absent from the comparison. Reconcile relation
identities separately, including nonordinary data relations, and require these
schema additions to fail before staging. The existing application schema contains
none of these shapes. Negative controls and final verification remain pending.

Resolution: The runtime guard separately inventories ordinary, empty, partitioned, view, materialized-view and foreign relations. Actual empty-table, partition-parent and view additions all refuse before staging in the passing 24-case snapshot suite. See [snapshot evidence](../plans/migration/evidence/05.4-hosted-snapshot.md).

## D634: large snapshot fixture exceeds the existing account description contract

Found 2026-10-31 in the first expanded snapshot run: 32 cases pass and the large
fixture fails through the sanitized disposable-database wrapper. Inspection finds
that its 5 MiB account description violates `ck_accounts_description` (1,000
characters). Use a retained import-options JSON record, which permits this size,
for the oversized-record boundary. Preserve the original log; do not relax the
account constraint or claim a snapshot-performance failure from this setup error.
Final corrected execution remains pending.

Resolution: The corrected legal import-options fixture captures 10,003 records and a 5,243,370-byte record. The reviewed 35-case run passes. The account limit remains unchanged; the initial 32-pass/one-failure log is retained. See [snapshot evidence](../plans/migration/evidence/05.4-hosted-snapshot.md).

## D633: duplicate catalog column names can hide a missing field

Found 2026-10-31 during snapshot inventory review. Equal array and object lengths
do not establish unique catalog field names: replacing one column with a duplicate
can preserve the count while hiding the missing column. The real SQL catalog does
not contain duplicate names. Require uniqueness before reconciling types and add
an independent negative control. Final verification remains pending.

Resolution: Explicit actual-column uniqueness now precedes comparison. The independent replacement-with-duplicate negative control passes in the 611-case unit gate; complete pure-file coverage remains enforced. See [snapshot evidence](../plans/migration/evidence/05.4-hosted-snapshot.md).

## D632: inventory ownership checks accept UUID arrays and collapse duplicate catalog tables

Found 2026-10-31 during portable inventory review after its initial unit gate
passes. Prefix matching accepts `uuid[]` as a single-user ownership/attribution
field, and constructing a table map collapses duplicate catalog identities. The
real database catalog currently contains neither case. Require scalar UUID types
explicitly and reject duplicate catalog tables before reconciling the inventory;
add negative controls without weakening exact column coverage.

Resolution: The five-case inventory unit suite passes with explicit scalar UUID ownership/attribution and duplicate-table refusal. All 611 unit cases pass and all 89 pure files meet four-metric 100%. See [snapshot evidence](../plans/migration/evidence/05.4-hosted-snapshot.md).

## D631: personal-manifest fixture retained an unused destructuring binding

Found 2026-10-31 by the portable-format package graph. The fixture removes the
budget-only currency field using a destructured binding that is never read. Core
lint rejects it and interrupts the package integration run; this is not a passing
package graph. Preserve `.local/portable-format-packages.log`. Remove the fixture
property directly and rerun types, lint and the interrupted checks.

Resolution, 2026-10-31: The test removes its budget-only property directly without an unused binding. All twelve package tasks, 280 integration cases, 21 component cases and final static/unit checks pass.

## D630: initial catalog links do not bind each encrypted page checksum

Found 2026-10-31 during portable format review. The initial root and next-page
links carry only opaque IDs. Generation/position checks reject mismatched pages,
but the links do not declare each encrypted page size and digest. Bind all three
in a strict page-link contract and carry that contract through bounded progress.
Consumers must verify actual ciphertext before accepting the linked page. This
is format preparation; no published recovery set uses the draft format.

Resolution, 2026-10-31: Strict catalog links bind opaque ID, ciphertext size and SHA-256 from the root through every next-page reference. Invalid/missing link metadata fails, and progress retains copied links. Actual reader digest verification remains a required consumer rather than a claimed implementation.

## D629: row-partition fixture omitted the continuation byte offset

Found 2026-10-31 in the first fragment-aware static graph. The seeded partition
fixture starts its second transaction part at zero after the first part already
consumed 100 bytes. The new continuity guard correctly rejects it; 604 cases pass
and one fails. Preserve `.local/portable-fragments-static-first.log`. Give the
second part its actual offset and add explicit gaps/overlaps and a large-record
continuation scenario before accepting the corrected graph.

Resolution, 2026-10-31: The second fixture part starts at its actual 100-byte offset. Seed 10503 passes all 100 partitions; explicit gaps, overlaps and large-record continuation are tested. All 606 unit cases and four-metric pure coverage pass.

## D628: initial portable part descriptors imply a per-record size limit

Found 2026-10-31 during format review after the first 605-case unit gate passed.
Requiring every bounded data part to complete at least one row and limiting data
parts to total rows cannot represent a record spanning multiple parts. Some
retained database text fields are not bounded by the part size. Do not silently
drop such rows or add a commercial data quota. Allow zero completed rows in a
fragment, carry an exact per-entity byte offset, and require continuous offsets
plus exact final row totals. Actual streamed parsing must reject partial trailing
records; schema checks alone do not establish a complete archive.

Resolution, 2026-10-31: The descriptor accepts zero completed rows and exact byte offsets, with per-entity continuity across bounded pages and a large-record fragment regression. Final counts remain exact. The format fix passes all 606 unit cases; actual row parsing and recovery remain required consumers.

## D627: owner revocation leaves the underlying toolbar inaccessible after form removal

Found 2026-10-31 by the expanded recovery browser run. Revocation closes the
form and its recovery sheet, but the existing toolbar action cannot be found by
accessible role afterward. Preserve the expanded smoke log and failure contexts.
Inspect overlay teardown and underlying accessibility state; keep the required
current-viewer disabled action and SQL denial assertions.

The focused diagnostic reproduces `aria-hidden=true` on the router outlet and
`backdrop-no-scroll` after the recovery modal is gone. Pinned Ionic dismissal
releases those locks only while the overlay remains connected; direct React
unmount skips that path. The shared layout now schedules guarded cleanup after
removal and preserves locks while any other overlay remains. Verify revocation,
sign-out, ordinary modal interactions and overlapping-overlay behavior.
The first cleanup replay passes revocation but still observes the body scroll
lock after sign-out; its microtask runs before later framework layout writes.
Preserve that failure and perform the ownership-guarded cleanup on the next
animation frame, consistent with the retained dismissal cleanup timing.

Resolution, 2026-10-31: Next-frame guarded shared cleanup restores the router outlet and scroll state after forced removal. Real revocation and cross-tab sign-out pass; a separate browser test confirms another open modal retains its lock until dismissal. All 18 smoke and 32 browser regression cases pass. The failed initial microtask replay remains preserved.

## D626: forced animation completion changes recovery modal state during screenshot capture

Found 2026-10-31 by the expanded recovery browser run. Both localized flows
time out after screenshots captured with animation disabling; the images show
the budget page with the modal absent. The five-case run before that capture
option passed. Preserve the failed log, contexts and images. Diagnose the
capture interaction and assert the modal survives screenshots without forcibly
completing the retained component animations.

Resolution, 2026-10-31: Normal screenshot capture preserves the paused sheet animation and modal. Both localized flows pass with a post-capture visibility assertion; failed forced-animation images and log are retained.

## D625: independent-recovery acknowledgment survived a passphrase edit

Found 2026-10-31 during setup review. Editing the passphrase after confirming an
independent copy left the acknowledgment checked and any prior sheet open. The
copy could therefore refer to the previous secret. Reset acknowledgment and close
the transient sheet whenever the chosen passphrase changes, and reset it after
submission. Add actual browser assertions that editing disables enrollment until
the current phrase is acknowledged again.

Resolution, 2026-10-31: Passphrase edits close the old sheet and reset acknowledgment; submission also resets it. Both language browser flows assert editing disables enrollment until reacknowledged.

## D624: recovery acknowledgment does not appear checked immediately after pointer activation

Found 2026-10-31 in the first combined browser smoke run. All nine existing cases
and the recovery denied-read/viewer cases pass; three recovery scenarios fail
because the accessible checkbox check action reports no state change after its
click. Preserve `.local/recovery-setup-browser-first.log` and failure contexts.
Determine whether activation is lost or the custom element publishes its state
asynchronously; retain a real user interaction and checked-state assertion.

Diagnostic: `.local/recovery-setup-checkbox-diagnostic.log` preserves the failed
immediate check, then observes `aria-checked` change from false to true without a
second click. The custom element publishes its state asynchronously. Use one
pointer click followed by the retrying checked-state assertion; full flow proof
remains pending.

Resolution, 2026-10-31: The diagnostic proves delayed ARIA publication without a second activation. Tests use one pointer click followed by a checked-state assertion; all 18 smoke cases pass.

## D623: retained recovery factory followed mutable current session state

Found 2026-10-31 during composition review. The initial factory reads the browser
controller's latest session when invoked, so a retained old reference could create
a setup operation for a newly selected session. No unauthorized SQL write is
claimed from inspection. Capture the context, capability and lifetime when the
session becomes ready, then reject old factories through the existing scope guard.
Add a cross-selection factory/lifetime regression.

Resolution, 2026-10-31: The factory captures context, keys, crypto and lifetime at readiness and rejects stale scope references. Cross-selection integration and actual sign-out tests pass.

## D622: recovery browser fixture referenced a DOM global in the script type scope

Found 2026-10-31 by the first setup static graph. The popup opener assertion uses
a browser-only `window` name in the Node-typed test callback. Strict script types
reject it before browser execution. Preserve `.local/recovery-setup-static-first.log`.
Use a fixed browser evaluation expression for this assertion and rerun the graph.

Resolution, 2026-10-31: The assertion uses a fixed browser evaluation expression. Strict script types and actual browser checks pass.

## D621: setup draft replaces a loading modal with a second modal instance

Found 2026-10-31 during lifecycle review before browser validation. The draft
mounts a fallback modal while synchronously creating its controller, then replaces
it with a separate form/modal component. This risks overlapping Ionic presentation
and dismissal callbacks. No browser failure is claimed from inspection alone.
Create the controller before presenting the single form modal; its own loading
state covers the asynchronous read. Verify the actual browser lifecycle.

Resolution, 2026-10-31: One retained form/modal owns the asynchronous loading state. Both language flows and cancellation, sign-out and revocation tests pass.

## D620: setup composition added an unused convergence-notice prop

Found 2026-10-31 by the reviewed setup package graph. The budget-screen wiring
edit also added a recovery factory binding to the separate convergence notice,
which does not use it. Lint correctly rejects the unused binding. Preserve
`.local/recovery-setup-packages-reviewed.log`; remove the unrelated binding and
rerun the package graph before claiming build or integration completion.

Resolution, 2026-10-31: The unrelated unused prop is removed. Corrected types, lint and package graphs pass.

## D619: setup controller used crypto-only failures without the translated error boundary

Found 2026-10-31 by the first setup package graph. The controller routes Worker
failure codes through the shared platform error schema before those codes exist
in its domain/catalog contract. Strict types reject the mismatch and two failure
scenarios fail at runtime. The same check flags a redundant, unreachable loading
branch. Preserve `.local/recovery-setup-packages-first.log`; this interrupted graph
is not passing evidence. Add the three product recovery errors with complete
English/Spanish copy and remove the unreachable branch, then rerun the graph.

Resolution, 2026-10-31: The shared domain and complete English/Spanish catalogs now include the three recovery failures; the unreachable branch is removed. Corrected static and 280 integration cases pass.

## D618: enrollment test fixtures fail strict operation and tuple typing

Found 2026-10-31 in the reviewed enrollment static graph. The existing SQL adapter
fixture has a closed RPC map without the two new recovery operations, and a new
revocation fixture infers possibly absent tuple entries. Strict type checking
correctly rejects both; coverage was interrupted and is not passing evidence.
Preserve `.local/recovery-enrollment-static-reviewed.log`. Extend the fixture map
and retain literal tuple inference, then rerun the affected graph.

Resolution, 2026-10-31: The fixture RPC map includes both recovery operations and
the revocation pairs retain literal tuple inference. The complete corrected
static graph passes strict types and all 591 unit cases; all 86 pure files meet
four-metric 100%. No type assertion or suppression weakens the contract.

## D617: recovery enrollment migration omitted from source classification

Found 2026-10-31 by the first enrollment static graph. The new SQL migration was
registered in the migration manifest and resource/access inventories, but omitted
from the complete source inventory. The gate correctly rejects it before the
remaining graph can establish verification. Preserve
`.local/recovery-enrollment-static-first.log`. Classify the SQL effect boundary
and rerun the full affected static graph without weakening inventory enforcement.

Resolution, 2026-10-31: The SQL effect boundary is explicitly classified and
verified against disposable PostgreSQL. The complete static graph passes with
664 classified sources, no omissions and no enforcement changes.

## D616: enrollment input allowed terminal control characters

Found 2026-10-31 during recovery compatibility review. The draft enrollment
schema accepts embedded line breaks and other terminal controls, while the
standalone age prompt uses line-oriented input. Such a new passphrase could be
usable through the library but not through the documented standalone recovery
interaction. Reject controls during enrollment without trimming or normalizing
valid secrets, and retain independent existing-key verification rules. Add
negative input cases and prove exact leading/trailing spaces through the CLI.

Resolution, 2026-10-31: Enrollment rejects terminal controls before crypto while preserving exact valid text. The final unit gate passes all 588 cases with all 85 pure files at four-metric 100%. Two standalone CLI cases recover with the production encrypted identity and exact space-bearing passphrase, and refuse wrong or trimmed input. Existing-key verification keeps its separate nonempty-passphrase rule.

## D615: initial browser recovery case resets while verification is in progress

Found 2026-10-31 in the corrected focused browser invocation. Two actual
cancellation/group-change cases pass; the first case observes working followed
by idle and times out before preparation completes. CLI test files were added
while the development server was running, and cold dependency optimization is
also a candidate. The exact reload cause is not established. Preserve
`.local/recovery-worker-browser-reviewed.log`. Freeze source and build output,
then replay from a cold browser dependency cache before attributing a cause or
claiming all browser cases pass. Do not weaken or retry away the assertion.

A frozen-source replay with a cleared development dependency cache repeats the
same first-case reset while both later cases pass. This rules out concurrent
source edits as a necessary trigger. The age dependency appears in the optimizer
cache after first Worker use. Explicitly prebundle that nested Worker dependency
using the supported Vite configuration, then verify another cold run. The initial
run's concurrent-edit uncertainty remains recorded.

Resolution, 2026-10-31: The supported explicit nested dependency prebundle removes the cold-start reset: all three cases pass from a cleared cache in 10.0 seconds. The final local Worker asset entry also passes all 31 browser cases in 22.1 seconds. Frozen-source reproduction rules out concurrent edits as a necessary trigger; late dependency discovery is the supported explanation for this development-only behavior. Earlier failed runs and their narrower uncertainty remain preserved.

## D614: focused browser invocation forwarded the wrapper cache flag to Playwright

Found 2026-10-31 in the first recovery Worker browser invocation. Passing a test
filter after `--` through the local wrapper places its appended Turbo cache flag
inside Playwright's arguments. Three build tasks pass, then Playwright rejects
that option before running tests. Preserve `.local/recovery-worker-browser.log`.
Use the same network-denial preload with an explicit Turbo invocation that places
cache options before the separator. Do not claim browser success from the builds.

Resolution, 2026-10-31: The corrected explicit Turbo invocation keeps cache options before the test separator and retains the network-denial preload. The final focused cold-browser replay passes all three cases in 10.0 seconds; the complete browser regression passes all 31 cases in 22.1 seconds. The original invocation remains failed evidence.

## D612: recovery protocol fixture needs explicit reply-state narrowing

Found 2026-10-31 in the first recovery-key package graph. The fixture parses a
reply union, then spreads it with verified-only fields without narrowing its
state. Strict TypeScript correctly rejects both constructions. Three of seven
tasks complete before cancellation; the interrupted integration run is not a
pass. Preserve `.local/recovery-keys-initial-platform.log`. Narrow the synthetic
verified reply explicitly and rerun the graph without weakening the protocol.

Resolution, 2026-10-31: explicitly narrow the verified synthetic reply before
constructing its mismatches. The unchanged strict protocol and corrected fixture
pass all seven package tasks in 9.768 seconds, including all 253 integration cases
across 26 files. The interrupted earlier graph remains failed evidence.

## D611: worker runtime-metric request fails before measurements are returned

Found 2026-10-31 in the ninth combined managed replay. Actual cron activation and
scheduled completion of all 3,653 history rows pass, then the metrics endpoint
returns HTTP 400. No CPU/memory result is claimed. The controller differs from the
previously proven resource probe by sending offset/microsecond timestamps instead
of second-precision UTC Z timestamps. Verify the exact request-validation cause
and reuse the proven query contract; do not infer a runtime-budget pass from job
success. Preserve `.local/managed-worker-hosted-ninth.log`. Deactivation, project
deletion and complete absence verification pass.

Resolution, 2026-10-31: an isolated four-way comparison confirms both raw and
aggregate queries reject offset timestamps with date validation and accept
second-precision UTC-Z timestamps. The final controller uses that supported
format and adds seventeen metric controls, for thirty-two local controls total.
The tenth combined managed replay passes actual cron and returns eight normal
EarlyDrop shutdown measurements: 46–217 ms CPU and 14,161,239–15,257,911 bytes
memory. Missing, malformed, truncated, over-limit and abnormal-shutdown evidence
remain failures. These are the observed shutdowns, not a claim that every request
has an independently correlated metric. The controller verifies unchanged source
and bundle hashes; deactivation, deletion and complete absence checks pass.

## D609: managed scheduler activation rejects its cron catalog lock

Found 2026-10-31 in the eighth combined managed replay. Safe write-connection
logging and actual Vault credential configuration now pass. Activation then fails
with a permission denial; the existing function takes a SHARE ROW EXCLUSIVE lock
on cron.job before scheduling. The exact denied operation remains to be confirmed
with credential-free capability observations. The existing owner-controlled local
fixture does not establish managed catalog privileges. Preserve
`.local/managed-worker-hosted-eighth.log`. The finally path disables the unscheduled
configuration, deletes the isolated project and verifies complete absence. No
actual scheduled-worker success is claimed. Retain ownership/collision/race
protections while implementing the supported managed scheduling boundary.

The owned capability observation confirms cron.job grants the administrator only
SELECT, while cron.job_run_details grants the required cleanup privileges. This
explains why the strong catalog lock is unavailable. The first helper's additional
creation check fails without a retained exact error; its synthetic one-hour
interval is outside pg_cron's supported interval syntax. That incomplete helper
is not a passing scheduler proof. Preserve `.local/managed-worker-cron-capability.log`
and its verified cleanup.

The correction uses pg_cron's unnamed overload, which always inserts a fresh row
instead of upserting a colliding name. The existing application advisory mutex
serializes setup and ticks. Supported cron updates retain their row lock through
a post-update ownership check, so changed metadata rolls the entire transaction
back. Keep unrelated named schedules untouched and test a caller with only catalog
SELECT, update-time metadata corruption, and concurrent activation at both tested
isolation levels. Actual managed execution remains required.

Resolution, 2026-10-31: use the extension's supported unnamed schedule creation
and update functions, preserving the application advisory mutex and post-update
ownership validation inside the update transaction. Catalog-SELECT-only local
execution, unrelated named-job preservation, metadata-race rollback and both
isolation-level concurrency cases pass in the 73-case focused replay. The ninth
actual managed replay activates the schedule, observes successful cron history,
completes all 3,653 queued history rows and deactivates it. Its subsequent runtime
metrics request fails separately under D611; no resource-budget pass is inferred.
The isolated project is deleted and complete absence verified.

## D607: managed administrator query-plan logging blocks scheduler credential setup

Found 2026-10-31 in the third private Data API diagnostic. The actual write
connection has auto_explain.log_min_duration=10s, so the existing secret-logging
guard returns false before any scheduler key is sent. Pin the trusted cron role
to disabled automatic plans and zero error parameters, then verify the actual
configuration connection separately. Existing pooled sessions must not be assumed
to inherit new defaults. No key configuration or schedule was attempted. Preserve
`.local/managed-worker-data-api-boundary-third.log`.

The seventh combined run proves the new network boundary and every redirect
control, but the actual configuration connection still reports auto_explain at
10 seconds after persisted role defaults change. The guard correctly stops before
key submission. Investigate pooled-session handling with synthetic-only parameter
queries and a fresh credential-free cron connection. Preserve
`.local/managed-worker-hosted-seventh.log`; the project is deleted and complete
absence verified. No schedule or configuration pass is claimed.

The synthetic logging diagnostic finds no persisted automatic-plan setting for
the intended administrator after ALTER ROLE CURRENT_USER, and a fresh cron
connection is also unsafe. Thus the observed failure cannot be attributed merely
to pooled connections. A second diagnostic resolves and quotes the role name
before the managed utility hook runs. Its actual connection now reports disabled
plans from the user setting, and a fresh credential-free cron invocation reports
the complete logging profile safe. Multiple parameterized commands are rejected,
and direct transaction-local changes lack permission; neither workaround is used.
Preserve both logging diagnostic receipts and their independently verified cleanup.
Apply the explicit-name migration with a persisted-setting assertion, then replay
real credential configuration and scheduled execution.

Resolution: the final explicit-name migration asserts both settings on the actual
installation role. The eighth combined managed run passes separate actual logging
preflight and real Vault credential configuration. The independent fresh-cron
logging diagnostic also passes. The subsequent scheduler activation failure is a
distinct cron catalog privilege issue tracked as D609. Final local focused checks
include the real fresh-connection profile; no transaction-local workaround or
logging-guard bypass is used. All completed projects are deleted and their full
organization-list absence verified.

## D610: restricted scheduler fixture omits managed networking schema usage

Found 2026-10-31 in the supported-cron focused run: 72 cases pass and the new
restricted-role case fails. A separate owned-database diagnostic captures exact
SQLSTATE 42501 and permission denied for schema net. The fixture granted only
private/cron schema usage, while the managed administrator also has net usage.
Add that schema usage without granting any cron catalog write privilege. Preserve
`.local/managed-worker-cron-boundary-sql.log`; the corrected replay passes all
73 focused cases in 15.45 seconds. The test still proves no cron catalog write
privilege is present.

## D585: scheduled networking forwards a privileged custom API-key header across redirects

The next cron transport review finds that `pg_net` enables automatic redirects.
The supported `http` extension also follows redirects for POST and does not expose
a redirect-disable option through its reviewed SQL surface. Sending a privileged
key as a custom `apikey` header would therefore fail the outbound credential
boundary. No scheduled dispatcher has been deployed or actual key exposed.

Keep the canonical HTTPS destination fixed. Evaluate a protected standard
Authorization header for this service-only scheduler, with only the public key on
apikey, because libcurl strips Authorization outside the original origin by
default. Preserve current direct service-key callers and strict endpoint
authorization. Require actual redirect controls with synthetic credentials before
enabling cron, including host, scheme and port changes; do not infer managed
behavior from mocked SQL networking or source review alone. If that boundary
cannot be verified, use a transport with explicit redirect refusal.

Primary behavior references: [libcurl redirects](https://curl.se/libcurl/c/CURLOPT_FOLLOWLOCATION.html)
and [credential forwarding](https://curl.se/libcurl/c/CURLOPT_UNRESTRICTED_AUTH.html).
The original pg_net design notes are preparation, not passing evidence.

Managed validation, 2026-10-31: the third isolated worker run deploys the exact
production bundle. Direct secret-key invocation returns HTTP 200 with the strict
protocol-2 idle summary, but public apikey plus the service key in Bearer returns
HTTP 401. Preserve `.local/managed-worker-hosted-third.log`. The project was
deleted and complete organization-list absence verified; no schedule was enabled.
The proposed bearer form is incompatible with the actual gateway. Inspect safe
standard Authorization encodings with boolean-only diagnostic responses, then
prove the chosen form through the real worker and synthetic redirect controls.

The second Data API diagnostic passes actual pg_net direct and redirected
same-origin/default-port positives. Its cross-host redirected request fails before
header comparison; the original observation omitted sanitized transport metadata.
This is incomplete redirect evidence, not a credential leak or a passing denial.
The next diagnostic records only status/timeout/error booleans and exercises all
remaining controls without sending real credentials. Cron remains disabled.

Resolution: The seventh combined managed run passes the exact production worker with public apikey plus canonical Basic authorization. All eight actual pg_net echo controls pass: direct destinations and same-origin/default-port redirects retain the synthetic credential; changed host and combined HTTPS:443 to HTTP:80 redirects remove it while preserving the synthetic public-header positive. No real credential enters echo tests. The transport boundary is verified; actual cron activation remains separately pending D607 and is not inferred from this resolution.

## D602: managed networking defaults require explicit hardening before scheduler setup

Found 2026-10-31 in the isolated transport diagnostic: both Basic and a custom
Authorization scheme arrive unchanged with the matching public key, while the
modern Bearer pair returns HTTP 401. After extension installation, the scheduler
runtime preflight returns HTTP 400. Preserve `.local/managed-worker-transport.log`;
the project is deleted and complete organization-list absence verified.

The diagnostic did not preserve the exact preflight error. Upstream pg_net SQL
grants PUBLIC all table/sequence privileges; the existing runtime guard correctly
requires private queues. Add actual capability/grant observations and a trusted
setup script that revokes table and explicit column grants, routine execution and
sequence/schema access from browser principals. Retain refusal before credentials
or activation, including newly exposed routines. Prove the installed managed
cause and corrected setup; do not label this diagnostic a passing scheduler.

Primary reference: [pg_net SQL](https://raw.githubusercontent.com/supabase/pg_net/master/sql/pg_net.sql).

The sixth combined run confirms all required networking signatures/tables exist
and both browser roles have effective table and column privileges on both raw
queues. The unchanged preflight correctly refuses those grants. The new setup
script still ends with EB_DISPATCH_GRANTS_UNAVAILABLE, so its transaction rolls
back and cron remains unconfigured. Actual grantor/ownership diagnostics are next;
do not infer the managed cause from the passing owner-controlled local fixture.
The same run passes the full job, delivery-acknowledgement and retention scenarios.

The next diagnostic creation times out; owned-name reconciliation finds and
deletes its uncertain project, with complete absence verified. A fresh diagnostic
then confirms net objects and their surviving PUBLIC grants are owned by
supabase_admin. Project-level REVOKE does not remove those grants. Both diagnostic
projects are deleted. The primary [managed pg_net permission guidance](https://supabase.com/kb/troubleshooting/revoking-access-to-pg_net-objects-has-no-effect)
confirms this ownership limitation and the supported Data API/NOLOGIN boundary.
Inspect persisted REST configuration and prove hostile HTTP denials before
replacing the unsupported raw-ACL requirement; do not weaken access protection or
claim the attempted revocations succeeded.

The first Data API diagnostic uses an incorrect Management API route and receives
HTTP 404, then deletes its project. The corrected route returns the restricted
public-only configuration. Actual anonymous and signed-in requests to both queue
tables and both networking routines each fail with HTTP 406/PGRST106. Those
settings do not appear in the database role catalog, so a separate role-setting
proof remains required before replacing the runtime guard. Preserve
`.local/managed-worker-data-api-boundary.log` and
`.local/managed-worker-data-api-boundary-second.log`; cleanup passes for both.

The third diagnostic proves the supported authenticator role settings persist
and actual private-schema HTTP denials still pass. Raw PUBLIC privileges remain;
the implementation must not claim otherwise. Explicit public-only schemas, fixed
extra search path, empty pre-configuration hook and non-login application roles
replace the unsupported raw-grant assumption. Database/management administrators
remain trusted. Runtime checks must reject missing settings, schema exposure,
database-specific overrides and role escalation before queuing credentials.

Resolution: The seventh combined managed run passes the exact replacement runtime preflight and all eight anonymous/authenticated private-schema refusals after trusted setup. The PUBLIC grants remain as documented. All 66 focused SQL cases pass, including unsafe API overrides, non-login role enforcement and rechecking enabled ticks. No scheduler credential was submitted because the independent logging guard later refused the pooled connection (D607). Cleanup and complete project absence pass.

## D606: synthetic cross-host redirect fixture uses a forbidden destination

Found 2026-10-31 after the second and third private Data API diagnostics. The
redirect source returns HTTP 403 before following the requested cross-host URL.
The third run records this status, no timeout and no transport error. A direct
no-follow request confirms the source permits only its documented destination
allowlist. An allowed distinct host returns HTTP 307 with the expected Location,
and its direct echo preserves both synthetic headers. Replace the invalid fixture
with that same host-change boundary; actual pg_net replay remains required. No
real credential is used in echo tests and no failed redirect counts as passing.

Resolution: The seventh combined managed run passes all eight actual pg_net direct/redirect controls with the corrected allowed cross-host destination. Each successful echo returns HTTP 200 without timeout/error and preserves the public marker. The different-host and combined scheme/port redirects remove Authorization, while direct and same-origin positives retain it. The failed fixture evidence remains above. The owned project is deleted and complete absence verified.

## D608: hosted logging migration assumes the managed administrator role name

Found 2026-10-31 in the first API-boundary SQL run. Migration setup fails in both
selected suites before scheduler cases execute. The disposable database uses its
own trusted installation role. A separate owned-database diagnostic confirms the
exact undefined-object error for the hard-coded managed role and verifies that
role is absent. Use CURRENT_USER so the logging defaults apply to the actual
trusted installer and cron owner on either supported test environment. Preserve
`.local/managed-worker-api-boundary-sql.log`; the corrected focused replay passes all 66 cases across both files in 13.30
seconds, including the complete ten-year fixture.

## D604: managed interruption fixture expires a lease without preserving heartbeat order

Found 2026-10-31 in the fifth managed run after authentication, the 3,653-row
financial dataset, enqueue and claim all pass. The owned lease-expiry UPDATE
returns HTTP 400. Review finds it can set expiry before the unchanged heartbeat,
violating the running-state invariant. Preserve
`.local/managed-worker-hosted-fifth.log`; the project is deleted and complete
organization-list absence verified. No cron was configured.

Share the existing valid interruption pattern through a fixture that advances
both heartbeat and lease for the exact job/token. Extend the actual local fixture
test through settlement, a new fence, stale completion rejection and all 3,653
reindexed rows with unchanged financial amounts. Do not weaken the invariant or
claim the original provider error was preserved. Revalidation remains pending.

Resolution, 2026-10-31: the shared interruption fixture preserves heartbeat-before-expiry and scopes the update to the exact job/token. The expanded local SQL recovery passes; the sixth managed run settles the expired claim, rejects its stale completion and completes all 3,653 rows through bounded 1,600/1,600/453-row invocations. The database invariant remains unchanged.

## D605: expanded local worker fixture duplicates the Auth-managed application user

Found 2026-10-31 in the first expanded local recovery fixture run, which fails
with the sanitized disposable database command error. Source review finds an
explicit public.users insert after auth.users creation, despite the hosted Auth
bridge already creating that row. Existing fixtures correctly use ON CONFLICT
DO NOTHING. Preserve `.local/managed-worker-recovery-fixture-sql.log`; no raw SQL
error was retained. Correct the duplicate fixture insert and rerun the complete
local dataset/expiry/fencing/recovery sequence. Verification remains pending.

Resolution, 2026-10-31: the explicit application-user fixture insert is idempotent, matching the established Auth bridge contract. The complete local fixture now passes in 4.13 seconds, including all 3,653 reindexed rows, newer claim fencing, stale completion rejection and unchanged -365,300 minor units.

## D603: setup refusal test expects raw SQL detail across the disposable process boundary

Found 2026-10-31 in the first setup SQL aggregate: 55 cases pass, while the new
active-dispatcher setup refusal assertion fails because the disposable process
wrapper intentionally reports a sanitized command failure. Preserve
`.local/managed-worker-setup-sql.log`. Assert exact SQLSTATE and error message
inside PostgreSQL, then verify that the configured dispatcher and cron entry
remain active and unchanged. Do not relax the expected refusal or expose raw
database diagnostics. Corrected verification remains pending.

Resolution, 2026-10-31: the test checks SQLSTATE 55000 and the exact setup error inside a PostgreSQL exception block, then verifies both configuration and cron remain active. All 56 focused SQL cases pass across three files in 16.54 seconds. The sanitized process boundary remains unchanged.

## D601: worker fixture method collides with the protected seed-project attribute

Found 2026-10-31 in the fourth isolated worker run after both valid authentication
forms and all denial/body/method checks pass. The controller raises TypeError
before dataset creation: its seed method collides with the inherited seed-project
reference string. Preserve `.local/managed-worker-hosted-fourth.log`; guarded
delete and complete organization-list absence pass. No schedule was configured.
Rename the fixture operation, preserve the inherited protected reference, add a
local orchestration control that includes that attribute, and retain portable
failure locations without raw exception data. Managed revalidation is pending.

Resolution, 2026-10-31: rename the operation seed_history and add the inherited protected seed string to the local orchestration control. The fifth managed run creates and independently counts all 3,653 rows, enqueues and claims its job. Portable relative failure locations are now retained without raw exception text. The later lease fixture failure is tracked separately in D604.

## D599: managed worker denial test applies the worker body contract to an invalid gateway key

Found 2026-10-31 in the first isolated worker run: anonymous, publishable-only and
user requests return their expected HTTP 401 worker errors. An invalid public key
paired with the real service bearer also returns HTTP 401, but its response does
not match the worker error body, so the assertion fails. Preserve
`.local/managed-worker-hosted-first.log`. The disposable project was deleted and
organization-list absence verified; no schedule was configured or activated.

Check the invalid public key at the gateway HTTP boundary and retain strict
worker error validation for a valid public key with an invalid bearer. Keep the
required HTTP 401 statuses and all positive authentication controls. Verification
of the corrected harness remains pending.

The second isolated run preserves the same finding for an invalid modern bearer:
HTTP 401 succeeds, but requiring the worker body fails before positive controls.
Preserve `.local/managed-worker-hosted-second.log`; guarded deletion and complete
organization-list absence pass again. Both invalid modern-key cases belong to
the gateway error-body contract. Keep exact HTTP 401 checks, the strict worker
contract for actual handler responses, and run both positive key forms first.

Resolution, 2026-10-31: the fourth and fifth managed runs pass both valid authentication forms and all anonymous, user, invalid-key, invalid-Basic, body and method controls. Invalid modern credentials retain exact HTTP 401 checks at the gateway boundary. Actual handler responses retain their strict contract. These authentication results do not claim the later combined job/scheduler proof passed.

## D598: managed worker history draft omits complete retained snapshots

Found 2026-10-31 during review before any hosted fixture execution: the new
ten-year history draft supplies empty account, category and schedule objects,
which violate the existing complete-snapshot constraints. Do not relax the
financial constraints or treat this draft as a passing dataset.

Resolution, 2026-10-31: use one shared synthetic SQL fixture with complete
independent snapshots and matching retained schedule identities. Its actual
disposable PostgreSQL test passes with every constraint enabled: 3,653 rows,
2016-01-01 through 2025-12-31, 3,653 distinct schedules, populated search vectors
and exactly -365,300 integer minor units. No invalid fixture was sent to hosting.

## D597: cursor recovery browser assertion expects the wrong translated button label

Found 2026-10-31 in the first cursor browser aggregate: 27 cases pass and one
fails. The repeated-future-cursor scenario reaches its intended visible error
state, but the test looks for a button named `Retry`; the existing English catalog
renders `Try again`. Preserve `.local/cursor-runtime-browser-first.log` and its
private error context. Use the actual exact accessible label in the assertion and
click. Keep the two-bootstrap limit, zero active subscriptions, no background
budget reads and successful explicit recovery assertions. Verification is pending.

Resolution, 2026-10-31: The browser assertion and click use the existing exact accessible label, Try again. All 28 browser cases pass, including the original two-bootstrap limit, zero old subscriptions and successful explicit recovery. No product copy or recovery bound changed.

## D596: real database adapter fixture omits the new cursor operation

Found 2026-10-31 in the first cursor root static aggregate after the web package
passes. Strict indexing rejects the SQL fixture's exhaustive RPC map because
`changes.read` has no entry. Preserve `.local/cursor-runtime-static-first.log`;
coverage started but the aggregate failed and does not establish a coverage pass.
Add the fixed cursor RPC and exercise the adapter against its actual SQL result
and a subsequent empty window. Keep exhaustive typing and existing financial
readback assertions. Verification is pending.

Resolution, 2026-10-31: The exhaustive test transport maps changes.read to fn_changes_read and executes it through the real shared adapter after committed job changes. Its complete window and subsequent empty cursor pass with the existing independent financial readback. All 45 focused SQL cases and the seven-task root static/coverage aggregate pass.

## D595: browser cursor fixtures bypass the declared platform package boundary

Found 2026-10-31 in the first cursor web aggregate. All 249 platform integration
cases already pass, but web type checking rejects direct imports from the core
package, which is intentionally not a web dependency. Preserve
`.local/cursor-runtime-web-first.log`; the seven-task web aggregate did not pass
and the subsequent root static graph did not start. Import the existing preference
utility and shared subscription-request schema through the platform facade.
Do not add a dependency or weaken workspace direction rules. Verification is pending.

Resolution, 2026-10-31: The fixture imports preferenceKey and subscriptionRequestSchema through the existing platform facade. The seven-task web aggregate passes, including strict types and all 21 component cases. All 28 browser cases also pass. No dependency or workspace rule changed.

## D594: unauthenticated cursor fixture tries to disable the protected local identity

Found 2026-10-31 in the second retention SQL aggregate: 119 cases pass and one
local authorization fixture fails before invoking the cursor RPC. The local
identity lifecycle correctly rejects disabling its owner with
`23514:EB_LOCAL_IDENTITY_REQUIRES_ERASE`. A separate guarded disposable diagnostic
confirms that exact cause in `.local/change-retention-local-identity-diagnostic.log`.
The earlier JSON fixture failure prevented that local setup from running far
enough to expose this independent problem. Preserve the second aggregate and
full regression started against its unchanged source. Use the valid uninitialized
local identity state for the unauthenticated control; retain the hosted disabled
identity control and both current-membership checks. No lifecycle guard should
be bypassed or relaxed. Verification is pending.

Resolution, 2026-10-31: The local unauthenticated control now clears the local identity pointer inside its disposable rollback transaction, representing valid uninitialized state. The hosted control still disables its user. Both exact unauthenticated and membership refusals pass in the final 120-case focused aggregate. The complete earlier regression preserves 965 passes and this one fixture failure; its cause is not hidden by the focused correction.

## D593: retention migration omitted from explicit source classification

Found 2026-10-31 in the first retention static aggregate. Source classification
correctly refuses the new SQL migration because its inventory entry is absent.
The aggregate stops before root checks and coverage can establish a pass.
Preserve `.local/change-retention-static-first.log`. Classify the migration as a
database effect; retain the complete-source requirement. Verification is pending.

Resolution, 2026-10-31: The SQL migration is explicitly classified as an effect. All seven root static/coverage tasks and the final nine-task static/artifact graph pass with 634 classified sources; complete-source enforcement is unchanged.

## D592: SQL refusal controls emit native booleans to a JSON parser

Found 2026-10-31 in the first retention SQL aggregate: 112 cases pass and eight
fail. Four refusal-control cases in each schema successfully reach their trailing
assertion but emit PostgreSQL `t`, which the shared JSON parser rejects. Preserve
`.local/change-retention-sql-first.log`. Emit `to_jsonb(true)` from these fixtures
without changing the exact SQLSTATE/message checks. Verification is pending.

Resolution, 2026-10-31: Refusal fixtures emit to_jsonb(true). All exact SQLSTATE/message controls remain in place and the final 120-case aggregate passes. The first eight JSON-parser failures and the independent later local lifecycle fixture failure remain preserved.

## D591: delivery time-bound fixture loses its tuple shape

Found 2026-10-31 in the first HTTP-delivery package aggregate. All 239 integration
cases pass and seven tasks succeed, but strict test type checking rejects the
policy fixture's destructured `number | undefined` values. The array of boundary
pairs is inferred as arbitrary arrays instead of fixed pairs. Preserve
`.local/delivery-runtime-platform-first.log`; the eight-task aggregate is failed.
Keep literal tuple shapes with a const assertion and retain strict unchecked-index
checking. Verification is pending.

Resolution, 2026-10-31: A const assertion preserves the boundary pairs as tuples. The second package aggregate passes all eight tasks, including strict type checking and all 239 integration cases. All 575 unit cases and all 81 pure-file coverage gates pass. No compiler option or test assertion is weakened.

## D590: outbox SQL tests misassemble claims and observe a pre-settlement snapshot

Found 2026-10-31 in the first delivery SQL aggregate: 50 cases pass and 14 fail.
Stale-claim and mixed numeric-spelling fixtures combine JSON dereference and key
removal without separating the extracted object. The expiry fixture also reads
its row in the same SELECT that calls the volatile finish functions; PostgreSQL
can evaluate that independent subquery before settlement. Preserve
`.local/change-delivery-sql-first.log`. Parenthesize the extracted JSON object and
capture finish results before reading committed transaction state in the next
statement. Keep exact rejection, fence, expiry and stored-state assertions.
Verification is pending; no runtime acknowledgement relaxation is proposed.

Resolution, 2026-10-31: The extracted JSON object is parenthesized before key removal, and finish results are captured before a separate stored-state read. The corrected 64-case aggregate passes; the final 90-case aggregate also includes numeric-spelling and bounded fresh-snapshot concurrency controls. Original 14-failure evidence remains preserved, and no runtime boundary is relaxed.

## D589: delivery draft compares numeric identities by JSON spelling

Found 2026-10-31 while reviewing the private acknowledged-delivery draft before
integration. Duplicate detection compares revision text, so `1` and `1.0` can
represent the same database revision while appearing distinct. Direct text-to-
bigint conversion also rejects an otherwise valid integral JSON decimal before
the intended domain refusal. Canonicalize validated revision values through the
JSON numeric conversion for duplicate checks, ordering and settlement. Require a
regression proving mixed-spelling duplicates fail atomically with the domain
input error. No deployed or committed outbox uses the draft. Verification is pending.

Resolution, 2026-10-31: The integrated SQL converts validated revisions/fences directly from JSON numeric values and compares typed revision identities. All 52 delivery cases pass across local and hosted schemas, including mixed-spelling duplicate rejection and positive integral-decimal settlement. The complete 90-case focused delivery/Realtime/catalog/privilege aggregate passes.

## D588: scheduler deactivation depends on healthy networking

Found 2026-10-31 during review while the scheduler's complete SQL regression is
running against frozen source. The schedule control invokes the full networking
readiness and queue-grant checks for both activation and deactivation. If the
network helper disappears or queue grants become unsafe, the owner cannot use
that control to stop its still-recurring cron task before repairing the runtime.
Tick refuses unsafe dispatch, but administrative recovery is unnecessarily coupled
to the failed dependency. Preserve ownership checks and require full networking
readiness only when activating. Test deactivation after both kinds of failure.
No deployed scheduler is affected; implementation and verification are pending.

Resolution, 2026-10-31: All three focused recovery cases first fail, preserving `.local/job-cron-deactivation-red.log`. Deactivation now bypasses networking readiness while retaining owned-job checks; an unscheduled configuration stays disabled without creating a cron entry or requiring extensions. All 46 scheduler cases and 24 catalog/privilege cases pass on the final source. The preceding full 867-case SQL regression is separately preserved; it predates this narrow recovery correction.

## D587: scheduler synthetic credentials fail the source privacy gate

Found 2026-10-31 during the first scheduler static aggregate. The source gate
rejects two credential-shaped literals in the new synthetic SQL test inputs.
They are invented values, but the production credential detector correctly
refuses literal tokens. The aggregate stops; its interrupted coverage is not a
passing result. Use the established runtime construction of synthetic keys and
keep the detector and exception policy unchanged. Verification is pending.
Original failure: `.local/job-cron-static-first.log`.

Resolution, 2026-10-31: Synthetic credentials now use the existing runtime-construction pattern. Source/privacy, unused-code, types/lint and all 564 unit cases pass without detector changes or new exceptions. The interrupted first static aggregate remains failed.

## D586: raw catalog generation rejects no-value SQL routines

Found 2026-10-31 after all 43 focused scheduler SQL cases pass. The hosted catalog
contains four owner-only routines returning PostgreSQL `void`; the raw type
renderer accepts only value-bearing scalars and rejects those results. Local
catalog generation succeeds, but hosted generation fails. Support no-value
results explicitly while continuing to reject `void` columns, arguments and
arrays. Add meaningful schema/renderer controls and regenerate the actual catalog.
Verification is pending. Original failure: `.local/job-cron-catalog.log`.

Resolution, 2026-10-31: Both raw catalogs regenerate, and the complete unit/coverage gate passes 564 cases with all 78 pure files at four-metric 100%. The renderer accepts void only for a non-array routine result and maps it to an absent value; new controls reject columns, arguments and arrays. The first failed catalog log remains preserved.

## D584: dispatcher yield reservation excludes request-body time

Review finds that the 60-second absolute handler deadline starts before input
intake while the 40-second work/yield threshold starts afterward. With a valid
nine-second body and nine-second RPCs, the dispatcher starts an extra page and
reaches its absolute deadline during yield. The focused regression reproduces a
503 interrupted result where a timely yield should return 200; nine other cases
are intentionally not selected. Preserve `.local/job-dispatch-body-budget-first.log`.
No managed deployment or actual provider-time measurement is claimed.

Pass the invocation start into the runner and use that common start for its work
budget. Keep the separate absolute abort deadline. Require the delayed-body
regression to yield after three pages and clean every timer, alongside all earlier
time/page, unknown-response and cancellation cases.

Resolution, 2026-10-31: The handler now passes its invocation start into the dispatcher. The delayed-body regression yields after three pages within the absolute deadline; the full 212-case platform integration suite and all eight platform build/type/lint tasks pass. The original failing timer-controlled scenario remains preserved; actual hosted budgets still require managed measurement.

## D583: service-policy extraction leaves an unused type alias

The first post-build dispatcher static replay fails unused-code checking on the
old `HostedFileConfiguration` type alias. Its only consumer moved with environment
parsing into the shared service policy. Coverage is interrupted by that failure,
so `.local/job-dispatch-static-reviewed.log` is not a complete unit/coverage pass.

Remove the unused compatibility type export and keep the actual shared inferred
type local to its defining policy. Existing runtime function aliases and callers
remain. Rerun unused-code and full pure coverage without an ignore exception.

Resolution, 2026-10-31: The unused compatibility type export is removed, and the shared inferred configuration type remains local. Unused-code checking passes without exclusions. All 562 unit cases pass; all 78 pure files meet per-file 100% across four metrics. The original interrupted coverage run remains failed.

## D582: a transport fixture assumes a DOM-only global body type

The fourth platform replay passes all 211 integration cases but fails test type
checking because the platform runtime declarations do not expose global `BodyInit`.
Preserve `.local/job-dispatch-platform-fourth.log`. Use the existing repository
pattern `ConstructorParameters<typeof Response>[0]` for the response helper,
without broadening runtime library declarations or weakening strict checks.

Resolution, 2026-10-31: The helper now derives its body type from the actual Response constructor, matching existing fixtures. The complete platform type/build/lint graph and 212 integration cases pass without changing runtime library declarations.

## D581: dispatcher fixture counts an invalid zero-progress page as completed

The third dispatcher platform run passes 210 integration cases and fails one
assertion: its zero-progress fixture expects one completed batch, but the existing
shared result schema correctly rejects a `progress` response with zero processed
rows before the counter advances. The implementation returns interrupted with zero
completed batches and sends no yield. Preserve
`.local/job-dispatch-platform-third.log`.

Keep the existing schema refusal, correct the expected completed count, and remove
the redundant post-parse zero-progress branch. Retain interruption, no-yield and
authoritative-yield-rejection assertions in the complete replay.

Resolution, 2026-10-31: The fixture now requires zero completed batches for the schema-rejected zero-progress reply, retains no-yield and stop assertions, and verifies all authoritative yield outcomes. The unreachable post-parse check is removed. All 212 platform integration cases pass; the original 210-pass/one-failure result remains retained.

## D580: dispatcher test fetch callbacks contain unused typed arguments

The second dispatcher platform aggregate reaches integration tests but fails lint
on two unused `_init` callback parameters. The underscore does not exempt unused
arguments under the repository lint contract. Preserve
`.local/job-dispatch-platform-second.log`; its interrupted aggregate is not passing.

Declare the complete mock function signature on the typed mock and give its
implementation only the argument it uses. Retain exact captured request assertions
and rerun the complete platform build/type/lint/integration graph.

Resolution, 2026-10-31: Typed mocks declare their complete fetch signature separately from implementations that consume only the URL. Exact header/body/signal assertions remain. The full platform lint/type/build graph and all 212 integration cases pass; the interrupted second run remains failed.

## D578: dispatcher response cleanup prevents strict compilation

The first dispatcher static build fails because assigning a generic awaited result
directly into an optional cleanup holder widens its inferred result to include
`undefined`. Response URL, status, MIME and bounded-body access then fail strict
TypeScript checks. No passing dispatcher build or integration result is claimed.

Use a definite local response and assign its reference separately for cleanup,
following the existing transport pattern. Preserve the original static log and
verify strict build, integration behavior and late-response/body cleanup.

Resolution, 2026-10-31: The transport uses a definite response local and a separate optional cleanup holder. Strict compilation, three Edge bundles and 212 platform integration cases pass, including late bodies, timeout, redirect refusal and abort cleanup. The original compiler failures remain retained.

## D576: bounded hosted execution needs a successful continuation boundary

Found while composing the next hosted dispatcher after the verified SQL-worker
increment. Ending each bounded invocation by abandoning its lease would count
ordinary progress as a failed attempt. A sufficiently large legitimate reindex
would then exhaust the default attempt allowance despite successful pages.
No hosted dispatcher has been deployed and no actual workload failure is claimed.

Add an explicit fenced, progress-verified yield that preserves the cursor and
attempt history without spending the failure budget. Require positive progress
since claim, current authority and a live token/fence; a stale or zero-progress
worker cannot extend retries. Verify more successful continuations than the initial
attempt allowance, bounded genuine failures, duplicate/lost yield responses and
cancel/revocation races before enabling hosted dispatch. Preserve the existing
exhaustion and uncertain-outcome safeguards.

Resolution, 2026-10-31: `0044_job_continuation` adds a server-owned progress snapshot
and service-only fenced yield. Each successful continuation closes its attempt and
increases the current attempt ceiling once; five genuine failures still exhaust the
remaining allowance. Forty-two actual local/hosted continuation cases pass,
including simultaneous yields, both-isolation cancellation/revocation, stale and
expired claims, zero progress, migration initialization, event rollback and grants.
All 824 SQL cases and eight browser/PostgreSQL smoke cases pass with independent
cleanup. The bounded hosted dispatcher remains the next increment; this resolves
the required SQL continuation boundary without claiming deployed runtime evidence.

## D575: the real-SQL adapter fixture omitted new operation mappings

The first job-capability static run fails its exhaustive operation lookup after
`job.read`, `job.mutate` and `search.mutate` enter the shared operation contract.
Production hosted mapping and all 188 platform integration cases pass. Preserve
`.local/job-capability-static-first.log`; its interrupted coverage task is not a
complete coverage result. Extend the existing SQL transport's fixed map and
exercise job enqueue/read/cancel/replay through that actual adapter. Keep the
exhaustive type check and read-versus-mutation error classification.

Resolved 2026-10-31: The fixed SQL transport covers all three new operations and uses the shared mutation classifier for failure mapping. The actual adapter now enqueues, reads, cancels and replays a job against committed PostgreSQL. All 105 focused SQL cases, script types/lint/source checks, 557 unit cases with full per-file coverage, and 188 platform integration cases pass. The interrupted first aggregate remains failed.

## D574: job status used a presentation-only fallback outside the domain error contract

The first user-job SQL run passes 70 cases and fails the two public-status mapping
cases. The new mapper returned `unexpected` for private worker diagnostics, but
that value belongs to presentation errors and is absent from the strict domain
envelope. Preserve `.local/job-capability-database-first.log`. Map unsupported
private codes to the established `capability_unavailable` boundary without exposing
diagnostics or extending the public error allowlist; replay both actual SQL schemas.

Resolved 2026-10-31: The SQL mapper now converts unknown private diagnostics to capability_unavailable and internal conflict to version_conflict, preserving the existing strict domain envelope. Both actual local/hosted status cases pass in the 105-case reviewed run; no raw diagnostic or new public error code is introduced.

## D573: the new worker routines were absent from the raw SQL type catalogs

The fourth worker/catalog/privilege run passes all 40 worker cases and 22 other
checks. The two exact catalog assertions reject the three newly implemented
routines because catalog regeneration had not yet run. Preserve
`.local/jobs-database-fourth.log`. Regenerate both catalogs from disposable actual
schemas and replay the unchanged exact assertions; no catalog comparison is waived.

Resolved 2026-10-31: Both catalogs were regenerated from real disposable local/hosted schemas. The unchanged exact catalog and complete privilege tests pass together with all worker cases: 69 tests across three files in .local/jobs-database-reviewed.log.

## D572: the supersession test assumed enqueue order within one timestamp

The third worker SQL run passes 39 cases but observes the newer queued generation
being claimed before the superseded job is retired. Both jobs share a transaction
next-run timestamp, and UUID tie ordering does not promise insertion order.
Exercise both bounded claim calls and assert that only the current generation can
run; retain exact priority ordering and supersession checks. Preserve
`.local/jobs-database-third.log`. No worker ordering defect is established.

Resolved 2026-10-31: The queued supersession case now executes both bounded claims, allowing either documented UUID tie order while requiring the superseded generation to become cancelled/conflict without document changes. Priority and future-work checks remain. All 45 worker cases pass.

## D571: the local worker fixture assumed hosted identity-removal semantics

The second SQL regression passes all 55 existing reindex cases and 20 hosted
worker cases. Local setup fails its expected last-administrator error, so its
20 cases do not execute. Local identity removal instead requires complete erase,
regardless of another administrator. D570's initial common-cause diagnosis was
therefore incomplete. Preserve `.local/jobs-database-second.log`. Assert the exact
local refusal and unchanged identity, then exercise its worker; retain both hosted
disablement cases and cross-mode membership/budget revocation checks.

Resolved 2026-10-31: Both local cases assert EB_LOCAL_IDENTITY_REQUIRES_ERASE and then verify the unchanged identity can execute its job. Hosted cases retain real disablement and worker denial. Membership and budget-ownership revocation execute in both modes. All 45 worker cases pass without skipped cases.

## D570: the worker revocation fixture tried to disable the sole administrator

The first durable-worker SQL run passes 30 cases and fails four identity-disable
cases because the fixture contains only the protected first administrator.
The existing last-administrator invariant must remain enforced. Assert its exact
refusal, add an independent synthetic administrator, and replay queued/running
revocation without changing the production policy. Preserve
`.local/jobs-database-first.log`; no passing revocation result is claimed yet.

Resolved 2026-10-31: The corrected fixture first verifies the protected-identity refusal, then supplies an independent synthetic administrator. Both hosted queued/running disablement cases pass. The initial diagnosis was incomplete for local mode; D571 preserves that separate correction. The final 45 worker cases and 24 catalog/privilege cases all pass.

## D569: the expiry probe trusted configuration readback without checking token timing

The second isolated hosted run passed private/public/anonymous/unrelated/personal/
instance admission controls, actual committed identifier delivery in 141 ms, denied
client publication and revoked read/new-join checks. It then rejected the viewer
token at the expiry-test bound before observation began. The cause is not yet
established: configuration readback alone does not establish issued-token timing.
Measure only safe lifetime/clock deltas, require the configured lifetime on the
actual issued token, and bound any propagation wait. Do not extend the expiry
observation bound to hide the mismatch. Both cleanup and independent target absence
pass. Preserve `.local/realtime-hosted-attempt2.log` and its cleanup receipt.

Resolved 2026-10-31: The actual issued viewer token initially retained a 3,600-second lifetime; after one five-second propagation retry it had the configured 180-second lifetime with zero measured clock delta. The controller now requires that issued lifetime within six bounded attempts. Attempt three passes the unchanged expiry bound, every preceding managed scenario, guarded deletion and independent target absence. Application token defaults are unchanged.

## D568: the managed Realtime configuration endpoint now returns 204

The first isolated hosted run on 2026-10-31 received HTTP 204 from the private-only
configuration update, while the new probe expected 200. The current official
Management API contract specifies 204. Require that response and independently
read back `private_only=true`; retain all negative admission tests. The attempt
failed before migration, and both controller cleanup and independent target absence
passed. Preserve `.local/realtime-hosted-attempt1.log` and its cleanup receipt.
Verification of the corrected endpoint contract is in progress.

Resolved 2026-10-31: The controller requires HTTP 204 and independently reads back private-only mode. The full third managed run passes public/anonymous/unrelated/personal/instance admission controls, authenticated publication, revocation and expiry. All three isolated targets have independently verified cleanup.

## D567: buffered pipe reads could stall the hosted revocation handshake

Found during the 04.3 hosted-controller review before execution on 2026-10-31.
Combining selector readiness with a text-buffered `readline` can leave a second
control message in the Python buffer while the runtime waits for its reply.
Use bounded raw reads and explicit line framing. A synthetic subprocess must
verify multiple messages in one write, partial lines, diagnostic suppression and
malformed/incomplete protocol refusal before hosted execution.

Resolved 2026-10-31: Bounded binary pipe reads with explicit newline framing pass nine real local subprocess controls, including combined/partial messages, secret-bearing diagnostic suppression, malformed fields, duplicate revocation and timeout. The actual hosted revocation handshake also passes.

## D566: runtime-probe WebSocket error callbacks differed from the SDK type

Found by the opt-in probe type check on 2026-10-31 before any hosted resource was
created. The server-runtime WebSocket declaration narrows error events compared
with the SDK constructor contract. Preserve `.local/hosted-realtime-probe-static.log`.
The fixture must expose a compatible event callback without an unchecked cast or
replacing the native event-handler setter. Browser production composition is
unaffected. Verification of the fixture adaptation is in progress.

Resolved 2026-10-31: An erased compatible onerror declaration preserves the native WebSocket setter without an unchecked cast. Platform build/types/lint pass, and the actual production adapter joins managed private budget, personal and instance channels in the full third run.

## D565: the browser test imported a fixture across a private workspace boundary

The initial 04.3 source gate rejected the new browser test fixture import from
root scripts. Move the reusable fixture into the browser test workspace and let
the root smoke orchestration consume it. Keep the existing import boundary rule.
Preserve `.local/realtime-static-first.log` as failed evidence.

Resolved 2026-10-31: The reusable WebSocket peer now belongs to the browser test workspace; root smoke orchestration imports it. The unchanged source/import rule passes in `.local/realtime-static-reviewed.log`.

## D564: the synthetic Broadcast producer omitted managed transport metadata

Found during upstream contract review on 2026-10-31. The managed send function
adds a UUID `id` to JSON payloads and runs with invoker privileges, while the
fixture omitted that metadata and used a restricted definer helper. Strict core
envelopes would consequently reject every real change as unknown protocol.
Normalize only validated transport metadata before core validation, and model the
actual invoker/RLS boundary in the fixture. Both changes require regression checks.

Resolved 2026-10-31: Only a valid optional managed delivery UUID is removed before strict core validation. The invoker fixture permits function invocation but restrictive RLS prevents client publication. Actual-SDK integration, 551 unit cases with full per-file coverage, and all 38 affected SQL cases pass. This correction does not substitute for managed-service verification.

## D563: a fast socket could join before asynchronous credentials were validated

Found in the actual SDK integration suite on 2026-10-31 after the endpoint fix.
The SDK starts connection and credential loading concurrently. An immediate
connection sent a private join without the user token, and a later credential
rejection could race admission. The wrapper now awaits validated SDK
authentication before subscribing. Valid-token admission and mismatched-token
refusal remain required regressions. Preserve `.local/realtime-sdk-third.log`.

Resolved 2026-10-31: Admission waits for authentication and preserves the original sanitized failure even though the SDK catches callback failures. Wrong credentials never join; heartbeat failure closes admitted sockets. The 183-case platform integration run passes, including channel rejoin and scope cancellation.

## D562: the realtime endpoint used an HTTPS scheme rejected by its socket boundary

Found by the actual SDK integration suite on 2026-10-31. The SDK preserves the
endpoint scheme when constructing the WebSocket URL, while the transport
correctly accepts only WSS. All five initial admission cases failed before
joining. The endpoint now supplies WSS explicitly; regression verification is
in progress. Preserve `.local/realtime-sdk-second.log` as failed evidence.

Resolved 2026-10-31: The WSS endpoint is exercised through the actual SDK and production browser. All 183 platform integration cases pass in `.local/realtime-reviewed-integration.log`; browser smoke admission also passes.

## D561: immediate Broadcast could omit changes added later in the transaction

Found during 04.3 producer review on 2026-10-31. The initial publication trigger
ran when a delivery row was inserted, but a budget delete can append a settings
invalidation to the same personal revision afterward. Immediate publication could
omit that final change. Publication now uses a deferred constraint trigger so it
reads the complete revision at transaction completion. The new regression appends
a second change after delivery insertion; verification is in progress. Rollback
must still remove every notification and financial mutation together.

Resolved 2026-10-31: The deferred constraint trigger passes the late-ordinal, actual commit, rollback and duplicate-replay cases in the 38-case affected SQL run (`.local/realtime-contract-database.log`).

## D560: the new budget read routine was missing from complete SQL inventories

The first full 04.2 SQL run exercised 691 cases and failed twelve assertions in
the baseline and privilege matrix because `public.fn_budgets_read` was absent
from `supabase/resource-inventory.json` and `supabase/access-matrix.json`. The
new routine's focused security checks passed; the complete inventory correctly
rejected an omitted routine. All 679 other cases passed. Explicit authenticated
and local-app execution entries now identify the same narrow grants and SQL test
owner. The affected baseline, matrix and focused read suites are being replayed;
do not mark the original full aggregate as passing.

Resolved after the complete affected baseline, privilege-matrix and focused-read
replay passes all 33 cases. SQL and grants are unchanged. The correction adds the
explicit reviewed inventory entries; no assertion or resource policy is weakened.
The first aggregate and targeted replay remain separately recorded in
`.local/budget-database-full.log` and `.local/budget-database-inventory-replay.log`.

## D559: a second lost recovery response restored an obsolete optimistic layer

Found in 04.2 review on 2026-10-31. A recovered command correctly suppressed its
old optimistic presentation, but another unknown retry outcome discarded that
flag. It could overlay an older proposed name on newer confirmed bootstrap data.
The uncertain entry now retains its presentation policy. The integration regression
keeps version-three confirmed state through a lost retry and a version-two replay.

## D558: recovery smoke searched for an incorrect English button label

The first real SQL smoke timed out after successful journal recovery because its
locator expected “Retry”; the existing English catalog says “Try again”. The
original run remains in `.local/budget-smoke-first.log`. The corrected locator
uses the product label and waits for durable journal cleanup before asserting the
same-ID retry. All four browser/SQL cases pass in the corrected run.

## D557: an unconfirmed browser command could lose its request ID on reload

Found during 04.2 implementation on 2026-10-31. Keeping unknown commands only in
the live collection did not preserve retry identity across a browser reload after
the server committed. Recreating the operation could duplicate a create. Separate
scoped journal keys now persist commands before dispatch and restore them without
automatic replay. Real browser/SQL fault injection confirms one row after a lost
committed response, reload and explicit retry of the exact original command.

## D556: caller cancellation released a resource queue before its effect settled

Found in 04.2 queue review on 2026-10-31. The initial finally block removed the
resource tail as soon as an interrupted caller returned, allowing a later edit to
start while the prior dispatched effect remained unresolved. Tail removal now
follows actual effect settlement; caller cleanup remains immediate. The regression
interrupts a running effect, queues another edit and proves it cannot start early.

## D555: retained login-card minimum height exceeded the setup window

Found and resolved 2026-10-31 during the browser Auth increment. The first synthetic 1280-by-720 screenshot showed the retained desktop card extending below the window. Its minimum height now respects the available viewport and inputs have explicit field boundaries. Phone and desktop browser checks retain reachable controls; refreshed screenshots are reviewed locally.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D554: disposal observers could reopen the browser session lifetime

Found and resolved 2026-10-31 during the browser Auth increment. Review found that publishing disposal before closing admission allowed a reentrant subscriber to select another group. Disposal now closes admission before notifying listeners. The integration regression proves selection is rejected, state is unselected and no request starts.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D553: failed remote logout could leave another tab showing financial state

Found and resolved 2026-10-31 during the browser Auth increment. SDK logout failure can precede its sign-out broadcast. The platform now also observes selected credential removal in browser storage, invalidates the other tab and cancels pending password work. The browser case forces remote logout failure and verifies the other tab returns to sign-in without another bootstrap.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D552: group confirmation left an overlay or stale route over sign-in

Found and resolved 2026-10-31 during the browser Auth increment. The first browser journey navigated while its confirmation remained open. Waiting for modal dismissal exposed a second failure: replacing an existing Ionic home entry changed the URL while leaving the group view visible. Confirmation now dismisses through the shared layout and uses the established forward navigation path. The built browser verifies both the resulting URL and visible sign-in screen.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D551: cloned instance and user identifiers could share browser preferences

Found and resolved 2026-10-31 during the browser Auth increment. Review found that using only instance and user UUIDs omitted the selected project from persistent display settings. The preference scope now includes the canonical project origin. A pure regression case keeps identical restored UUIDs isolated across projects.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D550: hydrated format locales could silently fall back to browser defaults

Found and resolved 2026-10-31 during the browser Auth increment. Bootstrap accepts valid international format locales, while the earlier preference schema accepted only two presets. The shared validated locale schema now covers both boundaries, and settings display a nonpreset locale truthfully. Unit coverage retains malformed-locale rejection and bootstrap appearance conversion.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D549: a stored foreign-project refresh credential could reach SDK initialization

Found and resolved 2026-10-31 during the browser Auth increment. Review found that checking identity only after the SDK emitted a session was too late for expired persisted credentials. Storage now validates subject, issuer and bounded session data before the SDK can refresh. Throwing the policy error directly into SDK initialization also produced an unhandled rejection; the wrapper now retains the error and presents it without forwarding credentials or corrupting storage. The expired foreign-project integration case verifies zero network calls.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D548: Auth fixture headers did not reproduce the SDK error contract

Found and resolved 2026-10-31 during the browser Auth increment. The first password-failure replay returned capability-unavailable because the synthetic response omitted the API version header. Browser fixtures also omitted its CORS exposure. Correct version/exposure headers now exercise the SDK’s real error mapping; the browser renders the sanitized sign-in error and clears the password.

Evidence: [browser identity verification](../plans/migration/evidence/04.1-browser-auth.md).

## D547: browser-only test configuration blocks static import analysis

Found 2026-10-31 during the first `check:web` aggregate. The new browser-only
Playwright configuration throws unless its execution environment variable is set.
The unused-code checker imports that configuration to inspect the project, so it
fails before browser execution. The preceding build/static stage, 130 integration
cases and 17 component cases pass; the interrupted coverage and database stages
supply no completed result. The failed run is preserved in the PWA checkout under
`.local/pwa-initial-verification/`.

Keep configuration importable by analysis while retaining the explicit browser
runtime selection in the execution command. Run stateful database checks only
after the independent static tasks complete. The interruption also reproduces
D121: one container created during the failed run remains. Its exact disposable
image, identity, network isolation and tmpfs/mount policy are verified before
removal; independent inventory comparison confirms absence and preserves every
other container. This cleanup does not resolve D121's general signal-handling gap.

Resolved by keeping the configuration importable and selecting browser targets
through the existing execution script. Stateful database execution now follows the
static task group. The corrected `check:web` completes all static/build checks,
518 unit cases, 130 integration cases, 17 component cases, 682 database cases and
18 browser cases. All 68 pure TypeScript files meet per-file 100% across four
metrics. No disposable database container remains. D121 stays open for general
interruption handling; no desktop or full-PWA acceptance is inferred.

## D546: progress module transfer name violates the existing filename policy

Found 2026-10-31 after correcting the inherited payload count bounds. The exact
twenty-two-file manifest then fails the unchanged filename policy because it names
`native_progress.py`. The underscore is intentionally rejected by existing
regression controls. The failed exact-manifest replay is preserved in
`.local/windows-native-progress-capacity-20261031/`; no external action occurs.

Use an allowed transfer filename and bind both the supervisor and progress controls
to that exact file. Preserve underscore rejection, module bytes, all thirteen
progress methods, required runtime cases and private source-map verification.

Resolved for preparation by transferring the identical module bytes as
`native-progress.py` and loading that exact file in the supervisor and all progress
controls, including the interrupted child. The embedded wrapper, remote fixture
map and diagnostic payload hashes are rebound and reviewed. Only filename references
change in the supervisor. All thirteen progress methods and all 28 preparation
scripts pass; the real manifest passes both validators while underscore rejection
remains enforced. Actual Windows execution remains pending.

## D545: progress payload additions exceed both inherited transfer count bounds

Found 2026-10-31 while reviewing the exact prepared Windows transfer manifest.
The progress workflow requires twenty-two payloads, but both `validate_payloads`
and `verification_batches` retain an earlier twenty-payload maximum. Direct
read-only calls with the actual manifest reproduce both refusals before external
operations. The generic preparation controls pass without exercising this complete
manifest. The original result is retained as `original-payload-count-failure.json`
in `.local/windows-native-progress-capacity-20261031/`; no host starts.

Align both bounds with the required twenty-two inputs, verify the exact prepared
manifest, and reject twenty-three distinct inputs. Preserve all per-file identity
checks, four-entry verification batches, the 6,000-character command bound,
native/package requirements and runtime deadlines.

Resolved for preparation by changing both maximum counts to twenty-two. The
exact prepared transfer manifest now passes all four pre-effect validators in six
batches, with four files per batch and the existing 6,000-character ceiling. Both
validators reject twenty-three distinct inputs; all prior identity controls remain.
All 28 preparation scripts pass. Review confirms the two validators change only
their upper counts. The intermediate filename refusal is separately preserved as
D546; no actual transfer or native runtime pass is inferred.

## D544: payload rejection controls depend on available host disk space

Found 2026-10-31 during an isolated replay of the Windows preparation controls.
With approximately 7.9 GiB free, the launcher's unchanged ten-GiB admission guard
raises before the payload rejection controls reach payload validation. Twelve
preceding control scripts pass; the thirteenth fails. No external operation or
validation host starts. The original prepared scope and implementation inputs
remain unchanged, and the failed replay is preserved in
`.local/windows-progress-resumption-review-20261031/`.

Isolate the payload controls from host capacity using a synthetic sufficient-space
observation. Independently test insufficient-space refusal and the exact admission
boundary before any external operation. Preserve the real launcher, its threshold,
all payload rejection cases, and the original runtime requirements.

Resolved for the portable preparation controls in the fresh
`.local/windows-native-progress-capacity-20261031/` scope. All 27 scripts pass,
including all original payload rejection cases and separate below-floor/exact-floor
launcher checks. Three deliberately lowered, raised or removed guard controls fail
as required. The actual launcher, ten-GiB floor, all 671 implementation inputs and
all 128 bound inputs of the original preparation scope remain unchanged. No native
runtime result is inferred; cloud reauthentication and sufficient capacity remain
required before admission.

## D542: multicall sleep rewrites the initializer impostor's argument list

Found 2026-10-31 after the missing process utilities are supplied. The initializer
control starts an unrelated `sleep` with the verified initializer's
argument zero, then requires that argument before testing executable-identity
refusal. On the minimum distribution, the utility invokes the multicall coreutils
binary and rewrites its arguments. The expected argument never appears, although
the unrelated child remains alive. The GUI scenario does not start.

A separate bounded diagnostic on the exact base image confirms the rewritten
sleep arguments and preserved arguments when the existing Python interpreter
runs the unrelated child. Both children are reaped and the owned container is
independently absent. Its first named-account admission failed before workload
execution; the preserved retry uses the intended numeric ordinary-user identity.

The fixture now uses its existing interpreter for the unrelated child. The exact
argument, parent/group, live executable/inode and retired-process assertions remain.
Only `scripts/check-linux-initializer-controls.py` changes in the isolated Linux
checkout; all 675 other inputs and both retained package identities are unchanged.
The fresh argv-preservation scope must pass the complete actual control and both
GUI modes before this correction is accepted. All earlier failed scopes remain.

Resolved on the reported AArch64 minimum-runtime target by actual debug and release
runs. Each passes all nine original initializer controls and the complete GUI
lifecycle. Both packages retain their original bytes; all archives, 676 source
inputs, 62 private inputs, native/container cleanup and idle release independently
verify. Fixture commit `623e4d1` contains the two-line correction. The broader x64,
Windows and phase acceptance gates remain separate.

## D533: minimum-GUI dependency fetching reaches the execution storage floor

Found 2026-10-30 in `.local/linux-minimum-gui-preparation-20261029/`. Admission
passes at 12,900,601,856 free bytes. System dependencies, verified toolchain/prefix/
source recovery and the locked package install complete. During locked Cargo
fetching, free space reaches 8,500,936,704 bytes, below the original eight-GiB
execution floor, and the controller stops its owned container. Neither runtime
prerequisites nor either GUI lifecycle executes. No minimum-GUI pass is claimed.

Independent review verifies all 52,121 entries in the 299,060,476-byte work archive
and the separate one-entry temporary archive, all 676 source and 36 private inputs,
actual container absence and idle-assertion release. The original failed scope is
complete and must not be revived. Preserve both archives and all earlier evidence.
A fresh scope needs measured headroom for dependency fetching, both original GUI
scenarios and final collection; do not lower the twelve/eight-GiB floors. Review
which installation/fetch steps the retained-package scenario actually needs before
admission, while retaining every native and packaged assertion. External artifact
storage remains a possible capacity remedy, pending a developer-supplied location.

Resolved for this minimum-GUI workload on 2026-10-31. The verified minimal build
dependency recovery, original complete locked fetch, native compilation and both
original GUI modes pass under unchanged execution bounds. Measured free space
stays at or above 11,288,477,696 bytes, above the original eight-GiB floor.
Both complete archives and owned cleanup independently verify. No failed archive
is removed or relabeled. Capacity for the separate x64 guest remains pending.

## D541: minimum-runtime initializer ownership control cannot establish its child identity

Found 2026-10-31 after corrected dependency acquisition in
`.local/linux-minimum-gui-complete-fetch-20261031/`. The original offline credential
helper compiles, and minimum-runtime library, package-integrity and privacy checks
pass. The initializer refusal controls then fail to establish their owned child's
identity, before the packaged GUI scenario starts. Release mode does not run.
The initial child output is not retained by this existing control.

The original initializer matcher requires `ps`; later lifecycle checks also use
`pgrep`. The minimal environment's installer does not explicitly request their
package. This is a prerequisite candidate, not an established application cause.
The fresh process-tool scope observes availability before and after installing the
required utilities, preserves the exact original ownership implementation, and
retains bounded child output. Both original GUI modes, complete cleanup and final
independent review remain required. Do not weaken process identity checks or treat
the existing failure as a passing runtime result.

Resolved for the initial identity refusal by the fresh process-tool scope. It
observes `ps`, `pgrep` and `pkill` absent before installing `procps-ng` 3.3.17 and
present afterward. The unchanged control then establishes its owned initializer
and passes its parent, inode, invalid-identifier and process-group checks. A later
impostor-argument precondition fails separately as D542. Complete archives,
unchanged inputs, native cleanup and container/idle absence independently verify.
No GUI pass or application correction is claimed.

## D539: target-specific fetching does not satisfy the original offline native build

Found 2026-10-31 in the fresh minimum-GUI compiler diagnostic. The target-filtered
locked fetch succeeds, but the unchanged offline native credential build panics
while requesting `core-foundation` 0.10.1, which the filtered fetch did not acquire.
The explicit build log establishes this failure; neither GUI mode starts.
The prior exception-only scope remains failed, and no application defect is inferred.

Both scopes and their complete archives remain preserved. A fresh scope restores
the original complete locked fetch and retains the exact offline build arguments,
its explicit diagnostic output, all GUI assertions and original time limits. The
separately verified minimal JavaScript dependency recovery remains applicable.
Corrected compilation and actual GUI execution are still required.

Resolved for dependency acquisition by the fresh complete-fetch scope. The original
complete locked fetch and exact offline credential build pass; compilation finishes
in 28.90 seconds. Runtime-library, package-integrity and privacy checks also pass.
The following initializer-identity failure is recorded separately as D541. Both
prior failed scopes remain unchanged, and no GUI acceptance is inferred.

## D540: diagnostic review expects the wrapper exit code from a direct compiler command

Found 2026-10-31 while reviewing the failed minimum-GUI compiler diagnostic. The
first review expects exit 1, matching the earlier Python wrapper failure. The new
scope invokes Cargo directly and records its actual exit 101. The review rejects
the mismatch; its original script and failed log remain preserved.

Resolved by requiring the actual direct-command exit 101 while retaining every
archive, source-input, native-collection, container and idle-cleanup check. The
corrected independent review passes. This resolves the review mismatch only;
D539 and minimum-GUI acceptance retain their separate requirements.

## D538: minimum-GUI credential probe fails before compilation diagnostics are retained

Found 2026-10-31 in `.local/linux-minimum-gui-targeted-fetch-20261031/`. The
reviewed dependency recovery, exact SQL comparison, target-specific locked Cargo
fetch, network isolation and minimum-runtime library checks pass. The debug
lifecycle then exits before creating its application fixture because the native
credential helper's offline build returns 101. Its captured compiler output is
not included in the propagated exception. No GUI mode passes, and the cause is
not yet established.

The original failure remains preserved. Full archive readback, unchanged inputs,
retained native-scope collection, container absence and idle-assertion release
pass. The fresh compiler diagnostic records the exact original build output under its
original timeout. It reproduces exit 101 and identifies the unfetched dependency
recorded in D539. Its complete archives, unchanged inputs and container/idle cleanup
independently verify. Resolved for diagnostic availability; the original GUI failure
remains failed and D539 owns the acquisition correction.

## D537: dependency archive retains original PAX path metadata after relocation

Found 2026-10-31 while preparing the minimum-GUI dependency recovery. Renaming
an archive member leaves its original PAX `path` field intact. Readback rejects
the first affected long path before any dependency is installed or container
starts. The original archive and producer remain in
`.local/linux-minimum-gui-targeted-fetch-20261031/`.

Resolved by removing only the obsolete PAX path override when constructing the
relocated archive. All 870 entries then match their independently verified source
bytes and metadata. The isolated SQL generator with the retained locked dependency
produces exactly the same output as the complete dependency installation. The
subsequent actual Linux dependency recovery and SQL comparison also pass. This
establishes dependency preparation only; GUI acceptance remains pending.

## D536: progress control references an incorrect sequence filename

Found 2026-10-31 in the fresh Windows progress preparation. Thirteen portable
controls pass, but the separate workflow-preservation check refers to a nonexistent
sequence filename and fails with a missing-file error. The original failed log
is retained in `.local/windows-native-progress-runtime-20261031/`; no host starts.

Resolved by checking the actual `run-runtime-sequence.py` entry, including its
unchanged time limits and the additional ended predecessor. The binding control
and all thirteen portable progress controls pass. The complete twenty-six-script
preparation replay also passes. Actual Windows progress and packaged-runtime
execution remain required; this correction does not resolve D534.

## D535: independent cleanup review expects unrelated cloud resources to be absent

Found 2026-10-30 while independently reviewing D534. The first review requires
all raw complete-query lists to be empty. The instance and disk lists are empty,
but the shared account also contains unrelated firewall, subnet and network rows.
The original exact-token guards already establish absence of every owned resource.
The review fails; its original script and log remain preserved. No resource is
created, deleted or otherwise changed by this review.

Resolved by replaying the existing complete-query semantic guard against each
retained raw response and the exact workload token, then verifying its scoped
empty result. All five guards pass, as do four-file diagnostic readback, unchanged
174/671 inputs and actual idle-assertion absence. This establishes failed-workflow
cleanup only; it does not supply missing native-suite or packaged-runtime evidence.

## D532: the verifier mistakes a zero Ninja record time for an absent glob stamp

Found 2026-10-30 in
`.local/linux-minimum-webkit-admitted-glob-arm64-20261030/`. All twenty recovery
build commands finish, then the next verifier asserts that the CMake glob stamp
is absent. The actual archive contains a normal 77-byte `cmake.verify_globs` file;
Ninja's zero recorded time does not establish filesystem absence. The full repeated
build, installation and runtime checks do not start in this scope.

Independent review verifies all 66,537 archive entries, original compiler settings,
all prior source/prefix evidence, the complete external cache recovery set and
owned cleanup. The 416,843,112-byte archive remains preserved. A fresh glob-stamp
scope tests the actual verifier startup against this archived filesystem state,
reproduces the original failure and refuses missing/redirected glob files or an
unexpected forwarding output. It also verifies the actual successful history
transition and all 85 forwarding headers before launch. Actual corrected completion
remains required; no prior failed scope is revived.

Resolved on 2026-10-30 by the fresh glob-stamp scope's actual complete build,
full repetition, installation and thirty-eight library loads. Independent review
verifies 70,772 archive entries, original compiler settings, all 85 forwarding
headers, unchanged source/products, the complete cache recovery set and owned
cleanup. The exact generator and normal glob-history transition are accepted;
zero compiler/linker commands remain. The earlier failed scope and its original
finding remain preserved. Minimum-runtime GUI acceptance remains separate.

## D527: the completion history guard rejects normal CMake glob verification

Found 2026-10-30 in
`.local/linux-minimum-webkit-forwarding-completion-arm64-20261030/`. All twenty
recovery build steps complete. The full repeated build runs only normal glob
verification and the original forwarding-header generator, and its complete
source/prefix/product inventory remains unchanged. The final history guard
nonetheless rejects the updated `cmake.verify_globs` record because its allowlist
contains only forwarding-header records. Installation and runtime checks do not run.

Independent review verifies all 66,550 archived entries, all ten immutable cached
headers, original configuration/compiler commands, prior source/prefix evidence,
and actual container/idle-assertion absence. The fresh correction binds the exact
glob rule, edge, output path, missing-stamp state and unchanged command hash, while
retaining all other history and byte comparisons. Twenty-five refusal controls
pass, including the original failure. Actual corrected completion remains pending;
the next scope's separate D528 admission failure supplies no build result.

Resolved on 2026-10-30 by the fresh glob-stamp scope's actual complete build,
full repetition, installation and thirty-eight library loads. Independent review
verifies 70,772 archive entries, original compiler settings, all 85 forwarding
headers, unchanged source/products, the complete cache recovery set and owned
cleanup. The exact generator and normal glob-history transition are accepted;
zero compiler/linker commands remain. The earlier failed scope and its original
finding remain preserved. Minimum-runtime GUI acceptance remains separate.

## D523: completed WebKit build fails a zero-command dry-run assumption

Found 2026-10-30 in
`.local/linux-minimum-webkit-nine-header-resume-arm64-20261029/`. All 462 actual
build steps complete, including the WebKit library, helper processes, WebDriver
and MiniBrowser. The next `final-cache-review` fails because its dry-run check
requires zero commands. Ninja lists exactly one forwarding-header generation
command. No compiler or linker command remains in that observation.

The workflow remains failed. Installation and runtime loading have not run.
Independent review verifies all 66,519 archive entries, unchanged source and
compiler settings, the actual build graph and successful output history. Owned
container absence and idle-assertion release pass. The exact archived generator
preserves all 85 headers across two local repetitions, including timestamps;
changed and missing header controls restore the expected bytes. Its original
rule creates no output stamp. Preserve the original failed verifier and require
complete build, installation and runtime evidence in a fresh bounded scope.

Resolved on 2026-10-30 by the fresh glob-stamp scope's actual complete build,
full repetition, installation and thirty-eight library loads. Independent review
verifies 70,772 archive entries, original compiler settings, all 85 forwarding
headers, unchanged source/products, the complete cache recovery set and owned
cleanup. The exact generator and normal glob-history transition are accepted;
zero compiler/linker commands remain. The earlier failed scope and its original
finding remain preserved. Minimum-runtime GUI acceptance remains separate.

## D531: runtime preparation still expects the previous build-scope path

Found 2026-10-30 after finalizing the runtime inputs. The draft-review control still
requires the old build-directory literal, although finalization correctly requires
the successful remaining-variant scope and the original three artifact identities.
The control raises before runtime admission; its failed log and original script
are preserved. No runtime resource is created by that failed check.

Resolved by checking both exact scope roles, the four-plus-one combined result,
the original failed scope's unchanged failure status, all thirteen native methods,
all six packaged cases and zero compiled-source delta. The corrected review and
all twenty-one preparation groups pass. Diagnostic transfer and bounded-collection
controls also pass with the finalized artifact/source bindings.

## D529: an interrupted validation receipt retains its running status

Found 2026-10-30 while stopping the unadmitted Linux glob-completion scope
recorded in D528. `KeyboardInterrupt` bypasses the controller's `Exception`
handler. Its `finally` block verifies collection, removes its owned container
and releases its idle assertion, but the original receipt still says `running`.
The process actually exits 130. Preserve that contradictory original receipt.

Independent review records an interrupted failure, one verified archive entry,
no recovery or build execution, and actual container/idle-assertion absence.
A future controller must record interruption as failed before cleanup while
preserving the original exception and exit. No ended scope may be revived.

Resolved in the fresh admitted-glob controller on 2026-10-30. The handler catches
`BaseException`, records the original type and failed status, retains its traceback,
and reraises the same exception after guarded collection and cleanup. Three controls
exercise assertion failure, interruption and explicit exit. The subsequent actual
verifier failure records `failed` and preserves its original exception; independent
archive, container and idle-assertion checks pass. The original exit-130 scope and
its stale receipt remain unchanged.

## D528: a shell continues after the stricter capacity admission fails

Found 2026-10-30 while launching
`.local/linux-minimum-webkit-glob-completion-arm64-20261030/`. The measured-growth
check refuses an estimated 8,395,382,784 bytes remaining, below the unchanged
eight-GiB execution floor. The shell nevertheless starts the following controller
because the separate commands are not chained to successful admission. The
controller only repeats its twelve-GiB initial floor and creates a test container.

The exact controller is interrupted during dependency setup, before recovery,
compilation or installation. Its archive and owned cleanup independently verify.
The original failure and interruption are retained. Require the reviewed input
manifest and measured-growth admission inside the controller before creating any
resource; use a checked invocation rather than an unchecked subsequent shell line.
The stricter capacity estimate, floor and all remaining acceptance checks remain
requirements for a fresh scope. D529 records its separate stale status defect.

Resolved by enforcing the complete reviewed-input manifest and measured-growth
reserve inside the resource-owning controller before any Docker command. Eight
controls reproduce the original refusal and reject missing, changed or redirected
inputs. Subsequent insufficient-capacity observations create no controller or
container. Fresh admitted execution retains the original floor and both reserves;
its separate verifier failure and cleanup are recorded under D532. No unchecked
subsequent shell command can bypass this in-controller admission.

## D526: five-variant Windows sequence exhausts its task-admission reserve

Found 2026-10-30 in `.local/windows-build-map-collection-20261029/`. The twenty
location methods and four package variants pass and collect successfully. Before
ordinary release starts, the existing guard refuses its 900-second task plus
420-second cleanup reserve within the unchanged seventy-five-minute workload.
The sequence exits one and interrupts its owned controller for guarded cleanup.
No sixth attempt or typed completion is published. Preserve the failed workflow.

Independent review verifies all 2,880 files in the four artifacts, all 671 source
inputs, complete absence of all five cloud resource kinds and the released idle
assertion. A fresh remaining-variant scope is prepared in
`.local/windows-release-completion-20261030/`. It binds 222 prior evidence files,
retains the four exact artifacts, repeats the complete twenty-method location
suite and requires ordinary release, native absence, typed completion and fresh
cloud absence. Fourteen refusal controls reject incomplete or changed evidence,
source mismatches and relabeling of the failed scope. The original deadline and
reserve remain unchanged. Actual continuation and all five required variants
remain pending; no previous scope is revived.

Resolved for the required build evidence on 2026-10-30. The fresh bounded scope
passes all 200 predecessor queries, ninety-nine native policies, twenty location
methods, ordinary release, native absence, typed completion and independent cloud
absence. Ordinary release takes 940.454 seconds under the existing per-task
1,500-second ceiling. Its 720 files combine with the four prior exact artifacts;
all five variants share the same 671-input source map. All 103 private launch
inputs remain unchanged and the idle assertion is released. The previous failed
scope remains failed, and the thirteen-method/six-case runtime gate is separate.

## D530: fresh preparation omits the original CMake cache text input

Found 2026-10-30 in the unlaunched admitted-glob draft. Copying the preparation
script's script/JSON inventory omits `original-CMakeCache.txt`; the configuration
control raises `FileNotFoundError`. The following control successes do not make
that batch successful. Preserve `initial-configuration-control-failure.json`.

Resolved by restoring the exact previously bound cache bytes and running the
configuration control separately with a checked exit. All ten configuration
refusal cases pass. Final input review must include the text file as well as
scripts and JSON records; runtime execution remains pending.

## D520: build collection incorrectly requires an ordinary runtime matrix

Found 2026-10-29 in `.local/windows-predecessor-login-ready-20261029/`. The complete
twenty-method location task exits zero, then collection asserts that
`ordinary-packaged-matrix.json` exists. This build-only scope has no such matrix.
No package build begins. The workflow remains failed with its original attempt
receipt, exception and source bindings preserved.

The primary failure collector retains fifteen verified diagnostic files, including
the successful native receipt and location cleanup. Independent complete queries
verify all five cloud resource kinds absent, all 671 implementation inputs unchanged
and the temporary idle assertion released. The passing native task does not convert
this failed workflow into a complete build result.

Fresh `.local/windows-build-map-collection-20261029/` binds build collection to the
exact source map already transferred before execution. It retains remote source,
target, operation-receipt, size and deadline checks. Eight focused controls reproduce
the original failure, accept valid build collection without a runtime matrix and
refuse changed, missing, redirected or malformed maps. All nine prior preparation
groups also pass. Actual corrected collection, all five package variants and final
cleanup remain required.

Resolved for collection on 2026-10-30. The fresh corrected scope successfully
collects the twenty-method location result and four package results. Independent
review verifies all 2,880 archived package files and the exact 671 source inputs,
with all five cloud resource kinds absent and the idle assertion released. D526
retains the later time-reserve refusal before ordinary release; the failed workflow
remains failed and does not satisfy complete five-variant acceptance.

## D525: progress observation treats query receipts as resource arrays

Found and corrected on 2026-10-30 during an independent progress read for the
corrected Windows build. The first observation incorrectly compares each query
receipt to an empty resource array. The receipt instead records query exit,
guard exit and diagnostic completeness; the guarded query owns resource parsing.
The first assertion failure is retained in
`.local/windows-build-map-collection-20261029/progress-observer-first-failure.json`.

The corrected observation verifies the exact receipt schema and both successful
exit codes with empty diagnostics. It confirms 162 completed queries at that
observation. The remaining queries are still required. Neither observation changes
the admission guard, replays a cloud operation or supplies premature host approval.

## D521: supplemental review assumes a nonexistent location-receipt status field

Found 2026-10-29 during independent review of the failed Windows build workflow.
The first review requires a `status` field that the established location receipt
does not emit. It raises `KeyError` before writing a review or performing fresh
cloud observations. Its failure receipt remains in
`.local/windows-predecessor-login-ready-20261029/independent-review-first-failure.json`.

Resolved by reviewing the existing exact test-count and cleanup schema. The
corrected review verifies twenty expected and executed methods with zero failures,
errors, skips, expected failures or unexpected successes, all location cleanup,
fifteen collected files and unchanged source. Five fresh complete cloud queries
and the released idle assertion also verify. The underlying D520 workflow remains
failed; no package result is inferred.

## D518: archive verification treats runtime configuration as an OCI descriptor

Found 2026-10-29 while verifying the two proposed image backups in
`.local/docker-additional-image-backups-20261029T232646Z/`. The first visitor
follows a configuration object's runtime `config` field as though it were an
image descriptor and raises `KeyError` for a missing digest. Its original script
and failure receipt remain preserved. Neither image is removed.

Resolved by traversing only explicit OCI/Docker manifest and index media types.
Every archived blob, descriptor size, image identity, uncompressed layer and
configuration independently verifies. Both archives also pass actual Docker
loading with the original identities, configurations and layers unchanged.
Both images were subsequently removed under explicit developer approval. The
verified archives remain, and every other image, container and volume is unchanged.

## D509: cached-account access review trusts an exit-zero partial listing

Found 2026-10-29 during fresh Windows package preparation. The configured account
reports reauthentication required. An alternative cached account has a working
token, but the preliminary access check treats an exit-zero instance listing as
project access without checking its diagnostic stream. The mandatory complete-list
guard then rejects the permission warning accompanying the empty result. Neither
preflight creates a controller or cloud host. Both source maps and released idle
assertions independently verify; the original mistaken assessment remains retained.

Evidence is in `.local/windows-predecessor-packages-20261029/` and
`.local/windows-predecessor-build-20261029/`. The supplemental assessment correctly
records that no cached account supplies both usable authentication and required
complete listing permission. A fresh login for the authorized migration account
is requested while independent Linux work continues. Future account qualification
must use the same complete-list guard, including exit status, diagnostics and
pagination, before claiming project access. Do not reuse either failed scope or
skip the thirty-eight-predecessor, 190-query requirement.

Resolved for renewed access on 2026-10-29. The configured migration account
passes the existing complete-list guard, then all 190 complete predecessor
queries pass before the fresh Windows controller starts. Neither failed scope
is reused, and no cached alternative account overrides the configured selection.
Evidence is in `.local/migration-resume-preflight-20261029T232420Z/` and
`.local/windows-predecessor-login-ready-20261029/`. Original failures remain
preserved; runtime acceptance does not follow from renewed authentication.

## D517: image ancestry review repeats uniform metadata assumptions

Found 2026-10-29 during the read-only refresh of the two-image capacity proposal.
One attempt requires `RootFS.Layers`; the next requires `RootFS.Type`. Both fail
on metadata records that do not describe a runnable filesystem, repeating D494's
previously identified class. The failed observations remain in
`.local/docker-additional-two-image-review-20261029/`; neither changes any image,
container or volume.

Resolved for read-only review by distinguishing explicit OCI index descriptors
from runnable layer chains, while still requiring complete layers for each proposed
target. Both exact images remain present with no container references or retained
runnable descendants. Any later removal must recheck identities and references,
use neither force nor parent pruning, and honor Docker's remaining reference checks.
Removal still needs approval. Separate recoverable image archives have not yet
been verified; do not confuse image-store sizes or validation archives with backups.

## D516: recovery transition assumes an unchanged cache and only relative outputs

Found 2026-10-29 while preparing recovery from the latest capacity-stopped build.
The first draft expects seventeen separately handled cache entries, but the archive
has eighteen because NetworkProcess now has a successfully compiled regular output.
Construction fails; subsequent isolated subset checks do not qualify its incomplete
transition. No runtime starts. Preserve
`.local/linux-minimum-webkit-capacity-resume-arm64-20261029/` as failed preparation.

A fresh draft then assumes every new Ninja output is a relative materialized path.
Its guard refuses absolute aliases and two zero-timestamp records for an intentionally
unmaterialized forwarding-header marker. This second refusal remains in
`.local/linux-minimum-webkit-nine-header-resume-arm64-20261029/`.

Resolved for preparation after exact path normalization, explicit zero-timestamp
classification and a completed-header cache derived from successful build records.
The final review binds all 62,386 ordinary workspace entries, nine completed headers,
all fifty-five new output records and forty-six distinct materialized output paths.
The original interrupted header and both complete failed archives remain unchanged.
Three output-path refusal controls, five header-plan controls and all existing
recovery/configuration controls pass. Actual resumed execution still requires its
unchanged capacity admission and complete build/cleanup evidence.

## D513: retained-file sharing uses an unavailable metadata API

Found 2026-10-29 in `.local/disk-clone-preservation-20261029/`. The first
copy-on-write sharing controller calls a Python extended-attribute API unavailable
on the host platform. It fails before modifying any original file. The script,
failed receipt and complete exception remain retained.

Resolved in `.local/disk-clone-native-metadata-20261029/` using the native metadata
reader and exact attribute comparison. Independent review verifies all 124 files
in thirty-one duplicate groups: every logical hash, mode, owner, timestamp and
non-compression attribute remains unchanged. Ninety-three copies now share storage
blocks while retaining distinct inodes and independent write behavior. Every path
and failed artifact remains available. No Docker image or volume is removed.

## D512: continuation preparation omits its original cache fixture

Found 2026-10-29 while checking
`.local/linux-minimum-webkit-graph-review-arm64-20261029/`. The copied configuration
control lacks `original-CMakeCache.txt`, so it raises `FileNotFoundError` before any
controller starts. The failed preparation receipt and exact check script remain.

Resolved by supplying the byte-identical original fixture and binding every input
in the final preparation review. All ten configuration refusal controls, twenty
ownership/recovery refusal controls, actual tar permission round trip and nine
compressed header checks pass. This establishes preparation, not completed build
or GUI execution.

## D511: Ninja control setup omits tooling and prior build history

Found 2026-10-29 during isolated build-graph review. The retained toolbox lacks
Ninja. A fresh package installation exits 137 under its 512-MiB bound; missing
memory telemetry prevents assigning that exit to a confirmed cause. A separate
one-GiB scope installs Ninja but fails the synthetic retained-header assertion.
That fixture had never recorded a successful header compilation, so Ninja has no
matching command history. Its cgroup records no memory-pressure events. All three
original failures and container-absence evidence remain retained.

Resolved in `.local/linux-ninja-recorded-manifest-controls-20261029/`. The fixture
first establishes actual Ninja build history, then independently checks pending
compilation, changed and missing header inputs, and real original-manifest
regeneration. The diagnostic manifest is byte-identical to the original graph.
All checks pass under Ninja 1.10.2 and the container is independently absent.
Product compilation still uses its original manifest and regeneration rules;
actual WebKit cache use remains required under D506.

## D510: a new upstream citation lacks repository-account hygiene review

Found 2026-10-29 while verifying the regeneration documentation. Formatting and
diff checks pass, but repository hygiene rejects the newly introduced GitHub
repository URL. The failed check and original document bytes remain retained in
`.local/linux-minimum-webkit-reviewed-regeneration-arm64-20261029/`; no commit
follows that failure.

Resolved by citing and verifying the same module at its official upstream host,
pinned to the actually installed CMake 3.22.2 source. The internal scratch-result
assignment is verified from those exact bytes. No privacy rule, account exception
or detection pattern is weakened. Both documentation gates must pass before the
next local commit.

## D508: compression candidate discovery includes paths outside its declared scope

Found 2026-10-29 in `.local/disk-compression-large-artifacts-20261029/`. Discovery
includes repository build outputs, while the first executor admits only private
validation paths. It compresses thirteen exact private artifacts, then refuses
the first out-of-scope candidate before modifying it. The aggregate remains failed;
all thirteen changed files independently retain their logical hashes, sizes and
metadata, and the refused paths remain unchanged.

The fresh `.local/disk-compression-repository-artifacts-20261029/` explicitly binds
owned regular artifacts within the repository, retaining no-link, hash, metadata,
capacity and atomic-replacement checks. All 139 selected artifacts verify; 118 use less allocated storage. Independent
logical readback passes. No evidence path or logical content is removed,
and no Docker image or volume is deleted. Further metadata compression retains its
own manifest and verification; allocated-byte reductions do not imply equal host
free-space gains where earlier copies share storage.

## D507: build preparation invokes a runtime-only orchestration control

Found 2026-10-29 while preparing fresh Windows packages. Eight applicable control
scripts pass, then a copied runtime-retry control attempts to open the absent
`run-runtime-sequence.py`. The build scope uses `run-sequence.py` and has no
automatic operation replay. Its original failed control and log remain preserved
in `.local/windows-predecessor-packages-20261029/`.

Resolved by checking the actual build orchestration: successful invocation, failed
exit, transport exit and timeout each invoke the operation once. Failures propagate
into guarded cleanup; cloud absence precedes freeze closure. Existing transfer,
source, publication, operation and nested-collection controls remain intact.
The collector additionally covers the fresh package scope's native build streams.
No runtime assertion or retry policy is removed; actual Windows builds remain
pending independently.

## D503: large compiler-cache preparation does not establish compression

Found 2026-10-29 in
`.local/linux-minimum-webkit-compressed-pch-arm64-20261029/`. The first
744,541,031-byte header copy retains its logical bytes and metadata, but `ditto`
does not set the compressed flag or reduce allocation. The explicit guard fails;
no build is admitted from that preparation. Its original recipe, failed receipt,
log and destination remain preserved. A newly extracted duplicate is removed
only after verifying the retained destination has the exact archive hash.

A fresh scope uses the checksum-verified standalone compression utility on new
copies. All nine logical hashes, sizes and timestamps match; compression flags
and lower allocation verify independently. The utility is private validation
infrastructure, not an application dependency. Actual read-only container access
and unchanged compiler-cache use remain pending before resolving this finding.

The later actual recovery verifies all nine compressed files through exact read-only mounts, preserving every logical hash and timestamp. This resolves the compression-preparation scope; compilation remains pending under D506.

## D504: resumed workspace evidence collides with a new root-owned report

Found 2026-10-29 in `.local/linux-minimum-webkit-pch-cache-arm64-20261029/`.
All recovery input hashes verify, but extraction reaches the root-owned new
`perl-core-environment-packages.txt`, whose name also exists in the saved workspace.
The ordinary user correctly refuses replacement. Compilation never starts.
The original recipe, streams, failed result and complete partial workspace remain
preserved; the later supplemental archive and cleanup review pass.

Fresh `.local/linux-minimum-webkit-pch-recovery-arm64-20261029/` assigns a distinct
name to new environment evidence and checks all non-directory destinations for
collisions before any extraction. Actual file and symlink collision controls
preserve the existing bytes; complete resumed execution remains required.

Resolved by actual complete recovery of all 62,321 original non-header entries with no collision or overwrite, followed by independent complete archive verification. The later configuration refusal remains separately preserved under D506.

## D505: archive review compares stat file-type bits with serialized permissions

Found 2026-10-29 in the D504 scope. The collector preserves all stopped-container
workspace entries and nine cache files, then compares `gettarinfo`'s full stat
mode against the permission bits serialized by tar. Its explicit assertion fails,
and the owned container remains stopped for evidence recovery. The original
failed collection receipt and archive remain unchanged.

Independent streaming readback verifies every archive hash and metadata field
against the stopped container and exact cache. Supplemental cleanup then removes
only that verified container and confirms its absence and released idle assertion.
The fresh collector compares serialized permission bits and retains full exception
traces. An actual tar round trip proves the representation difference and corrected
comparison. Corrected full-workflow collection is still pending.

Resolved by the next complete workflow collection and independent verification of all 62,347 archive entries, followed by exact container and idle-assertion absence. The original failed collector receipt remains unchanged.

## D501: the server probe's reduced feature set leaves a non-repeating loop

Found 2026-10-29 while cross-checking the predecessor-record correction with
and without `local-baseline`. The first feature set passes; the reduced Windows
server-probe build fails warning-denying Clippy because every available command
exits its loop. The optional initialization command was the only repeating case.
The failed aggregate and exact compiler output remain in
`.local/windows-predecessor-record-review-20261029/`.

Resolved after the new required predecessor-observation fixture command supports
repeated reads in both feature sets. It reports a fingerprint once and then an
empty observation, allowing the native fixture to verify consumption. Both MSVC
and GNU Windows targets pass warning-denying checks for all binaries with and
without `local-baseline`; no warning is suppressed. All ninety-nine policy tests,
twenty-two-file four-metric coverage and rejection controls, supervisor controls,
native-result controls and the complete source gate pass. Actual execution of the
new thirteenth native supervisor method remains required under D499.

## D500: independent Windows review rejects the command runner's exact banner

Found 2026-10-29 after the corrected Windows workflow and all cleanup finish
successfully. The extra independent review assumes the cloud-absence guard's
stderr is empty. Each of the five guards instead contains only the same command
runner banner; all query and guard exit codes are zero, query diagnostics are
empty and all guarded results report absence. The first review script and failed
receipt remain in `.local/windows-startup-corrected-replay-20261029/`.

Resolved after a separate review accepts only that exact banner while continuing
to reject any other guard stderr, query diagnostics or unsuccessful exit. All
five guards, both complete archives, every terminal byte, all three controlled
lifecycles, native/account/cloud cleanup, all 671 inputs and released idle
assertion independently verify. Neither the original review failure nor the
preceding failed native workflow is relabeled as passing.

## D498: ARM toolchain preparation assumes the x64 installation layout

Found 2026-10-29 in `.local/linux-minimum-gui-preparation-20261029/`.
The private toolchain-copy preflight assumes the retained ARM image uses the
x64 image's versioned toolchain layout. Its exact path assertion fails before
copying an archive or executing the application. The original controller,
empty output streams, failed receipt and verified container absence remain
preserved under `toolbox/`.

Resolved after a separate read-only inspection identifies the verified standalone
Rust 1.91.1 installation. The fresh preparation checks the observed layout and
copies only its Rust components and Bun 1.3.13. All seventy-six archive entries,
metadata and hashes verify independently; the failed, discovery and successful
containers are absent. No application source changes or GUI acceptance follow
from this toolchain preparation.

The subsequent reader copy also assumes an unavailable prefix and fails before
application execution. Its first receipt incorrectly retains `running`, and its
stderr was not retained; the supplemental failure review records both limitations
without replacing the original receipt. Fresh read-only discovery verifies the
actual reader location and container absence. That older reader is preserved as
inspection evidence only. The minimum-GUI preparation instead fetches the existing
pinned 0.19.2 release and verifies its original archive checksum; actual minimum
runtime execution is still required. No production tool pin changes.

## D497: two upstream evidence URLs lack their required exact hygiene reviews

Found 2026-10-29 when the current source gate rejects two previously documented
upstream organization links, for AppImage issue 965 and the pinned HIDAPI release.
Classification, boundaries and localization pass; hygiene reports two account-URL
findings, so the aggregate fails. The original source-gate log is retained in
`.local/windows-startup-correction-20261029/`. Neither link identifies the
developer-authorized GitHub account.

The exact upstream sources have been reviewed. Two path-and-line-bound exceptions
are being verified without changing any detection rule or admitting developer
identity. The Windows and Linux worktrees retain separate policy drafts; corrected
source gates and complete exception rejection controls are required before this
finding can resolve. No failed aggregate is relabeled as passing.

Resolved after both complete source gates pass with the two exact path-and-line
exceptions. Each worktree passes twelve controls covering exact acceptance,
other-path and changed-line refusal, substituted account URLs, duplicate reviews
and stale reviews. No detection rule changes. Linux's four unrelated packaging
exceptions remain separate draft work. All 675 other Linux source inputs match;
the prepared guest retains its earlier complete 676-input snapshot, including its
original metadata. Original failed source-gate evidence remains preserved.

## D495: corrected replay preparation retains prior-scope payload locations

Found 2026-10-29 before any host admission in
`.local/windows-startup-corrected-replay-20261029/`. The private preparation
compares a relative payload parent with an absolute scope, leaving seventeen
inputs pointed at the completed predecessor. The existing exact source-map
transfer control refuses the mismatch. The failed manifest, preparation source,
control log and execution receipt remain under `first-preparation-failure/`.
No cloud resource starts and no prior evidence changes.

Resolved after repository-root normalization rebinds exactly those seventeen
private inputs while retaining the three independently verified baseline archives.
All twenty payloads retain exact digest checks and the source-map control passes;
all twenty-four preparation control scripts pass, including seventeen transfer
controls and the original omitted-manifest rejection. This is preparation proof,
not corrected native execution or package acceptance.

## D478: Windows failure collection omits nested diagnostic preparation logs

Found by source review on 2026-10-29 during
`.local/windows-packaged-trace-inputs-20261029/`. The generic pre-readiness failure
collector reads root command logs but omits the traced source copy's nested logs
and diagnostic preparation directory. The complete ordinary-runtime collector
covers these paths only after its ownership context exists. A guarded read-only
observer now retains changing nested logs with per-file hashes and bounded
snapshots; these observations are not a complete terminal archive or acceptance
proof. Active transferred inputs remain unchanged. A fresh workflow must include
tested bounded failure collection for these paths before relying on it for a
complete diagnostic failure handoff.

Seven focused local controls pass for original/nested paths, file and byte bounds,
empty inputs and redirected-path refusals. A fresh guarded read-only Windows
collection preserves its first IAP 4010 transport failure, then succeeds after
network restoration: fourteen files, 424,126 bytes and all per-file digests verify,
with all 671 source inputs unchanged. This proves the collector on the actual host;
primary failure-path integration remains pending for the next fresh workflow.
The fresh controlled-timing scope now integrates this collector and preserves the
Application event stream. Ten additional integration/receipt controls and all
seven collector controls pass; actual primary-path execution remains pending.

Resolved after actual primary failure-path execution in
`.local/windows-startup-transition-20261029/`. All fifteen files, 424,514 bytes,
the nested preparation logs and Application events pass independent hash review;
all 671 source inputs remain unchanged at closure. The complete failed runtime
archives and native/account/cloud cleanup also verify. This resolves collection
coverage only; D487 and the failed runtime matrix retain their distinct outcomes.

## D494: capacity discovery assumes unavailable APIs and uniform receipt schemas

Found 2026-10-29 during read-only capacity investigation. The private discovery
first assumes this host's Python exposes `os.listxattr`, then assumes every
historical receipt is an object. A follow-up failure recorder omits its JSON
import. The separate image review also assumes every image metadata record has
filesystem layers, including non-runnable records. These attempts fail without
removing an image or changing retained evidence. Private failure records remain
under `.local/capacity-duplicate-evidence-review-20261029/` and
`.local/docker-additional-two-image-review-20261029/`.

Resolved for discovery after native no-follow attribute inspection, explicit
object receipt selection and optional image-layer handling complete successfully.
Subsequent copy-on-write controls verify independent writes and matching metadata;
508 retained files keep every original logical hash and path. Transparent
filesystem compression preserves all 71 reviewed archive hashes, with 64 archives
compressed. Independent readback passes. Measured host capacity does not establish
substantial recovery, so admission limits remain unchanged. The separate exact
two-image proposal remains subject to developer approval; no removal is inferred.

## D492: documentation review compares repository source against the transferred diagnostic map

Found 2026-10-29 in the private documentation verification scope. The check uses
Windows diagnostic transfer hashes, which deliberately replace the native probe
entry, to verify the original repository files. It reports source drift for that
entry even though the completed workflow binds the original and transferred maps
separately. The failed verifier and receipt are preserved; no commit follows it.
Use the completed scope's original repository map and verify its recorded digest
before comparing all 671 inputs. Keep the separate diagnostic map unchanged.

Resolved 2026-10-29 by independently verifying the original map digest and all
671 repository inputs, alongside all 676 Linux inputs and both complete document
checks. The failed transfer-map comparison remains preserved. Commits require
a fresh successful receipt and exact content hashes in a separate invocation.

## D479: production preparation selects the ARM tool directory for x64 tools

Found 2026-10-29 in `.local/linux-production-x64-preparation-20261029/`.
The corrected-library image builds successfully, then preparation fails because
its x64 tool lookup uses the older ARM preparation directory. No production
controller or package runs. The failed preparation and completed owned image are
preserved. Fresh `.local/linux-production-x64-tool-paths-20261029/` recovers that
image after validating its base layers and library binding, and requires every
configured x64 tool's exact size and digest from its actual retained directory.
The production controllers must use that same verified directory.

Resolved 2026-10-29 by verified lookup, staging and actual production invocation
of all configured x64 tools from their correct retained directory. D488 separately
preserves the original tool execution-format failure. No complete AppImage pass
is inferred from corrected tool staging.

## D486: minimum WebKit configuration lacks two core Perl modules

Found 2026-10-29 in
`.local/linux-minimum-webkit-prerequisites-arm64-20261029/`. All eleven recovered
components and runtime checks pass. The bundled unifdef compiles and its three
behavior/refusal controls pass. WebKit configuration then fails because the
minimal distribution lacks `English` and `FindBin`; `JSON::PP` is already supplied.
The exact upstream required module list is retained. The failed configuration,
complete archive and container absence verify. Fresh
`.local/linux-minimum-webkit-perl-arm64-20261029/` supplies both distribution
packages and imports all three required modules before the unchanged default
configuration. No WebKit build or minimum GUI pass is claimed.

Resolved 2026-10-29 by actual imports of all three required modules and complete
WebKit configuration after the independently recorded Expat prerequisite.
The original failed configuration and its archive remain preserved.

## D489: default WebKit SVG support requires the Expat development package

Found 2026-10-29 in `.local/linux-minimum-webkit-perl-arm64-20261029/`.
All required Perl modules load and configuration finds the preserved dependency
closure, then Skia refuses missing Expat headers/library for its default OpenType
SVG support. The complete failed archive verifies and the container is absent.
Fresh `.local/linux-minimum-webkit-expat-build-arm64-20261029/` supplies Expat and
retains default SVG and all other product features. After configuration it builds
serially, installs and reviews the complete runtime on glibc 2.34 under unchanged
memory and disk guards. Actual compilation and minimum GUI proof remain pending.

Resolved 2026-10-29 by actual complete default WebKit configuration with Expat
supplied. The subsequent serial native build fails at step 2,441 on missing bigint
(D491); its complete archive and cleanup verify. The fresh continuation resumes
compiled state. Complete WebKit and minimum GUI proof remain pending.

## D490: copied diagnostic tools remain root-owned

Found 2026-10-29 in `.local/linux-x64-appimage-tool-diagnostic-20261029/`.
The first pinned tool hash matches, but the ordinary diagnostic account cannot set
executable mode on files copied into the container as root. No packaging tool
executes. The failed diagnostic archive verifies and its owned container is
absent. Fresh `.local/linux-x64-appimage-owned-tools-20261029/` assigns only the
owned tools directory to the ordinary account before the same hash/mode checks.
The production staging implementation already creates ordinary-owned copies and
is unchanged; this is a diagnostic setup defect.

Resolved 2026-10-29 by actual ordinary-account ownership, all four pinned tool
hashes and executable modes in the fresh diagnostic. The resulting original
linuxdeploy execution-format failure remains part of D488.

## D485: standalone unifdef compilation selects strict C99 instead of upstream GNU C99

Found 2026-10-29 in `.local/linux-minimum-vala-webkit-arm64-20261029/`.
Vala, libmanette and default bindings build/install, exact package-version queries
pass, and all dependency runtime checks pass on glibc 2.34. The subsequent bundled
unifdef compilation fails because strict `-std=c99` hides required POSIX function
prototypes. Upstream sets C standard 99 without disabling C extensions; the
standalone helper command did not preserve that behavior. No WebKit configuration
executes. The full failed archive verifies and its owned container is absent.

Fresh `.local/linux-minimum-webkit-prerequisites-arm64-20261029/` recovers all eleven
installed components by hash and uses GNU C99 for that unchanged bundled source.
It requires both conditional preprocessing branches and malformed-input refusal
before WebKit configuration. No feature, compiler diagnostic or runtime check is
disabled. Actual corrected configuration and minimum GUI proof remain pending.

Resolved 2026-10-29 by the actual bundled helper build and all three behavior/
refusal controls using upstream GNU C99 semantics. WebKit reaches configuration
and fails separately on missing Perl modules (D486); no complete WebKit or GUI
proof is inferred.

## D467: post-cleanup receipt reads fail despite successful cleanup execution

Found 2026-10-29 in `.local/windows-packaged-absence-reserve-20261029/`.
All six packaged cases and five actual file-user controls pass. The account-cleanup
operation exits zero, but both following read-only collection connections exit
255 with IAP error 4010, `destination read failed`. The original receipts and
transport errors remain preserved. Cleanup is not replayed.

A later separately guarded collection succeeds. Independent review verifies all
94 final archive files, complete account/profile/task cleanup and the original
cleanup operation's exact identity and exit zero. All 92 terminal files remain
unchanged. Cloud absence, source freeze closure and idle-assertion release pass.
The workflow still exits failed and never publishes typed completion. The precise
cause of the IAP destination-read failures is not established by the later success.

The fresh diagnostic draft separates cleanup execution from receipt retrieval.
It requires bounded positive account/network observations and then a source-bound
read-only collection that verifies the original remote operation. Invoked or
uncertain mutations are never replayed. Forty-four observation, thirteen deferred
collection and twenty sequencing controls pass locally; actual corrected Windows
workflow verification is running after approved capacity recovery. Do not relabel this failed
workflow or lower admission thresholds to obtain that proof.

Resolved 2026-10-29 by actual deferred cleanup receipt collection after positive
account/network observations in the traced diagnostic workflow. Cleanup executes
once, its exact operation identity and exit zero verify, both archives pass and
typed completion plus complete cloud absence finish successfully. The original
failed transport workflow remains failed and preserved.

## D482: documentation command commits after a verification subprocess fails

Found 2026-10-29 while recording migration evidence. A broad attribution regex
incorrectly flags the historical phrase describing values generated by a shared
ordering utility. The shell command then continues to its local commit despite
the Python verification exiting unsuccessfully. The commit is preserved without
rewriting history; this is a command sequencing defect, not evidence of prohibited
attribution in the documentation. Review the complete committed diff and rerun
privacy, permanent-ID, formatting and unchanged-input checks with an explicit
success barrier before any subsequent commit. Keep checks and mutations in
separate invocations so a failed check cannot fall through to a commit.

Resolved 2026-10-29 after independent complete documentation privacy, permanent
ID, formatting and diff review succeeds for both worktrees, with all 671/676
implementation inputs unchanged. The next commits verify exact document hashes
against that successful receipt and execute checked mutations only afterward.
The earlier commit and original failed check are preserved without history edits.

The same sequencing defect recurs on 2026-10-30 before documentation commit
`fe2364b`: an overly broad check flags an official dependency release link and
historical prose, then a later successful command masks its exit. The local commit
uses the required neutral identity and remains preserved. Complete privacy,
permanent-ID, formatting, diff and both source-map verification must pass again;
subsequent documentation commits must require an exact successful document-hash
receipt in the committing process. No identity or prohibited attribution finding
is established by this false-positive check. A subsequent complete-ID check also
mistakes three historical em-dash headings for missing IDs; their original entries
are intact. The corrected parser accepts both established heading forms while
requiring every permanent ID exactly once. The failed check remains preserved.

The complete documentation gate is repeated with both heading forms and an exact
535-ID inventory. Its committing process requires unchanged document hashes from
that successful receipt before staging, permits only those documents in the index,
and supplies neutral author/committer identities explicitly. All 671 Windows and
676 Linux implementation inputs remain bound to their original validation maps.

## D473: dependency version query uses incorrect upstream package names

Found by source inspection on 2026-10-29 while the isolated minimum-dependency
build is active. The verified upstream Makefile installs `hyphen.pc`, but the
private final version query names `hyphen-2`. The actual metadata query has not
yet run. Later inspection also finds `libmanette-0.2` where the actual upstream
export is `manette-0.2`. Both names are corrected only in a fresh scope; neither
failed query is described as executed. A guard refuses an attempted pre-upload correction because the script
has already transferred; the active workload remains unchanged.

Preserve the bound script and candidate record in
`.local/linux-minimum-dependencies-arm64-20261029/`. Review the actual aggregate
outcome and any completed component artifacts. If the final query fails, retain
that failure and review the existing libraries with the correct package name in
a fresh owned scope. Do not rebuild verified libraries merely to change metadata
inspection or claim that this static candidate is an executed test result.

Resolved 2026-10-29 by actual version queries using both upstream package names,
followed by complete dependency loading review in the Vala continuation. The
original static candidate and refused attempt to alter active inputs remain
preserved and are never described as executed query failures.

## D474: libmanette's default Vala bindings lack their build generator

Found 2026-10-29 in `.local/linux-minimum-dependencies-arm64-20261029/`.
The offline glibc 2.34 scope builds and installs ICU, libaom, libyuv, libavif,
Hyphen, Flite and libbacktrace. Libmanette configuration then stops because
`vapigen` is unavailable. Its default Vala bindings remain enabled. The actual
aggregate fails after 335.043 seconds; all source/build/prefix evidence verifies
and the owned container is absent. D473's later metadata query never executes.

Continue from the hash-verified installed outputs and original libmanette source
with the missing build prerequisite supplied. Preserve all default product
features and the failed configuration. Review the completed libraries and actual
metadata independently before claiming dependency readiness. No complete minimum
GUI or WebKit runtime proof exists.

Resolved 2026-10-29 after the maintained Vala generator builds and produces
libmanette default bindings successfully. The missing-generator failure and all
subsequent prerequisite failures remain preserved.

## D476: distribution HIDAPI lacks APIs required by current libmanette

Found 2026-10-29 in
`.local/linux-minimum-webkit-owned-recovery-arm64-20261029/`. Ordinary-account
recovery passes and libmanette configures with its default Vala bindings, then
compilation fails against HIDAPI 0.10.1: required device-information and bus-type
APIs are absent. The aggregate remains failed; all evidence is archived and its
owned container is absent. WebKit configuration and the final version query do
not execute.

The maintained upstream HIDAPI 0.15.0 release is pinned to commit
`d6b2a974608dec3b76fb1e36c189f22b9cf3650c`. Its complete Git integrity and
192 source blobs/modes verify; the required header APIs are present. The
[official release source](https://github.com/libusb/hidapi/releases/tag/hidapi-0.15.0)
retains both default Linux backends. A fresh offline continuation builds it before
libmanette, preserving all default features and the seven existing compiled
dependencies. Actual corrected compilation/runtime review remains pending.

Resolved 2026-10-29 by actual HIDAPI 0.15.0 with both Linux backends, complete
libmanette build/install and dependency runtime review on glibc 2.34. The original
old-API failure remains preserved; complete minimum GUI proof is separate.

## D477: distribution introspection scanner rejects libmanette's documentation option

Found 2026-10-29 in `.local/linux-minimum-hidapi-webkit-arm64-20261029/`.
Both default HIDAPI backends build and install; libmanette compiles and links its
shared library, then g-ir-scanner 1.82 rejects `--doc-format`. Default introspection
and Vala bindings remain enabled. The aggregate fails before final metadata,
runtime review or WebKit configuration. Its full archive verifies and the owned
container is absent.

Fresh `.local/linux-minimum-introspection-webkit-arm64-20261029/` recovers the
eight previously installed components by hash. GObject Introspection 1.86.0 is
verified against its official release checksum and supplies the required option;
Meson 1.12.1 is pinned to the official package-index wheel digest and installed
offline with required hashes. The required Python headers, documentation modules
and libffi are explicit prerequisites. All default features and complete runtime
checks remain required. Actual corrected build and minimum-GUI proof are pending.

Resolved 2026-10-29 by actual introspection 1.86.0 generation, complete
libmanette build/install and runtime review. All default bindings remain enabled.
The original rejected option and later interpreter/Vala failures are preserved.

## D483: distribution Vala generator cannot parse the new GIR documentation metadata

Found 2026-10-29 in `.local/linux-minimum-introspection-path-arm64-20261029/`.
The explicit scanner interpreter check, introspection build/install and version
check pass. Libmanette then produces its GIR and typelib, but the distribution
Vala generator rejects the GIR's `doc:format` element. The aggregate remains failed;
all evidence verifies and its owned container is absent. Default Vala bindings
remain enabled.

The maintained Vala 0.56.19 release archive verifies against its official checksum,
and both its Vala and generated C parsers contain support for this element. Fresh
`.local/linux-minimum-vala-webkit-arm64-20261029/` recovers nine installed components
by hash, adds Vala with its default documentation prerequisite, then continues
libmanette, exact metadata inspection, complete runtime review and WebKit
configuration. No corrected final build or minimum-GUI pass is claimed yet.

Resolved 2026-10-29 by the verified Vala 0.56.19 build/install and actual
libmanette GIR, typelib and Vala binding generation. Complete library loading
also passes. The later unrelated unifdef failure remains D485.

## D484: dependency runtime review would load a Python extension with the wrong ABI

Found by source inspection on 2026-10-29 before the final dependency runtime
review executes. Its generic ctypes loader would also open the recovered scanner
extension, which was compiled for Python 3.9, inside the review's Python 3.12
process. The actual final runtime review has not reached this path. Preserve the
candidate without claiming an executed failure. The fresh Vala continuation keeps
architecture, GLIBC and dependency checks for every ELF and imports the scanner
extension using its configured system Python interpreter. Other libraries retain
the original ctypes loading check; no missing library is ignored.

Resolved 2026-10-29 by actual complete dependency runtime review in the Vala
continuation. The scanner extension imports under its configured Python ABI;
all other ELF architecture, GLIBC, dependency and loading checks remain intact.

## D481: introspection generation lacks the Python distutils module

Found 2026-10-29 in `.local/linux-minimum-introspection-webkit-arm64-20261029/`.
Pinned offline Meson installation and introspection configuration pass. The C
library and scanner extension compile, then default GIR generation fails while
importing `distutils.cygwinccompiler`. Python headers and documentation modules
alone did not supply this scanner runtime dependency. Libmanette and WebKit
continuation do not run. The full failed archive verifies and the container is
absent. Fresh `.local/linux-minimum-introspection-python-arm64-20261029/` adds the
distribution setuptools package and requires actual scanner/documentation module
imports before building. All eight previously installed components remain bound
by their original hashes; default introspection and bindings stay enabled.

The setuptools-only continuation reproduces the failure; its archive and cleanup
verify. Inspection identifies interpreter shadowing: the generated scanner uses
`env python3`, while the Meson environment puts Python 3.12 ahead of the configured
system Python 3.9 and its compiled scanner extension. Fresh
`.local/linux-minimum-introspection-path-arm64-20261029/` exposes only Meson's
executable through a dedicated directory, preserving the scanner's configured
Python ABI and explicit module imports. No vendor source or feature is disabled.

Resolved 2026-10-29 by actual introspection build/install after exposing only
Meson through its dedicated build directory. The scanner uses its configured
Python 3.9 ABI; later Vala and dependency runtime checks also pass. Both original
failed scopes and their exact logs remain preserved.

## D472: traced Windows package preparation omits its required source-map transfer

Found 2026-10-29 in `.local/windows-packaged-startup-trace-20261029/`.
All 170 predecessor queries, automatic deletion, nineteen payload checks,
97 native tests and 2,160 retained package hashes verify. The diagnostic helper
then raises `FileNotFoundError` for its required source-input map because that
file was omitted from the transfer manifest. No traced MSI or ordinary lifecycle
runs. The workflow fails before readiness. Build output is retained; all five
cloud resource types are independently absent, all 671 source inputs match,
the source freeze ends and the owned idle assertion is absent.

The fresh scope adds that exact map as the twentieth payload. Both cloud entry
points require its presence, unique name, location, digest and exact agreement
with the transferred repository map before effects. Seventeen controls pass,
including rejection of the actual failed manifest; thirteen bounded transfer
controls also pass. Actual corrected Windows preparation and runtime proof remain
pending. Preserve the original failed workflow and D392/D467 requirements.

Resolved 2026-10-29 by actual twenty-payload transfer and traced MSI preparation
in `.local/windows-packaged-trace-inputs-20261029/`. Independent local review
verifies the full traced archive and all four exact diagnostic source changes.
No runtime correction or complete workflow pass follows from this preparation.

## D475: dependency recovery collides with a newly root-owned package inventory

Found 2026-10-29 in
`.local/linux-minimum-webkit-configure-arm64-20261029/`. The new runtime installs
its complete package set and Vala prerequisite. Recovery then refuses to overwrite
the runtime package-inventory file: setup created that file as root, while the
ordinary recovery account must restore the prior inventory at the same name.
No libmanette or WebKit continuation executes. Collected evidence verifies and
the owned container is absent.

The fresh scope gives the new inventory a distinct name, preserving both runtime
inventories and ordinary-account extraction. It retains the same recovery digest,
compiled libraries, source archives and complete checks. Actual corrected recovery
and the dependency/WebKit continuation remain required; preserve this failed scope.

Resolved 2026-10-29 by actual ordinary-account recovery in the subsequent
owned-recovery, HIDAPI and introspection scopes. Distinct inventories preserve
both original and current package evidence; later dependency failures remain
separately open.

## D480: independent x64 review assumes the other GTK version's resource count

Found 2026-10-29 after the successful compiled-library review in
`.local/linux-gtk-compiled-review-x64-20261029/`. A second archive review uses an
unsupported threshold of more than 500 embedded resources; GTK 3.24.33 actually
contains 423. The original version-specific ABI, dependency, six-icon rendering,
privacy and library-load review already passes. The failed extra assertion is
preserved separately. Corrected independent review verifies every archive entry,
all original results and the exact stripped library digest, without changing any
required component check. No complete GUI or production-package pass is inferred.

Resolved 2026-10-29 within the independent archive-review scope. The original
required library review remains unchanged and all retained bytes verify.

## D470: minimum GTK reviewer also selects a generated symbols manifest

Found 2026-10-29 in
`.local/linux-minimum-gtk-build-arm64-20261029/`. The distribution GTK build
completes in 259.891 seconds on glibc 2.34. The reviewer then refuses its broad
`libgtk-3.so.0.*` search because both the compiled library and its generated
`.symbols` manifest match. No library or minimum-GUI review pass is claimed.
The complete source/build/evidence archive verifies and the owned container is
absent.

The correction requires an exact numeric library suffix and ELF signature,
then retains every original export, dependency, embedded-resource, privacy,
version and glibc check. Eight inputs, including the existing compiled library
and six corrected SVGs, are recovered with hashes checked against the preserved
archive. A fresh runtime will review those exact bytes without recompilation;
actual corrected review remains pending. This fixture correction does not
establish complete minimum-GUI acceptance.

Resolved within the private review scope on 2026-10-29. The complete-tools
runtime reviews the exact original compiled bytes without recompilation.
All 4,571 exports, the complete dependency set, 534 embedded resources and six
byte-identical icon renders verify. Privacy, version 3.24.43 and actual library
loading on glibc 2.34 pass; required GLIBC symbols reach at most 2.33. Evidence
readback and independent owned-container absence pass. The reviewed stripped
library SHA-256 is
`feaeef7dee865e4c7dd5e5a045281c773a842df2e5105d3abb42f574f18579b7`.
Proof is in `.local/linux-minimum-gtk-review-complete-tools-arm64-20261029/`.
All earlier failed scopes remain failed and preserved. This supplies component
proof, not a complete minimum-version GUI or application lifecycle result.

## D471: minimal GTK review runtime omits the archive extraction utility

Found 2026-10-29 in
`.local/linux-minimum-gtk-review-arm64-20261029/`. Runtime dependency installation
passes, but recovery cannot launch `tar` because the minimal image does not
include it. The compiled library is neither rebuilt nor reviewed in this failed
scope. Its collected evidence verifies and the owned container is absent.

The next recovery scope installs `tar` and verifies all eight recovered inputs,
then stops because `gresource` is also absent. Its evidence and cleanup verify.
The fresh complete-tools scope adds the package providing that utility and
explicitly checks every reviewer executable before recovery. Both failed scopes
remain preserved. The same compiled bytes, corrected selector and all original
checks remain required; actual complete library review is pending. Neither
prerequisite failure changes D470's original finding or the successful compilation.

Resolved within the private review scope on 2026-10-29. The complete-tools
runtime reviews the exact original compiled bytes without recompilation.
All 4,571 exports, the complete dependency set, 534 embedded resources and six
byte-identical icon renders verify. Privacy, version 3.24.43 and actual library
loading on glibc 2.34 pass; required GLIBC symbols reach at most 2.33. Evidence
readback and independent owned-container absence pass. The reviewed stripped
library SHA-256 is
`feaeef7dee865e4c7dd5e5a045281c773a842df2e5105d3abb42f574f18579b7`.
Proof is in `.local/linux-minimum-gtk-review-complete-tools-arm64-20261029/`.
All earlier failed scopes remain failed and preserved. This supplies component
proof, not a complete minimum-version GUI or application lifecycle result.

## D468: Docker-size inspection rejects scientific byte notation

Found 2026-10-29 during a read-only storage review. The initial numeric parser
accepts only ordinary positive decimal sizes and rejects `-1.357e+08B` in Docker's
reported unique-size field. The parser and failure remain in
`.local/docker-unused-image-review-20261029/`. No image, container or volume is
removed by either inspection.

The corrected parser supports signed scientific notation and excludes negative
reported unique sizes from the proposal. Two such inconsistent rows are excluded;
no physical-space estimate is inferred from them. Independent image/container
inspection identifies fourteen unused application/test images from other projects,
with 13.45 GB of reported unique data. That estimate is not guaranteed reclaim.
The exact image IDs are retained for explicit developer review and authorization;
migration/base-service images, every container and all volumes are excluded.

## D466: diagnostic workflow insertion expects an outdated error string

Found 2026-10-29 while assembling the fresh private traced-workflow draft. The
preparation helper searches for a rehydration block with a different error-message
literal, and its exact-match assertion stops generation before source binding or
external effects. The incomplete draft and failure receipt remain in
`.local/windows-packaged-startup-trace-20261029/`.

The correction inserts the traced build immediately before the unique readiness
marker, verifies that ordering and parses all private Python sources. The full
preparation review subsequently passes before later capacity loss and cleanup-read
hardening. Current actual admission remains blocked; no traced native compile or
runtime result is claimed. This resolves only the draft insertion mismatch.

## D463: file-user absence control leaves no enumeration reserve

Found 2026-10-29 in the actual ordinary Windows file-user control. Creation
mismatch refusal, held timeout and creation-checked exit pass, then independent
absence fails with `Owned file-user observation deadline expired`. The fixture
supplies exactly thirty seconds, while the helper requires thirty seconds still
remaining before a bounded enumeration. Earlier native observation overhead
consumes part of that time. The product caller already supplies sixty seconds.

The control's owned paths and two credential targets clean up successfully; all
six independent packaged cases subsequently pass. The aggregate remains failed.
Preserve the original source and both archives in
`.local/windows-packaged-file-user-wait-20261029/`. Use the existing sixty-second
production deadline in the fresh absence subcase without lowering enumeration
reserve or changing production behavior. Actual corrected proof remains pending.

The fresh absence-reserve scope verifies all five actual controls with the
existing sixty-second production deadline, including independently enumerated
process absence. All six packaged cases and every native/account cleanup also
verify in the retained 92/94-file archives. The original thirty-second failure
remains failed. This fixes the fixture deadline only; D467 separately preserves
the later transport/typed-completion failure.

## D386: initializer controls retain immediate shared-probe injection

Found 2026-10-28 after the corrected Windows replay reports both lifecycle cases
successful, then fails the `foreign-thread` case after 81.445 seconds. The final
archive is unavailable because of D387, so that case's original exception and
cleanup result are not established. Three later cases remain unexecuted.

Source review finds `NativeControl.start` still injecting the adapter immediately,
using the same pattern that the local browser control rejects under CSP. The
lifecycle correction had not reached this second entry point. Use one shared
probe-initialization method for both lifecycle and initializer controls, retaining
all native refusal assertions. Twenty-five portable controls pass after that
correction, including initialization failure before data bootstrap. Actual
corrected controls and complete archived cleanup remain required. Do not infer
that this source finding alone establishes the original case's exact exception.

The shared initialization correction now passes all four actual initializer
controls twice with original refusal assertions intact. The fresh absence-reserve
scope independently verifies all six case results, native/credential cleanup and
complete account cleanup in both archives. The source defect and its regression
are resolved. The unavailable original exception is still not reconstructed;
D467 preserves the later workflow transport failure separately.

## D381: packaged fixture cleanup cannot remove a WebView metrics file

Found 2026-10-27 during cleanup of D380. After exact application cleanup, removal
of the owned synthetic application directory raises Windows access-denied error
5 for a file beneath `EBWebView/BrowserMetrics`. The fixture records neither file
attributes nor the file-owning process. A read-only attribute, retained mapping
or other cause is not established. Do not broaden process termination or count
profile/host deletion as successful fixture cleanup.

The failed result records both scenario and cleanup as incomplete. A separate
collection recovers 24 diagnostic files with verified archive integrity. The
controller exits with interruption status after 32.489 minutes, and all five
cloud resource types are independently absent. Native-path and ordinary account/
profile cleanup have no successful receipt in that archive. Evidence remains in
`.local/windows-packaged-correction-runtime-20261027/`; the source freeze and
owned idle-sleep assertion have ended. Never revive the finished host.

The next replay's fixture cleanup passes without a deletion retry or permission
change. This does not establish the original failure's cause. The next diagnostic
reuses the bounded file-user observer only for an owned regular failure path,
retaining the original removal error even if that observation fails. No process
is signaled by this observer; an empty file-user result does not prove absence of
all references. D381 remains open.

The combined 2026-10-29 replay reproduces removal failure after the debug scenario
completes. The metrics file is neither read-only nor a reparse point; one file
user is positively observed. Its exact image/role is unverified because the
additional read-only connection fails. The terminal archive preserves all failure
bytes; final retrieval and complete account cleanup remain unavailable. Source
review identifies the missing bounded wait for profile users before removal.
Add that wait with creation-bound observation handles and no broader signaling,
then prove it on a fresh packaged matrix. Native crash diagnostics separately pass
both modes; they do not resolve this cleanup finding or D392.

The bounded file-user wait now passes forty-one portable methods and five actual
Windows controls, including creation-mismatch refusal, held-process timeout,
creation-checked exit and independent absence. It uses query/synchronize rights
only, keeps the sixty-second bound and performs one subsequent removal attempt.
Both fresh six-case matrices verify every owned fixture cleanup; the latest also
verifies complete account cleanup and byte-identical terminal/final case evidence.
The correction is verified without permission changes or broader signaling.
The exact role of the earlier observed file user remains unknown, and empty user
lists are never represented as proof of no references. Original failed removal
bytes remain preserved. D467 separately retains the later collection failure.

## D465: diagnostic state insertion runs after its matching text is rewritten

Found 2026-10-29 while preparing a private traced packaged build for D392. The
helper first rewrites return expressions, then looks for the original return
statement when inserting a bounded Boolean startup-state observation. That text
no longer matches, so the source-preview assertion rejects the missing marker.
The original helper, generated previews and failure receipt remain preserved in
`.local/windows-packaged-trace-preparation-20261029/`.

The corrected helper identifies the original statement before rewriting it.
All four source previews parse with the pinned Rust formatter, and exactly one
startup-state marker is present. This resolves only the source-insertion defect;
actual native compilation and packaged diagnostics remain pending. No product
logic or original recovery assertion changes, and D392 remains open.

## D462: source-RPM review confuses build architecture with package type

Found 2026-10-29 after the GTK distribution signature verifies. The source RPM
header reports `x86_64`; the initial helper incorrectly requires the architecture
field to equal `src`. Its assertion failure and incomplete terminal receipt remain
preserved. No successful acquisition gate was inferred from that receipt.

A fresh read-only verification checks the explicit source-package flag `1`, exact
package identity, repository blob SHA-256 and RSA/SHA-512 distribution signature.
All pass, and both owned verification containers are independently absent. The
corrected verifier preserves failed terminal status on errors. No binary package
is installed and no source is compiled. Evidence remains in
`.local/linux-minimum-runtime-dependency-closure-20261029/`.

## D461: source acquisition sends an unnormalized repository URL

Found 2026-10-29 while acquiring the GTK distribution source. The initial HTTP
request uses the published repository URL's parent-directory segments literally
and receives 403. The original script and error remain preserved in
`.local/linux-minimum-runtime-dependency-closure-20261029/`.

Canonicalizing only the URL path on the same official host retrieves the source
RPM. Its complete bytes match the repository blob digest, and a fresh isolated
verification confirms the distribution signature and source-package identity.
The server's exact reason for its first response remains unknown; no download or
signature requirement is relaxed. D462 separately retains the initial package-type
review failure. Actual minimum-runtime compilation and GUI evidence remain pending.

## D460: cleanup absence parser accepts an integer as a Boolean proof

Found 2026-10-29 while adding D381 cleanup controls. Python dictionary equality
accepts the integer `1` as equivalent to `true`, so a malformed process-absence
response passes the initial draft. The original forty-method run retains its
one failure in `.local/windows-file-user-controls-initial-20261029.log`.

The parser now requires exactly one `absent` field whose value is the Boolean
`true`. All forty-one portable methods pass, including malformed/null/list/extra
fields, changed process creation, unavailable rights, bounded waits, combined
observation/cleanup failures and wait-before-removal ordering. The corrected log
is `.local/windows-file-user-controls-corrected-20261029.log`. Actual Windows
file-user and complete packaged cleanup evidence remain required under D381.

## D459: failure review expects a later watch receipt inside its terminal archive

Found 2026-10-29 during independent review of the combined Windows failure. The
review successfully checks all terminal bytes and native diagnostics, then raises
`FileNotFoundError` for the final network-watch receipt. That receipt is written
after the terminal archive whose digest it records, so it cannot be inside that
archive. The initial review and exact failure remain in
`.local/windows-combined-temporary-path-20261029/`.

The corrected review reads the already successful guarded terminal observation
and verifies its controller/archive digests against the independent archive.
All fifty-seven archive files, native proof, original cleanup failure, unavailable
final retrieval, source freeze and cloud absence verify within their stated
scopes. No failed workload or missing cleanup result becomes a passing gate.

## D452: ordinary native fixture assumes short-name paths use original storage

Found 2026-10-29 in
`.local/windows-native-publication-replay-20261029/`. The ordinary Windows
profile supplies a temporary directory through an 8.3 alias containing `~`.
The product correctly selects fallback under its unchanged conservative path
policy, but the fixture selects its expected directory using only path length.
All three Unicode debug subtests bootstrap successfully and then fail to read
`installation.json` at that incorrectly expected original location. All three
long-path subtests recover both deliberate postmaster crashes.

The native runner reports three errors. Original/fallback directory absence
passes for all six scopes, but the diagnostic wrapper captures only three
installation records and six of the twelve required credential-absence checks.
It correctly refuses complete cleanup; release mode does not run. Account/profile
cleanup is therefore unverified. Both terminal and final archives are retained,
and all five cloud resource types are independently absent. Preserve the original
errors and incomplete cleanup; the six recovered long-path crashes do not resolve
D392. Normalize the owned fixture's temporary-directory alias and verify the same
physical directory before rerunning both modes with all original assertions.

The fresh combined replay verifies canonical temporary-directory identity and
passes both ordinary native modes, all twenty-four crashes and all twenty-four
independent credential-absence checks over twelve unique installations. Original
scopes, fallback scopes and coordination storage are absent. Product path policy
and every original recovery assertion are unchanged. The fifty-seven-file terminal
archive and source-bound independent review verify this correction. The separate
packaged cleanup failure remains D381; no D392 resolution is inferred.

## D457: source checksum review rejects the published binary-mode marker

Found 2026-10-29 during private minimum-runtime source preparation. The first
dav1d 1.5.4 checksum review compares the filename literally and rejects the GNU
binary-mode `*` prefix. The original checksum file, source archive and assertion
failure remain in
`.local/linux-minimum-runtime-dependency-closure-20261029/dav1d-1.5.4/`.

The corrected review accepts only one exact pinned GNU checksum record and
matches the archive SHA-256. Three positive and nine negative format/tamper
controls pass. Duplicate records, other filenames, invalid digests, extra markers,
path traversal and changed content digests are refused. This resolves checksum
parsing only; the separate signing-key expiry observation remains D458. No source
compilation or minimum-runtime acceptance is claimed.

## D456: package review reads an unfinished log as a final empty result

Found 2026-10-29 during minimum-GUI dependency preparation. A log read runs
concurrently with the wait for its query process. The partial log contains only
platform identity, and the review incorrectly describes the completed lookup as
empty. The actual final original log contains all twenty-five package rows.
The later refreshed lookup returns exactly the same rows; there is no established
repository lookup failure. The incorrect conclusion is withdrawn.

The corrected review waits for completion before comparing final logs and requires
known positive packages. All three disposable query containers are independently
absent. `query-review.json` and every original/follow-up log remain in
`.local/linux-minimum-runtime-dependency-closure-20261029/`. Twenty-five of
twenty-nine requested names are available; flite, hyphen, libbacktrace and unifdef
remain unresolved under those names. No package is installed or compiled.

## D455: Docker reclamation review compares unstable listing order

Found 2026-10-29 after the official disk-reclamation helper completes. The first
review compares raw image-list output and fails its postcondition assertion;
its pre-operation lists were not persisted. Fresh read-only observations produce
five different raw image orders with identical sorted entries. This establishes
an ordering defect in the comparison, while the exact first mismatch remains
unavailable. Preserve `post-release-trim.log` and
`post-release-trim-review-failure.json` in
`.local/migration-build-capacity-recovery-20261029/`.

The corrected review persists complete inventories before and after the bounded
helper and compares sorted image identities/tags, volume names and running
container identities. The helper exits zero, its container is independently
absent and all three inventories match. No image, volume or running container
is removed. Physical disk reclamation is negligible, so local build admission
remains pending. The original failed review is not reclassified as passing.

## D454: documentation synchronization replaces branch-specific historical context

Found 2026-10-29 during post-commit review of the Windows failure documentation.
Copying whole documents between isolated branches also replaces historical Linux
checkpoint wording and a few branch-specific evidence paragraphs. Original
content remains in local history; implementation files and test artifacts do not
change. The affected documentation commit is `e4f121b`.

Reconcile the new Windows documentation as a three-way change against each
branch's prior version. The correction restores the Linux historical context
while retaining every new failure and resolution. No history is rewritten.
Future synchronization must transfer the intended change rather than whole
files whose historical content differs.

## D453: independent failure review selects a receipt file as the output directory

Found 2026-10-29 while reviewing D452. A broad `ordinary-packaged-*` glob selects
a JSON receipt before the owned directory. The directory assertion fails before
publishing a review. The original archives and tests are unchanged. Preserve
`review-selection-failure.json` in
`.local/windows-native-publication-replay-20261029/`.

The corrected review resolves only the exact output directory from the archived
identity and checks its token against the current plan. Independent readback
verifies both complete archives, all terminal bytes, the original failed native
outcome, unchanged sources and cloud absence. The failed first review remains
recorded separately; no failed workload becomes passing.

## D447: actual Windows receipt replacement fails with a delete-sharing reader

Found 2026-10-29 in
`.local/windows-native-interactive-authenticated-20261029/`. Both diagnostic
build modes prepare successfully and the ordinary interactive task starts, but
its first actual publication control raises Windows access-denied error 5 while
replacing a receipt held by a delete-sharing reader. The controller publishes a
failed result; no native crash scenario or network-isolation step executes.
The initial-state observer waits for successful isolation admission until its
bound rather than reacting immediately to this independently failed task.

The guarded failure collection preserves eighteen files in a verified archive,
including the original traceback and all preparation files. The controller exits
-2; all five cloud resource types are independently absent, all 671 source inputs
match, and the source freeze and temporary idle-sleep assertion end. Native/account
cleanup remains unavailable. A private early-rescue preflight refuses its parent
process identity and a subsequent nonexistent script before remote execution;
those read-only observations do not alter the failed task.

Investigate the file-replacement API's open-handle semantics, preserving actual
held-reader success, refusal, bounded failure and ownership controls. Correct the
initial failed-task observation before a fresh workflow. Do not delete and recreate
the receipt, loosen ACLs, relax bounds or mark this as native recovery evidence.
D392/D396–D398 and the complete packaged matrix remain required.

The fresh publication replay passes all four original controls in both actual
administrative and ordinary accounts. `FileRenameInfoEx` replacement pins source
and destination handles and preserves both reader generations, nonsharing refusal,
bounded failure and complete handle cleanup. The actual failed native task is
observed promptly, networking restores and both full archives verify before cloud
deletion. D452 and all native/package recovery obligations remain separate.

## D413: source discovery omits the new native C fixture

Found 2026-10-28 in the first source gate for the Linux credential implementation.
The C fault service has an explicit fixture inventory entry, but source discovery
does not recognize `.c`; the gate rejects the entry as stale. Preserve
`.local/linux-secret-public-runner-20261028/source-check.log`.

Extend source discovery to include C files and add a missing-classification
negative control. Keep the native fixture classified and compiled with warnings
as errors; do not delete its inventory entry to silence the gate. This does not
add production C policy or claim unit coverage from fixture execution.

Source discovery now includes C files. All 548 source files classify correctly,
and the complete fourteen-control foundation run rejects a fresh unclassified
C file alongside all existing coverage, boundary and localization controls.
Both actual Linux architectures compile and execute the C fault service with
`-Wall -Wextra -Werror`; its fixture classification remains explicit. The
corrected source/hygiene/license gate passes without removing the original failure.

## D411: isolated Linux checkout lacks installed workspace dependencies

Found 2026-10-28 when running the normal native task graph in the independent
Linux implementation checkout. Its prerequisite core build fails with `TS2307`
for date and money libraries before native tasks execute. Dependencies were not
installed in that checkout; the parent checkout's workspace links do not supply
this isolated package graph. Preserve the original failed task output in
`.local/linux-secret-public-runner-20261028/local-native-gate.log`.

Install the unchanged frozen Bun lockfile in the isolated checkout, then rerun
the graph and retain both outcomes. Do not remove build prerequisites or alter
imports to make the gate pass.

The isolated checkout installs 1,334 packages from the unchanged frozen lockfile.
The corrected normal native graph passes all five tasks uncached in 79.15 seconds,
including application builds, native analysis/tests and the new portable controls.
The original failure and corrected output remain separate files in the same
private evidence scope. No dependency version or prerequisite was weakened.

## D412: portable Linux receipt controls import a Unix-only module

Found 2026-10-28 when reviewing the new default native controls for Windows
compatibility. Importing the Linux fixture immediately imports `fcntl`, so the
portable result controls fail before running where that module is unavailable.
An isolated unavailable-module replay confirms `ModuleNotFoundError`; original
source and failure are retained in
`.local/linux-secret-public-runner-20261028/`. The admission control also assumes
`os.getuid` already exists when replacing it for the Linux-only test scenario.

Defer `fcntl` loading to the actual Linux lock test and supply the explicitly
synthetic user-ID function even on platforms without it. Recheck unchanged entry
completion/refusal controls with the Unix module unavailable. This does not
substitute for actual Windows application evidence.

The Unix lock import now occurs only inside the actual Linux lock method.
Synthetic user-ID replacements explicitly support platforms without that API.
All three portable controls pass with `fcntl` forced unavailable, retaining
opt-in refusal and all complete/incomplete receipt observations. The original
module-import failure remains preserved. Actual Windows application evidence
is still a separate obligation.

## D407: Linux credential draft calls a Windows-only storage constructor

Found 2026-10-28 during the first actual ARM64 Linux warning-denying compilation
of the credential adapter draft. The coordination lease calls `acquire_nested`,
which exists only in the Windows storage implementation. Compilation fails with
`E0599`; no Rust credential scenario runs. The earlier macOS check cannot compile
Linux-only modules and does not establish this boundary. Preserve the complete
source receipt and failed output in `.local/linux-secret-rust-check-20261028/`;
its owned compiler container is independently absent.

Use the existing Unix `acquire` contract with its already-owned OS parent rather
than adding an unnecessary constructor or weakening ancestor/owner checks. Rerun
actual Linux analysis and credential scenarios before resolving this finding.

Actual ARM64 Linux Clippy now passes using the existing Unix `acquire` API.
The corrected adapter passes all twelve native credential methods, including
unsafe-directory and busy-lock refusals. Production-only analysis also passes.
The failed source remains preserved. This resolves the constructor mismatch;
application composition and packaged acceptance remain separate requirements.

## D409: credential fixture assumes the keyring preserves requested content type

Found 2026-10-28 in the first actual Rust credential integration run on Linux
ARM64. Warning-denying analysis and compilation pass. Twelve methods execute;
eleven pass and the alternate-content-type assertion fails. GNOME Keyring
returns a valid credential where the fixture expected an invalid native type.
All twelve exact owned credential scopes, the session directory and the compiler
container are independently absent; original source hashes and failed evidence
remain in `.local/linux-secret-rust-integration-20261028/`.

The pinned keyring source discards the incoming content type and returns
`text/plain`. The fixture therefore does not establish the invalid state it
claims. Retain production type validation. Correctly observe provider
normalization and exercise wrong-type rejection with an actual libsecret native
value that retains that type. Preserve the original failed assertion and run the
complete integration suite again. The default keyring API pass is not a pass for
an invalid native value.
[Versioned provider implementation](https://gitlab.gnome.org/GNOME/gnome-keyring/-/blob/40.0/daemon/dbus/gkd-secret-secret.c).

The corrected full ARM64 suite passes twelve methods. It observes the provider's
actual `text/plain` normalization and separately passes five invalid native-value
refusals, including a wrong content type, through the unchanged production decoder.
A valid native value is accepted. All twelve credential scopes, the synthetic
session directory and container are independently absent. The original failure
and source review remain preserved; corrected evidence is in
`.local/linux-secret-rust-corrected-20261028/`.

## D410: Linux credential fixture reuses receipt and daemon-log names

Found 2026-10-28 during review before adding the reusable Linux validation
command. The draft always writes `linux-secrets-result.json` and exclusively
creates `linux-keyring-001.log`. Repeating it in the same checkout can overwrite
the preceding result and then fail when opening the retained daemon log. Earlier
runs used fresh isolated source directories, so they did not exercise this reuse.

Use a fresh identity for every receipt and daemon-log series, retain exclusive
creation, and verify two complete runs in the same checkout without changing or
removing the first run's evidence. Existing failed scopes remain preserved.

Two complete runs through the public isolation wrapper now pass twelve methods
each in the same source checkout. Every result and daemon-log series has a fresh
identity with exclusive creation. A hash comparison confirms that the second run
changes none of the first run's evidence. Both runs independently verify twelve
credential scopes absent; the container is independently absent. Portable entry
controls also preserve all earlier receipts across successful and failed results.
Evidence: `.local/linux-secret-public-runner-20261028/`.

## D402: final preparation retains the prior payload uniqueness count

Found 2026-10-28 before host admission. Adding the receipt helper makes the fresh
payload list twenty entries, but two copied uniqueness assertions still require
nineteen. Finalization refuses after writing three preliminary files; the dependent
review then refuses the absent complete source receipt. No transfer or cloud
operation occurs. Preserve the preliminary files and failure review in
`.local/windows-native-interactive-replay-20261028/first-finalization-failure/`.

The correction makes both assertions require exactly twenty distinct payloads,
retaining the existing count, filename, hash, source and bounded-command policies.
Fresh finalization and complete preparation review are required before admission;
this records the local counter correction, not actual Windows acceptance.

## D401: inherited six-case control rejects a focused native diagnostic draft

Found 2026-10-28 during private workflow preparation. The new scope intentionally
runs native crash diagnostics before the separately required packaged matrix, but
its copied continuation control still requires the six-case controller's final
aggregation source. That source assertion fails. No host is admitted.

Resolved by removing the unused packaged-case evaluator from the focused controller
and testing its actual native-mode continuation boundary instead. All 23 controls
require complete native/credential cleanup before another mode and preserve failed
aggregates. The original full packaged gate remains required in its separate scope.
The failed log and corrected control output are retained in
`.local/windows-native-interactive-replay-20261028/`.

## D400: local capacity interrupts private payload-admission controls

Found 2026-10-28 while checking both private launch entry points. The existing
10 GiB local capacity requirement refuses the fixture before its intended invalid
payload assertion; available space is approximately 8.2 GiB. No cloud host starts,
and the capacity requirement is not lowered or bypassed.

Resolved for preparation by removing only 1,654 inactive Rust `.rlib` and `.rmeta`
cache files after confirming no compiler is active. A repository-relative inventory
records every removed file's hash and size. Package archives, executables, source
copies and failed evidence are preserved. Available space then measures 11.103 GiB;
all fifteen payload controls pass with the real admission requirement unchanged.
Original failure, cache inventory and successful replay remain in
`.local/windows-native-interactive-replay-20261028/`.

## D399: stale-task negative control mistakenly expects a Boolean exit to pass

Found 2026-10-28 while extending terminal snapshot controls. The new numeric-task
negative case supplies Boolean `False` as an exit code. The implementation correctly
refuses it, but a broad fixture-list edit incorrectly includes that case among
expected successes, causing the control assertion to fail.

Resolved by restoring the negative expectation without changing runtime validation.
All fourteen terminal snapshot controls pass, including preservation of a failed
task's stale controller receipt and refusal of Boolean exit evidence. Preserve
`terminal-control-first-failure.json` and the corrected output under
`.local/windows-native-interactive-replay-20261028/`.

## D395: complete payload verification exceeds the Windows command-line bound

Found 2026-10-28 in the fresh crash-diagnostic replay after 135 complete queries
verify all 27 predecessor scopes absent. Its exact source map and absolute deletion
deadline pass, and all nineteen payload transfers complete. The combined hash
verification command is 8,750 characters and Windows rejects it as too long.
Transferred contents are not accepted without their hashes. No tool preparation,
native diagnostic or ordinary runtime test starts.

The controller exits 1 after 5.948 minutes. All five cloud resource types are
independently absent, source freeze ends and the owned idle assertion is removed.
Preserve `.local/windows-packaged-crash-replay-20261028/`, including original
streams and `independent-payload-failure-review.json`; never revive that host.

The fresh draft divides verification into groups of at most four exact files,
checks every resulting command against a conservative 6,000-character bound before
external effects, and requires every group receipt before preparation. Thirteen
local controls cover exact file coverage, maximum names/counts and invalid inputs.
Actual Windows verification and the complete runtime/cleanup proof remain pending.

The next bounded replay now verifies all nineteen payloads in five actual Windows
commands, each between 2,566 and 3,450 characters. Its source binding and early
operation controls also pass. Native diagnostics, the runtime matrix and complete
cleanup are still pending in that active scope; retain the original failed evidence.

Resolved 2026-10-28 for bounded payload verification. The corrected replay transfers
and verifies all nineteen payloads through five actual commands of 3,450, 2,866,
2,886, 2,822 and 2,566 characters. All thirteen local controls, exact remote source
binding and actual operation controls pass. That workflow later fails diagnostics
and status publication, which remain D396–D398; this resolution claims no runtime
pass. Its controller exits -2 after 70.327 minutes, all five cloud resource types
are independently absent, and the source freeze and owned idle assertion end.
The original command-length failure and all unavailable cleanup evidence remain
preserved in their original scopes.

## D394: copied private controller retains its predecessor workload path

Found 2026-10-28 during final preparation inspection. Two controller expressions
still select the preceding scope's PowerShell workload, while the new source map
binds the diagnostic workload. The running preflight is interrupted before host
admission. No controller log or host pointer is created; the launcher exits -2,
the sequence exits 1 and the owned sleep assertion is removed. Preserve
`.local/windows-packaged-crash-runtime-20261028/preflight-interruption.json` and
its original logs. No Windows execution occurred in that draft.

Resolved for local admission by selecting the workload beside the current
controller and validating its complete source binding at both launch entry points
before external effects. Nine controls reject changed, missing, redirected,
malformed and stale inputs; both entry-point ordering checks pass. The fresh
replay remains subject to remote source verification, actual diagnostics, the
complete runtime matrix and independent cleanup.

## D393: private diagnostic tracing produces an invalid Rust match arm

Found 2026-10-28 during local cross-compilation of an isolated diagnostic source
copy. Inserting a trace statement before a direct `return Err` match arm leaves
two statements where Rust requires one expression. Compilation rejects the copy
before any new Windows host is admitted. Repository implementation and retained
packages are unchanged. The original compiler failure remains in
`.local/windows-crash-recovery-preparation-20261028/diagnostic-cross-check-first-failed.log`.

Resolved by enclosing the trace and original return in one block expression.
The instrumented supervisor probe then passes the Windows GNU target check.
Tracing records only static source locations and preserves original error values.
This verifies diagnostic compilation, not Windows execution or D392 recovery.

## D391: Windows operation receipt replacement rejects the null backup argument

Found 2026-10-28 in the first operation-effect control. The complete seventeen-file
payload transfer and checksum verification pass. Native analysis and 97 policy
cases pass, followed by dependency and database-resource preparation. The first
operation reaches receipt publication, where `File.Replace` rejects its call with
an illegal-path `ArgumentException`. The third argument is `$null`; a successful
terminal operation receipt is not published. The control fails and no ordinary
account or six-case runtime is started.

The controller exits 1 after 18.934 minutes. All five cloud resource types are
independently absent, all 671 source hashes remain unchanged, and source freeze
and owned idle assertions end. Synthetic operation-path cleanup has no independent
successful receipt. Preserve the original streams and
`independent-operation-failure-review.json` in
`.local/windows-packaged-terminal-replay-20261028/`; never revive that scope.

The fresh draft replaces the null backup argument with a fresh owned path that
retains the original running receipt. It must reproduce the original refusal
without changing either control file, then prove successful and failed child
results, exclusive replay refusal, retained running evidence and complete cleanup.
These actual controls now precede tool installation. Portable identity, payload,
snapshot, retrieval and deferred-read controls pass; the actual Windows correction
and complete runtime matrix remain required. No uncertain mutation is replayed.

Resolved 2026-10-28 for durable operation publication. The actual Windows control
reproduces the original null-argument refusal without changing either input file,
then verifies explicit-backup replacement, retained running evidence, successful
and failed child results, exclusive replay refusal and exact synthetic cleanup.
A guarded early read retains the receipt bytes; the final archive is byte-identical.
All four real setup/isolation/cleanup/collection operations also complete with
verified terminal records. Full independent native/account/network/cloud cleanup
passes. D392 keeps the overall runtime failed and four cases remain unexecuted.

## D390: terminal snapshot helper fails the private payload filename policy

Found 2026-10-28 after all 120 predecessor queries pass and the fresh controller
verifies its absolute deletion deadline. Payloads 1–15 upload, then payload 16,
`terminal_snapshot.py`, is rejected by the existing filename policy because it
contains an underscore. No Windows preparation tests or ordinary runtime start.
The controller exits 1 after 6.424 minutes. All five cloud resource types are
independently absent; source freeze and owned power assertions end.

The complete failure review remains in
`.local/windows-packaged-terminal-runtime-20261028/independent-preparation-failure-review.json`.
Never revive that scope. The fresh workflow uses `terminal-snapshot.py` and loads
it by its verified exact path. Both launch entry points now validate the complete
payload set before any external operation. Fifteen controls pass, including 28
invalid admissions with zero external effects. A first synthetic control fails
because its temporary root used a noncanonical system alias; that failed draft is
preserved, and the fixture now uses its canonical owned root. Filename restrictions
remain unchanged. Actual complete payload transfer and preparation remain required.

Resolved 2026-10-28 after the corrected operation runtime transfers and verifies
all seventeen payloads, completes native preparation and reconstructs all three
packages with 2,160 verified hashes. Both entry points reject invalid payloads
before external operations. Independent failure review verifies complete native,
account/network and cloud cleanup; the later release lifecycle failure is D392.
The original filename refusal and failed synthetic control draft remain preserved.

## D380: packaged Windows progress assertion fails during occupied startup

Found 2026-10-27 in that scope's first actual debug lifecycle. The application
passes its expected unreserved-fixture refusal, renders the shared UI and reaches
the slow-bootstrap check. After holding initialization beyond the ordinary
request deadlines and checking cancellation/admission, progress differs from
`initializing`. The case fails after 97.336 seconds. Its fixture does not record
the returned stage or classified error, so the cause is not established. Preserve
the assertion, record bounded progress observations, and verify the actual runtime
before resolving. The other five cases are unexecuted.

A fresh diagnostic replay fails the same first debug assertion after 79.679
seconds. Its bounded observation records recognized error `retry_later`; it does
not distinguish native refusal, response validation or transport timeout. The
full archived case remains failed and five later cases are unexecuted. Fixture,
ordinary account/profile, network and cloud cleanup all pass in this replay.
The next diagnostic records timing, native settlement and sanitized correlation
metadata without changing the original invocation result or assertion.

The progress-transport replay fails after 98.663 seconds. Native progress returns
a correlated protocol-valid `initializing` reply in 8.1 milliseconds while four
data calls remain pending. The shared reader reports `retry_later` after 17
milliseconds. This excludes native admission refusal and a transport timeout for
that observation. All fixture/account/network/cloud cleanup passes; the controller
exits -2 after 30.096 minutes. Five cases remain unexecuted.

A local Chromium replay of the exact archived bundle reproduces an asynchronous
`EvalError` only when immediate driver injection is combined with the desktop
content-security policy. Normally loaded and scheduled initialization both pass.
The fixture now initializes its unchanged bundled probe on an ordinary event turn,
so validation detects the actual page policy. Five browser controls cover the
original failure, four held calls, cancellation, invalid stage/correlation,
unchanged policy enforcement and initialization-failure reporting. Actual Windows
verification of this correction is still required before resolving D380.

Resolved 2026-10-28 for shared-probe startup progress after the complete failed-runtime
archive review. Both actual Windows modes now pass the unchanged held-startup,
cancellation, admission and connection-isolated progress assertions. Their four
progress stages are `initializing`, `waiting`, `initializing`, then
`recovery-required`. Debug completes its full lifecycle; release later fails at a
separate second-crash recovery assertion, preserved as D392. Both fixture cleanups,
ordinary account/network cleanup and independent cloud absence pass. The original
failed runs remain failed; full six-case acceptance is not claimed.

## D389: manual documentation scan misclassifies existing calculation wording

Found 2026-10-28 after the repository hygiene and license checks pass. An additional
broad manual expression matches existing text describing values produced by a
shared utility, then exits with an assertion. The command sequence still creates
the documentation commit. The new changed lines contain no such match.

Dismissed 2026-10-28 as a privacy finding after inspecting the exact historical
context. It contains neither personal identity nor development provenance. The
repository privacy gate passed before the commit. Preserve the failed supplemental
scan and review in `manual-documentation-scan-review.json` within the terminal
runtime scope. Future sequential shell verification must stop on a failed check;
no repository rule or artifact content is weakened.

## D388: preparation review reads the wrong terminal-control result field

Found 2026-10-28 before a fresh Windows host is admitted. The first preparation
review assumes every control receipt uses `passed`; terminal-snapshot controls use
`controlPassed`. The review fails with `KeyError`, creates no passing receipt and
launches no host. The failed review is preserved as
`.local/windows-packaged-terminal-runtime-20261028/preparation-first-review-failure.json`.

Resolved 2026-10-28 in the private preparation reviewer. Each receipt family now
requires its exact field and expected case count. Eight negative controls reject
a missing or false result across all four families. The corrected complete
source/payload/gate review passes. This changes no runtime assertion and supplies
no actual Windows result.

## D384: retained macOS release package times out before driver readiness

Found 2026-10-28 during a focused regression of the corrected shared probe fixture.
The retained verified ARM debug package passes its complete lifecycle in 54.015
seconds. The retained ARM release package then times out waiting for driver
readiness, before probe injection or financial initialization. Its case fails
after 31.519 seconds. Cleanup verifies both synthetic keychain targets, database,
socket and all owned system paths absent. The expected unreserved refusal is
present in its diagnostic log; no additional startup cause is established.

Original evidence is preserved in
`.local/windows-packaged-csp-runtime-20261028/macos-probe-regression.log` and its
per-case receipts. A fresh bounded diagnostic must retain driver status/error
classification and exact owned-process/listener observations on failure. Do not
extend the timeout, change product source or erase the original failure. Other
macOS variants and the independent Windows replay can proceed.

Resolved 2026-10-28 for the retained-package regression workflow. Two additional
ordinary launches fail after 30.158 and 34.038 seconds with complete cleanup.
The final exact-process sample shows AppKit waiting in
`promptToIgnorePersistentStateWithCrashHistory` and `NSAlert runModal`, before
application setup. Its loopback test driver is already listening. The sampled
failure and both earlier timeouts remain preserved.

The retained identifier has crash history; the other three architecture/mode
variants pass. A fresh package identity was considered, but its release build
cache is absent. Apple's documented `ApplePersistenceIgnoreState` default is
intended for automated tests and redirects restorable state to a temporary
location. The private regression applies it only through the exact synthetic
process's launch arguments, without a persistent preference write. The expected
temporary scope must first be absent and is included in owned cleanup. The same
retained ARM release package then passes its full lifecycle in 43.018 seconds,
including held progress, cancellation, recovery and exact cleanup. Package bytes
and all frozen repository inputs remain unchanged. This corrects the test workflow;
no production window-restoration or database behavior changes. See
[Apple's AppKit notes](https://developer.apple.com/library/archive/releasenotes/AppKit/RN-AppKitOlderNotes/).

## D385: copied macOS follow-up label overstates its executed case count

Found 2026-10-28 during independent regression review. A private follow-up runs
exactly the two Intel variants, but its copied final console sentence says three.
The typed receipt correctly contains two cases. Preserve that console output and
do not use its label as matrix evidence. The independent final review requires
exactly four distinct architecture/mode pairs, verifies each actual successful
case and cleanup, and separately retains all three failed ARM release attempts.
The later single-case runner has its exact label. Resolved for this evidence
classification; no unexecuted case is counted or test result changed.

## D382: draft collection embeds an oversized source map in its command line

Found 2026-10-28 during review of deferred diagnostic collection. The first draft
embeds all 670 source hashes in an encoded command, producing 269,498 characters.
The conservative 30,000-character admission control rejects it before remote
execution. The original helper and failing size receipt remain under
`.local/windows-packaged-progress-runtime-20261028/`.

The correction pins the already transferred matrix by its exact SHA-256, then
reads its source map and checks every remote source file. This retains the complete
source guard while reducing the command to 3,882 characters. Controls verify the
argument bound, exact matrix binding and local map-mismatch refusal. The actual
deferred read and independent review remain required; no runtime pass is claimed.

Resolved 2026-10-28 for the bounded collection command. The fresh actual scope
executes deferred read-only collection successfully on its first attempt after
verified terminal network restoration. Independent review confirms exact source
and target binding, immutable deferred execution receipt, all 27 archive files
and complete native/account/network/cloud cleanup. No mutation is replayed. The
original oversized draft remains rejected and preserved. D379's earlier SSH
failure cause and D380's failed lifecycle remain unresolved.

## D383: overlapping verification graphs race on generated library declarations

Found 2026-10-28 while native and static/browser graphs run concurrently in the
same checkout. Both invoke the library build, which removes and recreates its
`dist` output. The native graph observes missing/partial core declarations and
fails its platform dependency build. Its original log remains in
`.local/windows-packaged-progress-runtime-20261028/probe-native-gate.log`.

Resolved for this verification invocation by running the shared-output graphs
sequentially. The static/browser graph passes all 22 tasks uncached, including
29 browser cases. After it exits, the native graph passes all five tasks with four
cached dependencies and 23 fixture controls. No product source or test expectation
changes. Do not launch independent task graphs concurrently when they write the
same generated outputs. The initial focused browser command also ran outside its
owning workspace and could not find the installed binary; the unchanged workspace
invocation passes all five cases. Both failed attempts remain recorded.

## D367: optional task diagnostics refuse an actively written Windows stream

Found 2026-10-27 during actual ordinary-session observation. Adding console
diagnostics through `ReadAllText` fails because its sharing mode conflicts with
the running task's open output stream. Observation 5 remains failed with both
streams and its terminal receipt preserved; this does not establish a workload
failure. The exact reader is retained under the private runtime directory.

Use an explicitly shared, bounded read for active diagnostics and require a new
actual observation. Do not erase the failed read or infer a desktop result from
successful account setup.

Resolved 2026-10-28 for the active-stream observation boundary. The corrected
reader opens each stream with explicit read/write sharing, bounds both its initial
size and actual read, and closes the reader and stream independently. Fresh actual
observations 5 and 6 in the corrected runtime both exit zero while the ordinary
task is running. Both diagnostic stream fields are present and empty; observation
6 sees the controller waiting for isolation. This proves compatible active-stream
reads for those observations, not a successful application lifecycle. Observation
4's separate timeout remains failed. The original sharing violation and streams
remain preserved in the preceding runtime scope.

## D378: validation admission unnecessarily requires AC power

Found 2026-10-27 during review of the interrupted parent-build workflow. The
private wrapper requires AC power and both idle-sleep and AC-only system-sleep
assertions. A later power-source change holds the next attempt, then ends the
workflow through guarded cleanup even though the admitted native suite passes.
Battery charge is not the failing condition. This extra admission prerequisite
is not a migration product requirement.

The installed operating-system documentation states that idle-sleep prevention
works without an AC restriction; only the supplemental system-sleep assertion
requires AC. Require an owned bounded idle-sleep assertion through validation and
cleanup, record power source as telemetry, and retain the existing independent
cloud deletion deadline, dual-clock workload limits and ownership checks.
Preserve the earlier interruption and passing native evidence. Verify rejection
of the original battery observation, corrected admission on either power source,
actual idle-only assertion lifetime and removal, then fresh workflow admission.
Do not claim that an idle assertion prevents lid closure or forced system sleep.

Resolved 2026-10-27 for the power-admission rule. Evaluating the preserved wrapper
against a battery observation reproduces refusal. The corrected wrapper admits
both AC and battery observations. A native `caffeinate -i` control holds only the
owned idle-sleep assertion for 31.108 seconds, with aligned elapsed clocks, then
verifies its removal. These are portable power-source controls plus an actual
idle-assertion control; no actual battery-powered long workflow is claimed.
The fresh build wrapper verifies its owned idle assertion and begins preflight.
The future ordinary-runtime wrapper uses the same corrected rule. All cloud
deadline, ownership, source, artifact and completion guards are unchanged. The
prior interrupted workflow remains incomplete and independently cleaned up.
Private controls: `.local/windows-packaged-idle-build-20261027/power-admission-controls.json`.

The subsequent complete build provides actual continuation evidence across a power
transition: fifteen observations span 19.353 minutes on battery, the original-root
package starts and finishes in that interval, and all five variants pass. The
controller completes in 60.448 minutes with typed completion, independent cloud
absence and removed power assertions. All 49 active observations retain the owned
idle assertion. The original interrupted scope remains incomplete.

## D377: framework-parent cases fail before their intended security assertions

Found 2026-10-27 after D376's corrected probe passes actual Windows Clippy.
The complete twenty-method location suite runs in 155.512 seconds and reports
three failing subcases and one error. The initial `app-parent` acquisition returns
`Invalid local storage` for each leaf-security subcase, before changing any leaf
ACL. The held-parent case receives empty output and fails JSON decoding. The
foreign-write parent case, existing location cases and both full initialization
methods pass. The full attempt exits 1 after 227.090 seconds; no package is built.

Preserve the failed suite and raw diagnostics. Compare the synthetic parent's
owner and inherited ACL with the measured ordinary-account application parent
before changing product policy or fixture setup. The administrative fixture's
default owner is a candidate, not an established cause. Keep private leaf checks,
hostile-parent refusal and the full twenty-method requirement unchanged.

Native scope cleanup and five complete cloud absence queries pass. The controller
exits -2 after 18.568 minutes, and temporary power assertions are removed. The
ordinary-account diagnostic independently confirms that the real parent belongs
to its user and has an unprotected inherited DACL. The candidate fixture correction
sets only a fresh synthetic parent's owner to that user, retaining exact access
and group descriptors and protection flags. It first reproduces refusal for an
administrator-owned parent and records five transitions for native review.
All five local native and 21 static tasks pass, including 514 unit cases; actual
Windows owner-transition and complete suite evidence remain required.

Resolved 2026-10-27 within the native fixture boundary. The fresh complete suite
passes all twenty methods in 277.722 seconds. All five recorded parents begin
with Administrators ownership; the original acquisition refuses each before
creating a database or altering its ACL. Changing only the owner to the current
user preserves the exact access/group descriptor and both unprotected flags.
The inherited-parent/WebView case, both locks, hostile-parent refusal and all
three unprotected private-leaf refusals then pass. Both full initializations and
all native scope absence checks pass. The attempt exits zero after 386.583 seconds.

Independent review verifies the complete receipt and unchanged 670-input map.
AC power is lost during the admitted suite; no subsequent package attempt starts.
A bounded hold resumes and interrupts only the exactly identified sequence,
allowing the controller to clean up. The controller exits -2 after 28.938 minutes;
five complete queries confirm cloud absence and temporary power assertions are
removed. The full build workflow remains incomplete. The failed earlier suite
is retained, D370 still requires packaged startup evidence, and no acceptance
row advances. Private evidence: `.local/windows-packaged-parent-build-20261027/`.

## D376: Windows location probe fails the required native lint gate

Found 2026-10-27 in the fresh AC-powered build scope. Preparation passes all
97 native policy tests, source verification and pinned resource preparation.
The first location attempt fails Clippy's denied `manual_range_patterns` lint
at `probes/windows-locations.rs:13`: its new `2 | 3 | 4` argument-count pattern
must use `2..=4`. The attempt exits 1 after 59.782 seconds, before any location
test or package build. Collection succeeds and preserves the remote transcript.

Retain the original source, failed gate and collected transcript. Correct only
the equivalent pattern after independent cloud cleanup ends the source freeze,
then require local checks and fresh actual Windows validation. Do not suppress
the lint or treat preparation as the twenty-case location result.

Guarded cleanup completes in 17.315 minutes with five independent cloud absence
queries and both temporary power assertions removed. Local Windows-target Clippy
reproduces the exact original failure. The equivalent `2..=4` correction passes
library and all available probe analysis for both Windows compiler targets, five
native tasks and 21 static tasks, including 514 unit cases and the unchanged
67-file four-metric coverage gate. Actual Windows execution remains pending.
The first independent failure review wrongly expects native stderr inside the
PowerShell transcript; preserve that failed review. Corrected review verifies
the direct native diagnostic and completed transcript markers separately.

Resolved 2026-10-27 for the probe lint boundary: actual Windows Clippy passes
with warnings denied in 19.950 seconds against the corrected source. Both local
Windows-target analyses and full local native/static gates also pass. The later
twenty-method suite fails under D377; no complete native-suite or package success
is inferred. Original source, failed native/local diagnostics and the first
failed review remain preserved.

## D374: cloud ownership guard cannot validate the shorter absolute deadline

Found 2026-10-27 during fresh bounded build-host admission. The controller creates
an instance with an absolute deletion timestamp at its original 75-minute bound,
but the shared ownership schema requires a two-hour maximum-duration field.
The exact instance is rejected both before workload admission and during guarded
cleanup. The controller exits 1, and an independent absence query correctly
reports the remaining resource. No source upload or application test executes.
All original guard failures, the failed absence query and the frozen source map
remain under `.local/windows-packaged-correction-build-20261027/`.

An isolated correction requires an explicit expected start and termination time,
a positive interval no longer than 75 minutes, the matching observed instant,
automatic restart disabled, deletion at expiry, and all existing ownership,
disk, network and service-account checks. A competing duration/timestamp is
refused. Legacy two-hour scopes retain their exact existing contract. Four of
62 controls fail against the original; all 62 corrected controls pass with
per-file 100% statements, branches, functions and lines. The actual exact-deadline
guard passes, and the owned VM and boot disk are deleted. A subsequent owned
subnet deletion times out after 300 seconds; its streams and unconfirmed result
are retained, and fresh complete queries govern recovery. Final cloud absence,
integration, local gates and a new fresh scope remain pending. Never reuse this
failed host or reinterpret the admission failure as a native result.

Resolved 2026-10-27 for the exact deadline ownership boundary. Fresh complete
queries show the timed-out subnet deletion completed; the remaining network is
re-observed against its original identity and deleted. Five complete independent
queries confirm VM, disk, firewall, subnet and network absence. The source freeze
ends with the failed workload still failed. The controller and failed absence
query remain unchanged, including the subnet command timeout.

The correction is integrated with 62 passing focused controls, 514 unit cases
and all 21 static tasks uncached. All 67 pure TypeScript files meet per-file
four-metric 100%. The integrated command accepts the retained actual observation
and refuses four unsafe variants. Fresh controller, command and observer callers
now supply the exact ledger deadline; their expectation also passes the retained
actual observation. No new cloud operation is used for that replay. Native
application builds and runtime validation require a new fresh scope; no product
acceptance advances. See the [deadline evidence](../plans/migration/evidence/03.3-cloud-absolute-deadline.md).

## D373: original-root control expects a driver after setup rejects the directory

Found 2026-10-27 during review of the D358 control. Its original application and
fixture both select the shared WebView directory. Fixture setup inspects that
directory before driver readiness, so unknown WebView contents cause setup
refusal before the control can issue its planned bootstrap request. The old
control therefore waits for an unreachable driver. This is a source-supported
candidate, not an executed native control failure.

Require the specific installation-state setup refusal, a nonzero application
exit, actual new WebView contents, byte-identical reserved metadata, absent
credentials and absent database. Keep unreserved-fixture refusal distinct and
reject generic storage errors. The original control remains preserved; actual
packaged rejection and cleanup are still required.

Dismissed 2026-10-27 by reading the full installation inspection contract:
unknown-directory enumeration occurs only when no committed record exists. This
control first commits its synthetic reservation, so setup accepts that record and
the supervisor performs the later strict content refusal. The original control's
bootstrap assertion is correct. The proposed setup-refusal rewrite is discarded
and preserved privately; all three public fixture files are restored byte-for-byte.
No native execution or new passing control is claimed by this dismissal. D358
remains open for actual original-root rejection after the D370 prerequisite fix.

## D363: direct Windows package preparation omits frontend build

After the PE-reader correction, the actual debug instrumented attempt reaches
Tauri and fails because the clean workspace has no desktop frontend assets.
The direct prepare-only path builds native probes but never runs the frontend
graph. Preserve attempt 3 and its diagnostic under
`.local/windows-packaged-build-20261026/`. No MSI was produced.

The correction runs the existing desktop Turborepo build through the guarded
local task runner before packaging. It retains the current frontend version
and compiled source. Require a guarded source transition, actual Windows build
and package inspection; the original missing-assets failure remains evidence.

Resolved 2026-10-27 for native package preparation. The exact guarded correction
passes all four actual Windows debug/release instrumented and ordinary MSI builds.
Each archive has 720 independently verified files; all variants pass native
analysis and package/resource/privacy checks, and ordinary variants prove test
driver absence. Six native absence checks, five publication controls, typed
completion, controller exit zero and five independent complete cloud queries
pass. The original failed attempt and source transition remain preserved.
Interactive lifecycle and release redistribution are separate pending obligations.

See the [packaged continuation](../plans/migration/evidence/03.3-windows-packaged-lifecycle.md).

## D362: Windows package builder omits the native PE reader

The first actual debug instrumented package attempt fails before MSI creation.
Both resource audit calls omit the required PE reader keyword argument, so the
Windows subprocess attempts to execute `None` and raises `WinError 2`. The
71.111-second failed attempt, exact source and traceback remain under
`.local/windows-packaged-build-20261026/`. No package success is inferred.

The correction supplies the configured pinned LLVM reader at both call sites.
Record the exact guarded source transition and rerun the actual Windows matrix
within the existing session bounds. Package checks and cleanup remain required.

Resolved 2026-10-27 for native package preparation. The exact guarded correction
passes all four actual Windows debug/release instrumented and ordinary MSI builds.
Each archive has 720 independently verified files; all variants pass native
analysis and package/resource/privacy checks, and ordinary variants prove test
driver absence. Six native absence checks, five publication controls, typed
completion, controller exit zero and five independent complete cloud queries
pass. The original failed attempt and source transition remain preserved.
Interactive lifecycle and release redistribution are separate pending obligations.

See the [packaged continuation](../plans/migration/evidence/03.3-windows-packaged-lifecycle.md).

## D360: application compilation exhausts storage after capacity preflight

Found 2026-10-26 during packaged-application preparation after verified backend
commit `2b41d76`. The bundled application analysis begins after a ten-GiB free-space
check, then dependency archive, object and temporary-file writes report storage
exhaustion. The verification process exits 120 without its terminal JSON receipt.
Neither instrumented analysis nor command tests run. No packaged runtime result
exists. Preserve the original compiler log and absent-receipt observation under
`.local/windows-packaged-preparation-20261026/`; the completed backend and its
independent cloud cleanup remain verified.

Review remaining inactive rebuildable caches, retain all source and evidence,
reduce compiler concurrency and monitor local capacity before retrying in a
separate attempt. Do not treat the capacity preflight as a guarantee or infer a
passing application check from earlier backend verification. Resolution requires
the complete unchanged application checks and honest preservation of this failure.

Resolved 2026-10-26 for application compiler preparation. Inactive caches from
prior isolated validation workspaces are removed while preserving source, raw
logs, receipts, top-level executables and package artifacts. The separate retry
uses one compiler job, the retained foundation build cache and a three-GiB
capacity stop condition. Bundled and instrumented analysis plus the existing
command tests all pass against unchanged application inputs. Observed free space
stays above twelve GiB. The original failed compiler log, exit 120 and missing
terminal receipt remain preserved. No native Windows package result is inferred.

## D356: local disk exhaustion interrupts validation and automatic cleanup

Found 2026-10-26 during the integrated worker replay. Local storage exhaustion
stops the Windows controller before native admission and prevents its cleanup
query and terminal receipt from being written. The simultaneous x64 Linux build
fails, and the container service reports an I/O error during cleanup. Neither
attempt supplies passing native evidence. The earlier ARM run passes all twenty
applicable lifecycle methods and independently removes its container.

Preserve the Windows controller traceback, unchanged 661-input map and terminal
observation under `.local/windows-worker-validation-20261026/`, and the Linux
build and cleanup diagnostics under `.local/database-baseline/`. Only inactive,
rebuildable compiler output is removed to recover space; source, logs, receipts,
resources and packaged artifacts remain. Complete guarded cleanup from each exact
ownership ledger, independently verify absence, then require adequate local
capacity before any fresh run. Never revive the terminal Windows host or turn
either failed attempt into a pass.

Resolved 2026-10-26 for this interrupted verification scope. Exact ledger-owned
cloud cleanup and independent five-kind absence pass for the failed host; the
failed container is independently absent after service recovery. The fresh x64
replay passes all twenty applicable methods. A separate Windows session passes
the ten-GiB capacity prerequisite, all twelve supervisor/worker methods, fifteen
adoption methods, three negative controls, typed completion and independent cloud
cleanup. The original storage failures and missing terminal receipt remain failed
evidence; neither failed attempt was reused or reclassified.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D355: native fixture teardown masks the expected exit refusal

Found 2026-10-26 in the redundant-credential-read weakened-source control. The
actual supervisor fixture first raises the intended response-unavailable
assertion. Its output pipe has closed while `poll()` still reports a running
process; teardown writes to stdin and Windows returns invalid argument. This
replaces the intended failure with an error. The strict control correctly
rejects one error instead of the required one failure. The second control does
not run. Preserve the original source, traceback and failed receipt under
`.local/windows-supervisor-corrected-20261026/`.

The one original/fallback scope pair, owned credentials, private source copy and
all five account/profile resources are absent. Confirm process exit when output
closes and handle a closed stdin only with independent exit confirmation; do not
swallow arbitrary I/O errors or broaden the expected native result. Repeat the
complete suite and both controls before claiming corrected verification.

Resolved 2026-10-26. Output EOF now requires independent exit confirmation;
closed stdin is accepted only after bounded confirmed exit. Four permanent
portable controls pass, with the original one-failure/two-error result preserved.
The complete native twelve-method suite and all three weakened-source controls
pass. The redundant-read and live-PID controls each produce exactly one failure
and no errors; the pre-schema control produces exactly two intended subtest
failures and no errors. Native credentials, owned processes, scopes and account
resources are absent, with final independent cloud cleanup verified.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D353: installation-change fixture writes noncanonical metadata

Found 2026-10-26 in the first corrected-host supervisor run. All eight methods
execute, but the installation-change subcase receives invalid metadata instead
of reaching the intended identity-change refusal. The fixture writes JSON with
spaces; the installation parser requires exact canonical encoding. Preserve the
failed receipt, raw assertion and original source under
`.local/windows-supervisor-corrected-20261026/`. All thirteen scope pairs, owned
credentials and temporary account/profile resources are independently absent.

Use compact, sorted JSON without broadening the accepted errors. A guarded
one-file transition also strengthens D352; repeat the full native suite and
retain both source maps before resolving either finding.

Resolved 2026-10-26. The complete corrected twelve-method native replay
exercises the canonical installation-change record and rejects the changed
identity without granting shutdown authority. Original failed receipts, source
maps and the guarded one-file correction remain preserved. All original/fallback
scopes and native credentials are absent; complete controls and independent
session cleanup pass.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D352: partial-record cancellation fixture can cancel before observation

Found 2026-10-26 during source review while the frozen supervisor suite runs.
Its partial-record case waits for the first `Recovering` progress event, which
occurs before the record observer. Cancellation can therefore pass without
establishing that an incomplete record was read and the wait path entered.
This is a verification gap, not an observed production failure. Preserve the
original fixture and review under
`.local/windows-supervisor-preparation-20261026/`; any result from that source
retains its original assertion scope.

Synchronize on the existing second recovery checkpoint, after observation, then
send cancellation and release that checkpoint. Verify exact retained record
bytes and refusal through the actual native caller. The corrected native replay
contains this stronger case; its result must pass before resolution.

Resolved 2026-10-26. The fixture waits at the second recovery checkpoint,
after reading the partial process record, before requesting cancellation. The
complete twelve-method native replay verifies refusal and unchanged record bytes.
All three negative controls and independent cleanup pass; the earlier weaker
observation scope remains explicitly retained.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D351: supervisor-only helper breaks the resource-only Windows build

Found 2026-10-26 on the first supervisor validation host before native fixture
admission. Warning-denying resource-only analysis rejects `adopt_observed` as
unused because its sole consumer requires `local-baseline`. Local Windows checks
included that feature and therefore missed the required smaller configuration.
The controller exits one and removes its resources; independent absence must be
checked separately. No supervisor fixture ran and this remains failed evidence.

Preserve the exact source map, compiler output, controller and cleanup receipts
under `.local/windows-supervisor-validation-20261026/`. Compile the private helper
under its consumer's feature gate and require both resource-only and baseline
builds on both Windows targets. The fresh corrected host must pass the original
resource preparation path as well as the native scenarios before resolution.

Resolved 2026-10-26. The helper is gated by its sole consumer's baseline
feature. Both Windows compiler targets pass resource-only and baseline analysis,
all sixty ownership controls, and the isolated missing-feature negative control.
The fresh native host passes resource preparation, both complete positive suites,
all three negative controls and independently verified cloud cleanup. The first
host's build failure remains failed and no fixture result is inferred from it.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D350: fresh server can survive before its adoption marker commits

Found 2026-10-26 during supervisor source review. This is a source-supported
crash-window candidate, not an executed failure. The supervisor creates a
persistent server before initializing the shared schema and installation marker.
If its owner exits in that interval, the next launch correctly refuses adoption
because the required authenticated marker is missing, leaving startup unable
to resume through the normal path.

Preserve the current creation/adoption requirements and the reviewed source
hashes under `.local/windows-supervisor-preparation-20261026/`. Do not weaken
marker authentication or authorize shutdown from a process record. Investigate
retaining creation-time job ownership during fresh schema initialization, then
releasing that guard only after authenticated marker/identity commitment. Keep
existing completed installations and authenticated survivors on their established
supported shutdown path. Actual pre-schema crash, recovery and refusal evidence
is required before complete supervisor acceptance.

Resolved 2026-10-26 for the fresh initialization crash window. Creation-time
job ownership remains until shared schema, application identity and durable ready
metadata are committed. Both original and fallback native pre-schema owner-crash
cases observe the exact server exit, retain the same installation metadata and
recover successfully. Disabling that guard produces the two required native
subtest failures, with no errors. Completed authenticated adoption and supported
shutdown retain their previous policy; all fifteen adoption methods pass.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D349: draft stale-record fixture applies directory security to a regular file

Found 2026-10-26 during source review before Windows supervisor execution.
The new fixture calls the existing directory-only ACL constructor for a
regular `postmaster.pid` file. This can fail setup before testing stale-record
or refusal behavior; no actual Windows outcome is claimed. The original
fixture and review are preserved under
`.local/windows-supervisor-preparation-20261026/`.

Use the established file ACL API to set and independently verify the synthetic
file's current-user owner, preserving its inherited private data-directory
permissions. The correction is in the working fixture. Actual stale-record,
foreign-PID/path, malformed and partial-record scenarios must pass before this
finding is resolved.

Resolved 2026-10-26. The fixture uses and independently verifies file ACLs
for synthetic process records. The complete native twelve-method suite reaches
stale-record recovery, foreign process/path refusal, malformed records and the
synchronized partial-record case in their intended scopes. All owned native
resources and cloud resources are independently absent. The initial draft and
source-supported finding remain preserved.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D348: prepared supervisor can lose confirmed initialization and unpin startup observation

Found 2026-10-26 during source review of the private Windows supervisor
preparation after `d44cdd8`. This is not an executed Windows failure or a shipped
application behavior. The prototype rereads the supervisor credential after
successful initialization but before publishing `cluster-ready`; a transient
keychain failure can leave confirmed completion recorded as uncertain. Its
starting-server loop also polls process metadata without retaining the observed
process object through readiness and authenticated admission.

Preserve the original prototype and findings under
`.local/windows-supervisor-preparation-20261026/`. Retain the verified serving
credential and give initialization a separate zeroizing owner. Keep a verified
process observation through admission, including the expected port and cached
installation record, and reject changes before shutdown authority exists.
Stale-record recovery must prove complete process absence and let PostgreSQL
perform its own startup lock recovery; the application must not delete the record.
Private corrections and compiler checks are in progress. Actual native
initialization, cancellation, refusal, restart and adoption evidence remain
required before resolving this entry.

Resolved 2026-10-26 for the supervisor backend. Initialization consumes a
separate zeroizing secret while the confirmed serving credential remains held.
Starting-process observations retain verified native process identity, port and
installation metadata through authenticated admission. All twelve native methods
pass, including original/fallback stale-record recovery and four observation
changes. The redundant-read and live-PID mutants are rejected at their exact
assertions. PostgreSQL owns stale-file replacement. All fifteen adoption methods,
three negative controls and independent cleanup pass. Packaged application
composition remains a separate required increment.

See the [complete supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## D354: isolated macOS regression omits its receipt directory

Found 2026-10-26 during the unintegrated Windows-worker regression preparation.
All 21 macOS methods run, but native-keychain cleanup cannot write its receipt
because the isolated source copy lacks `.local/database-baseline/`. The preceding
credential and socket cleanup assertions succeed; the receipt error prevents
final removal of that one owned fixture. This is failed verification preparation,
not an observed application failure. Preserve its raw result under
`.local/windows-worker-preparation-20261026/`.

Independently recheck both owned credential targets, database record and socket
absence before removing the exact marker-owned fixture. Create the private
receipt directory before replaying all 21 methods; do not reinterpret the first
run as passing or alter the unchanged macOS assertions.

Resolved 2026-10-26 for isolated verification preparation. Both credential
targets, database record and socket namespace were independently absent before
the exact marker-owned fixture was removed. Creating the private receipt
directory allows the unchanged suite to complete: all 21 distinct methods pass
in 94.767 seconds, with no new temporary scopes and an independently verified
native-keychain cleanup receipt. The original 94.832-second failed run remains
failed. No production behavior or macOS test assertion changed.

## D347: legacy Windows fixture exits do not require complete execution

Found 2026-10-26 during review of the metadata-writer replay.
`scripts/check-windows-locations.py` uses only `result.wasSuccessful()` for its
exit code. The same final predicate appears in resource preparation, fallback,
data-directory, initialization-process and password fixture runners. The database
runner adds count/skip checks but does not explicitly refuse expected failures.
A skipped or expected-failure suite can therefore exit successfully; an empty
or interrupted suite can also satisfy the simpler predicate. These are source
findings; no new false native feature success is claimed.

The current writer's collected output independently shows all 22 storage/metadata,
eight ownership-evidence and 17 location results as distinct `ok` entries, with
exact total counts. The private completion reviewer now requires those entries,
so the current actual run is not inferred from the weaker exit predicate.
Server/adoption receipts retain the D343 completeness guard. Preserve the active
frozen session and its failures. Correct the remaining reusable runner boundary
and prove its refusals before integrating the supervisor; do not treat skips,
expected failures, empty or incomplete execution as passing native evidence.

Resolved 2026-10-26 for native result accounting. The unchanged location entry
reproduces exit-zero acceptance of skips, expected failures, empty suites and
incomplete runs. A shared complete-result runner now governs eleven Windows
entry points. Seven new controls and the existing eleven receipt controls pass;
a deliberately weakened copy is rejected by all four actual-entry refusal
controls, with temporary scopes/source absent and repository inputs unchanged.
The native/static graphs pass. All 106 native implementation inputs remain
unchanged; no new Windows feature or packaged result is inferred. Original
source and failure evidence are retained. See the [suite-completeness evidence](../plans/migration/evidence/03.3-windows-suite-completeness.md).

## D346: prepared writer fixtures can miss the intended publication boundary

Found 2026-10-26 while reviewing the unique metadata-writer increment. The
initial private fixture always creates its data directory after a committed
record, so later stages or interrupted recovery would fail on the existing
directory. Its initial collision case installs conflicting metadata before
acquisition, allowing location admission to reject it before writer publication.
These are source-review findings, not previously executed Windows failures.

A further review finds that passing an unchanged `FileSecurity` object from one
file directly to `File.SetAccessControl` does not copy its ACL. The proposed
collision file could retain inherited security and fail for the wrong reason.
The [documented copy contract](https://learn.microsoft.com/en-us/dotnet/api/system.io.file.setaccesscontrol?view=netframework-4.8.1)
requires a destination security object with modified sections.

The first actual Windows run executes all 17 location methods with two errors
in the initial-record collision setup, one at each selected location. Two
focused diagnostics reproduce them. The ACL readback adds only `AI`, the DACL
auto-inherited processing flag; owner and all ACEs are identical. Exact string
comparison therefore rejects the intended fixture before publication. The
[descriptor format](https://learn.microsoft.com/en-us/windows/win32/secauthz/security-descriptor-string-format)
and [control flags](https://learn.microsoft.com/en-us/windows/win32/secauthz/security-descriptor-control)
distinguish that flag from protected-DACL enforcement. All original/fallback
scopes from the failed run and both diagnostics are independently absent.

The corrected fixture reopens existing data through the checked native boundary,
injects collisions while the same staged writer remains held, and copies only
Access/Owner sections through a new security object. Readback requires a protected
DACL and exact binary descriptor equality after clearing only the auto-inherited
processing bit in comparison objects. Negative controls retain owner, protection
and permission distinctions. Both
record bytes and file identities must remain unchanged after publication refusal.
The original fixture findings and original ACL-copy source are retained under
`.local/windows-writer-preparation-20261026/` and
`.local/windows-writer-validation-20261026/`. Actual original/fallback and
ordinary-account writer verification is pending; keep this entry open until
those scenarios and independent cleanup pass.

Resolved 2026-10-26. The corrected full native run passes all 17 location methods,
including both initial/predecessor collision cases at original/fallback locations.
All three writer methods then pass under an authenticated ordinary account.
Record bytes and identities remain unchanged after publication refusal; all
owned scopes are absent. Complete adoption regression, final native absence,
typed completion and independent five-kind cloud absence pass. The original
failed 17-method run, both expected-failure diagnostics and guarded one-file
source transition remain preserved. See the [writer evidence](../plans/migration/evidence/03.3-windows-metadata-writer.md).

## D344: partial cloud lists can be accepted as resource absence

Found 2026-10-26 during the Windows session cleanup preflight after `9e4ec82`.
An existing refreshed account returns exit zero and `[]` for instance and disk
queries while stderr reports missing list permissions. The private preflight
accepts those two observations before the firewall query fails nonzero. No
controller, VM or other new resource starts. The initial account-selection read
also incorrectly treats the empty array as successful access. Neither query
establishes access or resource absence.

Source review finds the same exit-status-only admission in
`packages/native-probe/cloud-native-probe.py`: cleanup can treat a partial empty
instance list as absence before proceeding to its disk/network checks. Preserve
the denied queries and failed preflight under
`.local/windows-adoption-continuation-20261026/`. Require complete, validated
command evidence before selecting exact run resources or claiming absence.
Correction, local controls and historical-receipt review are in progress.

Resolved 2026-10-26 for the native controller. The shared pure guard requires
complete command receipts before exact run-name selection; cleanup queries force
warnings to remain visible and avoid empty-filter notices by listing without a
filter. Eighteen policy cases, six real-boundary controls, the focused integration
case and all 21 static tasks pass. Both weakened-guard refusals fail as expected.
The actual denied zero-exit query is rejected by the new guard. All 67 pure
TypeScript files retain per-file four-metric 100%. Historical query-log review
finds no corresponding partial/permission warnings in the six prior sessions.
Fresh successful cloud validation remains blocked by account authentication and
permissions. D345 separately retains the unrelated iOS verifier candidate.
See the [cloud-query evidence](../plans/migration/evidence/03.3-cloud-query-completeness.md).

## D343: native receipt can accept incomplete test execution

Found 2026-10-26 during review of the Windows adoption receipt boundary after
`2dc3afe`. Three portable controls reproduce false success when fixture scope
state exists: an empty selected suite, a test marked as an expected failure,
and a suite reporting two cases while running only one. Each returns zero and
publishes `passed` after cleanup succeeds. Cleanup success does not establish
that the required native cases executed successfully.

The original eleven-method control run fails at all three new acceptance
assertions; its log is preserved under
`.local/windows-adoption-receipts-20261026/`. No prior native result is relabeled:
the recorded full replays retain their measured case counts and failures.
Require a positive expected count, an exact executed count and no expected
failures, while still recording owned cleanup independently. Corrected portable
and dependency-gate verification was pending at discovery. D338 stays open.

Resolved 2026-10-26. The runner records the expected test count before execution
and requires a positive, exact completed count without expected failures.
Cleanup remains independently verified. Eleven portable control methods pass,
including all three reproduced refusals and their exact receipt fields. All five
native tasks and all 21 static tasks pass; the two local Windows skips remain
unavailable native evidence. Original failure logs remain preserved. Actual
Windows replay is blocked by interactive cloud reauthentication; this portable
receipt correction does not establish native adoption acceptance or resolve D338.
See the [receipt evidence](../plans/migration/evidence/03.3-windows-receipt-completeness.md).

## D342: Windows ownership compiler controls are absent from repository gates

Found during the 2026-10-25 continuation from `1fabd78`. The thirteen recorded
adoption lifetime controls run from private session scripts; a fresh checkout
cannot execute them through a repository command. Existing native tests verify
observed ownership behavior but do not enforce the compiler's retention of the
installation, data, resources and environment through the shutdown destructor.
The private passing results remain valid for their measured revisions, not an
automated regression gate. Public metadata mutation also needs executable
controls preserving its exclusive lease requirement before writer composition.

Add an isolated, offline compiler gate using actual production types, valid
orders, exact expected borrow diagnostics and a removed-destructor control.
Restore copied source and reject unrelated compiler failures. Retain the native
execution requirements and D338 separately; compiler proof cannot pass them.

Resolved 2026-10-25. The committed offline compiler gate verifies thirty
controls for created/adopted lifetimes and exclusive metadata writes on both
Windows compiler targets. Eight portable controls reject misleading compiler
evidence. A separate whole-gate run with the shutdown destructor removed is
rejected at the exact premature-release fixture and preserves a failed receipt.
Temporary source copies are absent and production inputs remain unchanged.
The native/static gates pass. Adoption validation now depends on the uncached
ownership task; Windows CI invokes the same command but has not run remotely.
No production behavior changes, D338 resolution or native Windows acceptance
are inferred. See the [ownership evidence](../plans/migration/evidence/03.3-windows-ownership-gate.md).

## D341: mapping diagnostic control can retry removal before verifying its injected denial

Found 2026-10-25 during review of the uncommitted D338 diagnostic continuation.
The new mapping control releases any acquired view and mapping in `finally`,
then removes an existing positively owned scope. That second removal is not
conditional on establishing the deliberate Windows error 5 and its fresh failure
receipt. An earlier setup or observation failure could therefore enter cleanup
without proving that the injected mapping was the observed obstacle.

This is a test-control source finding, not a new occurrence or explanation of
D338. The initial actual mapping case passes its expected-denial assertions;
that success does not cover this failure branch. Require the verified deliberate
denial before the control's second removal, preserve unexpected failures and add
a portable early-failure refusal control. Keep the active native source map
frozen, then verify the correction against a separately recorded source map.

Resolved 2026-10-25. A portable early-setup failure control detects exactly one
unwanted second removal call in the original fixture. The corrected fixture
requires its verified deliberate denial before another removal; it still releases
only handles it actually acquired. The same control then passes without a second
removal. All ten portable receipt/diagnostic controls pass in the main checkout
and on Windows. The corrected ten-method fallback replay, both ordinary-account
diagnostic methods and independent native absence audit pass. The first source
map and its actual results are preserved separately from the guarded two-file
correction. This fixes the new test control only; D338 remains unexplained. See
[deletion observations](../plans/migration/evidence/03.3-windows-deletion-observation.md).

## D336: observed directory lookup does not inspect every ancestor

Found in the authenticated-adoption source review on 2026-10-24.
`WindowsDataDirectory::verify_observed_path` validates the local-drive spelling,
opens the complete observed path and checks the final directory and physical
identity. Unlike installation acquisition, that lookup does not inspect and pin
each observed ancestor before descending. The final no-reparse flag does not
establish that intermediate components were ordinary directories, and a lexical
drive name alone does not establish a fixed local drive.

This is a source-review candidate; the current native suite covers path spellings
and different directories but does not establish junction-ancestor refusal.
Retain the active frozen-source receipts. Add native alias/ancestor refusal
coverage, use checked relative descent and fixed-drive admission for observations,
and preserve the physical identity comparison before closing this finding.
No complete adoption or phase acceptance is granted by the current path cases.
The [native object-attributes contract](https://learn.microsoft.com/en-us/windows/win32/api/ntdef/ns-ntdef-_object_attributes)
specifies relative roots and refusal of reparsing during name resolution; the
existing installation walk already applies that boundary.

Resolved 2026-10-25 for observed-path admission. Installation acquisition and
observation now share the fixed-drive, handle-relative walk; each checked
ancestor stays pinned through the final physical identity comparison. The lease
retains the OS-known fallback anchor and observations never create directories
or take another lock. Focused, ordinary-account and final native replays refuse
same-physical-directory junction ancestors and leaves for both selected roots,
while spelling variants remain accepted and live-server records remain intact.
The weakened-walk control produces two exact junction-acceptance failures.
The complete final replay passes fifteen methods; all twenty-two original and
fallback scopes and the independent native audit are clean. Compiler, lifetime
and local gates pass. The original finding is retained above; D338 and complete
supervisor/phase acceptance remain separate. See the
[recovery evidence](../plans/migration/evidence/03.3-windows-adoption-recovery.md).

## D340: junction refusal fixture initially creates a nonempty alias

Found in source review on 2026-10-25 before native execution. The first fixture
uses the storage acquisition probe to create an alias, which also creates
`supervisor.lock`. Windows junction setup requires the alias directory to be
empty. This would fail during fixture setup rather than verify observed-path
refusal. Create an empty owned directory, apply the existing synthetic private
ACL helper and assert emptiness before installing the junction. Native setup,
same-identity refusal and the weakened-walk control remain to be verified.

Resolution, 2026-10-25: create the empty owned alias directly, apply the existing
synthetic private ACL helper and verify emptiness before installing the junction.
The actual Windows focused case passes all four same-physical-directory junction
refusals and survivor checks. The weakened ancestor walk produces the two exact
expected acceptance failures, with successful fixture setup, restored source
and absent scopes. Separate collection and review pass. This resolves fixture
construction only; D336's later resolution is recorded above and complete
adoption remains pending.

## D339: receipt failure controls are missing from source classification

Found 2026-10-25 during the Windows adoption recovery continuation. The first
uncached static graph rejects `scripts/check-windows-receipt-controls.py` as
unclassified and stops before completing its checks. Native compilation and the
local native graph had passed, but that does not establish static-gate success.
The original failed log remains under the private recovery evidence.

Resolution: classify the six portable receipt controls as tests and keep them in
the desktop native gate. The corrected uncached static graph passes all 21 tasks,
477 cases and all 67 pure TypeScript files at four-metric 100%. No source rule,
coverage threshold or native acceptance requirement changes. The cloud archive
preceded this inventory-only correction; its exact predecessor and replacement
hashes are retained for separately guarded synchronization before native replay.

## D337: final-runner adjustment falls through after a preparation guard fails

Found during the bounded adoption session on 2026-10-24. The private timeout
adjustment matched process command text without constraining the executable,
so its single-runner guard rejected. A following shell command still launched a
second waiting final-runner process. Both waiters had no children and neither
had started a final native attempt; the active ordinary-account work was separate.

Resolution: verify executable identity as well as the exact script, require both
waiters to have no children, stop only those waiters and launch the replacement
from the successful preparation process. Exactly one replacement runner is
independently observed. The final command timeout decreases from 1100 to 1000
seconds; the same fourteen methods, receipt review and conservative 75-minute
session bound remain intact. No host is created, session extended or acceptance
assertion changed. The original rejection and adjustment receipt are retained in
the private adoption evidence. This resolves orchestration duplication only;
final replay and cleanup still require their own successful receipts.

## D335: adoption fixture assumes the wrong metadata receipt and path spelling

Found in source review before the first native adoption replay on 2026-10-24.
The new stage helper expects a `reserved` receipt, but the existing location
probe returns the selected-location receipt after writing. The physical-directory
case also adds an extended prefix to an already extended native path. Correct
the fixture to verify the existing selection receipt and exact persisted bytes,
and compare the native path with its unprefixed spelling. Production admission
and refusal assertions remain unchanged. Actual native verification is pending.

Resolution, 2026-10-24: corrected the synthetic metadata receipt and path
spelling before the frozen 648-input replay. All fourteen native adoption methods
pass, including metadata stage publication, original/fallback authenticated
adoption and all eight physical-path observations. Separate collection succeeds;
the original source-review findings are retained above. D336 separately retains
the untested observed-ancestor boundary and does not reopen these fixture fixes.

## D328: local capacity exhaustion interrupts static coverage

Found 2026-10-24 after the process-record compiler and native gates pass. The
uncached static graph completes twenty of twenty-one tasks, but Vitest cannot
write a coverage receipt because the local filesystem reports `ENOSPC`. The
result retains an unhandled error, incomplete case count and failed coverage
thresholds; none is reported as a passing static gate.

The original log is preserved. Only rebuildable library and metadata files under
the verified desktop Cargo cache are reclaimed, with an exact file identity
manifest and no active compiler. Source, copied fixtures, executable evidence,
profiles and reports remain intact. A first cleanup guard refuses an incorrectly
spelled cache signature without deleting anything; the corrected guard matches
the actual Cargo cache marker. The unchanged static graph must replay before
resolution.

Correction verified 2026-10-24: After recording exact identities and confirming no compiler is active, 7,071 rebuildable Cargo library/metadata cache entries are removed. Source snapshots, executable evidence, profiles and reports remain intact; free space rises to about 5.8 GiB. The exact unchanged uncached static graph then passes all 21 tasks, 477 cases and 67 pure TypeScript files at four-metric 100%. The first ENOSPC result and conservative cleanup refusal remain preserved; no threshold or test is weakened.

## D327: malformed terminated process-record fields appear incomplete

Found 2026-10-24 while reviewing the uncommitted Windows process-record parser.
The first draft classifies every short record as incomplete before validating
fields already terminated by a newline. A retained regression reproduces this
with an invalid PID and other completed malformed fields. No process identity or
authority is exposed, but a future recovery loop could confuse corruption with
ongoing publication.

Validate each completed field immediately while leaving a partial final field
uninterpreted. Incomplete records must never permit initialization, adoption or
shutdown. Preserve incrementally populated later fields and the original failed
assertion. Corrected coverage and review remain pending.

Correction verified 2026-10-24: The parser validates each completed field immediately, while leaving only an unterminated final field uninterpreted. The retained regression now passes for malformed completed PIDs, paths, timestamps, ports and listeners. Every valid publication prefix remains incomplete without exposing a process identity; complete records enforce all required fields. All 95 policy cases, all 22 pure-file coverage gates and compiler/native/static checks pass.

## D326: process-record imports depend on production entry-point exports

Found 2026-10-24 when the first Windows process-record draft passes its normal
94-case native suite but fails the independent all-source coverage harness. The
new policy and tests import the shared phase enum through the production crate
entry point; the coverage harness deliberately replaces that entry point. A
separate compiler replay preserves the unresolved-import diagnostic.

Import the phase from its owning pure module in both files. Keep the independent
harness, complete inventory and all four per-file metrics unchanged. Corrected
coverage and review remain pending.

Correction verified 2026-10-24: Both policy and tests import the phase enum from its owning pure module. The unchanged independent all-source coverage harness now passes with all 22 pure Rust files at four-metric 100%, including its unimported-source controls. Both Windows compiler targets and native/static gates pass. The initial normal-suite result and independent compiler failure remain preserved.

## D325: credential reauthentication interrupts final evidence collection

Found 2026-10-24 after guarded location-validation attempt sixteen completes all
eight fallback, fourteen storage, ten password and fifteen resource-preparation
methods and its final source-restoration check. The command exits zero, but the
separate collection connection fails because the cloud CLI cannot refresh its
credentials without interactive reauthentication. The failed collection is
preserved separately from successful native execution; no complete role or
workflow success is inferred.

Renewed developer authentication is required to collect retained receipts and
finish the remaining verification and guarded resource cleanup. Preserve the
existing two-hour VM deletion limit and prepared-session deadline. A collection
retry must verify the same owned instance and frozen source; it must not erase
the failed receipt or rerun successful native work merely to conceal it.

Later handoff observation: the controller exits with code one. Workload completion,
diagnostic collection and the pre-deletion ownership observation all fail. The
ledger records no completed VM/network cleanup. Actual cloud absence remains
unverified even if the automatic VM deadline has elapsed. Renewed authentication
must first recover available evidence and complete guarded cleanup; the failed
session must not be resumed or represented as successful.

Recovery observation 2026-10-24: renewed authentication succeeds. Independent
queries find the VM and disk absent, making remote-only diagnostic files
unavailable. The remaining firewall, subnet and network match the original
ledger's exact identities and ownership descriptions; guarded deletion and five
independent absence queries pass. Attempt sixteen's local command output,
source-restoration marker and all 47 passing methods remain verified. The original
controller and separate collection remain failed. A fresh bounded session is
running only the missing final replay, native absence and normal completion;
its result is not yet established.

Correction verified 2026-10-24: Renewed authentication permits exact ownership checks and guarded removal of the three retained network resources. VM and disk were already absent, so remote-only collection is unavailable and the original failure remains failed. Local guarded execution output, all 47 regression methods and source restoration are independently reviewed. A fresh authorized bounded session verifies only the missing final location replay, native absence and normal controller completion against the frozen runtime map. Both sessions have independent VM/disk/firewall/subnet/network absence. No expired session is extended or revived, and passing regressions are not repeated to conceal the collection failure.

## D324: ordinary-account original-path fixtures are classified as incompatible

Found 2026-10-24 in guarded location-validation attempt thirteen. Six fallback
methods and seven credential methods pass under a fresh ordinary account. The
fourteen location methods produce 25 assertion failures, with fresh originals
selecting fallback and recorded originals requiring recovery. Full fallback
initialization passes; original initialization does not. All 32 original and
fallback scopes, two resource sources, eight credential scopes and the temporary
account/profile/workspace/private desktop/foreign scope are independently absent.

Preserve the failed run and unchanged source. Inspect the actual temporary-path
spelling and its qualified canonical spelling before changing fixtures or policy.
The path-length assertions already pass; no weakened production admission rule
or successful ordinary-account location suite is claimed.

Guarded attempt fourteen identifies `~` as the only excluded character in the
temporary ancestor's short-name alias. The short and Unicode candidate paths are
69 and 85 bytes; their canonical spellings are 74 and 90 bytes with no excluded
characters. Both aliases correctly select fallback under the current contract.
All diagnostic scopes and account resources are absent. The private worker now
requires the canonical temporary parent to have the same filesystem identity,
then uses that spelling for fixtures. Runtime source, production policy, privilege
level and every test assertion remain unchanged. Attempt fifteen then passes all fourteen location methods, six fallback methods
and seven credential methods, including both complete initialization scenarios.
All owned account and fixture scopes are absent. Final session cleanup remains
required.

Correction verified 2026-10-24: The private ordinary-account worker resolves only the temporary parent spelling after requiring identical filesystem identity and qualified characters. Production admission, source and privileges are unchanged. All fourteen location methods, six fallback methods and seven credential methods pass, including both full initialization scenarios. Every temporary account/profile/workspace/private-desktop and native scope is absent. The failed 25-assertion run and focused alias diagnostic remain preserved.

## D323: a lock mutation affects setup before its intended ownership assertion

Found 2026-10-24 in guarded location-validation attempt nine. Four controls reach
their intended assertions. The fallback-lock mutation then unlocks the helper
used to prepare a fresh fixture, whose explicit release fails before the test
body. The exact-assertion checker refuses this unrelated failure. Source is
restored and original diagnostics are preserved; no passing fifth control is
claimed. Setup can leave a newly created fallback scope before its marker exists.

Both private lock mutations are narrowed to the location-owner executable;
independent storage competitors and fixture setup retain their original behavior.
The setup failure remains a rejected counterexample. Fresh native replay and a
guarded audit of the interrupted setup scope remain required.

Correction verified 2026-10-24: The private mutations are narrowed to the owner executable, compile, and reach the intended lock assertions while fixture setup remains unchanged. The one interrupted empty setup scope is identified by its creation during the failed attempt, current-user owner and exact contents, then removed under reparse/type/content guards. Its absence and final native/cloud absence pass. The rejected setup failure remains preserved.

## D322: a refusal-control checker expects the wrong mutated-lock exit detail

Found 2026-10-24 in guarded location-validation attempt eight. The first three
controls reach their intended assertions. The original-lock mutation also reaches
the intended refusal assertion, but the checker expects exit zero. The probe
actually emits its lock-acquired marker and exits one when releasing the already
unlocked handle. The full 14-case suite passed in attempt seven; this control run
is retained as failed, with the original checker and diagnostics preserved.

The private checker now requires the exact lock assertion, nonempty lock-acquired
output and the observed exit-one tuple. Three unrelated failure variants are
rejected locally. Product code and behavioral assertions are unchanged. All five
controls must replay successfully, followed by independent final absence checks.

Correction verified 2026-10-24: Both final private lock mutations target only the location-owner executable. Unmodified competing probes then exit zero after acquiring the deliberately released lock, reaching the exact refusal assertions. All five controls pass with eleven individually reviewed failure blocks; unrelated setup failures remain rejected. The earlier checker failure is retained and all scopes are absent.

## D321: held installation leases conflict with a reused fixture's file scan

Found 2026-10-24 in guarded location-validation attempt four. All twelve location
methods pass. Both initialization scenarios reach the reused plaintext-file scan
and raise `PermissionError` while reading a fixture file, before authenticated
server checks. All 32 original scopes, 32 fallback scopes, two resource-source
scopes and both initialization scopes are independently absent. The failed run
and its original source remain preserved.

The selected-location fixture reacquires both exclusive installation leases before
that scan. Windows [exclusive byte-range ownership](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-lockfileex)
can deny reads through another handle. A focused diagnostic is identifying the
exact leaf before any correction. Preserve the entire plaintext scan, private
permissions and lock assertions; native ownership and fixture phase ordering
must be reconciled without treating an unreadable file as inspected.

Correction verified 2026-10-24: The focused diagnostic identifies supervisor.lock as the only unreadable leaf. Guarded fixture correction retains the entire plaintext scan and all original assertions, then acquires both native leases before server commands. Both administrator and ordinary-account full scenarios pass at original and fallback locations; resources and both leases remain held through authentication and shutdown. All failed and successful scopes are independently absent; production ownership rules are unchanged.

## D320: a new Windows validation task uses an unavailable interpreter name

Found 2026-10-24 in guarded location-validation attempt two. The uncached task
calls `python3`, but the pinned Windows environment provides `python`. Dispatch
fails before any native method starts; the successful independent outcome-publisher
proof from attempt one remains intact. The original failed command and source
snapshot are preserved.

The new task is corrected to use the same interpreter name as the existing
Windows validation tasks. This changes only the desktop package script; no test
assertion, native code or deadline changes. A source-guarded installation of that
correction, actual replay and final cleanup remain required.

Correction verified 2026-10-24: The task uses the pinned Windows interpreter name. Both complete fourteen-method task replays pass, corrected static verification passes, and final native/cloud cleanup succeeds. The original dispatch failure and exclusive source backup remain preserved.

## D319: a private readiness marker drifts between workload and consumers

Found 2026-10-24 after the location-validation host finishes preparation. The
frozen workload emits a readiness marker with a repeated session component;
two local consumers expect a different marker and remain idle. No behavioral
attempt starts and no native result is inferred. The workload itself remains
active with bounded heartbeats and its existing cleanup owner.

After verifying that the local waiting driver is owned and has no child, only
that driver is stopped. Both consumers are corrected to the exact frozen marker,
and source review checks that the workload emits it exactly once. The original
consumer sources and zero-attempt observation remain preserved. Successful
continuation and final cleanup are still required before resolution.

Correction verified 2026-10-24: Corrected consumers recognize the exact frozen readiness marker. Native roles execute under source guards; the fresh final-only session completes with durable outcome verification and independent cleanup. The original consumer failure and expired controller result remain preserved.

## D318: composing a candidate fallback path can hide an invalid anchor

Found 2026-10-24 during review of an uncommitted shared path-policy refactor.
Validating only the composed installation would turn the invalid drive-relative
anchor `Q:` into an apparently valid absolute path. The existing separate anchor
validation must remain before composition. The draft refactor is rejected before
native execution; production retains its previous anchor and ASCII restrictions.
Explicit drive-relative and extended drive-relative regression cases are added.
Final coverage and native regression verification remain pending.

Correction verified 2026-10-24: The original separate anchor validation is retained. Drive-relative and extended drive-relative regressions pass locally, on actual Windows and on both Linux targets; all 21 pure Rust files meet all four coverage metrics. No normalization-based bypass enters production.

## D317: a completed native session leaves a stale controller transport

Found 2026-10-24 after resource-preparation attempts fourteen and fifteen exit
zero. The atomic completion publisher reads back the exact expected handoff;
an independent observation confirms that handoff exists and the original remote
workload process is absent. The original local SSH child remains open, and its
output has no completion marker. Its cause is not established. The controller
therefore cannot be reported as a successful workflow, even though every native
role has its own successful source-guarded receipt.

The exact local process chain, owned VM name and workload command are checked
before signaling only the stale SSH child. The controller retains responsibility
for guarded cleanup. Preserve its nonzero result and all original output; require
independent absence queries for all five cloud resource types. Future bounded
sessions need durable remote workload completion and transport-liveness evidence
before this finding can be resolved. Native verification must remain separate
from controller success.

Correction verified 2026-10-24: A fresh bounded final-only session completes normally with the existing heartbeat and SSH liveness controls. Its flushed nonreplacement outcome publisher passes all five native observations; the controller independently validates the typed terminal outcome, exits zero and cleans up. Independent queries confirm all five cloud resource types absent for both location sessions. The prior resource-preparation and expired location controllers remain failed; their successful native commands retain separate evidence. No unknown transport cause is retrospectively claimed as diagnosed.

## D316: a continuation selector includes a collected receipt as an attempt

Found 2026-10-24 after resource-preparation attempt ten succeeds. The private
continuation uses a broad receipt glob that also matches a collected standard-
account receipt. Its exact-one assertion stops dependent work before regressions;
no native success is inferred from the ambiguous list. The actual attempt exits
zero and all four corrected-source controls pass.

The selector now requires the complete numbered attempt filename. A focused
counterexample admits the real attempt receipt and rejects the collected receipt.
Resume from the already verified attempt rather than repeat or discard it; retain
the original continuation failure. Full sequence completion remains pending.

Correction verified 2026-10-24: The selector requires the complete numbered attempt filename and rejects a collected receipt in a focused counterexample. It resumes from the verified successful controls, completes regressions/final replay/absence, and the final evidence review and independent cloud cleanup pass. The original continuation failure remains preserved.

## D315: standard-account ACL fixture operations fail before their assertions

Found 2026-10-24 in guarded resource-preparation attempt six. Six fallback methods
and all seven credential methods pass under a fresh authenticated non-administrator
account. Resource pins, eight interrupted transitions, partial-file repair and
nonempty-reservation refusal pass. PowerShell ACL fixture operations fail during
two long-source setups and all four unsafe-permission setups, producing six errors
and no assertion failures. Full initialization has not started in that account.
The helper's exception text omits its captured stderr, so the underlying native
cause is not yet established.

All fifteen acquired fallback scopes, eight credential scopes and the temporary
account, profile, private desktop, workspace and foreign-account scope are
independently absent. The failed run and restored source remain preserved. Capture
the underlying ACL helper error in an isolated diagnostic before changing the
fixture; retain all original resource assertions and ordinary-user execution.

Guarded attempt seven reproduces the failures and captures their stderr:
`Set-Acl` requires `SeSecurityPrivilege`. The native preparation methods that do
not use that fixture helper continue to pass. Guarded attempt eight replaces only
the helper's writes with `Directory.SetAccessControl` or `File.SetAccessControl`,
which persist modified sections without requesting audit-security changes. No
account privilege or native permission rule is relaxed. Both failed-account
cleanup receipts remain intact. Attempt nine passes all six fallback, seven
credential and seven resource/initialization methods with unchanged assertions.
All owned resources are absent; corrected refusal controls and the broader
storage regression remain required.

Correction verified 2026-10-24: The shared fixture writes only modified owner/DACL sections through the .NET file/directory APIs. The full ordinary-account sequence, repeated exact refusal controls, all fourteen storage methods and the final strict resource replay pass without additional privileges or weaker assertions. Both failed diagnostic attempts and independent cleanup remain preserved.

## D314: resource copying consumes an unrelated initialization fixture deadline

Found 2026-10-24 in guarded resource-preparation attempt one. All fourteen resource
methods pass, but full initialization fails at the reused ten-second process-start
response. The new preparation operation copies and verifies resources before
emitting that response. The fixture therefore combines resource preparation with
an existing deadline that only measured initialization launch. All 37 fallback
scope lifetimes, eight source scopes and the initialization account scope are
independently absent; the failed attempt remains preserved.

The correction introduces a distinct resource-prepared fixture checkpoint under
the existing bounded resource-response helper. The reused initialization deadline,
SCRAM/checksum/authentication/shutdown assertions and production implementation
remain unchanged. Guarded attempt three passes full initialization, checksums,
SCRAM, accepted/refused passwords and supported shutdown; all owned scopes are
absent. The complete replay and remaining regression checks are still required.

Correction verified 2026-10-24: A separate bounded resource-prepared checkpoint leaves the existing ten-second initialization-start deadline and every authentication/shutdown assertion unchanged. Focused initialization, both complete resource replays and the ordinary-account run pass. The original failed attempt and complete cleanup remain preserved.

## D313: an unused resource borrow does not enforce initialization destruction order

Found 2026-10-24 during native resource-preparation review. Adding a borrowed
resource descriptor to initialization without an explicit destructor still allows
Rust to drop the resource owner before the initialization value's implicit field
destruction. A focused Windows compile control confirms that early release compiles
when the explicit destructor is absent. File pins could therefore end before the
initialization process owner's cleanup.

The correction adds an explicit initialization destructor that requests job
shutdown while borrowed owners remain live; the process field then closes its job
before channel and secret fields end. Valid consumer ordering compiles, invalid
implicit ordering is rejected with E0505, removing the destructor makes that exact
invalid program compile, and exact source restoration rejects it again. Actual
Windows initialization, cancellation and resource-owner regression evidence remains
required before closing this boundary. All private control receipts are preserved.

Correction verified 2026-10-24: The exact compiler control rejects early resource-owner release with E0505, permits it only when the explicit destructor is removed, and rejects it again after exact restoration. Full initialization, cancellation, destruction, ordinary-account execution and the final resource replay pass; all native and cloud scopes are absent.

## D312: resource-layout imports depend on omitted crate-root wiring

Found 2026-10-24 during production resource-preparation policy integration. All
78 ordinary native policy cases pass, but the all-source coverage harness cannot
compile the new resource layout and its tests. They import public crate-root
reexports; the harness intentionally includes each classified pure module directly
without runtime wiring. A focused compiler diagnostic confirms unresolved imports
and a consequent type error. No passing integrated coverage result is claimed.

Import the defining policy modules directly, preserving the harness's independent
all-source inventory and four-metric enforcement. Rerun the complete gate and its
rejection controls; retain both the original failure and compiler diagnostic.

Correction verified 2026-10-24: the layout and tests import their defining modules directly. The unchanged all-source harness passes for all nineteen pure Rust files, with all four metrics at 100% and all four rejection controls per owner. The 78 policy cases, both Windows compiler targets and complete local native/static graphs pass. Original failed receipts remain preserved.

## D311: final verification sequence continues after an additional review fails

Found 2026-10-24 after the fallback's native, local, Linux, privacy and link checks
pass. An additional staged review uses an overly broad phrase match and rejects
D134's existing description of values produced by the ordering utility. The
enclosing command sequence does not check that failure before running the local
commit. The fallback commit therefore exists before that additional review has
completed. No push or publication occurs; the failed review remains preserved.

Correction verified 2026-10-24: inspect the actual matching sentence and retain
its valid product description. The corrected attribution check passes on every
changed committed artifact. All 624 committed runtime hashes match the verified
Windows snapshot and current files. Subsequent mutations run only after the
preceding verification result has been inspected successfully. Preserve the local
commit and record this correction in a separate commit; do not rewrite history.

## D310: focused control workload assumes its diagnostics directory already exists

Found 2026-10-24 in the first focused fallback-control workflow. Tool installation,
70 policy cases and source verification pass. Removing the unrelated resource
preparation also removes the step that created the diagnostics directory. Writing
the private control payload raises `DirectoryNotFoundException` before any control
runs. No control result is claimed. The controller fails with guarded cleanup;
all five cloud resource kinds are independently absent.

Create the fresh diagnostics directory explicitly after preparation. Use a bounded
owned diagnostic session for the focused replay so further fixture failures can be
inspected without rebuilding the host. Preserve exact source, assertion-location,
native absence and cloud cleanup requirements; no production source changes.

Correction verified 2026-10-24: The corrected focused workload explicitly creates its diagnostics directory. Its first guarded attempt passes the exact redirection control, restored eight-method production suite, atomic-completion controls and native absence audit. The controller exits zero; all five cloud resource kinds are independently absent. The original failed workflow remains preserved. No production source changes.

## D309: refusal-control review accepts a failure at the wrong assertion

Found 2026-10-24 during final fallback log review after successful cloud cleanup.
The relative-open control's one failure and one absent scope satisfied the private
reviewer's count checks. Inspection of the traceback shows it failed while waiting
for the ordinary pinned child, not because the changed-parent creation redirected.
The mutation's native full-path discovery can itself fail under the fixture token.
No passing redirection counterexample is established; D304 remains open. All actual
production tests, pinned initialization and resource absence results remain valid.

Replace only the fixture's fixed child open with a complete path derived from its
already supplied fixture parent, avoiding an unrelated native path-discovery API.
Require the exact changed-parent refusal assertion to observe successful child
creation, plus one absent owned scope and exact source restoration. Prove the new
review predicate rejects the preserved false-positive log, then run the focused
control and restored-source native suite on another bounded disposable Windows host.

Correction verified 2026-10-24: The corrected control replaces only the fixed child open with the complete path derived from its supplied parent. Independent observations find the changed parent is a reparse point and the child exists in its external target. The original changed-parent refusal assertion rejects the successful child. The strengthened predicate rejects the preserved wrong-assertion log. Exact source restoration, the full eight-method production replay, native absence and guarded cloud cleanup pass.

## D304: relative-open refusal control changes fixture setup too early

Found 2026-10-24 in corrected Windows fallback attempt six. Six standard-account
methods and the first three weakened-source controls pass. The fourth control
replaces every relative descent with full-path lookup, so its one assertion fails
while creating the disposable scope, before the intended changed-parent boundary.
Its required owned-scope count is zero instead of one; the aggregate correctly
fails. No passing redirection-control result is claimed. Source bytes are restored
in the control's finally block, and failed diagnostics remain preserved.

Limit the deliberate weakening to the fixed child used by the redirection fixture.
Require that setup succeeds, the changed parent redirects the weakened creation,
the exact assertion rejects it, and the owned scope is independently absent.
Production source and the passing eight-method native suite are unchanged.

Further review, 2026-10-24: the corrected control produces one assertion failure
and one absent scope, but its log shows failure while waiting for the second,
ordinary child. The changed-parent case returned the expected error without proving
redirection. The claimed boundary-specific resolution is withdrawn; D309 records
the insufficient control-review predicate. Production native cases remain passing.

Correction verified 2026-10-24: The focused control reaches the intended changed-parent assertion after successful fixture setup. It observes redirected child creation and the assertion rejects the weakened successful result. Its one owned scope is independently absent. Exact source is restored, all eight native methods pass again, and the final native/cloud absence audits pass. Both earlier invalid designs and the withdrawn resolution remain preserved above.

## D308: final validation wrapper omits its native tool environment

Found 2026-10-24 in fallback attempt fourteen. The final absence payload adds an
atomic-completion Python proof but does not load the existing native tool environment
used by the other payloads. The fresh remote shell cannot locate Python and fails
before the proof or audit. No resource or production code changes. Load the existing
reviewed environment in both this payload and the completion publisher, then verify
the native proof, absence audit and actual controller result. Preserve the failed run.

Correction verified 2026-10-24: both final wrappers load the existing reviewed native tool environment. The atomic visibility/collision proof and native absence audit pass. The actual completion publisher succeeds and the controller exits zero; all five cloud resource kinds are independently absent. No product source changes.

## D307: compatibility fixture applies a storage-only privilege constraint to initialization

Found 2026-10-24 in fallback attempt twelve. The adapted full-initialization suite
fails during `setUpClass`: resolving the pinned resource folder reports native
access denied. No test or data acquisition is reached. Its subsequent private
receipt tries to inspect an uninitialized class field and obscures that first
failure; both errors remain retained.

The compatibility wrapper first calls the standalone storage fixture, which
disables every token privilege. That context differs from the established full
PostgreSQL fixtures, which disable only backup/restore bypasses and independently
verify all other privilege attributes are unchanged. Reuse that existing helper
for this compatibility run, preserving the stricter standalone storage tests.
Initialize empty receipt bookkeeping before setup so preparation failures remain
reportable. Product code and tracked tests are unchanged; corrected proof is pending.

Correction verified 2026-10-24: the compatibility wrapper reuses the established backup/restore-only constraint, including its independent check that every other privilege attribute is preserved. The full pinned initialization/authentication/shutdown method passes. Its resource/data scopes are independently absent. Standalone storage tests retain their stricter token constraint, and production code is unchanged.

## D306: initialization fixture adaptation loses the method's indentation context

Found 2026-10-24 in fallback attempt eleven. The private compatibility fixture
uses `textwrap.dedent` on an existing method containing an unindented embedded
PowerShell string. The method's outer indentation remains, so compilation raises
`IndentationError` before any test or scope acquisition. No initialization result
is claimed. Production and tracked test source remain unchanged.

Preserve the method exactly inside an explicit compilation block, changing only
its synthetic root name. Check that adaptation's syntax locally before replaying
the complete native initialization, authentication, shutdown and cleanup method.

Correction verified 2026-10-24: the exact method is compiled within an explicit block, preserving its embedded script and changing only the synthetic root. Local syntax validation and the complete native pinned initialization/authentication/shutdown case pass. All owned resource/data scopes are absent; production and tracked tests remain unchanged.

## D305: fallback regression cannot read fresh credential scopes

Found 2026-10-24 in corrected fallback attempt seven. Fourteen storage methods,
seventy policy cases, six standard-account methods and all four corrected refusal
controls pass. The credential suite fails six of seven methods on the first fresh
scope read with `Unavailable`; its ledger contains no owned credential and no
create is reached. Preserve the failed aggregate. The portable error alone does
not establish whether native folder resolution, storage coordination or the OS
credential store failed. Instrument those boundaries in a reversible private
diagnostic before changing product behavior or claiming a credential pass.

The original finding's four-control claim is superseded by D309: only three
controls were valid at that point. The later focused correction supplies the
fourth valid counterexample without changing this credential diagnosis.

The first diagnostic refuses an ambiguous replacement pattern before modifying
source. The corrected diagnostic reaches `CredReadW` and observes error 1312;
folder lookup and coordination succeeded. Its exact restored-source read retains
`Unavailable`, and the only credential ledger is empty. Windows documents that
[network logon sessions have no credential set](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credreadw).
Run the unchanged seven credential methods in a fresh authenticated standard-user
session with its profile loaded, retaining independent absence checks. Do not
reinterpret this unavailable state as missing or weaken the production mapping.

Correction verified 2026-10-24: all seven unchanged credential methods pass in a fresh authenticated standard-user session with the profile loaded. Eight exact credentials are independently absent before account/profile cleanup. The native storage regression, credential analysis and restored fallback replay pass. No production error mapping or credential behavior changed, and every failed remote-session attempt is preserved.

## D303: validation completion record is visible before its writer closes

Found 2026-10-24 during review of the private Windows session handoff. The prior
helper creates the final completion filename before writing, flushing and closing
its exclusive handle. The polling controller can observe that name while its
contents are incomplete or temporarily unreadable. This is a source-review
candidate; no earlier controller failure is attributed to it. The preceding
password workflow completed successfully and its receipts remain valid.

The next handoff must stage and flush a separate fresh record, then publish it
without replacing an existing completion file. Retain a deterministic visibility/
collision check and the actual controller result before resolving this candidate.

Correction verified 2026-10-24: the private handoff now creates a fresh pending record, writes and flushes it, closes its handle and atomically publishes without replacement. Native controls prove the final filename remains absent during a partial write, completed content is readable and collision cannot overwrite it. Pending and fixture scopes are absent. The actual controller accepts the completed record, exits zero and removes all owned cloud resources.

## D302: common application-data ACL prevents the proposed fallback acquisition

Found 2026-10-24 in the first actual Windows fallback-storage attempt. Seven
methods produce eight assertion failures and no errors, all before fallback
acquisition. The existing storage policy returns `Invalid local storage`; no
owned fallback scope is created. Pure coverage, compiler and local/Linux passes
do not establish native fallback compatibility.

A separate native observation confirms the common folder grants Builtin Users
an applicable `0x116` directory-write ACE. Its extended-attribute and ordinary
attribute write bits are outside the existing ancestor allowance. No ACL is
changed. An independent enumeration finds no fallback fixture names remaining.
The original failed task and diagnostic are preserved as attempts one and two
under the private `fallback-session-` receipts.

Inspect safe native handle-relative creation and reparse protection before
changing this boundary. Do not remove existing policy checks merely to accept
the folder. The proposed common-folder implementation remains unverified, and
D286 still owns complete PostgreSQL path compatibility.

See the [fallback storage evidence](../plans/migration/evidence/03.3-windows-fallback-storage.md).

Correction verified 2026-10-24: only the exact OS-known common ancestor receives the measured attribute allowance. Handle-relative descent refuses changed reparse parents; pinned children prevent later substitution. Ordinary ACL policy and protected private checks remain unchanged. Both eight-method native replays, six standard-account methods and four refusal controls pass. All owned scopes and cloud resources are independently absent.

## D301: long-data fixture does not establish its immediate parent's native ownership

Found 2026-10-24 in the fourth Windows password workflow. Both long-data cases
return `Invalid local storage` before an initialization process starts. The private
fixture builds nested directories with Python's default ownership, unlike the
established long-path tests, which create every parent through the native storage
owner. Observe the actual owner and repeat with explicitly verified native
parents. This is a setup candidate; do not describe the two refusals as measured
PostgreSQL long-data-path failures. The separate long-resource/short-data case
starts the owned initialization process and fails later; its cause remains D286.
All three measurements and their removed test scope remain preserved.

Resolution, 2026-10-24: the bounded replay observes a Python-created parent's
Administrators ownership and the expected native refusal. It then creates and
verifies all eight parents through the existing native storage owner. Every
long-path case now starts the owned initialization process; all three later fail
inside pinned initialization. The scope is independently absent. This resolves
the fixture's premature storage refusal, while PostgreSQL path compatibility
remains D286.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D299: standard-account tests fail during directory ACL setup

Found 2026-10-24 in the fourth Windows password workflow. Three selected methods
report five errors, all from the existing PowerShell directory-ACL setup before
native password or initialization work begins. The exception includes the failed
command but omits its captured error stream, so no specific permission or privilege
cause is established. Retain that stream in a bounded diagnostic replay, then
correct the fixture without granting administrative privileges or broadening
production permissions. Account, profile, private desktop and workspace cleanup
pass. This is not a failing production initialization observation.

The first bounded diagnostic attempt reproduces all five setup errors and retains
the error streams: `Set-Acl` requests `SeSecurityPrivilege`, absent from the
standard account. Its separate-account JSON receipt also confirms the expected
identity, loaded profile and native foreign-pipe access denial before those setup
failures. The proposed correction checks the existing native owner and updates
only the protected DACL, preserving the same current-user/SYSTEM/Administrators
file permissions. The [native security API](https://learn.microsoft.com/en-us/windows/win32/api/aclapi/nf-aclapi-setnamedsecurityinfow)
distinguishes DACL updates from privileged SACL changes. Corrected actual account
verification remains pending; no privilege is granted.

Resolution, 2026-10-24: after retaining the exact original privilege error,
the corrected fixture verifies each fresh directory's current-user owner and
updates only its protected DACL with the native API. It preserves the same three
file-access principals and grants no privilege. All three standard-account methods
pass in 31.463 seconds, including five DACL updates, full pinned initialization,
correct-password authentication, wrong-password refusal and supported shutdown.
All five scopes, the account, loaded profile, private desktop and workspace are
independently absent. Production source and permissions are unchanged.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D296: closed pipe observation assumes a Win32 error survives the CRT

Found 2026-10-24 in the first Windows password workflow. The unrelated-reader
case correctly observes refusal, but its subsequent Python file read sees CRT
`EINVAL` with no `winerror`, outside the fixture's assumed Win32 error list.
Observe the still-open pipe with native `PeekNamedPipe` after a retained refusal
response and require zero available bytes before closing it. This also avoids
mistaking discarded bytes during disconnection for proof that nothing was sent.
The separate standard-account fixture contains the same CRT-to-Win32 error-field
assumption in its foreign-reader check. Use native `CreateFileW` and require exact
access denial there. The original failure remains preserved; corrected actual
verification is pending.

Resolution, 2026-10-24: corrected native same-user observations require a
retained live pipe, exact client refusal and zero available bytes before closing
it. The actual password suites and the weakened client-identity control pass.
The separately provisioned standard account also passes native `CreateFileW`
access denial with error five before running its three passing methods. Neither
observation depends on a CRT error-field translation or discarded buffered data.
All corresponding scopes and account resources are absent; the first failure
remains preserved.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D292: standard-account fixture references another account's private resources

Found 2026-10-24 while reviewing the active password-channel verification
workflow. Resource preparation intentionally retains its first account's private
ACL. The separate standard-account fixture initially points to that same bundle,
so the second account lacks access even when initialization is correct. This is
a test setup defect, not a reason to broaden production resource permissions.
Stage a fresh byte-identical copy under the independently owned standard-account
scope, preserve the manifest anchor and verify cleanup. Native execution and the
corrected account result remain pending. The original workflow remains preserved.

Resolution, 2026-10-24: the separately provisioned nonadministrator account
passes all three selected methods with a byte-identical resource/executable copy
inside its own protected workspace and the unchanged manifest anchor. Full
initialization, authentication, password refusal and supported shutdown pass.
The actual profile/identity and foreign-channel denial are verified; all five
scopes, the account, profile, private desktop and workspace are absent. Original
resource permissions are unchanged. D299 preserves and separately resolves the
intervening ACL-setup failure.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D300: diagnostic collection omits separate-account JSON receipts

Found 2026-10-24 while reviewing the fourth Windows password workflow. The worker
copies its JSON receipt and database observations into the private diagnostics
folder, but the controller collects only `database-resource-command-*.log` plus
other explicitly named database files. The separate-account JSON files are omitted
before the VM is removed. Extend collection to those exact receipt names and
verify their retained contents. Keep the original failure and available account
cleanup log; do not infer an unavailable receipt's contents.

Resolution, 2026-10-24: the first bounded diagnostic attempt collects fourteen
outputs, including the separate-account JSON receipt and all five original error
streams. Its ownership, profile and foreign-channel observations remain available
alongside the explicit three-method/five-error result. The controller's final
collection uses the same precise additional JSON pattern. This closes receipt
loss; it does not turn the failing account setup into passing initialization.

## D298: encoding-control source rewrite uses the Windows default code page

Found 2026-10-24 during review of the third Windows password workflow. The
private encoding-reproduction fixture decodes the UTF-8 Python source, then
rewrites it with `Path.write_text` without an explicit encoding. That source
contains Chinese test paths, while the first actual workflow establishes a
default Windows code page that cannot represent them. The control can therefore
fail before exercising the intended metadata-decoding error. Use an explicit
UTF-8 byte rewrite and preserve the original source exactly. This is a
pre-execution review finding confirmed by the third actual workflow: the rewrite
raises `UnicodeEncodeError` before invoking the intended test. Its preceding ten
password methods and all six security controls pass. The original source is
restored in `finally`; the intended decoding-error cleanup reproduction remains
pending. Preserve this setup failure separately from a test result.

Resolution, 2026-10-24: the fourth actual workflow uses an explicit UTF-8 byte
rewrite, executes the intended case and observes exactly one `UnicodeDecodeError`,
with no assertion failures or skipped tests. It verifies supported shutdown,
a signaled held process, removed test storage and exact source restoration.
The original setup failure remains preserved. The later standard-account setup
failure D299 prevents an aggregate workflow pass.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D293: UTF-8 postmaster metadata decoding prevents fixture shutdown

Found 2026-10-24 in the first Windows password workflow. Full initialization,
SCRAM HBA rules, plaintext-file absence and enabled checksums succeed. The fixture
starts PostgreSQL, then reads its Unicode PID-file body with Python's default
Windows code page. Decoding fails before native process ownership is acquired;
the cleanup path refuses a PID-only shutdown and storage removal fails while the
server is live. This run supplies no authentication, supported-shutdown or native
scope-absence pass. Its isolated VM cleanup is audited separately.

Acquire native process ownership from the bounded ASCII PID field before decoding
the UTF-8 body. Validate the data path and port explicitly, and let the guarded
cleanup path acquire that ownership when startup or observation fails. Retain the
original error and prove the corrected Unicode case and failure cleanup. Corrected
actual verification is pending; production initialization is unchanged.

Resolution, 2026-10-24: corrected full initialization/authentication/shutdown
passes in the second, third and fourth Windows workflows. The fourth additionally
reintroduces the default-code-page decoding error after acquiring native process
ownership. Exactly one expected `UnicodeDecodeError` occurs; guarded supported
shutdown, the signaled held process and independent test-scope absence all pass.
The original source is restored exactly. The first run's missing native shutdown
proof remains preserved, and the separate D299 failure prevents an aggregate pass.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D297: command-line inspection assumes PowerShell emits UTF-8 JSON

Found 2026-10-24 by a targeted native observation while the corrected password
workflow was active. A nested PowerShell process serializes a Unicode value using
its default console encoding; the captured bytes are not valid UTF-8 JSON and do
not preserve the original text. The password fixture's new command-line check
uses that same unconfigured output boundary. Return only the required boolean
observations for secret absence and fixed pipe arguments; do not return paths or
raw command lines. Preserve the failed encoding observation and verify the exact
corrected report on Windows. Corrected suite verification is pending.

Resolution, 2026-10-24: the third actual workflow passes the command-line check
using only the three required ASCII boolean observations. It transports no raw
command line or Unicode path. The preceding targeted encoding failure remains
preserved; the second full suite's same check passed in its build environment,
so no identical failure context is inferred. All ten third-run password methods
pass and all fifteen scopes are absent. The separate diagnostic setup failure
D298 prevents an aggregate workflow pass.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D295: pipe metadata fixture requests rights absent from the outbound handle

Found 2026-10-24 in the first Windows password workflow. Duplicating the outbound
server handle preserves its access mask; `GetNamedPipeHandleStateW` then fails.
The API requires read-attributes access in addition to write access. Preserve the
production outbound rights. Inspect its descriptor with read-control access,
inspect byte type/instance count through an authorized readable client, and prove
nonblocking behavior with bounded operations and a blocking-mode refusal control.
Require explicit metadata-access denial instead of broadening production access.
The second actual workflow confirms the expected metadata-access denial, then
observes client flags 8 and maximum instances 1. The fixture incorrectly expected
flags zero, omitting the configured remote-client refusal bit. Require the exact
observed flags and add a control removing that bit. Descriptor verification beyond
that assertion remains pending. Both failed workflows remain preserved.

Resolution, 2026-10-24: the third actual workflow passes outbound metadata
access denial, exact client flags eight, maximum instances one, current-user
ownership and the protected two-entry current-user/SYSTEM descriptor. Independent
source controls removing remote-client refusal or granting Everyone read access
both fail the corresponding native assertions; blocking mode also fails the
bounded operation case. All six control scopes and fifteen password scopes are
absent, and source is restored exactly. Production access rights are unchanged;
the separate D298 setup failure prevents an aggregate workflow pass.

See the [password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D294: single-instance pipe test assumes the first-instance error takes precedence

Found 2026-10-24 in the first Windows password workflow. A second server creation
is refused with `ERROR_PIPE_BUSY` (231) because the one permitted instance is
occupied, rather than the fixture's expected `ERROR_ACCESS_DENIED` (5).
Check the measured single-instance refusal both with and without the first-instance
flag, retaining an invalid returned handle and exact error expectations. Do not
claim this alone isolates the first-instance flag's separate behavior. The original
assertion failure remains preserved; corrected actual verification is pending.

Resolution, 2026-10-24: the second actual Windows workflow passes both native
creation refusals with invalid handles and exact pipe-busy 231 errors. The test
retains the one-instance production limit and does not claim that this result
isolates the first-instance flag. All fifteen password test scopes and all five
cloud resource types are independently absent. The workflow's separate metadata
assertion failure remains D295, so this resolution claims no aggregate pass.
Original failure receipts and the corrected source snapshot are preserved in the
[password initialization evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## D291: password policy was also classified under the unrelated probe owner

Found 2026-10-24 by the native coverage gate during Windows password-channel
implementation. The new desktop policy and its tests were correctly added to the
desktop native inventory, but were also added to the separate feasibility probe
inventory, where neither file exists. The gate correctly refuses the mismatched
source set before measuring coverage. Remove only those two unrelated inventory
entries and rerun the complete native coverage gate and rejection controls. The
original classification failure remains in the private password receipts; no
runtime or coverage exclusion is warranted. Corrected verification passes: all sixteen pure Rust files across both owners meet per-file
100% across regions, branches, functions and lines. Both coverage owners pass
all four rejection controls. The full uncached coverage task takes 18.276 seconds.
No runtime source or policy changes for this correction.

## D290: handle-isolation fixture treats a numeric handle as object identity

Found 2026-10-24 in the first actual restricted-initialization process run.
Ten methods pass, but the unrelated-handle method observes that the parent's
numeric handle value is valid in the child and reports one assertion failure.
Windows handle values are process-local; the child can use the same value for a
different object. The observation does not by itself establish inheritance of
the parent's event. Preserve the failed controller, source and diagnostics.

Correct the fixture to signal the candidate child event and observe the exact
parent event, then remove the explicit inheritance list in a control to prove
the check rejects real inheritance. Also observe the native launcher token
before/after creation directly, instead of treating the outer Python process as
the launcher, and compare the launcher's complete environment. These fixture
improvements require fresh actual replay and cleanup. No production inheritance
or token restriction may be weakened to satisfy the test.

Resolution verified 2026-10-24 on a fresh actual Windows run: both eleven-method
replays pass the exact-event check. The final candidate child handle is invalid,
and the original parent event remains unsignaled; this does not retroactively
identify the earlier candidate object. Removing the explicit inherited-handle
list causes exactly one assertion failure, with no errors or skips, and its owned
scope is absent. Direct launcher-token and complete-environment comparisons also
pass. Production source is unchanged; only the native and Python fixtures differ
from the first failed snapshot. All six controls, data/connection regressions,
local gates and independent cloud cleanup pass. Preserve the original failed
workflow. See the [process evidence](../plans/migration/evidence/03.3-windows-initialization-process.md).

## D289: restricted initialization draft inherits unsafe library search locations

Found 2026-10-24 during review before the first actual restricted-process run.
The uncommitted launcher supplies the executable explicitly but inherits the
parent working directory and PATH. Windows may search those locations for a
missing DLL dependency. Token restriction and an image hash do not constrain that
search. This is a source-review finding; no injected DLL or actual exploit is
claimed. Keep the pinned resource and redistribution constraints unchanged.

The correction observes the native Windows/system directories, fixes the child
working directory and PATH to the system directory, and replaces inherited
SystemRoot/WINDIR values in the child block. The parent environment is unchanged.
Require actual override refusal, an independent weakened-source control, full
replay and cleanup before resolution. Password delivery and server composition
remain separate work.

Resolution verified 2026-10-24 on actual Windows: malicious inherited PATH,
SystemRoot and WINDIR values do not change the child's native system directory,
fixed PATH or OS location values. The parent's complete environment remains
unchanged. Restoring inherited child PATH causes exactly one assertion failure,
with no errors or skips; its scope is independently absent. Both complete
initialization-process replays, the other five controls, data/connection regressions,
local gates and independent cloud cleanup pass. Full initdb helper/shell/crypto
environment policy remains part of the next consumer, beyond the current fixed
version command. See the [process evidence](../plans/migration/evidence/03.3-windows-initialization-process.md).

## D288: data-directory fixture removes privileges needed by PostgreSQL bootstrap

Found 2026-10-24 in the first actual protected-data Windows run. Eleven data
methods pass, but the pinned PostgreSQL initialization method exits one during
post-bootstrap initialization. Its private diagnostics report repeated access
denials and signal-listener pipe error 5. Earlier initialization stages, including
creation of the protected directory's children and configuration files, complete.
The twelve-method suite fails in 30.551 seconds; refusal controls and the restored
replay are not reached. Preserve the original controller, source and logs.

The fixture disables every process-token privilege before running both filesystem
and PostgreSQL cases. That restriction exceeds its intended purpose of preventing
backup/restore bypass of ACL checks. The correction disables only those two
privileges and checks that every other privilege is unchanged. An independent
control must reproduce the original failure with all privileges disabled, followed
by a full original-source replay and cleanup. The exact privilege behind the pipe
failure is not yet isolated; do not infer a production data-directory ACL defect
or weaken its ownership, inheritance or pinning requirements.

Resolution verified 2026-10-24 on a fresh actual Windows run: both complete
twelve-method corrected replays pass, including pinned initialization, inherited
PID-file reads and supported shutdown. The old all-privileges-disabled control
reproduces the exact signal-listener pipe error 5 and one expected assertion
failure; its owned scope is independently absent. Production Rust source is
unchanged. Three native refusal controls, storage/metadata regressions and all
twelve authenticated connection methods pass. Both data PostgreSQL receipts
establish verified resources, private inheritance, unchanged data ACL, stopped
server, signaled held process and absent storage. The controller exits zero;
all five cloud resource types are independently absent. The exact individual
privilege responsible remains unisolated and is not needed to justify preserving
unrelated privileges. Original failure receipts remain unchanged. See the
[data-directory evidence](../plans/migration/evidence/03.3-windows-data-directory.md).

## D287: late transport source links miss the final repository hygiene gate

Found 2026-10-24 during the next data-directory static graph. Two upstream
source links added after the transport static run fail the repository's
reviewed-organization URL rule. The transport commit's custom documentation
review does not exercise that rule; its final evidence therefore omits a required
post-documentation hygiene replay. These are upstream source references, not
private developer-account links. Preserve `data-static.log` and the prior commit.

Resolution: both references now link to the pinned official PostgreSQL source
archive. No hygiene rule or exception is changed. Run the repository hygiene gate
again after final documentation changes, in addition to the privacy/link review.
The initial data-directory static attempt remains a failed gate, not a pass.

## D285: the Windows process controller expects the previous workload marker

Found 2026-10-24 after the corrected Windows process workload passes all child,
foreign-user, pinned PostgreSQL, refusal-control and restored-source checks.
The workload emits `EB_WINDOWS_PROCESS_PASSED` and the remote command returns
success, but the private controller still requires `EB_WINDOWS_LIBRARY_PASSED`.
It raises a completion-receipt error and exits one. Its guarded cleanup completes;
independent queries establish all five cloud resource types absent. The original
controller, captured output and source ledger remain unchanged.

The controller copied the older library completion check without updating its
expected workload. Correct the exact-line marker check and test the captured
output plus missing, repeated, wrong-workload and decorated-marker controls.
Do not rewrite the historical nonzero controller result or count the receipt
failure as a failed native process test.

Resolution, 2026-10-24: the original controller digest matches its captured
ledger, and its completion error reproduces against the captured successful
workload. A separate corrected controller requires exactly one complete process
marker line. Its actual check accepts the unchanged captured output and refuses
all five missing, duplicate, old-workload, prefixed and suffixed controls. The
native results and independent cleanup remain valid; the original controller
exit remains one. D285 is resolved by the separately verified receipt correction,
without claiming a rerun or rewriting the historical controller.

## D284: the Windows process fixture cannot launch an extended-length image path

Found 2026-10-24 during the first actual Windows process-ownership workflow.
Seven applicable child-process methods pass, but the Unicode/long-path method
fails before invoking the native identity boundary: Python process creation
returns Windows error 206. One separately supplied foreign-user method is
skipped, and the full task fails after 4.413 seconds. The eight library
regressions and 53 policy cases pass. PostgreSQL and refusal controls do not run.
The controller fails; independent queries confirm all five cloud resource types
absent.

The fixture omits the explicit executable argument. Windows documents a
`MAX_PATH` limit on command-line module discovery when `lpApplicationName` is
null, even though the selected image uses extended-length syntax. The correction
supplies the executable separately and retains a path longer than 260 characters.
A fresh complete workflow, original-launcher failure control and exact-source
replay are pending. No native identity policy is weakened. See the
[process evidence](../plans/migration/evidence/03.3-windows-process-ownership.md).

Resolution, 2026-10-24: the corrected actual Windows method passes with the
same extended Unicode path and an explicit assertion that it exceeds 260
characters. Reinstating the original omitted executable produces exactly one
Windows error 206. Restoring exact fixture bytes passes the complete method
again. All nine child/user methods, pinned PostgreSQL cases, native refusal
controls and the final strict replay pass. Both workflows terminate and all five
cloud resource types from each are independently absent. D284 is resolved as a
fixture-launcher defect; no native process-identity policy was weakened.

## D283: profile environment overrides make Windows credentials unavailable

Found 2026-10-24 during the corrected Windows credential-persistence workflow.
All eight metadata methods, fourteen storage methods and 53 policy cases pass.
Six of seven credential methods pass, including concurrent create-only writes,
malformed-value refusal and bounded lock contention. The environment-override
method receives `Unavailable` instead of the expected duplicate refusal when
`LOCALAPPDATA`, `APPDATA` and `USERPROFILE` point to a fresh decoy. All eight owned
credential scopes are independently absent. The complete task fails in 62.946
seconds; refusal controls and second-boot persistence are not reached.

This outcome does not identify the failing native boundary. Preserve the failed
source and logs under `credential-corrected-` in
`.local/windows-resources-20261023/`. Its controller exits one and all five cloud
resource types are independently absent. Add native path-resolution observations
and individual-variable cases. The fourth workflow's independent API observations identify the failure:
implicit known-folder lookup returns `0x80070003` under `USERPROFILE` overrides.
The explicit owned process-token lookup returns the identical OS path under
every individual and combined override. The complete credential suite and
restored-source replay now pass. Second-boot persistence and final cleanup are
still pending, so D283 remains open.

Resolution, 2026-10-24: the complete fourth Windows workflow passes all
seven credential methods, fourteen storage methods, eight metadata regressions,
five independent refusal controls, exact-source replay and second actual boot.
Persistent fingerprints survive, duplicate replacement is refused and the
session-only control disappears. All 31 historical synthetic scopes and all
five cloud resource types are independently absent. The controller exits zero.
Local/cross-target gates pass; the pure Rust and TypeScript four-metric gates
remain enforced. See the [credential evidence](../plans/migration/evidence/03.3-windows-credential-persistence.md).

## D282: first interactive Windows credential reads are unavailable

Found 2026-10-23 during the Windows credential-persistence prerequisite after
`99c5e8d`. Actual Windows Server 2022 x64 native analysis and 52 policy cases
pass. In a verified interactive desktop session, six of seven process methods
fail on their initial read of a fresh synthetic scope with `Unavailable`;
invalid-scope rejection passes. The seven-method run takes 8.393 seconds.
No fixture credential is created, and the owned-scope ledger is empty. Refusal
controls, restored-source replay and second-boot persistence are not reached.

The current portable error deliberately omits OS details, so the retained first
run does not identify whether known-folder resolution, protected coordination or
Credential Manager itself rejects the read. Do not infer a root cause from the
shared error. Preserve the failed workflow, add bounded private boundary
observations, reproduce and fix the cause without weakening ownership, locking,
create-only semantics or the interactive gate. Private evidence uses
`credentials-` under `.local/windows-resources-20261023/`. The controller exits
one after guarded cloud cleanup; all five cloud resource types are independently
absent. A second isolated run adds bounded private boundary observations and
restores exact original source before the full test replay.

The second workflow reproduces the same six failures after exact diagnostic
source restoration, in 1.772 seconds. Both direct and strict task environments
report the same rejection: the OS app-data directory has an Administrators owner
and grants only the current user, System and Administrators full access. The
ordinary storage lease requires a user-owned immediate parent, so it refuses
that directory before credential access. This is a composition error, not a
Credential Manager denial or strict-environment difference. Both failed
controllers exit one and all five resource types are independently absent for
each. Diagnostic receipts use `credential-diagnostic-` in the same private directory.

The correction creates two protected user-owned application levels below the
existing OS-managed ancestors. Existing owner/ACL policies and ordinary acquisition
remain strict; no OS directory ACL is changed. New actual-process tests require
both private levels, preserve the parent ACL, reject junctions and share the
persistent lock across acquisition modes. Both compiler targets and the expanded
pure coverage gate pass. The corrected interactive workflow passes all fourteen storage methods and the
initial credential operations. Its separate environment-override failure is D283.
All eight owned credential scopes and all five cloud resource types are
independently absent. D282 remains open until the complete corrected proof passes.

Resolution, 2026-10-24: the complete fourth Windows workflow passes all
seven credential methods, fourteen storage methods, eight metadata regressions,
five independent refusal controls, exact-source replay and second actual boot.
Persistent fingerprints survive, duplicate replacement is refused and the
session-only control disappears. All 31 historical synthetic scopes and all
five cloud resource types are independently absent. The controller exits zero.
Local/cross-target gates pass; the pure Rust and TypeScript four-metric gates
remain enforced. See the [credential evidence](../plans/migration/evidence/03.3-windows-credential-persistence.md).

## D281: Windows administrative output is decoded as a UTF-8 protocol

Found 2026-10-23 after the seventh resource run passes all ten applicable Windows
resource methods and reaches initialization, then exits with a generic verification
error. The original error class is not retained, so that run alone does not
identify its cause. Separately retained sixth-run initialization output has exit
zero and contains invalid UTF-8. Replaying those exact bytes through the previous
runner deterministically raises `UnicodeDecodeError`. This repeats the known
administrative-output boundary from D034; it is not a UTF-8 database-data failure.

The correction treats initialization output as opaque status bytes while checking
the exit code and actual cluster version. Text/JSON commands still require UTF-8;
invalid text now retains raw output, exit status and a structured decoder-failure
label. Real child-process controls verify opaque success, strict-text rejection
and nonzero refusal in both modes. Eleven local methods pass; the Windows-only
ACL method is skipped locally. The eighth replay result is recorded below.
All five cloud resource types from the seventh failed attempt are independently
absent. Preserve its generic-error uncertainty instead of assigning an unobserved
exception class to it.

Resolution verified 2026-10-23: the eighth actual Windows strict task passes
all eleven applicable resource methods and the complete original Unicode binary/
data initialization scenario in 2 minutes 56.607 seconds. Strict text rejection,
opaque status preservation and both nonzero failure modes remain tested. The
controller exits zero and all five cloud resource types are independently absent.
The seventh generic failure retains its unobserved exception-class uncertainty.
See the [complete corrected evidence](../plans/migration/evidence/03.2-windows-resource-preparation.md#complete-corrected-windows-verification).

## D279: Windows resource scenario fails without retaining the child status

Found 2026-10-23 in the fourth authenticated resource run. Windows native analysis,
fifty policy cases and all eight applicable resource methods pass; one Unix-only
method is skipped. The subsequent complete resource scenario exits nonzero after
3 minutes 51 seconds for the whole task. Its final command log is empty, and the
failure logger does not retain the command identity or exit status. Four separate
integrity-refusal logs are retained, but no final preparation/initialization
receipt is produced. The exact failing operation and root cause are unproved.

The controller exits nonzero and all five cloud resource types are independently
absent. Add fixed phase observations and structured private command failure
metadata, reproduce, and resolve the actual failure before claiming resource
completion. Preserve this failed attempt even if a later replay passes.

The fifth diagnostic run narrows the failure to `initdb.exe` returning
`0xc0000135` (`STATUS_DLL_NOT_FOUND`). Preparation, independent reconstruction,
all tamper controls, the compiled anchor and fixture ACL setup pass; all six
observed Windows environment names are present. The specific dependency/access
failure remains unproved. The fifth run fails and its final independent cleanup
audit passes. The sixth differential run repeats the original status outside
strict task filtering. Both path variants report their version; ordinary-path
initialization and Unicode-path initialization after explicit user permissions
succeed in separate fresh ASCII data directories. The original failed workflow
is preserved, and all five cloud resource types are independently absent.
Resource records show administrator ownership and inherited owner-rights rules;
the observations do not identify one specific DLL. The production staging
correction now establishes explicit current-user inheritance before extraction;
the seventh run passes the actual ACL method and all integrity stages but fails
at initialization with a generic verification error. D281 records the independent
administrative-output defect. The complete corrected result is recorded below. See the
[diagnostic evidence](../plans/migration/evidence/03.2-windows-resource-preparation.md#child-status-diagnostic-continuation).

Resolution verified 2026-10-23: the protected explicit current-user staging
correction, structured command diagnostics and D281 output correction pass the
complete original Windows resource scenario. Preparation, independent byte
reconstruction, four tamper controls, the compiled anchor, Unicode binary/data
initialization and owned cleanup all pass. Removing the staging effect fails the
independent real ACL control. The controller exits zero and all five cloud
resource types are independently absent. Earlier failures remain preserved;
no particular DLL or unrecorded seventh-run exception is retrospectively inferred.
Production redistribution remains separately pending under D272.

## D280: OS-only Windows environment removal can leave cached native defaults

Found 2026-10-23 during review of the uncommitted Windows connection prerequisite.
The first draft removed inherited PostgreSQL names from the OS environment in
place. Microsoft documents separate native C-runtime environment tables initialized
at startup; checking only the OS view cannot prove that every native dependency
has discarded inherited defaults. No product connection consumer used this draft.

The replacement starts a clean image before application resources exist, relays
its exit status, and keeps the existing Unix replacement behavior. A native fixture
initializes the C-runtime environment before entry and verifies it again afterward.
Resolution verified 2026-10-23: all six actual Windows process methods pass,
including rejection of OS-only removal by the independent native-runtime view.
The strict uncached task passes in 7.481 seconds. Both Windows compiler targets,
the final local native graph, and both focused Linux runs pass. All owned cloud
resources and containers are independently absent. The accompanying resource
experiment fails separately under D279; that workflow is not counted as a pass.
See the [native environment documentation](https://learn.microsoft.com/en-us/cpp/c-runtime-library/environ-wenviron?view=msvc-170).

## D278: Windows ZIP validation observes normalized names instead of archive names

Found 2026-10-23 in the third authenticated Windows resource run. Native analysis
and fifty policy cases pass, but the resource unit gate has one failed method
and one Unix-only skip. The malformed backslash case does not raise. Python's
ZIP writer normalizes the fixture name on Windows; inspection also finds that
the production reader validates the normalized member name, losing original
backslashes or NUL suffixes. Removing every trailing slash additionally accepts
a noncanonical repeated separator. No production preparation case runs after
the failed unit gate.

The extractor now requires original and normalized names to agree and removes
only one directory terminator before canonical checks. The fixture writes and
checks exact malformed header bytes, then simulates Windows reader normalization
on every host. The new control rejects the old extractor for all three cases;
all nine corrected local methods pass. Fresh pinned-archive extraction and
privacy pass all 711 selected files, with owned cleanup. Actual corrected
Windows replay remains pending. All five cloud resource types from the failed
third attempt are independently absent.

Resolution verified 2026-10-23 in the fourth actual Windows run: all eight
applicable resource methods pass, with the Unix-only permission method skipped.
The corrected original-name boundary and unchanged production archive pass that
gate. The subsequent full resource scenario fails separately under D279; it is
not represented as passing. All five resource types are independently absent.

## D277: default SCP transfer closes before Windows source acquisition

Found 2026-10-23 in the second authenticated resource attempt. The cloud CLI's
default SCP transfer exits 255 with `Connection closed`, before checksum
readback, tool acquisition or tests. Guarded cleanup and independent provider
queries confirm the VM, disk, firewall, subnet and network absent.

The continuation selects the legacy SCP protocol explicitly and preserves the
exact previous archive and hash verification. A protocol mismatch is an inference
from the client/server combination, not a captured server-side diagnosis. The
first framed-upload failure remains separate under D276.

Resolution verified 2026-10-23: Resolved for transport compatibility in the third authenticated run: explicitly selecting the legacy SCP protocol transfers the complete unchanged archive, and independent remote SHA-256 readback matches. The later unit failure is D278. The original connection-closure cause remains unproved; the failed default-protocol attempt and its independent cleanup evidence are retained.

## D276: Windows resource source upload stalls before checksum readback

Found 2026-10-23 after the authorized cloud login was refreshed. The fresh
resource run reaches an authenticated SSH connection, but the framed source
upload produces no checksum within its 180-second bound. No tool acquisition,
build or Windows test runs. The controller exits nonzero after guarded cleanup.
This resembles D046's earlier transport symptom; an identical cause is not
established. Preserve this failed attempt separately from any later replay.

The private continuation uses the cloud CLI's supported SCP transfer for Windows
Server, followed by an independent SHA-256 readback before extraction or execution.
Actual corrected execution and independent cleanup verification remain pending.

Resolution verified 2026-10-23: Resolved for source transport in the third authenticated run: the supported SCP path with its compatible protocol transfers the complete archive and passes the unchanged remote SHA-256 guard. The original framed-upload timeout cause remains unproved. No timeout was relaxed, no partial upload was accepted, and the failed attempt retains its independent cleanup evidence. The later unit failure is D278.

## D275: strict task environment omits the installed Windows compiler settings

Found 2026-10-23 before the authenticated Windows resource run. The uncached
resource task passes resource paths but drops `CARGO_HOME`, `RUSTUP_HOME` and
MSVC include/library settings under Turborepo's strict environment. The prepared
host installs Rust outside its default location and initializes MSVC explicitly;
the task must retain those settings for its Rust builds.

The task now passes the two toolchain homes plus `INCLUDE`, `LIB`, `LIBPATH` and
`VSLANG`. The actual Windows task invocation remains required to verify the fix.

Resolution verified 2026-10-23: Resolved in the third authenticated run: the actual uncached Windows task successfully builds and runs its native resource inspector through Cargo in the configured toolchain locations. This validates environment forwarding despite the separate later ZIP-name method failure (D278); the whole resource task remains failed. The new metadata/storage task forwarding uses the same explicitly scoped variables.

## D274: resource preflight treats redistribution evidence as an implementation blocker

Found and resolved 2026-10-23 after the developer questioned the stop following
`6756123`. The preflight correctly identifies missing production redistribution
evidence, but incorrectly requires an acquisition-route decision before doing
authorized internal implementation and Windows tests. That decision is not a
prerequisite for continuing with the already-approved pinned EDB archive.

The continuation preserves that archive and D272's preproduction scope, adds
preparation/reconstruction and actual-Windows test orchestration, and reports
redistribution readiness separately. No locked technology choice or acceptance
requirement changes. Local checks pass; actual Windows execution remains
pending the separate expired cloud-login condition. See the
[implementation evidence](../plans/migration/evidence/03.2-windows-resource-preparation.md).

## D273: resource-review draft overstates archive-wide runtime absence

Found and resolved 2026-10-23 before committing the Windows resource preflight.
The draft says that both imported Visual C++ runtime DLLs are absent from the
entire archive. The initial import audit establishes their absence from the
production selection only. A separate complete archive-name readback finds
`vcruntime140.dll` in the excluded pgAdmin Python subtree, while `msvcp140.dll`
and a redistributable installer are absent. The evidence and D272 now state the
precise scope. The unrelated runtime copy does not complete the dependency or
redistribution gate. No source, resource selection or production behavior changes.

## D271: Windows permission-denial fixture does not establish effective refusal

Found 2026-10-22 in the corrected-policy Windows replay. All fifty native policy
cases and ten of eleven filesystem/process methods pass, including ancestor
classification, private installer-grant refusal and both long-path cleanup
paths. The creation-denial method fails because native creation returns success
despite the fixture's intended deny rule. The entire suite remains failed.

Resolved 2026-10-23 UTC in the fifth fresh Windows replay. The launcher observation confirms
backup and restore privileges enabled. The fixture disables privileges in its
own Python process and inherited children, verifies the intended deny ACE, and
requires independent OS directory creation to receive permission denial before
invoking native code. All eleven methods and fifty native policy cases pass;
the original native refusal, unchanged-ACL and absent-directory assertions are
preserved. Independent queries confirm every cloud resource absent. No host
account setting or production ACL policy changes. The original failed attempt
remains in the [Windows storage evidence](../plans/migration/evidence/03.3-windows-storage.md).

## D270: a private process monitor assumes a nonempty JSON pipeline

Found and resolved 2026-10-22 while monitoring the corrected Windows storage
replay. The read-only remote process query succeeds with empty output when no
process matches its filter. The local diagnostic unconditionally parses JSON
and raises an error. Readback now handles an empty pipeline as zero matching
processes at that instant; it does not infer workload completion or success.
The controller, native checks and cleanup are unaffected and retain their own
results. No tracked production or test implementation changes for this monitor.

A related private readback incorrectly expects exit 1 from the non-Windows
zero-case refusal; the installed unittest runner returns 5. The fixture already
reports the required explicit refusal with zero cases. The corrected audit
requires a nonzero exit, that refusal and zero cases together. This is an
expected platform rejection, not a Windows pass, and no test assertion changes.

## D269: Windows long-path fixture cleanup uses the ordinary path namespace

Found 2026-10-22 in the first actual Windows storage suite. The long-path case
first fails acquisition under D268, then recursive cleanup raises Windows error
145 (directory not empty), obscuring that assertion. Nested fixture creation
uses extended paths, but cleanup passed an ordinary path to the filesystem.
The test result is failed with thirteen assertion failures and one error across
ten methods; subtest failures are counted separately. No success is inferred
from negative cases that encountered the earlier ancestor rejection.

Cleanup now uses the extended namespace for the same marker-verified owned
root, without changing host registry settings or broadening deletion scope.
An additional actual Windows case deliberately raises after creating long-path
contents and requires both the original exception and complete fixture removal.
The positive long-path case also creates each intermediate through the protected
native boundary, ensuring explicit user ownership under the elevated fixture.
Both cases pass in the fourth and fifth runs; the fifth complete eleven-method
suite passes. Every attempt's cloud resources are independently absent. The
original cleanup error remains failed evidence, with boot-disk deletion verified.

## D268: Windows storage rejects the operating system's TrustedInstaller ancestor owner

Found 2026-10-22 during the third authenticated storage attempt. Sanitized
read-only ACL diagnostics classify the drive root owner as Other. An independent
OS account lookup confirms that owner is TrustedInstaller and matches Microsoft's
documented fixed service SID. The original classifier only recognizes the user,
System and Administrators, so policy rejects the normal ancestor chain before
application storage can be acquired. The original-source actual suite now
reproduces that refusal; its complete failed result is retained under D269.

The classifier now recognizes only the documented fixed TrustedInstaller SID
for ancestor ownership and grants. Immediate-parent, application-directory and
lock ownership remain user-only; installer grants on private entries and the
immediate parent remain refused. Fifty native policy cases, complete four-metric
pure coverage, both Windows cross-target Clippy checks and macOS regressions
pass. Actual Windows execution passes the targeted cases in the fourth run and
all eleven methods in the fifth run, with independent cloud cleanup. No Windows
client/minimum-version, packaged supervisor or full phase pass is inferred.

## D267: target-filtered acquisition leaves the Windows offline analysis cache incomplete

Found 2026-10-22 in the second authenticated Windows storage attempt. The pinned
installer succeeds, but offline Clippy panics while attempting to acquire the
locked `core-foundation` 0.10.1 crate. The preceding Windows-target-only fetch
did not populate that dependency. No policy or filesystem test runs; this is a
failed workload preparation attempt, not Windows storage execution evidence.

The private workload now performs both locked fetches without a target filter,
following the documented [complete dependency acquisition](https://doc.rust-lang.org/cargo/commands/cargo-fetch.html).
Compilation and tests retain `--locked --offline`; no dependency version,
checksum, assertion or warning policy changes. The third authenticated run
passes formatting, both native Clippy checks and all 49 original policy cases.
Its storage-suite failures belong to D268/D269. Independent queries confirm
all five cloud resource types absent. The original failure does not establish
why this Cargo analysis path requests an inactive-platform dependency.

## D266: the Windows installer pin uses a mutable rustup distribution URL

Found 2026-10-22 in the first authenticated Windows storage run. Microsoft build
tools install successfully, then the rustup download fails its pinned SHA-256.
No Rust installation or native test runs. Guarded deletion and an independent
five-resource absence audit pass; the failed attempt remains recorded.

The official archive checksum and downloaded bytes for rustup 1.29.1 match the
existing approved pin exactly. The mutable distribution endpoint now publishes
1.29.2 with another checksum. The pin now uses the documented versioned archive
URL without changing the hash or Rust 1.91.1 toolchain. The next two fresh Windows runs
verify and install that exact archive successfully. All five resource types
from each run are independently absent. No checksum check, signature check
or transport validation is relaxed; subsequent failures retain D267–D269.

## D265: Windows storage fixture contains invalid embedded commands

Found 2026-10-22 while reviewing the first authenticated Windows replay. Both
embedded PowerShell scripts contain a stray leading addition marker. Python
syntax compilation cannot validate the embedded shell language. The earlier
compilation-only milestone never ran these cases on Windows and did not claim
they passed.

The markers are corrected before the fresh cloud source snapshot. A Windows
parser control rejects the original prefix and accepts the corrected prefix.
Initial review also suspected literal backslash/n byte expectations; comparison
with the committed file and AST readback establishes those were already actual
newlines and require no change. Both corrected scripts execute in the first
actual Windows suite; its separate policy and cleanup failures retain D268/D269.
No production policy or assertion outcome is weakened. The original committed
fixture remains the finding's source.

## D263: Windows storage execution cannot refresh the cloud CLI login

Found 2026-10-22 at the first read-only image query of the prepared Windows
storage fixture. The CLI reports that interactive reauthentication is required
and cannot prompt during noninteractive execution. The controller exits with
failure before any create operation; its ledger has zero resources and no
instance identity. No Windows test ran and no cloud runtime result is claimed.

Resolved 2026-10-22 after the developer renewed the existing CLI login. The
same account executes the bounded Windows fixtures, including the first actual
native policy and storage suites. Every created resource from all five
authenticated attempts is independently confirmed absent. Their installer,
cache, policy and fixture failures retain D266–D269 and D271 and are not test passes.
The original zero-resource authentication failure remains preserved. No account
change, credential copy or compilation-only runtime claim is made. See the
[Windows storage evidence](../plans/migration/evidence/03.3-windows-storage.md).

## D264: new evidence uses an upstream URL rejected by repository privacy policy

Found 2026-10-22 during the final Windows storage documentation scan. The
upstream binding repository link triggers the generic GitHub account-URL rule.
The check fails; no documentation is committed on that failed result.

Resolution: link to the official Windows documentation for the same binding
instead. The account-URL rule and exception inventory remain unchanged. Final
source/document privacy verification passes for 671 inputs with the original
rule and exception inventory unchanged.

## D262: initial Windows storage analysis rejects constant and test syntax

Found 2026-10-22 while compiling the new storage boundary. The first Windows
cross-target check references a constant not exported by its selected binding
features and retains an unused import. Native Clippy separately rejects a
boolean test match expression that should use `matches!`. These attempts fail
before real Windows execution and do not count as platform verification.

Resolution, 2026-10-22: use the documented fixed-drive value, remove the unused
import and express the independent test matrix with `matches!`. Windows GNU/MSVC
Clippy and the native/local static gates pass without warnings or suppressions;
all twelve pure native files meet 100% across four LLVM metrics. Actual Windows
runtime evidence was separately blocked under D263; the subsequent authenticated
storage continuation passes its scoped Windows Server cases and cleanup.

## D261: cleanup readback assumes the casing of a Docker diagnostic

Found 2026-10-21 in the private startup-progress cleanup audit. The helper expects
`No such object`, while the installed Docker returns `no such object` for both
already removed Linux fixtures. Inspection returns an empty JSON array and the
independent run-label listings are empty. The failed helper result is retained;
it is not evidence that those containers remained.

Resolution, 2026-10-21: normalize the diagnostic's case while requiring exit one,
an empty JSON inspection result and a successful empty exact-run-label listing.
The final independent audit passes. No deletion authority or disposable-target
guard changes. D121 separately records the actual interrupted-run leftovers and
their guarded removal.

## D260: stopping startup observation removes its status announcement

Found 2026-10-21 during 03.3 accessibility review. The progress consumer shows
its stopped-wait confirmation but removes the live status region, leaving the
state change without explicit announcement semantics. A new component regression
fails because the confirmation has no accessible status role.

Resolution, 2026-10-21: retain a polite atomic status announcement around the
existing stopped-wait presentation. The regression passes without changing its
layout, native cancellation, or bootstrap authority. Component and keyboard
browser checks assert the stopped message and absence of the loading spinner.
The failed control is preserved in the progress evidence.

## D259: new progress test wiring violates existing gate contracts

Found 2026-10-21 during the first 03.3 progress checks. The new Rust source was
classified as TypeScript pure code in the root inventory, a test closure retained
an overly long inferred borrow, and the native coverage harness could not resolve
a crate-root re-export used by the test. The platform assertion also compared
JSON field order, and the tests used a Promise helper newer than the approved
TypeScript library target. Those attempts failed and do not count as verification.

Resolution, 2026-10-21: use `native-pure` classification, a test function with
typed reference parameters, direct policy-module import, parsed payload comparison,
and a compatible deferred-promise fixture. The corrected scoped static, unit,
integration and component gates pass. Native unit coverage and every rejection
control pass for both owners. No production target, threshold, assertion outcome,
or deadline was weakened. Earlier failed logs remain in the private receipt set.

## D257: the shared request deadline abandons slow native bootstrap

Found 2026-10-21 while tracing 03.3 progress admission before adding its UI
consumer. The shared data adapter applies its ten-second ordinary request
deadline to local bootstrap, although the native supervisor deliberately permits
long initialization/recovery. A new controlled-clock regression fails with
`retry_later` before a pending local bootstrap can complete. The native lifecycle
continues, so repeated retries can occupy its bounded command slots.

Resolution, 2026-10-21: only local bootstrap is exempt from the ordinary
request deadline. Caller/scope cancellation, stale-result refusal and native
admission stay intact; hosted requests and mutations remain bounded. All 476
unit, 125 integration, 682 database, thirteen component and twenty browser cases
pass. All four current packaged lifecycle scenarios verify slow initialization,
cancelled waiters, retained native admission and same-identity retry; all four
ordinary production packages pass. D258 separately retains the first matrix's
unexplained Intel debug driver timeout. See the [lifetime evidence](../plans/migration/evidence/03.3-bootstrap-lifetime.md).

## D256: UI evidence cites the backup requirement instead of localization

Found 2026-10-21 while reviewing the current acceptance record for the packaged
replay. The original UI foundation paragraph cites R23, which requires backup
round trips, although that slice only exercises localization and presentation.
The intended localization mapping is R32. No backup proof occurred in that slice.

Resolution, 2026-10-21: correct the mapping to R32. Preserve the actual UI
evidence and every row's status; R23 remains Planned. Documentation review
checks the mapping against the matrix definitions and the recorded tests.

## D255: packaged readiness assumes the temporary header's HTML element

Found 2026-10-21 during the post-restart packaged test review. The native
WebView fixture searches only for `h1`, while the restored original header
exposes a level-one heading through `role="heading"` and `aria-level="1"`.
This selector no longer describes the shared UI's semantic readiness contract.
Accept either native or explicit level-one heading markup while retaining the
exact product-title assertion. Verify the current packaged lifecycle matrix;
source review alone does not establish a passing native run.

Resolution, 2026-10-21: the fixture accepts native or explicit level-one heading markup and retains the exact product-title assertion. All four current ARM/x64 debug/release packaged lifecycle scenarios pass with the restored original UI. All twenty shared browser cases also pass. No native application logic or readiness timeout changes.

## D253: modal comparison captures a sheet before presentation

Found 2026-10-20 during manual review of the original-component screenshot
matrix. The fixture treats the presence of `show-modal` as readiness and captures
an unpresented sheet. Pixel agreement between those frames establishes no modal
fidelity. Discard the modal comparison results. Open both fixtures after app
mount and wait for `ionModalDidPresent` before capturing; manually inspect the
resulting dialogs. The first correction places its trigger behind the page and
is also invalid; the trigger must be visibly actionable inside page content.

Resolution, 2026-10-20: both fixtures open a visible in-page trigger and wait for ionModalDidPresent. Screenshot animation suppression was also moving the settled sheet out of view, so capture now preserves animation state and verifies the visible title geometry. The port fixture imports the same Ionic padding stylesheet. Eighteen actual presented-modal pairs match exactly and were manually reviewed. The persistent browser fixture verifies visible heading, actions and content at phone/desktop sizes. Its first locator incorrectly searched for slotted light-DOM descendants beneath the shadow dialog wrapper; corrected semantic locators pass. All initial unpresented captures are invalid, not evidence.

## D252: discard confirmation focuses an unready Ionic button

Found 2026-10-20 during the shared UI port. The keyboard browser regression
shows the discard prompt, but its Keep editing control is not focused. The
focus effect runs before Ionic has attached the button's inner native element.
Review also finds that a disabled native fieldset alone does not make custom
Ionic option controls inert while confirmation or saving is active.

Schedule focus after component layout, cancel the frame during cleanup, and
make the option region inert during confirmation/saving. Preserve the single
dismissal gate, restore focus, cancellation and retry tests. Verification pending.

Resolution, 2026-10-20: a cancellable layout frame focuses the hydrated Keep editing button; the option fieldset is inert during saving/confirmation. Explicit Tab cycling handles the nested confirmation, with focus restoration and the single dismissal gate retained. Final keyboard, dismissal, pending cleanup and cancellation cases pass. Intermediate attempts and the incorrect assumption that inert controls disappear from role locators remain in private browser logs.

## D251: retained home-card header overflows at enlarged phone text

Found 2026-10-20 in the original-component comparison and responsive browser
fixture at a 360px viewport with 150% text. The port and original have the same
horizontal overflow: the title group will not shrink beside the fixed icon
controls. Equivalent screenshots initially match, but that is not acceptable
control accessibility. Keep the original dimensions and styles while permitting
title truncation and preserving the count and both action targets. Verification
of the narrow correction and unchanged ordinary layouts is pending.

Further 200% visual review finds the original app title pushing the menu outside
the viewport and card action icons colliding even after simple title truncation.
Allow the app title to shrink, and wrap the original card controls into a second
row only when their container cannot accommodate enlarged text. Keep fonts,
icons, colors, fixed card heights and ordinary layouts unchanged.

Resolution, 2026-10-20: the title can shrink without clipping glyph overhang, and the original card action controls wrap only at insufficient container width. Original fonts, icon targets, colors and fixed card heights remain. Ordinary layouts match pixels; twelve enlarged-phone comparisons document the intentional correction. Browser checks verify separate 200% action targets, header menu access and scrolling/clicking empty and retry actions.

## D250: settings reads its lazy catalog before namespace readiness

Found 2026-10-20 during the initial shared UI port browser run. The new settings
component computes section labels and a hidden selection dialog before the
settings catalog has loaded, producing missing-translation warnings in the
expanded and RTL fixtures. Loading/error states must use the common catalog;
mount translated settings content only after namespace readiness. Verify failed
load/retry and both preview locales without premature missing-key reports.

Resolution, 2026-10-20: loading/error returns precede settings-catalog evaluation. Common translations cover those states; settings controls mount only after namespace readiness. Missing-catalog retry and both pseudo-locale browser cases pass without premature missing-key warnings in the final twenty-case run.

## D249: first x64 release packaged bootstrap fails without retained state

Found 2026-10-20 during actual macOS packaged lifecycle verification under local
x64 emulation. Package integrity and WebView readiness pass, but the first valid
bootstrap fails the recovery-required/empty-budget assertion. The fixture does
not yet retain its result classification or installation stage, so the cause is
unknown. Guarded cleanup passes. ARM debug/release and x64 debug success cannot
replace this failed release result. Add bounded non-secret state observations
and reproduce before claiming the fourth package scenario passes.

The diagnostic replay returns `retry_later` at `cluster-initializing`, with both
credential scopes present. The exact bundled x64 `initdb` independently fails
with `shmget`/ENOMEM for a 56-byte segment. A native ARM process also fails to
allocate a new 56-byte private segment with ENOMEM. This establishes a host-wide
shared-memory allocation failure at the time of the replay, rather than a
release-only application failure. Two existing segments are visible, so a simple
segment-count explanation is not established. Neither belongs to a positively
identified current disposable scope; neither was removed. No kernel setting was
changed. The original sparse first attempt's cause remains unproved.

Owned application/keychain/database scopes and the separate initdb-only scope
are absent. Actual x64 release lifecycle remains pending host recovery and a
fresh complete scenario; a later pass must not erase these failed attempts.

Resolution of the current blocker, 2026-10-21: after the developer restarted the host, the native 56-byte allocation succeeds before and after the complete packaged matrix; each probe removes only its own segment. Current ARM/x64 debug/release lifecycle scenarios and all four ordinary production package checks pass. Independent rereads confirm eight owned keychain and twenty-four application/socket scopes absent; default ARM resources are restored. The original sparse failure remains unexplained and all failed attempts are preserved. This resolves the measured host allocation blocker without asserting its underlying cause or complete phase acceptance. See [post-restart evidence](../plans/migration/evidence/03.3-post-restart-lifecycle.md).

## D248: shared foundation presentation does not preserve the original UI

Reported by the developer on 2026-10-20 after observing the desktop app. Read-only
comparison with the approved reference confirms that the temporary home,
preferences, modal presentation and theme styles are newly written substitutes.
The original application uses retained header/toolbar components and established
SASS and theme presentation. Existing foundation behavior/localization tests do
not establish visual parity. The native lifecycle continuation did not introduce
these surfaces, but displaying them as the app exposes the incomplete UI port.

Port the original components and styles rather than recreating their appearance.
Preserve required localization, accessibility, cancellation and platform
boundaries; exclude only approved removed features and correct documented
defects. Compare synthetic states at matching viewport, theme and text size.
Do not count the temporary shell, native lifecycle success or new screenshots
of substitute screens as completed UI migration. Resolve the shared foundation
before implementing additional recovery/progress presentation; full retained
feature screens remain with their numbered migration slices.

Resolution, 2026-10-20: the shared foundation now ports the original header, menu, toolbar, icons, home-card rendering, settings structure, modal presentation and SASS. Matching synthetic comparisons establish the scoped visual result: 90 exact pairs and 30 explained composition/accessibility differences. Full feature screens remain in their numbered phases; neither full R16 acceptance nor native packaged visual fidelity is claimed. See [foundation evidence](../plans/migration/evidence/03.3-original-ui-foundation.md).

## D246: the native storage parent check rejects normal macOS delete-denial ACLs

Found 2026-10-20 in the first actual packaged local lifecycle run. Both native
setup and the reservation fixture refuse the OS app-data parent before creating
the application directory. Read-only inspection establishes that its mode and
ownership are private but it carries the normal deny-delete ACL. The policy
allows deny-only ACLs on ancestors but rejects the same harmless restriction on
the immediate parent. No database or keychain credential was created. Guarded
cleanup and an independent repeat of the parent observation confirm absence of
the owned application scopes.

Permit deny-only parent entries while retaining refusal of all extended grants
and every ACL on private database/socket directories and lock files. Never edit
the actual OS parent permissions. The corrected policy and real filesystem
regression are in progress; packaged lifecycle acceptance remains pending.

Resolution, 2026-10-20: the parent accepts deny-only ACL entries and still refuses
all grants; private database/socket directories and lock files still reject all
ACLs. All nine actual filesystem cases, 43 native policy cases and all ten pure
Rust files at per-file 100% pass. The full foundation gate and both Linux
regressions pass. Actual ARM debug/release and x64 debug packaged lifecycles
initialize through the normal OS parent and complete cleanup. The diagnostic
x64 release reaches cluster initialization with both credentials present,
confirming this parent check passes there too; its later host IPC allocation
failure is tracked separately in D249. No OS parent permissions were changed.

## D245: first packaged-lifecycle compile omits the required resource digest

Found 2026-10-20 while enabling the opt-in packaged lifecycle fixture. The first
Cargo invocation enables bundled resources without supplying the previously
verified manifest digest. The existing build guard correctly refuses before
application compilation. No successful fixture build is claimed from that run.

Resolution: the corrected invocation supplies the verified target-specific
digest and the fixture compilation passes. The original failure log remains
recorded and the production resource-trust guard is unchanged. Compilation does
not establish packaged event-loop lifecycle behavior.

## D244: the running local worker cannot recover after a postmaster crash

Found 2026-10-20 during phase 03.3 lifecycle continuation. Killing the owned
postmaster after successful worker bootstrap makes the next call return
`retry_later`, but subsequent calls retain the failed supervisor and never
restart it. A real process regression reproduces the failed second bootstrap.
Explicit worker shutdown followed by a new supervisor preserves committed
identity and enables guarded cleanup. The retry message has no effective
recovery path while the app remains open.

Resolution: retire the failed supervisor through supported cleanup before the
next admitted bootstrap reloads the normal authenticated lifecycle. Both macOS
and both Linux twenty-case suites pass repeated postmaster crashes within one
running worker and restored-credential retry, with stable identity, unchanged
metadata and joined final shutdown. Native/static checks, four macOS packages
and independent cleanup pass. Actual packaged event-loop coverage remains pending.

## D243: temporary socket loss prevents reopening a stopped local database

Found 2026-10-20 while continuing phase 03.3. After a clean supported shutdown,
removing the recorded temporary socket namespace makes the next launch refuse
with a storage error. The durable cluster, credentials and committed identity
remain intact. The regression reproduces the failure and guarded cleanup passes.

Resolution: recreate the same recorded namespace exclusively only after checking
durable storage and confirming that the expected PID is absent or nonexistent.
Both macOS and both Linux eighteen-case runs pass clean-stop/crash recovery and
live/reused PID, missing-credential, dangling-PID and partial-namespace refusal.
Existing-only reopening is unchanged. An isolated missing-liveness-guard control
fails as intended; guarded cleanup and final packages pass. Complete phase 03.3
acceptance remains pending.

## D242: a dangling postmaster link is mistaken for an absent record

Found 2026-10-20 during supervisor review. The failed descriptor-relative open
used `try_exists`, which follows links, to distinguish absence. A dangling link
could therefore reach the startup path as if no PID file existed.

Resolution: inspect the link entry itself and reject every failure except an
actual missing entry. Directory observation also uses checked descriptor-chain
traversal. The real stopped-cluster regression preserves the link, refuses
startup and confirms its absent target is never created.

## D241: integrated keychain fixture crosses executable authorization boundaries

Found 2026-10-20 in the first integrated keychain run. The supervisor fixture
created credentials, but a different fixture executable attempted fingerprint
readback. macOS authorization did not complete within twenty seconds; subsequent
cross-executable deletion also failed. Initialization alone was observed, not
successful lifecycle verification. The retained fixture and two exact synthetic
scopes were independently cleaned through metadata-only native account queries.

Resolution: scoped readback and deletion now run in the same native executable
that creates and consumes the credentials. Its owned ledger records absence
before creation. The corrected integrated run passes initialization, stable
fingerprints across relaunch, deletion and independent native rereads. Actual
application update handover and OS prompt behavior remain pending in 03.4;
this fixture correction makes no broader authorization claim.

## D240: shutdown waits on an unreaped crashed postmaster

Found 2026-10-20 in the first postmaster-termination regression. Shutdown invoked
`pg_ctl stop` while its dead child was still unreaped, so process liveness
checks waited for the stale PID. The thirty-second test and initial guarded
cleanup failed. A later independent liveness/control check confirmed the exact
owned postmaster absent before removing the retained fixture and socket.

Resolution: reap an exited owned child before any PID-based control operation,
clear the process authority and preserve stale metadata for PostgreSQL startup.
The corrected real crash/recovery case preserves committed identity. Early
startup without a complete PID record uses the supported `pg_ctl kill INT`
operation only for the exact unreaped child. No PID-only adoption or forced
termination fallback was added.

## D239: bootstrap policy assumes the production root reexport in coverage

Found 2026-10-20 when the isolated native coverage harness could not compile
the new bootstrap policy and its test. They referred to a root reexport absent
from the harness that deliberately imports every classified pure source.

Resolution: both use the actual owning module path. The unchanged harness
passes all 43 native policy cases, all ten combined pure files at per-file
100% and both owners' rejection controls. No coverage inclusion was removed.

## D238: initdb password pipe uses an unsupported filename convention

Found 2026-10-20 in the first supervisor process run. `--pwfile=-` names a literal
file; it does not select standard input. Four initialization scenarios failed,
and their owned staging was cleaned without claiming successful startup.

Resolution: the Unix supervisor passes the inherited standard-input descriptor as the fixed file argument
and writes the credential through its inherited pipe. No password argument,
environment value or persistent password file is created. Corrected real
initialization, authentication, relaunch and failure-preservation cases pass.

## D237: initial supervisor draft fails warning-denying Clippy

Found 2026-10-20 in the first standalone supervisor compilation. Two unused
imports and a nonminimal boolean expression stop the required Clippy gate.

Resolution: remove the imports and simplify the expression without changing
its ownership check. Subsequent standalone and bundled warning-denying Clippy
checks pass. The first failure remains in the private supervisor log.

## D236: metadata publication accepts a concurrently shared installation lease

Found 2026-10-20 during review of the uncommitted initialization boundary.
`LocalStorageLock` is shareable between threads, while metadata publication
accepts a shared borrow. The OS lock excludes other acquisitions, but does not
serialize callers sharing that same lease. Another caller can finish one pending
record and stage its successor between the first caller's inspection and
publication. No data-loss reproduction is claimed. Require an exclusive borrow
for metadata writes and prove that shared-lease publication fails to compile,
then rerun the affected native checks and controls.

Resolution: All staging/publication entry points require an exclusive borrow.
The real package's compile-fail contract passes on both macOS architectures.
An isolated copy with identical public module/dependency names first passes,
then restoring shared borrows fails the contract because the forbidden caller
compiles. Both macOS filesystem/process replays, the complete macOS native gate,
both final Linux source replays and the repeated unknown-data omission control
pass. No runtime failure is hidden and no test expectation is weakened.

## D235: uncached static invocation combines mutually exclusive cache options

Found 2026-10-20 during phase 03.3 verification. Passing `--force` through the
local runner conflicts with its explicit `--cache=local:rw`, and Turborepo
rejects the command before any task starts. Preserve
`initialization-static-rejected.log`; it is not a failed implementation test.

Resolution: The same tasks run with `--cache=local:w` and the unchanged local
network preload. All 22 tasks pass with zero cache hits. No check or cache
invalidation rule is removed.

The 2026-10-24 Windows credential continuation repeats this command-line
conflict before any task starts. Its failed log is retained as
`credential-profile-static.log`; a fresh local cache directory then runs all
21 static tasks successfully with zero cache hits. This is the same D235
invocation error, not an implementation regression.

The data-directory continuation repeats the same conflict in `data-native.log`
before any task starts. The unchanged native graph then passes with
`--cache=local:w` and the existing network preload; its corrected result is
retained separately as `data-native-corrected.log`.

## D234: resumed Linux initialization checks cannot reach the local container runtime

Found 2026-10-20 while resuming phase 03.3. Both architecture controllers fail
before building or starting their fixtures because the local container daemon is
not running. Their cleanup queries also fail, leaving nonterminal receipts.
Preserve both failed attempts, start the installed local runtime, independently
check their exact labels for absence, and rerun the unchanged scenarios. No Linux
initialization result or cleanup success is established by the failed attempts.

Resolution: The installed local runtime starts successfully. Both failed-attempt
labels are independently absent. Fresh ARM and x64 attempts pass the unchanged
19 filesystem, ten process, 39 policy, four environment and eleven database
cases, entropy reconstruction and standalone Clippy at glibc 2.34. Each
successful controller verifies its container is absent. x64 uses local
emulation. The failed attempts remain recorded separately.

## D233: socket negative-control receipt expects a later assertion

Found 2026-10-18 during isolated socket reopening validation. Replacing existing-only acquisition with creating acquisition fails the intended missing-lock case, but the private controller expects the later file-existence assertion. The case correctly stops earlier on unexpected process success (`0 != 1`), so the controller refuses to issue a passing control receipt. Preserve `socket-negative-first.log` and `socket-negative-first-controller.log`. Match the actual earlier refusal assertion, rerun the isolated control, and independently verify both owned namespaces are absent. No production code or test expectation is weakened.

Resolution: The corrected controller matches the earlier unexpected-success assertion and the isolated repetition confirms exactly one intended failure. Both original and repeated negative-control namespaces are independently absent, as are all other recorded socket process fixtures. Production source remains unchanged.

## D232: broad evidence replacements change historical test and dependency counts

Found 2026-10-18 during the credential documentation review. Updating current
33/28 measurements globally also changes earlier checkpoint and inventory counts,
including previously verified storage/connection evidence. No underlying test log
or result changes. Preserve `local-secrets-historical-counts-first.diff`.

Resolution: historical sections are restored byte-for-byte from the verified
parent revision; current credential measurements are limited to their new section.
The final review compares those historical sections directly and retains their
original scope. No historical test count is promoted to the new result.

## D231: credential import edit also changes method parameter syntax

Found 2026-10-18 while moving credential representation into its measured owner.
An overly broad import replacement also inserts the new type into six purpose
parameters, so desktop formatting refuses to parse the module. The separate
native policy owner still passes its 34 cases; that result does not establish a
passing desktop gate. Preserve `local-secrets-representation-first-format.log`.
Restore the typed purpose parameters and rerun formatting and native verification. The first subsequent Clippy command
also refuses the stale parent dependency edge under `--locked`, before compilation;
preserve `local-secrets-representation-clippy.log`. Refreshing that edge offline
preserves all 453 desktop registry tuples; the native owner adds only the already
pinned zeroize tuple. The corrected standalone Clippy passes, with full corrected
native/coverage verification still pending.

Resolution: Corrected purpose signatures and explicit imports pass formatting, locked standalone Clippy, the full native gate, both macOS keychain replays and all four macOS package builds. Only the intended dependency edges change; all 453 registry version/checksum tuples remain unchanged.

## D230: pure credential representation remains inside an entropy effect module

Found 2026-10-18 during review after the first native, keychain, Linux and package
checks pass. Credential conversion and access live beside the OS entropy call
in an effect-classified file, so their pure behavior is outside the native
per-file unit measurement. The existing 33-case and seven-file results measure
the explicit policies, not this representation. Move the owned credential type
and its pure conversion/access into the measured native owner, retain randomness
in the effect boundary, and add meaningful malformed-value and C-string tests.
Do not broaden coverage exclusions or count actual keychain tests as unit coverage.

Resolution: The credential type, stored-value conversion and C-string access now belong to the measured native policy file; OS entropy remains in its effect module. All 34 native cases and seven pure files pass the per-file four-metric gate, including representation failure paths. Credential policy measures 54 regions, 10 branches, 7 functions and 45 lines, all 100%. Both owners rejection controls, actual macOS and both Linux replays pass without new exclusions.

## D229: final runtime invocation truncates its trusted manifest argument

Found 2026-10-18 in the final ARM replay invocation. The supplied SHA-256 argument
is truncated; resource setup correctly refuses the mismatch before initializing
or running any case. Preserve `local-client-short-anchor-refusal.log`. Replay
with the previously verified complete anchor; no trust check or resource changes
are needed.

Resolution: The final ARM replay with the unchanged complete trusted anchor passes all eleven cases and cleanup. The invalid-argument attempt remains an observed refusal, never a runtime pass.

## D228: concurrent storage launch reports invalid storage instead of contention

Found 2026-10-18 in the correctly sequenced native gate. The eight-process
first-launch fixture elects its winner, but one loser returns `Invalid local
storage` instead of the expected contention error. The other three process
cases pass; the gate fails and the following environment cases do not run.
Preserve `local-client-sequential-native.log`. The initial diagnostic does not
identify the failing filesystem operation. Reproduce with a narrowly instrumented
isolated source copy before changing acquisition or weakening the assertion.

Resolution: An isolated instrumented copy reproduces openat ENOENT at nonexclusive lock-file creation on its first attempt. Exclusive creation followed by opening an existing inode passes 100 eight-process repetitions and the complete native gate. The permanent case repeats 32 times, and both Linux target replays pass. Restoring nonexclusive creation in an isolated copy fails the regression. No error retry, relaxed permission check or broader kernel-cause claim was added.

## D227: native resource embedding overlaps a frontend output rebuild

Found 2026-10-18 when a complete native gate runs concurrently with the static
build graph. The frontend replaces its owned output while native embedding
reads the previous asset inventory, causing 26 missing-file compiler errors.
Preserve `local-client-reviewed-native.log`. The independent 21-task static graph
passes. Run dependent native and package consumers after frontend builds finish;
no source correction or relaxed assertion is justified by this orchestration error.

Resolution: The correctly ordered final native gate passes after frontend output is stable. The 21-task static graph also passes. Future embedding/package consumers must follow frontend builds; the failed concurrent run remains preserved.

## D226: malformed pre-authentication notice masks authentication downgrade tests

Found 2026-10-18 by removing `require_auth` in an isolated source copy. All
three downgrade assertions still pass, so the initial native and both Linux
results do not prove required authentication. Pinned libpq source rejects the
fixture's early NOTICE before it reads the following authentication challenge.
Preserve `local-client-auth-negative.log` and its failed controller assertion.
Send valid challenges directly and test notice privacy after real authentication;
repeat the negative control and all affected target replays. Do not count the
original downgrade results as security evidence.

Resolution: Valid challenges now reach the authentication boundary. All four native target replays pass eleven cases, including separate authenticated notice privacy. Removing required SCRAM in an isolated copy fails all three downgrade subtests; the original source remains unchanged and owned fixtures are removed. The first corrected control detected only the first downgrade because its assertion was outside the subtest; the final control records all three without exposing synthetic passwords.

## D225: connection fixture assumes an unbundled readiness tool and races cleanup

Found 2026-10-18 in the corrected replay. The minimal approved resource inventory
excludes `pg_isready`, but setup invokes it immediately after spawning PostgreSQL.
Cleanup then reads a PID file before startup creates it. Zero runtime cases run;
both failures remain in `local-client-corrected-runtime.log`. Independent process
inspection finds no owned server remaining. Replace readiness with the actual
native authenticated client, retain positive fixture ownership, handle the
known child before its PID file exists, and remove temporary storage only after
verified shutdown. No production tool is added to satisfy the fixture.

Resolution: Readiness now uses the real authenticated native client. Cleanup checks the owned child even when startup has not created its PID file and only removes storage after shutdown verification. Corrected macOS and Linux replays pass with independently absent owned resources; the failed startup remains recorded.

## D224: authenticated connection fixture uses an unsupported file-open argument

Found 2026-10-18 in the first native local-client replay. Setup passes resource
verification but `Path.open` rejects the custom opener before initialization;
zero runtime cases execute. Owned directory cleanup passes. Preserve
`local-client-first-runtime.log`. Use the built-in file opener to retain exclusive
creation and mode 0600, then replay the actual server checks.

Resolution: The built-in exclusive file opener preserves mode 0600. The corrected four-target replay passes all eleven runtime cases, and every owned database is stopped and removed.

## D223: immediate lock reacquisition reports busy after the owner is dropped

Found 2026-10-18 in the first complete native replay of the ancestor checks.
Twelve filesystem cases pass, but the clean-release case reports busy at the
immediate reacquisition after dropping its original lease. Dependent command,
TLS and process tests do not run. Pure coverage passes separately. Preserve
`storage-native-ancestors.log`. Investigate descriptor inheritance during parallel
process creation and reproduce the cleanup boundary deterministically before
changing it; do not add a timing retry or weaken the single-owner assertion.

Resolution: an actual forked-child regression fails deterministically before the correction. Explicit unlock on normal release and the drop fallback then passes that regression, the complete macOS native gate and both Linux replays. The lock inode and financial sentinel remain unchanged; no timing retry was added. The original failing run lacks an inheritance trace, which is preserved as a historical diagnostic limit.

## D222: storage lease checks the direct parent but not replaceable ancestors

Found 2026-10-18 during review after the first macOS and both Linux storage tests
pass. Descriptor-relative creation protects each leaf, but the returned directory
path can become unsafe if another user can replace an unchecked ancestor. The
native OS-path caller is trusted; directory metadata still needs independent
verification before later database subprocesses use that path. Validate the whole
canonical ancestor chain from an open root descriptor, permit shared sticky
ancestors only with trusted ownership, and account for macOS ACL grants while
allowing harmless deny-only ancestor entries. Add actual writable-ancestor and
ACL regression cases. Preserve earlier results for their narrower leaf/lock scope.

Resolution: descriptor-relative traversal validates every canonical ancestor, trusted ownership, sticky-directory protection and macOS ACL grants. Actual writable-ancestor, sticky-parent and deny-only/allow-ACL regressions pass. Removing the ancestor checks in an isolated copy fails the intended filesystem assertion. Both Linux architectures and the complete macOS native gate pass after the correction.

## D221: Linux storage fixture omits its nested writable mount point

Found 2026-10-18 in both initial storage replays. The read-only source snapshot
lacks its `.local` mount-point directory, so the container runtime cannot attach
the separate writable output mount. Both attempts exit before any native code or
test starts. Exact-label cleanup confirms no container remains. Preserve
`storage-linux-arm-first-run.log`, `storage-linux-x64-first-run.log` and their
first-run pointers. Create the empty mount point in the owned source snapshot
before mounting it read-only, retain both read-only mounts and all isolation
bounds, then replay the tests without counting these startup failures as passes.

Resolution: the owned source snapshot now contains its empty writable-output mount point before mounting. Both corrected architectures pass all native storage scenarios at glibc 2.34, retaining read-only source/root, non-root execution and isolation bounds. All original and later exact run labels are independently absent; the startup failures remain recorded.

## D220: storage ACL inspection treats absence as an unavailable filesystem

Found 2026-10-18 in the first six-case actual macOS storage test. All six cases
fail because the ACL getter returns null with `ENOENT` for an open directory
without an extended ACL; initialization reports unavailable before locking.
The 26 pure policy cases pass separately. Preserve `storage-filesystem-first.log`
and `storage-policy-first.log`. A disposable native diagnostic distinguishes the
absent-ACL result from a real `everyone allow read` entry with unchanged mode bits.
Review the native API/source contract, accept only documented absence on the live
descriptor, retain rejection for real ACLs and other errors, then replay all cases.

Resolution: reviewed platform source and a disposable native diagnostic establish the absent ACL property result. The effect accepts only that absence on the live descriptor and continues to reject actual ACL grants and other errors. The final macOS gate passes all nine storage cases, including real ACL grants, ancestor deny-only entries and permission-bit invariance.

## D219: resource filesystem fixture retains the pre-notice file count

Found 2026-10-18 in the first native gate after D218 adds the mandatory component
notice. The complete-tree fixture correctly verifies 699 files, but its explicit
expected count and nine-byte-per-file total still describe 698 files. The gate
fails at the count assertion with four filesystem cases passing and one failing;
dependent command/TLS checks do not run. Preserve `resource-notice-native.log`.
Update both independently specified fixture expectations for the added required
notice, retaining every integrity and permission assertion, then rerun the gate.

Resolution: both explicit expectations now describe 699 required files and their synthetic byte total. The corrected focused native gate and complete foundation aggregate pass all five filesystem and thirteen command/network cases, TLS refusal and four resource controls. No integrity or permission assertion was weakened.

## D218: source-built database resources omit component redistribution notices

Found 2026-10-18 during target/resource supply-chain review. The current minimal
source-built resource inventory includes the top-level PostgreSQL `COPYRIGHT`
only. The verified official source archive also contains the regular-expression
component's Tcl notice, which requires inclusion in distributions. Review the
other compiled components' notice requirements and include the complete required
notice set in the exact hashed resource inventory. Preserve the passing binary
and runtime results with their original inventories; they are not redistribution
acceptance. Rebuild/reinspect affected resources and packages before accepting
this target increment.

Resolution: the reviewed 34-section component notice is mandatory in the hashed Mac/Linux resource inventory. Fresh builds for both architectures on both operating systems reproduce every original binary/data hash and add only the notice. All four macOS packages reject omitted notices and pass authenticated database-tool scenarios; both Linux targets pass at glibc 2.34. The complete foundation gate passes. This resolves the source-built resource notice scope; Windows and complete application redistribution retain their separate review requirements.

## D217: resource inspection unnecessarily requires the desktop UI toolchain

Found 2026-10-18 during supported-target resource preparation. The standalone
resource inspection binary inherits the desktop package's unconditional UI and
HTTP dependencies. A maintained glibc 2.34 candidate installs signed packages
successfully but rejects the required `webkit2gtk-4.1` API check; its WebKit
development package exposes a different API. Preserve
`resource-rocky-toolchain-build.log` and the earlier successful macOS packages.
Do not substitute an incompatible UI API or raise the runtime floor. Make the
existing inspection mode build without the desktop shell, verify that the
default application retains its dependency features, and replay both modes.

Resolution: the standalone resource build explicitly disables the default desktop-shell feature. Its graph/executable control and deliberate dependency-leak rejection pass; all 294 existing default macOS dependency feature sets, including development edges, are unchanged. Both Linux architectures compile and execute the actual verifier at glibc 2.34. Default desktop builds, native checks and the complete foundation aggregate pass. The incompatible full GUI candidate remains recorded and is not treated as supported.

## D215: preparation inherits group-writable resource creation permissions

Found 2026-10-18 in final review after the full resource foundation gate passes.
The source builder explicitly sets resource file modes, but directories and the
generated manifest inherit the shell umask. With umask 0002 they are group
writable and correctly fail the new Unix verifier. Make preparation permissions
explicit, preserve the caller's umask, and cover that environment without
weakening permission checks. Synthetic native filesystem fixtures must likewise
set their intended modes rather than depend on the developer's shell defaults.

Resolved on 2026-10-18 with scoped creation permissions that restore the caller umask on success and exceptions, and explicit synthetic fixture modes. Three publication/privacy/permission controls, warning-denying native analysis, all eighteen native filesystem/command cases under umask 0002 and the final 21-task static prerequisite pass. Bypassing the permission scope fails the real directory-mode assertion as expected. A second clean source build under umask 0002 passes complete validation and reproduces the original 698-file manifest digest byte-for-byte. The earlier full foundation pass precedes this narrowly scoped preparation/fixture correction; its original input receipt is retained.

## D214: native TLS C assertions retain private registry paths in the package

Found 2026-10-18 in `resource-package-first.log`. The first database-bearing
macOS package passes resource hashes, native imports and signatures, then fails
the package privacy scan. Its application executable contains 81 home-path
occurrences in the existing TLS dependency's C source assertions. Rust source
remapping does not cover native C compilation. Apply the compiler's file-prefix
mapping to the native dependency build, preserve assertions and cryptographic
behavior, then rebuild and rescan the actual package. Do not weaken the privacy
check or attribute this failed package to a passing result. The sanitized
diagnostic is retained in `resource-package-privacy-diagnostic.json`.

Resolved for the macOS ARM debug package on 2026-10-18. The package builder passes shell-escaped file-prefix mappings to C and C++ compilers as well as Rust mappings, without disabling assertions. The corrected 703-file app package passes privacy, complete database hashes, native imports/search paths/deployment floors and deep strict signatures. Its compiled resource trust anchor accepts the unchanged prepared manifest. Packaged database tools pass SCRAM refusal, shared assets, logical restore and physical backup verification with guarded fixture removal. Release and other supported platforms remain pending; the failed first package is retained by hash and diagnostic receipt.

## D213: generated desktop database assets enter handwritten source checks

Found 2026-10-18 in `resource-static-first.log`. The first production resource
build adds verified PostgreSQL SQL assets under the desktop resource directory.
The source enumerator excludes the old feasibility resource tree but does not
yet recognize the production artifact owner, so the static prerequisite rejects
thirteen upstream SQL files as unclassified. No dependent tests start. Add the
specific generated resource directory alongside the existing artifact exclusions;
retain complete native manifest, binary, privacy and package checks for its
contents. Do not exclude handwritten native policies or preparation scripts.

Resolved on 2026-10-18 by adding only the production generated-resource directory to source and formatting exclusions. The corrected static/build invocation passes all 21 tasks. Handwritten policy, filesystem effects, build scripts and tests remain individually classified. Artifact inventory, hash, binary and privacy checks remain required; no source coverage threshold is weakened.

## D212: native resource hashes do not check Unix write and execution permissions

Found 2026-10-18 while reviewing the first successful production resource build.
The filesystem verifier checks inventory, regular files, links, lengths and
hashes, but accepts unchanged bytes after executable permissions are removed or
group/other write access is added. Writable resource directories can also permit
replacement by another local account. Add measured Unix permission policy and
actual filesystem regressions before packaged resource acceptance. Windows ACL
enforcement remains a separate native ownership requirement. Preserve the first
build and its narrower verification scope in `resource-build-first.log`.

The new actual-file regression fails on the missing execute bit, confirming the
gap (`resource-permissions-control.log`). The first correction also omits a
closing brace; formatting rejects it before any dependent checks run. Correct
that syntax error and retain both failed attempts before measuring the policy.

Resolved for Unix resource validation on 2026-10-18. The corrected policy rejects special permission bits, missing owner read/execute access and group/other writes. Five actual filesystem cases and thirteen existing command/network cases pass. All 24 native policy cases pass; resource policy reaches 261/261 regions, 112/112 branches, 16/16 functions and 227/227 lines. Both native coverage owners retain all four rejection controls. Windows ACL enforcement remains pending.

## D210: redirect test accepts an unrelated connection failure

Found 2026-10-18 while reviewing the uncommitted native HTTP tests. The redirect
fixture points to an unavailable loopback port and accepts any sanitized native
HTTP error. A client that followed the redirect could therefore fail to connect
and satisfy that assertion. The implementation explicitly disables redirects,
but this test does not independently prove the recipient receives no request.
Use an owned listening recipient and assert no connection, then demonstrate that
the control fails when redirects are deliberately enabled in a temporary copy.

Resolved on 2026-10-18 with a separate owned listening recipient and an assertion that no connection occurs. The correct implementation passes. A guarded negative control temporarily enables one redirect; the test fails specifically because the recipient receives a connection. Original source is restored byte-for-byte before subsequent builds or managed validation. The expected control failure is preserved in native-http-redirect-control.log and is not reported as a passing ordinary test.

## D209: native buffering can obscure an authoritative HTTP refusal

Found 2026-10-18 while reviewing the uncommitted native HTTP reader. The shared
hosted transport classifies HTTP 401 and 429 before reading their bodies. The
native bridge currently validates body metadata and buffers the whole response
first, so an oversized, stalled or truncated body can turn these authoritative
refusals into transport uncertainty. Preserve the shared classification by
returning these statuses without consuming an unnecessary body, while retaining
destination checks. Add actual network cases for both statuses and invalid or
incomplete bodies. The current hosted attempt uses its frozen earlier reader;
any passing result must retain that revision boundary.

Resolved for native HTTP parity on 2026-10-18. Destination validation now precedes a status-only return for 401/429; irrelevant content metadata and body reads are skipped. Actual network cases cover both statuses with oversized declarations, non-text content type, unwanted encoding and incomplete fixed/chunked bodies. All thirteen native command/network cases pass, as do the TLS fixture and seventeen policy unit cases. HTTP policy reaches per-file 100% LLVM coverage (189 regions, 76 branches, 18 functions, 162 lines). The first managed proof remains attributed to its earlier frozen reader; corrected managed validation is separate.

## D211: native HTTP evidence introduces a disallowed account-shaped source URL

Found 2026-10-18 in `native-http-reviewed-static.log`. The source privacy gate
rejects the evidence document's upstream advisory-repository URL under its
GitHub-account rule. This is an upstream organization link, not developer
identity, but it is outside the approved URL policy. Cite the canonical advisory
site while retaining the immutable commit hash and private blob-verification
receipt. Do not broaden privacy exceptions to pass this documentation check.
The failed prerequisite starts no dependent tests.

Resolved on 2026-10-18 by linking the canonical advisory site and retaining the immutable snapshot hash. The corrected static/source privacy gate passes all 21 tasks. No privacy rule or exception is broadened; the original failed attempt remains recorded.

## D208: native HTTP coverage misses the non-string publishable-key path

Found 2026-10-18 in `native-http-llvm-first.log`. All sixteen native policy tests
pass, but the new HTTP policy reaches only 182 of 183 LLVM regions. Branches,
functions and lines reach 100%; this is still a failed coverage gate. The missing
region propagates the error from a non-string publishable key. Add that hostile
input without weakening the measured source set, then rerun the complete native
measurement and rejection controls.

Resolved on 2026-10-18 by adding the non-string publishable-key case. All sixteen native policy cases pass. The HTTP file reaches 183/183 regions, 74/74 branches, 17/17 functions and 157/157 lines; the shared protocol retains 143/54/17/125 at 100%. Both native owners pass all four rejection controls without exclusions or threshold changes.

## D207: initial native HTTP verification omits refreshed license declarations

Found 2026-10-18 during the uncommitted native HTTP increment. The first static
attempt rejects 47 missing license inventory entries for the reviewed TLS graph;
native warning-denying Clippy also rejects a redundant test-string formatter.
The second static attempt rejects two unused integration-fixture parameters.
The third rejects a fixture whose unparsed command discriminator widened to
`string`; use the existing command schema to construct the typed fixture.
No dependent test pass is claimed. Refresh declarations from verified cached
archives, correct the test code, finish lock resolution before freezing inputs,
and rerun the static prerequisites before starting tests. Preserve the initial
logs as `native-http-static-first.log`, `native-http-static-second.log` and
`native-http-pure-clippy-first.log` under `.local/database-baseline/`.

Resolved for this verification sequence on 2026-10-18. The complete corrected static/build run passes all 21 tasks before dependent tests start. The refreshed inventory covers 1,267 exact locked versions. All 473 unit and 102 platform integration cases pass, as do warning-denying native checks. Original failed logs remain retained; no failing prerequisite is represented as a passing test.

## D206: capability verification starts dependent checks after a failed build

Found 2026-10-18 in the complete capability-contract validation attempt. Lint
rejects an unnecessary slash escape in the file-selection display-name regex,
which cancels the parallel clean core build. Coverage and platform integration
checks nevertheless start afterward: seven unit suites and all nine platform
integration suites cannot resolve the missing core package output. A separate
focused database command names a nonexistent bootstrap test and discovers no
tests. These are failed verification attempts, not product behavior passes.
Remove the unnecessary escape without changing the rejection policy, require a
successful completed static/build run before dependent tests, and select actual
identity test files from the repository inventory. Corrected verification is
pending; preserve the original logs.

Resolved for this verification sequence on 2026-10-18. The regex retains slash,
backslash, control-character and traversal-name rejection without the unnecessary
escape. The corrected static/build run completes successfully before dependent
checks start. All 469 unit cases, all 98 platform integration cases and 36 actual
local/hosted identity database cases pass. All 65 pure TypeScript files reach
per-file 100% across four metrics (1433/915/377/1311). The initial failed suites
and nonexistent test selection remain recorded in the capability evidence.

## D205: license gate omits the new first-party native crate

Found 2026-10-18 in `native-admission-static-first.log`. The source gate rejects the new source-less `essential-budget-native` Cargo path package as an unreviewed dependency. The native crate is owned by this repository; add only its exact name to the existing first-party allowlist and preserve registry/checksum enforcement for every external crate. Verify both lockfiles and the existing hostile-source controls before resolving.

Resolved on 2026-10-18 by adding only the repository-owned native crate to the existing exact first-party allowlist. The corrected static gate and all 452 unit cases pass, including unchanged foreign-path, registry and checksum rejection controls. All 406 desktop registry tuples and all 26 native-library registry tuples retain previously locked versions and checksums; no external registry tuple was added.

## D204: duplicate application context expansion prevents macOS IPC tests from linking

Found 2026-10-18 in the first desktop command test build. Both the application entry and test harness expand the generated context macro, producing a duplicate embedded Info.plist symbol on macOS. Share one production application builder and have the IPC tests call it, retaining the actual generated capability manifest and command registration. The failed build is retained; corrected verification is pending.

Resolved on 2026-10-18 by sharing the production application builder and its single generated-context expansion. The actual manifest/handler mock-runtime tests now link and pass on macOS. All five native IPC/concurrency tests, warning-denying Clippy and the offline native executable build pass; the first linker failure remains recorded.

## D203: native WebView metadata failures are classified as denied

Found 2026-10-18 while reviewing the uncommitted native command wrapper. A failure to read the actual WebView URL returns a denied envelope even though caller metadata is unavailable rather than proven unauthorized. Return a correlated retry-later envelope for a validated request, without authorizing or dispatching any data operation; malformed requests remain invalid input. The correction and focused unit verification are in progress.

Resolved for the command boundary on 2026-10-18. URL-metadata failure returns the strict retry-later IPC error without dispatching a data operation. This early refusal deliberately avoids parsing a potentially large payload; shared adapter orchestration supplies request correlation. The measured pure error envelope and native transport correlation regression pass. Malformed requests reaching normal validation still return invalid input. This does not claim a packaged WebView metadata-failure simulation.

## D202: adapter runtime schemas remain inside effect-only coverage classification

Found 2026-10-18 during final shared/hosted adapter review. Connection selection, deadline validation and receipt correlation schemas are declared inside effect modules, leaving handwritten validation outside the pure-file unit coverage inventory. Move selection into the existing core context module and deadline/correlation policy into a dedicated pure platform module, then verify their unit cases and unchanged integration behavior. Correction is implemented; coverage and regression verification are pending.

Resolved for pure-function classification on 2026-10-18. Selection lives in the core context module; deadline and receipt correlation have a separately classified pure module. All 446 unit cases and all 57 pure files pass per-file 100% across four metrics (1351 statements, 881 branches, 359 functions, 1232 lines). All 89 platform integration cases and the committed seven-family SQL scenario pass again. No coverage exclusion or threshold was weakened.

## D201: the first hosted adapter receipt fixture omits deletion version

Found 2026-10-18 in the initial hosted data integration fixture. Its synthetic budget deletion receipt omits the required committed version, so shared schema validation correctly rejects the supposed success case. Add the version to the fixture without weakening the production schema. Verification is pending.

Resolved on 2026-10-18 by including the committed deletion version in the synthetic receipt. The shared strict production schema is unchanged. All 15 hosted transport cases and all 89 platform integration cases pass; the original three-failure result is retained.

## D200: overlapping hosted bootstraps do not fence older work

Found 2026-10-18 in the uncommitted hosted data transport. An older bootstrap response can complete after a newer binding, and a mutation waiting for credentials can dispatch after another bootstrap invalidates that binding. The first focused execution reproduces both races. Fence asynchronous credential, response and body completion against the latest bootstrap attempt; preserve uncertainty for writes already dispatched. Correction and regression verification are in progress.

Resolved for the concrete transport orchestration on 2026-10-18. Each bootstrap invalidates the preceding attempt, and credential, response and body completion check that attempt before continuing. All 15 hosted transport cases pass, including both originally failing races and a superseded dispatched write. The complete 89-case platform suite passes. This injected-HTTP evidence does not claim a real hosted or native pass.

## D199: malformed adapter contexts fall through to transport-error classification

Found 2026-10-18 during review of the uncommitted phase 03.1 adapter. Direct schema parsing in the operation try block lets invalid context errors fall through the transport-error path; invalid factory settings also expose raw schema exceptions. Use explicit safe parsing and sanitized invalid-input envelopes before dispatch. Focused verification is pending.

Resolved for the shared input boundary on 2026-10-18. Context and factory inputs use explicit safe parsing and sanitized invalid-input envelopes. The 74-case shared/platform run and expanded 89-case run pass malformed contexts, invalid settings and correlation checks before any dispatch.

## D198: the initial shared adapter conflates timeout with caller cancellation

Found 2026-10-18 during review of the uncommitted phase 03.1 adapter. The deadline abort uses the same cancellation flag as a caller abort, so a timed-out read or a write that never dispatched would report cancelled instead of a bounded retryable failure. Track the first abort cause, preserve uncertainty for dispatched writes, and recheck cancellation immediately after a raced response. Focused verification is pending.

Resolved for the shared orchestration boundary on 2026-10-18. Deadline and caller cancellation now have distinct causes; all 74 first shared/platform integration cases pass, including all four read/write and pre/post-dispatch timeout combinations and late replies. The expanded 89-case platform suite also passes. Dispatched writes remain uncertain and never retry automatically.

## D197: the exact identity-lock inventory omits new search triggers

Found 2026-10-18 in the first reindex foundation aggregate. Static/build/coverage/component/integration checks pass, then the database suite reports 668 passing and eight failing cases in 484.35 seconds. Every failure occurs before the lifecycle race because its exact statement-trigger list omits the six new search triggers that reuse the shared identity-lock function. Expand the reviewed expected list by those six names, preserve exact equality and every race assertion, and rerun. No database behavior or hosted source changes are required. Verification is pending.

Resolved for the inventory and lifecycle race scope on 2026-10-18. The exact expected list now includes all six new search statement locks, while receipts retain their existing file-reference lock. All eight corrected lifecycle cases pass in 20.53 seconds, across both modes and isolation levels. The original aggregate failure remains recorded; the complete corrected aggregate now passes all 676 database cases and every remaining foundation check. No runtime or managed fixture changed.

## D196: paging-plan fixture requires one particular equivalent index

Found 2026-10-18 in the expanded 55-case reindex run: 53 pass, including both exact managed fixtures, and two plan checks fail. PostgreSQL uses the existing history position/state index with the same leading budget/ID keys and both scoped cursor conditions; the assertion required the shorter unique index by name. Verify the actual scoped index conditions, ordered scan without a sort, and valid btree leading keys on every intended available index. This preserves the bounded paging requirement without constraining a legitimate planner choice. Corrected verification is pending.

Resolved on 2026-10-18. Both-mode tests verify the actual scoped index conditions and ordered scan without a sort, and separately verify the intended available indexes are valid nonpartial btrees with scope/ID leading keys. All 55 reindex cases pass. The earlier two-failure result remains recorded rather than being reclassified as a pass.

## D195: the reindex draft duplicates five existing scope indexes

Found 2026-10-18 during review of migration `0039`. Its paging indexes duplicate existing unique scope/ID indexes on history, recipes, receipts, themes and icon sets. Keep those existing indexes and add only the missing receipt-line and ingredient indexes. The receipt write lock also already exists for file references; reuse that trigger and the shared identity-lock function. Exact catalog and paging-plan verification is pending.

Resolved on 2026-10-18. Migration `0039` reuses the five existing indexes and shared identity trigger, adding only the missing receipt-line and ingredient cursor indexes. Exact catalogs and both-mode ordered scoped index plans pass. The plan checks verify leading keys, both cursor conditions and absence of a sort. No large-data latency claim is inferred.

## D194: reindex database fixtures parse PostgreSQL booleans as JSON and query an absent role

Found 2026-10-18 in the first reindex database run: 33 cases pass and eight fail. Seven failures stop at JSON parsing because final SELECT expressions return PostgreSQL boolean text rather than JSON. The hosted privilege case also queries the local-only application role, which is absent in the hosted manifest. Convert final boolean expressions to JSON and enumerate the role only in its actual mode; retain all authorization assertions. Corrected verification is pending.

D194 follow-up: the second run passes 40 cases and still fails the hosted role case because the initial text replacement did not match the formatted multiline role list. The corrected list now explicitly includes the local role only for the local manifest; no grant assertion was removed.

Resolved on 2026-10-18. Final boolean expressions use JSON output and only the local manifest tests the local application role. The original eight-failure run and one-failure follow-up remain recorded. The corrected 117-case expanded suite and final 55 reindex cases pass, retaining all authority and privilege assertions.

## D193: a search batch can outlive its lease during the final progress write

Found 2026-10-18 UTC while reviewing the uncommitted reindex migration. It checked lease expiry after document updates but before profile and job progress writes. A delayed final write could therefore return committed progress after the lease expired. Add a final clock check within the rollback subtransaction and verify expiry during both document and progress writes against real PostgreSQL. Verification is pending.

Resolved for the database operation on 2026-10-18. A final lease check now runs after the job progress update inside the page rollback subtransaction. Real PostgreSQL fixtures delay both document and final progress writes and verify unchanged documents, cursor and progress. The exact managed transaction also passes locally in both modes; actual hosting is recorded separately. All 55 reindex cases and the earlier 117-case search/catalog/policy suite pass.

## D192: new error copy does not consistently follow product terminology

Found 2026-10-18 during the final copy review while the original complete gate
was running. The membership messages use instance/instancia instead of the
approved group/grupo terminology. The new provider and recovery wording also
needs the established preferences and backup-passphrase terms. Preserve that
aggregate result, correct only the catalog text after it finishes, then verify
localization, types, unit coverage, component/browser behavior and builds. Compare
the final service bundle bytes with the actual hosted proof; this copy correction
does not change database behavior.

Resolved for the recorded scope on 2026-10-18. The final catalogs use group/grupo, preferences/preferencias and the explicit backup-passphrase wording. Follow-up formatting, types, localization/source checks, builds, all 432 unit cases with complete per-file coverage, 13 components and 14 browser cases pass. Both final Edge bundles are byte-identical to the passing managed deployment; no database/runtime protocol changed. The complete foundation gate passes 432 unit, 621 database (461.09 seconds), 78 integration, 13 component and 14 browser cases. All 50 pure files meet per-file 100% across statements/branches/functions/lines (1284/838/344/1171), and native, foundation, hygiene/license and cache controls pass. The final catalog-only correction has the separately recorded follow-up verification. See [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md).

## D191: image error mapping accepts mismatched application SQLSTATE pairs

Found 2026-10-18 during shared mapper integration. The file HTTP policy accepts
any of its known image messages under either `22023` or `P0001`, and its unit
fixture labels all messages `P0001`. The actual immutable-file trigger raises
`23514`, so that genuine failure falls through to `retry_later`. Reuse the exact
shared SQLSTATE/message mapping, exercise the actual immutable-file state and
reject mismatched pairs as unclassified failures. The existing current/legacy
Auth session and trusted-service credential distinctions must remain intact.

Resolved for the recorded scope on 2026-10-18. The image HTTP policy reuses the exact shared database mapping. Both real PostgreSQL modes exercise the immutable-file trigger and return immutable_file with retryable false; unit tests refuse mismatched pairs. Actual hosted current/legacy Auth distinctions and all twelve selected RPC mappings pass. The complete foundation gate passes 432 unit, 621 database (461.09 seconds), 78 integration, 13 component and 14 browser cases. All 50 pure files meet per-file 100% across statements/branches/functions/lines (1284/838/344/1171), and native, foundation, hygiene/license and cache controls pass. The final catalog-only correction has the separately recorded follow-up verification. See [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md).

## D190: uncertain image-service outcomes are marked retryable

Found 2026-10-18 during the shared error-boundary review. The image-service
envelope marks `transport_outcome_unknown` as `retryable: true`, although its
translated message and transport contract require reconciliation before retrying
a potentially committed write. No existing transport automatically retries, but
the public flag can mislead later consumers. Make that outcome nonretryable,
retain the distinct code and correlation contract, and verify the real handler
response after a dispatched request loses its reply. Preserve the existing
no-blind-retry rule; shared runtime reconciliation remains a phase 04 consumer.

Resolved for the recorded scope on 2026-10-18. The shared strict envelope makes an unknown write outcome nonretryable. A real handler integration with a lost dispatched confirmation reply returns that envelope after exactly three fetches and performs no automatic repeat. Native/runtime reconciliation remains explicitly pending in phases 03/04. The complete foundation gate passes 432 unit, 621 database (461.09 seconds), 78 integration, 13 component and 14 browser cases. All 50 pure files meet per-file 100% across statements/branches/functions/lines (1284/838/344/1171), and native, foundation, hygiene/license and cache controls pass. The final catalog-only correction has the separately recorded follow-up verification. See [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md).

## D188: hosted secret pool-refresh guard hardcodes the previous migration count

Found 2026-10-18 during search integration review. Adding migration `0038` would
make the reusable personal-secret probe reject its fresh empty project because
its guard expects exactly 37 ledger rows. This is a source-review candidate, not
an observed hosted failure. Derive the positive count from the same manifest
whose complete IDs/scopes/checksums were already verified by migration setup;
retain exact project ownership, hosted mode, empty identities and restricted
REST-connection selection. The combined hosted search/secret replay must verify
the updated guard. No production connection termination is authorized.

Resolved for the recorded scope on 2026-10-18. The guard derives a positive count from the already verified migration manifest and retains all project, mode, empty-user and connection restrictions. The actual managed replay passes the guarded pool refresh with 38 migrations. The complete foundation gate passes 394 unit, 611 database (444.68 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md) for original failures, managed execution and independent cleanup.

## D187: search precision fixture assumes an unsupported currency is installed

Found 2026-10-18 in the expanded search run: 64 cases pass and the two runtime
variants of the amount test fail. The four-decimal example uses CLF, which is
absent from the approved runtime currency catalog; the private lookup returns
null. Do not add a production currency or alter the shared precision catalog to
make the test pass. Use an explicitly synthetic four-decimal row inside a rolled
back disposable test transaction, retain real supported zero/two/three-decimal
cases, and test unsupported lookup separately. Preserve
`search-terms-focused.log`; corrected verification remains pending.

Resolved for the recorded scope on 2026-10-18. The four-decimal row is explicitly synthetic and transaction-local; supported zero/two/three-decimal currencies and unsupported lookup have separate assertions. Both runtime variants pass without a production catalog change. The complete foundation gate passes 394 unit, 611 database (444.68 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md) for original failures, managed execution and independent cleanup.

## D185: private search helper introduces an unsupported raw catalog return type

Found 2026-10-18 in the corrected `0038` type-generation run. SQL installation
succeeds, but the strict generated-type schema rejects a `regconfig` return type.
The helper is private and needs only a qualified dictionary name. Return text
from that helper and cast only the allowlisted, qualified name at the SQL use
site. No persisted field becomes an OID type and no raw mapper exception is
added. Preserve `search-types-corrected.log`; regenerated catalogs and database
checks are required before claiming the correction passes.

Resolved for the recorded scope on 2026-10-18. The private helper returns qualified text and only its allowlisted result is cast at the SQL use site. Both strict raw catalogs regenerate without mapper exceptions. The complete foundation gate passes 394 unit, 611 database (444.68 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md) for original failures, managed execution and independent cleanup.

## D184: search-document migration duplicates an existing receipt index name

Found 2026-10-18 during initial `0038` catalog generation. The migration attempts
to name the new whole-document trigram index `idx_receipts_partial`, already used
by the merchant-only index from `0009`. Type generation fails; a guarded isolated
SQL diagnostic confirms the exact duplicate-relation error. No hosted deployment
or passing search test is claimed. Preserve `search-types-first.log` and
`search-diagnostic.log`. Use the distinct `idx_receipts_document_partial` name,
retain the existing merchant index, and verify both catalogs and search behavior.

Resolved for the recorded scope on 2026-10-18. The new whole-document index uses a distinct name, preserving the existing merchant index. Both raw catalogs regenerate and local/managed search checks pass. The complete foundation gate passes 394 unit, 611 database (444.68 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md) for original failures, managed execution and independent cleanup.

## D183: documented unified logs query returns HTTP 400

Found 2026-10-18 in the eighth actual personal-secret proof. The managed
migration, safe/unsafe logging controls, actual ciphertext/decryption binding
checks, rotation, rollback, direct-write denial, personal isolation, expiry,
session revocation, removal and user-deletion cascade pass. The final logs API
request returns HTTP 400 after emitting a nonsecret positive control, so log
absence is unverified and the complete run fails. No response diagnostic was
retained in that first failed request. Guarded cleanup and independent audit at
04:30:13 UTC confirm all 58 historical targets absent and the original project
healthy. A separate control-only inspection compares documented endpoints,
query shape and canonical timestamps before replaying credential tests.

D183 diagnostic: the exact response rejects the offset-form timestamps as
invalid ISO datetimes. The same current endpoint and SQL return HTTP 200 with
millisecond UTC `Z` timestamps. The deprecated endpoint returns its documented
410 and is not used as a fallback. The control-only inspection queried before
its marker was ingested, so it establishes syntax compatibility, not log safety.
The corrected proof keeps bounded ingestion polling and requires an actual
marker event plus an ERROR event for the secret-store validation failure; DDL
text containing an error-code literal cannot satisfy that control. Cleanup is
independently confirmed for all 59 historical targets.

Resolved for the recorded scope on 2026-10-18. Canonical millisecond UTC Z timestamps succeed. The ninth full hosted proof observes 97 records, including the actual marker and a secret-store ERROR event, with zero matches for synthetic credentials in those observed rows. This is bounded-window evidence, not a claim about unobserved logs. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D182: hosted corruption fixture assumes direct Vault update authority

Found 2026-10-18 in the seventh actual secret proof, after real encrypted
storage, personal/provider separation, rotation, replay rejection and forced
post-Vault rollback checks pass. The fixture attempts to corrupt a synthetic
Vault row directly, but that database update returns HTTP 400. It stops before
revocation, removal and log checks. Preserve the failed run and partial evidence.
The next proof requires the exact managed-table privilege denial and unchanged
ciphertext, then continues the remaining scenarios. Corrupted-helper injection
is explicitly unavailable on the protected managed table, not counted as passing.
Real local PostgreSQL facade tests separately require sanitized view failures,
missing results, failed encrypted updates and transaction rollback.

Resolved for the recorded scope on 2026-10-18. The corrected hosted proof asserts the exact managed-table update denial and unchanged ciphertext, then passes revocation, removal and deletion cascade. Real local facade tests cover sanitized failed/missing reads and update failures; actual hosted post-write rollback passes. Direct managed corrupt-ciphertext injection remains unavailable and is not counted as passing. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D181: hosted Vault denies direct row-trigger instrumentation

Found 2026-10-18 in the sixth actual secret proof. Migration, grants, actual safe
logging readiness and deliberate unsafe-profile refusal pass. The test fixture
then fails before any credential value is submitted. A dedicated diagnostic
confirms schema creation and Vault reads are permitted, but the migration role
lacks TRIGGER privilege on `vault.secrets`; installation returns permission
denied for that table. Guarded cleanup and independent audits confirm all 55
and 56 targets absent at 04:20:26 and 04:22:22 UTC.

The revised proof observes actual ciphertext and matching decryption hashes from
an application-owned binding trigger. It compares the complete deployed store
body to the reviewed migration and both installed Vault helper hashes, proving
the fixed nonsecret creation argument and encrypted-update path by source. It
separately checks actual transactional rollback and corrupted-ciphertext errors.
It does not claim direct observation of every intermediate Vault row or WAL.
The original direct-trigger proof remains unavailable; the revised evidence
must pass before resolving the implementation finding.

Resolved for the recorded scope on 2026-10-18. The supported binding-table observer verifies actual ciphertext and matching decryption hashes. Installed helper hashes and complete deployed wrapper-source conformance establish the fixed-placeholder/encrypted-update path. Direct intermediate Vault-row and physical WAL observation remain unavailable. D182 separately corrects the proposed corruption fixture; that unavailable check is not represented as passing. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D180: private logging diagnostic selected unrelated role settings

Found 2026-10-18 while reviewing the private login-profile capability probe. Its
role-setting query selected the full configuration array although only logging
settings were relevant. Three unrelated entries were retained in the private
receipt. No values or identifying details were presented in project artifacts,
and no claim is made about those entries' sensitivity. The unrelated metadata
was removed from the private log and ledger. The query and tracked continuation
now select only the two explicitly named logging settings before any output.
Final privacy review and the actual tracked query replay remain pending.

Resolved for the recorded scope on 2026-10-18. The tracked hosted replay selects only the two named logging settings and passes its exact-setting assertion. The unrelated private metadata was removed, and final project privacy checks pass. No sensitivity or credential-exposure claim is inferred from the discarded entries. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D179: actual service logging readiness rejects the managed profile

Found 2026-10-18 in the fourth hosted personal-secret proof. The corrected
managed-role migration, application grant matrix, reviewed Vault helper hashes
and raw browser denial all pass. The service readiness RPC returns HTTP 200
but never the required true result within ten polls, so no credential is sent.
The original controller lacks a complete diagnostic for the failing setting.
Preserve the failed run and read back all eight settings under the same actual
service/definer context before changing the policy. Cleanup and an independent
audit confirm target 50 is absent.

D179 diagnostic follow-up: the fifth attempt reproduces the refusal and reads
all eight settings under the actual service/definer context. Ordinary, duration,
sampled and audit logging are disabled as expected, but
`auto_explain.log_min_duration` is `10s`. The hosted configuration also uses
`auto_explain.log_parameter_max_length=-1` and sample rate 1, so the complete
profile must remain refused. No credential is submitted. Independent audit at
04:12:26 UTC confirms all 51 historical targets absent.

A separate actual-migration-role capability probe confirms no direct SET authority
for those superuser-context parameters, but `ALTER ROLE service_role SET
auto_explain.log_min_duration=-1` returns HTTP 201. That statement's acceptance
is not proof of effective PostgREST settings. The run is independently absent
with all 52 targets at 04:14:08 UTC; a separate service readback is in progress.
The guard is unchanged, and no slower-query logging exception is allowed.

D179 resolution path: changing only `service_role` leaves actual requests at
`10s`; that failed readback is independently absent with all 53 targets at
04:15:38 UTC. Setting the login role `authenticator` as well, then refreshing
only REST connections on the guarded empty disposable database, produces true
actual service readiness. The passing capability run is independently absent
with all 54 targets at 04:16:22 UTC. Migration `0037` now persists both settings;
it never terminates connections. Automated installation must refresh the REST
pool before enabling credentials. The tracked hosted proof performs only its
explicitly guarded empty-project refresh. Full credential/log behavior remains
pending; neither accepted role SQL nor local facade tests replace it.

Resolved for the recorded scope on 2026-10-18. Both service and authenticator role settings are persisted. The guarded empty-project REST pool refresh makes the setting effective before credentials are sent. Actual readiness, deliberately unsafe-profile refusal, encrypted credential operations and observed-log controls pass. Automated installation still must refresh its complete REST pool and prove readiness; migration SQL does not terminate connections. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D178: managed Vault migration fails despite passing disposable SQL checks

Found 2026-10-18 in the first hosted personal-secret boundary run. Project
setup succeeds, but application of the baseline returns HTTP 400 before any
credential operation. Local generation, static checks and 47 focused secret
database tests pass; they do not establish managed migration compatibility.
The initial controller retains the status but no detailed managed diagnostic,
so the cause is not yet established. Preserve the failed run and frozen inputs.

Guarded deletion succeeds. Independent audit at 03:59:15 UTC confirms all 45
historical targets absent and the original project healthy. The second run reproduces the migration failure and captures
`permission denied for function _crypto_aead_det_noncegen`. Its independent
audit at 04:00:23 UTC confirms all 46 targets absent. A further read-only grant
inspection shows that this internal helper is already denied to every client
role, while the creation, update and decrypt helpers have service grants. That
inspection uses the API's read-only role, so its grant-authority fields do not
establish migration-role authority. The correction targets only currently
executable client functions and verifies zero remaining grants, leaving
already-denied internal helpers untouched. Actual managed reapplication and
behavioral proof remain required.

D178 follow-up: the third run reaches the explicit zero-grants assertion and
fails with `EB_VAULT_GRANTS_UNAVAILABLE`; all 48 targets are independently
absent at 04:04:37 UTC. A further controlled grant experiment runs as the actual
migration role. It has grant options for the three service-accessible helpers,
but cannot revoke grants owned by the managed administrator. Schema usage,
two relations and three routines remain available to `service_role`; direct
anonymous/authenticated queries are denied, while a direct service query is
allowed. That experiment deliberately fails its service-denial assertion and
independently removes target 49 at 04:06:54 UTC.

The draft's zero-service-grants assumption exceeded the approved phase 02.4
requirement, which restricts Vault access to the intended service role and
requires acting-user ownership before application key use. The implementation
now follows that explicit trusted-service boundary: anonymous/authenticated
schema, relation and routine grants must be absent, service routine access is
allowlisted, and actor/session wrappers retain their full ownership, replay,
expiry and revocation tests. The revised service assertion explicitly expects
managed backend access. This does not protect against a compromised service key,
which also has Auth administration privileges. The contract records that limit;
no provider/runtime choice changes and no browser or acting-user requirement is
dropped. The stricter draft assertion is not represented as a passing result.
Actual hosted behavior and the complete gate remain required.

Resolved for the recorded scope on 2026-10-18. The implementation follows the approved trusted-service boundary: managed service access is explicit, browser access is denied, helper access is allowlisted, and application operations enforce actor/session ownership. Actual managed migration, exact grants and the full hosted behavioral proof pass. The failed zero-service-grants assumption remains preserved above. A compromised service key remains outside the wrapper security boundary. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D177: credential migration uses a reserved SQL identifier

Found 2026-10-18 during initial hosted type generation. The local catalog
generates, but hosted migration compilation fails. An isolated diagnostic
identifies the PL/pgSQL variable `authorization` in a JSON expression as a
reserved SQL identifier. The new migration has not been deployed. Rename the
internal variable and rerun generation, database tests and the full gate; no
failing run is counted as passing.

Resolved for the recorded scope on 2026-10-18. The internal variable is now secret_authorization. Both generated runtime catalogs, real database tests and actual managed migration compile and execute successfully. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D176: managed migration role cannot grant privileged parameter redaction

Found 2026-10-18 in the second disposable Vault logging proof. Setup and baseline
migration pass. Parameter metadata reports no SET or grant authority for the
migration connection; the attempted grant for `log_parameter_max_length` returns
HTTP 400. The planned privileged-setting path is unavailable. No credential was
submitted and no secret implementation ran. Preserve `vault-logging-second.log`
and the original controller.

Independent audit at 03:41:12 UTC confirms all 43 historical targets absent and
the original project healthy. Do not assume superuser parameter authority or
weaken plaintext-log requirements. Check the actual service request's complete
logging profile: ordinary/sampled statement logging must not record the secret
query, error parameters must be disabled and audit parameters must stay off.
Only a verified safe profile may enable a secret-bearing transport. The next
probe tests supported user-context error redaction and actual PostgREST settings;
application enforcement and synthetic log validation remain pending.

Interpretation correction: the metadata query used `read_only=true`, which
selects the managed read-only role. It does not establish migration-role SET
authority. The actual mutating grant rejection remains observed. The third
logging proof passes supported error redaction and the effective service profile;
application enforcement and actual credential log checks are still pending.

Resolved for the recorded scope on 2026-10-18. The implementation does not depend on the rejected privileged parameter grant. Actual supported role/login configuration, safe service readiness, deliberately unsafe-profile refusal and synthetic hosted credential/log validation pass. Metadata from the read-only API role is not treated as migration-role authority. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D174: installed Vault creation helper inserts its input before encryption

Found 2026-10-18 while inspecting actual Vault 0.3.1 function definitions on an
owned disposable project. `vault.create_secret` inserts its caller's value into
`vault.secrets.secret`, then updates the row with ciphertext. The installed
`vault.update_secret` instead computes ciphertext before writing the replacement.
This source/installed-definition finding means final ciphertext alone cannot
establish that a credential was never written as an intermediate plaintext row.
No provider credential was submitted and no production exposure or physical WAL
inspection is claimed.

The application wrapper must never pass credential bytes to the initial creation
helper. Compose the existing reviewed helpers with a fixed nonsecret placeholder
and then an encrypted update in one transaction, or verify an equivalent reviewed
library path. Do not implement custom encryption. Prove actual writes with
synthetic hosted instrumentation, revoke raw Vault access, and test parameter
logging independently. Implementation and those behavioral proofs are pending.
The read-only inspection and independent cleanup are recorded in
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md).

Resolved for the recorded scope on 2026-10-18. Creation receives the fixed nonsecret pending-secret placeholder; the reviewed update helper encrypts credential bytes before its write in the same transaction. Actual installed helper hashes, deployed wrapper-source conformance, binding ciphertext/decryption checks and post-write rollback pass. Browser raw Vault access is denied; intended managed service access is explicit under D178. Direct intermediate-row/WAL instrumentation remains unavailable, not a passing test. The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for original failures, the corrected hosted proof and independent cleanup.

## D173: hosted bundle imports unnecessary financial modules and an upstream account URL

Found 2026-10-18 by the new hosted artifact privacy gate. Both generated image
bundles retain a financial dependency's legal header, including an upstream
personal account URL. The gate reports two `github-account-url` findings and
stops before the next integration run. No developer identity or secret is found;
no offending account name is copied into this record.

Image services import the broad public core entry, which initializes unrelated
financial modules. Add narrow public exports for the already existing image,
file, capability, service and primitive modules, then use those exports from
service code. Preserve license notices and privacy enforcement; do not strip
copyright text or exempt the generated bundles. Rebuild and inspect the actual
artifacts. Preserve `image-edge-artifact-review.log`; corrected verification is
pending.

Resolved for the recorded scope on 2026-10-18. Narrow public core imports remove the unrelated financial module from both hosted bundles without stripping license notices. Source and all 59 build artifacts pass privacy checks; the new real hosted-artifact credential rejection control also passes. The complete foundation gate passes 391 unit, 507 database, 77 integration, 13 component and 12 browser cases, with all 47 pure files at per-file 100% across four metrics and every native/rejection/cache control. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for preserved failures, corrected hosted proof and independent cleanup.

## D172: revoked-session SQL failures are mapped as ordinary permission denial

Found 2026-10-18 during HTTP boundary review. The database uses SQLSTATE `42501`
and `EB_UNAUTHENTICATED` for a missing live session; its hosted HTTP status is 403.
The new HTTP mapper handles every user 403 as `denied`, so a session revoked
after the Auth check could produce the wrong client state. The direct pure
control reproduces that mapping in `image-http-session-classification.json`.
No deployed Edge misclassification is claimed yet.

Recognize only the exact SQL state/message pair from a current-user RPC as
unauthenticated. Keep ordinary permission denial and service-key configuration
failures distinct, and do not inspect arbitrary diagnostics as authority. Add
pure and handler regressions, then verify the actual signed-out hosted path.
Correction and verification are pending.

The first actual Edge run establishes a second path for this same finding:
after global sign-out, the handler returns HTTP 403/`denied` even though the
database returns `EB_UNAUTHENTICATED`. Earlier service confirmation, revocation,
expiry and cleanup checks pass; the full hosted run fails at sign-out. The Auth
check precedes the database call, and its documented current/legacy error shapes
also require exact session/token classification. Scope those codes to the Auth
endpoint, preserve resource denial, and add both wire-shape regressions. The
corrected hosted replay must directly record only the recognized Auth code.

Preserve `image-edge-hosted-first.log`. Independent audit at
2026-10-18T03:17:21 UTC confirms all 39 historical disposable targets absent and
the original project healthy. No passing full hosted result is claimed.

Resolved for the recorded scope on 2026-10-18. Exact SQL session failures and current/legacy Auth session/token failures now map to unauthenticated in their own endpoint contexts. Resource denials remain distinct. The corrected actual hosted replay records Auth session_not_found and Edge HTTP 401 after global sign-out; both wire formats and the post-Auth SQL race pass regression tests. The complete foundation gate passes 391 unit, 507 database, 77 integration, 13 component and 12 browser cases, with all 47 pure files at per-file 100% across four metrics and every native/rejection/cache control. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for preserved failures, corrected hosted proof and independent cleanup.

## D171: early HTTP response rejection skips explicit body cancellation

Found 2026-10-18 in the first bounded transport integration run: 22 cases pass
and the declared-size case fails. The request aborts its signal, but rejecting
`Content-Length` before acquiring a reader never invokes the injected response
stream's cancellation callback. Redirect rejection follows the same early path.
Native fetch may release its body on abort; the existing test establishes no
real hosted leak, but explicit ownership cleanup is missing at this boundary.

Cancel any unlocked acquired response body in the request's final cleanup, and
cancel a late response even when its fetch promise settles after the deadline.
Do not await an unresponsive producer's cancellation promise. Preserve the
original failure in `image-http-integration-first.log`; add redirect/late-response
controls and retain the exact cancellation assertion. Corrected verification is
pending.

The first correction's static run rejects the optional response holder after
contextual generic inference; no coverage or integration command starts. Use a
nonoptional local awaited result and a separate optional holder for final cleanup,
without an assertion or suppression. Preserve `image-http-static-corrected.log`.

During the adjacent handler review, method/preflight returns are also moved
inside the request cleanup scope. Their streams must be canceled even when no
body parser or authentication call runs. Add direct handler controls for these
early exits; this extends the same D171 ownership correction.

Resolved for the recorded scope on 2026-10-18. Explicit cleanup covers early header/redirect rejection, delayed fetch completion, stalled streams and method/preflight exits. The original cancellation assertion and added ownership controls pass without awaiting an unresponsive producer. Corrected static checks also retain the supported server type environment. The complete foundation gate passes 391 unit, 507 database, 77 integration, 13 component and 12 browser cases, with all 47 pure files at per-file 100% across four metrics and every native/rejection/cache control. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for preserved failures, corrected hosted proof and independent cleanup.

## D170: HTTP fixture assumes a DOM-only global body type

Found 2026-10-18 in the first transport-test static run. The supported server
TypeScript configuration provides `Response`, but does not declare the browser
`BodyInit` alias globally. The new response fixture fails with TS2304 before its
HTTP tests run. Production transport type checks had already passed.

Infer the fixture argument from `ConstructorParameters<typeof Response>[0]`
and keep the existing runtime library configuration unchanged. Explicitly type
the stalled-fetch mock as well. Preserve `image-http-test-static.log`; corrected
static and behavioral verification remain pending. No runtime defect is inferred.

Resolved for the recorded scope on 2026-10-18. The fixture now infers the Response constructor body argument and explicitly types the stalled-fetch effect. The existing server library configuration remains unchanged; corrected type checks and all HTTP behavioral cases pass. The complete foundation gate passes 391 unit, 507 database, 77 integration, 13 component and 12 browser cases, with all 47 pure files at per-file 100% across four metrics and every native/rejection/cache control. See [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for preserved failures, corrected hosted proof and independent cleanup.

## D169: new hosted raw types lack their compile-time contract checks

Found 2026-10-18 after separate local/hosted catalog generation succeeds. Type
checking passes, but the unused-source gate rejects the new hosted type module:
the existing compile-time raw-contract assertions import only the local module.
The database run does not start after this static failure.

Extend the existing type assertions to import both contracts, preserve exact
money types, verify the hosted reconciliation signature and prove its absence
from the local function keys. Keep unused-source enforcement unchanged; do not
add an ignore. Preserve `file-lifecycle-catalog-static.log`. Corrected checks
remain pending.

Resolved for this finding's recorded scope on 2026-10-18. The corrected complete
foundation aggregate passes 507 database cases, 370 unit cases, all 42 pure files
at per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The corrected actual hosted
lifecycle proof passes with all 38 historical targets independently absent.
Focused regressions retain the exact missing-job foreign key, both full raw
catalogs, compile-time hosted signatures and all original lock-order races.
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) preserves the
failed attempts, exact correction scopes and receipts. No gate was weakened.

## D168: lock-order tests assume the original global trigger count

Found 2026-10-18 in the first complete lifecycle aggregate. Eight lock-order
cases stop at an old count assertion before their race barriers: local expects
four statement locks but now has thirteen; hosted expects five but has fourteen.
The nine new locks intentionally serialize file/reference lifecycle writes.

Enumerate the exact enabled BEFORE STATEMENT trigger identities for both modes,
including all new reference tables, then retain the original synchronized race
scenarios. Do not merely loosen the count or omit the old identity cases.
Correction and complete verification remain pending.

Resolved for this finding's recorded scope on 2026-10-18. The corrected complete
foundation aggregate passes 507 database cases, 370 unit cases, all 42 pure files
at per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The corrected actual hosted
lifecycle proof passes with all 38 historical targets independently absent.
Focused regressions retain the exact missing-job foreign key, both full raw
catalogs, compile-time hosted signatures and all original lock-order races.
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) preserves the
failed attempts, exact correction scopes and receipts. No gate was weakened.

## D167: shared-only type generation omits a hosted-only RPC

Found 2026-10-18 in the first complete lifecycle aggregate. The hosted catalog
contains `fn_image_cleanup_reconcile`, while the type generator reads only the
local/shared migration target. Earlier local and hosted callable signatures
matched; the new hosted-only routine invalidates that implicit assumption.
The catalog comparison correctly rejects the missing raw type.

Generate separate complete local and hosted raw contracts from their respective
disposable catalogs and compare each against its matching mode. Do not hide the
hosted function, add a fake local implementation or accept an incomplete catalog.
Preserve `file-lifecycle-full-gate.log`: 497 database cases pass and nine fail
(including D168), after 399.70 seconds. The native/unit/component/integration
checks ran earlier; browser and remaining aggregate controls did not run. No
owned fixture remains. Corrected generation and verification are pending.

Resolved for this finding's recorded scope on 2026-10-18. The corrected complete
foundation aggregate passes 507 database cases, 370 unit cases, all 42 pure files
at per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The corrected actual hosted
lifecycle proof passes with all 38 historical targets independently absent.
Focused regressions retain the exact missing-job foreign key, both full raw
catalogs, compile-time hosted signatures and all original lock-order races.
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) preserves the
failed attempts, exact correction scopes and receipts. No gate was weakened.

## D166: hosted cleanup probe uses the wrong privileged-call keyword

Found 2026-10-18 during the first lifecycle hosted proof. Actual signed-byte
reads, new-pin refusal after reader revocation and retirement refusal with a live
pin pass. The controller then reports `TypeError` before any cleanup-claim HTTP
request. Its new no-argument calls use `service=True`, but the inherited runtime
method names that argument `privileged`. The existing RPC wrapper passes this
positionally and is unaffected. The initial log preserves exception type only.

Correct the two direct calls, bind every runtime/RPC/Storage call against its
actual Python signature before retrying, and retain only repository-relative
source locations in failure diagnostics. No raw exception text, response body,
URL capability or credential is logged. Guarded deletion and independent audit
at 01:57:43 UTC confirm all 37 historical targets absent and the original project
healthy. The complete hosted lifecycle proof remains pending; no expiry or
cleanup pass is inferred from this failed run.

Resolved for this finding's recorded scope on 2026-10-18. The corrected complete
foundation aggregate passes 507 database cases, 370 unit cases, all 42 pure files
at per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The corrected actual hosted
lifecycle proof passes with all 38 historical targets independently absent.
Focused regressions retain the exact missing-job foreign key, both full raw
catalogs, compile-time hosted signatures and all original lock-order races.
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) preserves the
failed attempts, exact correction scopes and receipts. No gate was weakened.

## D165: lifecycle job-pin fixture omits its required durable job

Found 2026-10-18 in the first expanded lifecycle database run: 98 cases pass and
one job-pin reference case fails. The fixture inserts a `job_id` without its
parent job. The existing `fk_object_pins_job` constraint requires that durable
row; the general runner intentionally redacts the underlying database error.

Add the synthetic personal scope/job before exercising valid job-pin protection,
and independently assert the exact foreign-key name for an absent job. Preserve
`file-lifecycle-database-first.log`; do not weaken the foreign key or the new
retirement assertion. Corrected verification is pending. This is a fixture
finding, not an observed runtime cleanup defect.

Resolved for this finding's recorded scope on 2026-10-18. The corrected complete
foundation aggregate passes 507 database cases, 370 unit cases, all 42 pure files
at per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The corrected actual hosted
lifecycle proof passes with all 38 historical targets independently absent.
Focused regressions retain the exact missing-job foreign key, both full raw
catalogs, compile-time hosted signatures and all original lock-order races.
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) preserves the
failed attempts, exact correction scopes and receipts. No gate was weakened.

## D164: concurrent upload proof cannot distinguish identical payloads

Found 2026-10-18 during final review of the hosted file proof. Both concurrent
requests use identical bytes. Exactly one success and one rejection establish
single API success, but comparing stored bytes to that shared payload cannot
detect replacement by the losing request. Sequential overwrite refusal and
byte-integrity controls remain valid; no runtime corruption is observed.

After the complete aggregate finishes, change only the opt-in controller to send
two distinct valid PNG fixtures and compare stored bytes to the successful
request's payload. Keep this object pending because either fixture may win;
independent personal/budget flows still verify complete confirmation. Syntax
checking passes; the strengthened real hosted run is pending. Do not claim an
unchanged aggregate on the controller edit or infer a production defect.

Resolved for the proof-quality finding on 2026-10-18. The distinct valid PNG
race returns `[200, 400]`; the retrieved 77-byte object's exact digest and bytes
match the successful request. The complete strengthened hosted protocol passes,
and independent audit at 01:47:26 UTC confirms all 36 historical targets absent
and the original project healthy. Only the opt-in controller differs from the
passing complete aggregate; production inputs and coverage are unchanged. See
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) for the exact
receipts. No runtime overwrite defect is inferred from this test improvement.

## D163: ordinary file states map to hosted server errors

Found 2026-10-18 in the first real hosted file run. Preparation and exact replay
pass, but an unverified confirmation returns HTTP 500 instead of the required
client error. The controller stops; guarded deletion and independent cleanup at
01:29:23 UTC confirm all 34 historical targets absent and the original project
healthy. The first failure log retains status only, not the response body.

Local tests establish SQLSTATE `55000` with `EB_IMAGE_UNVERIFIED`. The
[documented gateway mapping](https://docs.postgrest.org/en/stable/references/errors.html#http-status-codes)
maps the entire `55` class to HTTP 500. This explains the observed status; the
initial hosted body was not retained as independent cause evidence. Change the
new unavailable/expired/unverified file outcomes to `P0001`, which maps to HTTP
400, retaining stable domain messages and exact local assertions. Do not accept
500 as a successful negative control. Add safe known-code diagnostics to the
probe, then rerun focused and actual hosted checks. Correction remains pending.

Resolved for this finding's recorded scope on 2026-10-18. Corrected static,
catalog and exact focused checks pass. The final full aggregate passes 462
database cases, 369 unit cases, 42 pure files at per-file 100% across four
metrics, 28 integration, 13 component and 12 browser cases, plus every
native/rejection/cache control. The corrected actual hosted file proof passes,
including parameterized fixture revocation, stored-byte decoding, strict service
acknowledgement, and HTTP 400/`P0001`/`EB_IMAGE_UNVERIFIED`. Independent cleanup
confirms all 35 historical targets absent. The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md)
retains original failures and exact input scopes; D164 separately strengthens
the concurrent-upload control without changing production code.

## D162: immutable-update guard masks older image constraint regressions

Found 2026-10-18 while reviewing the running image/storage aggregate. The older
file-assets tests submit invalid UPDATE statements and accept any check violation.
The new immutability trigger can now reject those writes before the original
MIME, byte-size, owner and confirmation constraints execute. No runtime
constraint failure is observed, but those original tests no longer isolate the
invariants they name.

After the aggregate finishes, replace these scenarios with INSERT failures and
assert each exact constraint name, adding the new axis/pixel limits. Preserve
the passing aggregate as evidence for its original inputs; rerun static checks
and the affected database suite for the strengthened fixture. No production
source or threshold changes for this correction. Focused verification is pending.

Resolved for this finding's recorded scope on 2026-10-18. Corrected static,
catalog and exact focused checks pass. The final full aggregate passes 462
database cases, 369 unit cases, 42 pure files at per-file 100% across four
metrics, 28 integration, 13 component and 12 browser cases, plus every
native/rejection/cache control. The corrected actual hosted file proof passes,
including parameterized fixture revocation, stored-byte decoding, strict service
acknowledgement, and HTTP 400/`P0001`/`EB_IMAGE_UNVERIFIED`. Independent cleanup
confirms all 35 historical targets absent. The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md)
retains original failures and exact input scopes; D164 separately strengthens
the concurrent-upload control without changing production code.

## D161: hosted file fixture queries interpolate live identifiers

Found 2026-10-18 during review before the first hosted file execution. Three
fixture membership/revocation queries concatenate identifiers returned by hosted
services. UUID validation bounds those identifiers, and no injection or hosted
execution occurred, but this violates the parameterized-SQL contract. Bind all
identifiers and role values through the existing Management query parameters.
The corrected source is unexecuted; retain the review finding until hosted proof.

Resolved for this finding's recorded scope on 2026-10-18. Corrected static,
catalog and exact focused checks pass. The final full aggregate passes 462
database cases, 369 unit cases, 42 pure files at per-file 100% across four
metrics, 28 integration, 13 component and 12 browser cases, plus every
native/rejection/cache control. The corrected actual hosted file proof passes,
including parameterized fixture revocation, stored-byte decoding, strict service
acknowledgement, and HTTP 400/`P0001`/`EB_IMAGE_UNVERIFIED`. Independent cleanup
confirms all 35 historical targets absent. The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md)
retains original failures and exact input scopes; D164 separately strengthens
the concurrent-upload control without changing production code.

## D160: image attestation has no supported catalog return contract

Found 2026-10-18 after corrected image-intent type/lint gates pass. Catalog type
generation applies the migration but rejects the new attestation routine's
`void` scalar, which is outside the supported raw database contract. The owned
fixture is disposed by the generator. Preserve `image-intents-types.log`.

Make successful attestation return an explicit `true` acknowledgement only after
its database write, with a strict shared result schema. Failure still raises a
stable error, and this acknowledgement cannot authorize user confirmation.
This gives the worker a concrete committed result without extending the shared
generator to an otherwise unused no-result transport. Corrected catalog and
runtime verification remain pending; no type validation is suppressed.

Resolved for this finding's recorded scope on 2026-10-18. Corrected static,
catalog and exact focused checks pass. The final full aggregate passes 462
database cases, 369 unit cases, 42 pure files at per-file 100% across four
metrics, 28 integration, 13 component and 12 browser cases, plus every
native/rejection/cache control. The corrected actual hosted file proof passes,
including parameterized fixture revocation, stored-byte decoding, strict service
acknowledgement, and HTTP 400/`P0001`/`EB_IMAGE_UNVERIFIED`. Independent cleanup
confirms all 35 historical targets absent. The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md)
retains original failures and exact input scopes; D164 separately strengthens
the concurrent-upload control without changing production code.

## D159: image-intent source entries use an invalid inventory field

Found 2026-10-18 during the first image-intent static gate. Type checking passes,
but source classification rejects four new entries using `classification`
instead of the required `kind`, with `effectful` instead of `effect` for SQL.
The gate fails before any database scenario starts. Correct the entries to the
existing inventory schema; retain `image-intents-static-first.log` under the
private database evidence directory. No gate weakening or runtime defect is
claimed. Corrected verification is pending.

Resolved for this finding's recorded scope on 2026-10-18. Corrected static,
catalog and exact focused checks pass. The final full aggregate passes 462
database cases, 369 unit cases, 42 pure files at per-file 100% across four
metrics, 28 integration, 13 component and 12 browser cases, plus every
native/rejection/cache control. The corrected actual hosted file proof passes,
including parameterized fixture revocation, stored-byte decoding, strict service
acknowledgement, and HTTP 400/`P0001`/`EB_IMAGE_UNVERIFIED`. Independent cleanup
confirms all 35 historical targets absent. The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md)
retains original failures and exact input scopes; D164 separately strengthens
the concurrent-upload control without changing production code.

## D158: byte-buffer iteration changes the content after image preflight

Found 2026-10-18 by an owned runtime diagnostic after the corrected animation
aggregate passed. A typed-array subclass has a valid 77-byte PNG indexed buffer
but yields a 209-byte animated PNG from its iterator. The validator checks the
indexed original, then copies via `Uint8Array.from`, which invokes that iterator.
The static decoder accepts the substituted animation. The private
`files-snapshot-diagnostic.log` preserves the reproduction. This establishes a
trusted typed-buffer entry gap, not a remotely demonstrated HTTP exploit.

Snapshot a bounded native view before any container check, then use those same
bytes for validation, pixel decoding, hashing and persistence. The regression
uses a nonzero-offset view with an adversarial iterator and verifies the exact
original bytes and digest. Oversized input copies at most the limit plus one
byte before refusal. Corrected focused and aggregate checks remain pending.
The first regression fixture fails type checking because its generator returns
`void` instead of the native iterator's `undefined`. Return the animated array's
native values iterator; retain the failed static log and rerun unchanged gates.

Resolved for the recorded image-validator scope on 2026-10-18. The final full
foundation gate passes 416 database cases, 366 unit cases, all 41 pure files at
per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The actual hosted decoder
accepts PNG/JPEG/WebP and the full pixel boundary, rejects corrupt, oversized,
over-dimension and animated PNG/WebP input, and remains usable after failures.
D158's adversarial iterator/offset regression passes in the actual local decoder
suite. Independent hosted cleanup confirms all 33 historical targets absent.
The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) retains all
failed attempts, logs and exact tested inputs. Storage and secret protocols are
separate remaining work; D157's engine-security finding stays open.

## D156: static PNG decoding accepts a multi-frame PNG container

Found 2026-10-18 while reviewing the new trusted image validator. An owned
synthetic two-frame PNG passes the actual validator as a 3-by-2 image. The
forced static PNG decoder ignores animation frames, bypassing the intended
single-frame resource policy despite the animated WebP regression passing.
Evidence is `files-animation-diagnostic-corrected.log` under the private database
evidence directory. The first diagnostic used the wrong working directory and
never created its fixture; it is not refusal evidence. The first complete
foundation gate passes 416 database cases, 365 unit cases and every remaining
check, but does not detect this gap.

The correction walks bounded PNG chunks, rejects `acTL`/`fcTL`/`fdAT` identities,
and refuses invalid chunk lengths without treating compressed pixel contents as
markers. Add actual animated PNG integration/hosted refusal alongside WebP and
preserve ordinary PNG acceptance. Corrected verification remains pending.

Resolved for the recorded image-validator scope on 2026-10-18. The final full
foundation gate passes 416 database cases, 366 unit cases, all 41 pure files at
per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The actual hosted decoder
accepts PNG/JPEG/WebP and the full pixel boundary, rejects corrupt, oversized,
over-dimension and animated PNG/WebP input, and remains usable after failures.
D158's adversarial iterator/offset regression passes in the actual local decoder
suite. Independent hosted cleanup confirms all 33 historical targets absent.
The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) retains all
failed attempts, logs and exact tested inputs. Storage and secret protocols are
separate remaining work; D157's engine-security finding stays open.

## D155: decoder list-length setting rejects every valid image

Found 2026-10-18 in the first actual WASM image integration run: six cases fail
and two pass. The pure policy run passes all 365 cases with 41 files at per-file
100%, which does not establish decoder compatibility. A synthetic diagnostic
finds valid PNG/JPEG/WebP metadata through ping, followed by
`ListLengthExceedsLimit` on pixel decode. A separate direct-read diagnostic also
fails without ping. The initial resource policy sets list length to one; the
runtime interpretation must be corrected while retaining an explicit bounded
frame policy and actual corrupt/animated-image refusal tests. The original
logs remain under `.local/database-baseline/` as `files-decoder-first.log`,
`files-decoder-diagnostic-first.log` and `files-decoder-list-diagnostic.log`.
The matching upstream resource implementation compares frame count strictly
below the configured limit. Set the limit to two to permit one frame while
retaining multi-frame refusal. Pixel area uses the same exclusive comparison,
so its native ceiling is one above the inclusive shared pixel bound. Corrected
integration and hosted evidence remain
pending; no passing decoder or hosted image boundary is claimed yet.

Resolved for the recorded image-validator scope on 2026-10-18. The final full
foundation gate passes 416 database cases, 366 unit cases, all 41 pure files at
per-file 100% across four metrics, 28 integration, 13 component and 12 browser
cases, plus every native/rejection/cache control. The actual hosted decoder
accepts PNG/JPEG/WebP and the full pixel boundary, rejects corrupt, oversized,
over-dimension and animated PNG/WebP input, and remains usable after failures.
D158's adversarial iterator/offset regression passes in the actual local decoder
suite. Independent hosted cleanup confirms all 33 historical targets absent.
The [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md) retains all
failed attempts, logs and exact tested inputs. Storage and secret protocols are
separate remaining work; D157's engine-security finding stays open.

## D146: reference history archival predicate omits schedule identity

Found 2026-10-17 while preparing the phase 02.3 occurrence protocol. Read-only
inspection of the approved reference finds an archival update scoped to flow ID
and occurrence position, without schedule ID. Multiple schedules in a flow have
independent positions. A minimal owned PostgreSQL predicate reproduction seeds
two schedules at position one in the same flow: the update changes both rows;
other positions and flows remain unchanged. The full reference command journey
was not executed. Private predicate evidence is retained in
`.local/database-baseline/occurrence-archive-scope-diagnostic.log`; its disposable
database was removed.

The earlier checkpoint had no occurrence archival command. Its 02.3/06 protocol
must scope transaction/history changes by the complete budget, schedule and
position identity and retain a regression with two same-flow schedules at the
same position. The original finding required authoritative command evidence.

Resolved 2026-10-18 for the new implementation: the public command journey posts
actual payments to two same-flow schedules at position one, resolves the first,
verifies the other's amount/history link/version unchanged, restores the first
and rechecks the other. All 51 resolution cases pass in the corrected 172-case
focused run and full 416-case database gate; every foundation check passes.
The expanded real hosted journey verifies the same isolation and exact balance
restoration. Independent cleanup confirms all 32 historical targets absent.
The full reference command journey remains unexecuted, preserving the original
finding's scope. See [executed evidence](../plans/migration/evidence/02.3-database-invariants.md#authoritative-resolution-and-full-identity-archival).

## D154: snapshot regression renames distinct accounts to one unique name

Found 2026-10-17 in the first resolution-command database run: 155 cases pass
and one fails in five files. The snapshot-label fixture updates both accounts
to the same name before checking retained history. An owned isolated diagnostic
returns SQLSTATE `23505` and `idx_accounts_budget_name`, confirming uniqueness
blocks the fixture before snapshot assertions. The fixture now renames only the
referenced account/category. The invariant is unchanged. The corrected 172-case five-file SQL run passes, including all 51 resolution
cases and ten synchronized scenarios. The full 416-case foundation database
gate and all remaining checks pass; original private logs are `resolution-database-first.log` and
`resolution-metadata-diagnostic-first.log` under `.local/database-baseline/`.

## D153: resolution result schema accepts history with an open returned position

Found 2026-10-17 during review of the new resolution result contract. Its first
unit run passes 359 cases, including a result fixture with resolved history but
empty resolved/deleted lists in the returned flow. The relational refinement
checks schedule membership without checking that the history position is closed.
It also permits restored transactions whose returned position remains closed.
SQL integration results already update the correct positions; this is a response
validation gap, not evidence of incorrect committed SQL state. Require matching
resolved/deleted membership for new history and an open position for restored
payments. Corrected fixtures/regressions pass all 360 unit cases with all 40 pure files
at per-file 100% across four metrics. The expanded 172-case SQL run and full 416-case foundation database gate
also pass, with all remaining foundation checks.
The original passing report remains `resolution-coverage-first.log` in the
private database evidence directory.

## D151: occurrence rank test expects a generic error instead of the precision contract

Found 2026-10-17 in the first occurrence-command database run: 113 cases pass
and one fails across three files. An owned input diagnostic confirms that a
61-place rank returns the established `22023` / `EB_SORT_PRECISION`, while the
new test expected `EB_INVALID_INPUT`. The implementation correctly refuses the
value. The assertion now requires the exact precision error. The corrected 146-case
five-file database run, expanded static checks and full 365-case foundation
database gate pass. Private evidence is retained in
`.local/database-baseline/occurrence-command-database-first.log` and
`occurrence-input-diagnostic-first.log`. The diagnostic itself establishes the error contract, not a passing full gate.

## D150: transaction command qualifies a local variable as a table reference

Found 2026-10-17 while isolating the first manual-transaction failure. After
D149's grouped-helper diagnostic passes, the financial reproduction still
fails before creation. Its first retry retains only the sanitized database
error. A second owned diagnostic captures the create stage and SQLSTATE
`42P01`: missing FROM-clause entry for `fn_transaction_mutate`. The receipt
lookup incorrectly qualifies a declared local variable through the function
name. Renaming it to `mutation_request_id`, consistent with the established
commands, removes the need for that invalid qualification. The corrected 130-case focused run, expanded 53-case transaction run,
320-case full foundation gate and actual hosted transaction proof pass. This is separate from D149's query-column
ambiguity; the initial failed run must preserve both causes.

Private evidence under `.local/database-baseline/` includes
`transaction-category-diagnostic-second.log` and
`transaction-category-diagnostic-third.log`. The diagnostic databases were
removed. No category-retyping financial outcome is established by these failed
attempts.

## D149: grouped change-record SQL has an ambiguous item reference

Found 2026-10-17 in the first manual-transaction database run: 53 cases pass and
75 fail across transaction, account and category commands. Those commands share
the new grouped change-record helper. An owned diagnostic calls that helper
with one valid event and captures SQLSTATE `42702`: `item` could refer to either
the PL/pgSQL loop variable or a query column. Qualifying the duplicate-check and
insert source columns removes that ambiguity. The corrected focused/full gates and expanded real hosted proof pass. The original failed run is retained.
The initial D148 financial diagnostic also fails with only a sanitized error
and is not a reproduction of its proposed category-direction defect; D150
records the separately isolated transaction-command cause. Private evidence
is retained under `.local/database-baseline/` in
`transaction-database-first.log`, `transaction-batch-diagnostic-first.log` and
`transaction-category-diagnostic-first.log`. Both diagnostic databases were
removed.

## D148: category retyping does not inspect occurrence-only category references

Found 2026-10-17 during review of the uncommitted manual-transaction commands.
The category command refuses retyping categories with children or direct flow
references, but does not inspect a category used only by an occurrence override.
The new financial command derives direction from that stored override. Retyping
such a category between posting and reversal could therefore change the sign
used for reversal. No authorized occurrence-override writer exists yet; the
first diagnostics were blocked by the separate D149/D150 failures. After those
corrections, the complete owned command reproduction starts at balance zero,
posts 23 as income, retypes the occurrence-only category to expense and deletes
the transaction. It leaves balance 46 with zero transactions and three committed
receipts, confirming the incorrect reversal sign. Migration `0030` extends the
existing serialized category dependency refusal to occurrence override
references. A create/refused-retype/delete regression must restore the original
balance. The corrected focused/full gates pass, including that regression.
Actual hosted posting through the override, refused category retype and reversal
restore zero; guarded cleanup and the independent absence audit pass. Private
reproduction: `.local/database-baseline/transaction-category-diagnostic-fourth.log`;
the database was removed.

Final correction evidence for D148–D150: `transaction-database-corrected.log`,
`transaction-database-expanded.log`, `transaction-full-gate.log`,
`transaction-hosted-final.log` and `transaction-hosted-final-audit.json` under
`.local/database-baseline/`. The independent 23:16:43 UTC audit confirms the
hosted test target and all twenty-nine previous targets absent. No original
failed attempt is counted as passing.

## D147: date-only mappers select a time-zone-sensitive formatter overload

Found 2026-10-17 during authoritative occurrence-date verification. The first
combined run passes 64 cases and fails the Pacific/Apia boundary: a stored
`2011-12-30` is rendered as `2011-12-31`. An owned PostgreSQL diagnostic preserves
the raw date and shows that implicit `to_char(date, ...)` chooses a
`timestamp with time zone` conversion; explicit timestamp-without-time-zone
formatting preserves December 30. The query plan confirms the selected cast.
Existing flow schedule/definition and history date mappers use the same pattern.

Migration `0029` adds one explicit date-only formatter and replaces the history,
flow schedule and canonical schedule mapper bodies without rewriting committed
migrations. Eleven calendar regressions cover native/stored dates, complete
mappers and authenticated unchanged-used-schedule updates under Pacific/Apia,
including all three timing kinds and retained history. The corrected focused
run passes 74 cases; the full 267-case database suite and every foundation check
pass. Expanded real hosted validation confirms the mappers under transaction-local
Pacific/Apia separately from actual authenticated HTTP create/update results.
All child dates and versions remain unchanged. Independent hosted cleanup passes.

Private evidence under `.local/database-baseline/` preserves
`occurrence-date-database-first.log`, `date-only-zone-diagnostic.log`,
`occurrence-date-database-corrected.log`, `occurrence-date-full-gate.log`,
`occurrence-date-hosted-final.log` and
`occurrence-date-hosted-final-audit.json`. The diagnostic database and final
hosted test project were removed. This closes the implemented date mappers;
future date-only mappers must use the same explicit calendar boundary.

## D129: schema PUBLIC defaults expose first-owner provisioning

Found 2026-10-17 during final identity review while the first aggregate was running; that aggregate subsequently passed. A separate disposable audit installed explicit PUBLIC function defaults in the public/private schemas. Global default revocation did not remove those grants: an authenticated role could execute first-owner provisioning and create one unauthorized administrator row.

The correction explicitly revokes PUBLIC execution on the identity entry points/private helpers and clears both schema defaults. The same hostile defaults are now permanent privilege fixtures. The repeated isolated audit denies authenticated execution. The final full foundation aggregate and real hosted identity scenario pass on the hardened source; all hosted and local test resources were verified removed.

## D128: hosted readback assumes private helper execution for the read-only role

Found 2026-10-17 after successful live co-owner lifecycle and non-owner soft-deletion controls. The readback used the Management API's read-only mode to execute a private helper and returned HTTP 400, leaving that run incomplete. Guarded cleanup passed.

A separate live run reproduced the exact permission-denied response for that helper. The readback now checks stored deletion/email state directly and proves session denial through the actual authenticated bootstrap RPC. Private execute grants remain denied. The corrected complete hosted scenario and cleanup passed; the failed run remains recorded.

## D127: local role attributes do not establish safe existing grants

Found 2026-10-17 during identity privilege review. The initial local-role check rejected elevated role attributes and parent memberships but could still adopt a role with existing object ownership or explicit/default grants.

Fresh initialization now rejects any pre-existing application role instead of adopting it. A disposable case pre-creates a role with schema creation rights and proves that the whole baseline rolls back. Normal initialization and ledger replay remain covered. Native login wiring remains phase 03 work.

## D126: Auth lifecycle changes bypass application-only active-owner checks

Found 2026-10-17 during identity review. The initial active-owner predicate considered only application disablement, so an Auth ban or soft deletion could leave the last usable owner unavailable or let a banned co-owner satisfy another owner's removal check.

The hosted active predicate now includes managed ban/deletion state. An Auth lifecycle trigger uses the same serialization row and last-owner assertions. Exact database rejection cases, successful expired-ban recovery and synchronized Auth-ban races pass; a live hosted run rejects final-owner ban, soft deletion and deletion while retaining the owner. Complete content disposal remains phase 12 work.

## D125: local migration receipt assertion counts hosted-only entries

Found 2026-10-17 in the first database run after adding the first hosted-only migration. The rollback test expected the full manifest length, although the local ledger correctly excluded that entry. The run reported 13 actual shared receipts against 14 expected entries.

The assertion now counts shared entries and still verifies DDL rollback and refusal of populated-data upgrades. The complete corrected database suite passes. No migration-selection rule or production invariant changed to satisfy the test.

## D124: inherited private grants survive PUBLIC-only revocation

Found 2026-10-17 during review of the initial identity draft before its first database test. Revoking only PUBLIC rights would not remove explicit role defaults on the new private table or helpers.

The identity migration explicitly revokes known hosted-role access and global/private defaults before narrowly granting the two public hosted entry points. Tests install hostile global function and private table defaults, then verify zero private client access and the exact public execute allowlist. This is a reviewed draft correction, not a claim that a pre-fix exploit test ran.

## D123: optional receipt occurrence identity can pass a NULL CHECK

Found 2026-10-17 during receipt baseline review before the first receipt test run. A nullable stable schedule ID combined with a non-null live schedule ID could make the equality expression unknown, which PostgreSQL accepts in a CHECK. Both receipt and posting drafts had the same gap.

The constraints now explicitly require a non-null stable identity whenever the live reference is present, alongside the paired position. Real PostgreSQL cases reject incomplete identities in both relations and verify that deleting a live schedule preserves the original receipt schedule/position. This proves the structural correction; full association authorization and financial coherence remain later command requirements.

## D122: initial settings baseline narrows retained preferences

Found 2026-10-17 during effective-catalog comparison after the first 02.1 checkpoint. The initial settings DDL reduced six planner header modes to two strings, imposed an unretained 100-event display cap, disallowed the nullable display limit, omitted minimal reasoning, and changed enabled/reasoning defaults. No settings write API had been exposed.

The additive initialization migration restores header values 0–5, nullable positive display limits without that cap, enabled-by-default generation and minimal/low/medium/high reasoning with low as the default. Typed display preferences replace the provisional font-size enum; their feature schemas remain later work. Real PostgreSQL checks verify defaults, mode 5, null and 501 display limits, minimal reasoning and malformed-input rejection. The complete foundation aggregate passes. Committed migration checksums were preserved; existing-data upgrades remain blocked by the verified-backup requirement.

## D120: raw routine types permit invalid empty arguments and omit SQL nullability

Found 2026-10-17 when the first 02.1 lint run rejected a generated no-argument routine's empty-object type. That type permits arbitrary non-nullish values. Review also found that raw routine returns and array elements should conservatively retain SQL nullability instead of claiming stronger guarantees than catalog metadata provides.

The catalog renderer now emits `Record<string, never>` for empty shapes, preserves nullable routine results/arguments and array elements, and keeps wide integers/numerics as exact text. Type assertions, pure policy tests, lint/type checks and live catalog reproduction cover the correction. No lint suppression or broad untyped escape was added.

## D119: nullable recurring interval can pass a schedule CHECK

Found 2026-10-17 during 02.1 schema review. The first recurring-schedule expression used `interval_every BETWEEN ...` without requiring non-null input, allowing SQL's unknown CHECK result to admit a null recurring interval. Selection arrays also needed explicit canonical uniqueness and null-element checks.

Recurring variants now require non-null positive bounded intervals. A private immutable validator requires sorted, distinct, non-null selections within their allowed range. Real PostgreSQL cases reject null/zero intervals, duplicate/reordered/null weekdays, invalid month days and invalid date ranges; valid leap-day and last-day schedules pass.

## D118: nested dollar delimiter can break the migration wrapper

Found 2026-10-17 during review before the first migration execution. A fixed dollar-quoted outer procedural block could terminate if a valid migration body contained that same delimiter, even when embedded inside an SQL string in the block.

The outer block now uses standard-conforming SQL literal quoting, with migration text separately quoted inside it. Pure cases and a real disposable PostgreSQL case preserve nested dollar delimiters and apostrophes exactly. Atomic replay, DDL rollback and ledger controls also pass; build-owned migration SQL remains checksum-validated.

## D105: reference schema assumes UUID generation unavailable on the target major

Found 2026-10-16 during slice 01.2 effective-schema inspection. Two fresh PostgreSQL 17 replays stop after migration ordinal 27: the next migration calls `uuidv7()` and then tries an unavailable `pg_uuidv7` extension. Both disposable targets were removed with ownership checks. This is an observed reference/target compatibility gap, not a passing schema replay or authorization to add an extension. The shared product major remains PostgreSQL 17 with `pg_trgm` only. Phase 02.1 must provide and test the approved SQL UUIDv7 behavior, or explicitly justify a different supported core UUID policy under the contract. Reference introspection on its expected major is separate evidence.

Resolved for the target UUID policy on 2026-10-17: the shared PostgreSQL 17 baseline supplies tested RFC 9562 UUIDv7 assembly using core random UUID entropy, with no additional extension. The RFC vector, timestamp extremes, invalid variant, null behavior and 10,000 distinct generated values pass in real PostgreSQL. Initialization, concurrent replay and extension inventory checks pass. The original reference replay failures remain failures; complete retained schema and feature/security acceptance remain in progress.

## D117: legitimate upstream diagnostic URL rejected by artifact policy

Found 2026-10-17 during 01.5's first frontend artifact scan. Both builds contain the date library's upstream Unicode-token diagnostic URL, which the initial account-URL policy rejected. Inspection identified a required upstream diagnostic rather than a developer identifier.

Dismissed for that exact URL only: the policy permits its complete path with a delimiter boundary. A same-organization unreviewed path still fails the unit assertion. Both actual frontend scans pass; no directory or general account exception was added.

## D116: license collection omitted inactive locked crates

Found 2026-10-17 during 01.5's first license refresh. Active-target Cargo metadata returned 407 crate entries, while the complete union of locks required 433. Refresh failed on an optional crate; the incomplete result was not accepted as an inventory.

Resolved by deriving required entries from both complete locks and reading checksum-verified cached crate archives, with explicit bounded registry acquisition for missing metadata. The resulting inventory contains all 433 Rust crates and 786 JavaScript packages. Offline reconciliation and the missing/integrity/unresolved-declaration rejection controls pass in the full foundation gate.

## D115: preference controls overflow at enlarged text size

Found 2026-10-17 during slice 01.4's real-browser 360-pixel viewport check with 1.5× text and injected device safe areas. The fieldset's scroll width exceeded its available width because native select controls retained intrinsic minimum sizing. The implementation now gives selects explicit border-box width and a zero minimum inline size, and permits heading wrapping. The regression retains the large-font/inset precondition and requires no horizontal fieldset overflow.

Verified 2026-10-17: the enlarged-text/safe-area case and all twelve browser cases pass, followed by the complete foundation gate. Native selects fit the fieldset; labels retain accessible text.

## D114: hydrated Ionic content creates a duplicate main landmark

Found 2026-10-17 during slice 01.4's enlarged-text and safe-area browser check. Ionic adds the main landmark to hydrated page content; the nested HTML main element created a second landmark. The jsdom shell test did not reproduce hydration and therefore missed the duplication. The real-browser role query failed with two matches. The shared pages now put the explicit main role on Ionic content and use an inner layout container; shell/browser regressions require exactly one exposed main landmark.

Verified 2026-10-17: both built shells expose exactly one main landmark. The geometry case and final twelve-browser/full-foundation gates pass.

## D113: modal title is not exposed as its accessible dialog name

Found 2026-10-17 during slice 01.4's first built-browser run. The visible modal title rendered, but the actual shadow dialog had no accessible name when supplied with `aria-labelledby`. The pinned Ionic modal inherits only `aria-label` at creation, and later language changes also require synchronizing the shadow dialog label. Name-based browser assertions failed for both builds and keyboard dismissal coverage could not proceed. The implementation now uses a translated direct label and synchronizes it when presented or translated.

Verified 2026-10-17: named-dialog assertions pass in both built shells, including the translated name after a language change. Keyboard focus, Escape, discard and restoration cases and the final full foundation gate pass.

## D112: duplicate primitive schema alias fails the unused-code gate

Found 2026-10-17 during 01.3's first lint aggregate. Exporting the same schema object as both `positionSchema` and `versionSchema` failed Knip's duplicate-export check. Unit coverage and types had passed, but the lint aggregate had not.

Resolved 2026-10-17: define the two semantic primitives independently from the shared safe count schema. No unused-code suppression was added. The subsequent unused-code check and full foundation aggregate pass.

## D111: nested hash exclusion removes sibling identity fields

Found 2026-10-17 in read-only reference review. The exclusion algorithm drops a parent object whenever an excluded path starts with that parent's path. A synthetic call changing `account.name` while excluding only `account.balance` produces equal hashes. The permissive empty-field removal also cannot represent the new wire contract's null/empty distinctions.

Resolved for the fresh-data core contract on 2026-10-17: canonical wire JSON retains null/empty values and array multiplicity, and explicit key-path exclusions remove only the selected field. Versioned SHA-256 uses known-answer bytes; sibling-change, nested-key, literal-dot and immutable-input tests pass. Unsupported/non-wire values fail. Historical hash compatibility is not required. Phase 09 still owns scoped bank identity and collision/content checks.

## D110: schedule generation depends on the host zone and can ignore its horizon

Found 2026-10-17 during 01.3 read-only source review. The reference generator normalizes to device-local noon, uses local date getters/setters, supplies the current date when the start is absent, and substitutes a schedule end for the requested horizon even when that end is later. These decisions can shift positions between runtime zones or generate beyond the caller's window. They conflict with the explicit date-only and time-input contract.

Resolved for the core generator on 2026-10-17: require explicit date-only starts and horizons, use date-fns with a UTC calendar context and bound output by the earlier end/horizon. The first draft's interval stepping at the wire calendar ceiling was also hardened before completion: bound Date candidates before wire conversion, including partial weeks in years 0001/9999. Unit/property cases preserve cadence, clamped duplicate positions, lower-window offsets, truncation and immutability. Process-zone replays and the full local gate are recorded in 01.3 evidence. Production SQL/adapter behavior remains later-phase work.

## D109: new CSV inventories fail the staged whitespace check

Found 2026-10-16 during slice 01.2 final staging. The five new CSV manifests used the standard CSV writer's CRLF terminators. Prettier does not format CSV, and the earlier unstaged diff check did not include untracked files. The staged check correctly rejected the carriage returns as trailing whitespace; this was not a passing final whitespace gate.

Resolved 2026-10-16: normalize the five manifests to LF, make the private writers request LF, and make inventory verification reject carriage returns. Restage all documentation and rerun the cached whitespace check, manifest/hash/privacy/link reconciliation and formatting gate. Row contents, classifications and input digests are unchanged.

## D107: reference-schema inspection omits the migration runner's ledger

Found 2026-10-16 during slice 01.2. The first PostgreSQL 18 inspection applied 142 migration inputs before a later input referenced the missing `migrations` relation. The private harness had created roles and a disposable identity guard but had omitted the ledger that the reference migration runner creates before replay. This is an inspection setup defect, not a product-schema migration failure. The target was removed with ownership verification.

Resolved 2026-10-16: the inspection creates the same ledger shape and inserts each applied migration name inside its transaction using a bound psql variable. Two subsequent fresh replays apply all 154 inputs, collect effective catalog metadata, verify zero users/budgets and exit successfully after guarded removal. Independent inspection-label absence is verified. This resolves discovery setup only; D105 still prevents treating the reference as a PostgreSQL 17 baseline.

## D108: execution guide describes the completed workspace as absent

Found 2026-10-16 during slice 01.2 handoff review. The execution guide's resumption paragraph still said application workspaces and production build scripts had not been created, contradicting the completed 01.1 shell/gate evidence and current repository.

Resolved 2026-10-16: the current resumption guidance acknowledges the implemented shell/workspaces and distinguishes them from pending product adapters/features. Historical feasibility results retain their original scope. The phase/checkpoint now points to 01.3 after the verified inventory slice.

## D104: workspace import analysis omits private type and indirect imports

Found 2026-10-16 during slice 01.1 final review. The initial AST visitor checked static value imports/re-exports and literal calls but did not inspect TypeScript import types or reject nonliteral dynamic module paths. These forms could bypass the declared public-package boundary.

Resolved 2026-10-16: the visitor includes import types, rejects absolute and nonliteral module paths, and preserves public export-map validation. Actual private-type, private-export-subpath and indirect-import rejection controls pass alongside the original relative-import/cycle cases. The final complete aggregate passes with all eight foundation controls.

## D099: initial unused-code configuration misidentifies workspace entry points

Found 2026-10-16 during slice 01.1. Initial Knip runs used production-only strict analysis while declaring test dependencies, treated configuration exports as product exports, and could not map compiled package exports back to source because `outDir` existed only in the build-specific configuration. Several aggregate attempts failed; their unfinished tasks are not passes.

Resolved 2026-10-16: normal full-project analysis now uses explicit test entries and each library's standard TypeScript output/source mapping. Four unused internal feasibility schema exports were removed without changing validation behavior. Full Knip analysis passes with configuration hints treated as errors. Only the native fixture's shell-dispatched Tauri CLI and external Debian `dpkg-deb` binary have narrow documented exceptions.

## D101: desktop skeleton lacks the native icon required by context generation

Found 2026-10-16 during slice 01.1. The first native check ran before frontend output existed; the next check reached context generation but failed because `icons/icon.png` was missing. Neither attempt establishes a native build pass.

Resolved 2026-10-16: native validation depends on the frontend build, and PNG/ICO assets derived from the shared SVG are explicitly configured. A fresh macOS Cargo build and warning-denying Clippy check pass. This does not establish installer, OS interaction, or other-platform execution evidence.

## D102: local network guard omits a socket overload control

Found 2026-10-16 in slice 01.1 review. The initial guard checked numeric ports but omitted the string-port overload and did not exercise redirect follow-up sockets. This left a possible external destination unverified.

Resolved 2026-10-16: normalized socket arguments validate both port forms, and actual process controls reject external fetch, HTTP, numeric/string socket calls and a loopback HTTP redirect to an external destination. A real loopback request still succeeds. This is a process-level Node guard, not an OS network sandbox for arbitrary native child processes.

## D103: temporary-source controls could overlap cache builds

Found 2026-10-16 in slice 01.1 review. The initial foundation aggregate scheduled negative-source controls and cache controls together; library compilation also retained stale emitted files. Concurrent temporary mutations could invalidate cache evidence or leave obsolete outputs. Earlier passing isolated controls did not prove this scheduling safe.

Resolved 2026-10-16: the aggregate runs validation, rejection controls and cache controls sequentially; library builds clear only their approved workspace output before compilation. Negative coverage uses separate private report directories, and cache controls restore both source and valid build output. The complete sequential aggregate passes, including cold/warm/restoration and shared source/configuration invalidation controls.

## D097: keep-alive observation consumed migration test capacity

Found 2026-10-16 during the developer-requested capacity review. Although the original validation project remained healthy, the isolated self-ping experiment occupied the only spare free project slot. That prevented creation of separate disposable projects required for provisioning tests. Describing the observation as independent background work understated this hosted-resource conflict.

Resolved by developer-directed deferral until migration implementation is complete. Guarded deletion of the exact experiment returned HTTP 200, the complete organization listing passed the absence guard, and an independent account audit verified the experiment absent, the original project ACTIVE_HEALTHY, and only one active project. Cleanup completed at 2026-10-16 13:30:04.306210 UTC. The short self arm is not a completed observation; the desktop arm never started. Both tests remain required post-migration evidence under 14.5, with no automatic restart.

## D096: checkpoint made elapsed observation a foundation blocker

Found 2026-10-16 during migration scheduling review. The initial 00.5 checkpoint directed waiting until the self-ping deadline before further work, even though phase 01 explicitly depends on the initial harness/platform decisions and phase 00 allows hosted observations to continue into subsequent work. The free-project slot limits simultaneous hosted experiments; it does not prevent local workspace, contracts or quality-gate implementation.

Resolved the same day: the checkpoint and execution status identify 01.1 as the next implementation task, retaining 00.5/X15 as pending. Both experiments still require real elapsed evidence, and no phase/product gate was changed to Passed. No project, schedule, credential, source code or observation data was changed.

## D095: historical image announcement overstated current Ollama capability

Found 2026-10-16 during slice 00.5 contract review. The initial uncommitted provider contract described experimental macOS image generation using the January announcement, but omitted its later removal. Read-only reference reconciliation prompted a fresh primary-source check. The official August 4 release 0.32.6 explicitly removed the experiment; the current 0.40.5 release does not establish restored support.

Resolved the same day: the contract keeps Ollama image generation unavailable, cites the removal notice, and refuses to infer usable output from a model flag. No inference request or product adapter had been implemented, and no paid usage occurred. This corrects the feasibility claim without asserting that the current runtime was tested.

## D094: loopback permission fixture targeted the wrong browser context

Found 2026-10-16 during slice 00.5. The first Chrome 155.0.8059.84 loopback run failed three of four scenarios: granted requests and permission-change recovery were blocked before reaching the socket, and the CORS denial case could not establish that CORS was the boundary. A diagnostic replay reproduced permission-denied messages. CDP `Browser.setPermission` had omitted the isolated browser context identifier and affected the default context. The corrected fixture obtains the current target's context ID, refuses an absent ID and uses the current `loopback-network` permission. All four unchanged semantic scenarios pass, including zero requests under denial and real socket delivery followed by CORS rejection. The final retry reuses the page and verifies its time origin is unchanged. The first aggregate gate then caught the optional context-ID TypeScript boundary; the explicit presence guard resolves it. No browser security check or assertion was disabled. This resolves fixture setup only, not public HTTPS or other-browser compatibility. See [00.5 evidence](../plans/migration/evidence/00.5-external-capabilities.md).

## D092: archive readiness did not include readback of stored ciphertext

Found 2026-10-16 while investigating D090. The browser fixture checks write return counts and file size, then offers the archive without validating the bytes read back from OPFS. The iPad's unexpectedly ready archive under real pressure therefore cannot distinguish valid completion after system space reclamation from an incomplete write that retained the expected file length. This is a verification gap; no corruption in that device run is established.

The fixture now streams each exact ZIP entry back through the existing library's CRC validation after closing/flushing the writer and before publishing `ready`. A dedicated negative control changes an actual ciphertext byte in OPFS; the browser must refuse the download, clear staging/marker, and allow an intact retry. No second archive copy or whole-file buffer is introduced. All eleven desktop browser cases pass, including actual corrupted-ciphertext refusal, empty staging and an intact retry. A follow-up control proves the explicit CRC-mismatch classification. Five TypeScript configurations and the signed all-scenario package build pass. Current-source physical regressions await cloud reauthentication; no device corruption is inferred.

Resolved 2026-10-16: the real OPFS corruption/refusal/cleanup/retry control passes, all eleven desktop browser cases pass, and the final current-source Android six-case suite and both three-case Apple suites pass. Each saved near-1 GB Apple archive independently matches its native SHA-256 and passes ZIP CRC/age-header checks on a disposable cloud host. All cloud resources are independently absent. The readback gate is verified before Save; no claim is made about corruption in the earlier pressure-time archive. D090 separately retains that original uncertainty.

## D087: final public iPhone pressure replay does not confirm native release

Found 2026-10-16 UTC on the physical iPhone SE/iOS 26.3 public-harness regression. The native case fails in 525.914 seconds at the `Storage released` wait. Both JUnit receipts retain the same release assertion failure. The available small artifacts do not establish which earlier assertions completed or why release was not observed. A provider-listed Safari diagnostic file is also present; no causal conclusion follows from its name alone. The controller exits one and the cloud test bucket is independently absent. Native owned-directory cleanup is not proven for this failed case. The earlier complete private iPhone pressure pass remains historical evidence.

The collector omitted the 68,876,516-byte system log under its former 20 MiB fetch limit (D088). The next exact-package replay changes collection only, retaining a bounded generation-pinned diagnostic tail. No native assertion, deadline, allocation target or cleanup requirement is weakened. The exact-package replay reproduces the release failure in 383.822 seconds and independently cleans its bucket. Its retained tail shows the app still at `Storage reserved` with the original reservation receipt: 24,826,753,024 allocated bytes and 733,347,840 free bytes. The release handler synchronously changes that status before queuing any filesystem work, so this observed state indicates that the reported native tap did not enter the handler.

The corrected fixture adds actual UIKit Reserve/Release click counters and requires foreground state and observed handler delivery, with the same single bounded center-tap fallback already used for Safari. Native release, exact directory absence, capacity recovery and the 128 MiB retry remain mandatory. The following replays establish the current result.

The first acknowledgment-enabled replay passes on iPad in 312.481 seconds, with actual release and retry. The iPhone case fails in 500.756 seconds at the helper’s immediate `button.hittable` assertion; the specific action is not identified by that assertion and the bounded final system-log segment contains no corresponding XCTest context. Both buckets are independently absent. The next correction waits up to 20 seconds for the same control to exist and be hittable, and includes the action counter and application hierarchy directly in JUnit assertion messages. No release or recovery proof is inferred from this failed case.

The readiness-enabled replay passes native release in its failure cleanup, but fails the separate browser pressure precondition under D090. Full retry remains pending. Review of [Apple's hittability contract](https://developer.apple.com/documentation/xcuiautomation/xcuielement/ishittable) also establishes that an offscreen control can be tapped through automatic scrolling even while `hittable` is false. The helper now waits for existence/enabled state, lets the native tap bring the control into view, and still requires observed handler acknowledgment. A missing acknowledgment allows one center tap only after actual hittability is established. This corrects the fixture precondition without attributing the earlier sparse failure to scrolling.

Resolved in the native input/release/retry scope on 2026-10-16: the complete public iPhone case passes in 504.260 seconds with actual handler acknowledgment, browser refusal, empty staging, native release, owned-directory absence, recovered capacity and a 128 MiB retry. Both JUnit receipts have zero failures and skips; the exact bucket is independently absent. Package SHA-256: `680587bd437e83855a4632d0ecdb430a4278ce87a784865a1443bcce09574292`. The separate iPad pressure failure remains D090, and later readback changes require their own regressions. No historical failed run is converted into a pass.

## D089: failed artifact listing can discard a finished device run's diagnostics

Found 2026-10-16 during final slice 00.4 review. The public Safari controller marks artifact collection pending only after its first object listing succeeds. A listing transport or JSON failure after terminal test observation can therefore reach guarded bucket deletion without retaining the uncollected diagnostics. Set and persist the collection requirement before that listing and prove the failure path through the controller and cleanup boundaries. No observed device evidence loss is attributed to this candidate.

Resolved 2026-10-16: persist `artifactCollectionPending` before listing any terminal-run artifacts. A new controller-boundary failure control injects a listing failure, verifies the persisted pending flag, invokes cleanup, and rejects any bucket deletion or absence claim. All fifteen offline cloud controls and the explicit uncached native host controls pass in 2.382 seconds. Existing actual device runs use the preceding collector revision; the change affects only a failure path and does not alter native tests.

## D088: device-log size limit omits the failure hierarchy

Found 2026-10-16 UTC while examining D087. The results listing contains a 68,876,516-byte system log, but the public collector skips logs above 20 MiB and deletes the completed non-archive bucket. JUnit preserves the failure, but the release hierarchy cannot be recovered after deletion.

The collector now retains the final 8 MiB of large logs with an authenticated, redirect-refusing, generation-pinned byte-range request. It validates Content-Range and byte count. Archive-preservation state is recorded before fetching diagnostics, and an incomplete required collection retains the exact private bucket for follow-up. Fourteen offline cloud-boundary controls pass, including diagnostic-failure retention, the bounded range, missing credentials, and malformed/truncated/oversized response refusal. A live generation-pinned range read retrieves 5,669,301 exact package bytes and matches the submission SHA-256, then removes that local control copy. Actual large-log tail collection remains pending in the exact-package replay.

Resolution verified 2026-10-16 UTC. The exact-package iPhone replay retrieves and retains an 8,388,608-byte final log segment by exact generation. Content-Range and size checks pass; SHA-256 is `04ff484a5d074e1e87d25c5b48c7756e9af2a0780a7c2c9bb28881a5b49fc0dc`. The retained hierarchy establishes the release-delivery finding under D087. Diagnostic collection completes, and independent bucket cleanup passes. All fourteen offline boundary controls and the live range transport control also pass.

## D085: verifier completion overwrites a concurrent cleanup receipt

Found 2026-10-16 UTC during repair of the failed upload-cleanup controller. Independent archive verification and the corrective upload-session cleanup write the same private ledger. The verifier retains its initial in-memory ledger and later replaces the newer upload-status field when adding its integrity proof. No resource ownership field or integrity assertion is lost, but the cleanup evidence must be re-observed.

The public verifier now reloads the current ledger before adding its proof, and the workflow runs controller completion, verifier completion, and final bucket cleanup sequentially. A fresh observation of both finalized sessions is required after verifier completion. This is an orchestration receipt defect; it does not invalidate the saved archive bytes. Regression remains pending.

Resolution verified 2026-10-16 UTC. The fresh corrected iPhone workflow completes controller, verifier and resource cleanup sequentially. The independent integrity proof is added while both finalized-upload status receipts remain present as `[200, 200]`. All five verifier VM/network resource kinds are independently absent. No concurrent writer is used for this regression.

## D082: completed cloud upload sessions return object metadata during cleanup

Found 2026-10-16 UTC after the public iPad archive scenario and explicit private export pass. Both objects exist, but the cloud controller rejects HTTP 200 from upload-session DELETE because it expects only incomplete-session cancellation statuses. The complete controller exits one and deliberately retains the bucket. Read-only/status diagnostics show both DELETE and zero-byte status PUT returning HTTP 200 with the finalized object metadata. An initial correction also exposes an API mapping difference: the JSON API returns object size as a decimal string while the CLI listing returns an integer.

The corrected cleanup accepts a finalized response only when bucket, object name, generation, and normalized size match the independently listed exact object. Other statuses/identity changes still refuse deletion. This corrected cleanup step passes against both completed sessions; full controller regression and local refusal controls remain pending. The original controller failure is preserved.

Resolution verified 2026-10-16 UTC. Ten offline cloud-boundary controls pass, including finalized-response size normalization and rejection of altered bucket/name/generation/size. The fresh public iPhone archive controller passes with outer exit zero, a 193.637-second complete native scenario, both exported artifacts and two finalized-session HTTP 200 receipts matching the independently listed objects. The archive remains intentionally private until its separate verifier and final bucket cleanup complete.

## D084: iPad archive preparation succeeds at the first physical-pressure target

Found 2026-10-16 UTC on the public iPad 10/iPadOS 16.6 pressure replay. The fixture reserves 43,423,592,448 physical bytes and observes 734,138,368 free bytes, down from 44,170,444,800. After exact-origin quota approval, Safari nevertheless reaches `ready` with a 1,000,244,893-byte archive and a Save link. The test correctly fails its required refusal assertion in 408.755 seconds. This is not a verified saved/downloaded archive under pressure. Native release reports 44,147,503,104 free bytes and an absent owned directory; the bucket is independently absent.

The reason preparation succeeds despite the earlier free-space measurement is unproven. The next disposable iPad run targets 192 MiB remaining space, retaining physical-block measurements, the original strict refusal/cleanup/retry assertions, and the bounded native reservation. The iPhone target remains 700 MiB. No browser quota override or manufactured storage exception is used.

Resolution verified 2026-10-16 UTC. The tighter real-space replay passes in 490.240 seconds. Native allocation reserves 42,161,618,944 physical bytes and measures 206,893,056 free bytes, down from 42,370,011,136. Browser refusal, no Save link, zero staging/marker, native release and 128 MiB retry all pass. Release measures 42,827,771,904 free bytes and an absent owned directory. The bucket is independently absent. The earlier 700 MiB behavior remains recorded; no claim is made about its unproved filesystem cause.

## D081: iPad storage-pressure test leaves the origin quota prompt unanswered

Found 2026-10-16 UTC on physical iPad 10/iPadOS 16.6. Native block reservation satisfies its measured pressure preconditions, but the browser reaches 939,524,096 plaintext bytes and displays `Increase Storage Size?`. The pressure test does not handle the prompt and waits for a storage error until the archive deadline reports `timed-out`. The full case fails in 411.733 seconds. Native release assertions complete, and the results bucket is independently absent. This does not establish browser behavior after quota approval.

The next test validates the exact loopback origin before approving a bounded number of expansion prompts, using the already-proven full-download behavior. It also logs the successful reservation/release receipts from the test runner because the legacy collector omits application documents. The next replay successfully validates and approves the origin prompt, then reaches ready instead of refusing under the initial pressure target (D084). The prompt-handling correction is exercised, but the complete low-storage gate remains pending; refusal, no Save link, empty staging, released space, and a successful 128 MiB retry are unchanged requirements.

Resolution verified 2026-10-16 UTC. The public physical iPad pressure case now passes in 490.240 seconds with exact-origin quota approval and a tighter native space target. It verifies browser refusal, no Save link, empty staging/marker, guarded release and a 128 MiB retry. The test bucket is independently absent. This completes the prompt-handling regression without substituting a browser quota override.

## D078: legacy iPad test artifacts omit the saved archive

Found 2026-10-16 UTC after the physical iPad 10/iPadOS 16.6 download/import/cleanup scenario passes. The service reports success and the app records a 1,000,244,893-byte ZIP signature/SHA-256 readback, but the complete results listing contains neither the requested saved archive nor its receipt. The submitted matrix confirms the intended app bundle and `/Documents` pull path. The temporary bucket is independently removed. The passing UI scenario does not establish independent ZIP CRC verification.

A second complete iPad UI run passes, using a dedicated export child directory, but its artifact listing again omits the archive and receipt. The bucket is independently absent. Effective-package inspection then finds `UIFileSharingEnabled` missing even though its generated-plist build setting is `YES`; `LSSupportsOpeningDocumentsInPlace` is present. The next build supplies an explicit plist fragment and refuses to package unless both effective Boolean values are true. A subsequent full replay passes in 47.015 seconds with both effective flags verified, but the collector still exports neither file. Its bucket is independently absent. The flags do not resolve the collection failure. The precise service cause remains unproven. An explicit upload-only handoff to the isolated private test bucket is being tested; independent cloud integrity verification remains pending.

Resolution verified 2026-10-16 UTC. The explicit upload-only handoff preserves the original real Safari save and exact Files import, then exports both synthetic objects to the isolated private bucket. The public physical iPad scenario passes in 176.672 seconds. Independent cloud verification passes SHA-256, exact members, ZIP CRCs and age headers for 1,000,244,893 bytes. VM/network resources and the source bucket are independently absent. The legacy collector cause remains unknown; the verified explicit handoff resolves this harness dependency without changing the mobile product path.

## D086: optimized Python could disable assertion-based verifier guards

Found during source review on 2026-10-16 UTC. The promoted independent verifier and final bucket-cleanup helpers use assertions for test-resource identity and integrity gates. Running Python with optimization could remove those checks. No cloud mutation was executed with optimization.

Resolved in the same review: the three verifier/cleanup entry points and the host assertion controls now refuse optimized Python before importing effectful modules or accessing resources/credentials. All four `python3 -O` negative controls fail with that explicit reason. The public main cloud controller and signed builder already use explicit exceptions for their ownership/configuration checks.

## D083: a browser diagnostic test changes the URL hash without a new page load

Found 2026-10-16 UTC while extending the real Chromium cancellation/retry regression to check native-test filename correlation. The suite first loads the page without a hash, then changes only the hash; this is same-document navigation, so the initialization-time correlation deliberately remains unset and the expected unique filename assertion fails. The physical test opens a fresh ephemeral origin with its hash already present. The regression now loads a blank page before the correlated fixture URL. The corrected real Chromium regression passes in 5.1 seconds, including initial hash correlation, observed click counts, cancellation cleanup, 128 MiB retry, unique filename, and final empty staging. No product behavior changes for this test setup correction.

Resolved 2026-10-16 UTC.

## D080: the storage-pressure test excludes Safari’s observed invalidated-handle error

Found 2026-10-16 UTC on the physical iPhone SE/iOS 26.3. The native fixture reserves 39,445,667,840 real bytes and observes 737,349,632 bytes free. Safari’s archive stops after 629,145,600 plaintext bytes with `archive-failed` and `InvalidStateError`. The test waits for only `insufficient-storage` or `storage-write-failed`, so it fails before inspecting staging or retrying. Guarded native release succeeds, and the bucket is independently absent.

Preserve the truthful browser error classification. Extend the test to recognize this observed invalidated-handle failure only after measured physical pressure and positive streaming progress. No download, zero staging/absent marker, released native space, and a successful 128 MiB retry remain required. The complete replay remains pending.

Resolution verified 2026-10-16 UTC. The corrected complete physical iPhone scenario passes in 522.253 seconds, including measured real allocation, browser refusal, no Save link, zero staging/absent marker, native release, and successful 128 MiB retry. Both JUnit receipts report one test, zero failures, and zero skips. The original browser error is not reclassified. Independent bucket cleanup passes.

## D075: physical iPhone storage reservation fails before the browser pressure test

Found 2026-10-16 UTC on the physical iPhone SE/iOS 26.3. The opt-in test fixture’s single all-or-none `F_PREALLOCATE` reservation returns `ENOSPC` (28). The native test fails waiting for its reservation receipt, before any browser storage-pressure assertion runs. The helper attempts to remove its owned allocation on failure, but the first run lacks a separate post-failure space/absence receipt. Its cloud session is terminal and its temporary bucket is independently absent.

The smaller-allocation replay remains in `Reserving storage` when the original 60-second native wait expires, so it also fails before browser pressure assertions. Its terminal bucket is independently absent. The next helper records progress, bounds reservation work to seven minutes, and supports cancellation followed by guarded release on test failure. Local 16 MiB ownership, allocation/release, and cancellation-cleanup controls pass. The native wait is bounded at eight minutes within a 15-minute device test. A failed reservation must not count as passing browser pressure behavior. Physical replay remains pending.

Resolution verified 2026-10-16 UTC. The complete physical iPhone SE/iOS 26.3 pressure scenario now passes in 522.253 seconds. Bounded incremental allocation reserves 41,581,928,448 physical bytes, reducing available space from 42,494,218,240 to 733,794,304 bytes. Browser refusal, zero staging/absent marker, guarded native release, and a successful 128 MiB retry all pass. Release observes 42,368,581,632 available bytes and an absent owned directory. Independent bucket cleanup passes. This resolves the reservation fixture for this device; iPad pressure remains separately pending.

## D076: the iPhone cancellation fixture assumes an unavailable confirmation control

Found 2026-10-16 UTC on the physical iPhone SE/iOS 26.3. The test cancels an actively streaming archive and verifies no save link, staging entries, or marker. It then prepares a full archive and observes Safari’s Download confirmation, but fails because the assumed native `Cancel` button does not exist. The full cancellation scenario fails before an actual download cancellation is established. Its session is terminal and bucket independently absent.

The next diagnostic records the real native download controls and attempts cancellation through the actual Downloads interface. Generation cancellation is established; completed-download cancellation and its Files/staging assertions remain pending.

Resolution 2026-10-16: native hierarchy inspection identifies `Close` on the save prompt and a `Downloads` menu cell under Page Menu. The later download is already complete (`complete=true`, progress 1) by the time those controls are opened, so expecting a transfer-cancel button at that point is invalid. The corrected physical iPhone case passes in 49.55 seconds: it cancels active generation and verifies empty staging, prepares a new near-1 GB archive, closes the native save prompt, verifies no uniquely named Files artifact, returns to Safari, and removes staging with an absent marker. Its bucket is independently absent. This establishes the two available user cancellation points; cancellation during the final native file copy is not claimed as verified. Earlier failed complete cases remain recorded.

## D074: the iPad archive test does not answer Safari’s storage-expansion prompt

Found 2026-10-16 UTC on the physical iPad 10/iPadOS 16.6. The exact-run near-1 GB download scenario delivered its preparation click, but the fixture's 120-second archive deadline fired after 939,524,096 plaintext bytes of progress. The final browser diagnostic reported `timed-out` with no storage error, and no download was exported. The full test failed; the exact temporary bucket was independently confirmed absent.

An initial diagnosis increased the fixture deadline to 180 seconds. That replay failed at the same byte count. Full native hierarchy inspection then identified an unanswered `Increase Storage Size?` alert requesting up to 1.1 GB for the exact loopback fixture origin. The apparent throughput explanation was incorrect. Restore the original 120-second archive bound and handle only this identified native prompt, validating its origin before allowing it. The complete physical replay remains pending; both failed-run buckets are independently absent.

Resolution 2026-10-16: with the original 120-second archive bound restored, the native harness recognizes the storage-expansion alert, validates its exact synthetic loopback origin, and chooses Allow. The complete iPad scenario passes preparation, uniquely named Files import, browser return/removal, and zero staging entries/marker. Independent integrity verification is separately pending under D078 because the legacy artifact collector omitted the saved file. Both earlier timeout failures remain recorded.

## D077: archive retry retains the preceding cancellation error in diagnostics

Found 2026-10-16 UTC in the physical iPhone cancellation diagnostic. After a canceled generation, the next near-1 GB generation reaches `ready` but still exposes the previous `AbortError` in its diagnostic attribute. The new run resets progress and state but not error metadata. Clear the old error at the start of each new archive and extend the real browser cancellation test through a successful retry and cleanup. Resolution 2026-10-16: the effectful archive start boundary now removes the prior error attribute. The real Chromium test cancels a streaming archive, verifies partial-file cleanup, prepares a fresh 128 MiB archive, verifies `ready` without stale error metadata, and removes the retained fixture. The targeted test passes in 5.1 seconds; the Vite build also passes. This fixes fixture diagnostics without changing encryption, file sizes, or cleanup rules.

## D073: Safari Files selector does not bind the import to a unique run filename

Found 2026-10-16 UTC during review of the private Apple harness. The browser saves a fixed synthetic filename, and the document-picker query accepts any label with that prefix. The cloud service supplies disposable test devices, but the selector itself cannot reject a similarly named retained download. No wrong-file import was observed. Current size/SHA-256/ZIP evidence identifies the selected artifact; it does not independently correlate its filename with a unique browser run.

The next download fixture must assign a unique run filename, select that exact expected filename through Files, and enforce the same identity in the native import boundary. Retain the earlier evidence with this limitation until the corrected complete scenario is verified.

Resolution 2026-10-16: the corrected physical iPhone test assigns a per-run UUID filename, selects that filename through Files, and rejects any different filename in the native import boundary. The complete near-1 GB scenario passes, including cleanup after returning from Files and zero remaining staging entries/marker. The 1,000,244,893-byte saved archive independently passes cloud SHA-256, ZIP CRC, exact member-list, and age-header checks. The verifier VM and associated resources and the source bucket are independently confirmed absent. Earlier non-unique-selector evidence retains its stated limitation.

## D072: iPadOS 16.6 archive preparation never reaches ready

Found 2026-10-16 UTC using the legacy physical iPad 10 service. The exact signed package that passed 128 MiB Safari preparation/removal on iOS 26.3 runs on iPadOS 16.6, opens the fixture, and activates preparation, but the Save synthetic archive link does not appear within 135 seconds. The single executed test fails. The initial collection rule retrieved JUnit but omitted this service's differently named syslog and build logs before its bucket was deleted. The underlying browser error is therefore unavailable from this run. The terminal matrix and independent bucket absence are retained; no iPad archive pass is claimed.

The private collector now recognizes the legacy syslog/build-log names. The diagnostic replay confirms `directory=function`, `locks=function`, and `estimate=undefined`, followed by `archive-failed`, TypeError, and zero written bytes. The Worker called the missing API before beginning its archive. The terminal failure and independent bucket cleanup are preserved. [Safari 17 release notes](https://developer.apple.com/documentation/safari-release-notes/safari-17-release-notes) identify when estimate support was added. The correction distinguishes an unavailable advisory estimate from an invalid/insufficient returned estimate, keeps the size bound and actual write/size checks, and does not invent capacity. All 174 unit cases pass, including the new policy cases, with seven pure files at 100% across all four metrics. The root integration/native coverage checks and browser build pass. Physical regression remains pending. iPadOS 16.6 is older-device feasibility evidence only and cannot establish current-version coverage.

Resolved for the 128 MiB preparation path on 2026-10-16 UTC: the corrected built Worker runs on the physical iPad 10/iPadOS 16.6, prepares the archive, removes it, and independently enumerates zero staging entries with an absent local marker. The terminal matrix succeeds; its one executed JUnit case has no failures/errors/skips. The exact result bucket is removed and independently confirmed absent. The root gate also passes 174 unit cases with all seven pure files at 100% across four metrics, fresh native coverage controls, and 14 integration cases. Near-1 GB iPad download, cancellation, pressure, and current-version coverage remain separate pending requirements.

## D069: physical iPhone archive harness refuses local-server startup

Found 2026-10-16 UTC in the first Google physical-iPhone archive experiment. The signed test package installs and its test starts, but the local fixture server returns false before Safari navigation. The test fails at its server-start assertion; no archive behavior is exercised. The terminal failure and both JUnit receipts are retained privately, and the exact owned bucket is removed with independent complete-list confirmation. The original start path lacked enough diagnostics to distinguish missing assets from a socket/bind failure.

The private experiment now normalizes bundle asset paths, records safe startup stages, and passes local loopback controls for the HTML asset, JavaScript MIME, rejected traversal, and rejected methods. The physical replay also fails before Safari navigation and records zero loaded assets. Both failed-run buckets are independently absent. The original absolute-path slicing is replaced with the directory enumerator's relative names; a new physical replay remains pending. This is test-harness evidence, not a product Safari failure or a passed mobile gate.

Resolved for the fixture on 2026-10-16 UTC: the next physical iPhone run loads all four bundled assets and passes Safari navigation, 128 MiB OPFS archive preparation, and removal. Relative enumeration removes the dependency on matching absolute bundle paths. Both JUnit receipts contain one executed case with zero failures/errors/skips, and complete bucket listing independently confirms cleanup. The exact path alias that defeated the original mapping was not captured.

## D070: loopback fixture closes a partial JavaScript response

Found 2026-10-16 UTC while strengthening the private iOS harness controls. A local request receives 376,312 bytes of a 396,340-byte asset before the connection closes. Accepted sockets inherit nonblocking behavior on this platform; the send loop treats temporary backpressure as a terminal failure. The original small HTML check did not detect this. The fixture now explicitly makes each accepted socket blocking with bounded send/receive timeouts. Byte-for-byte concurrent asset controls and physical replay are required before resolution.

Resolved for the fixture on 2026-10-16 UTC: the HTML response and twelve concurrent JavaScript responses match the source bytes exactly, including both large Worker bundles. Invalid method and traversal controls still fail closed. The next physical Safari run loads the fixture and completes its 128 MiB archive preparation/removal test; its bucket is independently absent.

## D067: small-change incremental fixture fails its total-size gate intermittently

Found 2026-10-16 UTC during the second Windows 00.4 cloud workflow. Package inspection, native unit tests, Clippy, and interactive lifecycle passed. The corrected physical recovery task reached incremental verification but failed an assertion; its first diagnostic omitted the already-computed backup sizes and assertion stage. The same source had passed a direct recovery execution on that VM. The one-row content change is deterministic; the remaining bound asserts an incremental under 5% of the full backup. Insert-triggered autovacuum can dirty the initial heap during this slower scenario, but the failed run did not preserve maintenance counters, so that cause remains an inference.

The fixture now finishes ordinary VACUUM FREEZE/ANALYZE before its full-backup baseline, preserves maintenance counters and size measurements, and gives the efficiency assertion its own stage. Autovacuum, durability, corruption checks, and the 5% fixture bound remain enabled. A targeted cloud mode repeats three independent recovery scenarios with external networking blocked, without recompiling the unchanged application. Linux x64 passed all three. Windows passed its first scenario at 20,278,096 incremental bytes out of 601,740,006 full bytes (3.370%), then failed the second at 37,055,312 incremental bytes (6.158%) with the same full size. The third did not run. Both Windows scenarios recorded unchanged manual-vacuum/autovacuum/auto-analyze counts of 1/0/0 before and after the incremental. The baseline-only correction therefore did not resolve this defect. The exact 16,777,216-byte difference suggests one additional WAL segment; direct file breakdown remains pending.

The phase 05 plan explicitly requires an under-5% fixture check. At the time of the diagnostic, a developer decision was pending on whether this measured non-WAL backup efficiency with total/WAL sizes reported separately, or retained the total-size bound with a larger representative fixture. That diagnostic retained the original total-size assertion. Added diagnostics separate WAL/non-WAL bytes and defer that assertion until after all correctness checks, preserving restore evidence while still failing the run when the bound is exceeded. The subsequent cloud diagnostic passed all three scenarios in 121,466, 114,758, and 125,435 ms. Each measured 3.370% total size and 0.598479% non-WAL size, with one 16 MiB WAL segment in each backup and all correctness checks passing. It did not reproduce the earlier extra 16 MiB, so that cause remains inferred and this defect remains open. The diagnostic verifies measurement and correctness evidence; repeatability of the unchanged intermittent gate remains unresolved. Its controller exited zero and all five resource kinds were independently confirmed absent. The third full Windows replay was canceled before application compilation; its exit 130 is not passing evidence. All three earlier targeted/canceled hosts and their disks/networks were independently confirmed absent. The developer subsequently approved the non-WAL under-5% definition, with all metadata counted, every required WAL file retained and verified, and both ratios reported. The fixture now applies that definition after all correctness checks. Fresh Linux repetitions and independent cleanup pass; the complete Windows workflow subsequently returned an identity-validated interactive result with status passed and exit zero, but its separate detailed-log transfer failed under D068. All five resource kinds were independently confirmed absent. The three per-scenario measurements could not be retrieved, so this defect remains open until complete evidence is collected. No general incremental-size guarantee is inferred from this controlled fixture.

Resolved for the approved fixture metric on 2026-10-16 UTC: the fresh complete Windows workflow passes package inspection, two native unit cases, Clippy, the interactive packaged lifecycle, and three complete physical-recovery scenarios. Each reports 584,962,790 full and 3,500,880 incremental non-WAL bytes (0.598479%), with every restore/refusal assertion passing. The first scenario retains 16 MiB WAL per backup; the second and third retain 32 MiB per backup. This directly observes WAL growth in the new run while preserving all required files. It does not retrospectively prove the original sparse failure's cause. The controller exits zero, detailed logs are collected, and complete provider listings independently confirm all five resource kinds absent. The historical total-size failures remain above; no general incremental-size guarantee is implied.

## D068: Windows log transfer fails after the interactive workload reports success

Found 2026-10-16 UTC during the complete approved-metric Windows replay. The saved interactive result reports passed with exit zero and passes the unchanged run/source/instance identity guard. The immediately following IAP log transfer fails with destination-read error 4010 and SSH exit 255. Its output is empty, so the three recovery measurements and detailed package/native logs are unavailable. The outer workflow fails; its owned VM, disk, firewall rule, subnet, and network are subsequently removed and independently confirmed absent. This is partial workload evidence, not a passing complete workflow. The cause of the connection interruption is unproved.

The controller now preserves the observed desktop result before collecting logs and allows at most three transfer attempts, separated by 15 seconds. Exhausted attempts still fail the workflow; the unchanged identity/status guard remains required. Four controls exercise immediate success, recovery after one or two interruptions, and rejection after three failures against the actual loop. Python syntax passes. Complete cloud regression and detailed evidence collection remain pending.

Resolved for bounded evidence collection on 2026-10-16 UTC: the fresh complete workflow exits zero, preserves and validates the desktop result, collects detailed logs on its first transfer attempt, and supplies all three complete recovery receipts. Independent complete listings confirm owned resources absent. The four interruption controls verify the retry bound; the live replay does not reproduce or explain the historical IAP interruption. Exhaustion remains a failure.

## D060: terminating the archive Worker leaves its OPFS file locked

Found 2026-10-15 during the first streamed archive cancellation test. Worker termination was followed by twenty failed removal attempts; the fixture reported cleanup-failed and retained a partial file. Cancellation could not be counted as successful cleanup.

Resolved for explicit cancellation on 2026-10-15: generation yields periodically to accept an abort message, aborts the ZIP stream, closes its synchronous access handle, and then acknowledges cancellation. The parent removes the owned directory only after acknowledgment. The final persistent-profile test confirms that partial directory is absent. A subsequent page-reload test also confirms next-load cleanup of interrupted staging. Browser/process crash and actual mobile suspension remain unproved scenarios.

## D061: browser quota failure produces partial or inconsistent writes

Found 2026-10-15 with a real Chromium quota override. The initial write returned fewer bytes than requested and caused a generic failure. Retrying partial writes then reached a final file-size mismatch. Storage estimates and write return values alone did not establish a complete archive.

Resolved for the fixture on 2026-10-15: writes handle partial progress, reject zero progress, and compare actual file size with the acknowledged offset after each write. The parent independently checks final size before offering a download. The final quota test observes a specific storage failure, no download, and usable controls. Physical low-storage mobile behavior remains pending.

## D062: test cleanup treats a canceled browser download as a saved artifact

Found 2026-10-15 when both browser download cancellation assertions passed but a following deletion call rejected with the canceled outcome. That harness error prevented the test from reaching OPFS removal.

Resolved 2026-10-15: a canceled download has no successful artifact to delete through that API. The fixture checks its canceled outcome, removes the retained OPFS file, and relies on guaranteed browser-context/profile teardown for download temporary data. All nine cases pass, including both archive sizes and actual browser cancellation.

## D058: browser feasibility test loses its state during dependency discovery

Found 2026-10-15 during slice 00.4. The first Chromium derivation test reached the starting state, then Vite's development dependency discovery caused navigation and reset it to idle. Four following tests passed against the warmed server, so a warm retry would hide the cold-start harness defect.

Resolved 2026-10-15: the browser suite builds the fixture and tests static preview output. The final five-case built suite passes without a development reload. The ordinary development command remains available for manual inspection.

## D059: optimized browser build removes the allocation-failure control

Found 2026-10-15 during the first built recovery fixture test. A deliberately impossible `ArrayBuffer` allocation had an unused result and was removed by optimization, causing the generic derivation-failure outcome instead of an actual allocation refusal. The development run had passed this case.

Resolved 2026-10-15: the fixture consumes the allocated buffer's size on the unexpected-success path, preserving the allocation in built output. The built Chromium suite now observes the allocation-refused outcome and a successful subsequent derivation. This proves the failure boundary, not physical device out-of-memory behavior.

## D001: workspace test runner assumed hoisted dependencies

Found during slice 00.1 verification on 2026-10-14. Unit and integration commands tried a root-relative Vitest entry point that did not exist under Bun's installed workspace layout, so no tests ran.

Fixed by invoking the workspace-resolved Vitest executable, which retains its supported Node runtime. Frozen-lockfile install, 21 unit cases, and 4 real database integration cases subsequently passed.

## D002: tmpfs container inspection rejected the owned target

Found during slice 00.1 verification on 2026-10-14. The initial guard expected `--tmpfs` to appear as a Docker `Mounts` entry; Docker reports it under `HostConfig.Tmpfs`. Setup and cleanup refused the newly created disposable container, leaving it running. No existing application data was targeted.

Fixed by checking the exact `HostConfig.Tmpfs` configuration and an empty `Mounts` list. The failed-probe target was independently identified and removed through the corrected guard. Unit rejection cases and the real integration suite passed, and no owned test containers remained.

## D003: native database compilation lost the deployment target

Found 2026-10-14 in 00.2. Setting the macOS 13 deployment target only for configuration produced binaries with a 15.5 floor. The preparation script now exports it through compilation, with an explicit compiler flag. All 38 resulting Mach-O files pass the 13.0 load-command check. Actual macOS 13 execution remains pending.

## D004: native resource packaging assumed the wrong module layout

Found 2026-10-14 in 00.2. The first packaging script looked for `.so` files and then root-level `.dylib` modules, but the configured build placed its macOS modules in a nested library directory. The script now obtains the module directory through `pg_config`, preserves its relative layout, and patches library references. A fresh script run and the packaged native scenario passed.

## D005: native test path traversed an OS symlink alias

Found 2026-10-14 in 00.2. Launching the copied bundle through the temporary-directory alias caused Tauri resource discovery to fail with an unknown-path error. The test now canonicalizes the newly created directory. Tauri's symlink protections remain enabled; the accented/space-path native scenario passes.

A subsequently reported macOS crash alert was checked against the local diagnostics. The only two probe reports match the earlier setup aborts at 18:16 and 18:17 UTC. An uncached packaged scenario rerun at 18:42 UTC passed write, shutdown, relaunch, and persisted read in 2.97 seconds. The subsequent check found no additional crash report and no running probe process. Raw diagnostics remain outside the repository.

## D006: native harness clicked before frontend readiness

Found 2026-10-14 in 00.2. A WebDriver session could exist before the fixture DOM and event handlers were ready, causing missing-element errors or leaving the output at its initial value after a click. An implicit timeout did not reliably synchronize this. The fixture now sets a ready marker after registration and the harness explicitly polls it with a bound. The full write/shutdown/relaunch/read scenario passed after the correction.

## D007: static-check failure canceled database teardown

Found 2026-10-14 in 00.2. Running lint and integration in the same fail-fast task group allowed a native-test lint error to terminate the database worker before cleanup, leaving one tmpfs container. It was identified and removed through the guard. Verification now finishes static/unit checks before starting integration; integration uses `--continue=always`. Subsequent verification passed with no owned containers left. Abrupt host/process termination still requires guarded cleanup of positively identified test resources.

## D008: native statement coverage is not measurable with the proven tool

Found 2026-10-14 during slice 00.2. The Rust/LLVM probe reported lines, functions, branches, and regions, but no separate statement metric. The original engineering standards required statement measurement too; the original command deliberately exited 2 instead of claiming compliance.

Resolved through the developer's 2026-10-14 approval of Rust-specific LLVM regions/branches/functions/lines, each at 100% per pure source file. TypeScript retains its statement metric. The native command now enforces the approved counters and a complete inventory of this fixture's Rust source. Two guard unit tests pass with 5/5 regions, 2/2 branches, 1/1 functions, and 5/5 lines. Negative controls reject an uncovered branch, an entirely unimported pure file, and unclassified source files beneath `src` and at the crate root. Full production source classification and other R37 obligations remain pending; the approved metric and this probe's enforcement gap are resolved.

## D011: native artifacts embed private build paths

Found 2026-10-14 during the 00.2 artifact review. Eleven database resources and both native app binaries contained machine-local build paths. These were ignored local prototypes and had not been published.

Fixed by building PostgreSQL with a fixed installation prefix and staging installation through `DESTDIR`, and remapping workspace/registry paths during Rust compilation. An intermediate prefix changed PostgreSQL's module layout and failed the exact inventory check; an attempted compiler mapping also appeared in PostgreSQL's exposed configuration string. The final fixed prefix preserves the expected layout without recording that mapping. A fresh source build, both app builds, and the native scenario pass. The path-privacy check rejected the old bundle and passes across 2,097 files in the rebuilt resources and bundles. This check addresses path disclosure; full release privacy review remains required.

## D012: native shutdown assertion did not check exit status

Found 2026-10-14 during the 00.2 test review. The scenario awaited process exit without asserting code zero and no signal, and accepted any filesystem error as proof that the database PID file was absent.

Fixed by asserting exit code zero with no signal and the specific missing-file error. The rebuilt packaged write/shutdown/relaunch/read scenario passed under outbound network restriction with these stronger assertions.

## D013: task environment omitted native build and display prerequisites

Found 2026-10-14 during the first Linux 00.2 build. Turborepo's strict environment omitted the configured Cargo directory and job limit, causing the build wrapper to use a nonexistent default directory. Review also identified missing Linux display/session forwarding for the native scenario.

Fixed with explicit task-level forwarding and initialization of the Cargo directory when needed. The subsequent Linux build and packaged native scenario passed under the configured virtual display and isolated D-Bus session.

## D014: Linux fallback cleanup and inspection used the wrong resource path

Found 2026-10-14 during strict package inspection. Tauri places Linux resources under the product title; the package checker and harness fallback cleanup used the executable name. Normal app operation passed because Tauri resolved its own resources. Review also found that fallback cleanup could retain a live database without reporting its own error.

Fixed resource paths and made cleanup failures explicit, preserving both scenario and cleanup errors. The corrected package checks passed for debug and release artifacts. Two Linux scenarios passed: normal shutdown and a deliberate native-process kill followed by fallback database shutdown and fixture removal. The shared normal scenario also passed again on macOS. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md) for the distinction between the completed artifact checks and the pending fresh build replay.

## D015: Linux resource inventory omitted an encoding module

Found 2026-10-14 after correcting D014's inspection path. The expected Linux inventory omitted `utf8_and_euc_jp.so`, which was correctly present in the built package.

Fixed the explicit inventory and added an expected-count check. Both debug and release packages subsequently passed the exact 38-file inventory, architecture, dependency, search-path, and direct glibc-floor checks. The correction changed verification inputs, not the compiled resources.

## D016: native source discovery could miss crate-root modules

Found 2026-10-14 while reviewing the new native coverage gate. Its initial inventory reconciliation enumerated `src` plus `build.rs`, allowing another Rust module at the crate root to escape the unclassified-source check.

Fixed discovery to inspect Rust sources throughout the crate, excluding only the exact top-level generated `target` and PostgreSQL `resources` trees. A fourth negative control now adds an unclassified crate-root module and confirms rejection before compilation. The baseline and all four controls passed through the root verification command. Complete production inventory enforcement remains phase 01 work.

## D017: temporary VM requested an unsupported E2 maintenance policy

Found 2026-10-14 during the first authorized cloud fixture creation. The standard E2 instance request explicitly selected host-maintenance termination, which Compute Engine rejected for a non-preemptible E2 machine. No instance was created, and the owned network, subnet, and firewall were verified and deleted. The fixture now uses the machine type's default maintenance policy while retaining the two-hour deletion deadline and disabled automatic restart. A successful real VM lifecycle remains required to resolve this finding.

Resolution verified 2026-10-14: the corrected E2 request completed a full Linux x64 build/native proof. The VM passed the ownership guard before setup and deletion; its boot disk, firewall, subnet, and network were verified removed. The two-hour automatic deletion bound remained enabled.

## D018: cloud host bootstrap started before initialization completed

Found 2026-10-14 during Linux x64 VM preparation. IAP initially reported an unavailable backend while SSH was starting, then connected. The first apt update failed because the base repository InRelease file was missing while processing package lists. No build or native test ran. Early cloud-init activity is a suspected cause, not yet confirmed. The bootstrap now waits for cloud-init with a five-minute bound and preserves strict apt errors and signature checking. A fresh hosted replay and cleanup verification remain pending.

Resolution verified 2026-10-14: a fresh Linux x64 run waited for cloud-init, completed strict apt indexing and prerequisite installation, then passed the full build/native proof and guarded cleanup. The initial guest-initialization race remains an inference from the observed ordering and changed repository configuration; no failed apt result was accepted.

## D019: IAP SCP transfer did not complete within its bound

Found 2026-10-14 during the third Linux x64 fixture run. Host initialization and prerequisite installation completed over IAP SSH, but the 72 KB source archive transfer through the SCP wrapper did not finish within 120 seconds. Its log showed SSH metadata propagation and repeated tunnel starts without a transfer result. Cleanup revalidated the owned VM and began deletion. The exact SCP failure is not diagnosed. The fixture now sends the archive through the already-used SSH exec transport and verifies the remote SHA-256 before extraction; a fresh real transfer and native run remain required.

Resolution verified 2026-10-14 by retiring the failing SCP route: SSH stdin transfer returned the expected archive SHA-256, and the fresh Linux x64 build/native proof and complete cleanup passed. This does not claim the original SCP failure was diagnosed or that SCP now works.

## D020: Windows source upload supplied a memory buffer as subprocess stdin

Found 2026-10-14 during the first Windows cloud run. Guest SSH preparation succeeded, but the local upload boundary passed a BytesIO object where subprocess requires a file descriptor, raising UnsupportedOperation before the transfer command could start. Ownership-checked VM/disk/network cleanup completed. The encoded archive now uses an owner-only file handle; an actual subprocess stdin/decode round trip preserved its SHA-256. The replacement hosted upload and native run are pending.

Resolution verified 2026-10-14: the replacement Windows VM received the file-backed encoded archive and returned its exact SHA-256. It extracted the archive, installed the pinned tools, and reached native build preparation. This resolves the local stdin defect independently of later Windows build failures.

## D022: embedded Windows Python could not validate the archive TLS certificate

Found 2026-10-14 on the Windows Server fixture after successful tool installation. Python archive acquisition failed with certificate verification unable to find a local issuer, before PostgreSQL staging or native compilation. TLS verification was not disabled. Acquisition now uses the native Windows HTTPS client and certificate store, with the pinned SHA-256 checked by both PowerShell and Python before allowlisted extraction. The corrected acquisition and extraction passed on the retained VM; fresh end-to-end orchestration remains pending.

Resolution verified 2026-10-14: native Windows HTTPS acquisition and both pinned SHA-256 checks passed, followed by exact resource extraction and read-only re-verification. Both native build modes subsequently compiled. The original orchestration failure remains recorded; this resolves acquisition, not the complete native slice.

## D023: standalone Bun archive has no bunx launcher

Found 2026-10-14 when the Windows native build reached its Vite step. The pinned standalone Bun archive provides bun.exe but no bunx command on PATH. The build now uses bun x --no-install for locked local Vite and Tauri commands. The corrected real Windows build is running; verification remains pending.

Resolution verified 2026-10-14: bun x --no-install launched locked local Vite and Tauri successfully for debug and release. Both Rust build modes and MSI creation passed.

## D026: Windows MSI packaging did not select the existing ICO

Found 2026-10-14 after the first successful Windows debug compilation (7 minutes 30 seconds). Tauri acquired and verified WiX, then refused MSI creation because the bundle configuration did not select an ICO, despite the synthetic ICO being present. A Windows-only bundle configuration now explicitly selects that existing icon and is supplied to both build modes. Real packaging verification remains pending.

Resolution verified 2026-10-14: the Windows-only ICO configuration produced both debug and release MSI packages. Debug recompilation took 23.16 seconds; release compilation took 10 minutes 19 seconds. Packaging used the existing synthetic icon.

## D027: Windows native fixture MSI extraction timed out

Found 2026-10-14 in an early connected-network debug diagnostic while release compilation ran independently. The debug MSI had been created successfully, but the native scenario timed out after 60 seconds in msiexec administrative extraction, before app launch or database startup. Direct PowerShell extraction with the MSI property value explicitly quoted exited zero and produced the expected executable. The shared scenario previously allowed Node to quote the entire NAME=value argument. A shared PowerShell boundary now formats MSI arguments, retains a 60-second extraction bound, and preserves diagnostics on failure. The shared scenario rerun passed extraction and reached the native driver before a separate startup failure. This verifies the quoting correction; the initial diagnostic is neither GUI success nor offline evidence.

Resolution verified 2026-10-14: direct correctly quoted PowerShell extraction exited zero with exactly one app executable. The shared bounded helper then passed extraction inside the actual native scenario, which reached the driver before the independent database setup failure. The timeout was not bypassed or increased to treat a hung installer as passing.

## D024: vendor message catalogs contain upstream home-directory metadata

Found 2026-10-14 by scanning all staged Windows resource files. Six Turkish PostgreSQL message catalogs contain absolute home-directory paths in their translation-editor metadata. No raw path or identifying value was copied into project documentation. The Windows extractor now excludes unused server diagnostic catalogs, matching the Mac/Linux fixture builds with database NLS disabled; database encodings and shared server data remain included. Product English/Spanish UI localization is a separate retained requirement. Fresh extraction produced 939 files, all passing ASCII/UTF-16 home-path scans. Read-only archive/content verification passed and an unexpected synthetic file was rejected. Rebuilt Windows package checks remain pending.

Resolution verified 2026-10-14: both corrected Windows MSI packages passed the full 1,882-file home-path scan in ASCII and UTF-16 representations, along with the exact native resource inventories. Original license notices and required server/encoding resources remain bundled. The six affected diagnostic catalogs and the unused catalog tree are excluded consistently with the other fixture platforms.

## D031: long Windows SSH stdin payloads stalled during source correction

Found 2026-10-14 in the private retained-VM correction helper. A 159,592-byte unbroken JSON payload timed out at 180 seconds without a source receipt; a compressed 56,208-byte unbroken base64 payload also stalled and was stopped by exact process identity. No successful build was inferred from either attempt. Compressing and wrapping base64 at 76 characters produced verified remote hashes for all three corrected files, then compilation proceeded. The exact SSH/console limitation is not proven.

The public Windows archive transport now wraps base64 lines too, preserving the existing remote SHA-256 requirement. A round-trip control decoded the complete archive back to identical bytes and checked the line bound. A fresh public-runner replay remains pending; the successful correction transfer is separate evidence.

Resolution verified 2026-10-14: the fresh public Windows runner transferred the line-wrapped archive and received its exact expected SHA-256 `8fc6a2c1d8e5ab8cb61cb78aae0feef19b2df430f283c9803a242039f016d466` before starting tool installation. The reviewed source index was `9b693c05e9a13f4098cc5f6f7b2a755fd4b320ed`. Earlier failed transfers remain recorded; this resolves the transport regression only, not Windows native startup.

## D025: automatic VM deletion could prevent remaining network cleanup

Found 2026-10-14 by reviewing the bounded cloud runner. Its finally block described the VM before deletion and would stop on a missing-instance error if the two-hour deadline had already deleted it, leaving owned network resources. The runner now performs a successful authoritative instance list: one match must pass the existing identity guard, multiple matches fail, and no match proceeds only to disk-absence and independently guarded network checks. API failures still stop cleanup. Successful real provider lists for the already-cleaned Linux fixture returned zero instances and zero disks. Full orchestration of this revised cleanup path remains pending; this was a review finding, not an observed leaked-resource incident.

Resolution verified 2026-10-14: the opt-in missing-instance control created and positively identified a fresh disposable VM, removed it, then entered normal cleanup. The successful instance list returned no match; disk-absence verification and separately guarded firewall/subnet/network removal completed, and the runner exited zero. Independent final provider lists confirmed all five resource types absent. Runner SHA-256: `c1a10618f37f4d52d0d8e7eb09756dfdc7065eca93cde242720153a20e2f78ec`. The control models an already-deleted VM without waiting two hours or weakening ownership checks. It does not claim a native build.

## D021: inherited libpq hostaddr can override the native fixture socket

Found 2026-10-14 during the native boundary review. The command wrapper cleared several libpq environment variables but left PGHOSTADDR. A controlled real psql probe with an explicit nonexistent socket directory and PGHOSTADDR pointing to a freshly allocated fake loopback TCP listener reached that listener. The listener rejected the connection; no real database or external host was contacted. This establishes that the explicit socket argument alone did not ensure isolation.

The native fixture now removes every inherited PostgreSQL-prefixed environment key before adding its own Windows fixture password. The shared native scenario injects hostile synthetic hostaddr, host, service, and password values so a leak fails the lifecycle test. A rebuilt Mac debug package passed the network-restricted scenario in 5.888 seconds. An incremental Linux arm64 debug/release rebuild passed package inspection and both native scenarios in 6.328 seconds with hostile values injected. Windows verification remains pending; the earlier Linux x64 cloud archive precedes this correction and cannot prove it.

Resolution verified 2026-10-15 UTC: The current shared scenario passed with hostile synthetic libpq environment values on the interactive Windows continuation (22.968 seconds) and on the x64 minimum-runtime continuation (11.241 seconds for both native cases), in addition to the recorded Mac/arm64 regressions. The final Windows collection verified current application/scenario source hashes. No inherited connection target was used. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D028: Windows driver connection resets during native startup

Found 2026-10-14 after correcting MSI extraction. The connected-network diagnostic reached the driver status endpoint, then received a connection reset while creating a session. No complete Windows native lifecycle is claimed. Bounded app output is now retained in ignored local diagnostics on scenario failure to determine whether setup, database startup, or webview initialization caused the exit. The captured app panic identified database setup, and a direct packaged initdb invocation reproduced rejection of the OS locale name C.UTF-8. Windows setup now separates the OS locale C from PostgreSQL built-in C.UTF-8 and explicit UTF8 encoding, following the [PostgreSQL 17 initdb contract](https://www.postgresql.org/docs/17/app-initdb.html). Direct initialization now accepts the locale and starts bootstrap, but exposes a separate path-encoding failure (D029). Rebuilt native regression remains pending.

Resolution verified 2026-10-15 UTC: The interactive Windows continuation completed native initialization, SQL write, graceful exit, relaunch, and persisted read in 22.968 seconds using the separate OS/database locale arguments. This clears the packaged startup regression; the original failure remains recorded. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D029: vendor Windows PostgreSQL rejects a non-ASCII executable path with UTF-8 storage

Found 2026-10-14 after correcting the Windows initdb locale arguments. A direct packaged invocation under a space/accent path accepted built-in C.UTF-8, explicit UTF8 encoding, and checksums, then failed post-bootstrap with an invalid UTF-8 byte sequence corresponding to the accented path. The failed data directory was removed by initdb. This resembles the upstream [non-ASCII Windows executable-path report](https://www.postgresql.org/message-id/16926-e4ef345545d185ab%40postgresql.org), but the finding here is from the pinned 17.11 artifact. No ASCII-only path or weaker database encoding was substituted to pass the gate. An isolated copy with per-process UTF-8 manifests on its ten executables completed initialization under the accented path with UTF8 storage and checksums. Original staged resources and packages were not modified. The developer approved the Windows 10 version-1903 minimum on 2026-10-14; contract commit `616659b` records it. Resource preparation now applies and independently verifies the manifest merge before packaging. The isolated candidate also passed a real loopback database Unicode write, shutdown/restart, and exact persisted Unicode read, then shut down completely. Full packaged native regression remains required.

Resolution verified 2026-10-15 UTC: Both Windows MSI inspections independently reconstructed the approved prepared resources from the pinned archive. The interactive packaged lifecycle then passed in 22.968 seconds with space/accent executable and data paths, UTF8 storage, graceful exit, and persisted read. The earlier independent database control also verified accented/Japanese text across restart. Windows 10 version 1903 execution remains a separate minimum-version gate. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D030: Rust canonical Windows paths are incompatible with initdb

Found 2026-10-14 in the isolated UTF-8 native candidate. Database initialization passed with ordinary Windows paths but the packaged app still failed. A direct invocation using the verbatim path prefix produced initdb's permission-denied failure while attempting to create the prefix as a directory. This confirms a path-format boundary issue; it does not justify removing canonicalization or the accented-path test.

The fixture now uses dunce 1.0.5, already in the pinned Tauri dependency graph, to canonicalize both the data root and database executable directory into compatible Windows paths where possible. It remains an optional native-test dependency. No new transitive version was introduced. Rebuilt native regression remains pending.

Resolution verified 2026-10-15 UTC: The current Windows packaged lifecycle passed in 22.968 seconds using compatible canonical paths, retaining the space/accent path and the real-path requirement. Current source hashes were checked before final result collection. Mac and Linux shared-source regressions also pass. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D032: native startup readiness and cleanup diagnostics were incomplete

Found 2026-10-14 in the isolated Windows UTF-8 candidate after the canonical-path correction. The scenario accepted any successful driver status response, then session creation exceeded its five-second HTTP deadline. Fallback database shutdown also failed and retained the fixture. The application diagnostic was empty; the retained cluster had an initial configuration and PID file but no server log. Whether initialization was still progressing or stuck was not established before the owned VM was deleted. Neither scenario nor fixture cleanup is recorded as passed.

Source review confirmed that driver HTTP availability does not establish completed app/database setup. The harness now requires the driver's ready flag plus a fresh per-launch native setup marker. Native commands emit safe stage diagnostics without arguments, and bounded fallback shutdown output is saved after cleanup. The rebuilt Mac restricted-network regression passed in 3.827 seconds. An incremental Linux arm64 debug/release rebuild passed inspection and both native cases in 6.025 seconds with networking disabled and verified container removal. Windows runtime verification remains pending, so this is a correction with partial regression evidence, not a resolved Windows failure.

Resolution verified 2026-10-15 UTC: The interactive Windows continuation passed initial startup and relaunch using a fresh readiness marker on each launch, followed by normal database shutdown and fixture removal. Diagnostic controls separately identified the underlying pipe lifetime and noninteractive session failures instead of hiding them behind a longer driver wait. The recorded Linux forced-exit cleanup scenario passes. This does not claim production Windows crash recovery. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D034: Windows administrative-tool output is incorrectly treated as SQL data

Found 2026-10-14 during the fresh approved UTF-8 package's early native diagnostic. The packaged initdb completed successfully under the accented fixture path, then the wrapper rejected its captured status output as invalid UTF-8 before attempting pg_ctl. The diagnostic failed in 38.467 seconds; no native lifecycle success is claimed. This distinguishes the failure from the prior locale, executable-path, canonical-path, and driver-readiness findings.

The fixture now returns raw bytes from its process boundary and decodes only psql responses as UTF-8. Administrative initialization/start/stop commands still require successful exit status. It does not replace strict SQL decoding with lossy decoding. Packaged Windows regression remains pending.

Resolution verified 2026-10-15 UTC: The rebuilt Windows packaged continuation passed all initialization/start/stop commands and strict SQL-response assertions, including relaunch and persisted read (22.968 seconds). Administrative output remains raw/uncaptured as appropriate; SQL data is not decoded lossily. Current shared-source Mac and Linux regressions also pass. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D037: Windows database descendants keep captured status pipes open

Found 2026-10-15 UTC after the D034 correction reached pg_ctl. The packaged startup readiness check failed in 37.574 seconds, with diagnostics showing initialization completed and pg_ctl starting. A separate guarded real-database control established that pg_ctl exited zero and the server answered a Unicode query, but communicate remained blocked on captured pipes until the server shut down. Starting the same cluster with status output sent to null returned normally; a second Unicode query passed and the fixture was removed.

The native fixture now configures Windows administrative-command streams without capture, while retaining captured SQL output and strict UTF-8 decoding. This is a Windows-only launch correction. The rebuilt packaged regression remains pending.

Resolution verified 2026-10-15 UTC: The interactive Windows packaged continuation reached ready state, wrote/read SQL, exited with zero, removed the database PID file, and relaunched successfully (22.968 seconds). The independent real-database control had already established that null administrative streams release the inherited pipe boundary while SQL output remains captured. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D045: standalone Windows verifier omits the MSVC environment

Found 2026-10-15 UTC after the first interactive native lifecycle passed. A verifier-only continuation correctly failed because dumpbin was unavailable: its MSVC environment had previously been initialized only as a side effect of the build script. The failure happened during package inspection before a new native scenario ran.

MSVC environment initialization now lives in the existing shared Windows environment script. Both build and standalone native verification load it explicitly. The bounded interactive regression is pending. The separate child exit-code control passed for both zero and seven, preserving actual failures rather than inferring success from log text.

Resolution verified 2026-10-15 UTC: The verifier-only interactive continuation loaded the shared MSVC environment explicitly and passed both package inspections, all 1,882 file checks, release-driver absence, and the native lifecycle in 22.968 seconds. Its outer controller recorded a real zero child exit, with separate zero/seven exit-code controls passing. Fresh full public orchestration remains independently pending. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D033: Linux proof runtime does not establish the declared glibc floor

Found 2026-10-14 during transitive runtime inspection of the recorded Ubuntu 22.04 arm64 image. The application and bundled database tools pass the existing direct glibc-symbol check, but undefined-symbol inspection of the actual linked runtime libraries found GLIBC_2.35 requirements in libcairo, libgcc_s, JavaScriptCoreGTK 4.1, and WebKitGTK 4.1. The passing host uses glibc 2.35. Existing evidence explicitly limited its floor claim to direct binary references; this finding establishes why that result cannot prove the complete runtime on glibc 2.34.

The container was removed after inspection. A supported library combination and actual minimum-runtime proof remain pending. Do not raise the locked Linux floor or suppress the dependency requirements to close this finding. The current Windows version approval does not authorize a Linux support change.

Resolution verified 2026-10-15 UTC: The x64 minimum-runtime continuation and fresh arm64 minimum-runtime replay both passed on glibc 2.31, GTK 3.24.34, and WebKitGTK 2.46.3. Each inspected 136 application/linked-runtime files within the 2.34 symbol ceiling and completed both network-disabled native scenarios. No Linux support floor was raised. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D035: Linux fixture assumes a distribution-specific user-group default

Found 2026-10-14 during the older-runtime experiment. Package installation and pinned Rust/Node/Bun acquisition succeeded, but useradd did not create a matching private group on the openSUSE base. The following ownership assignment failed. No application build or minimum-runtime test ran. The Dockerfile now explicitly requests --user-group; a fresh full experiment remains pending.

Resolution verified 2026-10-15 UTC: The fresh arm64 minimum-runtime acquisition/build replay completed explicit private-group creation, ownership setup, both packages, and both native scenarios. The x64 corrected environment also completed this setup. No distribution-default group behavior remains assumed. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D036: cloud host setup deadline is too short for observed package downloads

Found 2026-10-15 UTC during the second minimum-runtime attempt. The Ubuntu host's 90.9 MB Docker/tool package acquisition was still progressing when the 900-second preparation deadline expired. A read-only inspection confirmed a partially downloaded buildx package. No application build or native test ran. The temporary attempt to retain this environment found cleanup already active and immediately resumed it; no extended-setup success is claimed.

The public runner now permits 1,800 seconds for Linux host preparation. Native test deadlines, ownership guards, and the two-hour VM deletion bound are unchanged. A new full experiment is required; this setup-budget correction does not weaken a runtime or compatibility gate.

Resolution verified 2026-10-15 UTC: The fresh arm64 run completed bounded host preparation and the full build/native replay, then guarded cleanup. The revised host preparation deadline remains separate from unchanged native deadlines and the two-hour automatic VM deletion. The earlier failed slow download is retained as an environmental setup failure. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D040: minimum-runtime display wrapper requires an undeclared command

Found 2026-10-15 UTC after the older-runtime x64 debug/release image built successfully. The openSUSE xvfb-run wrapper invokes which, but the minimal package list omitted it. The wrapper therefore reported xauth unavailable even though that package was installed. No runtime-floor, package-inspection, or native scenario executed in that attempt. The Dockerfile now explicitly includes which. A derived-image correction and complete runtime/native regression remain pending.

Resolution verified 2026-10-15 UTC: The fresh arm64 minimum-runtime image explicitly installed which, then executed xvfb-run, both package inspections, and both native scenarios. The corrected x64 continuation passed the same wrapper and runtime checks. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D041: Linux dependency inspection assumes newer glibc library merging

Found 2026-10-15 UTC when the corrected older-runtime image passed inspection of 136 linked app/runtime files on glibc 2.31, then failed the database resource dependency allowlist. Read-only inspection found only the expected libc, libm, libpq, zlib, plus the older system libraries libpthread.so.0, libdl.so.2, and librt.so.1. The allowlist had been based on the newer Ubuntu runtime's system-library layout. The [glibc 2.34 release notes](https://sourceware.org/pipermail/libc-announce/2021/000032.html) document the libpthread/libdl integration; the actual older build also links librt separately.

The verifier now explicitly permits those three glibc system libraries while retaining exact resource inventory, architecture, relative search paths, rejection of every unknown dependency, and the 2.34 symbol ceiling. Full package/native regression remains pending; this does not add another bundled library or raise the supported floor.

Resolution verified 2026-10-15 UTC: Both minimum-runtime architectures passed the exact 38-resource inventories with only the explicit older glibc system-library additions. Each also passed the full 136-file runtime symbol inspection, both package checks, and native scenarios. Unknown-library rejection and relative search paths remain required. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D042: older Linux toolchain contributes private build paths in database DWARF

Found 2026-10-15 UTC after the minimum-runtime dependency correction. Both packages contain home-directory paths in the database binaries' debug metadata, although application binaries pass that scan. Read-only section inspection located the matches in DWARF debug sections across all 38 database resources in each package. No matched private path was copied into documentation.

Resource preparation now removes debug sections from the freshly built database resources before assigning relative library search paths. Executable code, dynamic symbols, exact inventories, and the full artifact privacy scan remain required. A rebuilt package/native regression and fresh preparation replay remain pending.

Resolution verified 2026-10-15 UTC: The fresh arm64 preparation removed debug sections before rewriting relative paths; both rebuilt packages passed all 1,398 file privacy checks and both native scenarios. The x64 reconstructed-resource continuation passed the same inspection and lifecycle. The private original matched paths were not copied into evidence. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D043: older-runtime patchelf corrupts the native PostgreSQL executable

Found 2026-10-15 UTC after the older-runtime package/privacy checks passed. Both native scenarios failed database readiness. Retained diagnostics identified initdb failure; direct initialization found postgres terminating with SIGSEGV while reporting its version. A controlled comparison of the same built executable showed: original install passes, debug-stripped copy passes, patchelf-only copy fails, and both strip/patch orderings fail. The failing runtime tool is patchelf 0.17.2. This is distinct from the DWARF privacy finding and does not justify dropping relative library paths or suppressing the native gate.

A pinned corrected packaging-tool experiment is pending. The existing Ubuntu proofs used a different distribution tool version; they do not cover this older-runtime package.

Resolution verified 2026-10-15 UTC: Checksum-pinned patchelf 0.19.2 passed rewritten-tool version checks and the full x64 minimum-runtime continuation. Fresh arm64 acquisition, PostgreSQL resource preparation, debug/release builds, package inspection, and both native scenarios also passed. The tested order is debug stripping before RPATH rewriting. The failing 0.17.2 comparisons remain recorded. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D044: interactive Windows capture treats native stderr as a PowerShell error

Found 2026-10-15 UTC in the first interactive-desktop continuation. The console session was interactive and all resource rejection controls passed, but redirecting the entire nested PowerShell build script through its error stream caused normal Tauri status output to become a terminating NativeCommandError. No native scenario ran in that attempt.

The isolated correction starts a child PowerShell process in the same interactive session and captures its stdout/stderr separately, checking the actual process exit code. The corrected lifecycle proof remains pending. This does not suppress compiler or native-test failures.

Resolution verified 2026-10-15 UTC: The fresh public Windows workflow completed in an interactive session with child stdout/stderr captured separately. Its explicit zero/seven child controls passed before the build, and both MSI builds, two Rust unit tests, Clippy, package checks, and the native scenario passed. The controller recorded an actual zero exit code. The final byte-preserving collection and outer cloud command also exited zero. See [final Windows replay](../plans/migration/evidence/00.2-windows-progress.md#passing-complete-public-workflow).

## D046: fresh Windows source upload stalls before its checksum receipt

Found 2026-10-15 UTC in the fresh public interactive-workflow replay. The first SSH preparation attempt timed out; the bounded retry succeeded. Upload of the 92,192-byte reviewed archive then reached an authenticated SSH connection but produced no checksum before the 180-second deadline. No tool acquisition, application build, or native test ran. The controller exited nonzero and removed its VM, disk, firewall, subnet, and network; independent provider queries confirmed absence. This does not erase the earlier passing interactive native continuation.

The receiver previously waited for console EOF while the sender inherited a regular input file. The verified private correction path instead used a pipe. The public transport now supplies a pipe and a length-bounded, line-wrapped frame with an explicit end marker, preserving the complete archive SHA-256 check. The replacement fresh run returned the exact expected archive hash and reached tool acquisition. Precise root cause and full interactive runtime regression remain pending. Timeout reporting also avoids printing provider command arguments or private key paths.

Resolution verified 2026-10-15 UTC: Two subsequent fresh Windows runs transferred the framed archive with the exact expected SHA-256. The final run used archive 3baf3ce22009f55678577ef6bbc9b4fec1cdb1a132d497a4ae7f4bc9485edb7c, matched all 72 inputs to its indexed source tree, and completed the entire public build/native/collection/cleanup workflow with exit zero. The precise earlier console EOF stall mechanism remains unproven; the replaced transport is now verified in the real environment. See [final Windows replay](../plans/migration/evidence/00.2-windows-progress.md#passing-complete-public-workflow).

## D047: Windows log collection assumes UTF-8 text and exclusive file access

Found 2026-10-15 UTC while observing the fresh interactive build. A bounded read-only diagnostic received an invalid UTF-8 byte from Windows console JSON output and failed local decoding. Review found the public log collector used the same text-decoding boundary. A separate read-only file API experiment failed while the child still held its redirected log open. These are diagnostic/collection failures, not native test results; original bytes remain private.

The public collector now reads raw bytes with explicit read/write sharing and transports base64 in ASCII JSON, independently of proof-result validation. The exact public collector script passed a guarded real Windows control with bytes 0, 128, 255, 195, 161, and 10; an empty file; and an open writer. Both decoded results matched exactly. A bounded read-only final collector is watching the active test with this corrected public script. The already-running original cloud process predates this collection correction; its result and the corrected collector result must remain distinct. Full native/final-collection results remain pending.

Resolution verified 2026-10-15 UTC: The original controller subsequently reproduced the UTF-8 decoding failure after its native task passed; that original command remains failed. The corrected collector separately preserved the same native result. The final fresh public run from indexed tree a9169a27769812a98d4776f970863cb3e6da22e1 completed byte-preserving collection, strict VM/source-bound result validation, and cleanup with outer exit zero. Real Windows controls also preserve invalid UTF-8 bytes and an empty file while a writer remains open. Raw logs are private; no lossy decoding determines success. See [final Windows replay](../plans/migration/evidence/00.2-windows-progress.md#passing-complete-public-workflow).

## D048: migration idempotency key does not suppress repeated SQL execution

Found 2026-10-15 during the first live 00.3 provisioning run. A deliberately failing migration returned HTTP 400 and its table creation rolled back. A corrected migration with the same Idempotency-Key returned HTTP 200. Repeating that non-idempotent SQL with the same key returned HTTP 400, contrary to the probe's expectation of replay suppression. The documented header guarantees migration tracking only once, not exactly-once SQL execution. The initial proof failed; safe retry/reconciliation and live regression evidence remain pending.

Resolved 2026-10-15: the proof now treats the key as a migration-history deduplication key, checks the actual duplicate-object response on repeated SQL, and reconciles exactly one row and history entry. Fresh hosted attempts 2, 4, and 6 passed these assertions. The same rollback/retry scenario passed against real disposable PostgreSQL in the local Management API fixture. Production provisioning must still implement the documented safe-retry contract.

## D049: deleted project read returns forbidden instead of not found

Found 2026-10-15 during the same live run. The positively identified disposable project deletion returned HTTP 200, but the following project read returned HTTP 403 instead of the probe's expected 404. The cleanup receipt therefore remained unverified. A forbidden response alone cannot establish absence. Verify against a complete authorized organization project list and retain identity checks before deletion; authoritative absence and regression evidence remain pending.

Resolved 2026-10-15: deletion now requires a fresh disposable-identity observation, followed by an authorized complete organization listing. The covered absence guard rejects partial pagination, inconsistent counts, duplicate references, malformed responses, and a still-present target. Fresh hosted cleanup and independent listing audits passed for all six completed projects. The shared local contract also passed this cleanup path; HTTP 403 alone is never accepted as absence.

## D053: full local contract test exceeded its timeout during host sleep

Found 2026-10-15 in the root verification run. The Management API contract test timed out despite its earlier targeted pass; total integration duration was 905.77 seconds. OS power events independently record host sleep at 17:57 UTC and wake at 18:12 UTC, overlapping the stalled test. The original failed root result remains recorded. Re-run the complete affected suite while awake, without increasing or disabling deadlines; confirm fixture cleanup and retain the sleep diagnosis with the regression result.

Resolved 2026-10-15: OS sleep/wake evidence explains the elapsed timeout. With the host awake, the complete affected integration suite passed all 11 tests in 8.19 seconds with unchanged deadlines. The disposable test container was removed; the failed earlier root run remains in verification history.

## D052: service health request returns HTTP 400

Found 2026-10-15 during the fifth live 00.3 run. The new per-service health request used the documented comma-separated services and timeout_ms query parameters but repeatedly returned HTTP 400. The run was interrupted and guarded deletion plus complete-list absence verification succeeded. The runner now fails immediately on nonretryable 400/401/403 responses and records only recognized validation-field labels. The exact rejected field and a valid live request remain to be established; no service readiness result is claimed.

Resolved 2026-10-15: hosted attempt 8 isolated the optional timeout_ms field. The comma-separated services request without it returned 200; both comma-separated and repeated-service requests with timeout_ms=10000 returned 400 with a timeout_ms validation field. The probe omits that optional field, retains its own 30-second HTTP timeout and finite poll count, and validates all four service states. The observed rejection differs from the fetched OpenAPI range and remains documented as API contract drift. The local substitute preserves this observed behavior.

## D050: hosted Realtime channel proof fails after owner bootstrap

Found 2026-10-15 during the second live 00.3 run. Private-only configuration readback, owner creation/sign-in, owner RLS readback, and the Realtime authorization policy migration succeeded. The WebSocket fixture exited nonzero before reporting a passed channel, so private-owner admission, public-channel rejection, and anonymous rejection remain unverified. The project was deleted and absence independently confirmed. The original runner emitted only a generic failure; safe connection/join-stage diagnostics are being added without logging credentials or raw service messages. The overall proof must still fail until the actual channel scenarios pass.

Resolved 2026-10-15: attempt 8 observed zero service-owned message partitions and an actual MissingPartition join error. Without modifying internal tables, a five-second bounded retry passed private-owner admission, public-owner rejection with PrivateOnly, and anonymous rejection with Unauthorized. The pure reply classifier now validates the exact reply reference/topic and leading code; outages and unfamiliar errors cannot satisfy denial assertions. All five pure files pass all four coverage metrics. Fresh all-scenario completion still depends on the separate restricted credential and lifecycle evidence.

## D055: immediate post-deletion absence verification failed

Found 2026-10-15 during cleanup of hosted attempt 7. Deletion returned HTTP 200, but the subsequent authorized organization listing failed the strict absence guard. The runner correctly did not report cleanup complete. The original diagnostic recorded exit status and output hashes without a safe classification of the listing rejection. Independent absence verification is required before another project is created. Record a bounded reconciliation policy and safe structural diagnostics without treating forbidden or partial responses as absence.

Resolved 2026-10-15: attempt 8 reproduced the actual eventual-consistency boundary. After DELETE 200, two listings still contained the disposable reference with two rows but count=1. A third omitted the target but had one row and count=2; neither was accepted. The fourth listing was consistent and passed the unchanged absence guard. Bounded read-only reconciliation now handles this transition, and the local contract test proves delayed absence without reissuing deletion. Scenario and cleanup errors are recorded separately. Independent provider-list auditing remains an additional check.

## D056: signup rejection proof checked status without its semantic error code

Found 2026-10-15 during the 00.3 source review. Signup-disabled configuration readback and HTTP 422 passed, but the HTTP assertion alone could also accept unrelated validation failures. The probe now additionally requires error_code=signup_disabled as defined by the official Auth implementation. A fresh hosted replay of this stronger assertion remains pending; earlier status-only evidence is retained with its limitation.

Resolved 2026-10-15: fresh hosted attempt 10 returned HTTP 422 with error_code=signup_disabled and passed the stronger semantic assertion. Other HTTP 422 validation failures no longer satisfy this scenario.

## D064: experimental Android browser attachment stalls after socket connection

Found 2026-10-15 on physical cloud Pixel 8 devices. The experimental Android attachment timed out after connecting to Chrome's debugging socket. Stage logging on Android 16 with Chrome 134 confirmed the socket connection, followed by no completed browser attachment. Direct ADB port forwarding and the browser's normal debugging endpoint succeeded on that same reservation, allowing the unchanged built fixture to produce an independently CRC-verified near-1 GB Android download. The original controller still exited with its timeout and separately confirmed FINISHED cleanup; the successful diagnostic continuation does not change that failed command's status.

The exact socket-handshake incompatibility remains uncertain. The public Android test fixture uses direct Chrome debugging with bounded operations. Fresh public-runner verification remains pending; no browser or platform requirement has been removed.

Resolution verified 2026-10-15: the fresh public direct-debugging runner passed all five physical Android cases, including actual near-1 GB download integrity and cancellation, with outer browser exit zero and FINISHED reservation cleanup. The exact experimental-handshake cause remains unproved; this verifies the replacement attachment route rather than an upstream fix. No product browser behavior or platform requirement was weakened.

## D063: device reservation guard assumes stable client ID and creation timestamp

Found 2026-10-15 during the first physical Android access attempts. The Device Streaming create endpoint returned a server-assigned resource name despite the optional client ID. A subsequent read also changed the creation timestamp by 0.570422 seconds. The private probe initially treated those fields as immutable, rejecting the reservation and its normal cleanup path. No browser result passed.

The returned resource from the authenticated create response is now retained as the cleanup target, validated against the approved project and exact requested device. Creation time remains observational evidence, not an identity key. Earlier ambiguous targets were reconciled independently against the private receipt, device, bounded creation window, and expiry before cancellation; all three reached FINISHED. The subsequent private controller completed a fresh passing five-case browser run and automatic cleanup; all six reservations were independently FINISHED. A public reproducible controller and guard tests remained pending at that checkpoint. This finding does not authorize deleting an arbitrary session discovered through a loose list match.

Resolution verified 2026-10-15: the public cloud workflow now uses the authenticated returned resource identity and covered project/model/API checks. The corrected five-case and subsequent six-case physical browser workflows passed with guarded FINISHED cleanup. The five-case host and device cleanup were independently audited; the final six-case device audit is recorded in recovery evidence. The guard rejects foreign and malformed targets, and creation timestamps remain observational. No arbitrary listed session is eligible for deletion.

## D065: device metadata is not stable enough to recover a lost creation response

Found 2026-10-15 in the first cloud-hosted Android recovery run. The authenticated create response echoed the supplied client marker and expiry, but a subsequent list omitted client metadata and a direct read changed the client version and expiry. The proposed nonce-based lost-response control could not identify its target. No browser case ran. Its original implementation also retained only the last API response, losing intermediate status diagnostics.

The authenticated creation response had been saved privately. Independent reconciliation used that exact resource and requested device identity to cancel it, then verified FINISHED. The host VM, disk, and network cleanup completed. No cleanup target was selected from a loose listing match. The public guard now validates and persists the create receipt, then checks the exact returned resource, authorized project, model, and API level on later reads. Client metadata and timestamps remain observations. Every API status/response is retained privately. The control is explicitly receipt recovery, not a claim to recover an HTTP response that never arrived. A genuinely unknown create outcome refuses retries and deletion until reconciled; provider expiry and independent auditing remain necessary. Corrected unit coverage passed before the required fresh cloud replay.

Resolution verified 2026-10-15: the corrected public cloud runner passed receipt reload, all five physical browser cases, and guarded FINISHED cleanup. Independent queries confirmed device completion and complete host-resource removal. The later six-case run also passed, including physical storage pressure. The creation receipt, every API response, and exact identity checks remain preserved; there is no claim that a truly lost HTTP response can be automatically reconciled from mutable metadata.

## D057: native backup verification utility is missing from packaged resources

Found 2026-10-15 during slice 00.4. A fresh synthetic full backup was created, but the packaged `pg_verifybackup` exited 1 because `pg_waldump` was absent from its directory. Both the source-built and Windows archive allowlists omitted this required tool. File checks alone cannot substitute for WAL parsing.

All three preparation/verification inventories now include the utility. Fresh macOS resource verification and full/incremental backup/restore tests pass with WAL parsing enabled. Updated macOS debug/release builds, packaged lifecycle, driver absence, and artifact privacy pass. Fresh Linux x64 and arm64 acquisition, dependency, packaging, native lifecycle, and full/incremental recovery checks also pass. Windows acquisition, resource rejection controls, debug/release packaging, and native lifecycle now pass. Its physical recovery invocation failed before Python execution under D066; the corrected replay remains pending. Keep this finding open until the changed package is verified on its applicable targets.

Resolution verified 2026-10-16 UTC: updated resources and backup verification pass on macOS arm64, Linux x64/arm64, and Windows x64. Both fresh Windows workflows passed prepared-resource integrity, all three tampering/missing-file controls, and package checks across 1,884 files with release-driver absence. The direct Windows full/incremental recovery scenario passed, and the second integrated run completed full and incremental verification before a separate efficiency assertion failed under D067. This resolves the omitted utility, not the remaining repeatability or Apple-device gates.

## D066: Windows recovery command assumes a Unix Python executable name

Found 2026-10-15 during the first Windows 00.4 cloud replay. Resource integrity, both MSI packages, native tests, and Clippy passed, but the new physical recovery task exited before executing its fixture because the pinned Windows Python distribution exposes `python.exe`, not `python3`. The outer workflow failed; it is not a Windows recovery pass.

The shared task now uses a small process boundary selecting the supported executable name and propagating the child exit status with a bounded deadline. A fresh cloud workflow remains required before this finding can be resolved.

Resolution verified 2026-10-16 UTC: the corrected public task invoked the real Windows interpreter and passed a complete direct physical recovery scenario. The integrated replay also invoked the fixture correctly and reached the incremental-size assertion; its later failure is D067. Unix process controls covered successful launch with spaces/non-ASCII paths, child failure propagation, and a missing executable. This resolves executable selection without changing either failed outer workflow into a pass.

## D130: transfer discriminator change regresses category reparent races

Found 2026-10-17 during the first database replay with migration `0018_transfer_invariants`. The run passes 101 cases and fails both existing category-cycle races under Read Committed and Repeatable Read. The disposable wrapper reports only its sanitized SQL-process failure. Earlier 90-case and 97-case replays passed those races before adding indexed generated category/flow transfer discriminators. A lock-order regression is suspected but not yet established. The next focused diagnostic catches only the database deadlock condition as a distinct failing outcome; the strict expected race results remain unchanged. Private logs retain the original failure. No complete 02.3 gate is claimed.

The focused diagnostic reproduces SQL deadlock outcomes in both races, while all three sequential category cases pass. The indexed generated category discriminator is replaced by the existing category identity/type key, an internally derived flow type and a checked cascading foreign key. The corrected focused run passes all eleven category/transfer cases, including both original strict reparent expectations and both transfer races. No deadlock allowance or retry masks the failure. Full aggregate and corrected hosted verification are recorded in the 02.3 evidence.

## D131: independent hosted audit references a nonexistent receipt field

Found 2026-10-17 in the first independent audit after the initial 02.3 hosted run. The read-only audit raises `KeyError: projectName`; ownership receipts store a run token rather than that field. Guarded controller cleanup had already passed, but the independent audit remained incomplete. The corrected audit derives the expected disposable name from the recorded run token, checks every recorded reference/name plus all attempted ledger names against a complete organization listing, and requires that only the healthy original project remains. The corrected read-only audit passes; no deletion or privilege change was needed.

## D132: first occurrence-membership verification has five failed cases

Found 2026-10-17 while implementing migration `0020_occurrence_membership`. Three of eight focused cases pass; the position/history case and four source-pair cases fail through the sanitized disposable SQL wrapper. Inspection establishes that the source fixture omits required `source_account_key` introduced in migration `0007`. A separate history failure remains under diagnosis. The first diagnostic wrapper also fails before returning structured observations. Original logs are retained privately; no current history/source-pair or full 02.3 pass is claimed.

The bounded disposable diagnostic identifies the missing key as SQLSTATE `23502`, column `source_account_key`. The history case reaches the attempted budget change and returns `23503` from currency handling before its identity guard; rejection is safe but does not satisfy the intended stable immutable-identity boundary. The fixture now supplies its synthetic source-account namespace, and the history identity trigger sorts before currency handling. The diagnostic's extra semicolon inside its function body was also removed. All eight corrected focused cases pass, including deferred pair checks, transaction removal, snapshot retention and two source-identity races. No constraint or race expectation was weakened.

## D133: private quantity parser contradicts the decimal-string wire contract

Found 2026-10-17 during the occurrence checkpoint review. G2 requires quantity/rate values as canonical decimal strings, but `0017` implements `fn_json_quantity` with JSON-number-only input and tests rejection of strings. The helper is private and no application mutation calls it yet; no deployed feature uses this incorrect boundary. Correct it through a new migration and contract fixtures before exposing financial commands. Money remains an integer JSON number; quantity/rate precision must not be forced through a JavaScript number.

## D134: sort-rank storage rounds values produced by the shared ordering utility

Found 2026-10-17 during the same G2 review. `public.sort_rank` uses `numeric(24,8)`, while `generateSortValues` can produce canonical ranks with up to sixty fractional digits. Assignment can silently round distinct valid ranks. Correct the bounded exact storage/input boundary and verify persisted values generated by the shared utility before exposing reorder commands. The client contract must not be weakened to match accidental storage precision.

## D135: occurrence aggregate cannot start its browser preview

Found 2026-10-17 after all 119 database cases pass in the occurrence/source-pair aggregate. Playwright refuses startup because preview port 4175 is already occupied; no browser case executes in that attempt and the full aggregate fails. Inspect the existing listener's ownership before taking action. Do not enable reuse of an unidentified server or treat the previous checkpoint's browser pass as current evidence. The original aggregate log remains private.

## D136: rank catalog assertion counts index attributes as table columns

Found 2026-10-17 in the first corrected decimal-contract focused run. Fifteen cases pass; the rank case reaches its final catalog assertion after exact generated-rank persistence and all numeric rejection controls succeed, then reports 17 attributes instead of nine table columns. The query joins `pg_attribute` and `pg_class` without filtering relation kind, so eight index attributes are counted too. Limit the assertion to application table columns; do not change the nine-column requirement or storage contract. The failed run remains in the private evidence.

D133/D134 corrections are implemented by `0021_exact_decimal_contract`. A disposable audit actually rejects canonical string quantity input and shows generated ranks rounded to interval boundaries before the correction. The new canonical string parser matches the shared schema, quantity checks reject excess scale before assignment, and the rank domain uses unscaled numeric with explicit eighty-character/sixty-place bounds. Persisted ranks from the shared generator, including intervals narrower than one hundred-millionth, remain exact. Existing migration checksums are preserved. All sixteen focused financial/catalog cases pass after the D136 query is restricted to ordinary table columns.

D135 is resolved by shared browser-fixture server constants on dedicated loopback ports. Inspection establishes that the original listener belongs to a different workspace; it remains untouched. Strict port ownership and `reuseExistingServer: false` remain enabled. All twelve corrected browser cases pass, their three test listeners exit, and the unrelated original listener is still present. These results do not convert the earlier failed full aggregate into a pass; the final aggregate must rerun.

The first static continuation stops at four unnecessary escaped quotes in the quantity fixture (`no-useless-escape`). Those escapes are removed without changing the tested JSON values; later static commands were not run in that failed attempt. The final gate records their corrected results.

## D137: history constraint rejection fixture needed precise diagnostics

Found 2026-10-17 while implementing complete history snapshots. The first focused
run passed fourteen cases and failed the exact-constraint rejection case through
the sanitized database wrapper. A diagnostic repeat returned each actual
constraint: JSON null in a non-transfer history was rejected first by
`ck_history_snapshot_references`, before `ck_history_transfer_snapshot`. All
seventeen other expectations matched. The fixture now checks that earlier
rejection and adds a transfer-category case that isolates the transfer shape
constraint. No protection was relaxed. All thirty-eight focused history,
occurrence, catalog and privilege cases passed after correction. Both failures
and the passing result remain preserved privately.

## D138: integral JSON schedule selections used an inconsistent cast

Found 2026-10-17 during review of the uncommitted history validator. The safe
integer predicate accepted exact numeric JSON such as `1.0`, but conversion of
its text directly to integer rejected that same value. The focused reproduction
passed seven cases and failed the new decimal/exponent regression. Conversion
now passes through exact numeric after the integer/range predicate succeeds,
then casts to integer. Decimal and exponent representations pass, while
fractional days remain rejected. All eight history database cases pass after
correction; both logs remain preserved privately. No committed migration was
rewritten.

## D140: budget rejection fixture parsed a SQL boolean as JSON

Found 2026-10-17 in the first focused budget command run: fourteen cases passed
and seven failed while parsing successful SQL boolean assertions as JSON. The
fixture now converts all readbacks with `to_jsonb`, including scalar assertions.
All twenty-one original cases pass after correction. The expanded command,
catalog and privilege run passes fifty cases, including twenty-seven budget
cases. No command, permission, rejection or coverage expectation was relaxed.
Both the failed and corrected logs remain preserved privately.

## D139: row-level identity guards invert the command lock order

Found 2026-10-17 while designing the authorized budget mutation boundary. A
positively owned database diagnostic held the identity lock for a budget delete,
then observed a concurrent view revocation blocked on that lock after obtaining
its membership row lock. Releasing the delete produced `budget-deleted` and
`deadlock`. The ordered barrier was explicitly cancelled and the disposable
database removed. Statement-level locks before affected rows are being added to
shared membership/user/budget lifecycle and hosted Auth lifecycle operations.
Corrected concurrency, complete local and real hosted verification remain pending.

Correction verified 2026-10-17: statement-level guards acquire the identity lock before lifecycle tuple locks. All eight ordered lifecycle cases, twenty-seven budget cases and the complete 164-case database/foundation gate pass. The real hosted installation, exact grants, budget RPC and identity/lifecycle continuation passes. Deadlocks are never accepted as a successful race outcome.

## D141: permanent version conflict uses a retryable SQLSTATE

Found 2026-10-17 during real hosted budget validation. Creation, owner commit,
replay, duplicate-request rejection and update passed. The stale-version request
then exceeded the unchanged thirty-second transport timeout. Guarded cleanup
passed; the independent 21:08:06 UTC audit confirmed all twenty-four historical
targets absent and the original project healthy.

The command used SQLSTATE `40001` for a permanent expected-version mismatch.
[Supabase's current troubleshooting guidance](https://supabase.com/docs/guides/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b)
describes retry loops from this exact misuse. The failed request is consistent
with that cause; no backend retry count was captured before deletion. The
permanent conflict now uses `P0001` with the stable `EB_VERSION_CONFLICT` message.
Actual database serialization failures retain `40001`. Corrected local and real
hosted proof remain pending; the timeout is preserved rather than relabeled as
a passing conflict response.

Correction verified 2026-10-17: all twenty-seven focused budget cases and the complete foundation aggregate pass. The fresh hosted stale-version request returns HTTP 400, SQLSTATE `P0001` and `EB_VERSION_CONFLICT` in 506 ms, within the unchanged thirty-second transport deadline. The entire budget create/update/delete/replay and identity/lifecycle proof passes. Guarded deletion and the independent 21:17:46 UTC audit confirm all twenty-five historical targets absent and the original project healthy. The initial timeout remains recorded; the correction does not establish its unmeasured backend retry count.

## D142: unordered money totals reject a safe cancellation in one row order

Found 2026-10-17 while implementing account aggregate commands. The existing
`sumMinorUnits` rejects `[9007199254740991, 1, -1]` with `amount_overflow`, but
accepts `[9007199254740991, -1, 1]`. Both exact final totals are the same safe
integer. The helper checked each intermediate sum after converting it to Number.
Use exact BigInt accumulation and check the final aggregate; actual running
balance operations still require their own per-step bounds. The private
reproduction preserves both outcomes. Corrected regression and full gates remain
pending.

Correction verified 2026-10-17: the shared sum accumulates BigInt and checks the exact final total. The final gate passes 341 unit cases and all 35 pure TypeScript files at per-file 100%, plus 199 database cases and every foundation check. Actual SQL aggregates match the shared calculator, including safe cancellation and individual group overflow. The hosted safe-limit balance and aggregate-overflow rollback pass. Running-balance calls still validate each actual step.

## D143: account uniqueness inherits platform-dependent case conversion

Found 2026-10-17 during account command review. A positively owned PostgreSQL 17
diagnostic changes the account name column to the supported `C` collation. Two
real commands create `Synthetic ÁRBOL` and `synthetic árbol`; both commit, leaving
two accounts. The initial unique index used unqualified `lower(name)`, whose
case conversion follows the column/instance locale. The same diagnostic observes
`Árbol` under `C` and `árbol` under `pg_c_utf8`.

The uncommitted index now explicitly selects `pg_catalog.pg_c_utf8`, documented
as portable Unicode simple case mapping, stable within a PostgreSQL major:
[PostgreSQL 17 collation support](https://www.postgresql.org/docs/17/collation.html).
A new regression varies the underlying column collation and requires the second
command to fail without another row. Corrected focused/full/hosted results remain
pending. No committed migration is rewritten.

The first three private diagnostic readbacks failed. Staged diagnostics proved
both commands had committed; a diagnostic wrapper then captured SQLSTATE
`42P21` from combining differently collated text values in one result expression.
Converting each folded value to JSON separately produced the final two-row
readback. All failed diagnostic logs and owned-resource cleanup are retained.

Correction verified 2026-10-17: all 35 account cases pass, including the explicit `C` column-collation regression, and the final 199-case database/full foundation gate passes. Real hosted installation accepts the PostgreSQL 17 collation and duplicate accented account names return HTTP 409/`EB_DUPLICATE_NAME`. The complete account/budget/identity proof passes, guarded deletion succeeds and the independent 21:43:28 UTC audit confirms all twenty-six historical targets absent with the original project healthy.

## D144: concurrent exploratory build invalidates direct unit package imports

Found 2026-10-17 during the flow-command continuation. A direct
`bun run check:coverage` overlapped a `bun run type-check` invocation whose
workspace dependencies rebuilt the core library. The builder removes its owned
`dist` before compilation. Twenty-seven unit files pass (347 cases), while the
frontend domain-label file fails to resolve the core package entry. No coverage
pass is claimed. The normal foundation task graph already orders coverage after
the platform build. Run exploratory coverage only after static/build completion,
or through that dependency-aware graph; do not overlap readers with rebuilds.
The first log is retained as `flow-coverage-first.log` in
`.local/database-baseline/`. A sequential corrected run is in progress.

Correction verified 2026-10-17: after the static/build invocation completed,
the sequential direct coverage run passes all 348 cases and all 37 pure files
at per-file 100% statements/branches/functions/lines (989/989, 579/579, 270/270,
897/897). The dependency-aware full aggregate remains the final gate. No build
or coverage policy was weakened; the failed exploratory log remains preserved.

Recurrence, 2026-10-22 during Windows storage work: an exploratory native task
graph overlaps the static graph rebuilding shared outputs and fails while the
desktop Vite configuration resolves the temporarily absent core entry. No native
checks run in that failed attempt. The next serialized native graph passes all
five tasks, including the full native command. Keep output-sharing task graphs
sequential, not merely browser runs. Private logs are
`.local/windows-storage-native.log` and
`.local/windows-storage-native-sequential.log`. No product change is inferred.

The Windows credential continuation on 2026-10-23 repeats this orchestration
failure when two independent task graphs rebuild the same library outputs.
The first native graph fails with missing core exports; its private
`credentials-native.log` is preserved under `.local/windows-resources-20261023/`.
After the static graph completes, the sequential native replay passes all five
tasks uncached in 32.397 seconds. No product code or test requirement changes.

## D145: detached-transaction fixture omits the durable source account key

Found 2026-10-17 during the expanded flow-command database run: 31 cases pass
and the new detached-transaction/import-guard case fails before the command.
The owned diagnostic captures `23502` for `source_account_key`, required by the
existing banking baseline. The synthetic fixture omitted that mandatory durable
namespace. Add its synthetic account key without weakening the constraint or
changing flow behavior. Corrected verification is pending. Failed evidence is
retained in `.local/database-baseline/flow-database-expanded.log` and
`flow-guard-diagnostic.log`; the diagnostic fixture was disposed.

Correction verified 2026-10-17: all 32 expanded flow cases pass with the required
synthetic namespace. The full 256-case database/foundation aggregate also passes.
The original constraint and command behavior are unchanged; owned resources were
removed. No failed run is counted as passing.

## D329 — Persistent server fixture did not map secret-decoding errors

- Status: Resolved.
- Finding: The first complete Windows compiler check rejected the new opt-in
  server fixture with E0277 because its fixed string error boundary used `?` on
  `DatabaseSecret::from_stored`, whose error is `LocalSecretFailure`.
- Evidence: The original compiler output is retained privately in
  `.local/windows-server-ownership-20261024/launch-msvc-2.log`.
- Required resolution: Use the existing fixed, non-disclosing fixture error
  conversion and repeat the Windows compiler and native checks. No runtime
  result is claimed from the failed compilation.
- Resolution: The opt-in fixture now maps the typed secret error to the existing fixed, non-disclosing error. Both Windows targets and production analysis pass; the uncached native and static graphs also pass.

## D330 — Persistent lifetime control referenced the wrong module

- Status: Resolved.
- Finding: The private lifetime-control adaptation referenced `windows_server`
  instead of `windows_server_process`. Its required positive case failed with
  E0433 before any expected borrow-check rejection could be evaluated.
- Evidence: The original script and `lifetime-valid.stderr` remain under
  `.local/windows-server-ownership-20261024/`.
- Required resolution: Correct only the control import, retain the positive
  baseline and exact E0505 expectations, and complete removal/restoration
  controls. Do not count unrelated compile errors as lifetime evidence.
- Resolution: The corrected module reference passes its positive baseline. The final boxed-owner suite completes all thirteen cases: four exact E0505 rejections, four compiling destructor-removal controls, four restored E0505 rejections and the valid ownership order. Private source restoration is verified.

## D331 — Environment lifetime control dropped a copied marker

- Status: Resolved.
- Finding: The corrected lifetime fixture required E0505 from
  `drop(environment)`, but `LocalEnvironment` intentionally implements `Copy`.
  That expression dropped a copy and left the original borrowed value alive.
  The compiler correctly accepted it and warned that the drop had no effect.
- Evidence: `lifetime-corrected-early-environment.stderr` is retained under
  `.local/windows-server-ownership-20261024/`.
- Required resolution: Make the fixture own a boxed marker so the attempted
  move actually ends the borrowed owner's lifetime; preserve the exact E0505
  expectation and positive/removal/restoration controls. No product lifetime
  failure is established by this invalid control.
- Resolution: The control now owns a boxed environment marker. Moving that owner early is rejected with E0505; removing the explicit server destructor permits the move, and restoring it restores the rejection. All thirteen lifetime controls pass. No production defect was inferred from dropping a Copy value.

## D332: synthetic postmaster records retained the elevated fixture owner

Found 2026-10-24 during the first persistent-server Windows replay. Five methods
pass, but three synthetic existing-record subcases receive `Invalid local storage`
instead of the expected `Local database server unavailable`. The existing file
validator rejects these records before the server-state refusal. The failed
six-method run, original source map and collected scope receipts are retained
under `.local/windows-server-launch-20261024/`.

The fixture wrote the files from its elevated Python caller without establishing
the current-user ownership required of PostgreSQL-created records. Correct only
the synthetic file owner, independently read it back while preserving inherited
permissions and bytes, and repeat the exact refusal assertion. The original
refusal must not be broadened to hide the setup failure. Focused verification,
ordinary-account replay and final complete replay remain pending.

The focused replay now passes the unchanged method and all four subcases. Native
readback confirms all three synthetic records initially had a different owner,
then the current-user owner with inherited permissions preserved. Their bytes
remain unchanged; all four owned scopes are independently absent. Production
source is byte-identical. Ordinary-account and final complete replay remain
pending before closure.

Resolution verified 2026-10-24: the focused unchanged method passes all four
subcases, followed by all six ordinary-account and final elevated-account methods.
All record owner readbacks preserve inheritance and bytes. Independent native and
five-kind cloud absence, controller completion and source restoration pass. The
production implementation and exact refusal assertion remain unchanged; all
original failure evidence is retained.

## D333: explicitly bound the PostgreSQL signal identifier

Found in the final created-server source review on 2026-10-24. The native owner
retains a Windows `u32` process identifier, while the pinned PostgreSQL 17.11
`pg_ctl.c` parses its `kill` argument through `atol` into `pid_t` and Windows
`kill.c` accepts a positive signed `int`. The current command formatter does not
explicitly reject values outside that signed range. Native observation and held
process identity remain verified; no observed wrong-target signal or actual
out-of-range Windows process is claimed.

The existing postmaster parser already enforces the signed identifier bound.
Add a shared pure signal-argument guard, exercise its exact numeric boundaries,
and consume it before persistence and signaling. Preserve the completed native
creation receipt and distinguish its frozen source from the following correction.
Actual operating-system allocation at the extreme bound is not established by
the existing ordinary-PID tests. This review candidate remains open for the next
verified increment; no release acceptance is granted.

Resolution verified 2026-10-24: The shared pure guard rejects reserved and out-of-signed-range identifiers before clearing the creation job guard and before starting the signal helper. Exact boundaries and canonical decimal output pass; all 22 pure files retain four-metric 100%. Both Windows targets and production analysis pass. The earlier native creation receipt remains frozen at its original source; no extreme operating-system PID allocation or new native replay is claimed.

## D334: signal guard consumer bypasses the native public export

Found 2026-10-24 during the first Windows compiler check for D333. Both consumers
refer to the private `windows_postmaster` module, producing `E0603`; the new
function also lacks the established public re-export. Independent pure coverage
passes but cannot establish cross-crate wiring. Export the function through the
native crate's existing public surface and use that path in both consumers.
Retain the failed compiler log and rerun both Windows targets and production
analysis before resolving this finding.

Resolution verified 2026-10-24: The native public surface now exports the guard; both consumers use that export. Both Windows targets, production analysis and the native/static graphs pass. The first compiler failure remains in the private signal receipts.

## D403: isolated Linux credential fixture omits package file-capability permission

Found 2026-10-28 before native API execution in the first maintained Rocky Linux
credential experiment. Signed package installation fails while unpacking the
keyring daemon and account utilities: RPM reports `cap_set_file` failure. The
fixture drops all container capabilities and restores a small installation set,
but omits `SETFCAP`, which native packages need to install their file capabilities.
No credential scenario runs. The owned container is independently absent, and
original installation/controller output remains in
`.local/linux-gui-prerequisite-20261028/`.

Prepare a fresh owned container with the required installation capability;
retain package signature checks, ordinary-user execution, resource bounds,
network isolation and every native assertion. Do not treat the failed transaction
as a usable environment. The corrected native result remains pending.

Resolution, 2026-10-28: The corrected signed-package installation succeeds with `SETFCAP`. Later native API validation and independent cleanup also pass; no signature check was disabled.

## D404: Linux credential fixture loses daemon startup evidence

Found 2026-10-28 in the corrected-capability native API experiment. Signed
installation and warning-denying compilation pass, but ordinary-user keyring
readiness exits one before any credential assertion. The cleanup trap removes
its owned synthetic directory before retaining the daemon log, leaving the
startup cause unknown. Container absence passes. Preserve the original native
and controller logs in `.local/linux-secret-api-capabilities-20261028/`.

A fresh diagnostic run must retain each daemon startup log before cleanup and
preserve the same readiness and credential assertions. Do not infer a credential
API pass, invent a startup cause or waive the actual service requirement.

D404 follow-up: the fresh diagnostic retains the daemon error before cleanup:
`Operation not permitted` at execution, before acquiring the service bus name.
A missing daemon file capability in the container bounding set is the current
candidate. The next isolated fixture admits `IPC_LOCK` for that native executable while
retaining ordinary-user execution, `no-new-privileges`, no host mounts, network
isolation and the same assertions. The earlier missing log is not reconstructed;
its original result remains failed. Actual credential execution is still pending.

Resolution, 2026-10-28: The diagnostic captures the execution refusal. The signed package reports exactly `cap_ipc_lock=ep`; the isolated ordinary-user replay permits that capability and preserves it across execution. Daemon startup and all 70 native assertions pass without the earlier insecure-memory warning. Every owned experiment container is absent. The original lost diagnostic remains unavailable.

## D405: Linux cancellation fixture does not observe the intended stalled request

Found 2026-10-28 in the ordinary-user native API experiment after correcting the
container execution prerequisite. Creation/readback, refusal to overwrite,
purpose separation, duplicate and malformed preservation, daemon restart,
native lock and locked-item observations complete 39, 18 and eight assertions.
The cancellation scenario then fails because its synthetic service never records
the expected session request. It supplies no cancellation acceptance result.

Preserve `.local/linux-secret-api-native-20261028/`, including the original failed
native log and verified container absence. Collect native error classification
and service observations before changing the fixture. The daemon also reports
that process capabilities are unavailable under `no-new-privileges`; its memory
protection is not established by this scope. A fresh ordinary-user fixture must
verify the signed daemon's precise file capability and retain every assertion.

D405 diagnostic follow-up: native opening succeeds without an error while the
synthetic service sees zero property or session requests. The pinned upstream
libsecret 0.20.4 implementation accepts a service-name parameter but does not pass
it into proxy construction. The fixture therefore reaches the ordinary default
service instead of its separately named stalled service. The corrected fixture
uses another disposable session bus and owns the default service name there;
all original request-observation, cancellation-error, deadline and thread-join
assertions remain. Production composition already uses the default service name.
[Versioned upstream implementation](https://gitlab.gnome.org/GNOME/libsecret/-/blob/0.20.4/libsecret/secret-service.c).

Resolution, 2026-10-28: Using an additional disposable bus with the default service name reaches the actual stalled request. The native call returns the required cancellation error within its bound and both owning threads join. All 70 assertions pass; original failures are retained. This is native API evidence, not production Rust or GUI acceptance.

## D406: native fixture recipe treats an image ID as a registry reference

Found 2026-10-28 while preparing a reusable signed-package Linux test toolchain.
The build frontend interprets `FROM sha256:...` as a registry repository/tag and
refuses the pull. No toolchain or native test is produced. The original recipe
and failed build output remain in `.local/linux-secret-toolchain-20261028/`.

Bind a local fixture tag to the exact retained image ID, independently verify
that binding before building, and retain the recipe hash. No remote image push
or registry publication is authorized. The corrected build remains pending.

Resolution, 2026-10-28: The corrected build uses the locally verified exact base-image binding. Signed packages, pinned Rust 1.91.1, glibc 2.34, libsecret 0.20.4 and the daemon capability are recorded. The reusable fixture image builds successfully and supplies the passing API experiment. No remote image was published.

## D408: native prerequisite documentation uses an account-shaped source URL

Found 2026-10-28 during documentation hygiene verification. Two links to an
upstream source mirror trigger the existing `github-account-url` rule. No developer
account is present, but the required gate fails. Preserve the original output and
both source hashes in `.local/linux-gui-prerequisite-20261028/`.

Correction: use the upstream project's canonical versioned source location for
both citations. No privacy rule or exception is changed. Corrected hygiene passes
for 789 source files and all 1,268 exact license entries; the original rejection
remains preserved.

## D414: generalized Linux isolation wrapper deletes session data after a failed package run

Found 2026-10-28 while reviewing the new packaged Linux fixture. The credential
wrapper originally owns only a synthetic keyring. Its new command option permits
a packaged database scenario, but the unconditional final directory removal can
then delete database files after that scenario reports failed cleanup. A stopped
command process does not establish that every separately grouped database child
is absent. This is a draft cleanup-boundary finding, not a production-data event.

Preserve the original wrapper source and the first bounded container scope in
`.local/linux-packaged-arm-debug-20261028/`. Require successful packaged completion
before removing its session directory; otherwise retain the positively owned
scope and a private cleanup pointer. Test failure retention before relying on
the reusable wrapper. Independent deletion of a disposable container remains
separate from successful native cleanup within it.

The correction passes two complete actual ARM64 credential runs, each with
thirteen methods and no skipped, failed or expected-failure outcomes. The new
method starts a separate private bus, verifies an unsuccessful owned command
retains its exact 0700 scope/marker/sentinel and cleanup pointer, independently
removes that process-only scope, and verifies successful-command removal.
Prior evidence remains unchanged; source comparison and independent container
absence pass. The later D416 package failure also demonstrably retains its
session pointer. D417 separately records the outer collector's omission.
Evidence: `.local/linux-session-retention-20261028/`. No product cleanup or
full packaged lifecycle pass follows from this wrapper-only result.

## D415: first packaged Linux refusal reaches an unexpected storage failure

Found 2026-10-28 in the first ARM64 packaged lifecycle run on the Ubuntu GUI
environment. Warning-denying native analysis and the instrumented Debian package
build pass. The 703-file package/resource/privacy review passes. The first
unreserved launch exits at the setup hook with `Invalid local storage`, rather
than the expected `Invalid packaged lifecycle fixture`; the unchanged assertion
correctly fails before bootstrap or a database process starts.

The original package, exact source, application log and failed result remain in
`.local/linux-packaged-arm-debug-20261028/`. Its fixture cleanup verifies both
credential scopes, database/socket and owned paths absent; source comparison and
independent container absence also pass. The glibc 2.35 run does not establish
the minimum-runtime gate. Inspect the actual Linux app-data layout and permissions
before changing composition. Keep the native ownership/permission checks and
the exact refusal assertion; no production cause is established yet.

A fresh disposable diagnostic reuses the exact failed package bytes and observes
the cause: WebKit creates the owned application directory with mode 0755 and a
`mediakeys` subtree before the setup hook. The database lease requires a private
0700 leaf, and its initialization guard also requires unrelated entries absent.
The original refusal repeats with exit 101; no database directory exists.
The diagnostic container is independently absent. Evidence:
`.local/linux-package-layout-diagnostic-20261028/`.

The Linux draft now places database storage in a dedicated `database` child,
retaining native parent checks and the 0700 leaf policy. The packaged fixture
uses that same path and adds a preserved unrelated application-entry control.
Actual corrected lifecycle evidence remains required.

The unchanged corrected package now passes the complete ARM64 debug lifecycle
under an owned reaping init. The dedicated database child remains 0700 while
the WebKit parent mode and unrelated synthetic entry remain unchanged. Exact
unreserved refusal, initialization, offline relaunch, adoption, postmaster-crash
recovery and native cleanup pass. This resolves the storage-layout finding;
release/x64/minimum-runtime and the complete phase gate remain separate.
Evidence: `.local/linux-adopted-crash-init-corrected-20261028/`.

## D416: packaged Linux recovery times out after an adopted postmaster crash

Found 2026-10-28 in the corrected ARM64 debug package run. The dedicated private
database child reaches exact unreserved refusal, initialization, committed
recovery-required identity, offline relaunch and authenticated adoption after an
application crash. After killing that adopted postmaster, a bootstrap driver
request times out at its unchanged 60-second bound. The application and driver
remain alive; the observed callback state is `native-pending`. Cleanup then
fails its supported `pg_ctl stop` request. Native credential/process/path absence
is not established. The disposable container is independently absent.

Preserve the exact package, source, original driver error, application log and
failed cleanup in `.local/linux-package-layout-corrected-arm-debug-20261028/`.
The container originally uses `sleep` as PID 1 and no child-reaping init. An
unreaped adopted-process hypothesis requires actual process evidence; it is not
a proven production cause. Keep the immediate retry identity assertion and all
existing deadlines. Do not count container deletion as successful native cleanup.

Two fresh diagnostics reuse the identical failed package and unchanged native
source. Without init, process observations show the adopted postmaster parented
to PID 1 (`sleep`), then permanently in zombie state after the exact crash.
The same timeout and failed supported cleanup repeat. With reaping init as the
only container lifecycle change, the PID disappears and the immediate next
bootstrap returns the committed identity; graceful quit and exact native
cleanup pass. The fixture environment caused this reproduced failure. No
production code, deadline, retry requirement or assertion changes. Both owned
containers are independently absent. The negative run remains failed.
Evidence: `.local/linux-adopted-crash-noinit-corrected-20261028/` and
`.local/linux-adopted-crash-init-corrected-20261028/`. Future package containers
must provide normal orphan reaping. Full platform acceptance remains pending.

## D417: container failure collection omits retained native session files

Found 2026-10-28 while reviewing D416. The corrected isolation wrapper preserves
its failed private session and writes a cleanup pointer, but the outer private
container collector copies only the source evidence directory. The retained
session lives outside that directory; deleting the disposable container loses
its database/process-state files. The pointer and failed logs remain, but cannot
reconstruct those missing files. This is synthetic validation evidence loss,
not a production-data event.

Future bounded scopes must verify the exact owned session marker and copy its
retained data before container removal. Preserve D416 as incomplete native
cleanup evidence. Require an actual failure-collection replay before closing
this finding; a later successful application run alone is insufficient.

The fresh negative adopted-process diagnostic reproduces failed native cleanup.
Before removing its owned container, the corrected private collector verifies
the retained session's UID, mode, exact marker and original pointer, then copies
its regular files and records special-file names separately. Independent review
confirms the synthetic database, keyring and marker are retained and records
1:1 collected-file hashes. Container absence passes. This is diagnostic retention,
not a consistent backup or successful native cleanup. Original lost files cannot
be reconstructed and the first failure remains incomplete. Evidence:
`.local/linux-adopted-crash-noinit-corrected-20261028/`.

## D418: package-reuse diagnostic omits the shared-library build prerequisite

Found 2026-10-28 in both initial adopted-process diagnostics. The private
controller removes the frontend build while reusing the exact previous package,
but its browser probe still imports the core package's built public exports.
Probe bundling exits one before application launch. The subprocess exception
omits its captured diagnostic output, so that first error text is unavailable.
Native cleanup and owned session collection pass; both containers are absent.

Preserve `.local/linux-adopted-crash-noinit-20261028/` and
`.local/linux-adopted-crash-init-20261028/`. A fresh prerequisite control must
capture the actual missing-build error, restore the dependency graph build and
then execute the unchanged package/probe scenario. These failed preparations
supply no adopted-process comparison or product recovery evidence.

Fresh controls capture the exact unresolved `@essential-budget/core/errors`
public export before the library graph builds. Both then run the normal build
dependency graph and successfully bundle the unchanged probe. The init diagnostic
passes the complete packaged scenario; the no-init diagnostic reaches its intended
crash boundary and preserves the original failure. Both containers are absent.
This resolves preparation, not the intentionally failed negative scenario.
Evidence: `.local/linux-adopted-crash-noinit-corrected-20261028/` and
`.local/linux-adopted-crash-init-corrected-20261028/`.

## D419: static verification requests a script that is not a declared task

Found 2026-10-28 during Linux application review. The local graph command adds
`check:hygiene` as a top-level task, but it is a root script invoked by the
existing `check:source` task, not a separately declared task. Task discovery
correctly exits one before checks run. Preserve the original `static-gate.log`
in the isolated Linux checkout's `.local/linux-application-verification-20261028/`.
Use the established declared graph, which already includes hygiene through source
checking; do not add a duplicate task or omit that nested check.

The corrected command uses the established twenty-task graph. All twenty tasks
pass in 11.594 seconds, including three unchanged cached dependencies; nested
source checking executes hygiene and the full locked license inventory. No task
or requirement is removed. The original failed log remains alongside
`static-gate-corrected.log` in the same private evidence directory.

## D420: empty container-client configuration hides the build plugin

Found 2026-10-28 preparing the isolated x64 GUI toolchain. The empty client
configuration prevents private registry credentials from loading, but also omits
the installed build-plugin search path. The command falls back to a legacy
builder and rejects `--progress` before a build starts. Preserve the recipe,
original command and failed log in `.local/linux-gui-x64-toolchain-20261028/`.
A fresh configuration may expose the existing plugin directory while retaining
an empty authentication map; no account or registry access is required.

A fresh empty-authentication configuration exposes only the installed build
plugin directory. The digest-pinned official Ubuntu toolchain build then passes
in 254.395 seconds with signed distribution packages and checksum-verified
Rust, Node, Bun and ELF-editor archives. Independent image inspection verifies
amd64 and its ordinary runtime user. No private registry account is loaded.
Evidence: `.local/linux-gui-x64-toolchain-corrected-20261028/`.
The image is local only and has not been pushed; glibc 2.35 remains outside the
minimum GUI proof. Application execution is still a separate required check.

## D423: nested verification keyring fails to start its native helper

Found 2026-10-28 during read-only minimum-runtime source verification. The first
public-key import exits 2; its exception is retained but the captured stderr was
not saved. Repeating an import into that already populated keyring exits zero,
which does not establish that the first setup succeeded.

A fresh controlled comparison imports the same verified public key into two
owned keyrings. The nested repository location exits 2 with an explicit helper
startup/connection error; the short temporary location exits zero. The exact
underlying OS error is not established. Preserve both original outcomes and
`key-import-path-controls.json` under
`.local/linux-minimum-runtime-research-20261028/`.

Resolved within this preparation scope by using a fresh short-lived native
temporary directory, validating both published key fingerprints, and verifying
the WebKitGTK 2.54.2 detached signature and published SHA-256. The verification requests bounded helper shutdown and independently confirms
the temporary keyring is removed. No source execution, application
change, minimum-runtime acceptance or explanation of the missing original stderr
is inferred.

## D422: x64 package CLI refuses the toolchain target after native analysis passes

Found 2026-10-28 in the first x64 Linux package matrix. Frozen dependency install,
frontend build and warning-denying native analysis pass; analysis takes 445.272
seconds. The package CLI then reports that `x86_64-unknown-linux-gnu` does not
exist and suggests inspecting installed targets. No package is built or launched,
and release remains unexecuted. Both credential scopes and all owned native
paths are absent; retained session collection and independent container removal
pass. Source inputs remain unchanged.

Preserve the original build log and exact toolchain/source receipts in
`.local/linux-packaged-x64-matrix-20261028/`. Inspect actual compiler/toolchain
and CLI target discovery before correcting the fixture environment. Do not
remove the explicit package target or infer x64 execution from analysis.

Both images contain the pinned compiler and their real target standard library.
A minimal Rust subprocess observation finds the relevant difference: the native
ARM64 environment reports a missing `rustup` command as `NotFound`; the emulated
x64 environment instead returns a completed process with exit 127 and empty
output. The CLI's versioned implementation treats any completed target-list
process as a valid list without checking its exit status, producing the false
missing-target error. A second nonexistent-command control reproduces the same
architecture-dependent observation. All four diagnostic containers are absent.
Evidence: `.local/linux-target-discovery-20261028/`.

The correction in preparation installs the actual checksum-pinned Rust toolchain
manager with the unchanged Rust 1.91.1 compiler and components. Do not fake a
target list, remove the explicit target, or weaken the CLI requirement. Actual
corrected target discovery and package execution remain required. The upstream
source is inspected at the exact CLI release tag; no dependency code is patched.

Resolved for target discovery by the real checksum-pinned toolchain manager.
Compiler, Cargo and analysis binary bytes match the earlier verified toolchain.
The fresh x64 scope compiles both modes, builds and audits the 703-file debug
package, then launches its actual WebView. D426 separately retains the later
initializer-observation failure; native cleanup and independent container absence
pass. Release packaging remains unexecuted. Evidence:
`.local/linux-packaged-x64-target-matrix-20261028/`.

## D424: offline relocation fixture starts without its locked dependency cache

Found 2026-10-28 in the first Linux resource-relocation observation. The fixture
fails in class setup while compiling its native supervisor probe, before running
any method. Its captured compiler stderr is not retained by the existing runner.
The failed receipt and zero-method result remain in
`.local/linux-resource-relocation-observation-20261028/`; its container is absent.

A fresh scope preserves explicit compiler output before dependency preparation.
The unchanged offline invocation reports a missing locked `serde_json` index
entry. Fetching the exact lockfile, compiling offline and disconnecting networking
then permits the actual native method to execute. The new runtime failure is
separate D425. Compiler output, unchanged source bindings and independent cleanup
are verified in `.local/linux-resource-relocation-prerequisite-20261028/`.
Resolved within prerequisite preparation; the first missing stderr remains a
historical evidence limitation and no passing runtime is inferred from compilation.

## D427: emulation fixture mistakes its virtualized self executable for the host runtime

Found 2026-10-28 while preparing D426's explicit initializer ownership check.
Nine actual ARM64 controls pass, but the first x64 control cannot establish
identity. A fresh numeric-self-path attempt fails the same way. Both failures,
exact helper source and independent container cleanup remain in
`.local/linux-initializer-controls-20261028/` and
`.local/linux-initializer-numeric-controls-20261028/`.

Actual header/device/inode observations show that both self forms expose the
fixture's x64 guest Python executable, while another process's kernel link exposes
the ARM64 translation runtime. Comparing those files cannot establish interpreter
identity. Preserve the separate header and numeric-path observations; this is a
fixture compatibility finding, not an application process-ownership relaxation.

Resolved for the helper by checking the observed translation runtime's exact
kernel link, root ownership, non-writable group/other permissions and ARM64 ELF
identity, then requiring matching parent/private process group, exact guest argv,
x64 ELF identity and executable kernel mappings of the verified resource's
path/device/inode. Explicit emulation opt-in is required. Nine actual ARM64 and
ten x64 controls pass, including refusal of an unrelated executable with matching
argv. Child scopes and all containers are absent. Evidence:
`.local/linux-initializer-kernel-controls-20261028/`. Complete packaged lifecycle
remains the separate D426 requirement; no physical x64 proof is inferred.

## D426: emulated x64 initializer cannot match the native executable-link check

Found 2026-10-28 after corrected target discovery builds the x64 debug package.
Both compiler modes and the 703-file package audits pass. The actual WebView
scenario then fails in 185.161 seconds because slow-start observation does not
recognize an owned initializer. Native cleanup verifies both credential scopes,
process/socket/data paths and system paths absent; retained-session collection,
unchanged source bindings and independent container removal pass. The release
package scenario is unexecuted. Preserve
`.local/linux-packaged-x64-target-matrix-20261028/` without relaxing the scenario.

An actual held-initializer comparison finds that both architectures have the
expected parent and private process group. ARM64's kernel executable link names
`initdb`; emulated x64's link names the native translation runtime. The x64 kernel
memory map nevertheless identifies executable pages from the exact initdb file,
including device/inode identity. Both child scopes and containers are absent.
The translation runtime's reported host path is unavailable inside the container;
that failed follow-up read and its cleanup are also preserved. Evidence:
`.local/linux-initializer-identity-observation-20261028/`.

Use an explicitly scoped emulation check with kernel-backed executable identity
and refusal controls before any signal. Do not accept argv alone, remove process
ownership checks, extend deadlines or claim physical x64 evidence. Reuse the exact
failed package for diagnosis, then run fresh complete package checks as required.

Resolved for initializer ownership by the explicitly enabled kernel-backed
translation check and actual native/emulated refusal controls. The exact failed
x64 package now passes the complete original WebView lifecycle in 123.264 seconds,
including held initialization, progress/cancellation/admission, offline relaunch,
surviving-process adoption and immediate postmaster recovery. Native cleanup,
failed-session absence, all 673 source bindings and independent container absence
are verified. Evidence: `.local/linux-x64-initializer-package-replay-20261028/`.
Production bytes and every original lifecycle assertion remain unchanged.
Release packaging and physical/minimum-runtime acceptance remain pending.

## D428: uncached verification invocation conflicts with the local cache option

Found 2026-10-28 during resource-handover verification. Both requested graph
invocations exit before running tasks because `--force` conflicts with the
local runner's explicit `--cache` option. The preceding formatting check also
rejects a trailing blank line in the defect update. Original logs and exit codes
remain in the isolated checkout's
`.local/linux-resource-handover-local-gates-20261028/`. Neither invocation is
counted as executed verification.

Resolved by formatting the document and using separate fresh local cache
directories through the unchanged supported runner. All twenty static tasks and
all five native tasks pass with zero cached tasks, in 12.063 and 85.137 seconds
respectively. The complete formatting check passes. No source rule, test, task
dependency or verification requirement changes.

## D431: isolated repack preparation attempts to change a copied input's mode

Found 2026-10-28 before the resource-preservation experiment executes its input
AppImage. The ordinary fixture account cannot change the mode of an input copied
into the container by its controller. Preparation fails with `PermissionError`;
no repack or application result is claimed. The failed script, complete log and
independent container absence remain in
`.local/linux-appimage-resource-preservation-20261028/`. A fresh correction copies
inputs into the ordinary account's owned working directory before setting their
executable mode. Keep the original resource-integrity checks and account scope.

Resolved in the fresh owned-directory scope. The ordinary account copies the
inputs into its own work directory, successfully extracts and repacks the image,
and retains all 699 verified database resource bytes plus 361 unchanged regular
files outside that tree. Repack takes 34.781 seconds. Collection and independent
container absence pass. Evidence:
`.local/linux-appimage-owned-resource-preservation-20261028/`. This resolves
preparation ownership only; mounted artifact and application proof are separate.

## D432: AppImage lifecycle prerequisite build fails without its compiler diagnostic

Found 2026-10-28 in the first actual AppImage application scope, after mounted
verification preserves all 699 database resources. Native credential fixture
compilation exits 101 before the application starts. The inherited test setup
captures compiler output but only its subprocess exception reaches the outer
log, so the precise cause is not yet established. The failed 33.954-second run,
source bindings, retained session, collection and independent container absence
remain in `.local/linux-appimage-arm-handover-20261028/`.

Reproduce the exact build with retained stdout/stderr and correct the verified
prerequisite before application evidence. Do not count mounted-file verification
as application execution or replace the original failure with a later pass.

Resolved for the prerequisite: the exact retained compiler run identifies checked
baseline generation as the failing build step. A fresh direct baseline command
then reproduces missing locked Zod. Frozen-lockfile installation makes the same
generator pass, and the exact native prerequisite build passes in 42.502 seconds.
The original compiler/generator failures remain in
`.local/linux-appimage-native-prerequisite-20261028/` and
`.local/linux-appimage-prerequisite-corrected-20261028/`. The corrected scope
reaches the actual AppImage UI and initializes its committed identity, then fails
a separate mount-lifetime assertion (D433). Both credential scopes, data/socket/
system paths, mounts and containers are absent. This resolves missing build
prerequisites, not the application lifecycle gate.

## D435: stopped-container collector assumes an unexecuted evidence directory exists

Found 2026-10-29 during authorized post-restart recovery. The first collector
requests the x64 scope's `.local` evidence directory, but release compilation
failed before package cases created that directory. Docker reports the missing
path and collection stops before any container removal. The original script,
failed receipt and error remain in
`.local/docker-capacity-recovery-20261028/`.

Resolved by retaining the complete stopped source tree and temporary state in
compressed archives, then reading every archived regular file to record its
hash without extracting it. Both source trees match all 673 expected inputs.
The same collection preserves available native evidence and selected compiled
artifacts, including empty files left by the original filesystem failure.
Ownership/image/no-mount checks precede removal; both exact containers are
independently absent. This establishes archival recovery and container absence,
not successful native cleanup or a passing original application scenario.

## D433: AppImage fixture assumes application exit immediately removes its mount

Found 2026-10-28 after actual AppImage admission, UI rendering and committed
database initialization pass. Killing the verified native application ends its
launcher, but the original FUSE mount remains while the database survives. The
fixture's immediate mount-absence assertion fails in the 14.719-second case.
Supported database cleanup then leaves no credential, database/socket/system
path or FUSE mount; independent container absence passes. Preserve the original
assertion, logs and failed result in
`.local/linux-appimage-prerequisite-corrected-20261028/`.

Measure ordinary surviving-mount handover on the next launch, including removal
after supported database shutdown. Separately test positively owned forced FUSE
detachment with a surviving server to establish the unavailable-path case. Keep
committed identity, exact resource verification, immediate bootstrap assertions
and independent cleanup; do not label fixture detachment as automatic runtime
behavior or count this failed case as passing.

The capacity-monitored replay on 2026-10-29 passes both handovers, then fails a
second immediate mount-absence assertion after supported application quit.
Native cleanup and independent container absence pass; all original source
inputs match. Preserve that failure in
`.local/linux-appimage-capacity-replay-20261029/`.

Resolved for the observed mount lifecycle by awaiting actual FUSE teardown with
the existing ten-second bound after supported quit. The fresh case in
`.local/linux-appimage-unmount-replay-20261029/` passes in 36.247 seconds after a
29.201-second native prerequisite. Four actual AppImage mounts cover ordinary
surviving-mount handover, an explicitly fixture-detached mount with the old server
still alive, immediate committed-identity bootstrap, supported shutdown and
offline relaunch. Both handovers change the authenticated server PID while
preserving identity and metadata. All 699 resource entries are checked on each
launch. Both credentials, data/socket/system paths, FUSE mounts and the session
are absent; all 673 source inputs match and the container is independently absent.
No bootstrap retry or arbitrary delay is added. This is ARM64 debug artifact
proof at glibc 2.35, not minimum-runtime, updater, production packaging or the
complete slow-start matrix. D429/D430 and their owning work remain open.

## D425: surviving Linux database retains an unavailable resource location

Found 2026-10-28 during actual ARM64 native relocation at glibc 2.34. After a
verified database starts, its supervisor is killed and the original resource
location is renamed while an identical verified resource tree exists at the next
location. Fresh supervision fails with `Local database unavailable` instead of
returning the committed identity. The original failure, unchanged source and
independent container absence remain in
`.local/linux-resource-relocation-prerequisite-20261028/`.

A fresh diagnostic preserves the same production source and lifecycle. A builtin
SQL query still succeeds, while new extension and bootstrap sessions fail because
`$libdir/pg_trgm` and `$libdir/plpgsql` cannot be found. Failed authenticated
adoption stops the old server through the supported path; a subsequent fresh
start returns the original identity and restores extension execution. All native
scopes and the container are absent. Evidence:
`.local/linux-resource-relocation-diagnostic-20261028/`.

Implement authenticated resource-location handover before using a surviving
server's unavailable modules. Preserve exact physical/installation authorization,
committed identity, data and credentials. Add refusal and restart regression
coverage. Renamed directories demonstrate the native failure but do not establish
actual AppImage mount/unmount acceptance; that packaged case remains required.

The current correction uses builtin configuration metadata before
module loading, preserves physical/installation authentication and requires the
exact expected server version. A single supported handover keeps the installation
lease across restart. All 23 ARM64 native cases pass, including successful
relocation, foreign-identity refusal and damaged-resource refusal. Independent
cleanup and unchanged production-source review pass. Subsequent API-version,
x64 and actual package verification continue; the finding remains open until
the correction's required evidence and review are complete.

Verified local commit `ad0c541` retains the reviewed handover. Both native
architectures, the later API controls, all twenty macOS regressions and both
ARM64 packaged modes pass with independent cleanup. Fresh x64 packaging and
further AppImage lifecycle evidence are interrupted by D434 filesystem I/O;
those failed scopes and incomplete cleanup remain explicit.

Resolved 2026-10-29 for authenticated resource-location handover at verified
commit `ad0c541`. Both native architectures, API-version controls, all twenty
macOS regressions and both ARM64 and x64 debug/release package modes pass.
The fresh x64 cases take 206.963/176.553 seconds and independently verify both
703-file artifacts, all 699 database entries and unchanged 673-input sources.
Actual ARM64 AppImage ordinary and forced-detach handover passes in 36.247
seconds with preserved identity/metadata. Supported native cleanup, session and
mount absence, and independent container absence pass. Evidence is retained in
`.local/linux-packaged-capacity-x64-20261029/` and
`.local/linux-appimage-unmount-replay-20261029/`, alongside the earlier native,
macOS and ARM64 package receipts. D429/D430, minimum GUI D216 and the remaining
03.3 acceptance obligations are separate and remain open.

## D434: local filesystem exhaustion interrupts two scopes and prevents Docker cleanup

Found 2026-10-28 during the fresh x64 package matrix and actual AppImage mount
lifecycle. Local free space becomes critically low. The x64 release compiler
cannot write an object file and exits 101 after 795.005 seconds; analysis and
debug compilation previously pass. Both package cases are unexecuted. The
AppImage scope passes its native prerequisite, then fails after 6.514 seconds
with filesystem I/O errors while recording a bootstrap/driver error. The original
application response and complete native state cannot be reconstructed from the
failed collection. Neither case passes.

The host-side failures, controller inputs and partial receipts remain in
`.local/linux-packaged-handover-x64-matrix-20261028/` and
`.local/linux-appimage-mount-lifecycle-20261028/`. Docker refuses in-container
execution, archive collection and container removal with filesystem/metadata
I/O errors. Both positively identified owned containers are reported dead but
remain present. Native cleanup and independent container absence are unavailable.
Do not interpret a dead state or the controller's exception as successful cleanup.

Verified copy-on-write deduplication preserves duplicate archive contents. A
per-entry-verified compressed archive preserves the rejected AppDir before only
its expanded copy is removed. Selected inactive compiler intermediates are also
removed while executables and reports remain. Reattempted owned process
observation, numeric-account execution, stop and guarded removal still fail
after space recovery. Evidence: `.local/linux-docker-io-recovery-20261028/`.

Docker Desktop recovery is required before further container work. The developer
has chosen to restart the computer, superseding the earlier Docker restart
approval question. The restart has not yet been verified. After recovery,
attempt remaining collection, remove only the two recorded owned containers and
independently verify absence. Preserve
any unavailable native evidence and use fresh source-bound scopes, with build
modes serialized and sufficient local capacity; never revive these failed runs.

Post-restart recovery on 2026-10-29 succeeds. Both stopped containers are bound
to their original IDs, owner labels and images, with no host mounts. Complete
source/temporary-state archives preserve all readable evidence, and both sets
of 673 source hashes match. Both containers are removed and independently
absent. The recovered AppImage evidence includes empty diagnostic files and an
empty native prerequisite executable; the original response/native cleanup
remain unavailable. Original failed receipts are unchanged. Docker's allocated
footprint falls by approximately 6.68 GiB; all original images, 38 volumes and
the unrelated running service are retained. The supported trim operation passes.
See `.local/docker-capacity-recovery-20261028/` and D435. Fresh serialized,
capacity-monitored application/package evidence remains required before this
finding is fully resolved.

Resolved 2026-10-29 for recovered Docker operation and bounded capacity
management. Fresh serialized x64 debug/release packages and actual ARM64
AppImage handover pass with complete native collection, cleanup, unchanged
source bindings and independent container absence. The x64 scope's minimum
observed host free space is 12.636 GiB; the 8 GiB stop guard never fires.
Evidence: `.local/linux-packaged-capacity-x64-20261029/` and
`.local/linux-appimage-unmount-replay-20261029/`. The failed original workloads,
empty recovered diagnostics and unavailable original native cleanup remain
failed/unavailable; the new results do not replace them. Retain 12 GiB admission,
8 GiB execution guard, serialized heavy builds and exact ownership-bound cleanup
for subsequent local scopes.

## D436: pinned upstream AppImage asset URLs require exact privacy review

Found 2026-10-29 when the Linux production-packaging draft adds pinned upstream
asset URLs. The source hygiene gate rejects four `github-account-url` lines for
the AppImage output plugin and runtime. The original policy and four rejected
findings remain in `.local/linux-appimage-production-preparation-20261029/`.
Do not broaden the global account-URL pattern or suppress arbitrary URLs.

Resolved for the source-hygiene finding after primary repository metadata
confirms both vendors are public upstream organizations. Four exceptions bind
only the reviewed rule, configuration file and exact line digest. Changed URLs
or locations remain rejected. Seven focused hygiene tests and twelve actual
filesystem controls pass; the source gate passes 554 classifications, 796 files,
five exact exceptions and 1,271 dependency licenses. This correction exists in
the isolated Linux checkout; it does not modify the root Windows draft's policy.
Actual production packaging remains unverified under D429.

## D437: production package checksum uses a newer Python-only API

Found 2026-10-29 in the fresh ARM64 production DEB run. The final artifact
checksum raises `AttributeError` because the worker's Python does not provide
`hashlib.file_digest`. The debug DEB step fails after 151.588 seconds; no
production result is accepted and subsequent modes do not execute. All 676
source inputs match. Source, package and diagnostic archives pass readback
verification; owned container cleanup and independent absence pass. Preserve
`.local/linux-production-packages-arm-20261029/` as failed evidence.

The Linux working correction streams SHA-256 in bounded blocks using the
existing shared checksum helper. Three actual filesystem controls verify an
empty file, a multiple-block file including its final partial block, same-size
tampering and missing-file failure. They pass locally. Fresh worker-runtime
execution and the full production package matrix remain required; no resource
trust, manifest or integrity assertion changes.

Resolved for checksum compatibility after all three controls pass under the
actual Python 3.10.12 worker and the production debug DEB passes every package
verification step in 143.026 seconds. All 699 resources and test-driver absence
verify. The following AppImage inventory failure is separate D438. Preserve
the original D437 failed run; this does not claim complete production packaging.

## D438: AppImage verification observes extractor-created directory modes

Found 2026-10-29 after the production debug DEB passes in 143.026 seconds. The
next AppImage step fails after 68.475 seconds because its extracted inventory
differs from staging. All 699 database files retain their expected hashes,
sizes and modes. The original failed image, extracted tree and 676-input source
archive are verified and retained in
`.local/linux-production-packages-arm-checksum-20261029/`; native container
cleanup and independent absence pass. Release does not execute.

An exact-artifact diagnostic in
`.local/linux-appimage-mode-confirmation-20261029/` confirms that the image's
SquashFS metadata stores directory mode 0755 while the runtime convenience
extractor creates mode 0700. Direct `unsquashfs` extraction preserves mode 0755.
The first diagnostic stops at the version-reporting command's exit status 1;
that failed preparation and complete container cleanup remain in
`.local/linux-appimage-mode-diagnostic-20261029/`. The fresh diagnostic passes
and its container is independently absent.

The working verifier now reads the filesystem at its validated image offset
with `unsquashfs`, retaining exact directory/file modes, link targets and byte
hash checks. It records both inventories before comparison. Thirteen actual
filesystem controls pass, including a new control that distinguishes directory
mode changes. Full production package replay remains required. Do not ignore
permissions or normalize away a real packaged difference.

Resolved for permission-preserving verification after the fresh production run
independently matches all 1,262 staged/extracted entries, including all file and
directory modes, 33 links and all 699 database files. The standard extractor
preserves the actual image metadata, and the new directory-mode control passes.
The subsequent artifact-privacy refusal is separate D439; no full AppImage
production or release-matrix pass is inferred.

## D440: GTK source preparation builds generated test resources in the source tree

Found 2026-10-29 during the same-version GTK privacy correction. All six
source-icon render checks pass and the library compiles, but the aggregate build
fails after 206.680 seconds when a test resource rule attempts to create a
symbolic link over an existing generated source file. Preserve the failed
recipe and full log in `.local/linux-gtk-privacy-build-arm-scoped-20261029/`.
No completed library/toolchain or product package is accepted from that build.

The distribution's build rules use a separate build directory. The fresh private
recipe follows that layout, retaining all features, hardening flags and test
build targets; no assertion or target is removed. Its source and recipe bindings
are in `.local/linux-gtk-privacy-build-arm-separate-20261029/`. Full compilation
and subsequent actual package/GUI verification remain required.

Resolved for source-build layout after the fresh separate-directory build
completes all enabled targets in 337.094 seconds. Vendor test targets compile;
the vendor tests are not executed. Independent library review and a verified
runtime image pass. Actual product GUI proof remains under D439. The original
failed in-source build remains preserved.

## D441: exact build-cache cleanup initially leaves the selected record

Found 2026-10-29 after preserving the completed GTK libraries in readback-verified
archives and preparing a separate runtime image. Removing the positively owned
compilation image succeeds. The first cache cleanup, restricted to its exact
record and an additional private filter, reports zero bytes and leaves that
record present. The independent absence assertion correctly fails. Preserve
`compiled-cache-removal.log` and the original observation under
`.local/linux-gtk-library-review-arm-20261029/`.

Resolved after a fresh ownership review verifies the same immutable record is
reclaimable and unshared. Cleanup targets only that exact identifier, succeeds,
and a new complete cache inventory proves its absence. The compilation image is
also absent. Compiled and stripped library bytes, source inputs, recipes, logs,
source-parent image and replacement runtime image remain available. No broad
pruning or unrelated resource deletion occurs. The corrected receipt is
`compiled-intermediate-recovery.json` in the same evidence directory.

## D442: local preparation wrapper assumes a nonexistent control filename

Found 2026-10-29 before cloud admission. The fresh Windows control wrapper
successfully runs nine groups, then exits 2 because it assumes the diagnostic
cleanup script has a `-controls` suffix. The existing script is
`check-diagnostic-cleanup.py`. The original failure log and partial review remain
in `.local/windows-native-interactive-authenticated-20261029/`; no cloud host
or remote workload is created by the failed local invocation.

Resolved by invoking the existing diagnostic cleanup and build-record scripts
by their actual names, followed by the six D421 encoding controls. All three
remaining groups pass. No source assertion, control count or admission gate is
removed; complete final preparation review remains required.

## D444: private capacity inspection assumes uniform host metadata shapes

Found 2026-10-29 during read-only capacity inspection. An initial cache traversal
assumes a non-null parent list; a later historical receipt scan assumes every
receipt is an object. Both reject before removal. A filesystem-clone preparation
then finds the host Python lacks the selected extended-attribute API. Its
portable attempt conservatively skips all attributed files and fails while
summarizing an empty selection. No historical evidence is replaced by these
failed attempts. Original recipes and observations remain in
`.local/migration-build-capacity-recovery-20261029/`.

Resolved with explicit nullable/object checks, the host's attribute inspection
command and initialized empty-selection accounting. A scratch control verifies
independent copy-on-write behavior. The corrected historical Linux pass verifies
268 exact duplicate replacements, including byte digests, ownership, modes,
modification times, extended attributes, absence of custom ACLs and independent
inodes. Every original path and content remains readable; subsequent writes to
a copy remain independent. The complete review is `linux-evidence-clone-review.json`
in the same evidence directory. This is storage recovery, not product acceptance.

## D421: diagnostic preparation encoding can exceed its collector limit

Found 2026-10-28 in read-only review of the pending Windows diagnostic workflow.
The producer accepts eight MiB of raw preparation evidence, encodes every byte
as hexadecimal and adds JSON. An admitted maximum input therefore exceeds the
collector's unchanged sixteen-MiB aggregate limit before other diagnostics are
included. An actual local boundary control reproduces this mismatch. No cloud
host is created and the failed no-host workflow is not revived.

A separate prepared helper uses base64, retains the eight-MiB raw bound and
checks the complete encoded output against twelve MiB. Six local controls pass,
including original rejection, exact maximum binary round trip, multiple/empty
files, Unicode names and both oversized input/encoding refusals. Original and
corrected helper hashes, complete source and results are retained in
`.local/windows-preparation-collection-bound-20261028/`. The sixteen-MiB collector
limit remains unchanged. Integrate this reviewed helper into a fresh workflow,
regenerate payload/source bindings and run actual Windows collection before
closing the finding. No remote or packaged acceptance follows from these local
controls; larger aggregate diagnostics remain a deliberate bounded refusal.

Resolved for bounded preparation collection after the fresh actual Windows run
encodes 476,500 raw bytes from eight preparation files into 635,521 bytes. The
complete output remains below both unchanged bounds, and every decoded byte
matches the independently verified final archive. Evidence is in
`.local/windows-native-interactive-authenticated-20261029/independent-failure-review.json`.
The subsequent ordinary publication failure is separate D447; no native crash
scenario or packaged acceptance is inferred.

## D443: clean-GTK AppImage build reaches the local capacity floor

Found 2026-10-29 in the fresh debug-only production scope
`.local/linux-production-packages-arm-clean-gtk-debug-20261029/`. The production
DEB passes in 146.977 seconds, then the AppImage step reaches the unchanged
8 GiB free-space floor. The controller stops only its positively owned container.
All 676 source inputs remain unchanged, source/evidence and available artifacts
are readback-verified in compressed archives, and independent container absence
passes. The overall scope remains failed; no AppImage result is inferred.

Recovery is in `.local/migration-build-capacity-recovery-20261029/`. Two inactive
native compiler trees are archived with per-entry verification before removal.
The GTK distribution source and patches are likewise archived before removing
the owned source-preparation image and its thirteen exact, unshared cache records.
The verified runtime image and compiled-library archives remain. A supported trim
passes without material savings. Further capacity recovery and a fresh admitted
AppImage scope are required; do not lower admission or execution floors.

Resolved for bounded package execution after the fresh admitted scope
`.local/linux-production-appimage-arm-memory-admitted-20261029/` passes the full
production debug AppImage verifier in 320.007 seconds. Disposable dependency
caches use bounded memory filesystems; artifacts and evidence remain persistent.
The lowest observed free capacity is 10,545,377,280 bytes, above the unchanged
8 GiB floor. No memory-limit or out-of-memory event occurs. All 676 inputs,
archival readback and independent container absence verify. Release and actual
GUI requirements remain separate; ongoing local capacity remains limited.

## D445: memory-cache preparation attempts runtime ownership changes without capabilities

Found 2026-10-29 in
`.local/linux-production-appimage-arm-memory-cache-20261029/`. The disposable
scope drops all capabilities, so its attempted parent-directory ownership change
is correctly denied. It fails before copying product source. The original
collector then cannot find the uncreated source tree and retains the stopped
container. Recovery archives the empty directories and injected init placeholder,
verifies all changed paths and independently removes the owned container. Earlier
recovery guards reject an unarchived init placeholder and unordered diff output;
those observations remain preserved.

A first image-preparation recipe treats a local content identifier as a registry
name and fails before building. Its recipe/log remain in
`.local/linux-gtk-runtime-arm-memory-preparation-20261029/`. The corrected recipe
binds the existing local tag to its exact image, creates ordinary-owned parents
at build time and retains all base layers. It passes in
`.local/linux-gtk-runtime-arm-memory-parents-20261029/`. No runtime capability is
added. An intermediate replay refuses below the unchanged admission floor before
creating resources. Fresh actual production proof is in
`.local/linux-production-appimage-arm-memory-admitted-20261029/`; follow its
receipt through collection and independent cleanup before closing this finding.
Only disposable dependency caches use bounded memory filesystems. Product
artifacts, logs and source evidence remain on persistent container storage.

Resolved for memory-cache preparation after the fresh ordinary-account image
and exact cache-mount ownership checks pass, followed by full production debug
AppImage verification, persistent evidence collection and independent container
absence. All capabilities remain dropped and container swap remains disabled.
Both failed preparation attempts and the pre-resource admission refusal stay
preserved; no full release matrix or GUI pass is inferred.

## D446: mounted-image teardown failure prevents a complete verification receipt

Found 2026-10-29 in the first actual production AppImage mount review. Its direct
unmount command returns nonzero during finalization, before the result is written.
The log retains the teardown exception but cannot establish the preceding full
verification result. The scope remains failed; available streams are collected
and the container is independently absent. Preserve
`.local/linux-production-appimage-mounted-arm-20261029/`.

Resolved in a fresh exact-artifact scope that retains the primary result before
teardown and signals the owned mount runtime to exit. All 1,262 entries, 699
manifest-bound database files, the GTK version and six corrected embedded icons
verify. The mount and runtime process are independently absent, followed by
container absence. No fallback unmount is needed. Evidence is in
`.local/linux-production-appimage-mounted-signal-arm-20261029/`. Actual application
GUI behavior and minimum-runtime proof remain separate obligations.

## D448: inactive native artifact archive assumes a remaining compiler fingerprint directory

Found 2026-10-29 during bounded local capacity recovery. The first archive recipe
requires a debug compiler fingerprint directory, but this previously cleaned
output tree retains packaged products and executables without that directory.
The guard refuses before writing an archive or changing any source output.
The original recipe and refusal receipt remain in
`.local/migration-build-capacity-recovery-20261029/`.

Resolved by positively identifying the disposable output tree with its standard
cache signature and expected compiled application. The corrected recipe records
all 15,835 entries, archives and reads back all 9,167 retained entries, and records
6,668 regenerable intermediate entries before removing the inactive tree. Every
executable and non-intermediate output remains recoverable from
`root-native-target-retained-artifacts.tar.gz`; all entry hashes remain recorded.
No tracked source or unrelated resource changes.

## D450: isolated signature verification exceeds the local socket path limit

Found 2026-10-29 while verifying the official ICU 79.1 source required for the
maintained minimum-GUI environment. All downloaded asset hashes match official
release metadata, but the public-key importer tries to contact its credential
daemon using an overlong private-directory socket path. The initial import fails.
A second attempt disables daemon startup but still fails the socket-path check.
Neither failure establishes signature verification. Both recipes and complete
streams remain in `.local/linux-minimum-runtime-source-preparation-20261029/`.

Resolved with a fresh short, private temporary verification keyring, automatic
credential-daemon startup disabled and no default keyring access. The release
archive and checksum signatures verify; the source matches the signed SHA-512.
The temporary directory is independently absent after its public keyring is
archived. Source compilation and actual minimum-runtime GUI proof remain pending;
D216 is unchanged. The passing receipt is
`icu-79.1-short-keyring-verification/review.json` in the same evidence directory.

## D449: ordinary GUI preparation cannot change the mode of a copied tool owned by root

Found 2026-10-29 in
`.local/linux-clean-gtk-appimage-lifecycle-arm-20261029/`. Docker copies the pinned
packaging tool as root-owned, and the ordinary preparation process is correctly
denied when changing its mode. The scope fails before repackaging or native tests.
All 676 source inputs remain unchanged, available evidence is collected, and the
owned container is independently absent. The original failure stays preserved.

A fresh scope in `.local/linux-clean-gtk-appimage-owned-tools-arm-20261029/`
verifies the input digest, makes an ordinary-owned copy, verifies that digest
again and then marks that copy executable. No capability or ownership policy is
relaxed. Follow the fresh result through package review, actual GUI lifecycle,
evidence collection and independent container absence before resolving.

Resolved after the fresh owned-tool scope passes full package privacy, all 1,262
inventory entries and the actual GUI lifecycle in 36.967 seconds. Four launches
map the corrected bundled GTK library. Ordinary and forced-detach handovers,
offline relaunch, native/session cleanup and independent container absence pass.
All 676 source inputs remain unchanged. Release/x64 and minimum-runtime
obligations remain separate.

## D451: local release mount extraction omits the archive executable mode

Found 2026-10-29 in
`.local/linux-production-release-mounted-arm-20261029/`. The canonical release
AppImage has mode 0755, but the local fixture writes its verified bytes without
copying that mode. The resulting 0644 working copy is refused before starting a
mount. The original exception and receipt remain; evidence collection and
independent container absence pass. The production package remains verified.

Resolved by extracting the exact artifact into a fresh scope and preserving its
verified archive mode as well as its bytes. All 1,262 mounted inventory entries,
699 database resources, the GTK version and six embedded icons pass. Runtime,
mount and container absence verify. Evidence is in
`.local/linux-production-release-mounted-mode-arm-20261029/`. This is actual
mounted release proof, separate from application GUI and minimum-runtime proof.

## D721 — Initial automatic-renewal lint rejection

The first automatic download renewal package graph rejects the initial value of
`cleanupResult` as an unused assignment. All fourteen new lifecycle cases pass in
that interrupted graph, but the graph fails after 7.455 seconds and is not a
complete verification result. Preserve `.local/backup-download-renewal-package.log`.
Remove the redundant initializer while retaining definite assignment in bounded
cleanup, then rerun the complete package graph and required root gates.

Resolution: remove only the redundant initializer. The complete corrected package
graph passes twelve tasks, four cached, in 12.214 seconds, including all 446
integration cases across 46 files and 21 component cases. Root checks pass seven
tasks, two cached, in 10.17 seconds; all 713 unit cases and the complete 114-file
per-file four-metric pure coverage gate pass. The nineteen lifecycle cases now also
exercise late begin/renewal responses, request-start deadlines, definite denial and
incorrect release correlation. No failure requirement was weakened.

## D722 — Export fragment fixture uses nonexistent import columns

Review of the unexecuted metadata SQL draft finds its oversized import fixture
uses `kind` and `preview` columns. The retained schema instead requires
`source_account_key`, `source_kind`, `currency` and `options`. Reuse the established
5 MiB import fixture shape before running the SQL suite. No test failure or
production schema defect is claimed from this draft finding.

## D723 — Metadata revocation fixture loses tuple element types

The first metadata root graph fails TypeScript checking because its revocation
case matrix infers a possibly absent error-message element. The package graph
passes all 450 integration and 21 component cases, but root verification is
incomplete after 6.869 seconds. Preserve `.local/backup-export-metadata-root.log`.
Keep the case matrix as literal tuples, then rerun the complete root graph before
SQL and browser verification.

Resolution for D722 and D723: the complete corrected root graph passes seven
uncached tasks in 12.007 seconds with 719 units and all 115 pure files at per-file
four-metric 100%. All 116 relevant SQL cases across nine suites pass in 186.80
seconds, including all twelve new metadata cases. The retained import fixture
produces the expected 4 MiB zero-row fragment and exact completed row/byte totals.
The original review finding and failed root log remain preserved.

## D724 — Sparse archive prototype contains forbidden prepended data

The three-entry private stored-ZIP64 composition prototype passes strict library
CRC/readback and system unzip validation. Its subsequent large-offset fixture places
one entry after a synthetic 4 GiB gap. The strict library reader correctly rejects
that gap as ambiguous prepended data. Preserve
`.local/bounded-zip-composition-large-offset.log`; do not relax strictness or claim
a valid large-archive pass. This is a prototype-fixture finding, not a captured-image
production failure.

Continue bounded archive work by verifying the encoded 64-bit offset and rebasing
one bounded per-entry view for strict library readback. Actual complete large-offset
and large-entry-count archives still require their own verification. The production
archive path is not implemented yet.

## D725 — Draft central-record minimum excludes the shortest canonical name

Review of the unexecuted bounded ZIP codec finds a minimum record length of 74
bytes. A ZIP64 `key.age` central record is 73 bytes. Correct the boundary and retain
an independent library-produced shortest-name fixture before claiming coverage.
No production archive was emitted by the draft.

## D726 — ZIP fixture default narrows the buffer type

The first combined ZIP package graph fails after 6.505 seconds because the test
tail helper infers an owned-buffer parameter from its default fixture, while a
mutation helper declares a general byte view. Preserve
`.local/portable-zip-package-first.log`. Explicitly accept the intended byte-view
parameter and rerun the complete checks; the interrupted graph is not a pass.

## D727 — Writer default uses split-disk sentinel markers

Inspection of the installed library during the interrupted package check finds
that its ZIP64 close defaults to split-disk sentinel markers even for one disk.
The new closed single-disk profile requires actual zero disk fields. Set the
public `supportZip64SplitFile: false` option explicitly; retain strict parsing
and verify emitted archives with the actual library and independent unzip.

## D728 — Archive integration fixture exceeds the TypeScript baseline

The second package graph fails after 10.457 seconds because the new test helper
calls file extraction without narrowing the library's directory union and uses
`Promise.withResolvers` outside the ES2023 baseline. Preserve
`.local/portable-zip-package-second.log`. Narrow the actual entry and use the
existing Promise constructor pattern. Keep the baseline and failure assertions;
rerun the complete package graph before claiming this increment verified.

## D729 — Multi-megabyte assertion exhausts the integration deadline

The third package graph passes 462 cases but the maximum-part test exceeds its
unchanged five-second deadline while comparing two 4,198,400-byte arrays through
the assertion renderer. Preserve `.local/portable-zip-package-third.log`. The
separate actual writer/readback diagnostic passes: 21.625 ms write, 10.566 ms
strict CRC readback and 3.839 ms independent SHA-256 comparison. Keep the deadline
and the full maximum-size payload; compare exact length and the complete byte
hash instead of expanding millions of assertion elements. Require the complete
corrected package graph before resolving the finding.

Resolution for D724–D729: retain the original invalid prepended-data fixture as a
strict rejection. Actual public-offset writing and canonical bounded rebased CRC
readback pass. Independent shortest-name fixtures cover the corrected 73-byte
record. The writer explicitly selects single-disk output. Corrected fixtures retain
ES2023 and the original five-second deadline; the maximum payload remains 4,198,400
bytes and its complete SHA-256 matches after actual strict CRC extraction.
The final package graph passes twelve tasks, three cached, in 11.873 seconds:
463 integration cases across 47 files and 21 components. All 730 unit cases pass;
117 pure files retain per-file four-metric 100%. All eighteen browser/database smoke
cases pass. Every original failed log remains preserved. D730 separately records
the interrupted scale controller; fresh bounded structure and independent unzip
validation pass for all 65,536 entries without erasing that observation.

## D731 — Pure snapshot fixture mutates the pre-copy buffer

Final review finds that the pure snapshot case passes a copied subview but mutates
its original source instead of that actual input. The real maximum-size integration
already mutates the passed buffer and verifies exact recovered bytes. Strengthen the
pure case to mutate the actual submitted subview, preserving both the coverage gate
and all production behavior. Rerun unit coverage and type checking; production scale
proof remains tied to unchanged runtime code and dependency inputs.

Resolution: the pure case now mutates the actual submitted subview. All 730 unit
cases and the 117-file per-file four-metric coverage gate pass again in a five-task
11.756-second graph. The explicit core type check passes in 3.152 seconds. Runtime
code and dependency hashes remain unchanged, preserving the actual container proof.

## D732 — Range-reader package lint includes diagnostic snapshots and unused loop bindings

The first range-reader package graph fails after 7.008 seconds on two unused
fixture iterator bindings and private completed diagnostic scripts inside the
workspace's lint traversal. Preserve `.local/portable-zip-read-package-first.log`.
Retain those exact diagnostic sources with a non-source snapshot suffix and make
the production test loops explicit, including exact names in the large-directory
case. Do not weaken lint rules or count the interrupted graph as passing.

## D733 — Prefix refactoring leaves exact central-record length rejection uncovered

All 735 units pass in the first range-reader root graph, but the per-file gate
correctly rejects 99.03% statements/lines and 97.91% branches in the refactored ZIP
codec. Preserve `.local/portable-zip-read-root-first.log`. Existing shortest-record
truncation stops at the minimum-size guard; add a truncated large record and an
appended small record to exercise exact prefix/body length disagreement. Keep the
100% per-file threshold and rerun the complete gate.

Resolution for D732 and D733: the corrected package graph passes all 473
integrations and 21 components in twelve tasks, four cached, 10.372 seconds. All
735 units and the 118-file per-file four-metric coverage gate pass in eight
uncached tasks, 11.477 seconds. Extra core type checking and platform lint/types
pass. Ten focused reader cases verify reuse after failed extraction. Both complete
production-reader scale cases and all eighteen browser/database smoke cases pass.
The original lint and coverage failures remain preserved; no rule or threshold is
weakened and no interrupted graph is counted as passing.

## D734 — Empty-Blob fixture omits the baseline constructor argument

The first storage-foundation package graph fails TypeScript after 10.795 seconds:
the empty-Blob cancellation fixture omits the required parts argument in the pinned
types. Its seven runtime cases pass, but the interrupted graph is not complete.
Preserve `.local/archive-storage-package-first.log`. Use an explicit empty parts
array and retain the baseline, cancellation assertion and complete verification.

## D735 — Draft close memoization can retain a synchronous failure

Review of the unexecuted access-handle wrapper finds that a synchronously throwing
close method can clear the pending-close field before its assignment completes,
leaving an already-resolved unconfirmed result cached. Schedule the close attempt
in a microtask so assignment precedes settlement. Verify that a later explicit
disposal retries and confirms cleanup; never report the failed first close as
confirmed. No production browser file was opened by the draft.

## D736 — Recovery error copy describes only keys when archive validation also uses it

Review of the browser archive boundary finds that `recovery_invalid` still tells
users only that a key could not be unlocked, although structural archive failures
use the same recovery error. Preserve the original finding and generalize the
English/Spanish copy to verification of recovery material, passphrases and files.
Also distinguish actual storage quota failures from memory allocation and generic
IO failures with complete localized copy. Advance the frontend version for this
shipped catalog change and verify existing recovery UI behavior.

## D737 — Browser storage fixture cleanup can mask a primary failure

The first package lint run after adding the actual-browser fixture rejects a throw
inside its cleanup finally block and an unused result initialization. A failed
close assertion could also prevent subsequent owned-directory removal. The draft
fixture now attempts each cleanup operation, records uncertain cleanup, and checks
the result after the protected operation without replacing its primary exception.
Verification remains pending.

## D738 — Initial browser archive capture failures lose their storage classification

Review finds that a RangeError while copying append input becomes invalid_input,
and an exception while capturing the initial File view escapes unsanitized. The
new boundaries classify allocation failures as recovery_memory and other native
read failures as recovery_failed, without native diagnostics. Focused failure
controls are added; verification remains pending.

## D739 — Initial actual-browser archive storage run fails snapshot and WebKit controls

The first Chromium/WebKit storage graph passes six Chromium cases but fails its
captured-File mutation case and all seven WebKit cases. The initial fixture emits
only a generic failed state, so it does not yet establish whether these are source,
lifecycle or browser-environment failures. Add bounded phase/error classification,
retain the failed run, and determine the cause before accepting browser behavior.
No storage or recovery acceptance advances.

D739 investigation: bounded diagnostics identify Chromium returning replacement
bytes through the captured File and WebKit rejecting getDirectory in an ephemeral
profile. The reader now owns the default exclusive native access handle throughout
all File ranges, closes on invalidation/disposal, and refuses stale use. Selected
external files must be copied to owned staging before this reader is used. Both
engines use isolated persistent test profiles, as required by the official
[browser-context documentation](https://playwright.dev/docs/api/class-browsercontext).
All fourteen actual-browser cases now pass, including blocked replacement writes,
original-byte reads, stale-source refusal and fresh reads after disposal. Full final
checks and review remain pending. The original failed runs are retained.

## D740 — Recovery smoke still expects the previous key-only error substring

The first storage-foundation browser/database smoke fails the English wrong-
passphrase assertion: the app correctly displays the new recovery-material copy,
but the fixture waits for the former "could not be unlocked" substring. Its Spanish
branch also contains the old wording. The earlier full-message search did not find
these partial assertions. Update both to the complete approved localized message,
retain wrong-passphrase rejection, secret clearing and later successful recovery,
and rerun the complete smoke gate without changing deadlines.

Resolution for D734–D740: all 741 units, 500 integrations, 21 components, fourteen
actual Chromium/WebKit storage cases and eighteen browser/database smoke cases
pass. All 119 pure files retain four-metric per-file 100%. The native read lease
prevents the observed replacement-byte failure. Persistent WebKit profiles exercise
actual OPFS support. Allocation, quota, late acquisition, cancellation and uncertain
close controls pass. Both wrong-passphrase smoke assertions require the complete
new localized message, preserving secret clearing and subsequent successful retry.
Original failed/interrupted graphs remain recorded; no deadline, threshold or
production safety check is weakened. Final runtime inputs retain frozen hashes.

## D741 — Draft browser index exposes caller-validation exceptions directly

Review of the unshipped index finds direct schema parse exceptions in its public
methods. Invalid identifiers, technical job metadata and entry names must return
sanitized invalid_input errors. The input boundary now maps those failures before
opening a transaction; a missing previously owned job produces cancelled. Actual
IndexedDB controls and the complete pure gate remain pending.

## D742 — Index policy extraction leaves an unused import and incomplete fixture control

The first index root graph stops in the platform build after 3.82 seconds because
DomainError remains imported after error classification moved into measured core
policy. Review also finds that the new lost-completion fixture fields were omitted
from its initial control object. Remove the unused import and initialize both
controls explicitly. No browser or unit pass is claimed from the interrupted graph;
complete verification remains pending.

## D743 — Browser index ports unnecessarily export their internal cursor type

The second index root graph fails the unused-export gate after 4.99 seconds.
ArchiveIndexCursor is used by the port signatures but has no direct public consumer.
Keep it internal instead of weakening the unused-export check. The interrupted
browser run passes only three cases; its fourth case is interrupted and 28 cases
do not run. No complete browser or coverage pass is claimed from that graph.

Resolution for D741–D743: all 746 units, 500 integrations, 21 components, 32 actual
Chromium/WebKit storage/index cases and eighteen browser/database smoke cases pass.
All 120 pure files retain per-file 100% across all four metrics. Native controls
verify sanitized invalid inputs, stale ownership, transaction commit/abort, bounded
cleanup and failure recovery. Internal-only cursor types remain private; no lint,
coverage, transaction deadline or failure assertion is relaxed. Original interrupted
graphs remain recorded and are not counted as successful browser or unit runs.

## D744 — Draft archive lock can retain its held flag after native request failure

Review of the unshipped lock lease finds that native request rejection after
acquisition invalidates work but leaves held true. Caller cancellation must retain
the lock through cleanup, while a rejected native request must clear ownership.
The native rejection handler now clears held separately and invalidates its signal.
Actual native lock-loss and cancellation controls remain pending.

Resolution: Native request rejection clears held and invalidates both ownership signals. Actual lock-loss controls pass in Chromium and WebKit; ordinary cancellation retains the lock through cleanup. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D745 — Inferred browser index invalidation signal cannot be named in declarations

The first ownership-marker coverage graph stops in platform declaration emission
after 3.685 seconds. The newly exposed inferred AbortSignal resolves to an internal
external declaration name under the pinned Node types. Give the public getter an
explicit AbortSignal annotation; retain the invalidation behavior and baseline.
No marker unit or coverage pass is claimed from the interrupted graph.

Resolution: The public index signal getter explicitly names AbortSignal. Declaration builds and types pass; actual owner/version-change signals invalidate consumers in both browsers. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D746 — Draft job resources omit pending writes and removals from ownership tracking

Review finds that the new job resource registry tracks native creation/acquisition
but not asynchronous write, flush or remove acknowledgments. Cleanup could otherwise
release its lock while a prior mutation can still settle. Track every such mutation;
a timeout or uncertain acknowledgment must retain metadata and native lock ownership
until a later confirmed retry or dedicated Worker termination. Native delayed-
mutation controls remain pending.

Resolution: The registry tracks all mutating acknowledgments. Actual delayed creation, acquisition, write, flush, close and removal controls retain ownership until Worker termination, then independently reclaim index and files in both browsers. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D747 — Draft cleanup state uses overwritten initial values

The first job package graph stops in lint after 4.792 seconds because both directory
and job cleanup initialize a closed flag that is always assigned in finally before
use. Replace those initial values with explicit boolean declarations. Preserve the
cleanup checks and lint rule; the interrupted graph is not a complete package pass.

Resolution: Both closed flags have explicit boolean declarations without overwritten initial values. Lint and all actual cleanup controls pass. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D748 — Repeated disposal of an old archive reader can clear a newer reader's slot

Review of the unshipped job session finds that every successful source disposal
clears the shared per-file reading flag. After a new source opens, disposing the
old source again could admit a third open and unnecessarily invalidate the job.
Each source now releases its slot only once. Verify that repeated old disposal
preserves the newer source and continues refusing a concurrent third open.

Resolution: Each reader releases its admission slot once. Both browsers verify repeated old-reader disposal cannot admit a third reader or invalidate the newer reader. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D749 — Captured nullable lock loses narrowing in job lifecycle closures

The second job package graph fails type checking after 4.062 seconds because its
lifecycle function declarations capture the nullable acquisition result. Retain
the explicit unavailable check and assign the narrowed result to a separate const
for those closures; do not weaken the types or use a non-null assertion. No complete
package or browser pass is claimed from the interrupted graph.

Resolution: A checked non-null acquisition is captured by the lifecycle closures. Builds, types and actual ownership/cancellation controls pass without weakening the lock contract. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D750 — Removed job file flag remains in its map declaration

The third job package graph stops after 2.178 seconds because removing the unused
started flag from each file state leaves it required by the map's inline type.
Remove the same unused field from that declaration; preserve all actual sealed,
opening and reading guards. No complete package pass is claimed from this run.

Resolution: The unused field is removed consistently from values and the map declaration. Package builds and types pass; actual sealed/opening/reading guards remain covered. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D751 — Native job fixture omits explicit byte-boundary types

The first fixture package graph passes five tasks but fails platform type checking
after 6.665 seconds. Its raw fixture writer accepts a potentially shared byte view,
and one readback assertion uses the public unknown result before narrowing. Require
private ArrayBuffer bytes for that writer and validate the readback view explicitly.
Do not weaken the production boundary; the interrupted graph is not a full pass.

Resolution: The raw fixture writer requires ArrayBuffer-backed bytes, and the public readback result is narrowed before inspection. Package types and complete native archive/hash readback pass. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D752 — Archive port exposes an unused storage interface

The first full job root graph stops at the unused-export gate after 5.195 seconds.
ArchiveJobStorage is consumed only inside its own port module; keep it private.
Three browser cases pass before interruption, one is interrupted and 66 do not run;
coverage is also interrupted. Preserve that run without claiming either full gate.

Resolution: The module-local storage interface is private. The unused-export gate passes in the complete root graph. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D753 — Failed job name reservation does not invalidate provisional file work

Review finds that the draft job forwards a failed IndexedDB name reservation without
invalidating its file lifetime. A lost commit acknowledgment cannot safely be retried
as if it rolled back. Invalidate the job on reservation rejection, preserve the
original classified error, and require independent cleanup. Verify a cancelled
actual transaction prevents subsequent file writes while cleanup still completes.

Resolution: Reservation rejection invalidates the file lifetime and rethrows its original error. Both browsers cancel an actual transaction, refuse the subsequent file write and complete independent cleanup. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D754 — Full browser job run finds unexpected existing orphan fixture state

The second root graph passes 749 units with complete pure coverage and 71 browser
cases, but WebKit job-orphan fails its seed preflight-absence assertion. The complete
graph fails after 77.84 seconds; the earlier focused 32-case job graph passed.
Retain both outcomes. Determine which synthetic directory already exists and whether
native profile isolation or fixture cleanup is responsible before changing behavior.
Do not weaken the absence preflight or claim complete browser verification.

D754 diagnostic: all three Chromium orphan repetitions pass, while all three WebKit
repetitions fail on the fixed partial-orphan fixture directory. The diagnostic graph
takes 10.034 seconds and independently finds zero retained temporary profile
directories. Profile-directory removal alone therefore does not establish OPFS
fixture isolation in this tested WebKit environment. Introduce a unique localhost
origin per case and explicit verified removal of only its two synthetic namespaces.
Keep all product foreign-file assertions and production nonrecursive cleanup intact.

D754 isolation attempt: Chromium passes all three unique-origin repetitions. WebKit
intercepts a same-origin blob URL and the fixture incorrectly rewrites it as HTTP,
so all three WebKit repetitions fail (10.674-second graph). Preserve native blob
loading and restrict HTTP fixture forwarding to actual HTTP requests. This failed
harness attempt does not establish product behavior.

D754 corrected isolation controls pass all six repetitions in 6.9 seconds, with a
10.896-second uncached graph. A separate guarded legacy-origin cleanup identifies
and removes eight synthetic fixture directories and independently verifies the
origin is empty. New tests also check initial namespace absence. Full checks remain
required before closing the finding.

Resolution: Unique localhost origins, native blob loading, initial namespace absence checks and explicit verified fixture namespace teardown pass all 72 combined cases. Three orphan repetitions per engine also pass. Guarded legacy-origin cleanup removes eight synthetic directories and verifies zero remain; zero temporary browser profiles remain after the run. The root cause inside WebKit profile storage is not inferred. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D755 — Browser teardown relies on absent DOM navigator declarations

The third full root graph stops at script type checking after 10.579 seconds because
the Node-oriented script configuration does not declare navigator.storage. Seven
browser cases pass, one is interrupted, 64 do not run, and coverage is interrupted.
Declare the narrow native fixture directory port in the browser spec; do not change
the shared library baseline or weaken type checking.

Resolution: The script declares only the native directory methods it uses. Root lint and types pass four uncached tasks in 6.746 seconds, followed by the complete nine-task root graph. See
[owned browser job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## D756 — Draft sweep omits an explicit generator completion type

The first sweep package graph passes five tasks but fails type checking after
7.395 seconds because the fixture's early iterator return requires a completion
argument. Declare the production async generator's completion as void, avoiding
the generic default and preserving the typed candidate result. Verify cancellation
and early return for both indexed and native directory iteration.

Resolution: The async generator explicitly completes with void. Builds/types pass; both browsers verify index and directory cancellation and early return. See
[browser archive assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## D757 — Draft discovery can yield a cleanup result after caller cancellation

Review finds that the sweep checks cancellation after yielding a cleanup result,
but not after the awaited reclamation. Cancellation during a native mutation can
therefore expose pending progress from an invalid lifetime. Check the lifetime
before either indexed or orphan cleanup yield. Verify actual native removal with
a withheld acknowledgment rejects the cancelled sweep while retaining its lock
until Worker termination and fresh reclamation.

Resolution: Both reclamation paths check the lifetime before yielding. Actual delayed native removal rejects the cancelled sweep, retains its lock, and permits independent fresh reclamation after Worker termination. See
[browser archive assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## D758 — Draft archive assembly reopens admission while failure cleanup is pending

Review finds that the assembler clears its busy flag in finally while asynchronous
failure cleanup can still be pending. Mark it failed synchronously before cleanup
so later work is refused. Also preserve an original directory-copy error when its
source close is uncertain; close failure must still fail an otherwise completed
copy. Verify failure cleanup and subsequent admission through the real browser path.

Resolution: The writer latches failure before cleanup and refuses subsequent work. Close status is checked after guaranteed disposal, preserving an earlier copy failure. Actual failure, cleanup and admission controls pass in both browsers. See
[browser archive assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## D759 — Archive composition loses classified destination errors

The existing single-entry ZIP writer maps every non-RangeError sink rejection to
recovery_failed, losing a valid recovery_storage or retry_later classification. The
draft assembler also treats its job's internal failure invalidation as caller
cancellation. Preserve strict classified platform errors through ZIP composition;
only actual caller/lifetime cancellation overrides the original failure. Verify
classified sink controls and real browser handles with injected native quota errors.

D759 verification: the second assembly package graph records 499 integration passes
and one classified-sink failure, completing unsuccessfully after 8.693 seconds.
The pinned ZIP writer adds a corruptedEntry field to an error crossing its sink
boundary, so strict parsing afterward still rejects the altered object. Capture a
validated private error copy inside the sink before the library annotates it; keep
the public error schema strict and preserve the original failed run.

Resolution: A strict private sink-error copy is captured before ZIP-library annotation. All 500 integrations pass, including classified sink controls; actual native-handle quota injection on archive and spool preserves recovery_storage and cleans staging in both browsers. See
[browser archive assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## D760 — Draft assembly does not compare sealed and newly leased file sizes

Review finds a gap between sealing each writer and acquiring its exclusive read
lease. The source checks its captured native size, but assembly also needs to bind
that size to the earlier seal result. Compare both spool and archive sizes after
read acquisition. Verify actual native appends injected immediately after close
are refused before returning a provisional archive source.

Resolution: Newly leased spool/archive sizes must match their seal results. Actual post-close native appends to each file are refused and staging is cleaned in both browsers. See
[browser archive assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## D761 — Draft spool cleanup throws from finally

The first combined assembly package graph stops at no-unsafe-finally after 8.044
seconds; integration execution is interrupted and no complete integration pass is
claimed. Record the confirmed close result in finally and check it afterward. An
existing copy error then propagates naturally while otherwise successful copies
still refuse an unconfirmed close. Keep the lint rule and cleanup guarantee.

Resolution: The close result is assigned in finally and checked afterward. Lint and all actual assembly controls pass without weakening cleanup or replacing an earlier failure. See
[browser archive assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## D762 — Large native directory proof exceeds the small fixture job deadline

The 2,600-entry complete archive proof passes in Chromium in 11.3 seconds, including
two bounded directory-copy windows, every extracted entry and eleven cleanup steps.
WebKit reaches the harness's 30-second whole-job deadline before reporting completion;
the graph fails after 46.989 seconds. Preserve that failed result. Give only this
explicit scale fixture a 120-second whole-job deadline and 140-second test allowance
so its actual completion time can be measured. Production per-operation and cleanup
deadlines, all integrity assertions, entry count and copy bounds remain unchanged.
This is not a throughput acceptance claim.

Resolution: The explicit scale fixture passes in both browsers with unchanged production deadlines and integrity assertions. Every one of 2,600 entries is recovered; native directory copying uses two bounded windows and metadata cleanup takes eleven bounded steps. The complete 104-case browser run also passes. The initial timeout remains failed evidence. See
[browser archive assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## D799 — Theme validation fixtures omit a retained field

The first constraint/reference graph reports 25 passes and four failures in 15.98
seconds. Two failing controls construct personal themes without the retained
`search_text` field and therefore fail exact row validation before reaching native
JSONB or selected-asset checks. Include that field; do not weaken the exhaustive
wire profile or bypass staging. All sixteen existing staging controls pass.

## D800 — Positive native-constraint fixtures violate existing name uniqueness

The first constraint/reference graph's other two failures create distinct account
or category IDs with the same names. Existing native indexes require case-insensitive
name uniqueness within a budget, and the temporary copies correctly preserve those
indexes. Give positive fixtures distinct names, retain duplicate bank-account
rejection, and add an explicit case-insensitive name rejection control.

## D801 — Native constraint conversion can silently round imported quantities

Review of the draft native validation finds that PostgreSQL numeric typmods can
round before domain and table checks. A source quantity with nine fractional digits
can become an eight-digit value while every native constraint still passes. Add an
independent native-conversion control and require rejection of that changed value.
Preserve legitimate native scale and exact source values; do not impose a new
application data quota or treat passing constraints alone as a lossless conversion.

The targeted regression fails once with fourteen unrelated cases skipped in 2.25
seconds. Independent native conversion confirms `0.123456789` becomes
`0.12345679`, while the draft validator incorrectly accepts it. The corrected
conversion comparison rejects value changes before insertion; exact row counts
make rejection atomic. Valid eight-digit values and unchanged trailing-zero scale
remain accepted. The final frozen graph passes all 70 checks across six suites; fifteen constraint/reference controls include changed-value refusal and exact-value acceptance.

D799 and D800 are corrected by complete theme fields and distinct positive fixture
names. Actual case-insensitive uniqueness has an explicit rejection control.
D801 is corrected by comparing original native values before insertion and requiring
exact inserted counts. All 70 frozen database checks pass in 48.16 seconds.

## D802 — Native restore validation requires an intentionally excluded bank credential

Mapping review finds that captured bank connections retain their source `ready`
state while deliberately excluding `secret_ref`. The native temporary copy's
ready-state constraint requires a non-null credential reference, so a legitimate
captured row can be rejected before mapping. Preserve the source wire fields and
all native constraints while validating the excluded credential's original
presence separately inside temporary storage. Never restore a credential or
permit an outbound request from this validation. Publication must still require
fresh authorization. An actual captured ready-connection regression is added.

The first mapping graph records nine passes and three failures in 4.90 seconds.
The actual captured ready connection fails with `EB_RECOVERY_INVALID`, confirming
this boundary. Two other failures are tracked as D803. A fixed non-secret sentinel
will model original credential presence only inside the disposable native copy;
wire staging and live rows must remain unchanged.

## D803 — Composite restore keys omit the selected-budget reference disposition

The first mapping graph's exhaustive key-profile control finds one unsupported
component. The cross-source user-budget-sort control also fails. Its budget key
references budget access, which is deliberately excluded from the archive and
classified as a selected-budget dependency. Handle that disposition explicitly
using only the selected staged budget's allocated ID; do not import access grants
or resolve it from the live destination. Preserve the exhaustive control.

D802 is fixed by a non-secret sentinel confined to the disposable native constraint
copy, preserving all source fields and ready-state owner checks. D803 explicitly
maps selected-budget keys without importing access. The corrected intermediate
graph passes 44 checks across three suites in 22.12 seconds. The final frozen graph
passes 84 checks across seven suites in 52.88 seconds; fourteen mapping controls
include actual captured bank/receipt records, exact large integer keys, concurrent
ID equality, changed-selection refusal and rollback/cleanup boundaries.

## D804 — Multi-source fixture rewrites metadata after encoding its rows

The first historical mapping graph records forty passes and one failure in 20.38
seconds. A multi-budget fixture replaces a source ID in generated SQL, changing
the manifest while leaving already-base64-encoded row IDs unchanged. Staging
correctly rejects the scope mismatch before historical mapping. Make source scope
an explicit fixture input before row encoding; retain the duplicate-old-ID,
distinct-source-budget assertion and strict source binding.

## D805 — Historical purge control does not assert its first transaction count

Review finds that the first historical purge result is selected but its output is
not asserted by the shared last-result helper. Later calls enforce the bound, but
that does not prove the first removal. Assert exactly 256 removed records, the
discarding state and 44 remaining identities before draining the rest. Preserve
the existing total cleanup and per-transaction assertions.

D804 is corrected by explicit source scope before manifest and row encoding.
D805 now asserts the first transaction's exact count, state and remainder. The
corrected graph passes 57 checks across four suites in 28.27 seconds; final frozen
verification passes 96 checks across eight suites in 58.73 seconds, including all
twelve historical identity controls. Original failed evidence remains preserved.

## D806 — A normal edit must replace an inert last-modifier attribution

Review of the new inert actor alternatives finds that existing account commands
set the current authenticated last modifier. If an imported inert last modifier
remains alongside it, the new mutually exclusive actor constraint rejects that
legitimate edit. Add an actual authenticated account-command regression and clear
only the superseded inert alternative when its live actor changes. Keep insert
ambiguity, explicit conflicting alternatives and all permission checks rejected.

The first attribution graph records 39 passes and one failure in 19.97 seconds
(20.367-second graph). The real authenticated account edit fails the new actor
exclusivity CHECK, confirming the transition gap. The correction must preserve
the current actor supplied by the command and remove only its superseded inert
alternative; inserts with both alternatives must remain invalid.

## D807 — Missing-budget attribution test uses an independently invalid audit action

Review during the full database run finds that the new missing-budget rejection
fixture uses `member-joined`, which is not a valid access-audit action. Its expected
CHECK failure could therefore come from the action constraint instead of the
intended attribution scope check. Use a valid `grant` action and rerun the focused
control after the frozen full graph completes. Keep the production constraint
and the full run intact; no passing scope claim depends on this ambiguous case.

## D808 — Unchecked shopping items permit an inert historical checker

Review of inert actor alternatives finds that the original shopping checked-state
constraint only checks the live checker. An unchecked row can retain a historical
checker, and unchecking a restored item does not clear that superseded attribution.
Extend the invariant to both alternatives and clear only an unchanged historical
checker on an actual checked-to-unchecked transition. Preserve unrelated historical
creator and assignment fields and reject ambiguous explicit alternatives.

D806 resolution: native field reads and a private transition trigger clear only an
unchanged inert alternative when an authenticated command supplies a new live actor.
The corrected graph passes all 44 attribution/account checks in 57.18 seconds
(57.454-second graph), followed by the complete 1,396-check database run. Explicit
conflicting alternatives remain rejected.

D807 resolution: the fixture now uses valid action `grant` and requires the exact
`ck_access_audit_actor_id_attribution` diagnostic. Its focused corrected run passes;
the earlier ambiguous fixture is not used as missing-budget proof.

D808 reproduction records ten passes and one failure in 4.09 seconds (4.423-second
graph): unchecked inert checker insertion unexpectedly succeeds. The corrected
CHECK covers inert checkers and the transition trigger clears only a superseded
unchanged checker on unchecking. An unrelated update retains microsecond timestamp
precision; creator and assignment remain intact; conflicting explicit new checker
is rejected. All 119 affected checks across nine suites pass in 84.87 seconds
(85.122-second graph). The earlier full graph preceded these final narrow changes;
its frozen file binding is retained separately. No failure or deadline was hidden.

## D809 — Identity collision checks depend on allocation order

Review of new actor allocation finds that it checks prior resource/historical
allocations, while earlier resource and historical allocation routines do not
check the new actor table. Ordinary resource allocation also misses prior inert
historical aliases. Forced-ID controls must cover both allocation orders and
reject collisions transactionally while preserving intentional selected-row reuse.

D809 reproduction: all three reverse-order controls fail, with fourteen passing
cases, in 6.80 seconds (7.066-second graph). Earlier actor bindings admit a later
historical/resource allocation and earlier historical aliases admit later resource
allocation. Each failed control requires a precise conflict and checks rollback.

## D810 — One-shot UUID collision is consumed by native validation

The first D809 correction passes 41 checks and fails two later-resource collision
controls in 17.36 seconds (17.645-second graph). Review finds their one-shot UUID
replacement is consumed by native validation's temporary relation name before
resource allocation. This does not exercise the intended collision. Inject the
collision directly on the actual staged destination update, preserving normal
validation and other IDs. The first D809 historical-after-actor failure remains
valid reproduction; its two later-resource failures are not allocation-gap proof.

## D811 — Staging privilege inventory counts omit actor mapping additions

The first wider actor graph passes 123 checks and fails the staging table-count
assertion in 69.08 seconds (69.363-second graph): actual seven protected tables
are compared with the prior expected six. Update the exact counts to seven tables
and fifteen hardened private routines. Keep RLS, invoker, search-path and all-role
privilege assertions intact. The complete independent privilege matrix already
passes; rerun the affected staging suite after this test-only correction.

D809–D810 resolution: resource allocation now checks actor and historical bindings;
historical allocation checks actor bindings. Intentional selected-row reuse remains
valid. The corrected resource-collision fixture injects its ID into the actual
staged account destination update, leaving temporary relation naming unaffected.
All 43 actor/history/mapping checks pass in 16.89 seconds (17.171-second graph),
including both reverse allocation orders, source-ID/live/staged/history collisions,
exact replay and rollback. The ambiguous one-shot controls remain documented as
fixture failures, not proof of an exercised collision.

D811 resolution: exact expected table/routine counts are seven and fifteen, with
all RLS, invoker, search-path and principal assertions preserved. All sixteen
staging checks pass in 9.81 seconds (10.100-second graph). The runtime files remain
byte-identical to the wider graph; only this test changes. No database graph is
misrepresented as an uninterrupted 124-pass run.

## D812 — Two budget references are carried through composite foreign keys

The first projection graph passes ten cases and fails three in 5.19 seconds
(5.546-second graph). Its complete UUID inventory reports two unclassified fields:
occurrence-change flow ID and receipt-posting-line receipt ID. Their foreign keys
bind through schedule/line/posting composite columns rather than directly targeting
the parent ID. Actual occurrence projection consequently rejects a valid captured
row. Add explicit scoped parent mappings and verify actual captured child rows;
do not infer that a reference is absent because its FK target column is not `id`.

## D813 — Native history projection fixture supplies null derived search columns

The same first projection graph reaches the native history CHECK probe, then fails
NOT NULL on `search_text`. The fixture expands a whole record from retained fields,
which explicitly replaces omitted derived columns with null. Use an explicit retained
column list on a native copy with defaults so derived search columns receive their
native defaults. Keep history snapshot/reference CHECKs and exact scalar values intact;
this fixture is not proof of final live search regeneration or financial publication.

D812 resolution: explicit scoped mappings cover occurrence flow and receipt-posting
parent IDs. The complete UUID inventory is now classified; actual captured occurrence
and receipt-posting-line controls verify all remapped parent and child references.
D813 resolution: the native history probe inserts only retained columns into a copy
with native defaults, preserving all reference/snapshot CHECKs. Derived search
regeneration remains a publication obligation, not a claimed result of this fixture.

The corrected thirteen-case graph passes in 4.73 seconds (4.987-second graph), then
all seventeen expanded projection cases pass in 5.85 seconds (6.122-second graph).
Final frozen verification passes all 141 checks across eleven suites in 75.21 seconds
(75.479-second graph). Original failures and findings remain preserved.

## D814 — Replay offset distance narrows before its operational bound

Review of the new durable projection helper finds that the difference between two
safe-bigint offsets is initially assigned to a 32-bit counter before comparing it
with the 64-row replay window. A sufficiently large old cursor could overflow that
counter. Keep the difference as bigint through the bound check. No billion-row
runtime reproduction is claimed; verify ordinary, stale, ahead and unsafe cursors
alongside the native schema and type checks.

## D815 — Projection local variable conflicts with the staged payload column

The first durable projection graph passes three cases and fails nine in 10.97
seconds (11.343-second graph). Actual updates report SQLSTATE 42702 because the
local variable `payload` conflicts with the original staged column of the same
name. Rename the local projected-row value explicitly; preserve PostgreSQL's
ambiguity checking rather than changing variable-conflict settings. Repeat the
bounded write, rollback, replay, independent-session and concurrency controls.

D814 resolution: the offset difference remains bigint through the 64-row check;
no narrowing conversion precedes the bound. Actual cursor controls cover ordinary,
stale, ahead, maximum-safe, unsafe and null inputs. The large-record arithmetic
finding is resolved by type review, not a claimed billion-row runtime test.

D815 resolution: the local value is explicitly named `projected_row_value`, leaving
the original `payload` column and PostgreSQL ambiguity settings intact. All twelve
corrected durable controls pass in 10.22 seconds (10.485-second graph). Final frozen
verification, including the additional selected-group replay check, passes all 154
cases across twelve suites in 86.55 seconds (86.908-second graph). Original failed
evidence and findings remain preserved.

## D816 — Projected row provider initially uses an unsupported raw record return

Review before database execution finds that the initial private provider returns a
record table, while the exact raw-catalog renderer deliberately supports scalar
results and scalar sets. Keep the existing validated JSON boundary by returning
JSONB envelopes as a set and unpacking named fields inside the native validator.
Do not weaken catalog validation or bypass raw-type generation. No failed runtime
or type-generation run is claimed for this design correction.

## D817 — Exact-JSON native probe alters a table with queued deferred checks

The first projected-native graph passes thirteen cases and fails one in 5.98 seconds
(6.285-second graph). The exact nested-number fixture adds its CHECK after inserting
a source identity, while that table has pending deferred trigger events; PostgreSQL
correctly refuses the ALTER with SQLSTATE 55006. Install the synthetic exact-value
CHECK before inserting its fixture. Preserve deferred relationship enforcement and
verify the same constraint on the projected native copy.

## D818 — Quantity-rounding probe also has an invalid size-field pair

Review of the first projected-native graph finds that its quantity probe begins
with null size unit/provenance, then changes only quantity. A rejected native copy
could fail the size-pair CHECK independently of rounding. Start with a valid typed
size and unit before introducing excess fractional precision. Preserve the exact
native typmod comparison; do not claim rounding proof from the ambiguous fixture.

D816–D818 resolution: the provider now returns scalar JSONB envelopes compatible
with the exact catalog renderer. The synthetic exact-value CHECK precedes deferred
fixture writes. The size precision probe starts with valid size unit/provenance,
then introduces only excess precision. All fourteen corrected native controls pass
in 5.59 seconds (5.863-second graph); the final expanded graph passes all 168 cases
across thirteen suites in 96.87 seconds (97.150-second graph). Both raw catalogs
regenerate. Original failures remain recorded; no SQL or catalog guard is weakened.

## D819 — Initial projection wrappers assume the lease helper returns a row

Pre-execution review finds that the first scope-dispatch and compatibility wrappers
assign the lease helper's UUID return to a session composite. Authorize through the
existing helper, then read the locked session explicitly. No runtime failure is
claimed for this correction; preserve the helper's established return contract.

## D820 — Complete personal fixture uses an unsupported photo provenance

The first combined personal/projection graph passes 36 cases and fails four in
24.80 seconds (25.129-second graph). A staged diagnostic narrows all four failures
to source-native validation before mapping. The shared complete fixture marks a
photo as typed, while the native photo provenance accepts only camera-read or
remembered evidence. Correct the synthetic fixture to camera-read; retain the
native constraint and the original failure evidence.

## D821 — Initial scope wrappers can acquire selected locks out of order

Review finds that the new compatibility and dispatch wrappers lock the requested
stage before calling the selected-group helper. Opposite target requests could
acquire selected stages in inconsistent order. Use the existing complete-group
selection helper first so every wrapper follows its stable lock order. No observed
deadlock is claimed; add concurrent cross-target controls without weakening leases.

## D822 — Composite restore keys can choose a reference to the wrong parent column

The next native financial trial's expanded draft passes twenty controls and fails
one in 8.13 seconds. A staged diagnostic isolates durable projection before the
trial: a valid schedule-position key sees both its schedule foreign key and the
history-membership composite reference. The key helper selects the latter merely
because it contains schedule_id, then refuses because its allocated parent ID is
history_id. Filter candidates by the corresponding target id column before selecting
a reference. Preserve the full selected/composite checks and add captured historical
schedule membership as a regression. The current full graph stays on frozen bytes;
its result must remain distinct from final corrected focused proof.

D819–D822 resolution: lease wrappers retain the UUID helper contract and authorize
complete selections in stable lock order. The synthetic photo fixture uses supported
camera-read provenance. Key resolution chooses the reference whose corresponding
parent column is the allocated ID, preserving all selected/composite validation.
The initial full graph passes 1,474 cases across 77 suites in 1,114.47 seconds;
the corrected final graph passes all 185 affected cases across fourteen suites in
101.20 seconds. Captured schedule/history/position mapping and concurrent cross-target
projection/validation pass. Both raw catalogs regenerate; existing deadlines and
constraints remain intact. The full initial run and earlier failures remain distinct
from final corrected proof.

## D911 — Authenticated recovery can emit an image before later source rows

The new ordering control reorders an authenticated archive to put its image first.
The unchanged recovery engine emits that image at position zero while the last data
callback is position four. The focused run fails one control with twenty unselected
cases in 3.70 seconds (5.924-second graph). Preserve the original assertion and
`.local/restore-image-order-counterexample.log`. Defer bounded encrypted image
descriptors until all source rows and required projection work finish; do not hold
whole archives or plaintext images in memory or temporary files.

Resolution: bounded encrypted descriptors now defer images until complete source
rows and cooperative projection. All 44 affected integration and sixteen native
browser delivery cases pass. The original counterexample remains recorded; see
[ordered recovery evidence](../plans/migration/evidence/05.5-restore-image-order.md).

## D912 — First ordered-recovery draft violates cleanup and callback lint rules

The first build graph passes four tasks and fails platform lint in 3.472 seconds:
optional iterator access is split ambiguously, cleanup throws from finally, and a
fixture callback parameter is unused. Separate iterator creation, preserve the
original projection error while collecting any closure failure, and throw after
cleanup. Type the fixture callback signature separately from its parameter-free
implementation. Do not disable lint rules. Integration execution did not begin.
Original log: `.local/restore-image-order-build-first.log`.

Resolution: separate iterator creation and typed fixture signatures satisfy lint;
closure errors are collected outside finally while retaining the original failure.
The expanded build and integration controls, including stalled closure and original
error preservation, pass. No lint rule or deadline was relaxed.

## D913 — Restore projection accepts a nonterminal response without progress

The new coordinator control supplies a structurally valid projecting result with
zero processed rows and an unchanged offset. The existing pure boundary accepts it,
so a consumer can repeatedly reset its per-request deadline without advancing. The
focused run fails one control and passes seven in 218 ms (4.637-second graph).
Preserve `.local/restore-coordinator-progress-counterexample.log`. Require positive
progress for nonterminal projection, keeping the valid empty terminal case.

Resolution: Nonterminal projection now requires positive progress; the valid empty terminal result remains accepted. All pure controls meet the unchanged full coverage gate. See
[coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## D914 — First coordinator fixture build uses an undeclared error and widened entity

The first package graph passes five tasks and fails platform test typing in 7.977
seconds. An active-job fixture uses `conflict` instead of the established
`version_conflict` code, and a mismatch fixture widens its entity to arbitrary text.
Use the existing code and retain literal tuple types; do not weaken production
schemas or suppress type checks. Integration execution had not begun. Original log:
`.local/restore-coordinator-first-build.log`.

Resolution: The fixture uses the established version conflict code and literal entity types. Corrected package typing, lint and integration controls pass without suppression. See
[coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## D915 — Final ordering evidence wording triggers the provenance marker guard

The first coordinator static graph passes four tasks before hygiene rejects one
line in the prior ordering evidence. Its passive audit wording matches the existing
provenance-marker rule even though the sentence describes a local check. Coverage
is interrupted, not passed. Rephrase the sentence without changing policy or adding
an exception. Run final source hygiene after all evidence edits. Original log:
`.local/restore-coordinator-static.log` (8.681-second graph).

Resolution: The audit sentence is rephrased with no rule or exception change. The final source/artifact hygiene gate runs after all documentation edits. See
[coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## D916 — First full coordinator SQL fixture fails before expected restore outcomes

The first real SQL graph passes all nineteen existing staging controls, but both
new coordinator scenarios return `invalid_input` instead of publication and the
expected incomplete-row refusal. The graph finishes in 11.396 seconds (11.14-second
suite duration). Determine whether the cause is fixture bootstrap, client
composition or SQL before claiming the complete path. Preserve
`.local/restore-coordinator-sql.log`; do not weaken restore assertions.

D916 diagnostic follow-up: three preserved diagnostic graphs establish that the
first failure is group selection and the second is the intended incomplete-row
finish. The large account description exceeds the established 1,000-character
constraint; shorten each synthetic description while keeping the part larger than
64 KiB. The shared SQL error mapper also lacks the explicit invalid/expired restore
codes and falls back to generic input errors. Add their existing product error
codes and focused mapper controls. Diagnostic-only extra error properties are
rejected by the strict platform error boundary; remove those properties and debug
output after diagnosis.

D916 corrected SQL follow-up: both stages now project independently, and review
correctly refuses the synthetic unlocked-currency guard despite existing accounts.
Use the guard produced by real account creation in the fixture. The incomplete-row
case now reaches its expected refusal and cleanup; its live-count assertion must
compare the value before and after that case rather than depend on an earlier test
having succeeded. Preserve the 7.473-second failed graph and its 7.20-second suite
run in `.local/restore-coordinator-sql-corrected.log`.

Resolution: The synthetic descriptions and currency guard now match native constraints. Explicit invalid/expired SQL restore codes preserve product errors. The corrected 21-case SQL graph passes, including independent unchanged-data and cleanup assertions. Diagnostic output and extra error properties are removed. See
[coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## D917 — Coordinator draft confuses selection totals with per-stage projection

Review of the actual SQL functions shows selection counts the complete group while
projection advances one selected stage. The draft compares these unequal totals,
projects only one peer, and restarts retries at zero even when multiple batches
already committed. Read exact scoped stage status, validate its immutable selection
and bounded position, resume from committed progress and project every selected
archive. Add actual grouped SQL and interrupted/replayed projection controls. Do not
weaken row totals or permit replacing a selection.

Resolution: Exact scoped status supplies each stage's committed projection position and row count. Both peers project before review; paused and completed retries preserve committed progress. Grouped SQL publication and targeted resume controls pass. See
[coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## D918 — First resume correction makes the selection array readonly

The first resume build passes two tasks and fails the platform's mutable request
contract in 4.571 seconds. A whole-object literal assertion incorrectly makes the
copied selection array readonly. Keep only the operation literal fixed; preserve
the existing request schema. A preceding guarded fixture edit refused a mismatched
text anchor; the incomplete patch is not verification of the intended controls.
Original build log: `.local/restore-coordinator-resume-build.log`.

Resolution: Only the operation is fixed as a literal, leaving the copied selection array compatible with the existing strict request contract. Corrected six-task build and later final package graph pass. See
[coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## D919 — An idle restore progress iterator retains owned plaintext after cancellation

A focused control consumes one chunk, retains the iterator and ends its session.
The draft waits for generator closure before wiping its owned plaintext copy; the
copy remains nonzero immediately after cancellation. One focused case fails with
seven unselected controls in 837 ms (2.926-second graph). Preserve
`.local/restore-coordinator-idle-counterexample.log`. Bind erasure directly to the
held lifetime as well as guaranteed generator cleanup, without altering caller-owned
input or letting another write continue under cancelled authority.

Resolution: Cancellation directly erases the owned copy even while the iterator is suspended. Closure also removes the listener and erases the copy; caller bytes remain intact. All 32 final affected session/writer/browser controls pass, including the original counterexample. See
[coordinator evidence](../plans/migration/evidence/05.5-restore-coordinator.md).

## D920 — First recovery Worker build rejects two inferred types

The first runtime build passes two tasks and fails the platform type check in
4.936 seconds. The append generator exposes the full staging-request union, while
the strict Worker request correctly accepts only append operations. A cleanup
variable modified by an asynchronous callback also remains incorrectly narrowed
to its initial value by the compiler. Check the operation at the effect boundary
and keep asynchronous cleanup state in an explicitly typed holder. Preserve
`.local/recovery-worker-runtime-build.log`; this failed build is not verification.

Resolution: The corrected Worker narrows append operations at the effect boundary and holds asynchronous cleanup state explicitly. Final package/type checks pass. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D921 — Native recovery fixture has two type-check failures

The first native fixture build passes five tasks and fails in 8.007 seconds. A
known-present synthetic budget stream needs explicit narrowing after the map
inventory check. An assertion that no images have transferred before the second
pass narrows a callback-mutated counter to zero beyond that pass. Preserve the
runtime assertions and make the later numeric read explicit. Original log:
`.local/recovery-worker-native-build.log`.

Resolution: The fixture retains exact row and image assertions with explicit safe narrowing. Actual two-pass image recovery now passes in both engines. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D922 — Image acknowledgment revalidates a detached transfer buffer

The first native recovery graph passes 22 controls and fails six successful-image
paths across Chromium and WebKit in 1 minute 39.905 seconds. Cancellation,
sign-out and changed-root refusals pass. The Worker validates and transfers an
image, then attempts to validate the whole original request again when its reply
arrives. Native transfer has detached that request's buffer. Keep complete request
validation before transfer and validate reply correlation using only the validated
request's operation, job ID and sequence. Add an actual buffer-transfer regression
control. Preserve `.local/recovery-worker-native.log`; split the fixture's combined
terminal assertion so future failures identify the failing boundary.

D922 counterexample: an initial direct test invocation used a nonexistent package
configuration and ran no tests; retain `.local/recovery-worker-counterexample-startup.log`.
The corrected root unit invocation reproduces the detached-buffer rejection while
the other six protocol controls pass. Preserve
`.local/recovery-worker-transfer-counterexample.log`.

Resolution: Reply correlation retains only validated operation, job ID and sequence. The actual transfer regression passes in final full coverage, and all native image paths pass after transfer. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D923 — Recovery control incorrectly treats a short legacy passphrase as invalid

The first parent integration run passes nine controls and fails one in 2.57
seconds (4.644-second graph). Its synthetic invalid-input case uses a one-character
passphrase, which the established recovery contract permits for existing archives.
The active-run guard correctly returns retry later. Use an empty passphrase for
this structural-input refusal and preserve the existing recovery compatibility
contract. The preceding failed assertion also prevents awaiting that case's pending
cancellation assertion. Preserve `.local/recovery-worker-controls.log`.

Resolution: The structural-input control uses an empty passphrase. Existing recovery compatibility is unchanged; the full parent suite passes. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D924 — Extended image fixture loses the manifest discriminated union

The next build passes five tasks and fails in 8.045 seconds before either queued
test command starts. Spreading a parsed budget-or-personal manifest while replacing
its contents loses the relationship between scope and contents in the inferred
type. Parse the modified synthetic manifest with the shared schema instead of
asserting a type or relaxing the consumer contract. Preserve
`.local/recovery-worker-verified-build.log`.

Resolution: The modified image manifest is parsed with the shared discriminated schema. Final package/type checks and image lifecycle controls pass. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D925 — Rejected messages with unexpected ports retain received image bytes

A focused native MessageChannel control fails in 1.07 seconds with ten unselected
controls. The parent refuses the unexpected port before claiming the message's
transferred image bytes for erasure. Those bytes remain nonzero after refusal even
though no image consumer runs. Capture received-buffer ownership before every
validation, close unexpected ports and erase the buffer on rejection. Preserve
`.local/recovery-worker-port-counterexample.log`.

Resolution: Received bytes are owned before port validation and erased even on malformed-message refusal. The original counterexample and all eleven parent lifecycle cases pass; twelve affected native cases also pass. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D926 — Browser recovery imports the shared decoder through a server-only path

The final static graph stops after two successful tasks in 987 ms because the
browser recovery entry imports the decoder from the server implementation tree.
Coverage is interrupted and supplies no final evidence. The decoder itself is
portable WASM validation without hosted credentials or service transport. Move its
single implementation to the shared platform layer and preserve the existing
server compatibility export. Keep the architecture restriction unchanged and
verify both browser recovery and existing server image controls. Preserve
`.local/recovery-worker-final-static.log`.

Resolution: The single unchanged decoder implementation now resides in the shared platform layer, with its server compatibility export preserved. The architecture gate, all 44 affected image/parent controls and both native image paths pass. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D927 — Final formatting check finds an unformatted recovery test addition

The complete formatting gate rejects the new unexpected-port control's layout in
`browser-portable-recovery-worker.integration.test.ts`. Preserve
`.local/recovery-worker-final-format.log`. This is a test formatting failure; it
does not justify changing runtime behavior, assertions or formatting rules.

Resolution: The existing formatter normalizes the test. All eleven parent controls
pass again in 2.62 seconds (4.689-second graph), and complete formatting passes.
Implementation binding is refreshed after that verified formatting change; measured
pure-source bytes and coverage remain unchanged. See
[recovery Worker evidence](../plans/migration/evidence/05.5-recovery-worker.md).

## D928 — Initial grouped restore build leaves a progress value unused

The first grouped orchestration build passes four tasks and fails lint in 5.613
seconds because a projection iterator's void progress value is bound but not used.
Consume that value explicitly while retaining automatic iterator closure and the
scope check after every committed step. Preserve
`.local/grouped-restore-orchestration-build.log`; interrupted checks are pending.

## D929 — Grouped restore fixtures use an invalid error and unnarrowed image part

The first lifecycle-fixture build passes five of six tasks in 8.084 seconds, then
type checking refuses an unsupported `conflict` error code and an image descriptor
that still has the data/image union type. Use the existing `version_conflict` code
and require the image discriminant before delivery. Preserve
`.local/grouped-restore-lifecycle-build.log`; lifecycle execution remains pending.

## D930 — Image-substitution control expects the generic input error

The first expanded lifecycle run passes thirteen of fourteen cases in 1.19 seconds
(graph 1.518 seconds). The substituted-image test expects `invalid_input`, while the
existing metadata validator correctly returns the specific `invalid_image` error.
Align the test with that established contract; retain byte erasure and no-publication
assertions. Preserve `.local/grouped-restore-boundaries-tests.log`.

D928–D930 resolution: use the projection value explicitly, the existing
`version_conflict` fixture error and a narrowed image descriptor, and the validator's
established `invalid_image` rejection. Final package/root checks pass nine tasks;
all 58 affected integrations pass, including all fourteen grouped lifecycle controls.
See [grouped recovery evidence](../plans/migration/evidence/05.5-grouped-restore.md).

## D931 — Expanded recovery precache never controls the first PWA fixture page

The first production-runtime PWA run times out in the Chromium `beforeEach` hook
after 45.1 seconds while waiting for a service-worker controller. The two production
recovery Worker/image controls had passed in Chromium and WebKit. Stop the remaining
batch and inspect registration, install and asset responses; do not extend deadlines
or claim offline support from the successful bundle alone. Preserve
`.local/recovery-runtime-pwa-tests.log` and the isolated error context.

## D932 — Static cache controls expect a UI error from an internal reader

The first bounded-cache integration run passes three of five cases in 175 ms
(graph 2.265 seconds). The cancellation/deadline assertions expect a platform
`cancelled` value, while the reused internal reader rejects with `request_interrupted`.
The mismatched deferred assertion also produces one reported unhandled rejection.
Preserve `.local/recovery-runtime-cache-integrations.log`; correct the expectation
to the existing reader contract and retain producer cancellation and timer checks.

D931–D932 resolution: buffer only the exact static decoder under a 16 MiB cap and
bounded lifetime before cache insertion. The original persistent-browser control
now passes in both engines; all nine applicable runtime cases pass, including offline
exact-byte checks. The low-disk blob-reserve explanation remains an explicitly stated
inference. Correct internal cancellation expectations pass all five boundary controls
without reported unhandled errors. See [runtime evidence](../plans/migration/evidence/05.5-recovery-runtime.md).

## D933: Restore screen draft and fixtures fail strict type checks

The initial platform graph fails after 4.964 seconds because control-flow analysis
cannot see the current admission assigned by an asynchronous callback. An explicit
checked accessor preserves the runtime validation without a cast. The next graph
fails after 6.131 seconds because the fixture supplies numeric preference timestamps
and a readonly publication-budget tuple. Use the existing timestamp contract and a
mutable synthetic budget list. The corrected six-task graph passes in 8.081 seconds,
and the complete nine-task web/package graph passes in 8.675 seconds. These were
implementation and fixture failures, not passing checks.

## D934: Restore integration fixture imports a private core test

The first root source gate fails after 765 ms on a private cross-workspace import
from the new platform fixture to a core test helper. Keep the small synthetic data
fixture inside its test workspace; no production policy is duplicated or new public
test export added. The corrected source, root lint/types, unused and build graph
passes all seven tasks in 8.4 seconds. Original log:
`.local/restore-ui-static-first.log`.

## D935: Combined restore browser test attempts to reopen an already open menu

The first combined native round trip saves and independently verifies the encrypted
export, then waits for the page menu button while the parent main-menu dialog is
still open. The Chromium case reaches the unchanged 45-second deadline; three cases
do not run. The graph fails in 52.596 seconds. Closing the export dialog returns to
its parent menu, so select Restore Backups there. Preserve
`.local/restore-ui-browser-first.log`. The corrected navigation is being verified;
no passing native restore result is claimed yet.

Verified correction: the sixth native run passes all eight combined recovery and
refusal cases across Chromium/WebKit in 2.8 minutes (2m55.404s graph). Menu ownership
and ready-screen synchronization are explicit. Missing companions and duplicate
GTIN assets remain asserted refusals; complete recovery uses a fresh destination.
Existing 30-second preparation and 45-second test deadlines remain unchanged.
Original failed runs remain recorded; see `.local/restore-ui-browser-sixth.log`.

## D936: Combined browser fixture omits a required budget companion

The second combined native run reaches the restore form but never reaches review.
SQL reports dependency_conflict because the actual personal export retains its
budget-ordering reference and the test selects only that personal ZIP. The graph
fails in 46.788 seconds; three cases do not run. Existing locked SQL controls require
selected budget sources for ordering and last-selected references. Preserve
`.local/restore-ui-browser-second.log`; do not drop these references or weaken the
dependency gate. The revised test retains this refusal, then selects a complete
encrypted budget companion with an exact account balance. The form now explains
how to select required companion archives. Successful composition remains pending.

Verified correction: the sixth native run passes all eight combined recovery and
refusal cases across Chromium/WebKit in 2.8 minutes (2m55.404s graph). Menu ownership
and ready-screen synchronization are explicit. Missing companions and duplicate
GTIN assets remain asserted refusals; complete recovery uses a fresh destination.
Existing 30-second preparation and 45-second test deadlines remain unchanged.
Original failed runs remain recorded; see `.local/restore-ui-browser-sixth.log`.

## D937: Round-trip test assumes duplicate personal assets can be copied into their source account

The third native graph fails in 51.481 seconds after supplying the required budget
companion. Review is refused with duplicate_identity because the destination is
still populated with the source personal assets. Three cases do not run. Preserve
`.local/restore-ui-browser-third.log`. Keep the duplicate refusal and verify success
against a fresh disposable destination after removing the source database. The
original backup bytes, complete companion selection and SQL integrity checks remain
unchanged. Exact refusal diagnostics and the fresh destination run are pending.

Verified correction: the sixth native run passes all eight combined recovery and
refusal cases across Chromium/WebKit in 2.8 minutes (2m55.404s graph). Menu ownership
and ready-screen synchronization are explicit. Missing companions and duplicate
GTIN assets remain asserted refusals; complete recovery uses a fresh destination.
Existing 30-second preparation and 45-second test deadlines remain unchanged.
Original failed runs remain recorded; see `.local/restore-ui-browser-sixth.log`.

## D938: Fresh-destination fixture introduces unnecessary quote escapes

The fixture root lint/type graph fails in 2.049 seconds on two no-useless-escape
findings in the new setup SQL string. Remove the redundant escapes without changing
the SQL. The corrected four-task graph passes in 8.137 seconds. Original log:
`.local/restore-ui-browser-types-first.log`. Move this finding with final review.

Resolved by the stated fixture-only correction and passing static checks. The
current admission browser static graph also passes six tasks in 8.443 seconds;
see `.local/restore-admission-browser-static.log`.

## D939: New refusal assertion uses an unrelated default wait

The fourth native graph fails in 26.575 seconds. Its new duplicate-refusal assertion
uses the generic five-second expectation while the UI is still verifying backup two
of two. Keep preparation's existing 30-second expectation and separate refusal and
fresh-destination cases so each retains the original 45-second test deadline.
Preserve `.local/restore-ui-browser-fourth.log`; corrected controls are pending.

Verified correction: the sixth native run passes all eight combined recovery and
refusal cases across Chromium/WebKit in 2.8 minutes (2m55.404s graph). Menu ownership
and ready-screen synchronization are explicit. Missing companions and duplicate
GTIN assets remain asserted refusals; complete recovery uses a fresh destination.
Existing 30-second preparation and 45-second test deadlines remain unchanged.
Original failed runs remain recorded; see `.local/restore-ui-browser-sixth.log`.

## D940: Reload recovery test opens navigation before signed-in startup settles

The fifth native graph reaches reviewed submission and the intentionally lost reply,
then reloads. It waits for Restore Backups after attempting to open the menu during
startup and exceeds the unchanged test deadline; seven cases do not run. The graph
fails in 54.201 seconds. Wait for the existing ready budget-screen control before
opening the menu. Preserve `.local/restore-ui-browser-fifth.log`; the corrected
reload result is pending.

Verified correction: the sixth native run passes all eight combined recovery and
refusal cases across Chromium/WebKit in 2.8 minutes (2m55.404s graph). Menu ownership
and ready-screen synchronization are explicit. Missing companions and duplicate
GTIN assets remain asserted refusals; complete recovery uses a fresh destination.
Existing 30-second preparation and 45-second test deadlines remain unchanged.
Original failed runs remain recorded; see `.local/restore-ui-browser-sixth.log`.

## D942: New admission operation is missing from the SQL adapter fixture map

The first admission static graph fails root type checking because the exhaustive
SQL adapter fixture map omits the new operation. Twelve tasks finish successfully
before the graph fails in 11.523 seconds. Add the actual admission RPC to the map;
the corrected eleven-task graph passes in 10.145 seconds. Preserve
`.local/restore-admission-static-first.log` and `.local/restore-admission-static.log`.
Move this finding with final review.

Resolved by the stated fixture-only correction and passing static checks. The
current admission browser static graph also passes six tasks in 8.443 seconds;
see `.local/restore-admission-browser-static.log`.

## D941: An uncertain admission that never committed can leave tracking permanently pending

Review of the new screen controller finds that it safely retains an uncertain
request, but retries admission after preparation cleanup. If the original request
never committed and its stage was removed, the replay receives denied, which is
indistinguishable from a current authorization failure. The screen cannot safely
discard tracking or start a new restore. Add an authenticated, serialized admission
resolution contract that distinguishes an exact durable receipt, still-prepared
work and irrevocably absent staging. Prove absence cannot race a late commit before
allowing the user to acknowledge an unsubmitted restore. Do not infer absence from
a generic authorization error or forget an uncertain request.

Resolved with the serialized current-session admission RPC and exact client
correlation. All 37 focused SQL cases pass, including stale isolation and a real
commit/resolution race. The full native graph passes 29 cases with the one existing
WebKit installation-protocol skip (5m49.943s graph). Both languages and engines
recover a committed receipt without another commit, and acknowledge confirmed
absence before reselecting archives. See `.local/restore-admission-sql-first.log`
and `.local/restore-ui-pwa.log`.

## D943: Completion storage reread can lose its retry context

Review finds that the new restore controller removes its completed journal record
and clears the current request before rereading storage. If that read fails, the
screen enters finalization retry without the request it needs. Retain current
completion context until all remaining fallible storage work succeeds. Add a
controlled storage-read failure after removal and prove retry completes without
republishing data or reapplying device preferences. Verification is pending.

The new regression reproduces the defect: ten existing cases pass and the new
retry fails with recovery_invalid (3.128-second graph). The controller now clears
its current request only after the fallible storage reread and completion update.
All 54 affected integration cases/five suites pass in 2.75 seconds (4.816-second
graph), including the new regression. Device preferences are applied once; no
publication or job read repeats. Preserve `.local/restore-completion-storage-first.log`
and `.local/restore-ui-integrations-final.log`.

## D945: Startup cleanup treats committed batch progress as uncertain storage

Review of the new startup composition finds that a normal metadata purge larger
than its 256-name batch returns the same pending status as uncertain native work.
The screen therefore requests manual retries even when another bounded batch can
safely continue. Add a 600-name native regression, retain conservative stop behavior
for uncertain handles, and continue only after committed progress and confirmed
handle closure. Existing one-batch cleanup consumers must retain their behavior.

The new native 600-name case reproduces the gap: the first batch removes its files,
but the marker-only companion remains because the sweep stopped. The graph fails
in 7.848 seconds with one failed case and one not run. Preserve
`.local/archive-maintenance-batches-first.log`; correction verification is pending.

Resolved: startup discovery opts into continuation only after positive committed
metadata progress, confirmed handle closure and released ownership. All 214 existing
native storage cases pass (5m6.015s graph), preserving one-batch and uncertain-lock
behavior. The full PWA graph passes 45 cases with its existing WebKit installation
skip (6m14.962s graph). Both languages and engines automatically remove all 600 names
and the orphan, including with networking offline. Exact foreign bytes and live
other-tab work remain preserved. See `.local/archive-maintenance-storage.log` and
`.local/archive-maintenance-pwa.log`.

## D946: New budget Worker tests assume different refusal codes

The first lifecycle graph passes 44 cases but fails two new expectations. A
syntactically invalid Worker mutation maps to `recovery_failed`; changed captured
metadata maps to the existing `invalid_input` contract. Both operations are refused.
Correct the fixture expectations while retaining exact failure, no-delivery,
termination and hold-release assertions. Preserve
`.local/budget-worker-integration-first.log` (6.587-second graph). Verification
remains pending.

Resolved within the fixture expectations: all 48 affected integrations pass
in 5.32 seconds (7.42-second graph), including current authorization, exact
generation, no-delivery and hold-release controls. No production refusal was
weakened. See `.local/budget-worker-integration-final.log`.

## D947: Budget export retains consumed and late image buffers

While connecting the production budget Worker, review finds that the existing
budget composer does not clear consumed image downloads or their verified copies.
A download settling after cancellation also escapes clearing. Explicitly transfer
download-buffer ownership to the composer, erase each buffer after its bounded
use, and clear late results without writing them. Add success, integrity refusal
and late cancellation regressions before correction. Verification is pending.

Both new buffer regressions fail on the original composer; twelve unrelated cases
are intentionally filtered out. The graph fails in 5.026 seconds. Preserve
`.local/budget-worker-bytes-first.log`. Correction verification is pending.

Resolved by explicit owned-buffer consumption, per-part clearing and late-result
erasure. Verified image copies and encoded metadata plaintext are also cleared.
All 48 affected integrations pass in 5.32 seconds (7.42-second graph), including
both reproduced buffer failures and independent archive recovery. See
`.local/budget-worker-integration-final.log`.

## D948: New backup management loses retry context at two boundaries

Review of the new unshipped controller finds that a committed creation receipt is
removed from durable tracking before its job identity is retained across a failed
refresh. A cancellation version conflict also retains the stale version for every
retry. Add regressions for both boundaries: preserve the admitted job before any
fallible follow-up and refresh cancellation versions only after an authoritative
conflict. Keep the same request on uncertain cancellation. Verification is pending.

Both new regressions fail before correction; ten other management/journal cases
pass. The graph fails in 3.064 seconds. Preserve
`.local/budget-ui-management-first.log`. Correction verification remains pending.

Resolved by retaining the admitted job before fallible follow-up and replacing a
cancellation version only after its authoritative conflict. All nineteen new
controller/journal cases pass; the final affected graph passes 52 cases across
five suites in 2.83 seconds (5.025-second graph). Eight native cases pass across
both browser engines, including exact lost-response replay after reload and
confirmed cancellation. No duplicate job is created. See
`.local/budget-ui-integrations.log` and `.local/budget-ui-browser-third.log`.

## D949: New native backup test misclassifies active restore cleanup refusal

The first native budget creation/download/replacement-database recovery case
completes exact balance and image recovery but fails its assertion that all restore
RPCs succeed. `fn_restore_stage` deliberately refuses `discard` with `40001` /
`EB_CONFLICT` while the admitted restore job owns the stage. The stage-session
release reports unconfirmed cleanup, and publication remains the only authority
to consume those rows. Preserve this refusal, assert its exact shape, and verify
successful job publication and absence of staging afterward. Original run:
`.local/budget-ui-browser-first.log`, one failed, three not run, 30.642 seconds.
The second run correctly recognizes that refusal but fails the new immediate
absence assertion: publication marks the stage `discarding`; the scheduled
service-only housekeeping call performs bounded removal. That fixture had advanced
restore execution without advancing housekeeping. Preserve the failed
30.324-second run in `.local/budget-ui-browser-second.log`. The corrected fixture
asserts the intermediate state, invokes the actual service-only housekeeping RPC,
and then requires staging absence. Correction verification remains pending.

Resolved within the fixture's lifecycle expectations. All eight native cases pass
in the 2m26.98s graph. Both languages and engines independently decrypt the saved
archive after removing its source database, recover exact data and image bytes,
assert the protected queued stage, then confirm bounded service cleanup. No
production refusal or cleanup contract changes. See
`.local/budget-ui-browser-third.log`.

## D950: New rotation SQL fixtures assume broader input and temporary execution rights

The first rotation database run passes eleven cases and fails six in 7.31 seconds
(7.584-second graph). A bounded diagnostic confirms that uppercase UUIDs are
correctly rejected by the shared lowercase contract, and authenticated race
participants cannot execute the newly created temporary fixture function under
the restricted default grants. The overflow assertion also counts an existing
non-recovery change from initial provisioning. Preserve both
`.local/recovery-rotation-sql-first.log` and
`.local/recovery-rotation-sql-diagnostic.log`. Correct these fixture assumptions,
retain explicit uppercase refusal, verify the preexisting change remains unchanged,
and grant only temporary fixture execution to the authenticated race participant.
Production privileges and input validation remain unchanged. Verification pending.

Resolved by aligning fixtures with the shared lowercase UUID contract, explicitly
granting only temporary race-function execution, and comparing the complete
preexisting change set across rollback. No production contract or privilege is
weakened. The corrected seventeen-case run passes in 7.97 seconds (8.221-second
graph); the affected five-suite regression passes all 94 cases in 59.22 seconds
(59.476-second graph). READ COMMITTED identical retries both return the committed
result, and repeatable-read races safely reject stale snapshots. See
`.local/recovery-rotation-sql-second.log` and
`.local/recovery-rotation-sql-regression.log`.

## D951: Restore closeout omitted two routines from catalog inventories

The rotation closeout catalog/privilege graph fails eleven cases and passes
fourteen in 27.98 seconds (28.263-second graph). Both failures sets identify the
existing private device-preference reader from migration 0111 and authenticated
restore-admission resolver from migration 0112 as missing from the resource and
access inventories. Regenerated raw types also restored these two existing
entries. Preserve `.local/recovery-rotation-catalog.log`. Reconcile the inventories
with the reviewed migrations and their existing focused tests, retaining exact
principal/grant assertions. Do not change database authorization to match incomplete
inventories. Verification pending.

Resolved by adding the two actual routines to both inventories with their original
restricted grants and existing focused test ownership. No SQL or privilege changes.
All 41 catalog, full principal-matrix, adapter, restore-admission and device-choice
cases pass across five suites in 37.99 seconds (38.244-second graph). The actual
local and hosted raw catalogs reproduce exactly. See
`.local/recovery-rotation-catalog-second.log`.
