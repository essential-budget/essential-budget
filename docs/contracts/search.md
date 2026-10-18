# Search documents and language boundaries

Status: phase 02.5 is in progress. Migration `0038` implements maintained search
documents; 68 focused database/catalog cases and actual managed validation pass.
The maintained-document aggregate passes 611 database cases. The subsequent
[translated-error boundary](errors.md) passes its separately recorded checks.
Migration `0039` adds private reindex database operations; 55 focused reindex cases
and actual managed validation pass. The complete corrected aggregate passes
676 database cases and all remaining foundation checks. Runtime workers, feature queries,
native/hosted adapters and performance gates remain required. No complete search feature or phase acceptance is claimed.

## Stored documents

Every searchable row stores `search_language` as a portable text name,
`search_text` as derived text and `search_vector` as an indexed vector. A BEFORE
INSERT/UPDATE trigger rebuilds derived fields even if a privileged writer supplies
forged text or vectors. Ordinary clients cannot read/write these tables or execute
the private search helpers. Future feature endpoints must authorize their own
budget or personal scope in the same transaction as the query.

| Row family         | Authoritative text                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| History            | Name, description, retained account/category/parent/transfer labels, exact amount/currency terms, due/pay-on/paid dates and English/Spanish status labels |
| Personal themes    | Name, description and style preset                                                                                                                        |
| Personal icon sets | Name, description and icon style                                                                                                                          |
| Receipts           | Printed/normalized merchant and printed store address components                                                                                          |
| Receipt lines      | Printed text, name, brand, printed product code and category hint                                                                                         |
| Recipes            | Title and instructions                                                                                                                                    |
| Recipe ingredients | Name, printed input, brand, category hint and note                                                                                                        |

Each child owns its document. Scoped recipe/receipt queries must join child
documents using both aggregate and budget identity; search maintenance does not
rewrite or lock a parent solely because a child changes. History uses retained
snapshots, so a live account/category rename does not change archived terms.

Amount terms use the authoritative currency precision with exact integer
arithmetic: signed/absolute minor units, fixed decimal major units, whole units
and fractional digits. They do not replace the shared display/input utility.
Dates use canonical date-only values; action timestamps are excluded because
their displayed date depends on timezone. Phase 06 must connect localized
currency/date query forms to these fields using the existing shared utilities;
canonical tokens alone do not claim complete localized history search.

## Dictionaries and queries

English and Spanish names and the supported interface/region aliases map to
qualified `pg_catalog` dictionaries. Other names, missing input and forged
schema-qualified names fall back to `simple`. Unsupported stemming does not
discard the original non-Latin text. No caller-controlled text is cast directly
to a configuration OID; database defaults and shadowed names cannot change the
selected dictionary. Neither persisted language fields nor helper wire results
use `regconfig`.

Feature queries must use the row's stored language while reindexing is pending.
They retain phrase, OR and negation behavior through parameterized
`websearch_to_tsquery`, with literal partial matching as a fallback. The partial
pattern helper escapes `%`, `_` and backslash; empty space-only input returns no
pattern. Request schemas still need to trim/validate queries and bound result
pages. An index-eligibility check is not a latency or ten-year dataset result.

Every row family has full-text and trigram indexes. Existing merchant/title
indexes remain. Queries must scope authorized rows and child joins before
matching, preserve stable pagination and avoid leaking foreign counts/ranks.
History retains chronological timestamp/ID ordering; recipe ranking and its
stable tie-break remain feature-query responsibilities.

## Bounded dictionary changes

The private request operation records an immutable actor, resource scope, request
UUID, canonical language and positive generation in a queued `search.reindex`
job. It changes the desired dictionary without scanning existing documents.
Personal scopes derive the owner from the current identity; a budget dictionary
change requires a current budget owner. An unrelated instance administrator has
no budget authority. Neither a supplied actor nor a foreign personal owner is
accepted. The operation is not granted to clients or service roles: later
settings commands must authorize and call it within their own transaction.

A resource has one desired dictionary within its personal or budget scope.
Changing the interface language alone does not change a shared budget dictionary.
The future settings consumer must distinguish these operations. Aliases are
canonicalized before idempotency comparison. Replaying an exact request returns
its original receipt without resetting progress or replacing a newer generation;
a reused request UUID with a different scope, resource or canonical language is
rejected. Generations and progress stay within safe integer bounds.

The private batch operation requires the running job's token and fence, an
unexpired lease and a page size from 1 through 200. It rechecks cancellation,
active identity, current instance membership, resource ownership and the exact
profile/job/generation/language before writing. It locks the shared identity row,
then the job and profile, then UUID-ordered document rows in that scope. The
existing statement-level identity trigger also runs before document write locks,
so a stale Repeatable Read writer is rejected and may retry from a fresh snapshot.

Each committed page atomically updates derived documents, its UUID cursor and
job progress. It never changes financial fields or entity versions. Pages do not
skip locked rows. New or updated documents use the desired dictionary immediately,
including inserts below an existing cursor. A full page needs a subsequent page
to establish completion; an empty page is valid. A lost response resumes at the
committed cursor, including after a new claim. Progress counts processed rows,
not a permanently fixed dataset size while documents are changing.

Lease checks after document updates and after the final progress write roll back
the entire page if time expires inside either write. Cancellation, lost claims,
revoked authority and superseded generations return distinct private dispositions
without advancing documents or progress. Claim acquisition/renewal, scheduling,
terminal transitions, retries, user-visible status and event publication remain
owned by phase 04. This migration does not expose a runnable client job API.

This maintenance changes only derived search data. It does not enable financial
entry before local backup/recovery onboarding; later public settings consumers
must preserve that gate. The migration performs no unbounded backfill.
Existing-data upgrades remain blocked until a fresh verified backup and the
automated upgrade/reindex procedure are available. Scope/job disposal must account
for the private profile's restrictive foreign keys in its later lifecycle protocol.

The [execution evidence](../plans/migration/evidence/02.5-search-errors.md)
distinguishes local PostgreSQL, managed hosting and remaining adapter/UI checks.
The implementation follows the PostgreSQL documentation for
[explicit search configurations](https://www.postgresql.org/docs/17/textsearch-controls.html)
and [trigram indexes](https://www.postgresql.org/docs/17/pgtrgm.html).
