# Phase 05 website/PWA dependency review

The implemented website/PWA data-protection boundary is sufficient to continue
Phase 06.1 onboarding and retained budgeting features. This is a dependency
review for development, not a whole Phase 05 or production-release pass. Native
physical backups, native UI parity and distribution/upgrade acceptance remain
open. The developer's website-first direction keeps those separate from this track.

| Requirement                                                             | Implemented evidence                                                                                                                                                     |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Owner recovery setup and independent passphrase                         | [Localized enrollment](05.1-recovery-setup.md), production Worker and committed SQL; no implicit budget/sample creation                                                  |
| Complete scoped encrypted export and safe download                      | [Budget controls](05.5-budget-export-ui.md), [personal controls](05.5-personal-export-ui.md), streamed ZIP verification and saved-file recovery                          |
| Atomic authorized restore and explicit device choices                   | [Restore UI](05.5-restore-ui.md), grouped projection, verified images and durable job/readback controls                                                                  |
| Resumable consistent hosted generations and meaningful storage failures | [Capacity admission](05.4-hosted-capacity-admission.md), current ownership/leases, all 39 source entities, previous-generation protection and exhaustive field inventory |
| Temporary browser work and uncertain requests                           | [Startup cleanup](05.5-startup-archive-cleanup.md), bounded cleanup, exact request replay and active-session cancellation                                                |
| Key rotation and loss of the original installation                      | [Rotation](05.6-passphrase-rotation.md), [replacement browser](05.6-replacement-browser.md), all four browser engine pairings without the original database/profile      |

The current admission checkpoint passes all sixteen budget browser cases on its
corrected migration, all twenty mutation/recovery smoke cases, all 871 platform
integrations and all 1,237 units. The 165 pure TypeScript files meet the per-file
four-metric gate. Actual database coverage includes all 152 selected SQL cases
across the corrected runs. Previous personal recovery and archive evidence retains
its stated source/runtime scope; it is not relabeled as a fresh hosted execution.

The implemented hosted path accepts owner requests and executes them through the
protected background dispatcher. The daily/weekly physical backup cadence,
catch-up and incremental-size obligations belong to deferred 05.3. R24 remains
In progress, as do the other mixed-platform recovery rows. No additional hosted
cadence or commercial resource policy is inferred from the desktop schedule.

The current backup boundary visibly refuses unsupported nonimage documents and
budget appearance references. The receipt/document and personal theme/icon consumer
phases must extend and verify recovery coverage before exposing those data paths.
Bundled default appearance requires no such external reference. This preserves the
future 10/11 requirements rather than treating their codecs as completed.

R25 remains Planned: existing-data upgrades require a fresh verified backup and
seeded compatibility/recovery tests under Phase 13. No production migration or
public release is authorized by this dependency review. Earlier real provider and
hosted-worker evidence remains explicitly scoped; composed admission in a deployed
hosted function and final runtime/device acceptance remain later validation work.

Continue directly to Phase 06.1. Port the original welcome/application presentation
and SASS, add an explicitly chosen localized sample, preserve skip-with-no-budget
behavior and reuse the existing mutation/bootstrap boundaries. Test actual SQL
rollback, ownership, retries and backup coverage with the consumer. GCP and the
deferred desktop track are not prerequisites.
