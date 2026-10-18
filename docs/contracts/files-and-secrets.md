# File and secret boundaries

Status: image intents, trusted byte verification, immutable hosted uploads and
confirmed metadata reads are implemented. Download capabilities, coordinated
cleanup, production transport orchestration and secret storage remain in
progress under phase 02.4. Native storage/keychain adaptation belongs to phase 03. No complete product acceptance is claimed.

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
this composition; a production Edge transport remains required.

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

## Remaining lifecycle and secret work

Short-lived signed reads must authorize the current reader and protect bytes
with a download pin through the capability's expiry. Document and test the
remaining validity window after revocation. Metadata reads currently issue
neither a URL nor a pin.

Cleanup must serialize reference/pin creation with retirement, retain deleting
tombstones, protect every live reference and backup/download/job pin, and use
bounded leased retries. Hosted reconciliation must catch a late upload that
finishes after an earlier deletion. Current intent/Storage evidence does not
establish those lifecycle guarantees.

Secret use must remain service-owned, bound to the acting user's current
personal authority, and unavailable through raw Vault functions or browser
responses. Native secrets use the OS keychain. Setup and dispatcher secrets do
not enter migrations, tracked fixtures, logs or backups. No secret protocol is
implemented by the image-intent routines.
