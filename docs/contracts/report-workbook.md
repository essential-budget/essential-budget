# Protected workbook preparation

The shared [report table](report-table.md) supplies selected Planner or complete
captured History rows. `packages/core/src/report-workbook.ts` prepares detached,
typed values and presentation. `packages/platform/src/report-workbook.ts` owns
the retained workbook library inside a disposable Worker. Mounted export controls
remain a separate consumer.

## Values and presentation

Visible columns and records keep their captured order. Planner sections retain
two merged rows: the localized group title and complete income/expense/difference
totals. Section totals come from the captured forecast, not the filtered rows.
Column headings use the retained blue fill; sections use gray. Negative amounts
and a negative section difference use red. Column widths retain bounded fitting
for names, amounts, dates, automatic flags, statuses and other fields.

Dates use the shared report formatter with the captured date style and explicit
text cells, preserving
calendar values without spreadsheet date conversion. Missing cells remain empty,
and zero remains numeric zero. Money is converted only at this output boundary
through shared currency utilities. Amounts whose integer minor-unit representation
has at most fifteen decimal digits become numeric cells with the correct currency
precision. Larger amounts become exact decimal strings with text formatting.
Their full safe-integer value is retained. User text, including formula-looking
names and URLs, becomes a string cell. The writer creates no formulas, hyperlinks,
macros, external relationships or conditional-format rules.

The worksheet name is a supplied, validated localized generic label, rather than
an arbitrary private budget name. The report title remains in the encrypted
manifest. Workbook creator and modifier fields are empty, and its core creation
and modification timestamps use the fixed January 1, 1980 instant.

## Text and format bounds

Literal `_xHHHH_` markers escape their leading underscore, and carriage returns
use the standard SpreadsheetML representation. Tabs, line feeds, Unicode pairs
and XML punctuation are preserved. Unsupported XML controls, DEL, unpaired
surrogates and the two invalid Unicode noncharacters are rejected before writing.
The retained library otherwise changes or drops some of these inputs. No value
is silently truncated or stripped. This follows the
[documented escaped-string rules](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oe376/bd0aa042-434a-4ca7-b25f-4e1fd25a954d).

Worksheet limits are 16,384 columns and 1,048,576 physical rows, including the
heading and both rows per Planner section. A cell has at most 32,767 UTF-16 code
units and 253 line feeds. The combined section rich-text cell is checked before
escaping. Worksheet labels have at most 31 characters and reject unsupported
syntax and the reserved `History` name, regardless of case. The mounted History
export uses its dedicated localized report label. These are format compatibility
bounds, not product quotas. Unsupported
input fails the complete workbook; no partial worksheet is delivered. Microsoft
publishes the [worksheet and numeric limits](https://support.microsoft.com/en-us/excel/excel-specifications-and-limits).

## Ownership and cancellation

ExcelJS 4.4.0 uses a complete in-memory browser workbook. The writer captures
validated data before asynchronous loading, yields after bounded batches of row
work, and observes cancellation during loading and serialization. It returns an
internal sequential source of at most 65,536 plaintext bytes per read. Consume a
loan before requesting another. The preceding loan and consumed backing bytes
are cleared; disposal or cancellation clears retained output. A serialization
buffer arriving after cancellation is cleared before it can escape.

No plaintext workbook is staged or downloaded by this module. Its caller feeds
the source to [protected report packaging](report-archive.md), disposes the
plaintext owner and always terminates the Worker to release library-owned
workbook objects and immutable strings. The feature must preserve read permission
and session ownership throughout preparation and delivery. The writer is not a
permission grant, a complete recovery set or a streaming workbook generator.

## Dependency scope

The retained dependency is pinned to ExcelJS 4.4.0. Its stable release dates to
October 2023; browser generation is documented as in-memory. The application uses
only document writing, with actual generated files and browser execution required
for verification. It does not accept external workbooks into this production
writer. See the [package documentation](https://www.npmjs.com/package/exceljs).

Reviewed resolutions pin UUID 11.1.1 and unzipper 0.12.5. No previous workspace
consumer used those packages. The former fixes the newly introduced locked UUID
advisory; the latter removes an undeclared legacy license from the Node dependency
graph. The published browser bundle is separate: it excludes unzipper and the
undeclared dependency but retains older UUID code. Source review finds only a v4
call in conditional-format serialization; report writing exposes no affected
v3/v5/v6 buffer APIs and creates no conditional-format rules. D1531 retains the
remaining bundled-code concern. No advisory-free browser-bundle claim is made.

Dependency versions, license declarations, audit comparisons, source-map review,
actual file checks and limitations belong in the slice's executed evidence.
