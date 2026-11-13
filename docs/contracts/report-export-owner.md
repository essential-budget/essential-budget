# Browser report export ownership

The production browser composes a disposable report Worker through Vite and a
session-scoped parent through `packages/platform`. Planner and History provide
captured tables to this boundary. The [table](report-table.md),
[workbook](report-workbook.md) and [protected archive](report-archive.md)
contracts retain their formatting, encryption and integrity requirements.

## Read scope and key enrollment

`captureReportReadScope` binds the actual active occurrence collection, budget
and committed revision. Viewers, editors and owners may export their readable
data. A missing permission denies access; a closed session, replaced collection,
budget change, pending mutation, refresh, recovery error or changed revision
invalidates preparation and delivery. Permission fields supplied by a form do
not grant access. The parent independently checks the same read scope.

`createReportExportSetup` holds the capture before preparing an ephemeral
passphrase-protected recovery key. Enrollment uses the existing recovery crypto
boundary and requires an independent recovery confirmation. It does not read or
change owner-only budget backup keys. No passphrase enters the report Worker.
Observable setup state contains only phase, a temporary download URL, sanitized
error and delivery receipt. Captured rows and key material stay private.

Retry keeps the same exact capture and key while their read scope is valid.
It never silently rebases to newer data. Cancellation, invalidation, disposal and
successful delivery release retained values and subscriptions. The download
click checks scope again before allowing navigation. The UI must clear enrollment
fields promptly and preserve the distinction between a report and a complete
recovery set.

## Mounted captures and enrollment

The mounted Planner and History controls use StandardModalLayout and the shared
archive download target. A stable session factory owns each dialog; changing the
factory disposes the previous owner and clears its form. Opening the dialog does
not capture report data. Create captures current filters, column order, language
and format only after rechecking the actual collection snapshot against the
rendered data. Loading, recovery failures, pending mutations and stale reads
disable creation.

Planner supplies its complete calculated filtered rows and accounts, retaining
the full forecast section totals. History supplies every item of its pinned
indexed search, including matches outside the rendered grid. Selection and
viewport do not limit either capture. Column labels follow the corresponding
grid. History's workbook uses a dedicated localized sheet label because the
English page title is reserved by the retained workbook writer.

The form clears passphrase, confirmation, visibility and independent-recovery
confirmation as creation begins. It closes an open recovery sheet, then clears
temporary caller enrollment strings as soon as the synchronous setup capture
returns. A failed or invalidated attempt requires new input unless the private
owner explicitly offers an exact retry. Cancel, dialog closure and scope loss
release the preparation. The ready link rechecks eligibility before navigation.

Typed English and Spanish copy and [user instructions](../user-documentation/report-exports.md)
explain passphrase recovery, opening with age, CSV text import and formula
prefixes, workbook memory and precision limits, and the report's limited scope.

## Worker execution

The strict command includes a hosted archive job, captured table, format,
protected key material and creation time. Cancellation and notices correlate to
the job. A ready notice must match its format, report profile, archive length,
protected-key length and digest. Unexpected ports, duplicate readiness, malformed
messages and invalid completion ordering fail the operation.

The Worker creates either the bounded CSV source or the in-memory workbook,
feeds it into encrypted archive staging, verifies every stored byte and disposes
the plaintext source. Its parent registers the one-use offer through the existing
browser archive delivery owner. The Worker retains the encrypted source until
delivery finishes and reports whether cleanup was confirmed.

Actual row work, encrypted writes, full readback and delivery reads report
monotonic progress, throttled to at most one notice per 500 milliseconds. Progress
renews a 120-second idle deadline; it is not a total report-size or duration
limit. Registration retains a ten-second bound. Cancellation allows up to ten
seconds for graceful cleanup, then always terminates the Worker. Ports,
subscriptions and the parent's busy state are released on every outcome.
Unconfirmed native cleanup remains pending for the existing job reclamation
path. In-memory workbook serialization can have no progress until it settles;
there is no synthetic heartbeat or streaming-workbook claim.

## Dependency documentation in browser builds

The pinned workbook bundle and decimal sources include upstream account URLs
in comments, diagnostics and package metadata. The web build replaces only the
reviewed links with account-independent package documentation or license links.
`config/dependency-documentation.json` records module names, complete source and
output SHA-256 values, URL fingerprints and exact occurrence counts. Every other
source byte, including copyright and license notices, is retained.

The build rejects changed source, unknown URLs, changed occurrence counts or a
different output digest. The pure preparation helper lives inside the web
workspace and is applied before both app and Worker bundling. The exact review
configuration is a global task input; changing it invalidates build hashes.
Dependency upgrades require a new review. This changes no runtime algorithm or
dependency version and does not relax artifact privacy rules.

## Verification boundaries

Pure protocol tests cover read eligibility and strict correlation. Integration
tests exercise actual collection invalidation, private setup state, interrupted
enrollment, retries, parent deadlines and native control-port behavior. Native
browser checks run the actual Vite-built Worker and production delivery owner,
save files, independently check ZIP inventory and CRC, decrypt in a fresh Worker,
verify exact recovered values and require confirmed staging cleanup.

The archive fixture supplies a synthetic feature capture. Separate mounted PWA
journeys use disposable PostgreSQL behind synthetic Auth/Realtime peers. They
exercise viewer access, complete Planner/History captures, localization, saved
files, cancellation and invalidation. Recovered files use independent standard
CSV and ZIP/XML parsers. These local checks do not establish real hosted-service
or packaged desktop validation.
