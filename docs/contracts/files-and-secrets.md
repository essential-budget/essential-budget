# File and secret boundaries

Status: the hosted image database, Storage, shared operations and concrete
HTTP/Edge boundary are implemented and verified through the complete local gate
and isolated hosted services. The hosted personal Vault boundary also passes
the complete local gate and isolated hosted proof under phase 02.4. Native storage/keychain adaptation belongs to phase 03. D157
remains open before production image exposure. No complete product acceptance
is claimed.

## Image ownership and bytes

`packages/core/src/files.ts` defines strict wire schemas. Personal scope contains
only `kind: personal`; the current authenticated user supplies ownership.
Budget scope includes `budgetId` and requires current edit/owner authority for
preparation or confirmation. A budget viewer may read confirmed metadata.
Instance administration grants no access to another user's personal images or
an unrelated budget. Every operation checks a live identity and membership;
local mutations remain blocked until verified recovery enrollment exists.

An image has a server-generated opaque UUID and one immutable namespace.
MIME type, SHA-256, byte size, dimensions, ownership and creation time cannot
change. Replacing an image requires a new object. Supported formats are PNG,
JPEG and WebP, with a 2 MiB byte ceiling, 16,384-pixel axis ceiling and 16,777,216
pixel-area ceiling. Animation is rejected. The trusted validator snapshots
bounded native bytes before envelope checks, actual pixel decoding and hashing.
A client declaration or successful Storage upload alone does not attest bytes.
D157 remains open before production image exposure.

## Preparation and confirmation

| Operation                 | Authority and committed result                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `fn_image_prepare`        | Current owner/writer; strict request ID, scope and declared metadata; returns opaque object ID and a 15-minute intent expiry               |
| `fn_image_upload_allowed` | Current original staging actor and resource writer; only an unexpired pending image can satisfy the hosted ordinary-upload policy          |
| `fn_image_verify`         | Trusted service only; matches complete metadata from actual immutable stored bytes, then returns `true` after recording attestation        |
| `fn_image_confirm`        | Current original staging actor and resource writer; pending images require unexpired attestation; returns confirmed metadata and timestamp |
| `fn_image_read`           | Current personal owner or budget reader; confirmed metadata only                                                                           |

Preparation replay preserves the original object and expiry, compares complete
scope/metadata, and rechecks current permission. Changed payloads, expired
pending intents and deleting objects are refused. Confirmation replay preserves
the committed timestamp and still checks current identity and authority. Another
budget writer cannot adopt the original staging actor's intent.

The trusted worker first checks current upload authority, fetches bytes from the
fixed private bucket/object identity, validates them using the shared decoder,
and submits the complete actual metadata for attestation. Current-user
confirmation then rechecks authorization in its own transaction. Attestation
alone never makes an object readable. The opt-in hosted controller verifies
the database/Storage protocol. `packages/platform/src/server/image-operations.ts`
now shares the actual decoder and confirmation orchestration. It can recover an
uncertain attestation only through a currently authorized committed confirmation.
The concrete user Edge handler now executes this same transport and orchestration
in isolated hosted verification.

## Private hosted Storage

The `eb-images` bucket is private and applies the same MIME/byte ceilings.
Operation-aware INSERT policies permit ordinary `object.upload` only. They do
not grant upsert, overwrite, copy, move or signed-upload capabilities.
Restrictive policies deny raw reads, updates and deletes even if another
permissive policy exists. Trusted Storage access stays in the service boundary.
No application trigger is attached to the managed object table; byte operations
use the Storage API.

Application metadata is authoritative for ownership and readability. Pending or
deleting objects cannot be read through the application. Raw Storage success,
client metadata, managed object ownership and a claimed actor ID do not change
that authority. The shared identity lock orders live authorization changes with
application mutations and rejects stale repeatable-read snapshots.

Ordinary unavailable, expired and unverified file states use stable domain
messages with SQLSTATE `P0001`, which the hosted gateway returns as HTTP 400.
Authorization uses `42501`; malformed input or mismatched metadata uses `22023`.
The English and Spanish catalogs include the corresponding file messages.

## Download pins and retirement

`fn_image_pin` rechecks the current personal owner or budget reader and returns
confirmed metadata with a two-minute opaque download pin. The signing service
must request a 60-second capability from the fixed private bucket/object, check
the actual trusted-response expiry against the pin and recheck current read
permission before returning it. No client-supplied path, origin or actor grants
access. A signed capability already issued remains valid until its expiry even
if the user loses access; new pins are denied immediately. The real hosted proof
verifies that bounded window and actual expiration. The shared signing operation
rechecks current read permission after signing and remaining validity after that
read. The concrete Edge handler and its actual hosted
execution now verify the same operation, including expiry and revocation.

`fn_image_retire` requires current personal ownership or budget write authority.
Only the original staging actor may retire an unconfirmed intent. Retirement
refuses every live receipt/image, recipe, product, icon, backup-manifest or
unexpired backup/download/job pin reference. All reference writers acquire the
identity lock before a shared file row lock; retirement takes a conflicting row
lock. Exact synchronized races cover both READ COMMITTED and REPEATABLE READ.
References to pending/deleting files are refused. Existing foreign keys retain
resource ownership and parent-job/generation checks.

## Bounded cleanup and late completion

Retirement atomically marks the object deleting and queues byte deletion.
Cleanup claims at most twenty due images with opaque claim tokens and five-minute
leases, prunes bounded expired pins and retires expired pending intents. Only the
current unexpired claim may acknowledge success or request exponential retry.
Eight attempts require an explicit service retry reset; duplicate or stale
acknowledgements cannot remove another worker's claim. Successful byte deletion
removes the queue entry and retains the unreadable object tombstone.

Hosted reconciliation reads managed Storage metadata for deleting images whose
queue entry is absent, then enqueues at most twenty. It performs no managed-table
DML. Storage API deletion and readback verify actual byte absence. A controlled
late service upload after acknowledgement verifies that reconciliation finds
and removes those bytes while the application continues to deny reads. This
models late completion without claiming to suspend a provider worker mid-upload.
The shared cleanup operation counts only acknowledged Storage successes or
retries, ignores stale acknowledgements in its counts and propagates an uncertain
acknowledgement without pretending it completed. Local and hosted raw database
catalogs are generated and checked separately;
reconciliation is intentionally hosted-only. The concrete private cleanup handler now executes this same protocol. Native
byte cleanup and authenticated scheduling retain their later phase 03/04 owners.

## Service implementation boundary

The public platform entry does not re-export service code. An explicit source
policy rejects imports of service exports from browser workspaces and rejects
service re-exports from the public platform tree. Actual negative controls enforce
both paths alongside the existing private-import and dependency rules.

Core capability helpers validate exact image identity, fixed hosted destination,
strict signing paths and bounded actual expiry. Inspecting the payload of a
trusted Storage signing response does not validate a user's JWT. The concrete
transport validates the live Auth user, binds all current-user calls to that
session, refuses redirects and bounds bytes and waits. No secret appears in a
public module or client result.

## Hosted HTTP entries

`eb-images` accepts only JSON `{operation, objectId}`, where the operation is
`confirm` or `read`. Gateway JWT verification remains enabled; the handler also
checks the live Auth user. Modern publishable/secret key dictionaries come from
trusted runtime configuration. Every upstream URL uses the validated fixed
project origin and a narrow Auth, image RPC or private Storage path. Callers
cannot supply an actor, bucket, raw path or destination.

`eb-image-cleanup` accepts only an empty JSON object and a constant-time match
against the configured service key. It has no browser CORS capability. Gateway
JWT verification is disabled only for this separate service-key endpoint; a user
bearer or publishable key cannot authorize cleanup. Database claims select the
objects, and exact missing-object readback is required before acknowledgement.

Requests are limited to 2048 bytes, upstream JSON to 64 KiB and image bytes to
2 MiB. Each input/upstream wait has a bounded deadline; upstream calls default to
ten seconds. Early rejection, timeout, late fetch completion and method/preflight
exits release owned bodies. No ad hoc transport retry duplicates writes.
Uncertain write outcomes remain explicit. Auth session/token failure, resource
denial, unavailable configuration and retry are separate translated categories;
errors contain only a known code, empty parameters and retryability.

The two entrypoints are configured in `supabase/config.toml` and built with
`bun run build:image-services`. Both outputs participate in artifact privacy and
cold/warm/source/configuration cache controls. Narrow public core exports keep
unrelated financial modules out of these bundles while preserving dependency
license notices. The actual hosted controller deploys these built artifacts and
checks confirmation/replay, strict requests, session sign-out, revoked access,
real signed/pin expiry and cleanup. See [executed evidence](../plans/migration/evidence/02.4-files-secrets.md).

## Personal provider credentials

Migration `0037` defines a hosted-only personal boundary. A binding contains the
current person's ID, one supported provider (`openai`, `anthropic` or `gemini`),
a private Vault reference and an update instant. Status returns only provider,
configured state and that instant. Budget ownership and instance administration
never select another person's credential. Local keychain adaptation belongs to
phase 03; provider feature transport and client settings belong to phase 08.

An authenticated, active instance member can request a one-minute authorization
for exactly one provider and operation: store, remove or use. Ownership and the
live Auth session come from validated request identity. Callers cannot supply an
actor, session or Vault reference. Only the service role can consume this opaque
one-use authorization. Consumption checks the current identity, membership,
session and expiry under the shared identity lock, in the same transaction as
secret access. Concurrent revocation and duplicate consumption serialize. A
failed transaction preserves its authorization; a successful commit consumes it.
An expired or revoked authorization never grants access. Trusted feature services
mint each authorization using the current caller's forwarded user session, then
consume it internally. They must not accept an arbitrary caller-supplied
authorization as a substitute for binding the feature request to its caller.

Store accepts an exact printable ASCII value of 1–8192 bytes. Values are not
trimmed or normalized. Creation passes only a fixed nonsecret placeholder to the
installed creation helper, then passes the credential to the reviewed encrypted
update helper in the same transaction. Rotation keeps the existing Vault identity.
Removal deletes only the authorized binding and Vault row; deleting a person
cascades that person's bindings. No credential enters mutation receipts, scope
changes or public status responses. Raw Vault schema, relation and routine
access is denied to anonymous and authenticated clients. The managed service
role retains its trusted backend access to Vault; its credential must never be
exposed to a client. Application secret operations use only the actor-bound
wrappers. These wrappers constrain ordinary application behavior, not a
compromised service credential with direct Vault and Auth administration rights.

Every credential-bearing service transport must first call the service readiness
RPC, before transmitting the value. Readiness requires zero error-parameter
logging and disabled ordinary, duration, sample, transaction, audit and automatic
explain logging that could record parameters. The transaction checks that profile
again. No privileged parameter-setting authority is assumed. A failing readiness
check disables the operation. Migration configuration sets automatic-plan
logging off for both the service role and the REST login role. The login setting
applies only to new connections. Automated installation must refresh the complete
REST connection pool before enabling credentials, then verify actual service
readiness. The migration itself does not terminate connections. The hosted test
refresh is separately guarded by exact project ownership and an empty migrated
application. A role-setting acknowledgment alone is insufficient. This contract does not defend against an operator
who can change database logging or directly decrypt Vault contents. Such changes
require renewed operational validation.

A credential lookup returns plaintext only to trusted service code for one
explicitly authorized operation. It must never become a browser read endpoint or
persistent client cache. Feature operations must also enforce their own resource
permissions before outbound work. No budget-owner fallback, arbitrary destination
or automatic retry of an uncertain secret write is permitted. Provider requests,
client settings and native keychain use remain unimplemented here. Setup and
dispatcher credentials stay in trusted runtime configuration and never enter
migrations, fixtures, application responses, logs or backups.

The complete local foundation gate and actual hosted Vault/log validation pass in [the evidence](../plans/migration/evidence/02.4-files-secrets.md).
No secret protocol is implemented by the image routines.

## Hosted scheduler transport

Scheduler configuration remains an installation-administrator operation, outside
browser and service-role RPC capabilities. Its key stays in Vault; queued requests
use canonical Basic authorization and a public API key. Only the fixed project
HTTPS function destination is configurable. Actual managed synthetic tests prove
that changed-host and combined scheme/port redirects strip Authorization, with
direct and same-origin positive controls. Direct worker secret-key invocation
retains its existing behavior. User JWTs cannot authorize the worker.

Managed pg_net PUBLIC grants cannot be revoked by the project administrator.
Browser protection therefore requires pinned public-only Data API exposure,
fixed extra search paths, no pre-configuration override and non-login application
roles. The scheduler checks those settings and refuses unsafe database overrides
before every credential-bearing enqueue. Trusted automated setup must also prove
actual anonymous and signed-in HTTP denial for private networking tables and
routines before configuring the key. Database/management administrators remain
trusted; no untrusted database login or arbitrary-SQL feature is provided.

Automatic plans and error parameters must be disabled for the actual scheduler
connection, with the same separate preflight-before-credential rule as other secret
transports. Persisted role settings alone do not establish readiness. See the
[managed worker evidence](../plans/migration/evidence/04.4-managed-worker.md) for
executed scope, preserved failures and passing actual scheduled-runtime evidence.
