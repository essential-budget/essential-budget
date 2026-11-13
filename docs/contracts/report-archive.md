# Protected report archive

The report profile is separate from a complete recovery set. Its metadata and
strict ZIP structure live in `packages/core/src/report-archive.ts` and
`packages/core/src/report-zip.ts`. Platform effects now stage encrypted documents,
package them and verify full readback. The single-use download protocol supports
the report profile; mounted Planner/History controls remain pending.
The [streaming document encryption](report-encryption.md)
and [report table](report-table.md) contracts describe the preceding boundaries.

## Contents and privacy

The fixed download name is `essential-budget-report.zip`. Exactly three stored
entries occur in this order:

| Entry          | Required content                                      |
| -------------- | ----------------------------------------------------- |
| `key.age`      | The existing passphrase-protected recovery identity.  |
| `manifest.age` | One encrypted canonical report manifest.              |
| `document.age` | One complete standard age document for that identity. |

Names and ZIP timestamps contain no report title, budget name, user identity or
creation time. Every timestamp is the fixed ZIP date January 1, 1980. The archive
reveals the three encrypted lengths. ZIP encryption, compression, directories,
links, comments, extra entries, duplicate names, gaps and trailing data are
rejected. The age encryption layer protects the content; ZIP CRC checks alone do
not establish authenticity.

The encrypted `essential-budget-report-v1` manifest contains a creation instant,
the existing key identifier, recipient and protected-identity SHA-256, and the
document kind, title, complete plaintext/ciphertext lengths and their SHA-256
digests. Allowed document kinds are CSV, XLSX and PDF. The eventual decrypted
names are fixed `report.csv`, `report.xlsx` or `report.pdf`; private titles never
become paths. Unsupported fields are rejected. No passphrase belongs in metadata.

## Bounds and validation

The canonical UTF-8 manifest is at most 65,536 bytes, independently of the report
row count and document size. The title is also limited to that many UTF-16 code
units before encoding, preventing an unbounded intermediate allocation; the exact
encoded-byte limit remains authoritative. Decoding requires exact canonical bytes, valid UTF-8
and the strict schema. Plaintext and ciphertext lengths are positive safe
integers, with the ciphertext length matching the standard single-recipient age
framing. A hash-shaped value is only a structural declaration until an effect
boundary recomputes it over the complete corresponding content.

The protected identity retains its 4,096-byte maximum. The encrypted manifest is
at most 65,736 bytes. The encrypted document has no backup-part size quota; it
must have enough bytes for a nonempty age document and fit safe arithmetic with
its ZIP structure. Canonical headers, identity contents, cryptographic digests
and successful decryption require the subsequent content-validation boundary.

`stored-zip.ts` contains the shared fixed ZIP64 record codec. The existing
`portable-zip.ts` wrappers still apply the original backup entry names and size
limits. A large report document never passes through those bounded backup entry
validators. The report profile applies its own entry rules over the same binary
codec. Keeping the large document last bounds all three local entry offsets;
the complete central directory is exactly 229 bytes, followed by the fixed
98-byte ZIP64 end records.

The reader requires all three local regions to be contiguous, in the declared
order, and to end exactly at the directory. Local headers and signed descriptors
must agree with their central entries. These checks establish structure only.
The platform stages encrypted bytes in an owned job and reads back the complete
archive. Its consumer must still authorize delivery in the live user context
before publishing a download. An interrupted or invalid job is discarded.

## Platform ownership and readback

`openBrowserReportArchive` runs in a disposable Worker over the existing archive
job. It captures validated metadata and recovery material before asynchronous
work. The enrolled recovery material must already have passed the existing key
verification flow. Report rows and their access permissions belong to the
capturing feature, not this storage primitive.

The job streams age ciphertext into `parts.bin`, seals it, and opens an immutable
owned source. `writeReportArchive` checks the protected identity's digest and
staged document framing/length, encrypts the canonical manifest to the same
recipient, and writes the three-entry ZIP. It compares the entire staged document
hash with the encryption receipt. Output loans are at most 65,536 bytes and are
cleared after the sink acknowledges them. No plaintext document is staged.

The sealed ZIP is reopened under the same exclusive job. `verifyReportArchive`
checks the exact layout and local records, then uses a seekable library reader
to check each entry CRC and complete SHA-256. A second bounded pass checks the
full-file hash, including framing. It verifies protected identity and encrypted
manifest/document headers as well. The readback receipt is strict, ephemeral and
contains only byte counts and hashes; its total must include the exact 580 bytes
of fixed archive overhead. No storage receipt is treated as a recovered document.

Source callbacks receive ranges of at most 65,536 bytes. The ZIP library's
bounded structural requests are validated separately; a ReadableStream ZIP
reader is not used because that API buffers the full archive. The document is
never collected into a complete array by production packaging or readback.
The encrypted staging file and completed ZIP coexist until owner disposal.

I/O has a ten-second idle-progress deadline, not a whole-document deadline or
file-size quota. Cancellation reaches pending callbacks. Hash states, timers and
listeners are cleared on exit. Native job failures preserve their validated
specific reason; explicit user-lifetime cancellation still wins. Failure disposes
the job, and successful owners remain live through subsequent delivery. The
caller must always dispose the owner and terminate its Worker, including when
native cleanup cannot yet be confirmed. Session invalidation makes a retained
source unreadable.

## Single-use delivery

The strict archive offer admits an optional `kind` of `backup` or `report`.
Omitted kinds preserve existing backup offers. The service captures this profile
before asynchronous client validation, selecting only the fixed backup or report
ZIP filename. Caller-selected filenames, MIME types and unsupported kinds are
rejected. All responses use `application/zip`, an exact content length,
`no-store` and `nosniff`.

Report offers use the existing same-origin, live-window registration and opaque
single-use capability. Cross-window requests, ranges and unsupported methods
remain forbidden. Sequential reads remain bounded to 65,536 bytes; consuming,
expired and completed capabilities cannot start another download. Cancellation,
session invalidation and Worker replacement retain existing cleanup behavior.
The verified archive owner stays live through delivery and is then disposed.

This protocol does not grant permission to export a feature's financial rows.
The mounted consumer must capture authorized data and keep its user/session
lifetime valid throughout preparation and delivery.

## Independent recovery

The separate age command can use the encrypted `key.age` as an identity file and
prompt for its passphrase. Independent verification extracts the ZIP, decrypts
`manifest.age` and `document.age`, and checks complete lengths and hashes using
only the copied protected identity and passphrase. Neither the original keychain
nor a plaintext identity file is needed. Select the final document extension from
the decrypted manifest. This deliberate external decryption does not add a
plaintext download option to the application.

## Verification scope

The unit fixtures include canonical Unicode metadata, malformed and noncanonical
input, safe-integer limits, forbidden archive features, independent ZIP writer
records and regression checks for unchanged backup limits. The independent
synthetic ZIP is a framing fixture, not an encrypted report or a recovery set.
Its CRC validation does not claim completed report delivery or decryption.
Separate [platform evidence](../plans/migration/evidence/06.4-report-package.md)
records actual native storage, failure cleanup, independent protected-identity
decryption and full document hashes. The
[delivery evidence](../plans/migration/evidence/06.4-report-delivery.md) records
actual saved files and fresh-Worker recovery. The [browser report owner](report-export-owner.md)
composes the production Worker, current read scope and private ephemeral key
enrollment. Mounted Planner/History controls remain pending consumers.
