# Open defects

## D2087: Backup dialog sometimes reports the service unavailable without sending a request

Found 2026-12-30 in local WebKit runs of `budget-backup.spec.ts`, Spanish cases: right after sign-in, the
backup dialog opens with "temporarily unavailable" and stays there. It happened twice in about 30 Spanish
runs, and not in the CI runs at `8b75c9ab`. Both traces show no backup request leaving the browser, so the
refusal is local to the application. Which guard refuses is not established. A person can press Refresh.
Preserve `.local/ci-8b75c9ab/backup-dialog-*.zip`.

## D2081: WebKit cases fail intermittently in the complete local browser run

Found 2026-12-30 in the complete WebKit run recorded in D2056, with five workers beside the database
suite. Ten cases that passed in CI at `ea4e1f75` failed once, besides D2077. In four repeats all but
two passed every time. The exceptions:

- `planner-move.spec.ts`, "calendar same-day and empty-day drops submit once and keep controlled order",
  sometimes never marks the target day as a drop target: 2 of 16 fail when run alone. The original
  database helper fails earlier on this machine, so it gives no comparison.
- `reports-category.spec.ts`, "resolution Add stages one editor", sometimes waits for a Confirm Delete
  button that never appears: 2 of 8 fail with the new helper and 1 of 8 with the original.

`planner.spec.ts`, "Planner mode retry reveals the selected event in its payment month", failed in CI and
once here, then passed 4 of 4. In Chromium, `planner-move.spec.ts`, "dropping across a week
heading", failed once and then passed 4 of 4. No cause is established. Preserve
`.local/test-database-sessions/tri-*.json`.

2026-12-30: the calendar drop case is explained and corrected in D2084. In CI at `8b75c9ab`, WebKit fails
`reports-sankey.spec.ts`, "Sankey payment, Paid status and deletion", waiting for the same Confirm Delete
button. Three more WebKit cases fail there once, without a cause: `planner-move.spec.ts`, "replaying an older
successful calendar move", stays on November; `instance-member-reset-controls.spec.ts`, "native validation,
keyboard focus and project binding", does not show the earlier attempts; and `personal-export.spec.ts`,
English recovery, does not finish verification in 45 seconds. On slowed WebKit here the first passes 5 of 5,
the second 4 of 4, and the two Confirm Delete cases 2 of 2 each. The export case was not repeated. Preserve
`.local/ci-8b75c9ab/`.

The Sankey case fails in both WebKit CI runs that day. It deletes one item right after resolving another.
After the resolve, Reports refreshes twice and disables Delete during each refresh, with 50 to 330 ms
between them, so a click can be lost there as in D2084. That is a candidate, not a cause: 21 slowed local
runs all pass. In the second run `personal-export.spec.ts`, Spanish unsubmitted, also exceeds 45 seconds, and
`occurrences.spec.ts`, "staged transactions remove unsaved new work", keeps $2.50 after an edit to $4.00.
The last one passes in the complete local file in both engines.

## D2080: Opening a budget waits for a long chain of sequential reads

Found 2026-12-29 while tracing D2056. With a fixed delay on every request, the planner's first row
appears after about 3.0 s at 100 ms and 6.5 s at 300 ms, and history after about 3.5 s and 7.1 s. The
trace shows accounts, categories and flows read twice and four `fn_changes_read` calls in sequence. The
session's single read queue is the deliberate resolution of D1268, so any change must keep its
admission bound. This is synthetic delay, not measured hosted latency. Preserve
`.local/test-database-sessions/t-*.jsonl`.

2026-12-30: with four browser workers and a load average of about 16, one planner opening needed more
than five seconds to show its first row. Its trace shows the same reads still in progress, not a
stalled page: the first occurrence read started 5.0 s after the page opened.

## D2075: Two mutation smoke cases after cursor history pruning fail in CI

Found 2026-11-29 in the split gate's database stage at `ea4e1f75`, `test:e2e:smoke`, 18 of 20
passing. `scripts/browser/mutations.spec.ts:567` ("a pruned cursor requests and applies a complete
authorized snapshot") expects a cursor in `resync` with reason `history-pruned` and finds none
(line 596). `mutations.spec.ts:602` ("committed restore refreshes session settings and owned budgets
after cursor history pruning") expects `html[lang]` to become `es` after the restore and keeps `en`.
Both cases follow cursor history pruning. This is the first CI run in which the smoke step was
reached since D2066, so whether they fail on `main` or locally is unknown. Not reproduced; no
fixture, deadline or assertion change. Preserve `.local/ci-ea4e1f75/database.log`.

Both cases passed in CI on 2026-12-30 at `8b75c9ab`. One run does not show why they failed before.

## D2072: U4 rehearsal sometimes classifies the documented provider's switch as mixed

Found 2026-11-29 in the first split-gate run at `7bae92a0`, pull-request run, database stage.
`packages/feasibility/tests/function-switch.integration.test.ts`, case "reports each documented
behavior as its own outcome", expected S4 `no-mixed-round-seen` for the scripted documented
provider, which switches a set at once, and received `mixed`. All other outcomes matched. The same
case passed in the push run at the same commit. If the classifier or its sampler can report a mixed
round for a provider that never serves one, U4's hosted run could report a mixed switch that did not
happen. Not reproduced or measured; no fixture, sample bound or classifier change. Preserve
`.local/ci-7bae92a0/database-pr.log`.

Second sighting, 2026-11-29, at `ea4e1f75` in the database stage's `test:integration` (142 s): the
same case fails, this time as `expected [] to have a length of 2 but got +0`. Still not reproduced.
Preserve `.local/ci-ea4e1f75/database.log`.

Third sighting, 2026-12-30, in CI at `8b75c9ab`: S4 again reads `mixed`. A round is ten requests, so a
whole switch that lands inside one shows both sets, and the classifier called that mixed. Given one such
round between a whole old one and a whole new one, the earlier code returns `mixed`.

Changed 2026-12-30. The classifier reports that single round as `switched-inside-a-round`, which claims
neither a clean nor a mixed switch; two such rounds in a row, or any other neighbor, still read `mixed`.
The scripted documented provider now switches between rounds, so the rehearsal no longer depends on
timing. The 25 controls and 4 rehearsal cases pass. The second sighting, where S9's two switches did not
overlap, has another cause and keeps this entry open.

## D2071: Portable recovery integration case exceeds its five-second deadline in CI

Found 2026-11-29 in the first split-gate run at `7bae92a0`, push run, database stage.
`packages/platform/tests/portable-recovery.integration.test.ts`, case "preserves projection failure
over cleanup failure and refuses failed normal closure", ended with `Test timed out in 5000ms` at
5,246 ms; 253 of 254 platform integration files passed. It passed in the pull-request run's
integration step at the same commit. Not reproduced or measured; no deadline change. Preserve
`.local/ci-7bae92a0/database.log`.

## D2070: WebKit recovery Worker large case does not finish cleanup of its job storage

Found 2026-11-29 in the pinned Linux WebKit container, after D2069's patch let encryption succeed.
The case `selected-file recovery Worker large` failed 3 of 10 repeats. Delivery and recovery
complete. Then `recovery-worker-browser-fixture.ts` reclaims each job up to eight times, with no wait
between tries, and its check `owned cleanup complete` fails. The test's teardown then fails with
`NoModificationAllowedError: The object can not be modified.` while it empties the synthetic origin's
storage. `reclaimBrowserArchiveJob` reports any `DOMException` other than `TypeMismatchError` as
`pending`. No earlier log here shows this error, so it is new evidence. It may predate the patch,
because the large Worker case almost always failed earlier, at encryption. Chromium was not run here.
Hypothesis, not measured: WebKit keeps the ended Worker's storage handles for a while after
termination returns. Not fixed. No fixture, retry or limit change until the cause is measured.
Preserve `.local/d2069-fix/repeat.log`.

## D2068: Invitation email component case fails fast in CI with the runner to itself

Found 2026-11-29 at `18dfbb90`. With `test:component` in its own turbo run, one `local-gate` run
fails `group-invitation-email.component.test.tsx`, "closing a prepared form sends nothing and a new
explicit form gets a fresh request", and passes the other 321 (suite 98.7 seconds). The case fails
after 136 ms, not at a deadline: at line 231, the third `open()`, the synchronous query finds no
"Send invitation email" dialog right after the click. The page snapshot shows that invitation's
"Send invitation email" button enabled and every section `aria-busy="false"`. The panel's click
handler returns early when `waiting` or the `operation.current` ref is set; a ref can be set while
the page still renders as idle, which would fit, but that is a hypothesis. The same case failed at
`c521c89c` (D2063), and the six CI component runs since D2063's fix passed. Not reproduced: the file passes 40
of 40 runs on this machine. Preserve `.local/ci-18dfbb90/` and `.local/d2063-invite/`. No test or
source change.

## D2067: CI browser suites fail on timeouts when they run together beside the native check

Found 2026-11-29 at `e5a4ba55`, the first head whose CI gate reached the browser stage (after D2066's
120-minute measuring bound). Both `local-gate` runs fail after about 32 minutes in the main turbo
run, where `check:archive-delivery`, `check:archive-storage` and `check:pwa` each start one
Playwright worker at the same moment as `check:native`, on a 4-vCPU runner. `check:archive-delivery`
fails `selected-file recovery Worker large` at its 60-second test limit (both engines in one run,
WebKit in the other; 50 and 51 of 52 pass, and its Chromium file took 12.0 minutes), and turbo then
stops the other two. By then `check:archive-storage` lists four cases in each run, three failed and
one interrupted by the stop (Chromium `report archive stages encrypted bytes and verifies full
native readback`, both engines' `personal-export-many`, and one WebKit `writer-*` case), on
`Fixture worker timeout`, deep equality and `NoModificationAllowedError` in teardown, with 55 and 57
not run. `check:pwa` lists four Chromium cases in one run, three failed and one interrupted
(`budget-forms` conflict reads and three `budget-sharing` cases), with 1,264 not run. The WebKit `personal-export-many` timeout is D2057 and the teardown lock matches
D1194, both seen before only while other browser suites ran. Contention fits the timeouts, as in
D2063, but is not measured: browser suites run on this machine only with a go-ahead. By developer
decision `verify` now runs the three suites one at a time, each in its own turbo run after the main
run, the same locally and in CI; no deadline or test changes. The next CI run shows whether each
passes alone and how long it takes. Preserve `.local/ci-e5a4ba55/`.

At `dcbcbb6a`, with the suites run one at a time, the main turbo run takes 7.4 and 7.5 minutes
(about 27 before) and `check:archive-delivery` alone takes 6.1 and 7.3 minutes (24 to 26 before).
Chromium passes all 26 of its cases in both runs; WebKit on the Linux runner fails 3 and 4. So
contention does not explain these failures, and several are not timeouts. `saves and independently
recovers 261 encrypted entries` returns `{ state: "failed", code: "recovery_failed" }` instead of a
recovered archive of 261 entries; `selected-file recovery Worker large` and `Worker production` wait
60 seconds for a `download` event that never comes; `browser download cancellation cleans the real
encrypted archive` gets an offer whose `bytes` is undefined; and `session cancellation during
browser transfer` times out in one run. Earlier evidence records WebKit passing these cases on
macOS, which has not been rechecked here; this is the first CI run to reach the suite. `verify`
stopped there, so `check:archive-storage` and `check:pwa` did not run. By developer decision the
three suites now run in one turbo run with `--concurrency=1 --continue=dependencies-successful`:
still one at a time, every suite runs to the end, and the run still fails if any suite fails.
Preserve `.local/ci-dcbcbb6a/`.

Reproduced 2026-11-29 in Linux WebKit, with the developer's go-ahead, in the official Playwright
image for the pinned 1.64.1 (`mcr.microsoft.com/playwright:v1.64.1-noble`, arm64 digest
`sha256:f609973e8fd93f38a5ddfd706a65805294247dae8d81b2541c0afe2787746197`), with 4 CPUs, 7 GB and
no network. The checkout is mounted with host-built packages. The probe server's one `bun build` is
replaced by a shim that refuses any other command and requires that build's four outputs, which
were built on the host by the same command with bun 1.3.13. Differences from CI: arm64 rather than
x86_64, and Node 26.13.0 rather than 22.22.3 for the runner and server. The WebKit project passes 24
of 26. The two that fail are the large archive cases, `saves and independently recovers 261
encrypted entries` and `selected-file recovery Worker large`, and both wait for a `download` event
that never comes. Rerun alone with a 300-second limit as a diagnostic (the suite's limit is
unchanged), both still wait the full five minutes, so the large download hangs rather than runs
slowly. The offer itself returns. The small-archive cases that failed in CI (`Worker production`,
the cancellation cases) pass here. Why WebKit never starts the large download, and whether the
service worker or the browser stops it, is not established. Preserve `.local/d2067-webkit/`.

Cause found the same day: D2069. The large export fails before any download is offered. `start()`
returns `{ state: "failed", code: "recovery_failed" }` after about 1.3 seconds, and the test does not
check that result: it clicks a `#download` link that never received an `href`, so no navigation or
download begins and the case waits out its limit. The Playwright trace shows the link without an
`href` in the large case and with one in the small case. The 261-entry failures that reach recovery
come from the same cause in the recovery check, which rebuilds the expected archive. The test's
silent wait on a failed offer is a second, test-side finding: it turns a fast refusal into a timeout.

At `18dfbb90` (job 141280721409), with all three suites run to the end, archive storage took 10
minutes and failed 5 WebKit cases, each ending in `recovery_failed`; that is the same cause (D2069).
The job then ended at its time limit (D2066) before the other two suites reported.

## D2066: CI local gate reaches its 25-minute job limit before its later stages run

Found 2026-11-28 at `b3b163fb`, the first head where the component stage passes in CI (D2063). Both
`local-gate` runs pass `format:check` and the component stage (322 of 322, in 107 and 124 seconds),
then GitHub cancels the job at `timeout-minutes: 25`, at 06:33 UTC in both, while the main turbo run
is still going: `check:hygiene-artifacts` had printed and `check:native`, `check:pwa` and the archive
checks had not. Coverage, integration, PostgreSQL, browser end-to-end and smoke stages never start.
The limit dates from the workflow's creation and no complete gate has ever run in CI, so the real
duration is unknown. By developer decision the limit is raised to 120 minutes as a measuring bound;
the lasting limit is to be set from the measured stage times plus a margin. Preserve
`.local/ci-b3b163fb/`.

At `18dfbb90` (job 141280721409) the gate reached the browser stage at 08:36 and archive storage
reported at 08:46. The job was then canceled at the 120-minute limit at 10:19 with no further output.
Turbo prints a task's output only when it ends, so the log does not name the suite that was running.
Archive delivery alone took 5.6 and 6.9 minutes at `dcbcbb6a`, so the likely one is the PWA suite,
whose 1,328 cases run one at a time in two browsers. No complete gate run exists yet, so the lasting
limit is still unmeasured. Preserve `.local/ci-18dfbb90/`.

Developer decision, 2026-11-29: split the gate into parallel CI jobs with five safeguards. The stages
in `scripts/ci-gate.json` run one job each through `bun scripts/ci-gate.ts run <stage>`:

- **Every check runs.** `bun scripts/ci-gate.ts check`, now part of `check:source`, fails when the
  stages and `verify:foundation` differ, when a flag would narrow what a task covers, or when the
  shards of a split check do not cover it exactly once.
- **One result.** The `local-gate` job always runs, needs every stage and the coverage job, and fails
  unless each one succeeded. The same check fails if the workflow lets it be skipped or stops needing a
  job.
- **The same build.** The build stage records a digest of every built file (1,403 locally) and
  shares its turbo cache. Each other stage restores that output and fails unless every file matches
  before and after it runs.
- **One coverage report.** The coverage job fails unless both coverage files arrive and nothing else
  does.
- **The single command.** A `full-gate` job runs `bun run verify:foundation` on one machine on request
  (`workflow_dispatch`).

Ten planted defects in the real files were each caught: a dropped step, an added step, a dropped
shard, a narrowing flag, a skippable summary, a dropped need, a moved stage, a skipped and a missing
job at run time, and a weakened single-command job. A changed digest, a missing manifest, a planted
extra built file, a missing report and an extra report also fail. After `apps/web/dist` was deleted,
the restore step put back all 1,403 files unchanged. The
policy has 22 unit cases at 100% on all four metrics. Playwright's two shards split the PWA suite by
browser: 664 Chromium cases and 664 WebKit cases, with none shared and none missing.
`scripts/run-local.mjs` now places its cache flag before `--`, so arguments after it reach the task.
Each job's limit is again a measuring bound. Not yet run in CI.

First split run, at `7bae92a0`. Build, component, native and archive passed in both runs, with
D2070 not appearing. The build restored from the turbo cache in under 2 seconds in each stage, and
all 1,403 files matched before and after every stage, including `check:cache`'s rebuild. Two faults
of the split itself were found and fixed:

- **Coverage controls ran out of time.** `check:controls` timed out: `gate-controls.py` ran the full
  unit coverage suite under a 120-second limit, while that suite alone took 321 seconds in the same
  job. It had never run in CI, because the single job never reached it. The two coverage controls now
  have a 900-second limit, set from that measurement with a margin. Locally, all fourteen controls
  pass.
- **The PWA jobs had no database image.** The Chromium PWA shard failed 567 of 664 cases in 21
  minutes, 566 of them with `Disposable database: docker run failed`. Its disposable PostgreSQL uses
  `--pull=never`, and the PWA jobs did not pull the image. Both PWA jobs now pull it.

In both runs the database stage then ran `check:database` from about 16:22 until its 90-minute limit
canceled the job at 17:40, without reporting. Turbo prints a task's output when it ends, so its
progress is unknown. Locally the suite has 5,434 cases. The integration step before it took 119 and
652 seconds. By developer decision the database stage's limit is raised to 240 minutes to measure it.

## D2065: Windows native check refuses its storage cases by design, so `check:native` cannot pass there

Found 2026-11-27 at `2f73735e`, the first CI run whose Windows job reached
`check-local-storage.py` (D2058). Its `StorageProcessTests.setUpClass` raises
`Native Windows storage ACL implementation remains unavailable` on any non-POSIX system, so
`check:native`, and with it the Windows desktop job, fails on Windows until that implementation
exists. This is a deliberate refusal, not a regression: the Windows storage work is desktop scope,
which the website track defers. Making the job pass needs either that implementation or a developer
decision on how CI treats a refused platform; skipping the cases would weaken the check, so neither
is done here. Preserve `.local/ci/140694038270.log`.

Developer decision, 2026-11-27: leave the Windows desktop job red until the Windows storage
implementation exists. Do not mark it expected-fail or skip the cases; a red Windows job on this
branch is not evidence against other work.

Found 2026-11-29: the refusal's message is out of date. The Windows storage prerequisite
(`docs/plans/migration/evidence/03.3-windows-storage.md`) already implements the Windows storage
ACLs and passes its cases on Windows Server 2022 through `check:windows-storage`. What has no
Windows form is `check-local-storage.py` itself, which `check:native` runs on every platform. The
developer asked on 2026-11-29 to include Windows in the CI fix.

Change, 2026-11-29: on Windows, `check-local-storage.py` now runs `check-windows-storage.py` and
`check-windows-installation.py`, the 03.3 cases on actual Win32 handles, instead of refusing. Both
run, and the check fails if either fails. On POSIX the 10 Unix cases run unchanged, and any other
platform fails. The Windows scripts cover ACLs, process exclusion, crash and error release,
concurrent creation and installation records. The three Unix socket namespace cases have no Windows
form, because the Windows PostgreSQL server listens on `127.0.0.1` with `unix_socket_directories=`
empty. `check-local-storage-controls.py`, added to `check:native`, caught each of five planted
routing defects. Whether those cases pass on the CI Windows runner, and what `check:native` meets
after them, is not yet measured.

Measured 2026-12-30. At `8b75c9ab` the Windows job reaches its 35-minute limit in both CI runs, inside
`verify:native`. At `2f73735e`, where the storage check stopped at once, that whole step took 9 minutes, so
more than 20 minutes went to the storage check or something after it. The logs do not name the running case.
Each fixture call starts a PowerShell process that searches every module directory on the runner. The
fixtures now search only PowerShell's own modules. In a separate `windows-2025` job with that one change, all
14 storage cases pass in 59 seconds and the installation check passes in 36 seconds. No case, assertion or
limit changed.

That job also ran every later script in `check:native`. All pass except two, which had never been reached on
Windows. `check-native-test-results-controls.py` read UTF-8 sources in the Windows default encoding, and
`check-windows-supervisor-controls.py` expected `\n` from a child whose text stream writes `\r\n`. The first
now names UTF-8, and the second child writes its bytes directly. The encoding failure is reproduced on macOS
with that default and passes after the change. Neither correction has run on Windows, and neither has the
complete `check:native`, so this stays open until the Windows desktop job passes. Preserve
`.local/ci-windows-fixture/job.log`.

## D2062: Local baseline build script does not rerun when the generator's core sources change

Found 2026-11-27 while tracing the Windows ownership failure in D2058. `apps/desktop/src-tauri/build.rs`
tells Cargo to rerun the local baseline generation when `scripts/build-local-baseline.ts`, its two
script helpers, the migrations, `package.json` or `bun.lock` change. Since `3cf11f17` the generator
also imports `packages/core/src/database-migrations.ts`, `database-migration-sql.ts` and
`primitives.ts`, which are not on that list, so an incremental native build after a change to them
can embed a stale `local-baseline.sql`. Not reproduced: this machine has no Rust toolchain. A clean
build and CI's fresh checkouts are unaffected. No source change yet; the fix is the same list derived
or widened, verified where Cargo runs.

## D2059: Sankey combination unit case exceeds its five-second deadline under heavy load

Found 2026-11-26 in the release packaging coverage stage. `sankey-chart.unit.test.ts`, case "keeps
every level/detail combination finite with exact original path amounts", ends with `Test timed out
in 5000ms` in two coverage runs, at load averages of about 50 to 70 while another project's browser
suite ran on the same machine. The same file passes all 15 cases run alone, and a later coverage run
passes all 5,837. No Sankey source changes in this slice. Load is observed context, not an
established cause. Preserve `.local/provisioning-release-packaging/final/coverage.log` and
`rerun-sankey.log`. Do not raise the deadline or shrink the combination set; measure the case's own
duration first.

## D2058: Hosted validation workflow fails on main in every job

Found 2026-11-25 while preparing the owner sign-in slice for review. The five most recent `Validate`
runs fail, including both pushes to `main` on 2026-11-22. In the latest `main` run all four jobs
fail: the three desktop build jobs at `bun run build` and the local gate job at
`bun run verify:foundation`. The desktop step is consistent with D1935, which fails the same build
locally; the local gate job's cause was not read.

Read 2026-11-27 from the branch's push run for `5fb8fe1b`: all four jobs (macOS, Ubuntu and Windows
desktop builds, and the local gate) stop at the same `ERR_MODULE_NOT_FOUND` for
`apps/web/dependency-documentation.js`, which is D1935. The local gate reaches it in `verify`'s build
stage, so none of its later stages ran. D1935 is now fixed on the branch; this stays open until a
CI run on that fix shows what, if anything, fails next. Preserve `.local/ci/46025414630.log`. No workflow or source changes in this slice. A
pull request from any branch will report a failing check until this is resolved, so a red check
there is not evidence about that branch. Read the failing job logs, link the cause to D1935 or a new
entry, and do not treat an unrelated green rerun as resolution.

Read 2026-11-27 from the runs on the D1935 fix: every job passes the build. Ubuntu then failed to
link the desktop shell without `libsecret-1`, and Windows' ownership check reported only that its
valid sample did not compile, so `b0fcca3f` installs `libsecret-1-dev` and makes the check print
the compiler's errors. On `b0fcca3f` macOS and Ubuntu pass, and the Windows errors show the desktop
crate's build script failing to generate the local baseline inside the check's isolated source copy:
since `3cf11f17` (on `main`) the generator imports three `packages/core/src` modules the copy never
held. The check now derives the generator's sources from its relative imports and refuses any
package import other than `zod`; locally the derived copy generates a baseline byte-identical to the
real tree's. Windows was not rerun before this entry was written, and the local gate job's result
was not yet reported. Preserve `.local/ci/140661440198.log`. D2062 records the same missing inputs
in `build.rs`'s rerun list.

On `879a5021` Windows still panics at the same assertion, and `build.rs` discards the generator's
error. Windows runners check out with `core.autocrlf=true` and the repository had no
`.gitattributes`, so the SQL files can arrive with CRLF line endings; locally a CRLF copy of the
generator's inputs fails with `Migration checksum mismatch`, while the LF copy passes. That is the
leading hypothesis, not yet the observed cause. A `.gitattributes` now keeps `*.sql` LF on every
checkout, and the check runs the generator in its copy before Cargo and prints the generator's own
error. Preserve `.local/ci/140668181200.log`.

On `1e3d11a0` Windows generates the baseline and passes ten ownership controls, which confirms the
line-ending cause for the SQL. It then stops at "Shutdown destructor control requires source
review": the check counts an exact LF anchor in `windows_server_process.rs`, which a CRLF checkout
matches zero times (reproduced locally by converting the file). Every tracked text file is already
LF in the index, so `.gitattributes` now keeps all text LF on checkout rather than only SQL, with no
content change. The local gate passed its build and failed one component case (D2063). Preserve
`.local/ci/140675151595.log`.

## D2057: WebKit personal export archive case times out in its fixture worker on main

Found 2026-11-25 in the stage-by-stage baseline on untouched `main` at `59249190`.
`check:archive-storage` reports 239 passes and one failure:
`[webkit] archive-storage.spec.ts:291 personal-export-many composes a verified owned personal archive`
ends after 30.7 seconds with `Fixture worker timeout`, and its teardown then reports
`NoModificationAllowedError`. Two later runs of the same stage on the owner sign-in branch pass all
240 cases. The teardown error matches D1194, a different spec; no shared cause is established. Other
browser suites were running on the same machine at the time, which is context and not an established
cause. Preserve `.local/provisioning-owner-sign-in/baseline-main/turbo-check-archive-storage.log`.
No archive source changes in this slice. Passing repeats do not erase the original failure.

## D2056: Browser stage reports 186 Chromium failures concentrated in planner and history grids

Found 2026-11-25 in the owner sign-in gate run on `feature/phase-07-groups`, under `TZ=UTC`, at
about 03:00 to 05:00 UTC on 2026-11-26. `check:pwa` completes its Chromium pass with 478 passes and
186 failures of 664. The run was then stopped by developer direction after 175 passes and 5 failures
of 180 WebKit cases; 484 WebKit cases did not run. One Chromium failure is D2030. The rest
concentrate in occurrences (33), history (29), resolution (26), planner (21), planner-move (21),
history-deletion (16), report-export (13) and budget-backup (9), with one or two each in twelve other
specs. Of 192 saved failure reports, 59 wait for a planner grid row by ID, 45 for a history grid
row, 20 for planner grid text and 15 fail a deep equality in budget backup.

**Not attributed.** `accounts.spec.ts:413` fails the same way on untouched `main`, where the
baseline browser stage was stopped after 48 cases, and fails in both engines here. No other failing
case was compared with `main`. The owner sign-in slice adds a session method that no screen calls,
which makes it an unlikely cause but does not measure it. Unverified possibilities: affected specs
fix the page clock at 2026-11-07 while the disposable database uses the real date, which had moved
to a later week and, in UTC, a later day than local time; and the machine was shared with another
browser suite. The WebKit pass stopped before the affected specs, so whether they fail in both
engines is unknown.

Preserve `.local/provisioning-owner-sign-in/branch-gate/turbo-check-pwa.log` and
`pwa-browser-results-stopped/` beside it. On a quiet machine and untouched `main`, run
`accounts.spec.ts:413` and one failing case each from the planner, history and occurrences specs
under `TZ=UTC` and under local time. Do not change deadlines, fixtures or assertions before the
cause is reproduced, and do not record the browser stage as passing from a partial rerun.

**Attribution, 2026-11-26.** The four listed cases ran on untouched `main` at `59249190` and on
this branch at `0ac96f38`, each under `TZ=UTC` and under local time (UTC-7, the same calendar day
as UTC at the time), Chromium only, one worker, at load averages of 6 to 12 with one other
project's browser worker running. Each run covered seven cases: the accounts case and both
languages of `planner.spec.ts:990`, `history.spec.ts:338` and `occurrences.spec.ts:349`.

- `accounts.spec.ts:413` fails in all four runs with a strict-mode locator violation, now D2060.
  It is not part of this defect's grid failures.
- Both planner and both occurrences cases pass in all four runs on both trees (16 of 16).
- `history.spec.ts:338` fails once on each tree, with the same signature as the original run (the
  grid is mounted but the seeded `Groceries` row never appears within five seconds): `en` on `main`
  under local time and `es` on this branch under UTC. The other six history executions pass.

The one grid failure that reproduced, history, also fails intermittently on untouched `main`, once
in four runs on each tree, so this branch is not needed to cause it. It seeds fixed dates and passes
most runs from the same seed on one calendar day, so it is timing-dependent, not a calendar effect;
both failing traces show every RPC answered 200. The planner and occurrences failures did not
reproduce on either tree at load 6 to 12, on a day when UTC and local time agreed, so they remain
unattributed; load or the UTC-ahead-of-local date may explain them, and neither is established. The
specs pin the page to `America/New_York` with a frozen clock, so `TZ` reached only the Node side.
The defect stays open for the history failure and the unreproduced grids.
Logs: `.local/d2056-attribution/`. Next: trace the history grid's first render in a failing run
(which read or subscription leaves the rows unpublished) before any deadline change.

**Both engines, 2026-11-29.** The split gate at `ea4e1f75` ran both shards to the end. Chromium
(shard 1) failed 176 of 664 and WebKit (shard 2) 128 of 663, each in about two hours. WebKit's
failures concentrate in the same specs: history 29, planner 19, planner-move 16, occurrences 15,
history-deletion 11 and resolution 10. Its most frequent locators are the same: 40 waits for a
history grid row and 24 for planner row `00000000-0000-4000-8000-000000000061:1`. So the grid
failures occur in both engines. They are still not attributed. Preserve `.local/ci-ea4e1f75/pwa-1.log`
and `pwa-2.log`.

**Cause, 2026-12-29.** The rows are not lost. The page is still loading when the five-second
expectation ends. Two things add up: each synthetic request ran one or more statements through
`DisposableDatabase.sql`, which started two Docker client processes per statement (about 350 ms per
request on this machine, idle), and the application waits for about 17 request steps in sequence before the
planner shows a row and about 18 for history (D2080). Nine Chromium cases from `history.spec.ts` and
`occurrences.spec.ts` ran with one change at a time: unchanged, 0 of 9 pass; a 25-second expectation,
9 of 9; a faster database helper with the original five seconds, 9 of 9. The frozen page clock and
the UTC date are not involved.

**Change, 2026-12-30.** The database helper reuses one shell in the container (see D2061). No
deadline or fixture changed. Three planted defects in the new helper and one earlier design that reused
connections each fail its integration tests, as does removing shell reuse. Two cases had depended on
the slow helper and changed:

- `categories.spec.ts`, "financial dependencies refuse a subtree type change", reopened the type picker
  about 120 ms after confirming it, while it was still closing, and the new picker was dismissed. The
  case now waits for the picker to close: 12 of 12 across both engines.
- `backup-maintenance.database.test.ts`, "allows service housekeeping after original ownership, job and
  current-pointer changes", moved a lease to one second ago without moving the heartbeat, which
  `ck_jobs_lease` refuses unless a second has passed. It now moves both, as its sibling cases do.

Local results on macOS, not CI: Chromium 652 of 664 pass and WebKit 643 of 664 with one skipped. Of the
CI failures at `ea4e1f75`, 166 of 176 in Chromium and 118 of 128 in WebKit pass. The database suite
passes 5,444 of 5,445 cases; the remaining one is the lease case above, which then passes with its
file 3 of 3. The browser and database totals were measured before that last correction. The remaining
failures are D2030, D2060, D2076 to D2079 and D2081. This stays open until a CI run confirms
it on Linux. Preserve `.local/test-database-sessions/`.

## D2030: Chromium can redeliver one claimed upload after a connection reset

The actual loopback multipart graph passes seven cases but fails the exact single-delivery
regression in Chromium: after the server reads the complete POST and closes the connection
without response headers, it receives three uploads. The application has one remote claim
and issues one fetch; reload recovers the marker rather than initiating another upload.
Preserve `browser-third.log`, the original suite and trace under
`.local/provisioning-function-upload/`. Keep the exact one-delivery assertion failing until
a supported idempotent provider operation or a proven transport boundary resolves it.
A database claim alone cannot fence retransmissions inside a browser network stack.
The instrumented repeat records one initial application dispatch, three initial deliveries,
zero resumed application dispatches, three final deliveries and one remote claim write.
`browser-diagnostic.log`, its trace attachment and `delivery-observations.json` preserve the
measurements. The same exact one-delivery assertion remains enabled and failing.

The current Chromium network implementation can resend a request on a reused connection
before receiving a response, without checking the method in `ShouldResendRequest`. See the
[network transaction implementation](https://chromium.googlesource.com/chromium/src/+/HEAD/net/http/http_network_transaction.cc).
This explains a plausible mechanism, not measured hosted behavior. Provider recovery and
exactly-once delivery remain unaccepted. Continue independent provisioning work without
weakening the regression, treating an expected failure as passing, or introducing an application
server. Add direct application-dispatch counts and server-delivery counts to the regression
evidence and preserve both the failing original and any later resolution.

D2030 follow-up (2026-11-25): no resolution is available to adopt, and no source or assertion
changes. The provider's [function deployment reference](https://supabase.com/docs/reference/api/v1-deploy-a-function),
read on this date, documents no idempotency key, request identifier or deduplication for the
operation. Its success reply lists `version` and `ezbr_sha256` without stating whether an identical
repeated deployment converges, so convergence is unmeasured, not supported. `fetch` exposes no
control over the resend of a request on a reused connection. A streaming request body is unmeasured,
depends on HTTP/2 and is not available in WebKit. D600 separately shows the static app origin cannot
call the Management API, so this browser transport is not yet a production caller. A resolution
therefore depends on the caller chosen for D600, which could move the upload out of a browser
network stack, or on measured provider convergence against an isolated test project. Record that
decision here before any transport change. The owner sign-in gate run records the same enabled
failure in Chromium (`provisioning-function-upload.spec.ts:267`); its WebKit case was not reached.

Fails in both Chromium CI jobs on 2026-12-30 at `8b75c9ab`, with three deliveries for one dispatch. While
the assertion stays, the browser stage and the final gate cannot pass in CI.

## D1989: Existing email component cannot reopen a form immediately after the first send

Found in the mode refresh-copy full component rerun. All 25 sharing controls and 306 total cases pass; one existing email control cannot find its new dialog immediately after the first successful send closes the prior dialog. The rendered original result is accepted and the email action remains present. The cause is unconfirmed. Preserve `components-refresh-first.log` and `email-components-first.tsx` under `.local/budget-sharing-mode-composition/`. The previous full 306-case graph passed before adding the mode refresh-copy control; no email implementation or test changed. Repeat the unchanged full component graph alone, retaining the original failure and deadlines. Investigate any outstanding busy/close lifetime when the authorized guided-email work reaches that panel; do not infer a fix from nonreproduction.

D1989 follow-up: The unchanged full component graph passes all 307 cases across 37 files when repeated alone (12.67 seconds). The original cause remains unconfirmed; retain this candidate for guided-email UI work. Evidence: `components-final.log`.

D1989 guided-settings follow-up: the original immediate-reopen control remains unchanged and passes
in the focused and both full component runs (321 and 322 cases). The new D2003 settings-only refresh
unmount is causally reproduced and fixed, but does not prove the older email failure's cause. Retain
D1989 and its original source/log; no speculative email lifecycle change was made.

## D1971: Personal export cancellation control observes a remaining timer after a timed-out case

Found during the recovery/PWA lifecycle full platform run on 2026-11-16. The native-append
cancellation control in `portable-personal-export.integration.test.ts` observes one timer instead
of zero after awaiting cancellation. Its earlier descriptor-page case times out in the same run;
report archive and workbook cases also time out while component and native browser suites are active.
The exact source is unchanged in this slice. Preserve `platform-full.log` under
`.local/recovery-pwa-lifecycle/`, including 3,694 passes and four failures. Run the unchanged full
platform graph alone to distinguish reproducibility. Do not claim load is the exclusive cause or
change timer assertions/deadlines. Revisit isolation/cleanup if this recurs; no unrelated source fix
is authorized by this recovery lifecycle slice.

The unchanged full platform suite passes all 3,698 cases/221 files when run alone. Keep this
candidate open because a passing rerun does not establish the cause or prove cleanup under the
original timing. The first failure is retained; no assertion, deadline or unrelated source changed.

Recurred 2026-11-26 in the release packaging integration graph, at load averages of 40 to 50 from
another project's browser run: the descriptor-page case timed out and the native-append control
again observed one timer instead of zero. Both files pass alone (21 cases with
`report-workbook.integration.test.ts`). Preserve
`.local/provisioning-release-packaging/final/integration.log`. No source in these features changed.

2026-12-30, in CI at `8b75c9ab`: the workbook loan case and the descriptor-page case each reach five seconds
in one of two runs. Each held two or three independent scenarios under one deadline. Each scenario is now a
case of its own with the same deadline and assertions. The cause of the slow runs remains unconfirmed.

## D1914: Concurrent full platform graph times out in five existing archive/report cases

Found 2026-11-16 during durable reset issuance journal verification. The full platform graph runs
alongside full unit coverage and components: 3,248 pass and five existing cases exceed unchanged
five-second deadlines. Failures are report-workbook consumed-loan/disposal cleanup, personal export
full/partial descriptor recovery, 16,777,217-byte report archive round trip, 257-part budget export
and portable recovery projection/cleanup precedence. No source in those features changes here.
Preserve `.local/instance-member-reset-issue-journal/platform-full.log` with all original assertions.
Run the unchanged graph separately and retain uncertainty if it passes; simultaneous test load is
observed context, not an established exclusive cause. Do not enlarge deadlines or weaken fixtures.

The separate unchanged full platform graph passes all 3,253 cases/208 files. Original failures remain
preserved and their exclusive cause is unconfirmed. Subsequent heavy graphs run sequentially.

Recurred 2026-11-26 in the release packaging integration graph: the report-workbook consumed-loan
cleanup case timed out, with D1971's personal export cases, under load from another project's
browser run. It passes alone. Preserve `.local/provisioning-release-packaging/final/integration.log`.

The 2026-11-16 recovery/PWA lifecycle run repeats three unchanged timeout failures (report workbook,
personal descriptor recovery and large report archive) while full components and native browsers are
also running. Preserve `.local/recovery-pwa-lifecycle/platform-full.log`. D1971 separately records the
remaining-timer assertion in that run. Repeat the full platform suite with no other active test graph;
keep all assertions and deadlines. The isolated unchanged graph passes all 3,698 cases/221 files;
retain the original failures and uncertainty about their exclusive cause.

2026-12-30, in CI at `8b75c9ab`: the workbook loan case and the descriptor-page case each reach five seconds
in one of two runs. Each held two or three independent scenarios under one deadline. Each scenario is now a
case of its own with the same deadline and assertions. The cause of the slow runs remains unconfirmed.

## D1913: Concurrent coverage graph times out in two existing exhaustive report tests

Found 2026-11-16 during durable reset issuance journal verification. Full unit coverage runs alongside
platform integration and components: 4,831 pass and two existing tests exceed unchanged five-second
deadlines. The failures are the ten-year report occurrence identity/financial-total test and the
exhaustive Sankey level/detail finite-coordinate/original-amount test. No source in either feature
changes here. Preserve `.local/instance-member-reset-issue-journal/coverage.log` with original timings
and assertions. Repeat the unchanged coverage graph separately, without raising deadlines or dropping
cases. A later pass alone does not establish the cause or erase the original failure.

The separate unchanged full coverage graph passes all 4,833 units and all 341 pure sources at per-file
four-metric 100%. The original timeouts remain preserved and their exclusive cause is unconfirmed.

## D1911: Existing invitation-email component fails to reopen its prepared form

Found 2026-11-16 during the reset-grant transport dependency's shared component graph. Of 263 cases,
262 pass; the existing prepared-form cancellation case cannot find the Send invitation email dialog
after its next click. No invitation UI or fixture changes belong to this dependency. Preserve
`.local/instance-member-reset-platform/static-components.log` with the original assertion and timing.
Repeat the unchanged component suite separately and retain this finding if it does not reproduce;
a later pass alone does not establish the cause. Do not alter unrelated UI or relax the assertion.

The separate unchanged suite passes all 263 component cases. The original failed reopening assertion
remains preserved; no UI or fixture source changed and the cause remains unconfirmed.

## D1909: Refresh holds a session row before the shared Auth statement lock

Found 2026-11-16 in the bound local Auth `--race refresh` control. Refresh pauses at its audit insert
while retaining the current session row lock. Reset holds the shared identity lock and waits to delete
that session. Releasing refresh yields HTTP 500 for reset and HTTP 200 for refresh; the reset original
remains unconsumed and the old password and refreshed session still work. The unconditional successful
reset expectation fails. This does not reproduce access after a committed reset: reset rolled back.

Preserve `.local/instance-member-reset-auth/refresh-race-control.log`, `concurrency-original.py` and
the safe outcome under `.local/instance-member-reset-auth-runtime/`. Owned resources are verified
removed. Establish the deadlock/rollback cause independently, preserve this failed expectation and
define the production original-attempt refusal path without treating every transport failure as a
definitive refusal. The existing statement locks do not establish lock order for Auth's prior SELECT
FOR UPDATE. This local control is not a managed result.

The separately reviewed replay records one database deadlock with the same HTTP results and
unconsumed original. Preserve `refresh-reviewed-control.log` and its safe per-run receipt. The
[return checkpoint](../plans/migration/evidence/07.1-instance-member-reset-concurrency.md)
requires original-attempt rollback/refusal handling before reset exposure; the initial failed
successful-reset assertion remains preserved.

The [durable original-refusal comparison](../plans/migration/evidence/07.1-instance-member-reset-refusal.md)
now proves both terminal orders under the shared identity lock and repeats the refresh rollback on
stable and candidate runtimes. Explicit refusal mode fences the rolled-back original; the original
successful-reset expectation still fails and is preserved. This establishes a local terminal-outcome
protocol, not elimination of the deadlock or product integration. D1909 remains open for those steps.

The [full-schema actual Auth matrix](../plans/migration/evidence/07.1-instance-member-reset-product-races.md)
now verifies this boundary with real application grants and migration 0198 on the pinned candidate.
Refresh still deadlocks and rolls back the reset; the separate private refusal transaction then fences
the original. The deadlock is not claimed fixed. Public handler finalization and deployed-runtime
validation remain open.

The [protected handler](../plans/migration/evidence/07.1-instance-member-reset-handler.md) now
checks the exact exercised runtime before reservation, limits Auth to one dispatch and finalizes
through the service-only SQL refusal boundary. Unsupported versions receive an explicit unavailable
result. Supported deployed-runtime validation remains pending; earlier failed controls remain retained.

## D1908: Sign-in credential re-encryption can restore an old password after a reset

Found 2026-11-16 in the bound local Auth `--race re-encryption` control. A second instance of the
same pinned Auth image enables database encryption with a transient synthetic key. Its old-password
sign-in pauses before the credential statement lock during re-encryption. The guarded reset then
commits HTTP 200, consumes its original and removes all sessions. Releasing sign-in returns 200,
leaves one session and replaces the reset credential: fresh reset-password sign-in fails with 400,
while the old password succeeds with 200.

The safety expectation fails. Preserve `.local/instance-member-reset-auth/re-encryption-race-control.log`,
`concurrency-original.py` and the safe per-run outcomes under `.local/instance-member-reset-auth-runtime/`.
Owned resources are verified removed. No encryption key, credential or raw HTTP body is retained.
This is local evidence for the pinned runtime, not managed-service evidence. Upstream Auth change
[2906](https://github.com/supabase/auth/pull/2906) adds conditional re-encryption and was merged on
2026-11-06; its merge alone does not establish a released runtime, managed deployment or passing
application control. Do not block all maintenance writes or relax the reset safety contract as a fix.

A separately pinned v2.198.0-rc.42 comparison passes the unchanged re-encryption expectation:
delayed sign-in is refused, the reset password works and the old password fails. Preserve
`candidate-re-encryption-control.log`. This does not close product integration or managed-runtime
verification. The [return checkpoint](../plans/migration/evidence/07.1-instance-member-reset-concurrency.md)
records the candidate source/image binding and remaining requirements.

The [full-schema actual Auth matrix](../plans/migration/evidence/07.1-instance-member-reset-product-races.md)
now verifies this boundary with real application grants and migration 0198 on the pinned candidate.
Both audit configurations reject delayed old-credential maintenance while allowing a fresh valid
credential rewrite. Protected handler exposure and supported deployed-runtime validation remain open.

The [protected handler](../plans/migration/evidence/07.1-instance-member-reset-handler.md) now
checks the exact exercised runtime before reservation, limits Auth to one dispatch and finalizes
through the service-only SQL refusal boundary. Unsupported versions receive an explicit unavailable
result. Supported deployed-runtime validation remains pending; earlier failed controls remain retained.

## D1907: An authenticated self-update can overwrite a reset after its session is retired

Found 2026-11-16 in the bound local Auth `--race self-update` control. The request pauses before
its credential statement lock, after Auth accepted the current session and prepared the password.
A guarded reset commits HTTP 200, consumes its original and removes all sessions. Resuming the
self-update also returns HTTP 200; the reset password then fails with 400 while the delayed password
signs in with 200. Shared credential/session statement locks do not prevent this stale write.

The safety expectation fails without weakening assertions. The safe outcome and verified owned
resource cleanup are under `.local/instance-member-reset-auth-runtime/`; preserve the original runner
and `.local/instance-member-reset-auth/self-update-race-control.log`. This is synthetic local runtime
evidence, not managed validation or a deployed reset endpoint. The final credential fence must
establish live self-update authority at commit as well as reset-grant authority.

The [statement/session comparison](../plans/migration/evidence/07.1-instance-member-reset-self-update.md)
now passes both transaction orders with database auditing enabled and disabled. A delayed self update
is refused after reset, while a committed self change invalidates the prepared reset. Ordinary self
changes and conditional credential maintenance still pass. The original unsafe control remains
preserved. Product integration and supported-runtime validation remain open; the diagnostic alone
does not close this defect.

The [full-schema actual Auth matrix](../plans/migration/evidence/07.1-instance-member-reset-product-races.md)
now verifies this boundary with real application grants and migration 0198 on the pinned candidate.
Both self-update/reset orders pass with auditing on and off. Protected handler exposure and supported
deployed-runtime validation remain open.

The [protected handler](../plans/migration/evidence/07.1-instance-member-reset-handler.md) now
checks the exact exercised runtime before reservation, limits Auth to one dispatch and finalizes
through the service-only SQL refusal boundary. Unsupported versions receive an explicit unavailable
result. Supported deployed-runtime validation remains pending; earlier failed controls remain retained.

## D1906: A preverified Auth sign-in can create and refresh a session after guarded reset

Found 2026-11-16 in the digest-bound local Auth concurrency control. A password sign-in is paused at
its login audit insertion after password verification and before session creation. A guarded reset
then commits HTTP 200 and removes every current session. Releasing the paused request returns HTTP
200, creates one surviving session and permits refresh with HTTP 200; a fresh attempt with the old
password returns 400. Shared statement locks precede both credential writes and session writes in
this control. The expected refusal assertion fails, and owned containers/network are verified absent.

Preserve `.local/instance-member-reset-auth/signin-race-probe.py`, `signin-race-control.log` and the safe
per-run outcome under `.local/instance-member-reset-auth-races-runtime/`. This is actual local evidence
against relying only on password transaction fencing plus session deletion. It is not a managed
deployment result, and no new product reset endpoint is mounted. Bind token creation/refresh to the
credential generation originally verified, and exercise self-update and re-encryption races before
exposing reset controls. Do not weaken the failed refusal expectation or count the control as safety
acceptance.

The published runner reproduces this finding with `--race sign-in`; preserve
`sign-in-reviewed-control.log`. The candidate locks credentials before this audit barrier and
requires a new pre-lock control. Candidate sign-in acceptance remains unverified. See the
[return checkpoint](../plans/migration/evidence/07.1-instance-member-reset-concurrency.md).

The subsequent [pre-lock sign-in comparison](../plans/migration/evidence/07.1-instance-member-reset-sign-in.md)
passes 21 checks on the pinned candidate: reset commits, the hook continues once, delayed sign-in is
400, no session survives, the replacement password works and the old password fails. The same hook
on stable still produces a working late session and exits 1. Preserve both safe outcomes under
`.local/instance-member-reset-auth-signin/`. D1906 remains open for product integration and supported
deployed-runtime verification; neither the diagnostic hook nor a candidate pin is a product fix.

The [full-schema actual Auth matrix](../plans/migration/evidence/07.1-instance-member-reset-product-races.md)
now verifies this boundary with real application grants and migration 0198 on the pinned candidate.
The hook continues normally, the delayed sign-in is refused and all prior sessions are retired with
auditing on and off. Protected handler exposure and supported deployed-runtime validation remain open.

The [protected handler](../plans/migration/evidence/07.1-instance-member-reset-handler.md) now
checks the exact exercised runtime before reservation, limits Auth to one dispatch and finalizes
through the service-only SQL refusal boundary. Unsupported versions receive an explicit unavailable
result. Supported deployed-runtime validation remains pending; earlier failed controls remain retained.

## D1903: Existing English member-promotion component retains its dialog at the assertion deadline

Found 2026-11-16 while the unchanged component/build graph overlapped full coverage. Of 263 cases,
262 pass; the English exact-member-promotion case still finds its dialog at the dismissal assertion.
No UI, modal source or component fixture changes belong to the credential-generation dependency.
Preserve `.local/instance-credential-generations/static-components.log`. Repeat unchanged after the
other graph completes, retaining the original deadline and assertions. Workload overlap is observed;
the application cause is not established, and a later pass alone is not a causal fix.

The separate unchanged graph passes all 263 components and eleven static/build tasks. Preserve the
original failure; no UI or fixture change was made and no application cause is established.

## D1902: Three unchanged unit cases exceed their deadlines during overlapping verification graphs

Found 2026-11-16 while full coverage overlapped the component/build graph. Of 4,794 cases, 4,791 pass;
the exhaustive Sankey level/detail case, ten-year report-occurrence case and portable restore-chunk
case exceed their existing five-second deadlines. No measured pure source or those fixtures changed.
Preserve `.local/instance-credential-generations/coverage.log`. Run the original full coverage graph
separately without altering code, deadlines, input sizes or assertions. Concurrent workload is an
observed condition, not a proven exclusive cause. Preserve this finding if it does not reproduce.

The separate unchanged full graph passes all 4,794 units and all 339 pure files at per-file 100%
statements, branches, functions and lines. No deadline or assertion changes. Preserve the original
timeouts; nonreproduction does not establish their exclusive cause.

## D1891: Role-loss browser test opens the menu before restored group readiness

Found 2026-11-15 after 23 regression journeys pass. The Chromium role-loss case
confirms the held provider result, restores administrator membership and reloads,
then times out finding Group invitations in the menu. The trace clicks Menu about
164 milliseconds after reload begins; the final screenshot has no menu. Unlike
initial setup, this second navigation waits only for a header button, not the
loaded budget. Preserve browser-rest-visible.log, trace, screenshot and original
specification. The application cause is unconfirmed. Add the existing loaded-budget
readiness assertion before the single menu click, retaining role-loss, committed
result, original-only read assertions and the unchanged 45-second deadline. The
remaining 28 regression cases were not run; the separate four email focus cases pass.

With the loaded-budget assertion before the single click, both engines pass the exact
role-loss/recovery journey within the original deadline. All 56 distinct PWA cases pass
in the final focused and remaining graphs. This improves fixture readiness; it does
not establish the original application cause. Keep this finding and original trace.

## D1889: Component email form does not reopen immediately after successful send

Found 2026-11-15 in the reviewed static graph. All but one of 263 component cases
pass; the authority-loss test finds no dialog after its second Send invitation
email click. Its captured DOM shows an accepted receipt and the invitation send
control. The original focused and full component runs passed. Preserve the
unchanged component source and static-browser-reviewed.log. The original cause is
unconfirmed. Repeat the exact case unchanged before altering runtime or fixture;
retain deadlines and distinguish nonreproduction from a causal fix. Browser stages
following this failed static graph have not executed.

Three isolated repetitions of the exact authority-loss case pass with unchanged
source, fixture, assertions and deadline. The cause remains unconfirmed; no runtime
fix is claimed. Preserve all three component-reopen-control logs and the original
full-run failure. The following complete static graph passes all seventeen tasks and all 263 components. The original application cause remains unconfirmed; this finding stays open.

## D1833: Stored hosted Management API credential is rejected before admission validation

The explicit managed admission attempt stops on the initial authorized-project
read with HTTP 401. No project creation or service mutation runs, and the private
controller records cleanup complete with no resource created. The credential's
expiry or other rejection cause is not established. A read-only CLI fallback finds
no stored access token. Preserve the sanitized failed attempt and private ledger
under `.local/instance-invitation-admission/`. A secure credential refresh is
requested; do not put credentials into chat, arguments or project artifacts.
Managed custom-ID creation, exact-ID readback, deployed admission and uncertain
response scenarios remain pending. Continue independent local website/PWA work;
local substitutes do not establish managed Auth acceptance.

## D1822: Existing budget invitation write owner retains caller-owned effect references

Found 2026-11-15 while inspecting the existing budget invitation write owner as a
behavioral reference for scoped instance commands. The unchanged
`packages/platform/src/budget-invitation-write-session.ts` later reads mutation
methods through `input.data`, invokes journal methods through retained objects,
and removes its parent listener through `input.lifetime`. Replacing those
caller-owned references or methods after construction could redirect work or
listener cleanup. This is a source-review candidate, not a reproduced failure
or an established unauthorized write. Preserve the unchanged reference under
`.local/instance-invitation-state/`; investigate captured ports and parent
lifetime under a separately scoped fix. Do not change this existing owner or
treat the candidate as a website/PWA blocker in the current dependency.

## D1749: WebKit invitation confirmation click produced no response request

The offline-corrected browser graph passed eleven cases and failed the Spanish WebKit acceptance journey because its dialog remained after a completed Confirm click. Trace inspection shows no response RPC, so no committed write or dismissal failure is established. Earlier captures forced finite animation completion. Preserve the exact scenario, trace and captures. Wait for actual modal presentation before capture/actions, retain the original click and deadline, and investigate with an isolated repetition. Do not claim a proven application cause from a passing repeat.

Follow-up, 2026-11-14: Three isolated presentation-aware WebKit repetitions and the complete twelve-case browser graph pass after capture waits for the actual presentation event. No click is retried and no deadline is enlarged. This does not establish the original application cause or a runtime fix. D1750 is separately reproduced by two source controls and corrected; the no-RPC trace does not connect the two findings. Preserve this candidate and its trace under `.local/invitation-recipient-ui/`; do not silently classify nonreproduction as a fix.

## D1736: private block owner rereads caller-owned effect options

Found 2026-11-14 during source review for actual sharing-session composition.
`packages/platform/src/invitation-block-mutation-session.ts` captures detached context,
but recovery, persistence and cleanup later access `input.journal` again. Replacing that
caller-owned property or its methods after construction could redirect an existing owner's
recovery or cleanup to different durable intent. The source also retains caller-owned data
and parent-lifetime options rather than the captured-method pattern used by the newer
recipient response owner. This is an unchanged boundary candidate, not a reproduced failure
or an established unauthorized database write. Preserve the original source under
`.local/invitation-response-bulk/`; investigate captured effect ports and lifetime with
mutation/reentrancy tests under a separately scoped fix. Do not change this owner as part
of bulk responses or treat the candidate as a website/PWA blocker.

## D1672: WebKit recovery does not reopen its dialog after a lost receipt

The third encrypted recovery graph has seven passes and one WebKit English timeout.
Unlike D1671, verification and submission complete, the uncertain restore survives
reload, and the test clicks Restore Backups in Main Menu. The trace records a
completed click followed by a nineteen-second wait for Check restore 1, with no
restore dialog mounted in its last snapshot. The application cause is unconfirmed.
Preserve `browser-recovery-third.log`, the unchanged source and all traces under
`.local/timezone-ui/`. Repeat this exact path in isolation without increasing bounds
or retrying the click inside the test. Keep the original failure and distinguish
nonreproduction from a runtime fix; do not change unrelated menu behavior without
a confirmed causal finding.

## D1605: Existing mutation smoke stalls during budget bootstrap

The first grouped-contract smoke run passes nineteen cases but the budget-access
revocation case times out before reaching its revocation assertions. The Budgets
grid is absent and the captured page remains in Loading with retry controls. Its
unchanged 45-second test is reported as 16.9 minutes; the complete graph takes
18m30.61s. Preserve `smoke-first.log` and the original failure context under
`.local/occurrence-batch/smoke/`. No new grouped command is exposed to this UI.
The duration alone does not establish host suspension or an application cause.
The final traced repeat passes all twenty cases without changing runtime, deadlines
or assertions. Normalized power records align sleep transitions with the earlier
stalls. The system-sleep guard is limited to the test command. Keep the original
failures and precise application-cause uncertainty; this is not a runtime fix.

D1605 follow-up (2026-11-14): The traced second graph also fails, with eighteen
passing cases and two timeouts (48m22.822s graph, 31.4-minute browser run). The
silent-loss case spans a 13.9-minute trace gap; the subsequent revocation case
spans 16.5 minutes after its fixture is recreated by the failed worker. Normalized
power events align Sleep/DarkWake intervals with both delays. An idle-only guard
did not prevent those transitions. Preserve both traces and normalized power
events; no application fix or passing rerun is claimed. Repeat with a temporary
process-scoped system-sleep guard and unchanged assertions/deadlines.

## D1531: Retained workbook dependency allows a UUID version with a known advisory

Verification update (2026-11-13): UUID 11.1.1 is pinned in the workspace,
with no exact-version advisory returned and no change to the eight baseline
project audit findings. Both engines pass actual workbook generation/recovery.
The published browser source map still contains older UUID methods separately
from that lock resolution. No report path invokes the affected APIs; keep this
bundled-code concern open rather than claiming that the override patches it.

The isolated ExcelJS 4.4.0 dependency review finds UUID 8.x under its allowed
range, with GHSA-w5hq-g745-h8pq. The advisory affects caller-provided output
buffers in v3/v5/v6; source inspection finds only a v4 call in conditional-format
serialization, outside the planned report writer. Preserve the original and
patched isolated audits under `.local/report-xlsx/`. Test the compatible patched
11.1.1 resolution, verify the complete project audit and frozen lock, and assess
the prebundled browser code separately. A lock override does not rewrite that
published browser bundle or establish that every bundled API is patched.

## D1528: Browser delivery acknowledgment rereads a mutable caller offer

Source review during report delivery finds that
`packages/platform/src/browser-archive-delivery.ts` captures its registration
message before waiting for the current Worker, but validates the later reply
against the original `value` argument. Mutating that object's identifier or
making it malformed while registration is pending can invalidate an otherwise
valid acknowledgment. The service-side profile capture is separate and covered
by a mutation regression in this slice. No unauthorized disclosure is established.
This is an unchanged client-boundary candidate, not a reproduced browser failure;
investigate and capture the acknowledgment input under a separate authorized fix.

## D1518: WebKit Spanish update prompt remains after postponement in a broad run

During the mounted Sankey report/offline run, the unchanged Spanish PWA update
case finds the translated reload prompt, clicks Más tarde, then still finds one
reload button after its existing five-second assertion deadline. Preserve
`.local/report-sankey-ui/browser-final-results/` and `browser-final.log`.
Chromium's same case and WebKit's preceding native update cases pass. The report
slice does not change update-dismissal ownership. No unique cause is established;
retain an unchanged focused replay and investigate separately if reproducible.
Do not alter update behavior or a timeout to make the report gate pass.

Follow-up (2026-11-13): The unchanged focused replay again passes Chromium and
fails WebKit at the same post-dismissal count. Preserve `browser-followup.log`
and its result directory. This is now reproduced in broad and focused runs;
update-dismissal ownership remains a separate open investigation.

## D1511: Standalone coverage encounters worker startup and unrelated case timeouts

Found 2026-11-13 during Sankey drawing verification. The first standalone full
coverage run reports **2,676 passes and three failed cases across 246 reported
files**, plus **three worker startup errors**, in **309.89s**. One failure is a
separate new drawing-width assertion corrected within the slice. The unchanged
currency round-trip and occurrence-editor command rejection exceed their existing
deadlines; workers for unresolved chart, History undo and transaction intent do
not start. Preserve `.local/report-sankey-drawing/coverage-first.log`. This run
already separates coverage from builds and components; no unique timing cause is
established.

A rerun with four workers passes all 2,765 cases/249 files, and the final run with
two additional drawing regressions passes all **2,767 cases/249 files**. All **270
pure files** reach per-file four-metric 100%. No unrelated production code, test
assertion or deadline changes. Preserve `coverage-second.log` and
`coverage-final.log` in the same receipt directory. Bounded concurrency permits
verification but does not resolve the original timing uncertainty; retain this
finding separately from D944.

## D1507: Planner resolution owner has the same unkeyed lifetime pattern

Read-only review while investigating D1506 finds that `PlannerView` also mounts
`OccurrenceResolutionAction` without an action key and unconditionally clears
resolution state in its close callback. The child pins its target at mount.
This is a source-supported candidate for the same replacement or late-dismissal
hazard; no focused Planner reproduction is claimed. Preserve it for separately
directed investigation rather than expanding the mounted cashflow correction.

## D1496: Category report labels infer paid status from the optional paid date

Read-only review of `apps/web/src/reports/CategoryReportLabel.tsx` finds that an
open occurrence receives its paid marker only when `paidDate` is non-null. The
committed status contract permits a `pending` (Paid) occurrence without that date,
as the unresolved report's D1492 regression demonstrates. This existing category
label can therefore omit its paid marker. This is a code-review candidate; no
focused category-browser reproduction is claimed. Preserve the finding for
separately directed correction instead of expanding cashflow drawing work.
New cashflow labels must use the committed status contract.

## D1485: Balance date-picker handoff can discard an event during refresh

Read-only review of the existing Account Balances date picker finds the same
handoff shape that caused D1484 in the new archived-member picker. Its
`ReportsView` dismissal callback clears `pendingInspect` before calling
`openOccurrence`; that opener returns while the shared occurrence store is
blocked, including during refresh. This path already exists at `1177fdd` and is
preserved by the editor extraction. A refresh beginning during dismissal can
therefore discard the chosen event. The ordinary both-engine balance cases pass,
but they do not deliberately hold a refresh at this boundary. This is a code-review
candidate; a targeted browser reproduction and correction remain unverified.
Preserve it separately for developer-directed follow-up rather than broadening
the category-report pause checkpoint. No financial write or authority bypass is
claimed. Next unused defect is D1486.

## D1475: Persistent PWA fixture does not forward the declared time zone

Read-only review of `scripts/browser/pwa-app-fixture.ts` finds that its custom
context forwards `locale` but omits Playwright's declared `timezoneId`. Several
suites, including Reports, request New York time. These runs inherit the host's
zone instead, so the option alone does not establish portable zone coverage.
The current host is in New York, and the separate report date-clock probe sets
that zone explicitly for both engines. Preserve those scopes; do not claim a
multi-zone PWA matrix. Forwarding and auditing existing time-dependent suites
needs a separately scoped fixture correction. No production defect is inferred.

## D1471: Fixed browser clock discards native Date subclass behavior

The mounted Reports keyboard case expects the last day of November but receives
December 1 in the New York time zone. An isolated bundled date-utility probe on
Chromium and WebKit returns November 30 with the native clock and December 1 with
the browser runner's fixed clock. UTC-date instances also return local hour 7
instead of UTC hour 12 under that clock. The native Date subclass contract is
lost before application code runs. Preserve `.local/report-ui/date-clock-probe.json`
and the first mounted failures. Keep the correct inclusive end-date assertion
and production date utilities; use a fixture wall clock that preserves native
subclass construction. Reports correction and both-engine regression evidence
remain pending. Other suites using the same clock need a separately scoped review.

Reports scope: native subclass construction with real timers now passes both-engine
probes and mounted inclusive-range regressions. The original finding above is
retained. Other suites using the same fixed clock still need separately scoped
review. See [report UI evidence](../plans/migration/evidence/06.4-report-ui.md).

## D1437: Inherited bulk-operation tests accept an absent endpoint

Read-only reference review for the remaining 06.4 bulk scope finds that the
bulk-event success case accepts either HTTP 200 or 404, and may return before
asserting behavior when setup creates no flows. Its access case also accepts 404.
These checks cannot establish that the requested operation exists or commits the
intended financial changes. Preserve this finding when adapting T0088; require
successful setup, the exact supported result, authoritative financial state and
permission/rollback assertions. No replacement bulk-operation acceptance is claimed
from the inherited test names or tolerant assertions. The reference is unchanged.

Mapping update (2026-11-13): The [exact T0088/T0111 audit](../plans/migration/evidence/06.4-bulk-behavior-mapping.md)
confirms the same tolerant pattern in T0088's reorder cases and distinguishes
independent concurrent flow writes from atomic reference replacement. The actual
A063 route consumes matched transactions and remains within 09.4. Its existence
does not establish the test's different `/flows/resolve` payload. This finding
remains open pending exact supported operation/consumer mapping and financial,
permission and rollback assertions; no absent endpoint is counted as a pass.

## D1332: Unpublished ancestry contains personal author metadata

The initial remote-publication audit identifies configured personal author
metadata in ten older commits. The remote is empty. Publishing that ancestry would
violate the project's identity privacy requirement; rewriting existing local
history is also prohibited. Prepare neutral snapshot commits from the exact
reviewed base and feature trees for the requested draft PR. Preserve all original
local branches and history without force-pushing. Verify snapshot privacy, tree
identity and the remote PR ancestry before publication. The original ancestry
remains local; do not later push it without a separate privacy decision.

## D1331: Full local volume interrupts verification evidence preparation

Evidence preparation fails with `ENOSPC` while writing a private implementation
binding, leaving that file empty. The next-note/document command fails before
execution; tracked documents are unchanged by that attempt. Available capacity
is 118 MiB. Remove only identified rebuildable ignored task-cache entries, retain
all source and original verification evidence, recreate/validate the binding and
review the running smoke result before claiming completion.

Cleanup removes 2,805 local cache files older than one hour (1,120,830,008 bytes),
restoring about 1.2 GiB. Current cache entries and all test evidence remain. The ten
implementation hashes are rewritten and parsed successfully; final gates and
resource audit remain required. Private recovery details are under
`.local/occurrence-intent/disk-recovery.txt`.

The full smoke graph finishes 16 passed, two failed and two not run in 2m47.057s.
Cancellation reports a disposable Docker execution failure and explicit `ENOSPC`
while creating its result directory; teardown inspection also fails. The next
worker cannot launch its disposable database. Preserve `smoke-final.log` and
`smoke-first-results/` in the same private evidence directory. Result context is
available; no original trace archive was produced. Verify daemon readiness and
owned disposable cleanup, then rerun the unchanged full smoke graph with capacity
restored. Do not treat the initial incomplete graph as passing or infer that a
passing repeat alone diagnoses every sanitized Docker error.

Resumed verification: Docker readiness and capacity are restored. One stopped
owned database passes the existing strict disposable-target guard before removal.
The unchanged complete smoke graph passes 20/20 cases, four uncached tasks in
1m34.173s; post-run inspection finds no owned disposable databases. All ten
implementation hashes and 215 pure-source bindings remain unchanged. Evidence is
under `.local/occurrence-intent-resume/`. Keep this finding open: the passing repeat
and capacity recovery do not diagnose every original sanitized runtime error.

## D1301: Reopened Spanish Planner date picker does not reach dependency readiness

The first complete Planner graph finishes 36/38 in 5m7.938s. In addition to D1299,
the existing Spanish WebKit picker case passes its first opening, wheel browsing
and cancellation, then the reopened datetime remains hydrated without the
dependency's `datetime-ready` class for the five-second assertion deadline.
The modal presentation event was observed. Preserve the full graph and trace in
`.local/planner-preferences/full-planner-results/`. The exact lifecycle cause is
not established; keep the original date/cancellation assertions and deadlines.
Do not infer a correction from an unchanged repeat or attribute it to saved
Planner preferences without evidence.

The next complete route graph repeats the same readiness symptom on the first
Spanish WebKit opening: 49 of 50 cases pass, while the presented datetime stays
hydrated without `datetime-ready` for the original five-second deadline
(`.local/planner-routes/planner-final.log`, 6m52.105s). Preserve this trace and
original failure; the route changes do not establish the cause or a correction.

The resolution-control regression graph now records the same readiness symptom
on the second English WebKit opening: 51 of 52 Planner cases pass in 6m57.614s.
The original five-second ready-class assertion remains, and modal presentation
was observed. Evidence is under `.local/resolution-ui/verified-planner-results/`.
Resolution and editor suites pass 42/42 and 64/64 on this tree. This does not
establish a new resolution-control cause or correct the existing lifecycle issue.
The unchanged complete Planner repeat passes 52/52 in 7m13.211s. Both
outcomes remain preserved; this does not diagnose or correct the lifecycle cause,
and D1301 stays open.

Three WebKit cases show the same symptom in CI on 2026-12-30 at `8b75c9ab`: the Spanish Planner picker case
and two in `schedule-timing.spec.ts`. One of them repeated 6 times on slowed WebKit here without failing.
Preserve `.local/ci-8b75c9ab/`.

## D1289: Realtime dependency retains anonymous window lifecycle listeners

Read-only inspection of the installed socket dependency finds three anonymous
window lifecycle listeners registered by each constructor, with no corresponding
removal in disconnect. The application now prevents retired callbacks from
opening a native transport or requesting credentials, but does not remove those
vendor listeners. Cumulative memory retention across repeated sessions remains
unmeasured. Keep this existing dependency cleanup candidate separate from the
verified application-owner cleanup; review it before claiming complete SDK
listener disposal. No unrelated dependency patch is included in this slice.

## D1284: Retained month calendar headings show unrelated day-of-month numbers

The full-screen narrow Spanish review shows day numbers in weekday headings for
the month view. Read-only reference inspection confirms the same global numeric
day-header format. Record this existing presentation candidate separately; no
unrelated behavior correction is included in the retained Planner port.

## D1248: Restore-after-pruning smoke reports a disposable database execution failure

The final timing-editor smoke graph passes nineteen of twenty cases and fails
the existing restore-after-cursor-pruning case with `Disposable database: docker
exec failed`. The case stops after 2.6 seconds; the complete graph takes 1m40.722s.
The sanitized failure does not identify its SQL statement or establish a cause.
Preserve `.local/schedule-timing-ui/smoke.log`, copied initial results and private
command-error evidence. Repeat the unchanged complete gate with private operation,
exit and output-size diagnostics. Keep assertions, deadlines and source intact;
a passing repeat would not establish a root-cause fix. No timing-related database
change or financial-preservation failure has been established.

Follow-up: the unchanged complete diagnostic repeat passes all twenty cases in
1m40.983s. Its 510 disposable Docker operations all exit zero; the largest stdout
is 8,480 bytes. Existing assertions, deadlines and test sources remain intact.
Preserve `smoke-repeat.log`, `docker-diagnostic.jsonl` and
`verification-completion.json` in the same private evidence directory. The initial
cause remains unestablished; keep this finding open rather than calling the
passing repeat a fix.

Planner continuation, 2026-11-08: the complete smoke graph again passes nineteen
cases and fails restore after pruning in 1m40.291s. Private Docker diagnostics
identify exit 128 with an OCI process-start failure while writing initialization
configuration to a pipe. This occurs before the SQL process starts and narrows
this repeat's failure boundary; it does not establish why the container runtime
failed or explain the original run. Preserve `verified-smoke.log`, its copied
results and `docker-diagnostic.jsonl` under `.local/occurrence-browser/`. Keep
D1248 open and repeat the unchanged gate without weakening assertions or deadlines.

The unchanged Planner continuation repeat passes all twenty smoke cases in
1m40.294s. Original assertions, deadlines and smoke test sources remain intact.
This is current verification, not a correction of the intermittent OCI failure;
D1248 remains open.

After the active-tab resize correction, the final smoke run again passes nineteen
cases and fails the same restore-after-pruning case in 1m41.501s. Diagnostics
again identify exit 128 and an OCI initialization-pipe failure before SQL starts.
Preserve `active-tab-smoke.log` and `active-tab-smoke-failure-results/` under the
same private evidence directory. The unchanged complete repeat is required;
no failure is erased and no root-cause fix is inferred.

The next unchanged complete repeat again finishes 19/20 in 1m39.864s, with the
same OCI exit 128 boundary. Preserve `active-tab-smoke-second.log` and its copied
results. Three isolated diagnostic executions then pass in 23.4s: all 57 SQL calls
complete. The private diagnostic adds only operation hashes, function names,
byte counts and timings; it does not change SQL, assertions or deadlines. This
narrows the failure to an intermittent or sequence-dependent execution condition
without establishing which. Check the original isolated case and the full
instrumented mutation sequence before deciding the remaining evidence scope.

The unchanged original isolated case passes all three repetitions in a 31.229s
four-task graph. The full instrumented eleven-case mutation sequence also passes
in 1.1m without any failed SQL call. These results do not reproduce a specific
sequence-dependent SQL failure or establish an application regression. The next
check uses the ordinary local smoke command without the optional Docker logging
wrapper; assertions, deadlines and application bytes remain unchanged.

The standard complete local smoke command passes all twenty cases in 1m24.154s
(three cached build tasks), without the optional Docker logging wrapper. The
same application, tests, assertions and deadlines are retained. This closes the
current verification scope, while D1248 stays open: a passing ordinary run and
passing diagnostic controls do not establish the earlier OCI failure cause.

## D1209: Reloaded Preferences can accept input before its scoped session settles

The D1207 repeated browser traces show an enabled settings range changing from
1 to 1.05, then resetting to 1 while its rendered label or subtree changes.
`BrowserApplication` initially supplies guest preferences while loading the
scoped session, and `PreferencesPage` renders and accepts changes during that
transition. The trace is consistent with this lifecycle replacing the early
preference change. This is outside flow deletion and remains assigned to 06.5:
verify the early-input path directly and retain changes or withhold controls
until the relevant preference session is ready. Do not call the flow fixture's
menu-navigation correction a product fix. Preserve the failed repeated traces
under `.local/flow-delete-ui/repeated-browser-results/`.

## D1208: WebKit ordering replay records a cursor-read access-control error on reload

The flow-deletion regression graph completes the existing uncertain flow-order
reload journey and its exact-command, single-receipt, order, schedule and balance
assertions, then fails the retained empty page-error assertion. WebKit reports
`fn_changes_read` failing an access-control check during reload. The transport,
convergence owner and this ordering fixture are unchanged. Preserve
`.local/flow-delete-ui/final-browser.log` and the ordering trace. Inspect network
and cancellation evidence and repeat the unchanged case with its page-error
assertion intact. Do not infer a cause from the browser's error wording or treat
a passing repetition as a root-cause fix.

Trace follow-up: the error is emitted about 67 milliseconds after reload begins.
Recorded cursor responses have HTTP 200 and the allowed synthetic application
origin; no server authorization refusal is observed in those entries. This does
not identify the failing request's unique cause or establish a production CORS
problem. No page-error filter or transport change is introduced. Six unchanged
ordering repetitions finish 5/6, with the same WebKit page error in the failed
case. Preserve both the initial and repeated traces; the cause remains open.

## D1198: Local task runner forwards its cache option into test filters

Found 2026-11-07 when running platform integrations with forwarded worker options.
`run-local.mjs` appends `--cache=local:rw` after the caller's `--`, so the test
runner treats `local:rw` as a file filter and executes no cases. Preserve
`.local/flow-delete/platform-initial.log`. Verification is rerun through the same
Turborepo task and network guard with the cache argument before `--`; no tests or
deadlines change. The general runner correction is outside this feature slice.

## D1195: Backup status intermittently fails before key enrollment

Found 2026-11-06 during the ordinary push on `8878479`, in
`.local/remote-push/push-final-gate.log`. Chromium's Spanish rotation case fails
after 8.6 seconds while opening the initial backup status, before key enrollment
or rotation. Its unchanged five-second missing-key assertion sees a temporary
service error instead. No backup-integrity failure is established. The original
case did not retain a trace or print its synthetic gateway and SQL diagnostics.

The unchanged complete rotation case passes in 33.9 seconds (34.7 seconds total),
and twenty isolated initial-status repetitions pass in 1.3 minutes. Preserve
`rotation-startup-diagnostic.log`, `startup-repetitions.log` and the original
failure context under `.local/remote-push/`. These passing checks do not establish
the original cause or erase the failure.

The fixture now retains failed traces and reports synthetic SQL failures,
refusals, request names and gateway failures before disposing its database.
Cleanup remains in `finally`. No product code, assertion, timeout or retry bound
changes. This diagnostic instrumentation was added during the already-failed
full run; remaining results from that run are diagnostic evidence rather than a
passing gate for a single committed revision. Keep this finding open pending a
reproduced cause and complete verification.

The final diagnostic fixture passes the complete Spanish Chromium rotation case
in 33.5 seconds (34.5 seconds total); preserve
`.local/remote-push/backup-diagnostics-check.log`. Both WebKit rotation cases also
pass in the remaining full-run diagnostics, including Spanish in 32.0 seconds.
Script types, lint, source/privacy/license checks and formatting pass. These
results verify the diagnostic change's passing path, not the unknown original
failure's cause.

The full browser diagnostic finishes with 356 passing cases, this one failure
and one intentional WebKit installation skip in 42.3 minutes. Its initial graph
reports 29 of 30 tasks successful in 42m34.162s and exits 1 before upload. No
subsequent gate stage runs in that invocation. All owned disposable databases
are absent afterward; the private remote still has no `main` branch.

## D1194: WebKit archive cleanup intermittently retains an owned file lock

CSV follow-up (2026-11-13): the first native delivery graph again fails the
unchanged large selected-file recovery cleanup in WebKit after 25.8s, followed
by teardown `NoModificationAllowedError`. The suite records 41 passes/one failure
in 2.9m; three of four uncached tasks complete in 3m5.77s. All four new CSV cases
pass. Preserve `.local/report-csv/browser-first.log` and `browser-results/`.
Available disk space is about 718 MiB. After every build/test graph stops, the
ignored regenerable `.turbo/cache` is removed, restoring about 1.8 GiB without
removing source or retained evidence. This is a possible environmental contributor,
not an established cause. The unchanged focused replay passes both engines in
16.7s (Chromium 6.3s, WebKit 9.4s), with four uncached tasks in 26.403s.
The full replay passes all 42 cases in 2.6m, with four uncached tasks in 2m46.78s;
its large WebKit case passes in 9.7s. Preserve `browser-focused.log`,
`browser-focused-results/`, `browser.log` and `browser-final-results/` alongside
the original failure. The defect remains open; passing replays do not prove a fix.

Final workbook-slice replay (2026-11-13): the complete unchanged native delivery
suite passes all 38 cases in 2.4m, with four uncached tasks in 2m34.185s. Preserve
`.local/report-xlsx/browser-final.log` and `browser-final-results/`. This adds a
passing broad replay but does not establish why the earlier lock remained held.

Follow-up (2026-11-13): the workbook browser graph reproduces this same large
saved-backup cleanup failure: 37 passes/one failure in 2.8m, with a 2m55.207s
four-task graph. All new workbook cases pass. The unchanged focused replay passes
both engines in 16.7s (Chromium 6.3s, WebKit 9.5s), with four uncached tasks in
26.237s. Preserve `.local/report-xlsx/browser.log`, `browser-results/`,
`browser-followup.log` and `browser-followup-results/`. No unique cause or cleanup
fix is established. D1535 is consolidated here as a duplicate finding.

Found 2026-11-06 during the ordinary push on `20f4762` in
`.local/remote-push/push-verified.log`. The WebKit large selected-file recovery
case reaches its existing bounded cleanup attempts with a pending result; its
strict final check fails after 29.7 seconds. Teardown also reports
`NoModificationAllowedError`. The storage suite reports an unavailable storage
object while the task runner shuts down sibling work, and the application suite
is interrupted after twenty-two passing cases. The graph reports 27 of 30 tasks
successful in 2m35.91s and exits 1 before upload. Preserve the copied
`archive-delivery-interrupted-results/` and `archive-storage-interrupted-results/`
in `.local/remote-push/`.

The unchanged isolated large recovery case passes in 10.0 seconds. Preserve
`.local/remote-push/archive-cleanup-diagnostic.log`. No unique cause is established;
a passing rerun does not erase the original cleanup failure. The inactive,
ignored repository task cache is removed to restore local disk headroom, retaining
source and diagnostic evidence. No deadline, cleanup retry bound, assertion or
production code changes. All three unchanged WebKit repetitions pass in 29.5
seconds after cache removal; preserve `.local/remote-push/archive-cleanup-repeat.log`.
Free disk space is approximately 4.5 GiB. The complete push gate remains pending;
keep this finding open.

## D1188: Narrow grid-settings fixture bypasses overflow and races reload cleanup

Found 2026-11-06 during WebKit validation in `.local/remote-push/push-final.log`.
The 393-pixel English persistence case waits directly for Grid Settings even
when that action is in More Options. Use the existing `toolbarControl` helper
for both settings entries, preserving the viewport and all sharing, selection,
column visibility, sizing and persisted-state assertions.

The first focused correction passes three of four cases but WebKit reports an
unhandled gesture-module import during reload. Repetition reproduces it once
in three cases. Waiting only for the modal to become hidden also reproduces it
once in three clean repetitions; the trace records reload canceling the module
request. An intervening repetition attempt collides with a dependency rebuild
and fails before browser execution; that attempt is not product evidence.
Preserve the `grid-settings-*` logs and private traces in `.local/remote-push/`.

Resolution: require the settings modal to be completely removed before reloading
or completing the interaction. Keep the empty page-error assertion unchanged.
All three WebKit repetitions pass (31.4 seconds), followed by all four
English/Spanish Chromium/WebKit cases on the final fixture (32.7 seconds).
Script type/lint checks, final formatting, source/privacy checks and diff review
pass. The change is limited to fixture navigation and lifecycle sequencing; no
application code, assertion, deadline or browser requirement is relaxed.

Reopened 2026-11-06: after D1190 corrects the independent overflow-menu race,
all three narrow WebKit repetitions again report the gesture-module import error
on reload. Nine of twelve cases pass; three fail the retained empty page-error
assertion. Waiting for modal removal is insufficient to establish that its
asynchronous initialization has settled. Preserve
`.local/remote-push/toolbar-lifecycle-final.log` and its traces. Investigate the
actual lifecycle before another full push; the earlier passing repetitions remain
scoped historical evidence, not a resolution of this recurring failure.

Final correction: after the settings modal is removed, require the underlying
shared-budget row to be accessible and visible before reload. The earlier missing
column assertion alone could succeed while the page remained hidden during
cleanup. A diagnostic confirms the reorder gesture is initialized before Close;
modal removal alone does not prove the page's dismissal lifecycle has settled.
Three narrow WebKit repetitions pass in 29.6 seconds, then all eighteen complete
grid/toolbar cases pass in 2.0 minutes across Chromium and WebKit. Preserve
`grid-import-diagnostic.log`, `grid-unlock-recheck.log`, `grid-toolbar-final.log`
and private traces in `.local/remote-push/`. The complete push gate remains pending.

Reopened again after the uninterrupted full run on `68a58c7`: the narrow WebKit
case still records an unhandled gesture-module import canceled by reload. The
page-visible wait does not establish readiness of the dialog's asynchronous
reorder initialization. Preserve `.local/remote-push/awake-full-results/`.
The next focused correction observes the pinned Ionic reorder element's actual
gesture initialization before operating and closing either settings dialog.
The empty page-error assertion remains unchanged. All eight narrow WebKit
repetitions pass in 1.4 minutes while the separate database diagnostic runs;
no dependency build overlaps those repetitions. Preserve
`.local/remote-push/grid-gesture-readiness.log`. All four English/Spanish
Chromium/WebKit grouped-grid cases also pass in 33.4 seconds; preserve
`.local/remote-push/grid-gesture-bilingual.log`. The final complete push gate
remains pending, so this recurring finding stays open.

## D1189: Idle sleep interrupts the private-push browser gate

Found 2026-11-06 on committed revision `fba2334`. All 179 Chromium cases pass,
including D1186's flow-touch case and the corrected offline asset check. WebKit
then records 16.3- and 16.7-minute grid-case failures against the unchanged
45-second deadline, followed by a disabled drag-handle failure. Local power events
confirm idle sleep at 20:44 UTC, with maintenance sleep/wake activity through
21:17 UTC. The failed push is explicitly stopped before upload; this is not a
completed gate. Preserve `.local/remote-push/push-final-revision.log` and
`.local/remote-push/sleep-interrupted-results/`.

A temporary, bounded idle-sleep assertion is enabled for further verification.
Only the unused, ignored native build cache in the earlier integration checkout
is removed, restoring free disk space from approximately 1 GiB to 3.2 GiB. The
unchanged awake three-case recheck passes the Spanish grid and drag cases but
fails the English case; D1190 records that independently observed fixture race.
Sleep explains the extended elapsed intervals but does not establish a unique
cause for every earlier failure. Require an uninterrupted complete gate and
remove the temporary sleep assertion afterward. No deadline or test is relaxed.

## D1186: Flow touch setup intermittently leaves initial reads pending

Found 2026-11-06 in `.local/remote-push/push-final.log`. The Chromium touch-order
case fails before any gesture: its unchanged five-second initial-grid poll sees
no rows. The private trace shows successful bootstrap/navigation responses while
account, category and flow reads remain pending; the failure screenshot is blank.
No unique cause is established. The unchanged focused case passes in 6.8 seconds,
followed by five unchanged repetitions in 29.4 seconds. Preserve
`.local/remote-push/flow-touch-diagnostic.log`, `flow-touch-repeat.log` and their
private trace directories. The passing repetitions do not erase the full-run
failure. No timeout, assertion or product behavior is changed. Keep this finding
open and require an uninterrupted complete gate before upload.

The completed diagnostic retains this failure alongside D1187 and D1188: 353
PWA cases pass, four fail and the existing Chromium-installation case is skipped
in WebKit. Its original trace and screenshots are copied to
`.local/remote-push/full-diagnostic-results/` before the next full run.

## D1183: Interrupting the task runner allows the verification chain to continue

Found 2026-11-06 during private-remote preparation. After an intentional interrupt
to the preliminary parallel task runner, browser output explicitly reports
interrupted tests, but the surrounding verification command continues into unit
coverage and platform integration. The command chain is then stopped explicitly.
Preserve `.local/remote-push/verify-clean-retry.log`. The interrupted graph is not
accepted as passing evidence. Investigate signal propagation and the runner's
exit status before claiming cancellation reliably prevents later gate commands.
The ordinary push must complete the entire gate without interruption; no hook or
test requirement is bypassed. This candidate does not change application behavior.

## D1164 — Settings range can retain an untranslated native accessible name

The WebKit enlarged-flow trace exposes the existing settings range with native
`aria-label="accessibility"` while the loaded visible section is translated. This
may be another inherited-label initialization race; verify the actual settings
lifecycle and both languages before correcting the settings component. The Flows
controls have their own translated native labels and do not use this range.

Status: candidate for the shared-settings work in 06.5; not changed in the flow UI
checkpoint.

## D1080: Retained category editor requires a parent-and-children type change

Read-only inspection of the retained category editor shows that changing a root
category type also changes its descendants and presents that behavior in the
form. The current `category.update` contract deliberately refuses dependent
retyping and returns exactly one entity. Porting only its single-category save
would silently omit retained behavior. Before accepting the category editor,
provide a reviewed atomic editor/retype boundary with complete expected versions,
current tree validation, exact multi-entity receipts and durable retry. Inspect
existing financial dependencies before defining conversion behavior; preserve
flow, payment and historical invariants rather than cascading independent writes.
Track implementation, SQL races, pure coverage, recovery and browser proof under
06.2. Ordinary category create/update and the current lifetime checkpoint retain
their existing verified scope.

The atomic command checkpoint now passes eighty SQL cases, including complete
child sets/versions and both-isolation races, 1,014 platform cases, 1,319 units,
full pure coverage and twenty mutation/recovery smoke cases. Retained screen and
browser/visual evidence remain open; financial-use retyping retains its separate
coherent posting obligation. See [editor evidence](../plans/migration/evidence/06.2-category-edit.md).

The retained screen checkpoint now passes 36 category browser cases and forty
scoped visual pairs, including parent/child type changes, complete conflict
review, exact uncertain recovery and dependency refusal. Its editor obligation
is implemented; D1080 remains open for financial-use retyping and its coherent
posting protocol. See [screen evidence](../plans/migration/evidence/06.2-category-ui.md).

## D1079: Existing personal archive descriptor test exceeds its unchanged deadline

The first full category-lifetime platform run passes 1,010 cases and fails the
existing full/partial descriptor-page recovery test at its five-second deadline
(5,186 milliseconds). The suite takes 51.96 seconds, with a 52.251-second graph
and one cached build. Category/session cases pass. Neither that archive test nor
its production implementation changes in this checkpoint. Preserve
`.local/category-lifetime-platform.log`. Repeat the unchanged affected suite and
full platform gate in isolation; do not lengthen the deadline, weaken assertions
or infer a unique cause from a passing rerun.

The unchanged affected suite passes all fourteen cases in 4.91 seconds
(7.574-second uncached graph); the original timed case takes 2,017 milliseconds.
The second default-concurrency full run again passes 1,010 and times out in the
same case, in 51.47 seconds (51.837-second graph, one cached build). Preserve
`.local/category-lifetime-archive-recheck.log` and
`.local/category-lifetime-platform-final.log`. Run the complete suite with four
workers to bound test-process contention, retaining every case and its unchanged
deadline. Default-concurrency reliability and a unique timing cause remain open.

All 1,011 cases across 96 files pass with `--maxWorkers=4` in 50.03 seconds
(52.746-second uncached graph). This verifies the unchanged assertions under
bounded process concurrency; it does not erase the two original failures or
establish their unique cause. Preserve `.local/category-lifetime-platform-bounded.log`.

## D944: Existing restore chunk unit case exceeds its deadline during combined closeout

The first combined closeout graph passes 16 of 18 tasks, but the existing bounded
chunk test exceeds its unchanged five-second deadline. The unit result is 1,208
passes and one failure across 142 files; the graph fails in 20.017 seconds. This
case and its production chunk implementation are unchanged in this increment.
Preserve `.local/restore-ui-closeout.log`. Run the unchanged coverage gate separately
from builds and component work; do not lengthen deadlines or infer a unique cause
from a passing rerun.

Unchanged standalone coverage passes all 1,209 units/142 files in 7.66 seconds
(8.094-second graph, two cached build dependencies). All 159 pure files meet per-file
four-metric 100%. Original timing cause remains unestablished; retain this finding.
See `.local/restore-ui-coverage.log`.

The 2026-11-06 pending-desktop merge reproduces the same five-second timeout
in the unchanged chunk case during its combined graph: 23 of 24 tasks pass,
with 1,394 unit passes and one failure. The separate unchanged coverage gate
then passes all 1,395 units across 183 files in a 10.953-second graph, with two
cached build dependencies. All 200 pure files meet per-file four-metric 100%.
Neither the test deadline, assertions nor production chunk code changes. Retain
`.local/pending-desktop/static-build-unit.log` and `coverage-isolated.log` in the
consolidated checkout. This recurrence does not establish a unique timing cause;
D944 remains open.

Cashflow drawing closeout on 2026-11-12 reproduces the unchanged case's
five-second timeout in a combined graph: all seventeen static/build tasks pass,
but units report **2,722 passes and one failure**. The standalone unchanged
coverage gate passes **2,723 cases/247 files** in **19.41s** (**19.871s** graph,
two cached dependencies). All **262 pure files** retain per-file four-metric
100%. Preserve `.local/report-cashflow-drawing/checks-second.log` and
`coverage-final.log`. The unique timing cause remains unestablished. Keep coverage
separate from static/build/component closeout; no timeout or assertion changes.

## D687: retirement SQL validation encounters long timeouts and leaves a disposable container

Found 2026-11-01 in the first retirement SQL run: nine cases fail, 42 pass and
16 privilege cases are skipped. A setup hook and one case exceed their 60-second
bounds; an existing encryption case reports an unknown transport outcome after
918 seconds, and another reports a lost lease. The complete run takes 2,574.39
seconds (2,574.629-second graph). These are failures, not passing regression evidence.
Power-event review records sleep/wake transitions during the run, but does not
establish a unique cause for every failure. Preserve
`.local/backup-retirement-sql-first.log` and the bounded private power-event receipt.

The first cleanup guard refuses because initialization never created its database
identity marker. A subsequent guard verifies the exact isolated container profile, creation window,
database name/user, absence of all application tables and zero other active queries.
Only that empty bootstrap container is removed; independent absence passes. Preserve
`.local/backup-retirement-disposable-recovery-first.json` and
`.local/backup-retirement-disposable-recovery.json`. Rerun with a temporary idle-sleep
assertion scoped to the test process, without lengthening tests or production
leases. No hosted project was created. Generic setup-timeout lifecycle changes are
outside this increment. The corrected focused run completes in 181.27 seconds, with only the separate D688 fixture failure. The full run then passes all 1,215 cases across sixty suites in 900.03 seconds under an idle-sleep assertion, and independent disposable-container absence passes. These results verify the current source without proving the unique cause of each original timing failure; retain this historical finding.

## D613: current dependency audit reports eight existing tooling advisories

Found 2026-10-31 while promoting the already pinned age-encryption 0.3.1 dependency
from feasibility into the production platform. The lockfile resolves no new
package versions. `bun audit` exits 1 with four moderate and four low findings in
minimatch, deepmerge, fast-uri, glob and serialize-javascript, through existing
lint and PWA build dependencies. No finding names the promoted crypto package.
Preserve `.local/recovery-keys-dependency-audit.log`; do not claim a clean current
audit. These unrelated dependency findings need a separately reviewed update and
consumer/build regression before release; no broad version change is made here.

Sankey dependency follow-up (2026-11-13): Before/after installation audits are
identical: eight findings in the same five existing packages, with no Sankey
finding. Both audits exit 1. Preserve `.local/report-sankey-drawing/audit-before.json`
and `audit-after.json`. The exact license inventory now covers 1,325 package
versions; D613 remains open and no clean-audit claim is made.

## D600: browser provisioning cannot call the Management API directly from the static app origin

Found 2026-10-31 while preparing the next browser setup dependency. Credential-free
OPTIONS requests to the documented Management API projects endpoint return HTTP
204 and allow the requested authorization header, but omit Access-Control-Allow-Origin
for a synthetic application HTTPS origin and both inspected local development
origins. The Supabase dashboard HTTPS origin is the positive control: the same
endpoint explicitly allows it. Preserve
`.local/browser-management-cors-preflight.json`. These are actual HTTP preflight
observations, not a complete authenticated browser provisioning proof.

The earlier native Management API measurements do not establish a browser setup
path. Phase 07 must resolve initial owner provisioning within the approved static
PWA, user-owned Supabase and narrowly scoped Edge Function architecture. Do not
claim direct browser provisioning works, reintroduce a desktop prerequisite,
forward tokens through an unapproved proxy, or add an application server silently.
Continue independent web/PWA work while preparing a concrete setup solution.

07.2 follow-up (2026-11-16): A new credential-free OPTIONS check still returns
204 without Access-Control-Allow-Origin for `https://budget.example.test` and
`http://127.0.0.1:4173`. The `https://supabase.com` positive control is explicitly
allowed. Preserve `.local/provisioning-contract/management-cors-preflight.json`.
The current public OpenAPI snapshot and metadata are saved alongside it. No
authenticated request, project creation or deployment was performed. Portable
recovery contracts and local effects continue while browser bootstrap remains open.

## D579: overlapping library builds leave the first dispatcher bundle failure unexplained

The first dispatcher verification launches two task graphs that both rebuild the
same core/platform output directories. The library builder removes its output
before compilation. The Edge bundle exits unsuccessfully while those graphs
overlap, but its wrapper retains no child diagnostic, so the original exact
bundler cause is unproved. Three isolated diagnostic builds immediately pass.

Preserve `.local/job-dispatch-platform-first.log`,
`.local/job-dispatch-static-first.log` and the three private bundle diagnostic logs.
Run graphs that own the same build directories sequentially. Require a complete
serialized replay before accepting this increment; do not relabel the interrupted
integration/coverage tasks as passing or assert a proven original error cause.

The final serialized platform graph passes all eight tasks and 212 integration
cases, and the separate static/unit graph passes. No current bundle failure is
reproduced. Retain this entry solely for the original lost-diagnostic uncertainty;
it does not establish an active dispatcher defect.

## D577: existing image service transport duplicates modern keys in a bearer header

Found during shared service-policy review on 2026-10-31.
`packages/platform/src/server/hosted-image-transport.ts` sends the modern secret
key in both `apikey` and `Authorization: Bearer` for privileged requests. Current
[API-key guidance](https://supabase.com/docs/guides/getting-started/api-keys)
specifies `apikey` for these non-JWT keys and warns that JWT verification cannot
authenticate them. Earlier managed image checks passed, so this is a compatibility
candidate, not an established production failure.

The new job transport should use the documented API-key header. Preserve existing
image behavior during policy extraction; assess its exact outbound headers in the
next relevant managed image regression before making a separate correction. Do not
weaken service authentication or change caller scope based on a transport response.

## D543: isolated GTK portal activation reports a missing display during passing GUI tests

Observed 2026-10-31 in the minimum-runtime GUI logs. The session bus attempts to
activate GTK desktop-portal services without a display value; the portal reports
failed proxy creation before registering its desktop service. Both original
packaged GUI lifecycle modes still pass, including the shared UI, database,
credential and resource-handover assertions. No application failure is established.

Preserve the original logs in `.local/linux-minimum-gui-argv-preservation-20261031/`.
Native file-dialog and related portal acceptance belong to phase 03.4 and must be
exercised under the actual isolated display/session arrangement. Do not infer that
those UX paths pass from the existing lifecycle result, or change unrelated portal
behavior to silence the warning.

## D534: runtime preparation expires without a native-suite completion or partial trace

Found 2026-10-30 in `.local/windows-predecessor-runtime-20261029/`. The original
thirty-eight-minute preparation guard expires before the runtime-ready marker.
Ninety-nine native policies and rehydration of 2,160 package files pass, but the
thirteen-method supervisor completion marker is absent. The six packaged cases
never start. The exact slow or stalled operation is not established.

The primary collector retains four verified files totaling 1,072 bytes, including
successful administrative publication controls. It has no native-suite completion,
per-method progress or account/profile cleanup proof. Source review finds that the
ordinary worker buffers test output until completion; the parent copies workspace
logs only after its wait succeeds. The failed workflow's native cleanup and complete
archive remain unverified, despite independently verified absence of all five cloud
resource kinds and release of the idle assertion. All 174 private and 671 source
inputs remain unchanged. Do not revive the ended scope or extend its bounds.

Before another runtime scope, preserve bounded ordinary-worker progress and failure
logs while the worker runs, and collect them before deleting its workspace. Verify
ownership, concurrent reads, interruption, missing receipts and unchanged test
selection. Retain all thirteen methods, all six packaged cases, exact artifact
bindings and original time limits. Diagnose the actual failed operation before
claiming a product correction or rerunning the complete gate.

## D524: WebKit link reports two ICU major versions

Candidate observed on 2026-10-30 in the retained nine-header minimum-runtime
build log. The WebKit helper processes and MiniBrowser link successfully, but
the linker warns that distribution `libharfbuzz-icu` requires ICU 67 while the
WebKit source build uses ICU 79. Both library versions remain in the preserved
environment. No runtime conflict or confirmed incompatibility is established.

Preserve the original warning and dependency identities. Installation, complete
library loading and the actual minimum-runtime GUI scenario have not executed
in this scope. Do not suppress the warning, replace a dependency, or infer a
passing runtime from successful linking.

## D522: WebKit build emits checked-pointer uninitialized-value warnings

Candidate observed on 2026-10-30 during the unchanged GCC 14 minimum-runtime
build in `.local/linux-minimum-webkit-nine-header-resume-arm64-20261029/`.
The compiler reports `-Wuninitialized` in `WTF::SingleThreadIntegralWrapper`
while inlining checked-pointer deletion for `WebKit::WebGamepad`. Compilation
continues beyond the diagnostic. The original build-log snapshot and warning
observation are retained beside the eventual complete archive.

No runtime defect, security impact or compiler false positive is established.
Keep this upstream candidate separate from application code and the ongoing
build result. The pinned source, optimization and warning settings remain
unchanged; investigating or modifying this unrelated dependency requires
direction. Minimum-runtime GUI evidence is still required independently.

## D519: runtime draft selects the six-method server entry for a thirteen-method gate

Found by source review on 2026-10-29 while preparing
`.local/windows-predecessor-runtime-20261029/`. The initial private workload
selects `scripts/check-windows-server.py` but requires thirteen methods in its
receipt. That entry contains six methods; the new predecessor-record case belongs
to the thirteen-method `scripts/check-windows-supervisor.py` suite. The draft
would fail its count check without executing the intended regression. No runtime
host has started, and the original workload is preserved locally.

The corrected draft selects the supervisor suite with its required feature set
through the previously verified authenticated ordinary-account wrapper. It collects
the full receipt and requires thirteen successful methods, native cleanup
and the exact predecessor-byte, single-consumption and committed-identity proof.
Static review verifies the complete method inventory. Actual execution and the
complete six-case packaged workflow remain pending; do not infer their success
from preparation controls.

## D515: an independent container observation times out during collection

Found 2026-10-29 while the failed graph-review scope is archiving its stopped
container. A separate read-only `docker inspect` exceeds its twenty-second bound.
The cause is unestablished. The primary collector subsequently completes, verifies
all archive entries and removes only its owned container; independent absence
also passes. Preserve the failed observation in
`.local/linux-minimum-webkit-graph-diagnostic-20261029/inspection-timeout-review.json`.
This isolated observation failure does not establish a product defect or explain
any prior native failure. Keep the timeout and ownership checks unchanged.

## D514: recovered header cache includes an output without successful build history

Found 2026-10-29 in `.local/linux-minimum-webkit-graph-review-arm64-20261029/`.
The exact graph diagnostic exposes 500 pending steps, including NetworkProcess
and injected-bundle precompiled headers. The pre-compilation guard refuses the
plan. The failed aggregate, complete 62,362-entry archive, unchanged 1,026 prior
prefix files, container absence and idle-assertion release independently verify.

The original retained Ninja log records successful compilation for eight cached
headers but none for the 411,897,856-byte NetworkProcess output. Its creation
coincides with the earlier capacity interruption; the file's existence and digest
do not establish successful compilation. Preserve those exact original bytes.
A separate actual Ninja control proves that an existing output without command
history must rebuild, while a completed header is reused. Changed and missing
inputs still require recompilation.

Fresh `.local/linux-minimum-webkit-completed-cache-arm64-20261029/` reuses only the
eight recorded successful headers. It leaves the unfinished destination absent,
retains the original interrupted bytes separately and permits exactly the two
expected new header builds. Five plan-refusal controls, actual Ninja behavior,
all original bytes and existing recovery/configuration controls pass. The original
compiler, options, graph, capacity, memory and deadline bounds remain unchanged.
Actual completion, successful new-header records, unchanged reused headers and
minimum GUI execution remain required.

## D506: recovered CMake generator state requires regeneration and exact review

Found 2026-10-29 in `.local/linux-minimum-webkit-pch-recovery-arm64-20261029/`.
Complete source/output recovery and all nine read-only compressed headers pass.
Ninja then requests CMake regeneration, so the explicit pre-build guard refuses
compilation. The full 62,347-entry archive independently verifies, including all
62,321 original non-header entries unchanged; the container and idle assertion
are absent. D504/D505's recovery and collection corrections pass in this scope.

Fresh `.local/linux-minimum-webkit-regeneration-arm64-20261029/` executes the
original generator rule without changing options. CMake succeeds, but the strict
cache comparison refuses one changed internal value: `prefix_result:INTERNAL`
changes from `/usr/lib64` to `//usr/share/wayland-protocols`. All 29,535,330 bytes of
compiler and generator commands remain identical. The original failed aggregate,
complete archive and before/after configuration are retained.

[Upstream FindPkgConfig](https://gitlab.kitware.com/cmake/cmake/-/blob/v3.22.2/Modules/FindPkgConfig.cmake)
uses that internal key for its most recent variable query. The fresh reviewed
regeneration scope admits only this exact observed transition while requiring all
other cache entries and every compiler/generator command to remain unchanged.
Ten configuration refusal controls and the existing recovery/ownership controls
pass. Actual retained-header use, completed compilation and minimum GUI proof
remain required; no feature or compiler requirement changes.

The reviewed-regeneration scope subsequently verifies that exact configuration
but still fails before compilation because ordinary Ninja dry-run output stops at
the always-checked glob/regeneration rules. Its 62,359-entry archive and all 1,026
prior prefix files independently verify, followed by container and idle-assertion
absence. A separate actual Ninja fixture now proves that a byte-identical manifest
snapshot exposes pending compilation and still detects changed or missing headers.
Fresh `.local/linux-minimum-webkit-graph-review-arm64-20261029/` uses that snapshot
only for diagnostics; actual compilation retains the original manifest and rules.
Before and after compilation, verify all retained header bytes and timestamps,
unchanged graph and zero remaining work. Actual continuation remains pending.

## D502: minimum WebKit compilation reaches the host capacity floor

Found 2026-10-29 in `.local/linux-minimum-webkit-perl-core-build-arm64-20261029/`.
The serial continuation reaches step 6,040 of 6,534, then observes 8,310,181,888
free bytes and stops at its existing eight-GiB execution floor. This is a capacity
failure, not a passing build or an out-of-memory termination. The complete
1,060,645,756-byte archive and all 62,330 entries independently verify; the prior
1,026 installed prefix files remain unchanged. The owned container and temporary
idle assertion are absent. Original logs, inputs and failed status remain retained.

Nine precompiled headers account for 4,725,707,669 logical bytes. Fresh
`.local/linux-minimum-webkit-pch-cache-arm64-20261029/` preserves their exact
hashes and timestamps in transparently compressed copies occupying 687,509,504
allocated bytes. Eighteen ownership/recovery refusal controls pass. The bounded
continuation mounts only this cache and the verified recovery archive read-only,
retains the original compiler settings, and refuses unexpected header rebuilds.
Its twelve-GiB admission, eight-GiB execution, six-GiB memory and single-job bounds
remain unchanged. Actual recovery, build completion and minimum GUI proof remain
required. No original failed artifact is removed.

The later completed-header continuation again reaches the unchanged execution
floor after step 45 of 500. Its complete 62,404-entry archive independently
verifies, including 1,026 prior prefix files and fifty-five new successful output
records. The completed NetworkProcess header now has a verified build record and
736,519,336 bytes. Container absence and idle-assertion release pass. Fresh recovery
preserves that progress and verifies nine completed compressed headers, but host
capacity remains below the twelve-GiB admission floor. Further image removal still
requires approval; full compilation and minimum GUI proof remain pending.

## D499: preliminary startup observation can confuse a reused predecessor PID

Candidate found by source review on 2026-10-29 in the uncommitted Windows retry
correction. `WindowsServerProcess::restart_with` verifies the old postmaster PID
is absent before creating a replacement. The new `startup_phase` independently
queries that PID again before connecting. If the identifier is reused between
those operations, the old record can be refused even though the new held server
and its authenticated endpoint remain valid. If the replacement receives the same
PID, the old record's port or ready phase can be mistaken for the replacement's
state. The original implementation attempted the authenticated connection before
this preliminary observation.

No actual PID-reuse reproduction or historical failure cause is established.
The completed controlled Windows replay preserves its frozen inputs and original
assertions; all three cases and cleanup pass. Keep its result separate and investigate this draft regression
before finalizing the correction. Any adjustment must retain the positive
predecessor-absence check before creation, held process identity, physical path,
endpoint ownership, post-failure record checks and immediate refusal of a failed
connection that was already observed ready.

The reviewed draft now retains the exact record verified before creating the new
server and consumes it only for the first preliminary observation. It no longer
re-queries the dead predecessor's numeric PID after creation. Physical path,
held process, endpoint identity and all post-failure checks remain intact. Pure
policy cases include replacement/foreign PID reuse and subsequent ready-failure
refusal. The new native method must verify the actual constructor preserves exact
predecessor bytes and yields them only once. All ninety-nine policy tests,
four-metric coverage and both feature sets on both Windows compiler targets pass;
the complete thirteen-method native suite and corrected packaged matrix remain
pending. The earlier three-case controlled proof retains its prior inputs.

The developer-requested 2026-11-06 pending-work consolidation commits the reviewed
Windows correction as `a404a04`. The combined implementation passes 100 native
policy cases, per-file four-metric coverage and both Windows compiler targets.
Actual execution of the complete thirteen-method native suite and corrected
packaged matrix remains pending; committing the work does not close D499.

## D496: Unix startup retry observes readiness only after a failed connection

Candidate found by source review on 2026-10-29 while correcting Windows D487.
`apps/desktop/src-tauri/src/local_supervisor.rs` also reads the postmaster phase
only after a failed connection and refuses a phase other than `Starting`.
A legitimate readiness transition may overlap those operations. No targeted
Unix reproduction or historical failure cause is established. Preserve the
candidate for its owning migration scope; the Windows correction does not alter
Unix behavior or establish a Unix fix.

## D493: fresh guest preparation repeats the unsupported checksum API

Found 2026-10-29 in `.local/linux-x64-guest-rebundle-20261029/`. All original
AppImage tool launches pass in the full x64 guest, then the private input verifier
calls `hashlib.file_digest` under Ubuntu's Python 3.10 and fails before dependency
installation or bundling. The following archive retrieval also fails because
setup never reaches its archive-producing block. Host-side stderr and the complete
guest disk remain preserved. Independent review verifies guest and idle-assertion
absence and unchanged signed base. No package pass is claimed.

This repeats D437's already corrected compatibility class in a private helper;
the shared production checksum remains correct. The fresh checksum continuation
uses the same bounded streaming algorithm and places input checks within the
retained evidence block. It records the original workload exit before collection.
Four actual Python 3.10 checksum controls and complete guest-script syntax pass
in a small isolated scope; its owned container is absent. Corrected full guest
execution is pending the unchanged twelve-GiB admission floor. All earlier
failures and their original inputs remain preserved.

## D491: WebKit's generated hash tables require another core Perl module

Found 2026-10-29 in `.local/linux-minimum-webkit-expat-build-arm64-20261029/`.
Default configuration passes. The serial build reaches step 2,441 of 8,973, then
JavaScriptCore's hash-table generator fails because `bigint.pm` is missing.
The earlier three-module configure check did not cover this build-time core
module. The full source/build/prefix archive verifies, the owned container is
absent and its temporary idle assertion is released.

Fresh `.local/linux-minimum-webkit-perl-core-build-arm64-20261029/` supplies the
complete distribution core Perl modules and explicitly imports bigint. It recovers
49,755 retained entries, including compiled objects and generated headers, with
exact hashes and ownership-bounded links. Eleven recovery controls pass; absolute
links are admitted only within the owned workspace after all regular files verify.
Prior evidence retains its own directory. Continue the existing configured serial
build, installation and runtime review; no complete WebKit or GUI pass is claimed.

## D488: x64 production AppImage bundling cannot launch linuxdeploy

Found 2026-10-29 in `.local/linux-production-debug-x64-20261029/`.
The production debug Debian artifact passes its 703-file, 699-database-file,
compiled trust, privacy, dependency and production-driver-absence review.
Subsequent AppImage bundling recompiles successfully but reports `failed to run
linuxdeploy`. No complete AppImage is produced. The aggregate remains failed;
its verified Debian artifact, source and failure logs are retained. All 676
implementation inputs match, both archives verify and its owned container is absent.

The Debian artifact SHA-256 is
`a25d1766ea6ef7b63444c802d2d8ed81eb42c2758d53df395d9babe866731283`.
Isolate the exact pinned tool/runtime launch in a fresh owned scope before another
production attempt. The current generic upstream failure does not identify its
native cause. Preserve the failure and all production/package requirements.

The corrected ordinary-owned tool probe reproduces `Exec format error` for the
exact pinned linuxdeploy bytes. All four tools are verified x86-64 ELF files. A
separate diagnostic changes only the three AppImage marker bytes in ELF padding,
leaving every pinned original untouched: linuxdeploy's version and the standalone
runtime then execute successfully. The plugin also launches, although its help
invocation exits one and is retained without a pass claim. This confirms a host
binary-format/emulation incompatibility, consistent with the
[upstream AppImage report](https://github.com/AppImage/AppImageKit/issues/965).
Diagnostic copies are not production tools or package acceptance. An isolated
full x64 guest is being prepared to execute the unchanged original tool bytes;
no host-wide binary-format setting or product requirement is changed.

The full x64 guest now boots and executes the original linuxdeploy, plugin
runtime and standalone runtime successfully, with every original tool hash
verified. Independent review verifies signed base preservation, guest absence
and idle-assertion release. A separate bounded guest reuses the verified Debian
executable for actual bundling and unchanged package checks. That first workflow fails before
bundling on the private checksum API (D493); its corrected continuation is
prepared pending capacity. Tool execution alone does not establish an AppImage
or minimum-GUI pass.

## D487: startup connection failure can race the postmaster readiness transition

Candidate found by source review on 2026-10-29 in
`apps/desktop/src-tauri/src/windows_supervisor.rs`. After a connection attempt
fails, the retry loop reads the postmaster record and refuses every phase except
`Starting`. A server can legitimately become `Ready` between the failed attempt
and that later observation. The current code cannot distinguish this transition
from a connection failure that occurred while the server was already ready.

The three traced release lifecycles pass and emit no startup-state refusal, so
this candidate is not an observed reproduction or established cause of D392.
Prepare a bounded timing diagnostic around a real failed startup connection,
preserving the exact held process, PID, port, data-directory and credential checks
and every original recovery assertion. Do not add general successful retries,
arbitrary sleeps or a production change without targeted evidence.

The private scheduling diagnostic and original-source preservation pass ten
focused controls and warning-denying Windows-target compilation. The fresh
controlled scope requires a real failed connection from an observed starting
server, retains all process/path/port/cancellation checks and waits at most three
seconds for readiness before the unchanged original read. Actual Windows
reproduction remains pending; production code is unchanged.

The completed controlled Windows diagnostic now reproduces this transition in
all three original release cases: 93.980, 78.785 and 82.750 seconds, each failed.
Exact held PID, port and data path match; a real failed connection from `Starting`
precedes `Ready` and the unchanged original refusal. Both archives verify, terminal
case bytes remain unchanged, native/account cleanup passes, all five cloud types
are independently absent and the source freeze and idle assertion end. This
establishes D487, not the historical cause of D392. The failed workflow stays failed.

The four-file correction draft observes the verified phase before and after each
failed connection. It permits the readiness transition and refuses retries after
an already-ready observation or a stopping state. All process/path/port,
cancellation, credentials and committed identity checks remain. Ninety-eight
native policy tests, all twenty-two pure files at per-file 100% across four LLVM
metrics, all coverage rejection controls and both warning-denying Windows compiler
targets pass. Review also finds that a preliminary read can encounter the dead predecessor
record before PostgreSQL replaces it. The revised draft requires positive absence
for that preliminary observation and keeps the post-failure ownership check
strict. Earlier draft checks are retained; revised runtime and exact diagnostic
compilation pass. Fresh controlled packaged replay has entered preflight in
`.local/windows-startup-corrected-replay-20261029/`; actual corrected Windows
acceptance remains pending.

The corrected controlled replay now passes all three original release lifecycles
and all cleanup. Each case observes two real starting-to-ready failed-connection
transitions and completes both required worker recoveries. Terminal/final archive
integrity, all 671 inputs, typed completion, independent cloud absence and ended
freeze independently verify. The original failed scope is preserved. D499's
additional predecessor-observation candidate and the complete corrected native/
package gate remain required before finalizing the production correction.

## D469: x64 GTK link-time optimizer fails through parallel-job descriptors

Found 2026-10-29 in
`.local/linux-gtk-privacy-build-x64-owned-20261029/`. The emulated x64
GTK build reaches GDK linking, then recursive make reports `write jobserver:
Bad file descriptor`; the LTO wrapper exits 2 and the linker fails. The full
source/build/evidence archive is verified and the owned container is absent.
The archived generated Makefile confirms distribution `-flto=auto` flags.
The exact reason those descriptors became unusable is not yet established.

A fresh bounded build selects one LTO worker with `-flto=1`, preserving LTO,
all other distribution/hardening flags, the six-attribute privacy correction,
and every export/dependency/rendering check. A recorded comparison requires
that only LTO concurrency changed. [GCC documents the worker-count option and
automatic jobserver selection](https://gcc.gnu.org/onlinedocs/gcc/Optimize-Options.html).
The `-flto=1` replay reproduces the same bad-descriptor failure. Its archived
Makefile verifies the changed LTO flags and all other flags; evidence collection
and container absence pass. Both failed workflows remain preserved. A fresh
scope recovers every prior build output with verified hashes, then runs the
specific failed GDK link and complete build with serial make as well. It never
disables LTO. The GDK and GTK libraries link successfully; the broader vendor
build then reaches its unchanged 2,400-second limit while compiling auxiliary
test programs. That full build remains failed, its archive verifies and its
container is absent. A fresh review recovers the exact compiled library without
recompilation and passes all 4,574 exports, complete dependencies, 423 embedded
resources, six unchanged icon renders, privacy and actual library loading. Its
archive and cleanup verify. The original bad-descriptor cause remains unknown;
serial make is a verified component-build mitigation, not a full vendor-test pass.
This build issue does not alter product features or permit minimum-GUI
acceptance from a glibc 2.35 runtime.

## D464: account-cleanup upload fails before remote invocation

Found 2026-10-29 after all six packaged cases independently verify fixture
cleanup. The cleanup operation's upload exits 1; its receipt records upload stage
and `executionAttempted: false`. The cleanup script is never invoked. A separate
final collection succeeds and verifies 93 files, but no account-cleanup receipt
exists. Complete cloud absence subsequently verifies. The exact transport cause
is unknown; cloud deletion does not substitute for account/profile cleanup.

Preserve `.local/windows-packaged-file-user-wait-20261029/` as failed. A future
workflow may make at most one fresh upload attempt only after positively verifying
the failed upload receipt, unchanged source/script identity and sufficient time
within the original absolute deletion. Never retry an uncertain or invoked
operation. Test these refusal boundaries before a fresh scope; do not revive the
finished scope or relabel its incomplete cleanup.

## D458: candidate media-library signature uses an expired release key

Found 2026-10-29 while preparing dav1d 1.5.4 as a possible dependency for the
minimum Linux GUI environment. The official source matches its published SHA-256.
Signature verification reports a cryptographically valid signature dated
2026-07-14 but also `KEYEXPIRED` and `EXPKEYSIG`; its signing key expired afterward.
The signature uses SHA-1. The current official key file is byte-identical to the
previously published key. The strict current-time review refuses acceptance,
despite the signature command returning zero. No source executes or compiles.

Preserve the exact source/checksum/signature, both official key files, signature
status output and failed review in
`.local/linux-minimum-runtime-dependency-closure-20261029/dav1d-1.5.4/`.
Determine the required codec dependency closure and an independently verified
source acquisition before using this candidate. Its matching checksum does not
establish an unexpired signing key, and this candidate alone does not establish
that all alternative maintained AV1 dependencies are blocked. D216 still requires
an actual minimum-GUI build and runtime proof.

## D398: observation expiry leaves insufficient time for the failure archive

Found 2026-10-28 after D397 leaves the controller receipt nonterminal. The private
sequence waits until minute 69 for a terminal result and a successful network
watch. The watch restores networking at its fixed bound but correctly reports
failure. The sequence then requests its failure archive, whose unchanged admission
requires the operation timeout plus 420 seconds before absolute deletion. That
request is refused before remote execution because the remaining time is too short.
Two additional read-only drafts also refuse their local time reservations before
external access; neither yields case bytes.

No terminal or final package archive is recovered. Original observations retain
six reported case exits, the actual failed task and both publication exceptions;
they do not replace full case evidence. The controller exits -2 after 70.327
minutes, and all five cloud resource types are independently absent. Native/account
cleanup remains unverified. Preserve the failed sequence and admission logs in
`.local/windows-packaged-bounded-replay-20261028/`.

Observe the independently closed task as well as the controller receipt. Restore
and collect a failed task promptly without changing its outcome, and reserve the
existing collection/cleanup budget before waiting. A stale receipt must neither
pass the matrix nor postpone failure collection beyond its admission boundary.

## D397: ordinary status replacement fails and leaves a running receipt after task exit

Found 2026-10-28 in the bounded ordinary Windows replay. All six package cases
execute: debug lifecycle exits zero in 171.090 seconds; release exits one in
82.083 seconds; the four initializer controls exit zero in 46.947, 50.743,
24.004 and 28.033 seconds. The first five cases report native cleanup verified.
After the last case, replacing `controller-result.json` raises Windows access-denied
error 5. Final failure publication raises the same error. The independent task
receipt records exit one after 454.637 seconds, while the controller receipt
remains `running` and lacks the last case's cleanup verification.

The network watch sees only that stale controller receipt and restores networking
at its bounded deadline, with a failed watch outcome. Its original code and the
observer read the replaceable file without explicitly permitting Windows delete
sharing. Concurrent readers are a source-level candidate, not an established
historical cause. Preserve both original exceptions and the task/receipt mismatch;
do not rewrite the receipt to a terminal outcome or infer full case acceptance.

Use stable shared reads and bounded, ownership-checked status publication with
actual held-reader controls. The watch must also observe independent task closure,
and failure archives must preserve the inconsistent original receipts. Cloud
absence does not resolve missing native/account cleanup or D398's archive gap.

## D396: native diagnostic preparation fails credential reads and overstates cleanup

Found 2026-10-28 in the bounded Windows replay's diagnostic source copy. Both
debug and release run three repetitions of the existing crash-recovery method;
each reports six failing location subtests before the first successful bootstrap.
Static traces identify the initial supervisor credential read. No deliberate
database crash occurs, so this does not reproduce or explain D392. The exact
credential unavailability cause is not established. These diagnostics run in the
preparation session, before the ordinary interactive account workload.

Credential cleanup also reports unavailable. The native runner correctly retains
both failed outcomes, but the private parent incorrectly sets `cleanupVerified`
after checking only original/fallback filesystem removal. That field does not
prove credential absence and must not be accepted as complete cleanup. The
diagnostic parent completes in 225.282 seconds; original source hashes remain
unchanged. The guarded setup collection preserves the original diagnostic bundle
in `.local/windows-packaged-bounded-replay-20261028/`. Its full semantic gate still
requires passing diagnostics and therefore cannot pass these results.

Separate ordinary-account package cases continue in their owned scope. Future
diagnostics must use a verified credential-capable interactive context, retain
the unchanged recovery assertions, and require explicit credential cleanup as
well as filesystem absence. Preserve the original failed methods and misleading
summary field. Do not reinterpret this as a product recovery pass.

A separate private draft now splits binary preparation from ordinary interactive
execution. It pins original successful compiler output and executable hashes,
retains all three repetitions per mode, and independently checks both credential
targets for each of six installation scopes. Twenty-two cleanup controls and
eleven original-build controls pass. Failed scenarios remain failed even when
cleanup passes. Integration and actual Windows execution remain pending; this
draft does not resolve D396.

## D392: release packaged worker does not recover on the next bootstrap after its second crash

Found 2026-10-28 in the independently archived ordinary Windows matrix. Debug
completes its lifecycle in 180.427 seconds. Release passes held startup, progress,
relaunch, authenticated server adoption and its first deliberate postmaster crash.
After the second exactly owned postmaster crash, the first bootstrap correctly
returns `retry_later`, but the next bootstrap also returns `retry_later` instead of
the committed identity. The unchanged recovery assertion fails after 93.195 seconds.
Four initializer controls remain unexecuted. The exact native cause is not established.

Both case fixtures verify credential and native-path cleanup. The terminal archive
contains 42 files and is retrieved before account cleanup; the final archive contains
44 files with byte-identical terminal case evidence. All account/profile/task,
network and cloud cleanup passes. The controller exits -2 after 28.625 minutes;
source freeze and owned idle assertions end. Never revive the finished scope.

Evidence is `.local/windows-packaged-operation-runtime-20261028/`, including
`independent-failure-review.json` and both original archives. Preserve the exact
failed response sequence and investigate worker retirement/restart with bounded
native diagnostics and focused crash reproductions. Do not insert arbitrary
sleeps, add successful retries to this assertion, or relabel the failed case.
Independent initializer-control work may proceed when prior case cleanup is
positively verified; the complete six-case gate must still fail if any case fails.

Focused local worker regressions pass both repeated-crash recovery and restored
credential recovery in 17.152 seconds. These macOS checks do not reproduce or
resolve the Windows failure. A private diagnostic source copy passes Windows
cross-compilation after D393; actual diagnostic execution remains pending.

## D387: transport loss leaves account cleanup and the runtime archive unverified

Found 2026-10-28 after the ordinary Windows matrix becomes terminal. Read-only
observations 4–9 time out; observation 10 reports successful debug/release
lifecycles and a failed first initializer control. Network restoration and the
separate guarded deferred read pass. The account-cleanup script uploads, but its
execution connection exits 255 with IAP `destination read failed`. Its actual
execution state is uncertain; there is no successful account-cleanup receipt.

The later failure-archive script upload also fails with the same transport error,
before that archive operation executes. The controller's final diagnostic read
fails. The controller exits 1 after 29.724 minutes, and independent complete
queries verify all five cloud resource types absent. Source freeze and owned
power assertions end. No runtime archive was recovered. Host deletion does not
replace missing native/account cleanup evidence or independently verify the two
reported lifecycle passes. Never revive the finished host.

Preserve the complete original streams, observation, source archive and partial
review in `.local/windows-packaged-csp-runtime-20261028/`. Collect a terminal
snapshot automatically inside the already-owned Windows workflow, before account
cleanup, then independently retrieve and verify it with bounded read-only retries.
Retain explicit operation stages so failed transport is not confused with an
operation that never started. Do not automatically replay uncertain cleanup.
Local preparation now passes twelve terminal-snapshot, 21 archive-retrieval,
nine deferred-read and fifteen operation-identity controls. Actual Windows
operation effects and the full archived matrix remain required. The original
transport cause remains unestablished. The next operation runtime verifies both
terminal capture and its 42-file retrieval before cleanup, followed by a 44-file
final archive and complete account/network/cloud cleanup. Original terminal case
bytes are unchanged. This verifies the protection against losing case evidence;
it does not identify the original IAP failure's cause.

## D379: ordinary runtime evidence collection loses SSH authentication

Found 2026-10-27 in the corrected package runtime scope. The isolation payload
exits zero after 33.066 seconds, but its subsequent read-only collection exits
one after SSH reports public-key authentication refusal. A later diagnostic
collection succeeds and independently verifies the archive. No failed mutation
is replayed. The exact authentication cause remains unestablished; preserve the
failed streams and bound any retry to read-only collection with the same target,
source and workload deadline guards.

The subsequent diagnostic scope repeats the first collection's authentication
failure and succeeds on its one guarded read-only retry. It then collects all
27 archive files and verifies native/account/network/cloud cleanup. The next
workflow defers this read until the network watch proves terminal restoration,
then requires fresh target/source guards and a successful separate collection
before completion. Nine effect controls reject active isolation, changed source,
wrong operation, expired time, failed ownership and malformed zero-exit output.
The original cause remains unestablished; a passing retry does not erase it.

The bounded diagnostic replay repeats public-key/keyboard-interactive refusal on
its separate read-only native-evidence request during isolation. The original
failure streams remain preserved. The earlier guarded setup collection already
retains the diagnostic bundle; a second source-copy read requires verified network
restoration, fresh ownership/source guards and its existing deadline. No mutation
is replayed and no authentication cause is inferred.

A further bounded read uses the existing key and pinned host identity without
updating instance SSH metadata. It also receives authentication refusal and no
native source-copy bytes. Guarded serial-port reads succeed; their retained guest
logs report metadata socket access denied by network policy and skipped SSH-key
setup during isolation. This establishes current guest metadata unavailability,
not the complete cause of every historical authentication failure or the ordinary
task outcome. Preserve `independent-transport-observation.json` and all original
streams. No workload or cleanup mutation is replayed.

## D375: native validation loses transport during local maintenance sleep

Found 2026-10-27 in the fresh rebuild scope after D374. Preparation passes all
97 native policy tests and publishes readiness. The first location attempt is
admitted after 15.637 minutes, then exits 255 with a remotely closed SSH stream
after 969.518 seconds. Collection exits zero with no command-result files. No
complete location-suite or package result exists. The controller is interrupted
through its exact ownership guard and exits 1 after 35.643 minutes, within the
75-minute bound. Its VM-delete command reports a connection reset.

The first independent audit confirms VM and disk absence but finds the firewall
still present. Fresh complete queries and original-ledger identity checks remove
the owned firewall, subnet and network; all five resource types are independently
absent and the source freeze has ended. The failed attempt, empty collection,
cleanup failure and first failed audit remain preserved under
`.local/windows-packaged-rebuild-20261027/`. Never revive this host.

Sanitized local power history shows maintenance sleep overlapping the failed
SSH operation. The overlap is observed; the exact disconnect cause and remote
command state remain unproved. A bounded AC-power sleep-prevention control holds both
required assertions for 60.320 seconds with aligned wall and monotonic clocks,
then releases its exact owned process. Before another scope, bind that temporary
assertion to the complete controller/review/cleanup lifetime and retain the
independent cloud deadline. Preserve remote command transcripts so transport
failure cannot erase partial native evidence. Actual stable native execution
remains required; no product acceptance advances.

The prepared build and runtime wrappers now own that bounded temporary assertion
through review and cleanup. The next build preflight is refused before creating
a host because credentials require interactive renewal. All three configured
accounts are checked without changing global selection; none passes the complete
authorized-project query. Twelve failed-admission files and independently absent
power assertions are preserved. This authentication refusal supplies no additional
Windows evidence and does not resolve the transport uncertainty.

## D372: initializer controls reserve beneath a missing application parent

Found 2026-10-27 while reviewing the next packaged controls after D370. Those
controls reserve the database before launching WebView. Their fresh disposable
scope has no application parent, while the single-child storage acquisition
requires an existing validated ancestor. The main lifecycle case creates that
parent during its unreserved launch, hiding this prerequisite from that case.

Create only the absent, ledger-owned synthetic application parent before the
control reservation, with normal inherited permissions. Preserve actual native
validation of that parent and the database child; do not repair existing ACLs
or pre-create the database. Verify fresh, existing and refused ownership paths,
then run the actual initializer controls before resolution.

## D371: private runtime controller exceeds its wall-clock workload bound

Found 2026-10-27 after both ordinary runtime matrices failed. The controller
remains in its completion wait beyond the original 75-minute wall-clock bound.
Its predicate uses only the monotonic clock. The exact clock discrepancy is not
established; no cause or successful deadline enforcement is inferred. No further
validation is admitted after observing the overrun. Exact owned-process checks
precede interruption at 5,402.407 wall-clock seconds. An initial parent-command
guard refusal, final stop receipt and all controller streams remain preserved.

Account, profile, task, credential, network and native-path cleanup pass before
interruption. The controller exits with signal status -2 after guarded cloud
cleanup; five independent complete queries confirm VM, disk, firewall, subnet
and network absence. No workload success or typed successful completion exists.
The source freeze has ended. Never revive this finished host. Before another
scope, enforce both elapsed and wall deadlines, verify deadline controls and
provide an independent cleanup trigger. Do not extend the authorized bound.

## D370: packaged Windows startup refuses storage before the expected fixture guard

Found 2026-10-27 in the fresh matrix after the UTF-8 correction. The actual debug
application exits during its setup hook with `Invalid local storage`, rather than
the expected unreserved-fixture rejection. The case fails after 10.306 seconds;
both credential targets and all claimed system paths are absent afterward. The
second matrix and its complete independent archive remain separate from D369.

The cause is not yet established. Inspect the actual application-selected paths
and storage ACL boundary under the same ordinary visible account. Do not broaden
the refusal assertion, precondition away a product startup defect, or count either
matrix as passing. The five later cases remain unexecuted.

The subsequent ordinary-account diagnostic establishes the failing boundary.
The compiled identifier and selected directory match. WebView has created that
directory with inherited access for the current user, SYSTEM and Administrators;
its DACL is not protected. Single-child native storage acquisition passes there,
while nested acquisition reproduces `Invalid local storage`. The fallback
account parent and database both have protected DACLs. Diagnostic cleanup passes.
Use existing-ancestor validation for the application parent while preserving
private database-child and fallback requirements, then verify actual startup and
hostile ACL refusals. No successful lifecycle result is inferred from diagnosis.

## D369: ordinary Windows fixture reads the UTF-8 adapter probe as CP1252

Found 2026-10-27 in the first actual debug lifecycle case. Fixture preparation
reads the pinned JavaScript adapter probe with the machine's default encoding.
The ordinary Windows session uses CP1252 and raises `UnicodeDecodeError` at byte
182336 before creating a session or launching the application. The case fails
after 11.369 seconds; both credential targets and all owned system paths are
independently confirmed absent. The other five cases never execute.

The failed matrix, task exit, complete diagnostic archive and independent archive
review remain under `.local/windows-packaged-runtime-20261027/`. Require explicit
UTF-8 decoding, an exact guarded source transition, local verification and a fresh
complete runtime matrix. Preserve the original failed case and its cleanup proof.

## D368: PowerShell-only isolation wrapper misreads an unset native exit code

Found 2026-10-27 in actual runtime attempt 3. The isolation script publishes its
verified admission marker, then the outer wrapper fails because it compares
`$LASTEXITCODE` with zero even though that script invokes only PowerShell commands.
The variable is unset in this invocation. The failed wrapper and collected
receipt remain preserved under the private runtime directory. Do not repeat
isolation over its already owned rule or count this failed attempt as passing.

Use terminating PowerShell errors and an explicit successful script exit. Require
native controls for unset and stale native-command status, independent inspection
of the existing admission proof and complete actual matrix/network cleanup.

## D366: interrupted private runtime observations can overwrite failed evidence

Found 2026-10-27 while preparing polling across the scheduled desktop reboot.
The private reader numbers attempts from completed JSON receipts only. An
interrupted read leaves streams without that receipt, so the next call can reuse
the number, overwrite the guard stream and then fail opening an existing output.
Failed target reads also discard their raw streams. Three portable controls fail
against the original reader, including retained timeout evidence, independent
attempt allocation and target-read refusal diagnostics. Original source and logs
remain under `.local/windows-packaged-runtime-20261027/`.

Reserve a new observation before network work, count every existing attempt
artifact, and retain terminal failure metadata and both streams on every path.
This is private validation evidence handling; no application source changes.

All three corrected portable controls pass, and a fresh guarded read from the
active Windows host succeeds with the new reserved-attempt receipt. Replaying
the original source against the same final controls still fails all three. Final
review and session cleanup remain pending; neither original log is overwritten.

## D365: packaged database cleanup admits a handle before creation verification

Found 2026-10-27 during pre-runtime ownership review. The packaged scope first
probes a database process, then enters the server cleanup context, and only then
compares the opened handle's creation time. If ownership changes between the
probe and handle acquisition, the mismatch rejects the observation after cleanup
has already been armed. Closing that context can signal the unverified process.
No interactive host has started. Exact original sources remain under
`.local/windows-packaged-preparation-20261026/process-admission/`.

Require creation verification on the retained handle before cleanup admission;
refused handles must only be closed. Preserve the original failure controls and
verify accepted ownership, missing creation evidence, exited processes and cleanup
errors before continuing native validation.

The original twelve-control run fails four cases: changed creation and missing
creation both signal an unverified process, an exited process enters the owned
body, and a signaling error skips handle closure. All twelve corrected controls
pass. The native run must also refuse an intentionally mismatched creation time
while the same real database process remains live. D365 remains open for that
actual Windows evidence.

## D364: runtime bootstrap draft retains an unmatched session wrapper

Found 2026-10-27 while reviewing the fresh interactive-host preparation. Truncating
the earlier long-session bootstrap before its readiness loop also removes the
closing handler while retaining its opening `try` scope. This is an unexecuted
private draft; no host is launched and no parser pass is claimed. The exact draft
and source hashes remain under `.local/windows-packaged-runtime-20261027/`.

The correction removes that obsolete outer wrapper while retaining the bounded
local controller and typed outcome requirement. Require the actual Windows
parser to reject the preserved original and accept all current PowerShell
payloads before ordinary workflow admission. No application source changes.

The fresh Windows parser now rejects the exact preserved original and accepts
all five current private PowerShell payloads. Both corrected instrumented package
archives rehydrate into four fresh roots with all 1,440 file hashes verified.
These are actual preparation results; interactive cases and final cleanup remain
pending.

## D361: initializer resume failure skips packaged application cleanup

Review of the packaged fixture finds that `WindowsSession.close` resumes the
initializer before attempting application cleanup in the same block. A resume
error therefore prevents termination of the already verified owned application.
Three portable controls run against the preserved draft: two fail and one passes.
The failures reproduce skipped application termination and loss of the independent
exit failure; the unknown-owner refusal remains intact. Original source and logs
remain under `.local/windows-packaged-preparation-20261026/`.

Attempt initializer cleanup and exact owned application cleanup independently,
retain all errors and always close the diagnostic stream. Unknown ownership must
still refuse process mutation. The private correction needs portable controls
and actual Windows failure-cleanup evidence before resolution.

The correction is now integrated after verified build-session cleanup. All six
portable cleanup controls pass, including independent termination after resume
failure, preservation of all errors, unknown-owner refusal and failed-termination
reporting. Native packaged failure cleanup remains pending.

## D359: initializer resume draft accepts a changed pause count

Status: Open; private fixture correction passes portable controls, actual Windows
verification remains pending.

The unintegrated packaged fixture accepts any successful `ResumeThread` return.
A zero previous count means its pause was already lost; a count above one leaves
the thread paused after removing its own increment. Neither establishes the
claimed held interval and successful continuation. Two added controls reproduce
both false successes in the first draft. The original source and failing log
remain under `.local/windows-packaged-preparation-20261026/`.

The private correction requires exactly one previous pause on each live thread,
while still closing every retained handle and accepting an independently exited
process during cleanup. All six portable hold/resume controls pass. Actual native
pause, resume, negative controls and the complete packaged lifecycle remain
required. No application source or product acceptance changes from this finding.

## D358: draft Windows app wiring shares the WebView data root

Found 2026-10-26 while reviewing the unintegrated application entry-point draft.
The pinned Tauri 2.12.3 Windows WebView manager defaults browser storage to the
application local-data directory. The first draft also uses that directory as
the database installation root. The supervisor correctly refuses unrelated
contents in a reserved installation, so WebView storage can prevent startup.
This is a source-supported integration candidate; no packaged run has executed.

Preserve the original application and fixture files and their exact hashes under
`.local/windows-packaged-preparation-20261026/app-data-root-first-draft/`. The
private correction selects the `database` child of the Windows application
local-data directory and updates fixture reservation to the same location. Keep
unknown-data refusal, native path/ACL validation and existing macOS locations
unchanged. Actual fresh packaged startup, the original-path rejection, relaunch
and owned cleanup are required before resolution. The integrated worker backend
and its frozen native-validation source are unchanged.

## D357: packaged initializer-hold draft can miss newly created threads

Found 2026-10-26 while preparing the Windows packaged lifecycle fixture outside
the integrated source tree. A single thread snapshot can report a complete hold
without observing a thread created during suspension. The first draft also never
reaches refusal and cleanup checks for such a newly observed thread. Four portable
controls reproduce four failures. Preserve that draft and its diagnostics under
`.local/windows-packaged-preparation-20261026/`.

The working correction repeats complete snapshots within a fixed bound, verifies
each opened thread belongs to the held process, and retains only its own suspend
operations for cleanup. All four portable controls pass, including new-thread
observation, unavailable-thread refusal, foreign-thread refusal and failed-snapshot
cleanup. This is private fixture preparation, not an integrated product change or
actual Windows process evidence. Verify real initializer pause/resume and packaged
lifecycle before claiming the native boundary.

## D345: iOS archive verifier has the same incomplete-list admission pattern

Found 2026-10-26 while tracing D344's cloud-list consumers.
`packages/feasibility/probes/ios/verify-cloud-archive.py` admits cloud command
stdout after checking only the exit code. Its instance/disk cleanup and final
independent lists can therefore accept incomplete empty results with warnings.
This is a source-review candidate supported by D344's actual CLI behavior, not
a newly observed iOS cleanup failure. No archive-verifier host was started.

Keep the completed physical-device evidence at its recorded scope. Before this
verifier runs again, apply the shared complete-list guard, retain both raw
streams, and verify warning/partial-result refusals through this exact caller.
The active Windows continuation does not change this unrelated verifier.

## D338: resumed-child crash fixture cannot remove the PostgreSQL executable

Found in the final native adoption replay on 2026-10-24. Thirteen of fourteen
methods pass; the resumed subcase of
`test_crash_before_persistence_cancels_the_exact_child` errors during fallback
fixture teardown. `shutil.rmtree` receives Windows error 5 while removing the
owned resource generation's `bin/postgres.exe`. The exact child-exit assertion
preceding teardown has completed, but this does not prove that every image
reference is released. Do not assume a live survivor or a harmless timing race.

The suite runs all fourteen methods in 959.072 seconds and fails with one error.
Its final cleanup assertion then reports an owned fallback scope remaining, so a
new scope receipt is never written. The separately collected scope log is
byte-identical to the initial successful run and must not be treated as final
proof. Attempt 5 exits 1 with successful collection. Attempt 6 also exits 1 with
successful collection: its independent audit finds database/probe processes,
accounts, profiles, workspaces and original storage scopes absent, but a fallback
scope remains. All source inputs match at that audit's admission boundary.

Preserve the raw traceback, both failed receipts and the stale-receipt comparison
in `.local/windows-server-adoption-20261024/`. Investigate process/job descendant
and image-handle release, plus positively owned fixture teardown, before fixing
or repeating the focused case. Retain the initial and ordinary-account passes,
all four fault controls and 33 regressions. Do not weaken the exit/absence checks,
force-stop an adopted persistent server, or claim a final replay pass. Complete
cloud cleanup is independent of native fixture cleanup. D336 remains separate.
The controller subsequently exits -2 after guarded cleanup; independent VM,
disk, firewall, subnet and network absence is confirmed. A follow-up read-only
scope query fails after cleanup starts, so no additional live snapshot is claimed.

Investigation continuation, 2026-10-25: the original-timing and instrumented
focused replay passes eight exact child exits with ten absent fixture scopes.
A separate observation-only job study passes four more resumed crashes,
alternating immediate startup and authenticated readiness. Every observer job
is already empty after the exact child exit; all four scopes are absent. No
observer termination policy is installed. Fresh failure receipts and scoped
ownership/permission/process diagnostics are implemented. These passing cases
do not reproduce or explain the original deletion failure, so D338 remains open.
The ordinary-account replay passes all fifteen methods and verifies fixture,
account/profile/workspace/desktop absence. A separate deliberate image-mapping
control produces Windows error 5 without starting a server: the ordinary file
handle is already closed and the scoped process query is empty. Fresh failure
diagnostics record the verified marker and non-readonly file permissions;
releasing the exact injected mapping permits owned cleanup. This verifies the
diagnostic path and shows that an empty process query cannot exclude mapped
image references. It does not identify the original reference or prove original
causality. No generic teardown retry or broader termination is introduced.
The final fifteen-method replay also passes, with twenty-two original/fallback
scopes absent and a clean independent native audit. Its only cleanup-failure
entry is byte-identical to the deliberate mapping control. These new passing
results do not convert the 2026-10-24 failure into a pass or resolve its cause.
See the [recovery evidence](../plans/migration/evidence/03.3-windows-adoption-recovery.md).

Further investigation, 2026-10-25: file-user observations now supplement the
image-path process query. Both original and corrected diagnostic replays identify
the known ordinary-file and mapped-image holder, including under an ordinary
account. Incomplete API results remain unavailable and even an empty successful
list never proves reference absence. The historical crash method passes ten
repetitions and the instrumented method passes two: all 24 exact child exits and
original/fallback scope absence checks pass. The crash study adds no cleanup
failure to the deliberate control's raw log. This does not reproduce the original
failure or identify its cause. D341 separately corrects the new mapping control's
unexpected-failure cleanup path. Full adoption remains pending. See
[the new evidence](../plans/migration/evidence/03.3-windows-deletion-observation.md).

Further verification, 2026-10-26: the corrected full adoption task passes all
fifteen methods in 1,051.059 seconds, including the historical crash scenario,
with exact expected/executed counts and no skips or expected failures. All
22 original and 22 fallback scopes are absent. Its raw failure log adds nothing
to the deliberate diagnostic mapping entry. Ordinary-account diagnostics,
independent native absence, reviewed completion and fresh complete cloud absence
queries also pass. This does not establish the historical cause or resolve D338.
See the [guarded replay](../plans/migration/evidence/03.3-windows-adoption-guarded.md).

## D286: pinned Windows initialization refuses long executable and data paths

Found 2026-10-24 during preparation for Windows supervisor composition. The
pinned PostgreSQL 17.11 `get_restricted_token` routine copies its command line
and calls `CreateProcessAsUser` with a null application-name argument when it
relaunches `initdb` under a restricted token. Microsoft's
[process-creation contract](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessasusera)
limits command-line module discovery to `MAX_PATH` in that mode. The
[pinned implementation](https://ftp.postgresql.org/pub/source/v17.11/postgresql-17.11.tar.bz2)
therefore retains a potential executable-path limit even when the initial native
launcher supplies its image explicitly.

This is a source-based candidate, not an observed PostgreSQL execution failure.
The verified process-owner long-path test uses a synthetic executable; it does
not exercise PostgreSQL's restricted self-relaunch. Existing Unicode tool/data
proofs remain valid within their measured paths. Require actual long executable
and data-path observations during supervisor/packaged verification before making
a broader compatibility claim. Do not change the pinned resource or advertised
support floor, weaken path tests or treat a shorter fixture as equivalent.
Any necessary redistribution change remains subject to D272 and developer
control. This does not block the active authenticated transport work.

Actual measurements, 2026-10-24: after correcting D301's parent-ownership setup,
all three long-resource/data combinations start the exactly owned restricted
initialization process and then fail. A reversible private output-capture control
shows companion-program lookup failure for long resource paths. With short
resources and long data, initialization reports permission denial while trying
to create an extended drive-prefix fragment. Every process is signaled, the test
scope is absent and production source is restored exactly. The current launcher
already avoids the redundant restricted self-relaunch; do not attribute these
observed failures to that original source candidate without further evidence.

The phase plan's approved verified owner-only ASCII fallback is now required
before Windows supervisor/packaged long-path acceptance. Preserve the pinned
bundle and compiled anchor, native ownership checks and existing data. Do not
relocate existing data without a fresh verified backup or claim these measured
refusals as compatibility passes. The password-delivery boundary can be verified
separately while complete phase 03.3 acceptance remains pending.

The production resource-preparation continuation now verifies copying from a long
Unicode source into a private short generation, full initialization/authentication/
shutdown and ordinary-account execution. D286 remains open for safe original/
fallback installation selection, persistent supervisor composition and packaged
long-path acceptance. No existing data has been relocated.

The later native location and created-server continuations verify original/fallback
selection, resource retention, persistent creation and supported shutdown at both
locations. D286 still requires authenticated supervisor composition and packaged
long-path acceptance. This narrows completed work without closing those obligations.

## D272: Windows production dependencies lack verified redistribution inputs

Found 2026-10-23 while resuming 03.2 production resource preparation. The pinned
Windows archive has libiconv 1.15 and gettext 0.19.8 version resources, while the
vendor source catalog lists older versions. Exact corresponding source, patches
and build instructions are not established for the selected DLLs, including
the precise source/license mapping of `libwinpthread-1.dll`. Static import
inspection also confirms required Visual C++ runtime DLLs outside the selected
payload; the production installation/distribution route remains unverified.

This formalizes the unresolved supply-chain finding from the earlier 03.2
evidence. Preserving notices, observing successful feasibility execution or
using a build host with runtimes installed cannot close it. See the
[fresh measurements and proposed source-build route](../plans/migration/evidence/03.2-windows-resource-preflight.md).
Production redistribution readiness remains pending. Internal preparation and
validation continue with the approved archive; D274 corrects the unnecessary
request to decide a new route before that work. No locked choice, source pin,
support floor or acceptance gate has changed. Next ID: D302.

## D258: an Intel debug WebDriver call times out after successful slow bootstrap

Found 2026-10-21 in the expanded packaged matrix. The x64 debug run passes
the actual shared adapter's delayed initialization, cancellation, native admission
and same-identity retry. Its next raw bootstrap WebDriver request receives no
HTTP response within seventy seconds. The full lifecycle scenario fails;
cleanup verifies both keychain entries and all owned application/socket scopes
absent. The corresponding ARM debug/release and x64 release scenarios pass.

The initial failed request has no callback-stage observation, so it does not
establish whether native completion or test-driver delivery stalled. No product
timeout is increased and no failed step is retried automatically. A diagnostic
continuation marks only bounded callback stages on the synthetic document and
attempts separate driver/DOM observations before cleanup. Retain the failed
attempt even if a subsequent full replay passes. D247's older uncertainty is
separate; an identical cause has not been established.

The final diagnostic-source replay passes all four current packaged lifecycles
and ordinary production packages without changing timeouts or retrying failed
steps. D258 remains open as historical uncertainty. Its failed attempt and
verified cleanup are preserved in the [lifetime evidence](../plans/migration/evidence/03.3-bootstrap-lifetime.md).

## D254: a browser verification run overlaps replacement of served build output

Found 2026-10-20 during final shared UI verification. The fifth final browser
attempt passes nineteen cases but finds a blank page before the safe-area
settings assertion. A separately started type-check command rebuilds the same
served bundle during that run. The retained error context contains no page
content and no failed-request diagnostics; the exact failed request is not
established. Do not treat this overlapping run as valid final evidence or infer
an application regression from it.

After the build completes, the serialized current-source browser run passes all
twenty cases with unchanged assertions. Keep builds that replace served output
sequential with browser verification. The concurrent attempt and sparse failure
context remain in private `ui-browser-final-5*` logs; the exact historical blank
page cause remains uncertain. The passing final run is `ui-browser-final-6.log`.

## D247: first release WebDriver readiness request returns an unexplained error

Found 2026-10-20 in the first macOS ARM release packaged lifecycle run. Package
integrity checks pass and the reserved app starts, but the first synchronous
WebView readiness script returns HTTP 500. The initial fixture does not retain
the response body, so that result establishes no cause. No bootstrap/database
or keychain creation is reached; guarded cleanup passes. The ARM debug scenario
passes separately and cannot substitute for this failed release result.

Capture bounded private driver diagnostics, reproduce and resolve the actual
failure before claiming release lifecycle coverage. Do not hide it with an
unexplained retry or substitute a debug build.

Follow-up: the diagnostic replay reproduces HTTP 500 with the explicit driver
error `script timeout` during synchronous readiness evaluation. The driver uses
window-global result polling, which is unsuitable for observing a document that
may still navigate. The fixture now uses the established bounded element/text
readiness path, retries only element absence and continues to reject HTTP 500.
Navigation interference is an inference from the driver source, not a captured
browser trace. The corrected actual ARM release scenario passes all lifecycle assertions and
cleanup. The original synchronous-evaluation failure cause remains unproved;
retain this historical uncertainty separately from the passing DOM-readiness
scenario.

## D216: older minimum-runtime fixture repository signing key is expired

Found 2026-10-18 while preparing a fresh Linux production resource test using
the historical minimum-runtime recipe. The official base repository reports a
signing key expiration of 2026-06-19. The fresh attempt is interrupted rather
than accepted as a verified production toolchain. Preserve
`resource-linux-toolchain-build.log`; earlier feasibility results retain their
original scope. Use a maintained build/runtime environment while preserving the
declared glibc ceiling, and verify the actual produced resources there. Do not
disable signature checks or silently raise the supported runtime floor.

Follow-up: a maintained Rocky Linux 9 resource-only environment builds and
executes both ARM and x64 database tools at glibc 2.34 with signed distribution
packages. Both runs pass and their owned containers are independently absent. This does not replace the historical full
UI minimum-runtime fixture; its maintained GUI build/replay remains pending.

Current environment research on 2026-10-28 confirms that Rocky Linux 9 and
Amazon Linux 2023 retain glibc 2.34 but their queried maintained repositories
supply no WebKitGTK 4.1 development provider. The current SUSE 15 SP7 container
supplies WebKitGTK 2.54.1 through signed repository metadata but runs glibc 2.38,
so it also cannot prove the approved floor. All query containers are independently
absent. The upstream WebKitGTK 2.54.2 source archive now has verified published
hash and detached signature; it has not been compiled or executed. Amazon Linux's
ICU 67.1 is below that source's required 70.1, and several default feature
libraries are also absent. A compatible maintained source build remains under
investigation; no signature check, feature requirement or runtime floor changes.
D423 preserves the failed isolated key-import preparation and its correction.

## D189: first managed search proof loses its connection before credential operations

Found 2026-10-18 during the first combined search/personal-secret proof. Project
setup, baseline migration, exact application grants, installed Vault version and
reviewed helper/wrapper source checks pass. The next request raises
`RemoteDisconnected` before logging readiness and before any provider credential
operation. The response establishes no cause. Guarded deletion passes; independent
audit confirms 61 historical targets absent and the original project healthy.
Preserve `search-hosted-first.log` and its frozen 421-input receipt. A new isolated
run may retry those unchanged inputs, but a later pass does not explain this
failure or convert the first attempt into a passing result.

D189 follow-up: the second unchanged-input run stops at the same read-only Vault
privilege query with `TimeoutError`. It also completes guarded cleanup; independent
audit confirms 62 historical targets absent and the original project healthy.
The next run materializes only the small Vault relation/routine catalogs before
calling privilege predicates, preserving the exact role/count assertions and
30-second request bound. A changed query plan is a diagnostic/correction attempt,
not an established root cause. Both original failures remain unexplained. The third run passes the unchanged
role/count assertions, complete secret regression and all seven search families;
independent audit confirms all 63 historical targets absent and the original
project healthy. That success does not establish the original cause.

## D186: initial history document omits retained amount, date and status terms

Found 2026-10-18 during read-only reference review after the first 62-case search
and catalog run passes. The new trigger includes authoritative labels and
snapshots but omits the retained amount representations, date-only fields and
status text. Earlier passing checks cover only the narrower document. Add exact
minor/major-unit tokens using the authoritative currency precision, date-only
terms and English/Spanish status labels. Do not index timezone-dependent action
timestamps or accept client-derived financial search text. Preserve the first
focused result; currency-precision, snapshot and date/status regression evidence
is required. Localized date-query/display integration remains a phase 06 consumer.

D186 follow-up: exact canonical amount/date/status terms now pass the expanded
68-case focused run, actual managed execution and the 611-case database gate.
Complete localized date/currency query forms remain required in phase 06; this
entry stays open for that consumer scope.

## D175: disposable signup-configuration readback returns HTTP 403

Found 2026-10-18 during the first Vault logging capability proof. Disposable
creation, health and guarded signup-disable PATCH succeed, but the immediate
configuration GET returns HTTP 403. The setup assertion stops before baseline
migration, logging configuration or any secret operation. The response status
does not establish a cause; no permission or transient-error explanation is
claimed.

Guarded deletion succeeds, and independent audit at 03:39:12 UTC confirms all
42 historical targets absent and the original project healthy. Preserve
`vault-logging-first.log`, its original controller/hash and the audit. The next
isolated attempt retains the setup assertion and adds the exact safe assertion
reason to failure evidence. A later pass alone will not establish this failure's
cause; keep it distinct from product secret-boundary results.

## D157: WASM package embeds an engine behind current security fixes

Found 2026-10-18 during the new decoder dependency review. The registry's latest
`@imagemagick/magick-wasm` 0.0.44 embeds ImageMagick 7.1.2-32 Q8 wasm32. Upstream
7.1.2-33/34 fixes additional issues, including the high-severity
[compressed-image advisory GHSA-pwpf-8799-94cj](https://imagemagick.org/changelog/),
plus UHDR, MNG/TIFF and other decoder/operation issues. The npm audit does not
report these embedded C/C++ advisories; its D098-only result is not a clean
runtime-security assessment. Dated upstream advisory metadata is retained in
`.local/database-baseline/files-decoder-advisories.json`.

The current validator accepts only raw PNG/JPEG/WebP envelopes and forces the
matching coder. Its policy disables other coders, external delegates, paths,
filters and writes; it exposes only copied input bytes and validated metadata,
not transformed pixels. No unreachability proof for every upstream issue or
patched-engine claim is made. Current hosted work uses owned synthetic data.
Keep this dependency finding open, verify the supported decoder update or a
concrete reachability assessment before exposing production image workflows,
and retain it at phases 08/10/11/14 release review. Do not suppress the audit or
relax the restricted input policy.

## D152: money utility documentation retains the pre-D142 aggregate rule

Found 2026-10-17 during occurrence balance review. The Money and validation
section of `docs/contracts/core-utilities.md` still says `sumMinorUnits` rejects
every unsafe intermediate sum even when later entries cancel it. The current
`packages/core/src/primitives.ts` implementation and resolved D142 instead use
exact BigInt accumulation and check the final total. Running balances still
validate each actual step. This is a documentation discrepancy, not an observed
arithmetic regression. It is outside this occurrence-command increment; no
unrelated correction is included.

## D121: interrupted database test task bypasses fixture cleanup

Found 2026-10-17 during phase 02.1's exploratory combined static/database task. Unused-code analysis failed and task cancellation terminated the database runner before its final cleanup. One network-isolated disposable PostgreSQL container remained. The normal full aggregate already runs database tests after static checks; this finding concerns interruption handling, not persisted product data.

Recovery verified the exact container image, no-network/no-mount/tmpfs configuration, creation time, database run marker and current migration checksums. Guarded removal and independent absence passed. The subsequent complete foundation aggregate ended with no fixture container. General process-interruption cleanup remains unimplemented; keep database scenarios sequential after static gates and inspect disposable-resource absence after interrupted runs. No arbitrary listed container or hosted project was removed.

Recurrence, 2026-10-21: two early startup-progress static/integration attempts
failed and cancelled the stateful feasibility runner before its final cleanup.
The final independent audit found two remaining isolated fixtures despite the
later passing integration/database suites. Exact creation times, pinned image,
run labels, no-network/no-port/no-mount/tmpfs configuration and in-database run
markers positively identified both as those interrupted runs. The existing
`assertDisposableTarget` guard preceded removal; independent absence passed.
No product data or unrelated container was removed. D121 remains open. Keep
stateful integration/database runs sequential after static gates, and retain an
independent cleanup audit after interrupted attempts.

## D106: reference money boundaries do not enforce the new currency contract

Found 2026-10-16 during slice 01.2 read-only schema/utility review. Budget creation/update schemas accept only USD despite the retained currency utilities supporting other precision counts. Several transaction/history shapes accept arbitrary numbers. A synthetic invocation accepts a transaction amount of 0.25 minor units, rejects a JPY budget, and converts a decimal amount to the unsafe integer 9,007,199,254,740,992. The account integer schema correctly rejects that unsafe integer, so no account-schema bypass is claimed. Currency conversion lacks a final safe-integer check; these are boundary results, not proof of persistence through every database path. Preserve the useful conversion responsibilities while implementing currency selection, strict integer bounds, aggregate overflow refusal and exact-decimal input tests in 01.3, 02 and 09. Do not preserve USD-only validation or unsafe acceptance as feature parity.

01.3 progress, 2026-10-17: shared currency/money/transaction schemas, exact text conversion, safe aggregate arithmetic and full-range formatting now reject the recorded unsafe/fractional cases and accept supported non-USD currencies. Seeded tests exercise all 162 runtime-supported currencies with zero/two/three-decimal examples. This resolves the core-boundary portion only. Budget create/update RPCs, database constraints, adapter mappings and import enforcement remain phase 02/09 obligations, so D106 remains open.

02.1 first-checkpoint progress, 2026-10-17: current SQL money domains enforce both safe limits, explicit budget currency accepts JPY/BHD, and the complete 162-code/precision catalog matches the pinned runtime. No financial RPC is exposed. Fractional command-input checks, derived aggregate enforcement, adapter JSON mapping and imports remain required; PostgreSQL assignment casts are not an authorization or input-validation boundary.

02.3 budget-command progress, 2026-10-17: authorized creation/update now accepts
the supported currency catalog, enforces permanent financial currency locking,
and passes real hosted command validation. Account creation and absolute balance adjustment now enforce safe integer
input and exact final checking/savings/grand totals, with local and real hosted
proof. Flow schedule commands now enforce exact nonnegative safe money before
storage and pass the complete local gate plus real hosted flow proof.
Occurrence/receipt writes, adapter mappings and import enforcement remain
pending; D106 stays open.

Manual-transaction continuation: strict amount/date/origin schemas and SQL
create/update/delete now validate exact money, final account/group/occurrence
totals and protected receipt/import links. The 320-case full database gate and
expanded actual hosted posting/update/reversal/transfer proof pass. Occurrence
resolution, receipt/import mutation paths and both adapters still require their
remaining boundary enforcement, so D106 stays open.

## D098: Stylelint dependency includes an unpatched denial-of-service advisory

Found 2026-10-16 during slice 01.1 dependency review. `bun audit` reports high-severity [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm), affecting `braces` through 3.0.3 via Stylelint, globby, fast-glob and micromatch. The official advisory and registry currently offer no patched release. The suggested override to 3.0.3 would still be affected and was removed. No advisory suppression or passing audit is claimed. Current use is development tooling with reviewed repository globs; financial data and runtime user input do not reach this tool. Recheck before dependency updates and phase 14 publication, and retain the required Stylelint baseline pending a compatible fix.

## D100: minimal shared shell exceeds Vite's default chunk warning

Found 2026-10-16 during slice 01.1 builds. The shared Ionic/React entry produces about 1,328 kB of JavaScript before compression (about 296 kB gzip), exceeding Vite's default 500 kB warning. Both runtime builds and actual browser cases pass, but those results establish no acceptable startup budget. The warning is retained unchanged. Review import/loading boundaries with the actual UI foundation in slice 01.4, then measure supported-device startup in phase 14; do not conceal it by raising the warning threshold.

## D093: SimpleFIN production endpoints and version documentation disagree with public probes

Found 2026-10-16 during slice 00.5. The production protocol-info and developer-guide endpoints return HTTP 302 to the beta site's root with the public probe's user agent; an independent default-user-agent request returns 403. The redirect is refused before any credential-bearing request. An explicitly selected official beta demo returns HTTP 200 for info, claim and accounts, but advertises only `1.0` and returns legacy errors/organization data without version 2 connections or structured errors, despite the official version 2 draft and beta-guide examples. The first probe tried to decode the redirect HTML as JSON and failed; corrected diagnostics record status before parsing. No production or version 2 success is established. Keep version negotiation, separate wire schemas, strict destination/redirect handling and an honest unavailable state. Recheck service behavior before real phase 09 bank integration; do not silently route users to the beta service. See [00.5 evidence](../plans/migration/evidence/00.5-external-capabilities.md).

## D091: existing local commit metadata requires publication privacy review

Found 2026-10-16 during final slice 00.4 privacy review. Earlier local commits use author/committer metadata containing a developer-identifying account label and retired-product email domain. No values are reproduced here. The same configured identity would affect new commits unless explicitly overridden. New commits must use a project-neutral identity under the repository privacy contract. Existing history remains untouched because history rewriting is prohibited. Resolve historical publication treatment with the developer before the phase 14 source-publication gate; no remote or publication exists, and this does not require interrupting authorized local implementation.

A 2026-10-30 resumption also confirms non-neutral author and committer metadata
in the recent local documentation commits `11220ac` and `b9c0e19`. No identifying
values are reproduced. Preserve those commits and include them in the existing
publication privacy review. Subsequent commits must explicitly set both neutral
author and committer identities; matching the configured prior identity is not
sufficient verification. No history is rewritten or published.

The 2026-11-06 private-remote preparation reviews all 512 reachable commits and
6,543 historical blobs at the consolidated main revision. Ten commits retain
non-neutral author/committer metadata. No credential or machine-path pattern is
found in that scan; its one attribution-pattern candidate is ordinary verification
prose, not development provenance. These pattern checks are not proof of the
absence of every possible secret. The developer explicitly requests a remote
push; its new repository is private and history remains intact. D091 remains
open for the separate public source-publication gate. No identifying values are
recorded in this evidence.

## D090: Apple pressure setup can permit a complete near-1 GB archive

Found 2026-10-16 during the readiness-enabled physical iPhone pressure replay. The 631.449-second case reaches the strict refusal assertion with Safari reporting `ready`, a Save link and 1,000,244,893 archive bytes. Native release then passes, measuring 2,308,968,448 free bytes before release and 41,406,156,800 afterward, with owned-directory absence. The original reservation receipt is outside the retained final system-log segment, so its exact capacity/allocation values cannot be reconstructed from that segment. Earlier mandatory native allocation assertions completed; their bounds are not exact measurements. The bucket is independently absent. The cause of the later available space is unproved.

The next disposable iPhone setup uses the 192 MiB target already demonstrated on iPad. The same real-block measurements, browser refusal/no Save, empty staging, native release and 128 MiB retry remain required. Refusal failures now include the complete reservation and Safari hierarchy directly in JUnit, and successful final output repeats reservation/release receipts. This changes the test precondition and diagnostic retention, not product limits or browser quota behavior.

The tighter iPhone replay subsequently passes the complete scenario in 504.260 seconds, resolving D087's native delivery/recovery scope. Its initial capacity is 43,915,546,624 bytes, allocation 43,839,897,600 bytes, remaining capacity 200,757,248 bytes and released capacity 44,057,210,880 bytes. The exact final iPad regression still fails refusal in 623.569 seconds: allocation 45,563,236,352 bytes, initial capacity 45,721,821,184, remaining capacity 204,521,472; Safari reports a complete archive. Release observes 26,300,416 bytes before removal and 45,599,662,080 afterward, with owned-directory absence. Both cloud buckets are independently absent. The iPad system log records cache-reclamation activity, but archive integrity under that pressure remains unproved. D090 stays open; the next probe verifies stored archive CRCs before readiness rather than replaying an unchanged assumption.

The final current-source readback package passes the complete pressure scenario on iPhone in 510.110 seconds and iPad in 528.428 seconds, including actual allocation, strict refusal/no Save, zero staging/marker, guarded release and a 128 MiB retry. Both complete archive scenarios also pass independent cloud integrity and cleanup. These are passing current-source feasibility proofs; they do not establish the original failure cause. Retain D090 as historical uncertainty and carry variable storage/reclamation behavior into phase 05 device regression coverage. Do not infer that an initial free-space snapshot guarantees a later refusal or claim that the earlier archive was corrupted.

## D079: a physical iPad replay cannot observe the initial archive controls

Found 2026-10-16 UTC on the first iPad export replay with both effective document-sharing flags verified. Asset enumeration reports four loaded assets and the server starts, but the initial Prepare control does not appear within 30 seconds. The test fails before archive generation. The native log includes accessibility snapshot errors, but the original assertion omits the final Safari hierarchy, so the cause is unresolved. The matrix is terminal and its bucket independently absent.

The next diagnostic records the initial and failure-time Safari hierarchy. Its complete replay passes in 47.015 seconds, including the initial controls, archive import, and cleanup. This verifies the current flow without establishing the original failure cause; retain this historical uncertainty.

## D071: Safari staging-removal assertion fails after a near-1 GB Files import

Found 2026-10-16 UTC on the physical iPhone SE/iOS 26.3. Safari prepares and saves a 1,000,244,893-byte synthetic archive. The native system document picker selects it, and the fixture copies and streams a successful size/signature/SHA-256 readback. The test then returns to Safari and activates Remove saved fixture, but the expected removed status is not observed within ten seconds. The full test fails. Its original diagnostics do not capture the final page state, so the cause is unresolved. Independent ZIP/CRC verification was not completed before the failed run's bucket was removed; the size/hash receipt alone does not prove ZIP integrity. Cleanup of that exact bucket is independently confirmed.

The private replay now records browser cleanup state and safe error metadata and preserves exported synthetic artifacts for independent cloud verification even if the final UI assertion fails. This preserves partial evidence without converting a failed full run into a pass. A later 128 MiB download/import/cleanup diagnostic passes after wrapping long diagnostics and checking that native taps actually reach the DOM. The corrected exact-run near-1 GB iPhone scenario also passes staging removal and observes zero remaining entries with an absent marker; its saved archive independently passes SHA-256, ZIP CRC, and age-header checks. No fallback tap is needed in that passing run. This verifies current cleanup behavior but does not establish the original failure cause, so the historical finding remains open. Apple generation/save-prompt cancellation now passes on both devices, and iPhone low-storage passes. The original cleanup failure cause remains unproven.

## D009: Linux webview dependency includes an unsound iterator

Found 2026-10-14 during the 00.2 native dependency review. The pinned Linux dependency graph includes `glib` 0.18.5 through GTK/WebKitGTK. [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html) identifies unsound `VariantStrIter` operations in this version; the advisory lists 0.20.0 or later as patched. Application reachability and a compatible dependency resolution remain unverified. No warning suppression or platform change was applied. Slice 01.1 confirms the same registry version/checksum in the new desktop lockfile; the finding also applies to that Linux dependency graph.

## D010: Linux macro dependency is unmaintained

Found 2026-10-14 during the 00.2 native dependency review. The GTK/GLib macro chain includes `proc-macro-error` 1.0.4, covered by [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370.html). This is an unmaintained-package warning, not a reported vulnerability. A maintained compatible resolution remains pending; no warning suppression was added. Slice 01.1 confirms the same registry version/checksum in the new desktop lockfile and retains this warning for that graph.

Unavailable devices and service access are tracked separately in migration evidence. Permanent resolved IDs and their original findings are preserved in [resolved defects](defects-resolved.md). The next ID is D287.

## D051: one hosted ownership observation failed without a classified reason

Found 2026-10-15 during the third live 00.3 run. Creation and project health returned successfully, but a ValueError followed the first ownership read before signup configuration. The next ownership read permitted guarded cleanup, and a separate complete organization listing confirmed removal. The original receipt lacks enough diagnostics to establish the cause. Later success does not resolve this unexplained failure. Subsequent guard rejections record only exit status, output hashes, and identity-match booleans; raw responses and identifying values remain private. Attempt 9 reproduced a failure at this boundary with diagnostics: the reference and ID matched, but name and organization did not. Both configuration and immediate cleanup stopped. A separate later read matched all four fields, and guarded cleanup then passed. This establishes a transient inconsistent observation in attempt 9; the original attempt 3 lacked fields to prove an identical cause. Ownership reobservation now has at most three attempts, always requiring the unchanged complete identity guard before any mutation. The shared local scenario deliberately supplies two inconsistent reads and forbids a write until identity is fully reconciled. The final public attempt 10 and local review passed the available scenarios; the sparse original attempt-3 cause remains uncertain and is not erased by that success.

## D038: restrictive temporary-directory ACL needs explicit user-token verification

Found 2026-10-15 UTC while preparing D037's diagnostic. A directory created by Python 3.13's temporary-directory helper caused the restricted initdb process to report permission denied when reading its synthetic password file. The same diagnostic with the native fixture's inherited-directory permission behavior completed initialization and its lifecycle controls. No password value was logged.

This is a permission-boundary finding, not evidence that broader access is acceptable for product data. PostgreSQL's Windows restricted-process code disables administrator and power-user group SIDs. A follow-up inspection found an administrator allow rule but no current-user allow rule in that temporary directory. Replacing only the owned fixture ACL with a protected, inheritable current-user rule allowed restricted initialization, both Unicode queries, shutdown/restart, and full fixture removal. This establishes a usable explicit-user ACL pattern; the production native storage implementation and enforcement remain pending. Do not substitute inherited test-fixture permissions for the product's user-isolation requirements.

## D039: Windows window-close request does not complete application shutdown

Found 2026-10-15 UTC after the Windows pipe-lifetime correction. The packaged scenario initialized the database, created a driver session, selected the synthetic file, and completed its SQL write. It then reached the native-quit deadline without an application exit. The safe app log contains no shutdown-hook stage. The run failed in 33.062 seconds; relaunch is not proven.

The harness previously discarded every close-request error, making a rejected or timed-out driver request indistinguishable from a successfully requested close. It now records the close response's remaining-window count or safe request error in failure diagnostics. The unchanged exit-code, database-stop, relaunch, and fixture-cleanup assertions remain required. A separate guarded Windows main-window close was rejected. Switching the shared scenario to an explicit application Quit action also timed out after successful initialization and SQL write (39.35 seconds). The application log still showed no shutdown-hook stage. Root cause and packaged regression remain pending; no forced termination is counted as graceful exit.

D039 follow-up: the noninteractive exit failure was isolated with bare-window controls and is avoided by the now-verified interactive harness. The final fresh public Quit-action lifecycle passes. Ordinary window-manager close behavior is still unverified and remains an explicit phase 03 native-supervisor check; the Quit action is not represented as that result. D009/D010 dependency findings and D038 production ACL enforcement also remain open in their owning implementation/release scopes.

## D054: project restore did not reach healthy state within the probe deadline

Found 2026-10-15 during hosted attempt 7. Earlier disposable restore runs passed, but this attempt exhausted all 60 healthy-state polls. The original health logger records HTTP status only, so the intermediate project states are unknown. Later runs must preserve recognized lifecycle states and bounded elapsed observations. This failed attempt is not replaced by earlier successes. Attempts 8, 10, and 11 subsequently reached healthy within the unchanged bound; attempt 10 recorded COMING_UP and RESTORING before ACTIVE_HEALTHY after 39 polls (211.942 seconds). Attempt 11 restored after 38 polls (197.157 seconds) and passed the complete scenario. Retain the failed attempt and evaluate production retry/recovery behavior in phase 07; the original intermediate states cannot be reconstructed.

## D429: AppImage assembly modifies integrity-bound database resources

Found 2026-10-28 while assembling an ARM64 AppImage from the verified handover
debug package. The bundler exits zero, but independent manifest verification
finds 39 modified PostgreSQL executables/libraries among 699 resource entries.
The original manifest remains unchanged. File sizes increase, and the pinned
bundler source schedules ELF runtime-path rewriting during dependency deployment.
This artifact fails the resource gate; assembly success is not acceptance.
The original artifact, complete AppDir, inputs, audit and independent container
absence remain in `.local/linux-appimage-arm-bundle-20261028/`.

Preserve the verified resource bytes through packaging and verify the final
mounted image before application lifecycle acceptance. Do not regenerate the
manifest around modified resources, relax compiled trust or skip native audits.
A separate packaging correction may restore the independently verified resource
tree after dependency staging and use the standard image output tool without
reprocessing those files. That approach remains unverified.

## D430: rebundled AppImage lacks updater bundle-type metadata

Found 2026-10-28 during the same source-bound AppImage assembly. The bundler warns
that its bundle-type symbol is absent from the compiled debug executable and
that the updater may be unable to update the package. Preserve the warning in
`.local/linux-appimage-arm-bundle-20261028/bundle.log`. This does not establish an
application lifecycle failure, but updater compatibility is unproven. Inspect
the pinned runtime/CLI and verify corrected release metadata before phase 13
update acceptance. No updater or publication gate is advanced.

## D439: bundled GTK icon metadata contains upstream home-directory paths

Found 2026-10-29 after the corrected AppImage metadata verifier passes all
1,262 staged/extracted entries: 1,061 regular files, 33 contained links and 168
directories. The following complete artifact privacy audit rejects six path
occurrences in the bundled GTK library. The production AppImage step fails after
78.531 seconds; the preceding debug DEB passes in 142.190 seconds. Release modes
do not execute. Source binding, readback-verified archival collection and
independent container absence pass. Preserve
`.local/linux-production-packages-arm-metadata-20261029/` as failed evidence.

Bounded byte inspection identifies six embedded SVG export-filename metadata
attributes, rather than a path from this repository's build. The source component
is the distribution's GTK 3.24.33-1ubuntu2.2. These are upstream home-directory
paths and remain excluded from tracked evidence. A first diagnostic selected an
unbounded context; its original bytes are retained in a readback-verified compressed
archive, and the corrected bounded review records only portable context.

Do not relax artifact privacy, ignore the library or strip rendering data.
Prepare the same maintained distribution source with only the SVG export-path
metadata removed before resource compilation; verify the exact source/build,
resulting library and actual packaged GUI behavior. No correction or AppImage
production pass is established yet. Existing D429/D430 and minimum GUI D216
obligations remain separate.

D439 preparation update: signed distribution source acquisition and all three
archive digests verify. The first preparation's broad SVG traversal refuses an
unrelated demo asset before compilation; its failed build is retained. The fresh
preparation binds exactly six packaged source icons by digest. All six PNG renders
are identical, and parsed XML differs only by the removed export metadata.
Compilation is active in `.local/linux-gtk-privacy-build-arm-scoped-20261029/`;
no rebuilt-library or new package result is yet claimed.

D439 component update: the separate full source build completes in 337.094
seconds. Independent review verifies version 3.24.33, all 4,574 exports, all
23 direct dependencies, 423 embedded resources, six source-bound icons and the
unchanged privacy audit. The ordinary-account runtime image preserves its base
layers. Production package and actual GUI proof remain required. Evidence is in
`.local/linux-gtk-library-review-arm-20261029/` and
`.local/linux-gtk-runtime-arm-20261029/`.

D439 actual ARM64 debug update: the production image and actual mounted-resource
review pass. A separate unchanged compiled application, with only that verified
GTK library replaced, passes four actual mounted GUI launches and ordinary/forced
detach recovery in 36.967 seconds. All 1,261 unrelated entries and 699 database
resources match; full privacy and complete cleanup pass. Evidence is in
`.local/linux-clean-gtk-appimage-owned-tools-arm-20261029/`. Release/x64 production
verification remains required; no artifact-privacy exception is introduced.

## D730 — Large-count diagnostic controller stalls before its final receipt

The private scale run records a complete 4,299,388,344-byte archive pass, then
writes all 65,536 entries and obtains complete independent unzip success output.
Its controller remains CPU-bound before recording the final result, with sampled
physical footprint about 1.9 GB. Preserve `.local/portable-zip-scale.log`, the
ignored sample and the original script; do not call the interrupted controller a
pass or infer its root cause from the sample. It is terminated after ownership
verification. The owned synthetic count archive remains for fresh bounded
structural inspection and independent CRC validation under a timed controller.
Whole-directory library reading is diagnostic-only and stays out of the planned
production range reader. No archive or recovery acceptance advances from this run.

D730 follow-up: a fresh timed controller independently validates all 65,536 exact
names, contiguous local/central ranges, headers and descriptors, then obtains a
fresh successful CRC check of every entry. The complete check takes 1,318.799 ms
and removes its owned fixture. Original controller absence is confirmed; the
interrupted run and uncertain cause remain recorded.

## D772 — Repeated WebKit saved-file recovery stalls in a fresh worker

The third bounded D771 diagnostic graph saves and independently checks the small
ZIP, then a fresh recovery Worker reaches its forty-five-second fixture deadline.
Twelve preceding executions pass; twenty-seven do not run after the first failure.
Preserve `.local/archive-delivery-webkit-diagnostic-third.log`. Determine whether
this is fixture ownership, native selected-file IO, or recovery execution before
claiming stable saved-file recovery. Do not silently extend deadlines.

D772 staging follow-up: the production selected-file path now uses abortable native
FileReader ranges, complete owned readback and immutable source leases. Saved-file
fixtures use it in both engines and preserve explicit staging, copying, verifying,
scan, key, manifest and complete-recovery progress stages. Current full delivery
controls pass; the original timeout's precise cause remains unknown. Keep this
finding open while completing indexed authenticated recovery; do not infer a
root-cause resolution from replacing the raw File reader.

## D795 — Two cryptographic integration setup hooks exceed their existing deadline

The first portable row-validation package graph passes eleven of twelve tasks in
41.368 seconds, with 546 integrations passing and 28 skipped because two suites
time out during `createPortableCryptoFixture`. Both setup hooks reach the existing
ten-second limit. No production runtime or fixture changed in this increment.
Preserve the failed run and rerun the unchanged graph with no overlapping database
or coverage work. Do not increase deadlines, skip cases or infer a cause without
evidence. Original log: `.local/portable-row-validation-packages.log`.

D795 follow-up: the unchanged second package graph passes all 574 integrations
across 57 files and all twelve graph tasks in 33.033 seconds (ten cached). Existing
deadlines and all assertions remain intact. The original timeout cause is not
established; retain this finding open rather than treating a rerun as a fix.

## D796 — Final cleanup audit finds three historical browser test profiles

The row-validation checkpoint's final cleanup assertion finds three abandoned
archive-storage fixture profiles in a second system temporary directory. No
browser or test process remains. All three are owned by the current account and
contain the expected synthetic browser-profile structure. The first removal guard
refuses its own controller command because that command contains the target names;
no directories are removed. The corrected guard excludes only its own process
ancestry and verifies no other process uses a target, then removes only those exact
directories. Subsequent checks cover both temporary roots. The earlier profile
lifecycle cause remains unestablished; this increment changes no browser fixture
or production storage code. Do not infer that removal fixes the underlying
retention mechanism.

## D1684 — WebKit Home retry disappears before a session-refusal click settles

The combined settings/Home/onboarding graph has 71 passes and one WebKit timeout
in `Home session refusal retires cached budgets and private summaries`. Its five
error cards initially render; after the synthetic Auth session is removed, the
retry click waits for stability and then finds its target detached. The click
spans about 41.5 seconds before the unchanged 45-second test deadline; the final
screenshots are blank. The runtime cause is unconfirmed. Preserve the complete
`browser-regression.log`, trace and screenshots under `.local/device-settings/`.
Repeat the exact case in isolation with unchanged runtime, assertions and bounds;
do not force a click or treat a passing repeat as a causal fix. All twelve new
reset browser cases pass in that combined graph.

D1684 follow-up: the exact WebKit case passes twice in isolation in 11.7 seconds,
with unchanged runtime, assertions and deadlines. The original cause remains
unconfirmed; retain the finding open. Evidence: `browser-home-isolated.log` and
`second-verification.json` under `.local/device-settings/`.

## D1773: WebKit header drag target lacks geometry during reload

Found 2026-11-15 during budget sharing regression verification; cause unconfirmed.

After all12 sharing journeys and17 static tasks pass, the repeated unchanged grid/toolbar suite passes17 cases but WebKit native header dragging stops because one measured target has no bounding box immediately after reload. The trace resolves both header locators as visible and the failure capture still shows Updating budgets. The same case passed the prior full run, and no link to the sharing change is established. Preserve the original trace and run unchanged isolated repetitions plus the complete regression suite; do not infer a runtime fix from nonreproduction.

At that original failure, the fixture, deadlines and runtime were unchanged. Original evidence remains in `.local/budget-sharing-ui/budget-browser-regression-reviewed-results/`. Three unchanged isolated WebKit repetitions reproduce the same failure once, with two passes. After the bounded grid-readiness correction described below, three isolated repetitions and all eighteen regression cases pass. The original application cause remains unconfirmed; no runtime fix is claimed.

Follow-up for D1773: Three unchanged isolated repetitions produce two passes and one identical failure. The fixture now waits for the loaded Personal group and both measured drag targets before its original mouse action. All width, ordering, reload and deadline assertions remain unchanged. This strengthens readiness for the modified grid; the underlying transient application/engine cause remains unconfirmed. Corrected verification passes all three isolated repetitions and all eighteen budget grid/toolbar cases. The original trace and failure remain retained.
