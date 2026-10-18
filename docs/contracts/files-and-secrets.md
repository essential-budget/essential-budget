# File and secret boundaries

Status: image intents, trusted byte verification, immutable hosted uploads,
confirmed reads, download pins and coordinated cleanup are implemented and
verified locally and against isolated hosted services. Shared service
orchestration is implemented with narrow effect interfaces. Concrete HTTP/Edge
transport and secret storage remain in progress under phase 02.4. Native
storage/keychain adaptation belongs to phase 03. No complete product acceptance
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
A concrete production Edge transport and its actual hosted proof remain required.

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
read. Concrete HTTP transport and actual hosted execution of that shared
operation remain required.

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
reconciliation is intentionally hosted-only. Native byte cleanup, concrete HTTP
transport and authenticated scheduling retain their later owners.

## Service implementation boundary

The public platform entry does not re-export service code. An explicit source
policy rejects imports of service exports from browser workspaces and rejects
service re-exports from the public platform tree. Actual negative controls enforce
both paths alongside the existing private-import and dependency rules.

Core capability helpers validate exact image identity, fixed hosted destination,
strict signing paths and bounded actual expiry. Inspecting the payload of a
trusted Storage signing response does not validate a user's JWT. Concrete
transport must validate current user authentication, bind every current-user
call to that session, refuse secret-bearing redirects and bound response bytes
and waits. No secret appears in a public module or client result.

## Remaining secret work

Secret use must remain service-owned, bound to the acting user's current
personal authority, and unavailable through raw Vault functions or browser
responses. Native secrets use the OS keychain. Setup and dispatcher secrets do
not enter migrations, tracked fixtures, logs or backups. No secret protocol is
implemented by the image routines.
