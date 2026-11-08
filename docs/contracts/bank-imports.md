# Bank file and transaction identity contract

Status: G6 established in slice 01.2; implementation and executable format fixtures belong to phase 09. CSV parsing/matching behavior was inspected. OFX/QFX support is a new requirement, not an observed passing reference capability. [G5](simplefin.md) owns SimpleFIN's protocol and the unresolved production endpoint evidence in D093.

Slice 01.3 supplies the shared exact-decimal conversion, supported-currency,
safe-integer and aggregate guards in [core utilities](core-utilities.md).
The money suite exercises the numeric examples below and all 162 currencies
reported by the verified runtime. This does not implement file parsing,
preview, source identity, persistence or the format fixtures required below.

## Saved interpretation contract

Slice 05.5 adds a strict shared version-1 contract for saved CSV/OFX/QFX choices and
its private restore guard. Empty choices stay unspecified. Configured choices bind
the actual source format, explicit mapping/sign/date/number conventions and encoding;
OFX/QFX require a recognized named timezone. The 100-year window for two-digit years
is explicit, never environment-dependent. Unknown authority/credential fields and
unsafe or ambiguous counters/columns are rejected without rewriting source data.
Source-locale text is evidence; explicit date/number fields own interpretation.

This does not implement a file parser, preview or import commit. Phase 09 must consume
the shared contract, enforce the behavior below, verify required encodings/forms,
and require explicit supported choices before parsing/commit. It must not turn empty
saved settings into an automatic interpretation. See [portable interpretation](portable-backups.md#saved-import-interpretation)
and [executed evidence](../plans/migration/evidence/05.5-restore-import-options.md).

## Normalized records

An import context contains instance, budget, target account, budget currency, source format, explicit locale/date interpretation and a fresh import request ID. A normalized transaction contains `sourceKind` (manual/file/SimpleFIN), `sourceAccountId`, `sourceTransactionId?`, `sourceRevision?`, `postedDate`, `occurredAt?`, `description`, `amount`, `currency`, `pending`, and optional payee/merchant/reference/balance evidence. Raw lines remain local review input and are omitted from logs and ordinary events. Provider fields that were never supplied remain unknown; do not invent merchant identity from a payment reference string.

`amount` is a signed safe integer in the account/budget currency: credits positive, debits negative. Preserve source strings until exact decimal conversion; never multiply a binary floating-point major-unit number by 100. Use the selected currency's precision, including zero and three decimals. Reject excess precision unless a documented, explicitly confirmed source rule permits rounding. Reject mismatched currencies, impossible dates, unsafe values and aggregate overflow before any write.

The import preview states detected format, delimiter, encoding, column mapping, date order, decimal convention, sign convention, currency and per-row errors. Ambiguous interpretations need explicit selection. A partially parsed file must not look wholly successful. Commit a validated import transactionally or as explicitly idempotent batches with visible completion/retry state.

## CSV

Retain comma, tab, semicolon and pipe detection; quoted separators/newlines, escaped quotes, optional headers/preamble, reordered columns and debit/credit split columns. Recognize English and Spanish headers as hints; detection is not authorization to guess an ambiguous value. The user can map posted date, description, amount or debit/credit, balance, reference and source ID. A balance column must not be treated as the transaction amount.

Explicit date interpretations include ISO year-first, selected day-first/month-first numeric formats and localized textual dates. Two-digit years require a documented displayed interpretation; no environment-dependent pivot. Strip only allowed surrounding whitespace/currency notation under the selected convention. Parentheses and trailing minus rules must be previewed. A row with both nonzero debit and credit is an error unless the user selects a documented source-specific meaning.

## OFX and QFX

Support the selected documented SGML and XML forms through a reviewed parser. Phase 09 must pin its implementation and verify the official format contracts before claiming support. Read account identity, `CURDEF`, transaction `FITID`, `DTPOSTED`, optional user date, `TRNAMT`, `TRNTYPE`, `NAME`, `MEMO`, check/reference fields, and ledger/available balance timestamps. QFX-specific connection metadata does not grant permission or trigger outbound requests.

Disable external entities/network access, bound file/record/depth/text sizes, validate nesting and dates, and reject malformed encodings or mixed currencies. Preserve timezone offsets in source instants; derive posted date under the selected account/date convention instead of the machine's timezone. Keep account and balance records distinct from transactions. Missing FITID uses the explicit fallback identity path below, never a fabricated provider ID.

## Deduplication and Resolve

| Situation                   | Required behavior                                                                                                                                                                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stable source ID            | Unique within instance, connection/source and account, never globally by provider ID. A repeated identical record is a no-op; changed authorized source facts reconcile under version/state rules  |
| Pending becomes posted      | Use a supplied stable linkage where available. Otherwise present an explicit candidate; do not consume an unrelated identical charge or apply both automatically                                   |
| File without stable IDs     | Versioned canonical fingerprint includes account, date, signed minor units, normalized description/reference and source context. Preserve multiplicity of identical rows within the file           |
| Overlapping/reordered files | Compare occurrence counts and existing import evidence, not physical line number alone. Ambiguous identical transactions remain reviewable; never silently discard a legitimate second purchase    |
| Hash collision              | Compare canonical content as well as the hash; a collision cannot authorize deduplication or overwrite. Hash version is persisted                                                                  |
| Matching                    | Separate bank/source identity, imported record ID, manual transaction ID, receipt ID and occurrence `(scheduleId, position)`. Deterministic/model proposals cannot conflate them                   |
| Resolve/retry               | Authorization, source consumption, transactions, history, account deltas and dedup guards commit together. Retry returns the existing mutation receipt; concurrent sync/resolve cannot double post |
| Undo/delete/reschedule      | Reverse only the relevant financial effect and preserve other source guards. Replacing an account, editing a schedule or deleting a receipt must not resurrect a consumed bank row                 |

The reference's short hashes and content-based transaction uniqueness are observations, not sufficient target identity guarantees. Distinct same-date/same-amount/description transactions are legal. The existing merchant/counterparty identity distinction used by Compare Budget must survive the provider change; unavailable SimpleFIN/file fields remain unknown and first-occurrence suggestions must acknowledge that limit.

## Required synthetic fixture matrix

These are specified future fixtures, not files or executed tests already present.

| Fixture | Currency / format                                              | Independently specified outcome                                                             |
| ------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| CSV01   | USD; comma, quoted description, signed amount                  | `-12.34` → -1234; a quoted comma stays in one description; balance column ignored as amount |
| CSV02   | EUR; semicolon, Spanish headers, day-first, decimal comma      | `1.234,56` → 123456; `03/04/2026` means April 3 only after day-first selection              |
| CSV03   | JPY; tab, separate debit/credit, duplicate identical purchases | Debit `1250` → -1250; preserve both purchases, repeated file adds neither again             |
| OFX01   | USD SGML, stable FITID and ledger balance                      | Import transaction once; balance remains separate; overlapping import is idempotent         |
| OFX02   | JPY XML with explicit offset                                   | Preserve the selected account's posted date at timezone boundary; no decimal scaling by 100 |
| OFX03   | KWD XML, reordered records, missing/duplicate FITID controls   | `-1.234` → -1234; preserve legitimate multiplicity; conflicting IDs require review          |
| QFX01   | USD account export and repeated download                       | Stable source/account identity and no duplicate Resolve                                     |
| QFX02   | CAD escaped memo and pending/posted evidence                   | Decode text safely; do not infer a missing pending linkage as certain                       |
| QFX03   | EUR alternate encoding and non-ASCII names                     | Correct validated decoding and exact amounts; reject a mixed-currency account section       |

Add malformed quoting/XML, external entity, truncated input, unsupported encoding, huge row/depth, empty file, unsafe integer, fractional minor-unit, rounding, ambiguous date/sign and foreign-account tests. Include at least three committed public-safe fixtures per format, property-based currency/decimal cases, SQL identity constraints, concurrent mutation tests and both adapter/e2e journeys. Legacy file tests are inventoried in the [regression manifest](inventory/regression-dispositions.csv); none were executed for this documentation slice.
