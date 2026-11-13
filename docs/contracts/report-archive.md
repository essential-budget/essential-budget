# Protected report archive

The report profile is separate from a complete recovery set. Its metadata and
strict ZIP structure are prepared in `packages/core/src/report-archive.ts` and
`packages/core/src/report-zip.ts`. Storage, encrypted packaging, readback and
mounted delivery remain pending. The [streaming document encryption](report-encryption.md)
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
row count and document size. Decoding requires exact canonical bytes, valid UTF-8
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
The eventual platform path must stage encrypted bytes in an owned job, read back
and verify the complete archive, and authorize delivery in the still-live user
context before publishing a download. An interrupted or invalid job is discarded.

## Verification scope

The unit fixtures include canonical Unicode metadata, malformed and noncanonical
input, safe-integer limits, forbidden archive features, independent ZIP writer
records and regression checks for unchanged backup limits. The independent
synthetic ZIP is a framing fixture, not an encrypted report or a recovery set.
Its CRC validation does not claim completed report delivery or decryption.
