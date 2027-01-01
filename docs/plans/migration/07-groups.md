# Phase 07: Sharing, group provisioning, and administration

## Current handoff (2026-11-29)

Phase 07 continues on its dedicated branch `feature/phase-07-groups`, started from `main` at
`59249190`. This is not Phase 07 completion. `bun run test:unit` passes all **5,886 units/365 files**.
No successful full `bun run verify` result is recorded: the latest attempt (2026-11-25) was stopped
in its browser stage (D2056); of its failing cases, history and accounts also fail on `main` and
planner and occurrences did not reproduce (D2056, D2060). Rerun that gate before release or completion claims.

**Phase 07.2 and Phase 07 remain active.** Ordinary browser owner sign-in, guided recovery, typed
remediation for refused initial migrations, the release-owned build record, the release ledger,
the upgrade lease, upgrade function staging and the offline function switch measurement are implemented; the local unit and integration suites pass, and the PostgreSQL suite passes except
`native-baseline` (no `cargo` here) and the pre-existing D2061 timeout. D2030 remains open:
Chromium can redeliver a claimed upload after a connection reset. Its exact assertion stays enabled as an expected failure in Chromium.
Next is the hosted run of slice U4 (the function switch measurement, whose offline controller is built), which
needs the local hosted-validation handoff this machine does not have yet. The D2056 history failure is a test-only follow-up. Hosted acceptance, D600/D1833, D2030 and full R1/R33 remain unaccepted.

The [function switch measurement](evidence/07.2-upgrade-function-switch.md) (upgrade slice U4)
builds the opt-in hosted controller `packages/feasibility/probes/hosted-function-switch.py` and its
offline checks. It asks ten questions of the Management API (S1 to S10): whether bundle-only uploads
stay inert, whether the bulk switch lists and serves all ten functions together, whether a refused
switch is all or nothing, whether resending it is harmless, and what a stale writer's late upload or
switch and two concurrent switches do. It records each outcome with the design consequence named in
advance and never asserts one. **No hosted call has been made**: the run waits for the local
hosted-validation handoff, which must say how to retrieve a scoped Management API token for one
free-plan organization, a seed project there, and confirmation of room for one more project.
**25 offline controls** and **4 rehearsal cases** pass, and all 35 planted defects are detected.
**`bun run verify` was not run and is not passing.** Inventory **2,495**; versions **0.0.161 / 0205
/ 0188**. D2056-D2059, D2062, D2066-D2068, D2071, D2075, D2080, D2081, D2093, D2095 and D2096 are open, D2060, D2061, D2069, D2070, D2074, D2077-D2079, D2082-D2092, D2094, D2072, D2065, D1856, D2073 and D2076 are resolved; next unused D2097. **07.2 and Phase 07
remain active**; next is U4's hosted run once the handoff exists, then 13.1.

The [upgrade function stage](evidence/07.2-upgrade-function-stage.md) (upgrade slice U3) adds
hosted migration `0205`, a private `eb_private.upgrade_function_stage` holding one record per
upgrade lease term that no client role can use. A record changes only while its own term holds the
lease and is live; the guard locks the lease row while it checks, so even a writer that skips the
fence holds a takeover until it commits, and an earlier term's record is frozen. An upgrade intent
names the claimed origin, the term, the release it replaces and this build, never the holder, and
staging starts only when the published functions equal its baseline exactly. Each write runs after
the upgrade's migrations, under the migration lock and the fence, and rechecks the origin, the
installation, the full history and the ledger's last release before a compare-and-swap. Initial
setup's requests are byte for byte unchanged and its creation record is untouched; the browser
store refuses upgrade records, and the per-term journal is 13.1's. Nothing calls it yet. All
**5,886 units/365 files**, **401 pure sources at four-metric 100%**, 4,542 of 4,544 platform cases
(two load timeouts outside this slice, which pass alone) and 5,442 PostgreSQL cases pass; `native-baseline` needs `cargo` and `data-adapter`
still times out (D2061). All 49 planted defects are detected. **`bun run verify` was not run for
this slice and is not passing.** Inventory **2,482**; versions **0.0.153 / 0205 / 0188**, backup
content 3 unchanged. D2056-D2062, D2065 and D2066 are open; next unused D2067. **07.2 and Phase 07 remain
active**; U4, the hosted measurement of the function switch, is next and needs the local
hosted-validation handoff.

The [upgrade lock](evidence/07.2-upgrade-lock.md) (upgrade slice U2) adds hosted migration `0204`,
a one-row `eb_private.upgrade_lease` no client role can use. Acquire starts a ten-minute term with
the next epoch on a free or expired lease, replays the same holder's live term, and reports another
holder's as busy; renew extends only the caller's live term, and release empties it. Upgrade
database steps call a fence that requires the migration lock and the caller's live term and holds
the row until the step commits, so a takeover waits behind it and any later step of an old term
fails. A read-only status read reports free, held, expired or unavailable. Nothing calls it yet;
13.1's upgrade will. All **5,877 units/363 files**, **400 pure sources at four-metric 100%**,
**4,540 platform cases/252 files** and 5,434 PostgreSQL cases pass; `native-baseline` needs `cargo`
and `data-adapter` still times out (D2061). All 32 planted defects are detected. **`bun run verify`
was not run for this slice and is not passing.** Inventory **2,476**; versions **0.0.153 / 0204 /
0188**, backup content 3 unchanged. D2056-D2063 and D2065 are open; next unused D2066. **07.2 and
Phase 07 remain active**; U3, function staging keyed to an upgrade, is next.

CI now passes the desktop build on every platform after D1935. The macOS and Ubuntu jobs pass.
Windows passes the build, the ownership check and the resource staging case, then stops at the
storage cases that refuse Windows by design (D2065); by developer decision that job stays red until
the Windows storage implementation exists. From `0e152295` it passes in both CI runs. The local gate passes its build and passes the component stage since
D2063's fix. With the job limit at 120 minutes for measurement (D2066) it reaches the browser
stage, where suites running together fail on timeouts (D2067). Run one at a time, Chromium passes
archive delivery and WebKit on the Linux runner still fails it; all three suites now run to the end.
The large-archive failure reproduces in Linux WebKit in a container (D2067): that browser rejects
X25519 keys starting with a zero byte, so about one age encryption in 256 fails (D2069). A reviewed
patch to age-encryption now hands those keys to its JavaScript X25519, and Linux WebKit passes both
archive suites in the container; the large recovery Worker case then fails 3 of 10 repeats on its
cleanup check (D2070). CI now runs the gate as parallel stage jobs with one
`local-gate` result and drift, build, coverage and single-command safeguards (D2066); not yet run
in CI. One component
case failed fast once with the runner to itself and does not reproduce locally (D2068). D2058 records each layer;
D2064 is resolved.

The [D1935 fix](evidence/07.2-d1935-desktop-config.md) lets the desktop build load the shared
website configuration: Node loaded it natively through the workspace package and could not resolve
its `.js` import specifiers, so they now name their `.ts` files. The desktop build and
`check:hygiene-artifacts` pass, the website's build output is byte-identical, and all four planted
reverts are detected. D1935 is resolved; D2058 stays open until a CI run on the fix shows what fails
next. **`bun run verify` was not run and is not passing.** Versions unchanged.

The [release ledger](evidence/07.2-release-ledger.md) (upgrade slice U1) adds hosted migration
`0203`, an append-only `eb_private.release_ledger` no client role can use, and a final initializer
step that records this build's first row under the migration lock, bound to the claimed original
and the full history, with exact replay on resume. A read-only reader classifies a group as
`current`, `older`, `newer`, `unknown` with a reason, or `uninitialized`; a group without the table
is inferred to run its creation build, and one with the table but no row is incomplete setup.
`older` and `newer` order migration histories only; nothing calls the reader yet. All **5,872
units/362 files**, **398 pure sources at four-metric 100%**, **4,540 platform cases/252 files** and
5,429 PostgreSQL cases pass; `native-baseline` needs `cargo` and `data-adapter` times out on the
base commit too (D2061). All 37 planted defects are detected. **`bun run verify` was not run for
this slice and is not passing.** Inventory **2,470**; versions **0.0.153 / 0203 / 0188**, backup
content 3 unchanged. D2056-D2061 are open; next unused D2062. **07.2 and Phase 07 remain active**;
U2, the durable upgrade lock, is next.

The [upgrade scope](evidence/07.2-provisioning-upgrade-scope.md) was rewritten against the
product contract and Phase 13. It keeps 07.2 to its own requirements: a release ledger (U1), a
durable upgrade lock (U2), function staging keyed to an upgrade (U3) and a hosted measurement of
the switch's atomicity (U4, needs credentials). The upgrade itself, its backup, write freeze,
compatibility window and waiting screen belong to Phase 13.1, and the facts traced for it are
recorded there. The earlier four questions are withdrawn; three the plans leave open are recorded
for 13.1: the backup a group upgrade requires under L32, whether the web track upgrades without the
desktop (L47 against the track and D600), and the declared support window. An independent review's
findings are folded in. Nothing is built. **`bun run verify` was not run and is not passing.**

The [D2056 attribution](evidence/07.2-d2056-attribution.md) ran the four cases D2056 names on
untouched `main` and on this branch, under `TZ=UTC` and local time, in Chromium at load 6 to 12. The one grid failure that reproduced, `history.spec.ts:338`, fails once in four runs on each tree,
so this branch is not needed to cause it; the planner and occurrences cases pass 16 of 16 and their
original failures remain unattributed. `accounts.spec.ts:413` fails in every run on both trees from
a probable locator ambiguity, split out as D2060. No source, test or deadline changed. No WebKit
run, and the full browser stage was not rerun. **`bun run verify` was not run for this slice and is not
passing.** D2056-D2060 are open; next unused D2061. **07.2 and Phase 07 remain active** for upgrades
between releases and managed acceptance.

The [release packaging](evidence/07.2-provisioning-release-packaging.md) gives the initializer a
release-owned build record. `createProvisioningRelease` verifies every migration and function
source and the seal of the runtime fingerprint, and derives the build ID from the content, including
each function's deploy settings; `requireProvisioningRelease` loads a stored record only when it
rebuilds to the same one. The platform's Edge build now writes and verifies
`provisioning-release.json`. A load proves consistency, not origin; which client ships the file
waits on D600, and creation's use of the ID belongs to 07.3. All **5,837 units/360 files**, **395
pure sources at four-metric 100%** and **4,538 platform cases/252 files** pass, with three
load-related timeouts that pass alone (D1914, D1971, D2059); 26 of 28 planted defects are detected.
**`bun run verify` was not run for this slice and is not passing.** Inventory **2,461**; versions
**0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2056-D2059 are open; next unused D2060.
**07.2 and Phase 07 remain active** for upgrades between releases and managed acceptance.

The [migration remediation](evidence/07.2-provisioning-migration-remediation.md) adds a read-only
diagnosis a guided screen calls after initialization refuses: `diagnoseMigrations` observes again
what the initial migration's guards check, through one fixed read-only probe, and a pure function
names one cause and one step (`continue`, `retry`, `update-app`, `choose-another-project`,
`unavailable`). No step deletes or repairs a project, and the refused reply is still never read.
The guard and the probe share one table selection, and both root transactions are byte-identical.
Row security that may hide rows from the service's read-only role is reported as `hidden-data`,
not as a retry. All **5,804 units/359 files**, **394 pure sources at four-metric 100%**, **4,537
platform cases/252 files** and **46 PostgreSQL cases** in the five migration suites pass; 37 of 40
planted defects are detected. **`bun run verify` was not run for this slice and is not passing.**
Inventory **2,458**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2056-D2058 are
open; next unused D2059. **07.2 and Phase 07 remain active** for release packaging and managed
acceptance.

The [guided owner recovery](evidence/07.2-provisioning-owner-recovery.md) now repeats the owner
verification after a reload or return: `verifyProvisionedOwner` uses the Auth session already
present, starts a new session-wide bootstrap generation and never reads a stored outcome. A pure
step mapping keeps sign-in, retry, mismatch and removed access apart, and an owner whose email
changed completes after ordinary sign-in. A read the server refuses is no longer reported as
removed access. All **5,748 units/358 files**, **393 pure sources at four-metric 100%** and
**4,516 platform cases/252 files** pass. **`bun run verify` was not run for
this slice and is not passing**: no browser stage has run since the stopped attempt recorded below,
and D2056 is still unattributed. Inventory **2,455** (no source file added); versions **0.0.153 / 0202 / 0188**, backup
content 3 unchanged. D2056-D2058 are open; next unused D2059. **07.2 and Phase 07 remain active**
for release packaging, SQL-refusal remediation and managed acceptance. D2030 remains enabled and
failing.

The [browser owner sign-in](evidence/07.2-provisioning-owner-sign-in.md) now consumes the public
handoff: ordinary sign-in through the selected connection, a new session-wide bootstrap generation
started after that sign-in returns, and verified current instance, user and administrator access.
Stale selection, sign-out, concurrent-operation and cleanup results are refused. All **5,744 units/358 files**,
**393 pure sources at four-metric 100%** and **4,476 platform cases/252 files** pass.
**`bun run verify` is not passing and was not completed**: the browser stage was stopped with 186
Chromium failures that are not yet attributed (D2056), the desktop build fails (D1935) and no Rust
toolchain was available. Archive delivery, database, end-to-end and smoke stages were not measured.
Inventory **2,455**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2056-D2058 are
open; next unused D2059. **07.2 and Phase 07 remain active** for guided recovery, release packaging,
SQL-refusal remediation and managed acceptance. D2030 remains enabled and failing.

The [deliberate owner composition](evidence/07.2-provisioning-owner-setup.md) now connects verified
initialization to exact owner provisioning or explicit archived-attempt completion, ending at a public
sign-in-required handoff. All **5,743 units/358 files**, **393 pure sources at four-metric 100%**,
**4,413 platform cases/250 files**, fourteen uncached static/build tasks, ten-service Edge build,
twenty mutation smoke journeys and **71 artifacts** pass. Byte-identical artifacts retain the prior
**31 actual runtime scenarios**. Inventory **2,452**; versions **0.0.153 / 0202 / 0188**, backup
content 3 unchanged. D2053-D2055 resolve with originals retained. **07.2 and Phase 07 remain active**
for ordinary browser sign-in/fresh bootstrap, guided recovery and managed acceptance. D2030 remains
enabled and failing. Continue website/PWA work and report phase starts/completions.

The [existing-project initializer](evidence/07.2-provisioning-initializer.md) now composes original
claim, migration, function staging/publication, settings, Vault and runtime checks with bounded owned
resumption. **36 initializer controls** pass; the full **4,386-case platform graph/249 files** plus
two added focused controls verifies **4,388 current cases**. Fourteen uncached static/build tasks,
ten-service Edge build, twenty mutation smoke journeys and **71 artifacts** pass. Unchanged source
hashes retain **5,733 units/357 files**, **392 pure files at four-metric 100%**, and **31 actual runtime
scenarios** for byte-identical artifacts. Inventory **2,447**; versions **0.0.153 / 0202 / 0188**,
backup content 3 unchanged. D2050-D2052 resolve with originals retained. **07.2 and Phase 07 remain
active** for deliberate owner composition, ordinary sign-in/bootstrap, guided recovery and managed
acceptance. D2030 remains enabled and failing. Continue and report phase starts/completions.

The [complete-set runtime reader](evidence/07.2-provisioning-runtime-reader.md) now validates ten
fresh function observations against the original build and current deployment metadata, checking
originals and keys before and after probes. All **5,733 units/357 files**, **392 pure sources at
four-metric 100%**, **4,352 platform cases/248 files**, **31 executing function scenarios**, fourteen
uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys and **71 artifacts**
pass. Inventory **2,444**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2048-D2049
resolve with original evidence retained. **07.2 and Phase 07 remain active** for production composition,
ordinary sign-in/bootstrap, guided recovery and remaining acceptance. D2030 remains enabled and failing.
Continue website/PWA work and report phase starts/completions.

The [initialized function runtime boundary](evidence/07.2-provisioning-function-runtime.md) now
embeds one complete-build fingerprint, preserves final source hashes, and exposes private observations
only after each service initializes. **31 actual Deno scenarios across all ten built functions** pass.
All **5,726 units/357 files**, **391 pure sources** at per-file four-metric 100%, **4,312 platform cases/247
files**, fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys
and **71 artifacts** pass. Inventory **2,441**; versions **0.0.153 / 0202 / 0188**, backup content 3
unchanged. D2044-D2047 resolve with original failures retained. **07.2 and Phase 07 remain active**:
next, verify the complete remote function set through bounded fresh probes, then finish production
composition, sign-in/bootstrap and guided recovery. D2030 remains open with its enabled failing upload
regression. Continue immediately and report phase starts/completions.

The [explicit prior-owner completion](evidence/07.2-provisioning-first-owner-selection.md) now
atomically retires the active uncompleted reservation and finalizes a selected known archived identity.
Both archives remain intact; lost replies recover the same receipt without a second grant. All
**5,721 units/356 files**, **390 pure sources** at per-file four-metric 100%, **4,296 platform cases/246
files**, **98 PostgreSQL cases**, fourteen uncached static/build tasks, ten-service Edge build, twenty
mutation smoke journeys and **70 artifacts** pass. Inventory **2,435**; versions **0.0.153 / 0202 / 0188**,
backup content 3 unchanged. **07.2 and Phase 07 remain active** for executable runtime verification,
production composition, sign-in/bootstrap and guided recovery. D2030 remains open with its enabled
failing upload regression. Continue immediately and report phase starts/completions.

The [bounded first-owner history reader](evidence/07.2-provisioning-first-owner-history.md) now
finds retired attempts from the current original across reloads and devices, with strict cursor,
archive and instance validation. All **5,716 units/356 files**, **390 pure sources** at per-file
four-metric 100%, **4,272 platform cases/246 files**, **69 PostgreSQL cases**, fourteen uncached
static/build tasks, ten-service Edge build, twenty mutation smoke journeys and **70 artifacts** pass.
Inventory **2,435**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. **07.2 and Phase 07
remain active**. Next: deliberate completion of a selected archived attempt, then production composition
and runtime acceptance. D2030 remains open with its enabled failing upload regression. Continue
immediately and report phase starts/completions.

The [explicit first-owner replacement](evidence/07.2-provisioning-first-owner-replacement.md) now
archives an uncompleted attempt and reserves a different account ID in one guarded transaction. Lost
replies recover the same replacement; retired attempts cannot finalize. All **5,709 units/355 files**,
**389 pure sources** at per-file four-metric 100%, **4,267 platform cases/246 files**, **64 PostgreSQL
cases**, fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys
and **70 artifacts** pass. Inventory **2,433**; versions **0.0.153 / 0202 / 0188**, backup content 3
unchanged. **07.2 and Phase 07 remain active** for history discovery, deliberate completion of a prior
attempt, production composition and runtime acceptance. D2030 remains open with its enabled failing
upload regression. Continue immediately and report phase starts/completions.

The [privileged first-owner coordinator](evidence/07.2-provisioning-first-owner-auth.md) now creates
only the reserved account after a fresh claim, reconciles exact identity after lost replies and uses
guarded finalization. Password outcomes distinguish confirmed creation from unchanged or uncertain
credentials. All **5,697 units/354 files**, **388 pure sources** at per-file four-metric 100%, **4,253
platform cases/246 files**, **43 PostgreSQL cases**, fourteen uncached static/build tasks, ten-service
Edge build, twenty mutation smoke journeys and **70 artifacts** pass. D2043 resolves a fixture import
with the failed run retained. Inventory **2,431**; versions **0.0.153 / 0202 / 0188**, backup content 3
unchanged. **07.2 and Phase 07 remain active** for explicit owner recovery remediation, production
composition and runtime acceptance. D2030 remains open with its enabled failing upload regression.
Continue immediately and report phase starts/completions.

The [protected first-owner finalizer](evidence/07.2-provisioning-first-owner-finalization.md) now
checks the reserved Auth identity and grants the initial administrator role in one guarded transaction.
Historical recovery never re-promotes a demoted or deleted account. All **5,691 units/353 files**,
**387 pure sources** at per-file four-metric 100%, **4,218 platform cases/245 files**, **41 PostgreSQL
cases**, fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys
and **70 artifacts** pass. D2042 resolves its fixture error with original failure retained. Inventory
**2,427**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. **07.2 and Phase 07 remain
active** for privileged Auth creation/readback, production composition and runtime acceptance.
D2030 remains open with its enabled failing upload regression. Continue immediately and report
phase starts/completions.

The [protected first-owner journal](evidence/07.2-provisioning-first-owner-journal.md) reserves one
intended account and preserves its attempt/completion history under exact original and ledger guards.
All **5,689 units/353 files**, **387 pure sources** at per-file four-metric 100%, **4,210 platform
cases/245 files**, **19 PostgreSQL cases**, fourteen uncached static/build tasks, ten-service Edge
build, twenty mutation smoke journeys and **70 artifacts** pass. D2040-D2041 resolve fixture errors
with original failures retained. Inventory **2,427**; versions **0.0.153 / 0202 / 0188**, backup
content 3 unchanged. **07.2 and Phase 07 remain active** for privileged Auth creation/finalization,
production composition and runtime acceptance. D2030 remains open with its enabled failing upload
regression. Continue immediately and report phase starts/completions.

The [guarded Vault initializer](evidence/07.2-provisioning-vault.md) now checks safe logging,
current original authority and the complete hosted ledger before initial configuration. Exact replay
verifies the existing secret without rotation or disabling active settings; conflicts require recovery.
All **5,671 units/351 files**, **384 pure sources** at per-file four-metric 100%, **4,187 platform
cases/244 files**, **18 disposable PostgreSQL cases**, fourteen uncached static/build tasks,
ten-service Edge build, twenty mutation smoke journeys and **70 artifacts** pass. D2039 resolves
its two fixture failures with evidence retained. Inventory **2,418**; versions **0.0.153 / 0202 /
0188**, backup content 3 unchanged. **D2030 remains open with its enabled failing upload regression.**
**07.2 and Phase 07 remain active** for deliberate first owner, production composition and runtime
checks. Continue the website/PWA track and report phase starts/completions.

The [privileged key reader](evidence/07.2-provisioning-key-reader.md) now checks current
original/project authority and retrieves the default modern keys used by the hosted runtime.
Keys remain transient within the server module; no browser connection or progress record gains
an elevated key. All **5,665 units/350 files**, **382 pure sources** at per-file four-metric 100%,
**4,167 platform cases/243 files**, fourteen uncached static/build tasks, ten-service Edge build,
twenty mutation smoke journeys and **70 artifacts** pass. D2037-D2038 resolve test-fixture findings
with failures retained. Inventory **2,412**; versions **0.0.153 / 0202 / 0188**, backup content 3
unchanged. **D2030 remains open with its enabled failing upload regression.** **07.2 and Phase 07
remain active** for Vault initialization, deliberate first owner, composition and runtime checks.
Continue the website/PWA track and report each phase when it begins and completes.

The [resumable service coordinator](evidence/07.2-provisioning-service-configuration.md) now
sets Auth signup disablement and private-only Realtime through fixed patches, with current-original
checks and fresh readback of both settings after changes. Lost replies resume from observed settings.
All **5,656 units/349 files**, **381 pure sources** at per-file four-metric 100%, **4,146 platform
cases/242 files**, **14 Chromium/WebKit service journeys**, fourteen uncached static/build tasks,
ten-service Edge build, twenty mutation smoke journeys and **70 artifacts** pass. D2034-D2036
resolve with original failures retained. Inventory **2,408**; versions **0.0.153 / 0202 / 0188**,
backup content 3 unchanged. **D2030 remains open with its enabled failing upload regression.**
**07.2 and Phase 07 remain active** for keys/Vault, deliberate first owner and runtime checks.
Continue the website/PWA track and report each phase when it starts and completes.

The [complete-set publisher](evidence/07.2-provisioning-function-publisher.md) now constructs
one original ten-function metadata PUT after a fresh guarded claim, validates its reply and reads
current metadata before recording a match. Lost replies reconcile without automatic resubmission;
newer local dispatch history prevents a stale remote read from granting another attempt. All
**5,646 units/347 files**, **379 pure sources** at per-file four-metric 100%, **4,117 platform
cases/241 files**, **14 Chromium/WebKit publication journeys**, fourteen uncached static/build tasks,
ten-service Edge build, twenty mutation smoke journeys and **70 artifacts** pass. D2033 resolves
with its original failure preserved. Inventory **2,400**; versions **0.0.153 / 0202 / 0188**, backup
content 3 unchanged. **D2030 remains open with its enabled failing upload regression.** **07.2
and Phase 07 remain active** for service configuration, keys/Vault, first owner and runtime checks.
Continue the website/PWA track and report phase starts/completions separately; full acceptance
remains pending.

The [durable publication journal](evidence/07.2-provisioning-function-publication.md) now
requires all ten receipts, a current unpublished set and a fresh guarded commit before returning
a publication permit. Lost replies and stale recovery retain the original progress. All **5,638
units/347 files**, **379 pure sources** at per-file four-metric 100%, **25 PostgreSQL cases**,
**66 Chromium/WebKit storage journeys**, **4,094 platform cases/240 files**, fourteen uncached
static/build tasks, ten-service Edge build, twenty mutation smoke journeys and **70 artifacts**
pass. D2032 resolves the observed late-retirement permit failure. Inventory **2,396**; versions
**0.0.153 / 0202 / 0188** and backup content 3 unchanged. **D2030 remains open with its enabled
failing upload regression.** **07.2 and Phase 07 remain active** for complete-set publication
transport, runtime checks and remaining bootstrap. Continue website/PWA work and report phase
starts/completions separately; no whole R1/R33 acceptance is claimed.

The [bounded function reconciler](evidence/07.2-provisioning-function-reconciler.md) now reads
current setup authority and function metadata concurrently, validates the captured release and
original, and publishes a complete-set comparison only while its owner remains current. All
**fifteen focused cases**, **4,080 platform cases/240 files**, fourteen uncached static/build tasks,
twenty mutation smoke journeys and **70 artifacts** pass. A negative control confirms the final
retirement guard. The prior **5,633-unit/347-file coverage** remains valid for all **379 unchanged
pure sources** by exact source hashes. Inventory **2,396**; versions **0.0.153 / 0202 / 0188** and
backup content 3 unchanged. **D2030 and its failing upload delivery regression remain open**.
**07.2 and Phase 07 remain active** for guarded activation and remaining bootstrap. Continue
website/PWA work and report full phase starts/completions separately; full R1/R33 stays unaccepted.

The [complete-set reconciliation policy](evidence/07.2-provisioning-function-reconciliation.md)
now requires all ten original receipts and classifies current metadata as unpublished, partial,
matched, unknown or diverged. Matching metadata remains a prerequisite for runtime checks.
All **5,633 units/347 files**, **379 pure sources** at per-file four-metric 100%, fourteen uncached
static/build tasks, twenty mutation smoke journeys and **70 artifacts** pass. Inventory **2,394**;
versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. **D2030 and the previously failing
upload browser gate remain open and were not rerun or waived.** This pure policy introduces no
activation write. **07.2 and Phase 07 remain active** for bounded current-set reconciliation,
activation and remaining bootstrap. Continue the website/PWA track and report full phase
starts/completions separately; D600/D1833 and full R1/R33 remain unaccepted.

The [staged upload implementation](evidence/07.2-provisioning-function-upload.md) now binds
multipart requests to checked release artifacts, obtains a fresh remote claim, and saves original
receipts locally before remote synchronization. All **5,613 units/347 files**, **379 pure sources**
at per-file four-metric 100%, **4,065 platform cases/239 files**, fourteen uncached static/build tasks,
twenty mutation smoke journeys and **70 artifacts** pass. **The upload browser gate fails: seven
pass and one Chromium regression fails. D2030 remains open** because one application dispatch can
produce three deliveries after a connection reset; reload itself sends none. The exact failing
assertion is retained. Inventory **2,394**; versions **0.0.153 / 0202 / 0188**, backup content 3
unchanged. D2028-D2029/D2031 resolve their fixture/verification issues. **07.2 and Phase 07 remain
active**, with upload acceptance, complete-set activation and remaining bootstrap unfinished.
Continue independent website/PWA work; D600/D1833 and full R1/R33 stay open. Report full phase
starts/completions separately and never treat this partial checkpoint as a passing slice gate.

The [function staging coordinator](evidence/07.2-provisioning-function-coordinator.md) now
refreshes current authority and the original remote record before each transition. Only a fresh
committed claim can grant dispatch; lost replies recover the original. Browser recovery preserves
known receipts across devices and competing tabs. All **5,594 units/346 files**, **378 pure sources**
at per-file four-metric 100%, **22 PostgreSQL cases**, **4,046 platform cases/238 files** and
**58 Chromium/WebKit journeys** pass, with fourteen uncached static/build tasks, twenty mutation
smoke journeys and **70 artifacts**. Inventory **2,387**; versions **0.0.153 / 0202 / 0188** and
backup content 3 unchanged. D2027 resolves with the original fixture failure retained. **07.2
remains active** for release-owned staging transport, receipt validation, reconciliation and
verified activation. D600/D1833 and full R1/R33 remain open. Continue the website/PWA track
immediately and report full phase starts/completions separately.

The [protected function staging SQL](evidence/07.2-provisioning-function-remote.md) now checks
the original setup identity and exact application ledger under the shared migration lock before
committing monotonic progress. Stale records cannot overwrite another owner. All **5,586 units/346
files**, **378 pure sources** at per-file four-metric 100%, **53 PostgreSQL cases/five files**,
**4,024 platform cases/237 files**, **46 Chromium/WebKit journeys**, fourteen uncached static/build
tasks, twenty mutation smoke journeys and **70 artifacts** pass. Inventory **2,385**; versions
**0.0.153 / 0202 / 0188**, backup content 3 unchanged. The initializer is **1,014 bytes**; complete
application migration transactions stay byte-identical. D2025-D2026 resolve with original failures
retained. **07.2 remains active** for the bounded Management coordinator, remote-to-local recovery,
staging transport and verified activation. D600/D1833 and full R1/R33 remain open. Continue the
website/PWA track immediately and report full phase starts/completions separately.

The [function staging journal](evidence/07.2-provisioning-function-stage.md) now preserves the
original project/build, complete artifact set, per-service dispatch and exact upload receipts
through atomic browser commits. All **5,573 units/345 files**, **376 pure sources** at per-file
four-metric 100%, **4,024 platform cases/237 files**, **46 Chromium/WebKit storage journeys**,
fourteen uncached static/build tasks, twenty mutation smoke journeys and **70 artifacts** pass.
Inventory **2,380**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2024 resolves
with the original four cancellation failures retained. **07.2 remains active** for protected
remote deployment claims, complete staged dispatch, reconciliation and activation. Local browser
claims do not provide cross-device exclusion. D600/D1833 and full R1/R33 remain open; continue
website/PWA implementation immediately and report full phase starts/completions separately.

The [current function reader](evidence/07.2-provisioning-function-reader.md) now captures
validated Management metadata beside all ten checked build artifacts. Unknown or absent metadata
never becomes upload authority or runtime readiness. All **5,553 units/344 files**, **375 pure
sources** at per-file four-metric 100%, **4,024 platform cases/237 files**, fourteen uncached
static/build tasks, twenty mutation smoke journeys and **70 artifacts** pass. Inventory **2,374**;
versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2022-D2023 resolve with the
original coverage and compatibility failures preserved. **07.2 remains active** for durable
staging progress, complete-set submission, reconciliation and activation. D600/D1833 and full
R1/R33 remain open. Continue website/PWA work and report full phase starts/completions separately.

The [complete function artifacts](evidence/07.2-provisioning-function-artifacts.md) now bind
all ten runtime services to checked build outputs, deployment configuration and a canonical
checksum/byte manifest. D2018 fixes the missing admission declaration; D2019 retains and
resolves the rename/dependency verification failures; D2020 corrects the citation location. All **5,528 units/342 files**, **373 pure
sources** at per-file four-metric 100%, **4,011 platform cases/236 files**, fourteen uncached
static/build tasks, twenty mutation smoke journeys and **70 artifacts** pass. Inventory
**2,368**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. **07.2 remains active**
for current remote function observations, complete staging, reconciliation and activation.
D600/D1833 and full R1/R33 remain open. Continue website/PWA work immediately.

The [guarded initial migration submission](evidence/07.2-provisioning-migration-submission.md)
now binds checked build SQL to the exact remote origin inside one atomic invocation, then
reconciles committed history after uncertain replies. All **5,516 units/341 files**, **372 pure
sources** at per-file four-metric 100%, **33 PostgreSQL cases/four files**, **4,011 platform
cases/236 files**, **24 Chromium/WebKit storage journeys**, fourteen uncached static/build
tasks, twenty mutation smoke journeys and **69 artifacts** pass. Inventory **2,366**; versions
**0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2016-D2017 resolve with original failures
preserved. **07.2 remains active** for complete function deployment/activation and remaining
bootstrap. Current hosted initializer/query acceptance, D600/D1833 and full R1/R33 remain open.
Continue website/PWA implementation immediately and report full phase starts/completions separately.

The [protected remote origin](evidence/07.2-provisioning-origin.md) now begins with project
creation and binds one exact public setup claim through current Management authority and
parameterized SQL. Lost committed replies recover without another write. All **5,506 units/340
files**, **369 pure sources** at per-file four-metric 100%, **nineteen PostgreSQL cases/three files**,
**3,996 platform cases/235 files**, **24 Chromium/WebKit storage journeys**, fourteen uncached
static/build tasks, twenty mutation smoke journeys and **69 artifacts** pass. Inventory **2,358**;
versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2015 resolves with its original
failure retained. **07.2 remains active** for guarded build-owned migration submission and remaining
bootstrap. Current hosted db_sql acceptance, D600/D1833 and full R1/R33 remain open. Continue
website/PWA work immediately.

The [migration ledger reader](evidence/07.2-provisioning-migration-reader.md) now shares
build manifest/selection rules and reconciles exact committed history through fixed read-only
Management SQL. Both complete generated migration transactions remain byte-for-byte unchanged.
All **5,484 units/338 files**, **366 pure sources** at per-file four-metric 100%, **ten PostgreSQL
cases/two files**, **3,983 platform cases/234 files**, fourteen uncached static/build tasks,
twenty mutation smoke journeys and **69 artifacts** pass. Inventory **2,350**; versions
**0.0.153 / 0202 / 0188**, backup content 3 unchanged. D2013-D2014 resolve with original failures
retained. **07.2 remains active** for independent remote setup ownership, guarded migration
submission and remaining bootstrap. D600/D1833 and full R1/R33 acceptance remain open.
Continue website/PWA work immediately.

The [reviewed creation coordinator](evidence/07.2-provisioning-project-creation.md) now
refreshes organization/cost/region selection, sends once from a committed claim and reconciles
only the original after uncertain outcomes. All **24 Chromium/WebKit storage journeys**,
**5,441 units/336 files**, **364 pure sources** at per-file four-metric 100%, **3,973 platform
cases/233 files**, fourteen uncached static/build tasks, twenty mutation smoke journeys and
**69 artifacts** pass. Inventory **2,343**; versions **0.0.153 / 0202 / 0188**, backup content 3
unchanged. D2009-D2012 resolve with original failures retained. **07.2 remains active** for
independent remote setup ownership, migration reconciliation and remaining bootstrap. D600/D1833
and full R1/R33 acceptance remain open. Continue website/PWA work immediately.

The [atomic provisioning store](evidence/07.2-provisioning-project-store.md) now persists
exact public intent, grants one committed creation claim across tabs and preserves original
observations through reload or lost acknowledgment. All **twenty Chromium/WebKit storage
journeys**, **5,402 units/334 files**, **362 pure sources** at per-file four-metric 100%,
**3,943 platform cases/232 files**, fourteen uncached static/build tasks, twenty mutation
smoke journeys and **69 artifacts** pass. Inventory **2,335**; versions **0.0.153 / 0202 / 0188**,
backup content 3 unchanged. D2007-D2008 resolve with original failures retained. **07.2 remains
active** for project creation/readiness and the remaining coordinator. D600/D1833 and full
R1/R33 acceptance remain open. Continue website/PWA work immediately.

The [scoped Management reader](evidence/07.2-provisioning-management-reader.md) now
provides transient, bounded organization/region/project/health discovery with exact request
scope, complete pagination and late-cancellation retirement. All **5,400 units/334 files**,
**362 pure sources** at per-file four-metric 100%, **3,943 platform cases/232 files**,
fourteen uncached static/build tasks, twenty mutation smoke journeys and **69 artifacts**
pass. Inventory **2,332**; versions **0.0.153 / 0202 / 0188**, backup content 3 unchanged.
D2005-D2006 resolve with original failures retained. **07.2 remains active**: durable atomic
dispatch storage and creation/readiness coordination are next. D600/D1833 remain explicit;
no browser bootstrap, hosted setup or complete R1/R33 acceptance is claimed.

The [portable provisioning contract](evidence/07.2-provisioning-project-contract.md) starts
**07.2** with immutable public intent, exact project identity, monotonic original recovery
and complete paginated discovery. All **5,344 units/333 files**, **360 pure sources** at
per-file four-metric 100%, fourteen uncached static/build tasks, twenty mutation smoke
journeys and **69 artifacts** pass. Inventory **2,327**; versions **0.0.153 / 0202 / 0188**,
backup content 3 unchanged. D2004 resolves with its original regression retained. D600
is rechecked credential-free and remains open. Continue structured Management effects,
durable dispatch ownership and the remaining provisioning coordinator. This dependency
does not complete 07.2, establish browser bootstrap or advance full R1/R33 acceptance.

The [retained email settings controls](evidence/07.1-instance-email-configuration-controls.md) now
configure Resend/SMTP, replace credentials, disable delivery and recover original saves in English
and Spanish. All **322 components/38 files**, **12 new Chromium/WebKit configuration journeys**,
**24 existing email journeys**, six shared-dialog journeys, **30 composed SQL cases**, **3,919 platform
cases/231 files**, **5,274 units/331 files**, fourteen uncached static/build tasks, twenty mutation smoke
journeys and **69 artifacts** pass. All **357 pure sources** retain per-file four-metric 100%.
Inventory **2,322**; frontend advances once to **0.0.153**; hosted **0202**, local **0188**, backup content
3 unchanged. D2000-D2003 resolve with original failures preserved; D1989 remains unconfirmed.
This completes the retained configuration feature locally. Phase 07 and managed/native acceptance
remain open. The local 07.1 feature scope is audited; begin 07.2's portable resumable provisioning work;
browser bootstrap D600 remains explicit. Announce phase starts/completions and continue immediately.

The [scoped configuration owner](evidence/07.1-instance-email-configuration-state.md) now requires
fresh reviewed writes, preserves public original recovery, fences stale status and joins the selected
administrator lifetime. All **30 composed SQL cases**, **5,274 units/331 files**, **3,919 platform
cases/231 files**, **307 components/37 files**, six focused Chromium/WebKit journeys, fourteen uncached
static/build tasks, twenty mutation smoke journeys and **69 artifacts** pass. All **357 pure sources**
remain at per-file four-metric 100%. Inventory **2,317**; versions **0.0.152 / 0202 / 0188**, backup
content 3 unchanged. D1999 resolves with its two original ordering failures preserved. Retained
bilingual configuration controls are next; D1989 remains assigned to the email panel lifecycle.
No configuration form, hosted deployment or complete acceptance row is claimed. Continue immediately.

The [configuration client boundary](evidence/07.1-instance-email-configuration-client.md) now binds
transient authenticated writes, separate current status, exact original reads and durable public-only
records. All **28 composed SQL cases**, **5,274 units/331 files**, **3,888 platform cases/229 files**,
fourteen uncached static/build tasks, twenty mutation smoke journeys and **69 artifacts** pass.
All **357 pure sources** meet per-file four-metric 100%. Inventory **2,314**; versions
**0.0.152 / 0202 / 0188**, backup content 3 unchanged. D1997-D1998 resolve with original diagnostics
retained. Scoped state, administrator composition and retained bilingual controls are next. Current
status stays separate from history; credential re-entry requires a fresh request. No mounted setup,
hosted deployment or complete acceptance row is claimed. Continue website/PWA immediately.

The [configuration handler and delivery selection](evidence/07.1-instance-email-configuration-handler.md)
now expose protected configuration/status/original operations and consume saved settings through the
existing invitation reservation. Service environment alone works; explicit disable prevents legacy
fallback. All **24 composed SQL cases**, **5,251 units/330 files**, **3,831 platform cases/227 files**,
**307 components/37 files**, **24 Chromium/WebKit email journeys**, fourteen uncached static/build
tasks, twenty mutation smoke journeys and **69 artifacts** pass. All **356 pure sources** meet
per-file four-metric 100%. Inventory **2,307**; versions **0.0.152 / 0202 / 0188**, backup content 3.
D1993-D1996 resolve with original diagnostics retained; D1989 remains assigned to the email panel.
Authenticated client ownership, public-only recovery and guided controls are next. No hosted
deployment or whole acceptance row advances. Continue website/PWA implementation immediately.

The [protected email configuration transaction](evidence/07.1-instance-email-configuration-sql.md)
now stores instance-owned provider settings through Vault, preserves versioned disable and exact
original results, and restricts credential use to an existing invitation reservation. All **297 SQL
cases/seven files**, **5,210 units/329 files**, fourteen uncached static/build tasks, twenty mutation
smoke journeys and 68 artifacts pass. All **355 pure sources** meet per-file four-metric 100%.
Inventory **2,302**; versions **0.0.151 / 0202 / 0188**, backup content 3. D1990-D1992 resolve with
original failures retained, including the complete private-table/grant inventory reconciliation.
Protected handler/runtime selection and retained guided controls remain next. No hosted deployment
or whole acceptance row advances. Continue the website/PWA track immediately.

The [guided email configuration contracts](evidence/07.1-instance-email-configuration-contract.md)
now share existing SMTP/Resend validation and separate transient credentials from public reviewed
settings, original intent, current status and correlated historical receipts. All **5,210 units/329
files**, **3,781 platform cases/226 files**, fourteen uncached static/build tasks, twenty mutation smoke
journeys and 68 artifacts pass. All **355 pure sources** meet per-file four-metric 100%. Inventory
**2,300**; versions remain **0.0.151 / 0201 / 0188**, backup content 3. Protected SQL, runtime selection
and retained guided controls remain next; this dependency exposes no new endpoint. D1914/D1971/D1989
remain open; next unused D1990. No whole acceptance row advances. Continue immediately through the
website/PWA track; managed validation and desktop remain deferred.

The [reviewed Personal/Shared controls](evidence/07.1-budget-sharing-mode-controls.md) now compose
current review, exact durable intent, sibling refresh and unavailable-budget recovery in the retained
English/Spanish sharing page. All **5,140 units/327 files**, **3,781 platform cases/226 files**,
**307 components/37 files**, seven composed SQL cases, **22 Chromium/WebKit journeys**, fourteen
uncached static/build tasks, twenty mutation smoke journeys and 68 artifacts pass. All **353 pure
sources** meet per-file four-metric 100%. Inventory **2,296**; versions **0.0.151 / 0201 / 0188**,
backup content 3. D1982-D1988 close with original failures, the measured WebKit input race and refresh-copy finding retained;
D1914/D1971/D1989 remain open. Continue guided optional email configuration immediately. Hosted validation
remains deferred; no whole acceptance row advances and website/PWA keeps priority.

The [reviewed mode mutation owner](evidence/07.1-budget-sharing-mode-session.md) now persists
exact reviewed intent before dispatch, retains uncertain originals across reload and refreshes current
state after correlated receipts. All **5,140 units/327 files**, **3,766 platform cases/224 files**, three
actual SQL owner cases, fourteen uncached static/build tasks, twenty smoke journeys and 68 artifact
checks pass. All **353 pure sources** meet per-file four-metric 100%. Inventory **2,292**; versions remain
**0.0.150 / 0201 / 0188**, backup content 3. D1979-D1981 fixture findings close with original failures
retained. Continue sharing composition, recovery discovery and retained translated controls immediately.
No mode control is mounted yet; no whole acceptance row advances. Hosted validation remains deferred.

The [coherent mode review and durable journal](evidence/07.1-budget-sharing-mode-review-journal.md)
now bind affected counts to matching current owner snapshots and preserve exact command intent across
reloads without storing member details. All **5,138 units/326 files**, **3,733 platform cases/223 files**,
fourteen uncached static/build tasks, twenty smoke journeys and 68 artifact checks pass. All **352 pure
sources** meet per-file four-metric 100%. Inventory **2,286**; versions remain **0.0.150 / 0201 / 0188**,
backup content 3. D1978 fixture lint closes with original evidence. Continue mutation ownership,
sharing recovery composition and retained translated controls; no mode control is mounted yet.
Hosted validation is deferred; no whole acceptance row advances. Website/PWA keeps priority.

The [Personal/Shared platform operation](evidence/07.1-budget-sharing-mode-platform.md) now routes
through the existing authenticated adapter with strict receipt correlation, dispatch uncertainty and
native capability gates. All **3,716 platform cases/222 files**, **5,132 units/325 files**, both actual
adapter/database controls, fourteen uncached static/build tasks, twenty smoke journeys and 68 artifact
checks pass. All **351 pure sources** retain per-file four-metric 100%. Inventory **2,282**; versions
remain **0.0.150 / 0201 / 0188**, backup content 3. D1977 fixture typing closes with the first failure
preserved. Continue durable storage, coherent review and mutation ownership before retained controls.
Hosted validation is deferred; no whole acceptance row advances. Website/PWA keeps priority.

The [atomic Personal/Shared transaction](evidence/07.1-budget-sharing-mode-sql.md) now commits
reviewed mode, ordinary access cleanup, audit, selection, notices and invalidation together while
preserving accepted/pending owners and financial/backup data. All **73 feature SQL cases**, including
**20 concurrency controls**, and **267 related cases/eight files** pass. Fourteen uncached static/
build tasks, twenty mutation smoke cases and 68 artifact checks pass. All 351 unchanged pure hashes
retain the 5,132-unit per-file four-metric 100% binding. Inventory **2,280**; hosted **0201**, local
**0188**, frontend **0.0.150**, backup content **3**. D1973–D1976 fixture findings close with original
failures preserved. Continue platform dispatch/ownership/recovery and coherent translated controls.
The application does not yet dispatch mode changes. Hosted validation remains deferred; no whole
acceptance row advances and website/PWA keeps priority.

The [explicit Personal/Shared contract](evidence/07.1-budget-sharing-mode-contract.md) now binds
reviewed scope/version to strict mode commands and exact historical receipts. All **5,132 units/325
files** pass; all **351 pure files** achieve per-file four-metric 100%. Fourteen uncached static/build
tasks, final core lint/types, twenty mutation smoke cases and 68 website/Edge artifacts pass.
Inventory **2,278**; versions remain **0.0.150 / 0200 / 0188**, backup content 3. SQL, platform ownership
and retained controls are next; no new operation is exposed yet. No whole acceptance row advances.
Hosted validation stays deferred. Continue immediately through the website/PWA dependencies.

The [recovery/PWA lifecycle corrections](evidence/07.1-recovery-pwa-lifecycle.md) now repair deleted
member receipts locally, retain offline invitation routing, preserve later navigation during sign-out
and capture invitation fragments opened on the same document. Frontend **0.0.150**. All forty focused
state controls, 297 components/37 files, 3,698 platform cases/221 files, 74 mounted Chromium/WebKit
journeys, fourteen uncached static/build tasks, twenty mutation smoke cases and 68 website/Edge
artifact checks pass. All 350 pure hashes retain the actual 5,127-unit per-file four-metric 100% binding.
D1963/D1946/D1948/D1970/D1972 close; D1971 retains the earlier timer failure despite an unchanged isolated
platform pass. Continue Personal/Shared transitions. Hosted validation remains deferred; no whole
acceptance row advances. A local commit remains a continuation point.

The [guided owner recovery controls](evidence/07.1-instance-owner-recovery-controls.md) now expose
signed-out lookup, explicit new-code confirmation, transient code display, exact-original reads and
separate storage-only receipt repair in English and Spanish. Frontend **0.0.149**. All 23 focused
components, 296 full components/37 files, 5,127 units/324 files, 350 pure files at per-file four-metric
100%, 3,696 platform cases/221 files, 26 mounted owner/member journeys, fourteen uncached static/build
tasks, twenty mutation smoke journeys and 68 website/Edge artifacts pass. D1967-D1969 close with original
fixture evidence. Revisit D1963, D1946 and D1948, then continue Personal/Shared and remaining website/PWA.
Hosted validation remains deferred; no whole acceptance row advances. Continue after the local commit.

The [owner browser composition](evidence/07.1-instance-owner-recovery-browser.md) now owns current
credential-free selection and lazy signed-out recovery. New lookup, account/session replacement,
sign-out, disconnect and failed identity inspection retire private material while preserving exact
connection history. All 43 focused cases, 3,696 platform cases/221 files, twelve Chromium/WebKit cases
and fourteen uncached static/build tasks pass. D1965/D1966 close with original fixture evidence;
D1946/D1948/D1963 remain lifecycle follow-up. All 350 pure hashes retain the actual 5,127-unit four-metric
100% binding. Guided translated controls are next, followed by Personal/Shared and remaining website/PWA.
Hosted validation remains deferred; no whole acceptance row advances. Continue after the local commit.

The [owner grant state](evidence/07.1-instance-owner-recovery-session.md) now persists exact originals
before dispatch, keeps restored history read-only and repairs unsaved receipts through storage alone.
Transient authority/material stay outside snapshots; close, cancellation and retirement suppress late
operations. All 48 focused cases, 3,653 platform cases/219 files and fourteen uncached static/build
tasks pass. D1962/D1964 close with original evidence; D1963 retains the existing member storage-flag
candidate for lifecycle review. All 350 pure hashes retain the actual 5,127-unit per-file four-metric
100% binding. Inventory 2,262 and versions are unchanged. Current lookup/browser-session composition
and guided controls are next. Phase 07.1 remains active, hosted validation stays deferred and no whole
acceptance row advances.

The [owner-recovery browser transport](evidence/07.1-instance-owner-recovery-transport.md) now validates
selected-project lookup, issuance and exact original reads before transient credential dispatch.
Bounded replies, strict correlation and cancellation preserve uncertain writes without reissue.
All 56 focused cases, 3,605 platform cases/218 files, twelve native Chromium/WebKit fetch controls,
fourteen uncached static/build tasks and final test types/lint pass. D1960/D1961 close with original
fixture evidence. All 350 pure hashes retain the actual 5,127-unit per-file four-metric 100% binding;
units were not rerun. Inventory is 2,260 and versions are unchanged. Selected-connection operation
ownership and guided controls are next. Phase 07.1 remains active; hosted validation stays deferred
and no whole acceptance row advances.

The [durable owner-recovery records](evidence/07.1-instance-owner-recovery-state.md) now retain exact
project/connection/instance originals and immutable historical receipts without persistent credentials.
Append-only content addresses preserve concurrent conflicts. All 5,127 units/324 files, 350 pure sources
at per-file four-metric 100%, 3,549 platform cases/217 files, eight native Chromium/WebKit Storage
controls and fourteen uncached static/build tasks pass. D1959 closes with its original type-check
failure retained. Inventory is 2,256; versions are unchanged. Protected browser transport, operation
ownership and guided controls are next. Phase 07.1 remains active, hosted validation stays deferred
and no whole acceptance row advances.

The [actual owner-recovery Auth proof](evidence/07.1-instance-owner-recovery-auth.md) now exercises
managed grants against the complete verified schema without an issuer application session. Default
member and managed sequential runs each pass 24 checks; thirteen managed concurrency runs each pass
29 checks. Eight unsupported argument combinations create no resources; six uncached static/build
tasks pass. D1958 closes with its original obsolete-tail failure retained. The known refresh rollback
remains explicit. All 348 pure hashes retain the preceding actual 5,046-unit per-file four-metric 100%
binding; unit/platform/browser gates were not rerun. Inventory 2,247 and versions are unchanged.
Scoped browser originals, transport and guided owner controls are next. Phase 07.1 remains active;
actual Management and hosted validation stay deferred, and no whole acceptance row advances.

The [protected owner-recovery handler](evidence/07.1-instance-owner-recovery-handler.md) now verifies
fresh Management project/key proof for each lookup, issue and exact original read. It configures no
deployment secret, uses only the fetched key for narrow RPCs, bounds bodies/deadlines and preserves
uncertain writes without automatic reissue. All 5,046 units/322 files, 348 pure sources at per-file
four-metric 100%, 3,524 platform cases/216 files, fourteen uncached static/build tasks and 68 website/Edge
artifact checks and twenty mutation smoke journeys pass. The 46 new handler controls use synthetic
provider/RPC responses. D1955-D1957
close; D1958 retains the stale Auth-probe schema expectation for the next slice. Inventory is 2,247;
versions are unchanged. Actual local Auth proof, scoped state and guided UI are next. 07.1 remains
active; hosted validation stays deferred and no whole acceptance row advances.

The [owner-recovery SQL](evidence/07.1-instance-owner-recovery-sql.md) now adds explicit Management
reset grants and service-only lookup/issue/original-read RPCs. Managed grants have no app actor and
reuse the existing attempt and atomic password/session fence; ordinary member rules remain intact.
All 443 distinct SQL cases/twelve suites pass, including 90 owner cases, with the original import-only
failed graph retained. Fourteen uncached static/build tasks, twenty mutation smoke journeys and
67 website/Edge artifact checks pass.
All 348 pure hashes retain the preceding actual 5,005-unit per-file four-metric 100% binding. D1952-D1954
close with original evidence. Inventory is 2,244; hosted schema is 0200 and frontend remains 0.0.148.
Management transport, scoped state and guided UI are next. 07.1 remains active; hosted validation is
deferred and no whole acceptance row advances.

The [owner-recovery contract](evidence/07.1-instance-owner-recovery-contract.md) now defines transient
Management requests, digest-only originals, exact target/instance/project correlation and immutable
historical receipts. Server policy constructs fixed provider reads and validates canonical project
identity and actually revealed modern elevated material; network authentication and SQL remain next.
All 5,005 units/322 files, 348 pure sources at per-file four-metric 100%, 3,478 platform cases/215 files,
fourteen uncached static/build tasks, twenty mutation smoke journeys and 67 website/Edge artifact
checks pass. D1951 closes with its
original fixture failures preserved. Inventory is 2,242; frontend 0.0.148 and schema versions are unchanged.
07.1 remains active; no whole acceptance row advances and hosted validation remains deferred.

The [mounted reset controls](evidence/07.1-instance-member-reset-controls.md) now provide translated
administrator lookup/confirmation/code display and member reset/original recovery. Private fields
remain transient; exact originals survive reload and storage repair sends no replacement write.
All 4,915 units/320 files, 346 pure files at per-file four-metric 100%, 286 components/36 files,
3,478 platform cases/215 files, fourteen uncached static/build tasks and 67 website/Edge artifact
checks pass. All seventy actual Chromium/WebKit controls pass, including twelve mounted reset
journeys, and all twenty mutation smoke journeys pass. Frontend is 0.0.148; inventory is 2,238. D1946 and D1948 retain separate PWA follow-up.
07.1 remains active, no whole acceptance row advances and hosted validation stays deferred.

The [browser redemption composition](evidence/07.1-instance-member-reset-redemption.md) now owns lazy
reset views for the selected connection and stable signed-out/account identity. Identity replacement,
sign-out, disconnect and failed Auth storage inspection retire old views while retaining exact history.
All 18 focused cases, 3,478 platform cases/215 files, ten Chromium/WebKit cases, fourteen uncached
static/build tasks, final fixture types/lint, twenty mutation smoke journeys and 67 website/Edge artifact
checks pass. All 345 pure hashes retain the preceding actual four-metric 100% coverage binding.
D1939-D1942 close with original failures preserved. Inventory is 2,226; versions are unchanged.
Mounted English/Spanish controls are next. 07.1 remains active; no whole acceptance row advances.

The [scoped redemption owner](evidence/07.1-instance-member-reset-session.md) now saves exact originals
before dispatch, keeps restored attempts recovery-only and preserves unsaved validated outcomes for
explicit storage-only repair. Lifetime guards suppress retired callbacks and late responses. All
52 focused cases, 3,460 platform cases/214 files, fourteen uncached static/build tasks, twenty mutation
smoke journeys and 67 website/Edge artifact checks pass. All 345 pure hashes match the preceding actual
4,895-unit per-file four-metric 100% run. No new defect. Inventory is 2,222; versions are unchanged.
Selected-connection/account composition and translated controls are next. 07.1 remains active,
no whole acceptance row advances and hosted validation stays deferred.

The [durable redemption journal](evidence/07.1-instance-member-reset-journal.md) now stores exact
digest-only originals and monotonic historical outcomes, scoped to project/connection/account.
Content-addressed append-only entries preserve overlapping conflicts and require an original before
observations. All 4,895 units, 345 pure sources at per-file four-metric 100%, 3,408 platform cases,
eight Chromium/WebKit Storage controls, static/build gates, twenty mutation smoke journeys and
67 website/Edge artifact checks pass. No new defect. Inventory is 2,220 and versions are unchanged.
Scoped redemption ownership and translated controls are next; 07.1 remains active, no whole acceptance
row advances and hosted validation stays deferred.

The [pre-session reset transport](evidence/07.1-instance-member-reset-transport.md) now separates
transient redemption from read-only recovery for one selected project lifetime. Exact original and
known-instance correlation, native cancellation, bounded no-store responses and no automatic retry
pass 41 focused cases, 3,382 full platform cases and eight Chromium/WebKit controls. Sixteen uncached
static/build tasks, twenty mutation smoke journeys and 67 website/Edge artifact checks pass. D1936-D1938
close with original evidence preserved. Inventory is 2,211; all 343 pure hashes retain the preceding
4,867-unit per-file four-metric 100% coverage binding. Versions are unchanged. Durable redemption
originals and scoped recovery ownership are next; 07.1 remains active, no whole acceptance row advances
and hosted validation stays deferred.

The [protected reset handler](evidence/07.1-instance-member-reset-handler.md) now validates transient
capabilities, checks the exact exercised Auth runtime, reserves one original and sends at most one
password request. Service-only SQL finalization preserves commit or establishes durable refusal;
recovery is read-only. All 264 SQL cases, 4,867 units, 3,341 platform cases, fifteen actual Auth runs,
twenty mutation smoke journeys and 67 website/Edge artifact checks pass. All 343 pure sources have
per-file four-metric 100% coverage. D1932-D1934 close with original evidence; unrelated desktop build
failure D1935 remains recorded for later. Hosted schema is 0199; frontend 0.0.147, local 0188 and backup
content 3 are unchanged. Inventory is 2,207. Browser redemption/recovery ownership and translated UI
are next. Phase 07.1 stays active, no whole acceptance row advances and hosted validation stays deferred.

The [full-schema Auth concurrency matrix](evidence/07.1-instance-member-reset-product-races.md)
passes thirteen runs of 28 checks each. Real application grants fence delayed sign-in, both self-update
orders, credential re-encryption and both refusal orders with auditing on and off; refresh rollback
receives a durable private refusal. The deadlock itself remains documented. Inventory is 2,200; schema
and application versions are unchanged. Implement the protected single-dispatch handler and original-only
recovery next. D1906-D1909 retain deployed-runtime/exposure follow-up; Phase 07.1 stays active, hosted
validation remains deferred and no whole acceptance row advances.

The [application credential transaction](evidence/07.1-instance-member-reset-fence.md) now validates
and consumes private reset originals together with the password, generation and session changes.
All 243 reset/grant/generation SQL cases and 198 nearby identity/catalog cases pass. Actual Auth with
the full application schema passes 23 checks with auditing on and 23 with it off; full-schema Auth
concurrency follows. D1928-D1931 close with original failures preserved. Hosted schema advances to
0198 and inventory to 2,199; frontend 0.0.147, local 0188 and backup content 3 remain unchanged.
No public credential endpoint or runtime upgrade is added. Phase 07.1 remains active; hosted validation
stays deferred and no whole acceptance row advances. Website/PWA implementation continues.

The [durable original-refusal comparison](evidence/07.1-instance-member-reset-refusal.md) verifies
both concurrent terminal orders with auditing on and off. Refusal first rolls back the delayed reset;
a waiting refusal returns committed when the reset wins. Stable and candidate refresh rollback receive
a durable refusal in the explicit diagnostic mode; the original successful-reset expectation still
fails and remains preserved as D1909. Ten diagnostic/regression runs pass; no product endpoint or
runtime upgrade is introduced. Integrate the real grant/attempt/credential fence next. Phase 07.1
stays active, no acceptance row advances and hosted validation remains deferred.

The [self-update commit authority comparison](evidence/07.1-instance-member-reset-self-update.md)
passes seven candidate runs of 21 checks each: both reset/self-update orders with auditing on and off,
credential maintenance with auditing on and off, and preverified sign-in. The sequential stable baseline
passes 17 checks. D1926's failed audit-only prototype is preserved and replaced by private transaction
statement observations; D1907 stays open for product integration. Continue original refusal/refresh
rollback and the final reset transaction fence. No product runtime, schema, UI or inventory change;
Phase 07.1 stays active, no whole acceptance row advances and hosted validation remains deferred.

The [pre-lock Auth sign-in comparison](evidence/07.1-instance-member-reset-sign-in.md) now passes
21 checks on the pinned candidate. The same diagnostic hook still reproduces D1906 on stable;
its expected failure remains preserved, while the unchanged sequential stable probe passes 17 checks.
D1906 stays open for product integration and deployed-runtime validation. Continue delayed self-update
authority, refresh rollback and the final reset transaction fence. Versions and inventory are unchanged;
Phase 07.1 stays active, hosted validation remains deferred and website/PWA work continues.

The [private reset attempt dependency](evidence/07.1-instance-member-reset-attempts.md) now reserves
one original per grant and exposes read-only outcomes without granting another dispatch permit.
The corrected attempt/catalog graph passes 70 cases; seven related SQL suites previously pass 326
cases. D1922-D1925 close with original fixture/catalog failures preserved. Hosted schema advances
to 0197; frontend 0.0.147, local 0188 and backup content 3 remain unchanged. No client/service helper
grants or credential endpoint are added. Return to D1906-D1909 and the final Auth transaction fence
before execution/UI. Phase 07.1 stays active; hosted validation remains deferred and no whole
acceptance row advances. Website/PWA implementation continues.

The [browser reset grant composition](evidence/07.1-instance-member-reset-browser.md) now binds
current member selection, transient grant material, actual Storage and administrator/session lifetime.
Ten Chromium/WebKit reset controls, 38 existing invitation browser cases, fourteen focused composition
cases and 3,305 full platform cases pass. D1921 closes with the original WebKit CORS failure and exact
fixture-header correction preserved. All 342 pure sources retain the unchanged preceding per-file
four-metric 100% coverage binding. One-attempt SQL reservation and original outcomes follow;
D1906-D1909 remain required before credential dispatch or reset UI. Phase 07.1 stays active, hosted
validation remains deferred and no whole acceptance row advances. Website/PWA work continues.

The [scoped reset issuance owner](evidence/07.1-instance-member-reset-issue-state.md) now saves exact
intent before dispatch, owns transient capability material and recovers original receipts without
issuing again. Nine actual SQL cases, 4,858 units, all 342 pure sources at per-file four-metric 100%
and 3,291 platform cases pass. D1915-D1920 close with original failures preserved. Browser composition
follows; D1906-D1909 remain required before reset execution/UI. Phase 07.1 stays active, hosted
validation remains deferred and no whole acceptance row advances. Website/PWA work continues.

The [durable reset issuance journal](evidence/07.1-instance-member-reset-issue-journal.md) now preserves
exact digest-only originals and immutable historical receipts across reloads and overlapping tabs.
All 4,833 units, 341 pure sources at per-file four-metric 100%, 3,253 platform cases and 263 components
pass in separate full runs; D1913/D1914 preserve earlier concurrent timeouts. Scoped administrator
ownership and browser composition follow. D1906-D1909 remain required before reset execution/UI.
Phase 07.1 stays active; hosted validation stays deferred and no whole acceptance row advances.

The [member reset grant transport](evidence/07.1-instance-member-reset-platform.md) now separates
issuance from read-only original recovery through the shared DataAdapter. Exact actor/instance/target
correlation, bounded uncertainty and native refusal pass; 113 focused SQL cases, 73 focused adapter
cases, 4,795 units, all 339 pure files at per-file four-metric 100%, 263 components and 3,229 platform
cases pass. Durable issuance recovery and scoped administrator ownership follow. D1906-D1909 remain
required return items before reset execution/UI; 07.1 stays active and hosted validation stays deferred.
No whole acceptance row advances; website/PWA implementation continues.

The [member reset concurrency follow-up](evidence/07.1-instance-member-reset-concurrency.md) records
open D1906-D1909 and exact return steps, as requested by the developer. Stable Auth controls reproduce
delayed sign-in, self-update and re-encryption failures; refresh can deadlock and roll back reset.
A separately pinned candidate passes the re-encryption control only. The sequential baseline passes
17 checks. These findings remain required follow-up before reset execution/UI; no acceptance row
advances. Continue independent grant transport/scoped state and website/PWA implementation while
preserving this checkpoint. Hosted validation stays deferred; versions are unchanged.

The [protected reset grant dependency](evidence/07.1-instance-member-reset-grants.md) now issues
thirty-minute digest-only capabilities for exact active ordinary members, retains immutable originals
and permanently retires changed authority. **430 SQL cases/nine suites**, **sixteen static/build tasks**
and **twenty mutation smoke journeys** pass. All **339 pure sources** are unchanged and retain the
preceding 4,794-unit per-file four-metric 100% coverage binding; that unit graph was not rerun.
Inventory: **2,174**. Hosted schema advances to **0196**; frontend **0.0.147**, local **0188** and backup
content 3 are unchanged. D1904/D1905 close with their original fixture failures retained. **07.1 stays
active**: verify actual Auth concurrency, then implement one-attempt reservation, the deferred password/
session fence, protected handler and original recovery before mounting controls. Management-authority
owner recovery and Personal/Shared follow. Hosted validation stays deferred; no whole acceptance row
advances and website/PWA retains priority.

The [private credential-generation prerequisite](evidence/07.1-instance-credential-generations.md)
now records Auth creation, credential changes and deletion under the shared identity lock, retaining
safe counters after deletion without storing credentials or granting reset authority. **340 SQL cases/ten suites**,
**4,794 units/313 files**, all **339 pure files at per-file four-metric 100%**, seventeen static/build
tasks, **263 components** and **twenty mutation smoke journeys** pass. Inventory is **2,172**; hosted schema advances to **0195**. Frontend
**0.0.147**, local **0188** and backup content 3 remain unchanged. D1899-D1901 close with original
failures preserved; D1902/D1903 retain nonreproduced timing findings despite separate unchanged passes.
**07.1 remains active** for protected reset grants/attempts, deferred Auth commit fencing, original-only
recovery and UI, then management-authority owner recovery and Personal/Shared. Hosted validation stays
deferred and no whole acceptance row advances. Website/PWA retains priority.

The [member reset portable contract](evidence/07.1-instance-member-reset-contract.md) now separates
digest-only issuance, transient redemption and original-only recovery, with exact scope correlation
and immutable outcomes. **99 focused units**, **4,794 units/313 files** and all **339 pure files at
per-file four-metric 100%** pass, with seventeen static/build tasks, 263 components, 3,202 platform
cases and twenty mutation smoke journeys. Inventory is **2,170**. D1897/D1898 close with both type-fixture
failures and the temporary-code reuse regression retained. Frontend **0.0.147**, hosted **0194**, local **0188** and backup content 3 remain
unchanged. **07.1 remains active** for protected SQL generation/fencing, Auth orchestration, scoped
recovery/UI, management-authority owner recovery and Personal/Shared. Hosted validation stays deferred;
no reset execution or whole acceptance-row completion is claimed. Website/PWA retains priority.

The [member reset Auth boundary](evidence/07.1-instance-member-reset-auth.md) now binds released
source and an immutable local Auth runtime. Its **17 actual runtime checks** pass for password/session
behavior, deferred rollback, consumed-original replay refusal and stale reset refusal after a later
self password change. The repeatable probe is isolated, synthetic and uncached. **Six static/build
tasks** and formatting pass; source inventory is **2,168**, with no pure-production change.
D1896 closes with five original fixture failures retained. Frontend **0.0.147**, hosted **0194**,
local **0188** and backup content 3 remain unchanged. **Implementation has resumed; 07.1 remains
active.** Continue portable reset contracts and atomic SQL/credential fencing before exposing controls,
then management-authority owner recovery and Personal/Shared. Managed validation remains deferred;
local Auth does not prove a managed deployment. Website/PWA retains priority and no acceptance row
advances from this prerequisite.

The [scoped member lookup dependency](evidence/07.1-instance-member-lookup-platform.md) now binds
administrator selection to the authenticated account, instance and normalized email. Replacement and
authority/session retirement withdraw prior selection and suppress late replies. **63 focused platform
cases**, **53 focused units**, **134 SQL cases/four files**, **4,695 units/312 files**, all **338 pure
files at per-file four-metric 100%**, **3,202 platform cases/206 files**, 263 components, seventeen
static/build tasks and twenty mutation smoke journeys pass. D1892-D1895 close with original failures
retained. Versions remain frontend **0.0.147**, hosted **0194**, local **0188** and backup content 3.
**07.1 remains incomplete. Implementation pauses at developer request after this verified dependency.**
Resume with the protected temporary-credential/reset protocol, then management-authority owner recovery
and Personal/Shared. Hosted validation remains deferred pending secure credential refresh. No whole
acceptance row advances; website/PWA retains priority when resumed.

The [member lookup prerequisite](evidence/07.1-instance-member-lookup.md) now identifies one current
instance member by canonical email for an active administrator. Missing and ambiguous matches expose
no selected identity; lookup grants no password-reset authority. **48 focused units**, **125 SQL cases/
three files**, **4,695 units/312 files** and all **338 pure files at per-file four-metric 100%** pass,
with seventeen static/build tasks, 263 components, 3,139 platform cases and twenty mutation smoke
journeys. Hosted schema advances to **0194**; frontend **0.0.147**, local **0188** and backup content 3
remain unchanged. No new defect is recorded. **07.1 remains active** for lookup transport/state,
protected member reset, management-authority owner recovery and Personal/Shared. Hosted validation
remains deferred pending secure credential refresh. No whole acceptance row advances; website/PWA
retains priority and GCP/deferred desktop remain nonblocking.

The [mounted invitation email controls](evidence/07.1-instance-invitation-email-ui.md) now provide
explicit English/Spanish consent, current-link delivery and original-result recovery without another
send. **56 Chromium/WebKit journeys** use disposable SQL and synthetic Auth/provider effects;
**263 components/34 files**, **3,139 platform cases/204 files**, **4,647 units/311 files** and all
**337 pure files at per-file four-metric 100%** pass, with seventeen static/build tasks and twenty
mutation smoke journeys. Frontend advances to **0.0.147**; hosted **0193**, local **0188** and backup
content 3 remain unchanged. D1885-D1888 and D1890 close with original failures retained; D1889/D1891
retain their unconfirmed runtime causes. Phase 07.1 remains active for member reset, management-authority
owner recovery and Personal/Shared. Guided email configuration and managed delivery remain pending;
hosted validation stays explicitly deferred. No whole acceptance row advances.

The [administrator email composition](evidence/07.1-instance-invitation-email-composition.md) now binds
explicit delivery to current owned invitation material and the captured Auth session. Route, role and
session retirement close both invitation and email owners; original recovery survives without raw
material. **91 focused platform cases**, **3,139 full platform cases/204 files**, **4,647 units/311
files** and all **337 pure files at per-file four-metric 100%** pass, with seventeen static/build tasks,
250 components and twenty mutation smoke journeys. D1884 closes with its original fixture failure
retained. Mounted English/Spanish send consent and original-result controls are next. Phase 07.1 stays
active and hosted validation remains explicitly deferred. Versions remain 0.0.146 / 0193 / 0188,
backup content 3.

The [browser email recovery dependency](evidence/07.1-instance-invitation-email-browser.md) now
journals digest-only originals, reads their committed outcomes without resending and retires transient
work with its current administrator lifetime. **19 disposable SQL cases**, **3,115 platform cases/203
files**, **4,637 units/311 files** and all **337 pure files at per-file four-metric 100%** pass, with
seventeen static/build tasks, 250 components and twenty mutation smoke journeys. D1882-D1883 close
with original controls and failures retained. Production browser-session composition and explicit
translated send consent are next. Phase 07.1 stays active; hosted validation remains explicitly
deferred. Frontend 0.0.146, hosted 0193, local 0188 and backup content 3 remain unchanged.

The [configured email delivery dependency](evidence/07.1-instance-invitation-email-provider.md) now
uses one authorized permit for SMTP or Resend and confirms only the committed public outcome.
**130 disposable SQL cases/five files**, **3,028 platform cases/200 files**, **4,606 units/310 files**
and all **336 pure files at per-file four-metric 100%** pass, with seventeen static/build tasks,
250 components and twenty mutation smoke journeys. Local Deno checks cover the built Edge handler
and real encrypted synthetic SMTP. Browser recovery/send consent is next; managed delivery and guided
configuration remain pending. Phase 07.1 stays active. Versions remain frontend 0.0.146, hosted 0193,
local 0188 and backup content 3. The developer continues local work with hosted validation deferred.

The [atomic email-attempt dependency](evidence/07.1-instance-invitation-email-attempt.md) now reserves
one authorized dispatch, returns original results without another permit and keeps provider outcomes
separate from membership. **363 disposable SQL cases/seven files**, **38 focused units** and all
**334 pure files at per-file four-metric 100%** pass. Hosted schema advances to **0193**; local **0188**,
frontend **0.0.146** and backup content 3 remain unchanged. Configured SMTP/Resend transport, protected
Edge orchestration, browser recovery and explicit send UI are next. Phase 07.1 remains active;
no actual email or whole acceptance-row completion is claimed. Hosted validation is deferred while
the developer continues local work.

The [invitation email contract](evidence/07.1-instance-invitation-email-contract.md) now validates transient requests,
digest-only recovery intent, exact provider receipts and English/Spanish plain-text messages.
Its 72 focused cases and all 333 pure files at per-file four-metric 100% pass. This is the portable
contract dependency: atomic send reservation, configured SMTP/Resend transport, browser recovery and
explicit send UI are next. Phase 07.1 and managed validation remain pending; copied invitations stay
available without email. No acceptance row advances and no real email is sent.

The [administrator invitation UI](evidence/07.1-instance-invitation-ui.md) now provides current history,
confirmed issuance/revocation, transient copy/manual delivery and exact original-result recovery.
Route departure and authority loss retire link material; ordinary membership stays separate.
**32 Chromium/WebKit journeys** cover fourteen administrator and eighteen joining cases with real
disposable SQL and synthetic Auth/clipboard effects. **250 components/33 files**, **2,966 platform
cases/197 files**, **4,402 units/306 files**, **332 pure files at per-file four-metric 100%**, seventeen
static/build tasks and twenty mutation smoke cases pass. Frontend advances to **0.0.146** and hosted schema to **0192**; local **0188** and backup content 3 remain unchanged. D1857-D1868 close with original findings,
failed controls and traces retained; D1860 was source review only. **07.1 remains active** for configured
SMTP/Resend delivery, member reset, management-authority owner recovery and Personal/Shared work.
D1822, D1833 and baseline-proven legacy Auth failures D1856 remain unchanged. No whole acceptance row
advances. Website/PWA retains priority; GCP/deferred desktop remain nonblocking.

The [mounted group-joining dependency](evidence/07.1-instance-admission-ui.md) now accepts copied
invitation links with early fragment clearing, explicit group consent, English/Spanish account setup,
existing-account acceptance and original-request recovery. Fresh membership is confirmed before entry;
passwords and raw tokens stay transient. **18 Chromium/WebKit journeys**, **236 components**,
**2,946 platform cases/196 files**, **4,397 units/306 files** and
**332 pure files at per-file four-metric 100%** pass, with seventeen static/build tasks and twenty
mutation smoke cases. Frontend advances to **0.0.145**; hosted **0191**, local **0188** and backup content
3 remain unchanged. D1841-D1855 close with original findings and failures retained; D1845's original
control did not reproduce its candidate and is recorded separately from the ownership hardening.
**07.1 remains active** for administration UI, optional email, member reset, management-authority owner
recovery and Personal/Shared. Managed proof remains pending under D1833; D1822 is unchanged. D1856
preserves five legacy Auth-browser
failures also reproduced on the clean committed baseline; their fixture migration remains pending. No whole
acceptance row advances. Website/PWA retains priority; GCP/deferred desktop remain nonblocking.

The [browser admission composition](evidence/07.1-instance-admission-composition.md) now binds joining
to the selected project and live Auth user/session. Saved receipts survive sign-in and reload, then
clear only after a new bootstrap read confirms the matching membership. Receipts saved after that
read began, unknown originals and other accounts' recovery remain retained. **11 focused units**,
**148 focused platform cases**, **4,397 units/306 files**, **332 pure files at per-file four-metric
100%**, **2,935 platform cases/195 files**, **223 components**, seventeen static/build tasks and twenty
mutation smoke cases pass. No new defect is recorded; D1833 and D1822 remain unchanged. Frontend
**0.0.144**, hosted **0191**, local **0188** and backup content 3 remain unchanged. **07.1 remains active**
for mounted administration/join UI, consent/fragment clearing, optional email, reset/recovery and
Personal/Shared. Managed validation remains pending under D1833. No whole acceptance row advances;
website/PWA retains priority and GCP/deferred desktop remain nonblocking.

The [scoped admission state dependency](evidence/07.1-instance-admission-state.md) now persists exact
original intent before dispatch and retains correlated admission receipts for recovery until current
membership is confirmed. Older intent-only records remain readable. Explicit recovery never generates
replacement requests or stores tokens/passwords, and a separate invitation can proceed while older
recovery remains available. **92 focused units**, **108 focused platform cases**, **4,386 units/305
files**, **331 pure files at per-file four-metric 100%**, **2,895 platform cases/193 files**, **223
components**, seventeen static/build tasks, twenty mutation smoke cases and **141 unchanged SQL
regressions** pass. D1838-D1840 close with original sources and failing controls retained. Frontend
**0.0.144**, hosted **0191**, local **0188** and backup content 3 remain unchanged. **07.1 remains active**
for browser composition and actual bootstrap handoff, mounted administration/join UI, optional email,
reset/recovery and Personal/Shared. Managed admission validation remains pending under D1833. No whole
acceptance row advances; website/PWA retains priority and GCP/deferred desktop remain nonblocking.

The [browser admission transport and recovery contract](evidence/07.1-instance-admission-browser.md)
now binds new/existing joins to the selected project and current Auth lifetime. Exact original intent
survives reload without tokens or passwords; separate request keys preserve concurrent-tab recovery.
Malformed, lost and cancelled replies never trigger an automatic replacement request. **48 focused
units**, **65 focused platform cases**, **4,342 units/304 files**, **330 pure files at per-file
four-metric 100%**, **2,852 platform cases/192 files**, **223 components**, seventeen static/build tasks,
twenty mutation smoke cases and **141 SQL regressions** pass. D1835-D1836 close with original type
failure and unchanged-source method-replacement controls retained. Frontend **0.0.144**, hosted
**0191**, local **0188** and backup content 3 remain unchanged. **07.1 remains active** for the join
state owner, browser composition, mounted administration/join UI, optional email, reset/recovery and
Personal/Shared. Managed admission validation remains pending under D1833. No whole acceptance row
advances; website/PWA retains priority and GCP/deferred desktop remain nonblocking.

The [protected instance admission dependency](evidence/07.1-instance-admission.md) now reserves one
server-owned account identity, reconciles Auth creation by that exact ID and grants membership only
through a current, single-use SQL transaction. Existing signed-in accounts use live session proof;
link possession never changes their passwords. Historical retries do not restore removed membership.
**284 SQL cases/six files**, **4,294 units/303 files**, **329 pure files at per-file four-metric 100%**,
**2,787 platform cases/190 files**, **223 components**, seventeen static/build tasks, twenty mutation
smoke cases and 65 artifact checks pass locally. D1826-D1832 close with original failures retained.
**Managed validation remains pending under D1833:** the stored Management API credential returns 401
before resource creation, and the CLI has no credential. A secure refresh is requested while local work
continues. Hosted schema advances to **0191**; frontend **0.0.144**, local **0188** and backup content 3
remain unchanged. **07.1 remains active** for browser admission/recovery, administration/join UI,
consent/fragment clearing, managed proof, optional email, reset/recovery and Personal/Shared. No whole
acceptance row advances; website/PWA retains priority and GCP/deferred desktop remain nonblocking.

The [instance invitation browser dependency](evidence/07.1-instance-invitation-browser-session.md)
now composes lazy administration, digest recovery and transient tokens with the authenticated lifetime.
Current role loss retires administration while preserving ordinary member access; sign-out or context
replacement suppresses late state. Independent personal refreshes include observed invitation history,
including history loaded by explicit recovery. **88 focused platform cases/five files**, **157 SQL
cases/three files**, **4,181 units/301 files**, **327 pure files at per-file four-metric 100%**, **2,738
platform cases/189 files**, **223 components/31 files**, seventeen static/build tasks and twenty mutation
smoke cases pass. D1824-D1825 close with the original failure and observation control retained. Frontend
**0.0.144**, hosted **0190**, local **0188** and backup content 3 remain unchanged. **07.1 stays active**
for protected single-use admission/password setup, retained administration/join UI, consent/fragment
clearing, optional email, reset/recovery and Personal/Shared. Website/PWA retains priority.

The [scoped instance command dependency](evidence/07.1-instance-invitation-state.md) now preserves
exact issue/revoke intent, transient token ownership and explicit original-result recovery. Historical
receipts remain separate from current lifecycle; retirement drops raw material while durable unknown
outcomes survive. **78 focused units**, **111 focused platform cases**, **152 SQL cases/three files**,
**4,181 units/301 files**, **327 pure files at per-file four-metric 100%**, **2,706 platform cases/187
files**, **223 components/31 files**, seventeen static/build tasks and twenty mutation smoke cases
pass. D1820, D1821 and D1823 close with failed graphs and source controls retained; D1822 remains a
separate unchanged-owner candidate. Frontend **0.0.144**, hosted **0190**, local **0188** and backup
content 3 remain unchanged. **07.1 stays active** for browser composition, retained administration UI,
protected single-use admission/password setup, mounted consent, optional email, reset/recovery and
Personal/Shared. Website/PWA keeps priority; GCP/deferred desktop remain nonblocking.

The [current invitation platform and state dependency](evidence/07.1-instance-invitations-platform.md)
now carries administrator lifecycle through the authenticated hosted adapter into immutable scoped
pages. Actor/instance/cursor/revision correlation, monotonic revision floors and retirement cleanup
prevent stale private history from returning. **87 focused units**, **119 focused platform cases**,
**193 SQL cases/five files**, **4,149 units/300 files**, **326 pure files at per-file four-metric 100%**,
**2,671 platform cases/186 files**, **223 components/31 files**, seventeen static/build tasks and twenty
mutation smoke cases pass. No new defect is recorded. Frontend **0.0.144**, hosted schema **0190**,
local **0188** and backup content 3 remain unchanged. **07.1 stays active** for scoped command ownership,
browser composition, protected single-use admission/password setup, mounted consent, optional email,
reset/recovery and Personal/Shared work. Website/PWA keeps priority; GCP/deferred desktop remain nonblocking.

The [current instance invitation reader](evidence/07.1-instance-invitations-read.md) now returns
bounded administrator-only lifecycle pages, bound to actor, instance, cursor and personal revision.
Expired and terminal links remain history; no token or digest is exposed. **62 focused units**,
**190 SQL cases/five files**, **4,129 units/299 files**, **325 pure files at per-file four-metric 100%**,
**2,620 platform cases/184 files**, **223 components/31 files**, seventeen static/build tasks and twenty
mutation smoke cases pass. Hosted schema advances to **0190**; local schema **0188**, frontend
**0.0.144** and backup content 3 remain unchanged. No new defect is recorded; older open findings
remain unchanged. **07.1 stays active** for reader transport/state, scoped command ownership,
protected single-use admission/password setup, mounted consent, optional email, reset/recovery and
Personal/Shared work. Website/PWA retains priority; GCP/deferred desktop remain nonblocking.

The [transient invitation token dependency](evidence/07.1-instance-invitation-token.md) now shares
canonical validation and the exact standard SHA-256 digest boundary with copied links and browser
CSPRNG generation. Each explicit generation uses 32 fresh random bytes, clears owned temporary
buffers and returns only transient material. **95 focused units**, **37 focused platform cases**,
**nine SQL recovery cases**, **4,067 units/298 files**, **324 pure files at per-file four-metric 100%**,
**2,620 platform cases/184 files**, **223 components/31 files**, seventeen static/build tasks and twenty
mutation smoke cases pass. D1819 closes with the original type failure retained. Frontend **0.0.144**,
hosted schema **0189**, local schema **0188** and backup content 3 remain unchanged. **07.1 stays
active** for current invitation discovery, scoped command ownership/composition, protected single-use
admission/password setup, mounted consent, optional email, reset/recovery and Personal/Shared work.
Website/PWA keeps priority; GCP/deferred desktop remain nonblocking.

The [instance invitation platform dependency](evidence/07.1-instance-invitation-platform.md)
now exposes hosted issue/revoke transport with exact actor/instance receipt correlation and a scoped
original-intent journal. Digest-only recovery survives reload without automatic retry or token
replacement. **80 SQL cases/three files**, **46 focused platform cases**, **13 focused units**,
**4,029 units/296 files**, **322 pure files at per-file four-metric 100%**, **2,611 platform cases/183
files**, **223 components/31 files**, seventeen static/build tasks and twenty mutation smoke cases
pass. D1818 closes with its original type failure retained. Frontend **0.0.144**, hosted schema
**0189**, local schema **0188** and backup content 3 remain unchanged. **07.1 remains active** for
transient token generation, current invitation discovery, scoped command ownership/composition,
single-use redemption/password setup, mounted joins, optional email, reset/recovery and
Personal/Shared transitions. Website/PWA keeps priority; GCP/deferred desktop remain nonblocking.

The [instance invitation command dependency](evidence/07.1-instance-invitation-commands.md)
now issues digest-only, seven-day links and revokes exact pending versions under current instance
administration. Historical retries cannot refresh links or bypass lost authority. Audit, notice
retirement and personal invalidation commit atomically. **309 SQL cases/six files**, **46 focused
units**, **4,028 units/296 files**, **322 pure files at per-file four-metric 100%**, **2,565 platform
cases/181 files**, **223 components/31 files**, seventeen static/build tasks and twenty mutation
smoke cases pass. D1815-D1817 close with the original draft and failed expectations retained.
Hosted schema advances to **0189**; local schema **0188**, frontend **0.0.144** and backup content 3
remain unchanged. **07.1 remains active** for platform recovery, token generation, single-use
redemption/password setup, mounted join UX, optional email, reset/recovery and Personal/Shared
transitions. No account or membership grant is added. Website/PWA keeps priority; GCP/deferred
desktop remain nonblocking.

The [copied invitation-link contract](evidence/07.1-instance-invitation-link.md) now validates
transient fragment material separately from remembered public connections. It reuses current secure
origin rules, rejects malformed or authority-bearing payloads, and returns errors without link secrets.
**57 focused cases**, **3,982 units/295 files**, **321 pure files at per-file four-metric 100%**,
**2,565 platform cases/181 files**, **223 components/31 files**, seventeen static/build tasks and twenty
mutation smoke cases pass. D1814 preserves an initial zero-task command, which is not test evidence.
Frontend **0.0.144**, schemas **0188** and backup content 3 remain unchanged. **07.1 remains active**:
issuance/revocation, single-use redemption/password setup, mounted join UX, optional email,
reset/recovery and Personal/Shared transitions remain. This dependency performs no join or grant.
Website/PWA retains priority; GCP/deferred desktop remain nonblocking.

The [retained notification UI dependency](evidence/07.1-notification-ui.md) now provides the shared
page, bell and Home card, all fifteen stored content kinds in English/Spanish, captured read actions,
ordered partial results and original recovery. Current invitation consent survives notification
refreshes; synthesized PWA updates stay unread until explicitly applied. **Twelve notification browser
cases**, **18 grid/toolbar regressions**, **38 backup/export regressions**, **223 components/31 files**, **78 SQL cases/three files**,
**2,565 platform cases/181 files**, **3,929 units/294 files** and **320 pure files at per-file four-metric
100%** pass, alongside seventeen static/build tasks and twenty mutation smoke cases. D1793-D1813 close
with original failures and controls retained. Frontend advances to **0.0.144**; schemas **0188** and
backup content 3 remain unchanged. **07.1 remains active** for invitation delivery, copied single-use
joins, Personal/Shared transitions and remaining identity lifecycle. Diagnostics remain in 12.3 and
broader notification delivery/preferences remain in 12.1/12.2. No whole acceptance row advances.
Website/PWA retains priority; GCP/deferred desktop remain nonblocking.

The [notification browser composition dependency](evidence/07.1-notification-browser-session.md)
now binds lazy personal history and durable recovery to the authenticated browser lifetime. Observed
history follows the existing personal convergence path without blocking independent sharing refreshes.
**78 SQL cases/three files**, **2,565 platform cases/181 files**, **3,929 units/294 files**, **320 pure
files at per-file four-metric 100%**, **162 components**, seventeen static/build tasks and twenty
mutation smoke cases pass. D1790-D1792 close with the original fixture/type failures and inventory
reorder retained. Frontend **0.0.143**, both schemas **0188** and backup content 3 remain unchanged.
**07.1 remains active** for retained notification UI, delivery and remaining identity lifecycle.
No whole acceptance row advances; website/PWA retains priority and GCP/deferred desktop remain
nonblocking.

The [captured notification batch dependency](evidence/07.1-notification-read-bulk.md) now preserves
original unread ID/version selections across bounded sequential commands and current-page restarts.
Ordered results distinguish committed, failed and uncertain targets; explicit recovery never adds
later arrivals. **74 SQL cases/three files**, **2,536 platform cases/179 files**, **3,929 units/294
files**, **320 pure files at per-file four-metric 100%**, **162 components**, seventeen static/build
tasks and twenty mutation smoke cases pass. D1789 closes after explicit reservation narrowing,
with the failed type graph retained. Frontend **0.0.143**, both schemas **0188** and backup content 3
remain unchanged. **07.1 remains active** for retained notification UI/browser composition, delivery
and remaining identity lifecycle. No whole acceptance row advances. Website/PWA retains priority;
GCP and deferred desktop remain nonblocking.

The [scoped notification read-action dependency](evidence/07.1-notification-read-state.md) now owns exact-version
optimistic display, durable original recovery and current paginated reconciliation. **71 SQL
cases/three files**, **2,518 platform cases/178 files**, **3,892 units/293 files**, **319 pure files
at per-file four-metric 100%**, **162 components**, seventeen static/build tasks and twenty mutation
smoke cases pass. D1786-D1788 close with the preparation failure and unchanged-source transition
controls retained. Frontend **0.0.143**, both schemas **0188** and backup content 3 remain unchanged.
**07.1 remains active** for captured bulk selections, ordered partial outcomes, retained notification
UI/composition, delivery and remaining identity lifecycle. No whole acceptance row advances;
website/PWA retains priority and GCP/deferred desktop remain nonblocking.

The [notification read-command platform dependency](evidence/07.1-notification-read-platform.md) now carries exact
personal acknowledgements through the authenticated DataAdapter and preserves original selections
in a separate durable recovery journal. **64 SQL cases/three files**, **2,478 platform cases/177
files**, **3,876 units**, **318 pure files at per-file four-metric 100%**, **162 components**,
seventeen static/build tasks and twenty mutation smoke cases pass. D1785 closes after correcting
the private cleanup-report destination, with its original evidence-binding refusal retained.
Frontend **0.0.143**, both schemas **0188** and backup content 3 remain unchanged. **07.1 remains
active** for scoped optimistic/bulk read actions, retained notification UI/composition, delivery
and remaining identity lifecycle. No whole acceptance row advances; website/PWA retains priority
and GCP/deferred desktop remain nonblocking.

The [personal notification read-state dependency](evidence/07.1-notification-read-commands.md) now commits exact owned
ID/version selections with idempotent receipts, preserved timestamps and personal invalidation.
**272 SQL cases/seven files**, **3,876 units/292 files**, **318 pure files at per-file four-metric
100%**, **2,436 platform cases/175 files**, **162 components**, seventeen static/build tasks and
twenty mutation smoke cases pass. D1783-D1784 close with the original fixture failure, isolated
constraint probe and staged whitespace refusal retained. Frontend **0.0.143** and backup content 3 remain unchanged; both generated
schemas are **0188**. **07.1 remains active** for read-command platform/recovery integration,
scoped writes/bulk actions, retained notification UI/composition, delivery and remaining identity
lifecycle. No whole acceptance row advances; website/PWA retains priority and GCP/deferred desktop
remain nonblocking.

The [scoped notification inbox dependency](evidence/07.1-notification-inbox-state.md) now owns
immutable personal pages, explicit refresh/load-more and a monotonic personal revision. Captured
effect ports and reentrant cancellation protect the instance/user lifetime. **48 SQL cases**,
**2,436 platform cases/175 files**, **3,845 units**, **317 pure files at per-file four-metric
100%**, **162 components**, seventeen static/build tasks and twenty mutation smoke cases pass.
D1781-D1782 close with original failures and negative controls retained. Frontend **0.0.143**,
both schemas **0187** and backup content 3 remain unchanged. **07.1 remains active** for
read-state commands, retained full notification UI/composition, delivery and remaining identity
lifecycle. No whole acceptance row advances; website/PWA keeps priority and GCP/deferred desktop
remain nonblocking.

The [notification platform dependency](evidence/07.1-notification-inbox-platform.md) now
exposes authenticated personal history through DataAdapter and the browser hosted RPC. Replies
must match the original actor, cursor and personal revision. **44 SQL cases/two files**,
**2,407 platform cases/174 files**, **3,824 units**, **316 pure files at per-file four-metric
100%**, **162 components**, seventeen static/build tasks and twenty mutation smoke cases pass.
D1779-D1780 close with original failed graphs retained. Frontend **0.0.143**, both schemas **0187**
and backup content 3 remain unchanged. **07.1 stays active** for scoped notification state,
read commands, retained UI, delivery and remaining sharing/identity lifecycle. No whole acceptance
row advances. Website/PWA retains priority; GCP and deferred desktop remain nonblocking.

The [notification inbox reader dependency](evidence/07.1-notification-inbox-read.md) now
provides strict personal history and authenticated bounded SQL pages. **167 SQL cases across
seven files**, **3,824 units**, **316 pure TypeScript files at per-file four-metric 100%**,
**2,386 platform cases**, **162 components**, seventeen static/build tasks and twenty mutation
smoke cases pass. D1775-D1778 close with original failures retained. D1777's pre-existing race
assertion now binds exact recorded outcomes, preserving committed receipts after account deletion.
Frontend remains **0.0.143**, both generated schemas are **0187**, backup content 3 unchanged.
**07.1 remains active** for notification transport/state, read commands, retained UI, delivery and
the remaining sharing/identity lifecycle. No whole acceptance row advances; website/PWA retains
priority and GCP/deferred desktop remain nonblocking.

The [budget sharing UI dependency](evidence/07.1-budget-sharing-ui.md) now provides
translated member controls, named invitations, explicit linking, cancellation, visibility and
recovery for budgets no longer accessible. Exact consent and current owner protections remain
independent of historical receipts. **Twelve new Chromium/WebKit journeys with actual disposable
SQL**, **eighteen budget browser regressions**, **162 components**, **2,386 platform
cases**, **3,793 units**, **315 pure files at four-metric 100%**, seventeen static/build tasks
and twenty mutation smoke cases pass. D1760-D1772 and D1774 close with original findings and negative
controls retained. Versions are **0.0.143 / 0185 / 0186**, backup content 3 unchanged.
**07.1 remains active** for delivery/full notifications, Personal/Shared transitions, copied
expiring single-use joins, optional email and separate reset/recovery. No whole acceptance row
advances. D1749 and D1773 remain unconfirmed; GCP/deferred desktop remain nonblocking.

The [budget sharing composition dependency](evidence/07.1-budget-sharing-session.md)
now connects stable per-budget member and invitation owners to the actual browser lifetime.
Private details require current authority; exact recovery survives access loss and sign-out.
Budget subscriptions start only when observed and remain independent of financial navigation.
**64 actual SQL cases**, **2,375 platform cases**, **3,786 units**, **315 pure files at
four-metric 100%**, **144 components**, seventeen static/build tasks and twenty mutation smoke
cases pass. D1754-D1759 close with original failures retained. Versions remain **0.0.142 /
0185 / 0186**, backup content version 3 unchanged. **07.1 remains active** for translated
budget sharing controls and the remaining sharing/identity lifecycle. D1749 remains an
unconfirmed WebKit click candidate. No whole acceptance row advances; GCP/deferred desktop
remain nonblocking.

The [recipient invitation UI dependency](evidence/07.1-invitation-recipient-ui.md)
now provides a translated invitation page and private blocking settings. Exact role/version
confirmation, ordered partial results and original-request recovery use the verified personal
session. **Twelve Chromium/WebKit journeys with actual disposable SQL**, **144 components**,
**2,347 platform cases**, **3,786 units**, **315 pure files at four-metric 100%**, seventeen
static/build tasks and twenty mutation smoke cases pass. D1740-D1748 and D1750-D1753 close with original
findings and failed graphs retained; D1749 remains an unconfirmed WebKit click candidate. Versions are **0.0.142 / 0185 / 0186**, backup content
version 3 unchanged. **07.1 remains active** for budget sharing composition/UI, delivery and
remaining identity lifecycle. No whole acceptance row advances; GCP/deferred desktop remain
nonblocking.

The [personal sharing composition dependency](evidence/07.1-personal-sharing-session.md)
now connects recipient responses and private blocks to the actual browser lifetime and
personal convergence. Observed reads run concurrently without nested scheduling, response
writes refresh current access, and retirement preserves durable recovery. **97 SQL cases/two
files**, **2,347 platform cases**, **3,786 units**, **315 pure files at four-metric 100%**,
125 components, seventeen static/build tasks and twenty mutation smoke cases pass. D1737-D1739
close with original findings retained. Versions remain **0.0.141 / 0185 / 0186**, backup
content version 3 unchanged. **07.1 remains active** for translated recipient UI, budget
sharing composition/UI, delivery and remaining identity lifecycle. No whole acceptance row
advances; GCP/deferred desktop remain nonblocking.

The [partial bulk response dependency](evidence/07.1-invitation-response-bulk.md)
now validates exact consent before dispatch, processes bounded groups through the existing
response owner and reports ordered committed, failed and uncertain results. Real SQL mixed
outcomes preserve current offers and recover only the original lost reply. **97 SQL cases/two
files**, **2,315 platform cases**, **3,786 units**, **315 pure files at four-metric 100%**,
125 components, seventeen static/build tasks and twenty mutation smoke cases pass. D1735
closes with its original omitted test selector retained. Versions remain **0.0.141 / 0185 /
0186**, backup content version 3 unchanged. **07.1 remains active** for actual application
lifetime/invalidation wiring, retained UI, delivery and remaining identity lifecycle.
No whole acceptance row advances; GCP/deferred desktop remain nonblocking.

The [scoped recipient response dependency](evidence/07.1-invitation-response-state.md)
now owns exact optimistic removal, durable personal recovery and current-inbox reconciliation.
Real SQL replaces the owner after lost replies, preserves uncertainty through session expiry,
and keeps later access removal, unblock and replacement offers intact. **97 SQL cases/two
files**, **2,296 platform cases**, **3,752 units**, **314 pure files at four-metric 100%**,
125 components, seventeen static/build tasks and twenty mutation smoke cases pass. No new
defect was found. Versions remain **0.0.141 / 0185 / 0186**, backup content version 3
unchanged. **07.1 remains active** for per-item bulk outcomes, delivery, actual application
lifetime/invalidation wiring, retained UI and remaining identity lifecycle. No whole
acceptance row advances; GCP/deferred desktop remain nonblocking.

The [recipient response transport and journal](evidence/07.1-invitation-response-platform.md)
now binds authenticated historical acknowledgements through the shared DataAdapter and
stores exact personal consent for explicit recovery. Real SQL lost replies, session expiry,
later access removal, unblock and replacement offers preserve current state on retry.
**97 SQL cases/two files**, **2,240 platform cases**, **3,741 units**, **313 pure files at
four-metric 100%**, 125 components, seventeen static/build tasks and twenty mutation smoke
cases pass. D1733-D1734 close with original type failures retained. Versions remain
**0.0.141 / 0185 / 0186**, backup content version 3 unchanged. **07.1 remains active**
for scoped recipient writes, partial bulk results, delivery, actual invalidation and retained
UI, and remaining identity lifecycle. No whole acceptance row advances; GCP/deferred
desktop remain nonblocking.

The [recipient response dependency](evidence/07.1-invitation-response.md) now
commits acceptance or decline with exact offered-role consent, private notice history and
optional inviter blocking. Historical personal receipts never restore later-removed access
or blocks. **584 SQL cases/thirteen files**, including twenty new synchronized races,
**2,195 platform cases**, **3,741 units**, **313 pure files at four-metric 100%**, 125
components, seventeen static/build tasks and twenty mutation smoke cases pass. Versions
are **0.0.141 / 0185 / 0186**, backup content version 3 unchanged. **07.1 remains active**
for recipient transport/state, bulk partial outcomes, delivery, actual invalidation and
retained UI, and remaining identity lifecycle. No whole acceptance row advances;
GCP/deferred desktop remain nonblocking.

The [binding transport and scoped-state dependency](evidence/07.1-invitation-bind-platform.md)
now carries exact binding receipts through the shared data boundary and a separate durable
journal. The common write owner coordinates issuance, role and binding without inventing
recipient identity. Lost replies, expired sessions, later roles and replacement invitations
preserve current state on historical retry. **219 SQL cases/four files**, **2,195 platform
cases**, **3,689 units**, **312 pure files at four-metric 100%**, 125 components, seventeen
static/build tasks and twenty mutation smoke cases pass. Versions remain **0.0.141 / 0182 /
0184**, backup content version 3 unchanged. **07.1 remains active** for responses, delivery,
actual invalidation/retained UI and remaining identity lifecycle. No whole acceptance row
advances; GCP/deferred desktop remain nonblocking.

The [explicit recipient-binding dependency](evidence/07.1-invitation-bind.md) now
links only unbound named intent through a current-owner, exact-version command.
Original issuer, role and accepted grants remain separate; account appearance and email
changes cannot automatically assign or reassign an invitation. **421 SQL cases/ten
files**, including sixteen new synchronized races, **2,136 platform cases**, **3,682
units**, **312 pure files at four-metric 100%**, 125 components, seventeen static/build
tasks and twenty mutation smoke cases pass. D1728-D1732 close with original failed
assertions retained. Versions are **0.0.141 / 0182 / 0184**, backup content version 3
unchanged. **07.1 remains active** for binding transport/state, responses, delivery,
retained UI and remaining identity lifecycle. No whole acceptance row advances;
GCP/deferred desktop remain nonblocking.

The [scoped issuance and pending-role dependency](evidence/07.1-invitation-write-state.md)
now owns durable write intent, exact role optimism and fresh authorized reconciliation.
Historical retries preserve newer roles and replacement invitation identity. **144 SQL
cases/three files**, **2,136 platform cases**, **3,647 units**, **311 pure files at
four-metric 100%**, 125 components, seventeen static/build tasks and twenty mutation
smoke cases pass. D1727 closes with its original failed assertion retained. Versions
remain **0.0.141 / 0182 / 0183**, backup content version 3 unchanged. **07.1 remains
active** for explicit recipient binding, responses, delivery, retained UI and remaining
sharing/identity lifecycle. No whole acceptance row advances; GCP/deferred desktop are
nonblocking.

The [issuance and pending-role platform dependency](evidence/07.1-invitation-write-platform.md)
now binds exact authenticated receipts and isolated durable journals through the shared
DataAdapter. Lost committed replies, session expiry, later roles and replacement
invitations preserve current state on historical retry. **144 SQL cases/three files**,
**2,076 platform cases**, **3,632 units**, **310 pure files at four-metric 100%**, 125
components, seventeen static/build tasks and twenty traced mutation smoke cases pass.
**D1726** closes after authorized Docker capacity recovery and an unchanged smoke run;
its original thirteen-pass/two-failure/five-unrun graph remains preserved. Versions
remain **0.0.141 / 0182 / 0183**, backup content version 3 unchanged. **07.1 remains
active** for scoped write ownership and remaining sharing/identity lifecycle. No whole
acceptance row advances; GCP/deferred desktop remain nonblocking.

The [named invitation issuance dependency](evidence/07.1-invitation-issue.md) now
separates named intent from expiring join links, preserves explicit recipient identity
and accepted grants, and commits private notice suppression with exact receipts.
**474 SQL cases/sixteen files**, **2,020 platform cases**, **3,632 units**, **310 pure
files at four-metric 100%**, 125 components, seventeen static/build tasks and twenty
mutation smoke cases pass. D1724-D1725 close with original findings retained.
Versions are **0.0.141 / 0182 / 0183**, backup content version 3 unchanged.
**07.1 remains active** for command transport/state/UI, explicit recipient binding,
responses, delivery and remaining sharing/identity lifecycle. No whole acceptance row
advances; GCP/deferred desktop remain nonblocking.

The [pending invitation role dependency](evidence/07.1-invitation-role.md) now
records exact versioned role intent with current owner authorization, private delivery
suppression and accepted-grant separation. **266 SQL cases/seven files**, **2,020
platform cases**, **3,583 units**, **309 pure files at four-metric 100%**, 125 components,
seventeen static/build tasks and twenty mutation smoke cases pass. Review closes
D1720-D1723 with original findings retained. Versions are **0.0.141 / 0179 / 0181**;
backup content version 3 remains unchanged. **07.1 stays active**. Named issuance,
responses, command transport/state/UI, actual invalidation and remaining lifecycle
work still prevent whole acceptance-row completion. GCP/deferred desktop are nonblocking.

The [scoped private-block state dependency](evidence/07.1-invitation-block-state.md)
now owns bounded personal reads and durable add/remove recovery. Fresh reads retain
newer policy after historical receipts; exact optimism hides only matching removals.
**2,020 platform cases**, **64 SQL cases**, **3,545 units**, **308 pure files at
four-metric 100%**, **125 components**, **seventeen static/build tasks** and **twenty
mutation smoke cases** pass. D1719 closes with the original typing failure retained.
Versions remain **0.0.141 / 0179 / 0180**, backup content version 3 unchanged.
**07.1 remains active** for issuance, pending roles/responses, delivery policy,
Personal/Shared transitions and retained UI with actual lifetime/realtime composition.
No whole acceptance row advances; GCP/deferred desktop remain nonblocking.

The [private-block platform boundary](evidence/07.1-invitation-block-platform.md)
now binds personal reads and exact mutations through the existing adapter, with
minimal durable intent isolated by origin, instance and user. Historical retries
preserve a later re-block; actual SQL readback confirms current policy separately.
**1,962 platform cases**, **64 SQL cases**, **3,538 units**, **307 pure files at
four-metric 100%**, **125 components**, **seventeen static/build tasks** and **twenty
mutation smoke cases** pass. D1717-D1718 close with original failed fixtures retained.
Versions remain **0.0.141 / 0179 / 0180**, backup content version 3 unchanged.
**07.1 remains active** for scoped private-block state/UI, issuer/response/delivery
integration, remaining invitation and identity lifecycle, and Personal/Shared changes.
No whole acceptance row advances; GCP/deferred desktop remain nonblocking.

The [private invitation blocking dependency](evidence/07.1-invitation-blocks.md)
now supplies personal-only reads, exact add/remove receipts, pending-delivery
suppression and eligible missing-notice recovery. Live block relationships remain
excluded identity policy; actual personal capture and restore preserve that boundary.
**285 SQL cases**, **1,902 platform cases**, **3,538 units**, **307 pure files at
four-metric 100%**, **125 components**, **seventeen static/build tasks** and **twenty
mutation smoke cases** pass. D1713-D1716 close with failed sources/logs retained.
Versions are **0.0.141 / 0179 / 0180**, backup content version 3 unchanged.
**07.1 remains active** for private-block platform/state/UI integration, issuance,
pending roles/responses, Personal/Shared transitions and remaining identity workflows.
No whole acceptance row advances; GCP/deferred desktop remain nonblocking.

The [scoped invitation state dependency](evidence/07.1-invitation-state.md) now
owns budget sharing reads and durable cancellation recovery. Historical receipts
confirm intent; fresh authorized reads determine current permission and invitations.
**1,902 platform cases**, **82 SQL cases**, **3,495 units**, **306 pure files at
four-metric 100%**, **125 components**, **seventeen static/build tasks** and **twenty
mutation smoke cases** pass. D1711-D1712 close with original failed fixtures retained.
Versions remain **0.0.141 / 0175 / 0178**, backup content version 3 unchanged.
**07.1 remains active** for issuance, pending roles/responses, private blocking,
Personal/Shared transitions and retained UI with actual lifetime/realtime composition.
No whole acceptance row advances; GCP/deferred desktop remain nonblocking.

The [invitation platform boundary](evidence/07.1-invitation-platform.md) now
binds budget sharing-list reads and exact cancellation receipts through the existing
adapter, with isolated durable cancellation storage. **1,838 platform cases**,
**82 SQL cases**, **3,488 units**, **305 pure files at four-metric 100%**, **125
components**, **seventeen static/build tasks** and **twenty mutation smoke cases**
pass. D1710 closes with the original failed fixture retained. Versions remain
**0.0.141 / 0175 / 0178**, backup content version 3 unchanged. **07.1 remains active**
for scoped list/mutation owners, issuance/responses, private blocking, Personal/Shared
transitions and retained UI. No whole acceptance row advances; GCP/deferred desktop
remain nonblocking.

The [budget pending sharing-list dependency](evidence/07.1-sharing-invitations.md)
now preserves saved sharing visibility, explicit recipient identity and expired
pending entries for management. **171 SQL cases**, **3,488 units**, **305 pure files
at four-metric 100%**, **125 components**, **seventeen static/build tasks** and
**twenty mutation smoke cases** pass. Versions are **0.0.141 / 0175 / 0178**, backup
content version 3 unchanged. **07.1 remains active** for scoped sharing-list and
cancellation transport/state, issuance/responses, private blocking, personal/shared
transitions and retained UI. No whole acceptance row advances; GCP/deferred desktop
remain nonblocking.

The [pending invitation cancellation dependency](evidence/07.1-invitation-cancel.md)
now preserves accepted membership while atomically revoking a pending invitation,
retiring matching notices and confirming exact retries. **195 SQL cases**, **3,451
units**, **304 pure files at four-metric 100%**, **125 components**, **seventeen
static/build tasks** and **twenty mutation smoke cases** pass. D1708 closes with
the failed exhaustive inventory control retained. Versions are **0.0.141 / 0175 /
0177**, backup content version 3 unchanged. **07.1 remains active** for pending
sharing-list visibility, issuance/responses, private blocking, durable command
ownership, personal/shared transitions and retained UI. No whole acceptance row
advances; GCP/deferred desktop remain nonblocking.

The [scoped invitation read](evidence/07.1-invitations-owner.md) now binds the
recipient through the existing platform boundary and owns immutable personal state.
**1,795 platform integrations**, **63 SQL cases**, **3,420 units**, **303 pure files
at four-metric 100%**, **125 components**, **seventeen static/build tasks** and
**twenty mutation smoke cases** pass. D1707 closes with both failed controls retained.
Versions remain **0.0.141 / 0175 / 0176**, backup content version 3 unchanged.
**07.1 remains active** for invitation commands, blocking/notifications, personal/shared
transitions and retained sharing UI. No whole acceptance row advances; GCP/desktop
remain nonblocking.

The [recipient invitation read](evidence/07.1-invitations-read.md) now uses explicit
recipient identity, excludes completed/expired invitations and keeps tokens private.
**125 SQL cases**, **3,420 units**, **303 pure files at four-metric 100%**, **125
components**, **seventeen static/build tasks** and **twenty mutation smoke cases**
pass. D1704-D1706 close with original findings retained. Versions are **0.0.141 /
0175 / 0176**, backup content version 3 unchanged. **07.1 remains active** for scoped
invitation transport/state, lifecycle commands, personal/shared transitions and
retained sharing UI. No whole acceptance row advances; GCP/desktop remain nonblocking.

The [durable member state dependency](evidence/07.1-member-state.md) now separates
historical confirmation from current authorized membership, preserves uncertainty
through denied replays and refreshes permission after self-loss. **1,753 platform
integrations**, **91 selected SQL cases**, **3,393 units**, **302 pure files at
four-metric 100%**, **125 components**, **seventeen static/build tasks** and **twenty
mutation smoke cases** pass. D1701-D1703 close with failed controls retained.
Versions remain **0.0.141 / 0169 / 0174**, backup content version 3 unchanged.
**07.1 remains active** for invitations, personal/shared transitions and retained
sharing UI, including mounted lifecycle/realtime composition. No whole acceptance
row advances; GCP/desktop remain nonblocking.

The [member transport and recovery-journal dependency](evidence/07.1-member-client-boundary.md)
now binds exact committed replies, isolates durable intent by project/account/budget,
and reads current membership with the existing budget revision. **1,731 platform
integrations**, **115 SQL cases**, **3,388 units**, **301 pure files at four-metric
100%**, **125 components**, **seventeen static/build tasks** and **twenty mutation
smoke cases** pass. D1697-D1700 close with original findings retained. Versions are
**0.0.141 / 0169 / 0174**, backup content version 3 unchanged. **07.1 remains active**
for mutation state ownership, invitations, personal/shared transitions and retained
sharing UI. No whole acceptance row advances; GCP/desktop remain nonblocking.

The [transactional member command dependency](evidence/07.1-member-commands.md)
now enforces role changes, owner-managed removal and hidden-list non-owner leave.
**112 SQL cases**, **3,387 units**, **301 pure files at four-metric 100%**, **125
components**, **seventeen static/build tasks** and **twenty mutation smoke cases**
pass. D1694-D1696 close with failed controls retained. Versions are **0.0.141 /
0169 / 0173**, backup content version 3 unchanged. **07.1 remains active** for
scoped durable mutation ownership, invitations, personal/shared transitions and
retained sharing UI. No whole acceptance row advances; GCP/desktop remain nonblocking.

Status: In progress for website/PWA **07.2 resumable provisioning**. The local 07.1 feature
scope has completed its recorded implementation checks. Accepted-member
reads/commands, pending invitation issuance/role/binding/cancellation, recipient consent/private
blocking, durable recovery, browser composition and retained sharing/notification/join UI are verified
within their individual local evidence scopes. Administrator invitation controls, copied delivery and configured email consent/recovery are locally
verified, as are Personal/Shared transitions, owner-assisted member reset and management-authority
owner recovery within their recorded local scopes. Guided email configuration is now locally verified. Managed join
proof, browser provisioning and the remaining phase acceptance retain their explicit pending scope. Existing identity, first-owner and membership
guards are the foundation. Broader phases 02-06 acceptance, native provisioning and later hosted/release
gates retain their pending scopes. GCP/deferred desktop do not block website continuation. No complete
Phase 07 or sharing/identity acceptance pass is claimed.

Decisions: L1, L5, L8, L13, L23, L37-L38, L47-L48. Evidence: R1, R3-R4, R8, R33-R35; X6, X14-X15.

## Outcome

A nontechnical owner can create a group and invite members without configuring SQL or an application server. Membership, instance administration, and service-management authority remain distinct.

## Incremental slices

### 07.1 Sharing and identity lifecycle

Implement budget invitations, acceptance, view/edit/owner permissions, member removal, co-owner rules, and last-owner protection. Disable public signup and test the one-time owner bootstrap. Display members by email without public profile requirements.

No-email flow: owner copies an expiring single-use link; member sets a password. Optional email uses the same authorization contract. Implement owner-assisted member reset with safe temporary-password handling and an explicit recovery path for the instance owner through proven management authority. Do not let a budget owner reset unrelated instance users.

Test used/expired/revoked links, duplicate invitations, concurrent acceptance, deleted accounts, role changes, lost sessions, and access revocation while actions/jobs are pending.

### 07.2 Resumable provisioning state machine

From the native side, implement the measured Management API contracts: organization selection, project creation/readiness, migrations, function deployment, Auth/Realtime settings, keys, Vault bootstrap, and initial owner creation. Store the generated database password and scoped management token in protected native storage; do not persist the project secret key after setup.

Persist nonsecret setup progress so a crash resumes the existing project rather than creating duplicates. Use proven idempotency contracts and reconcile uncertain results. Handle expired/missing permissions, unsupported endpoints, rate limits, failed migrations, partial function upload, and user cancellation without silently deleting a project containing data.

Use build-owned migration names/checksums and an instance version ledger. Upload a complete function set before switching versions; verify what atomicity the actual API provides. Protect concurrent owner upgrades with a durable lock/fencing strategy.

### 07.3 Guided UX and secure joins

First launch offers local mode, create group, and join group. Fit setup screens in a 1280x720 window and use plain-language progress. Keep owner setup within the agreed five user steps; include organization/token instructions and a measured first-time token-creation trial.

Join links place connection and invitation material in the fragment, validate HTTPS project origins and expected formats, show group identity, and ask before joining. Clear sensitive fragments after use and prevent logging/referrer leakage. Deep links must be validated as untrusted input and forwarded through single-instance handling.

Support pasted links and remembered-group switching. Test identical restored entity IDs in different groups and stale requests/subscriptions after switching. Budget removal clears only the relevant access, not unrelated group memberships.

### 07.4 Administration and availability

Implement owner/co-owner reconnection on another computer, disconnecting management rights, and documented organization handover. Token expiry blocks management operations, not ordinary group use. Show paused-project state and an authorized Resume action.

Implement opt-in/configured keep-alive layers: owner's desktop daily external activity with disclosed tray/autostart behavior, measured self-ping, and documented optional external scheduler. Keep the local-only app free of login autostart. Show last success and a four-day warning; do not claim scheduled database work alone prevents pauses.

Developer direction on 2026-10-16 defers the separate ten-day keep-alive
observations until migration implementation is complete, with 14.5 owning the
results. Implement and test scheduling/authorization locally here, preserving
hosted capacity for migration acceptance. Do not restart those long observations
during this phase or claim their outcomes from shorter feature checks.

### 07.5 Hosted acceptance

Run real zero-to-working setup, member web/desktop join, private-channel rejection, wrong-token permissions, resume, and interrupted deployment. Capture redacted contract evidence. Do not count local substitutes as hosted acceptance. Repeat on the release candidate with final routing/redirect settings.

## Gate

R1/R33 pass locally and hosted. Rights and recovery paths do not depend on the original owner's computer. Co-owner concurrency, setup resumption, group switching, and member-removal scenarios pass. Real credentials never enter fixtures or docs.
