# Search documents and language boundaries

Status: phase 02.5 is in progress. Migration `0038` implements maintained search
documents; 68 focused database/catalog cases and actual managed validation pass.
The complete local aggregate passes 611 database cases. Reindex jobs, translated error
mapping, feature queries, native/hosted adapters and performance gates are still
required. No complete search feature or phase acceptance is claimed.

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

## Remaining execution boundary

Changing a row's language rebuilds that row atomically. Bulk language changes and
existing-row backfills must use bounded jobs with recorded actor/scope, current
authorization, fencing, cancellation, restart and stale-generation protection.
The runtime job mechanism remains owned by phase 04; phase 02.5 must establish
and verify its search database operations before completing this slice. The
current migration performs no unbounded backfill. Existing-data upgrades remain
blocked until a fresh verified backup and the automated upgrade/reindex procedure
are available.

The [execution evidence](../plans/migration/evidence/02.5-search-errors.md)
distinguishes local PostgreSQL, managed hosting and remaining adapter/UI checks.
The implementation follows the PostgreSQL documentation for
[explicit search configurations](https://www.postgresql.org/docs/17/textsearch-controls.html)
and [trigram indexes](https://www.postgresql.org/docs/17/pgtrgm.html).
