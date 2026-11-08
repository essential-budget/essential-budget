# Portable recovery-key boundary

Status: core format, production crypto, scoped browser Worker and hosted owner
enrollment and localized setup UI implemented. Archive generation and restore
remain later consumers.
This boundary alone does not protect an existing budget or establish a complete
backup. See [05.1 evidence](../plans/migration/evidence/05.1-recovery-keys.md).

## Material and trust boundaries

`essential-budget-recovery-key-v1` contains an opaque UUID key ID, an X25519 public
recipient, canonical base64 encrypted identity and its lowercase SHA-256 digest.
The encoded field carries a binary `key.age` file; it is not ASCII age armor.
Decoded key files are at most 4,096 bytes. Preflight requires exactly one canonical
scrypt stanza at work factor 18, a 16-byte salt, 32-byte wrapped key and 32-byte
header MAC, followed by a bounded binary payload. Unsupported factors, mixed
stanzas, noncanonical encodings and oversized inputs fail before derivation.
Syntax checks do not authenticate ciphertext. The reviewed age implementation
verifies it; recovered material must contain one explicit X25519 identity whose
derived recipient matches the supplied public recipient. The digest is also
verified before decryption. Format references: [age specification](https://c2sp.org/age)
and [age-encryption package](https://www.npmjs.com/package/age-encryption).

Enrollment requires matching passphrases, independent-retrieval confirmation and
at least 20 characters after surrounding whitespace is disregarded only for the
length check. All-identical choices and terminal controls are rejected. These are
minimum input checks, not an entropy measurement; the setup consumer must encourage
random multiword choices and permit password-manager paste. Actual secret text is
never trimmed or normalized. Existing recovery verification accepts nonempty
passphrases independently of new-enrollment rules. Synthetic CLI verification
confirms that leading and trailing spaces matter.

The production crypto operation generates an explicit X25519 identity, wraps it
at the fixed cost and decrypts it successfully before returning material. Plaintext
identities never appear in replies. Passphrases and confirmation belong only to
ephemeral Worker inputs, never database/RPC/job inputs, logs, receipts, browser
storage or persisted application state. Event and error outputs are strict and
contain only safe identifiers, public/encrypted material or stable error codes.

## Worker lifecycle

The platform capability is bound to the selected connection and user. Compose one
capability per selected session. It admits one expensive operation at a time,
rejects concurrent calls with an explicit retry boundary, and creates a disposable
Worker for each operation. Caller cancellation or session invalidation terminates
the Worker, including when scrypt is synchronous within that thread. Late replies
cannot settle a later operation. Request, operation and recovered-key correlation
are checked before returning. Session validity is checked again after delivery.

A lost Worker is bounded to 120 seconds. Success, failure, cancellation and timeout
remove observers and timers, terminate the Worker and release admission. Controlled
allocation refusal becomes `recovery_memory`; wrong secrets, corruption and
recipient mismatches become `recovery_invalid`; other Worker/crypto failures become
`recovery_failed`. No underlying diagnostic is returned. Process termination is
not represented as proof of physical low-memory handling or secure memory erasure.

The app owns only the Vite Worker asset entry. Crypto and protocol orchestration
remain in platform/core. Development explicitly discovers the nested crypto
dependency before a Worker operation starts, avoiding a cold optimizer page reload.
This uses the supported [Vite dependency optimization](https://vite.dev/config/dep-optimization-options) boundary.

## Hosted owner enrollment

Migration `0050` adds private budget-scoped recovery material, owner-only read and
enrollment RPCs, and a strict platform capability. The table has RLS and no direct
client or service-provisioning DML/read grants. The read authorizes the active
session, instance membership and budget owner in one statement snapshot. Instance
administration alone does not authorize recovery access.

Enrollment accepts `expectedVersion: 0` only. The identity lock serializes current
authorization with membership changes, duplicate requests and competing owners.
A receipt replay still checks current authority. A reused request ID with different
canonical input fails; a new request against existing material fails with a version
conflict. There is no replacement flag. The server independently checks the bounded
canonical age header, exact work factor, recipient shape and ciphertext digest.
It cannot authenticate the private identity without the passphrase; that remains
the production crypto preparation/verification responsibility. No entropy or
ciphertext-authentication claim is derived from SQL syntax checks.

The stored digest is generated from the decoded ciphertext. Material, receipt,
each current owner's personal revision, identifier hint and delivery record commit
or roll back together. Receipts contain only public metadata. Minimal personal
`recovery-key` hints contain identifiers, versions, operation and request ID, never
key material. Cursor reads and Broadcast use the same identifier contract. Current
owners must read through the authorized RPC to obtain encrypted material.

The scoped platform read and mutation validate schemas and correlate the exact
budget/key/recipient/digest, with existing dispatch-aware uncertainty and cleanup.
Local-mode calls return capability-unavailable before transport; desktop recovery
is deferred. The private key row cascades with an otherwise empty budget; complete
backup generations retain their existing separate deletion restrictions. Complete
recovery sets must eventually carry immutable matching key material independently
of this current configuration row. See [enrollment evidence](../plans/migration/evidence/05.1-recovery-enrollment.md).

## Owner setup and verification

The budget toolbar opens the retained shared modal for a current owner. One
platform controller owns the authorized read, preparation, enrollment, verification
and exact uncertain retry. Existing material leads to verification rather than
replacement. Read failure stays distinct from an absent key. Authority/conflict
failures discard stale attempts and require a fresh authorized read. A lost save
response retains only the encrypted enrollment request in memory and retries the
same request ID and material; it never regenerates a replacement key.

One production Worker capability belongs to each selected browser session. Setup
factories capture that context and reject retained references after a switch.
Cancellation, sign-out, scope changes and dialog disposal abort work and discard
material. Observable state contains public metadata only. Transient passphrase
fields clear on submission, error, scope loss and unmount. No secure memory-erasure
claim is made. Owner revocation removes the action and closes its form and sheet.

English and Spanish copy explains complete-set requirements, exact whitespace,
strong multiword choices, independent retrieval and same-drive loss. The explicit
recovery sheet uses text nodes and a detached opener; it closes and clears on
completion, parent cleanup or a changed phrase. Editing a phrase resets the
independent-retrieval acknowledgment. Popup refusal produces a translated retry
message. Physical printing is not established by automated preview tests.

See [setup evidence](../plans/migration/evidence/05.1-recovery-setup.md). Each
complete recovery set must include the corresponding binary `key.age` and
format/key metadata. Key setup alone never establishes a complete backup or
independent recovery protection.
