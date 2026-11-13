# Streaming report encryption

`packages/platform/src/report-encryption.ts` encrypts one nonempty document to a
standard single-recipient X25519 age stream. It accepts a validated public
recipient, an explicit lifetime signal, a bounded source callback and a
provisional ciphertext sink. It does not accept a passphrase or private identity.
Report preparation, permission checks, recovery-key enrollment, archive packaging
and user-visible delivery remain separate responsibilities.

## Ownership and progress

The source yields at most 65,536 plaintext bytes per call, or `null` at its exact
end. Empty, oversized, detached and shared-memory chunks are rejected. Each input
view is copied before asynchronous encryption; caller-owned bytes are unchanged.
Output writes are also at most 65,536 bytes. Their callback must copy or persist
the complete ciphertext unit before resolving because its loan is erased afterward.
Neither callback may persist plaintext or publish a download.

Plaintext loans survive a bridge write acknowledgment: that acknowledgment does
not establish that the encryption library consumed the reference. The wrapper
releases a loan only when corresponding complete ciphertext frames have been
produced. It clears the final partial loan after successful completion, and all
outstanding loans after failure or cancellation. Source read-ahead follows stream
backpressure. The implementation does not collect a complete plaintext document.

A ten-second absence-of-progress deadline aborts stalled work. Real progress
renews that deadline, so it is not a whole-document timer or a file-size quota.
Cancellation reaches both callbacks and pending stream operations. Late encryption
setup results are canceled. Timers and lifetime listeners are removed on exit.
The caller must run this operation in a disposable Worker and terminate that Worker
after cleanup; this also releases buffers owned internally by the encryption library.
Callback failures are mapped to validated platform errors without private details.

## Framing and verification

The shared `age-stream` module owns canonical single-recipient header checks,
safe byte-count calculations, complete-frame consumption counts and plaintext
chunk capture. It performs no cryptography. The existing bounded portable-backup
cipher helper delegates its common framing to this module while retaining its
original nonempty/four-MiB work-unit restriction.

The report wrapper checks canonical framing, expected final ciphertext length and
source completion. Its result contains plaintext and ciphertext byte counts and
complete SHA-256 digests. Incremental hashing uses the explicitly pinned
`@noble/hashes` 2.4.0 already present in the encryption dependency graph. Each hash
consumes the actual bounded bytes before their loan is cleared. Partial hash
state is destroyed on every exit; no per-chunk hash substitutes for a full digest.
These structural checks are not authentication of a recovered file. The installed
age implementation supplies encryption and its authenticated stream format,
specified by [age](https://c2sp.org/age). The encrypted output is interoperable with
the separate age command-line implementation.

All output remains provisional until the platform's archive writer has packaged
the passphrase-protected identity and encrypted metadata, completed the output,
verified its readback and bound it to the user's live session. Every failure must
discard provisional output. The encryption primitive alone does not establish
those delivery guarantees. The [report archive implementation](report-archive.md)
keeps existing backup entry limits intact while supporting a larger encrypted document.
A report is not a complete recovery set, and exports have no plaintext bypass.

See [executed evidence](../plans/migration/evidence/06.4-report-encryption.md) for
exact-byte, independent decryption, browser Worker and failure-boundary coverage.
