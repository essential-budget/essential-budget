# Reporting table values

The shared reporting preparation uses `essential-budget-report-table-v1` in
`packages/core/src/report-table.ts`. This is an internal value contract for
Planner and History exports. It is not a backup format or a downloadable file.
Platform encryption, file delivery and mounted export controls remain separate
dependencies.

## Captured values

A table contains its source, title, budget currency, formatting locale, ordered
columns and ordered rows. Optional `dateFormat` validates Short/Medium/Long for
captured date-cell rendering; older tables that omit it retain Medium. Columns
have stable identities, translated labels and
one cell kind: text, money or date. Record cells match their column kind exactly.
`null` means missing; an empty string and zero remain distinct values. Money is
always a safe integer in minor units. Dates use validated date-only strings.
Duplicate column or row identities, inconsistent row lengths, unknown fields,
invalid dates and unsafe amounts are rejected. At least one column must be
visible; an empty result may still contain a header.

Planner preparation consumes the shared calculated view after search. It keeps
the saved visible column order and resolves account columns by budget and account
identity, excluding foreign and historical account references. Running balances
appear only for the occurrence's source account and transfer destination.
The exported amount is the full effective amount retained by the reporting
contract, not the remaining-amount badge after partial payment. The due cell uses
the shared moved date or moved period range when applicable. Paid and automatic
values, directions and headers come from the caller's fixed language translator.

Planner sections retain the complete forecast's income, expense and difference,
even when search hides some events. Their totals are not recomputed from search
matches. Sections are reserved for spreadsheet presentation and rejected in
History tables. History preparation uses recorded account/category snapshots and
the shared explicit-time-zone action date. Deleted live references do not replace
recorded labels. Its caller must supply every row of the captured search, not
silently export only the currently loaded page.

## CSV encoding

`reportCsvRecords` validates and detaches the complete table before yielding its
first record. Records use commas and CRLF endings; text is double-quoted and
embedded double quotes are doubled. Embedded commas, LF and bare CR remain
inside their original field. Spreadsheet section rows are omitted. Missing cells
are empty; zero money is an explicit decimal value. Shared currency conversion
produces exact decimal text, including zero-, two- and three-decimal currencies
and safe-integer extremes. Shared date formatting uses the captured locale and
date style. History captures that style beside canonical date-only cells; Planner
retains its already formatted due labels and section headings. Neither path
changes stored dates or integer money.
These choices follow the record and field conventions in
[RFC 4180](https://www.rfc-editor.org/rfc/rfc4180).

Unpaired UTF-16 surrogates in column labels or text values fail explicitly.
Valid Unicode pairs are preserved; UTF-8 encoding must not silently replace
malformed text with replacement characters.

Text starting with a formula marker, including full-width variants and markers
after whitespace or control characters, receives a leading apostrophe. Text
starting with tab, CR or LF receives the same treatment. This also protects
untrusted column labels. Legitimate negative money follows the typed numeric
path and keeps its sign. The prefix becomes part of CSV data; this intentional
change must be explained by the export UI. CSV has no portable cell type, and
spreadsheet applications can reinterpret cells after saving and reopening.
No universal spreadsheet-safety claim is made. See
[OWASP CSV Injection](https://community.owasp.org/attacks/CSV_Injection).

The bytes preserve exact decimal money; a spreadsheet's automatic numeric import
may have a smaller precision limit. Consumers requiring every digit must import
those columns as text. The prepared [XLSX writer](report-workbook.md) preserves
these values without numeric rounding and uses string cells for user text.
Mounted export consumers remain pending.

## Owned UTF-8 source

`packages/platform/src/report-csv.ts` owns a disposable Worker document source.
Opening it advances the shared record generator immediately, validating and
detaching the complete table before returning. Each sequential read encodes at
most 65,536 bytes without a byte order mark. A record may exceed that size;
encoding resumes at its character offset and never splits a Unicode scalar
across loans. The source does not allocate one byte buffer for the whole report.
The captured table and individual CSV record strings still occupy memory.

The source yields to the event loop between chunks so cancellation messages can
run. It clears the prior loan before the next read and all owned bytes on
disposal, session cancellation or failure. Overlapping reads invalidate the
source. Consumers must copy or consume a loan before requesting another, dispose
on every outcome and terminate the Worker to release immutable strings. A later
invalid record invalidates the provisional encrypted output; no incomplete file
may be delivered. Encoding and allocation failures expose only sanitized errors.

## Delivery boundary

These pure functions perform no storage, download or network work. Platform code
must encode records, encrypt content and metadata with the approved age boundary,
include the passphrase-protected identity and verify the complete output before
delivery. Report encryption consumes plaintext chunks of at most 65,536 bytes;
this processing bound is not a report size quota. A report must remain clearly
distinct from a complete recovery set. This contract adds no plaintext download
option.
