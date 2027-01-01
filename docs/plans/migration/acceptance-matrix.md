# Acceptance and evidence matrix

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

The [website Home and Settings closure review](evidence/06.5-settings-closure.md)
verifies local 06.5 implementation and precise retained mappings, including Pacific
Time. The preference opener now preserves native return focus. **32 preferences
cases**, **38 adjacent Settings cases**, **125 components**, **32 visual pairs**,
**seventeen static/build tasks** and **twenty mutation smoke cases** pass. D1683 is
dismissed; D1686-D1688 close with original failures retained. D1684, D1672 and
unrelated findings remain open. Versions are **0.0.141 / 0169 / 0171**, backup content
version 3 unchanged. **Active website work is 07.1 sharing and identity lifecycle.**
Phase 06 and whole acceptance rows retain their broader incomplete scopes;
GCP/deferred desktop remain nonblocking.

The [safe device reset and remaining Settings cards](evidence/06.5-device-settings.md)
now reset only the current profile’s display record, preserve recovery/pending data,
and show honest later-feature availability. **3,349 units**, **299 pure files at
four-metric 100%**, **1,671 integrations**, **125 components**, **six encrypted recovery
cases**, **160 visual pairs** and **twenty mutation smoke cases** pass. The combined
browser graph has **71 passes/one Home timeout**; the exact Home case passes twice
unchanged in isolation, so D1684 remains open. All twelve reset cases pass.
Versions are **0.0.140 / 0169 / 0171**, backup content version 3 unchanged.
D1675-D1682 and D1685 close with findings retained. **06.5 remains active** for the
precise Settings closure audit, including D1683 and T0992’s Pacific Time state,
then website 07.1. No whole acceptance row advances; GCP/desktop remain nonblocking.

The [timezone Settings card](evidence/06.5-timezone-ui.md) now stages twelve
translated choices, preserves conflict drafts and exact uncertain retries, and
updates current-date presentation without resetting device preferences or financial
dates. **3,346 units**, **299 pure files at four-metric 100%**, **1,671 integrations**,
**117 components**, **60 combined browser cases**, **eight distinct encrypted recovery
cases across recorded runs**, **96 visual pairs** and **twenty mutation smoke cases**
pass in the stated scopes. D1663-D1671 and D1673-D1674 close with original failures retained;
D1672's intermittent restore-dialog reopening remains open. Versions are **0.0.139 /
0169 / 0171**, backup content version 3 unchanged. **06.5 remains active**: finish
safe device cleanup and retained later-feature settings cards, then continue the
website/PWA track. No whole acceptance row advances; GCP/desktop remain nonblocking.

The [durable timezone owner](evidence/06.5-timezone-owner.md) now preserves exact
pending account requests through reload/sign-out, blocks replacements until recovery
settles, and keeps current bootstrap authoritative after replay. Confirmed writes
stay distinct from later read failures. **3,346 units**, **299 pure files at
four-metric 100%**, **1,671 integrations**, **106 components** and **twenty mutation
smoke cases** pass across the recorded runs. D1660-D1662 close with original findings
preserved. Versions remain **0.0.138 / 0169 / 0171**, backup content version 3.
**06.5 remains active**: mount the retained timezone card, preserve conflict drafts
and current locale/today behavior, then continue personal settings and website/PWA.
No whole acceptance row advances; GCP/deferred desktop remain nonblocking.

The [versioned account-timezone dependency](evidence/06.5-account-timezone.md)
now supplies a strict current-user transaction, exact receipts and a compatible
bootstrap settings version. Authorization, conflicts, no-ops, rollback, concurrent
requests and immutable recovery capture are verified. **3,346 units**, **299 pure
files at four-metric 100%**, **1,648 integrations**, **101 distinct SQL cases/seven
files**, **106 components** and **twenty mutation smoke cases** pass across the
recorded runs. D1657-D1659 close with failures retained. Versions are **0.0.138 /
0169 / 0171**, backup content version 3 unchanged. **06.5 remains active**: implement
the durable timezone session owner and retained settings control, then remaining
personal settings and the website/PWA track. No whole acceptance row advances;
GCP/deferred desktop validation remain nonblocking.

The [Date Format settings and presentation](evidence/06.5-date-format-ui.md)
now preserve the retained card, staged Short/Medium/Long choices, scoped saves and
translated examples across budgeting screens and encrypted reports. Startup waits
for the current locale and its settings catalog; accessible native controls retain
the selected value. **3,332 units**, **298 pure files at four-metric 100%**,
**1,645 integrations**, **106 components**, **74 distinct browser cases**, **64
visual pairs** and **twenty mutation smoke cases** pass across the documented runs.
D1639-D1656 close with original findings and failures retained. Versions are
**0.0.138 / 0169 / 0170**, backup content version 3 unchanged. **06.5 remains active**:
implement account timezone, then remaining personal settings and the website/PWA
track. No whole acceptance row advances; GCP/deferred desktop remain nonblocking.

The [date-format persistence dependency](evidence/06.5-date-format-persistence.md)
now validates optional short/medium/long device choices and preserves them through
encrypted capture and explicit recovery adoption. Older omissions stay compatible;
only explicit capture supplies the effective short default. **3,323 units**, **298
pure files at four-metric 100%**, **1,645 integrations**, **70 SQL cases**, **102
components**, **six encrypted browser recovery cases** and **twenty mutation smoke
cases** pass. D1638 closes with its original inventory failure preserved. Versions
are **0.0.137 / 0169 / 0170**; backup content version 3 is unchanged. **06.5 remains
active**: mount the date-format control and apply its choice at display boundaries,
then complete timezone and remaining personal settings. No whole acceptance row
advances; GCP/deferred desktop validation remain nonblocking.

The [confirmed balance notifications](evidence/06.5-balance-feedback.md) now
subscribe to own committed occurrence receipts for the active budget. They preserve
500 ms settling, authoritative before/after amounts, replay suppression and scoped
cleanup, with translated four-second feedback and retained presentation. Verification
includes **3,314 units**, **298 pure files at four-metric 100%**, **1,645 platform
integrations**, **102 components**, **14 browser cases**, **64 visual comparisons**,
**seventeen static/build tasks** and **twenty mutation smoke cases**. D1627-D1637
close with original findings and failed evidence retained. Versions are **0.0.137 /
0169 / 0168**, backup content version 3 unchanged. **06.5 remains active**: complete
personal settings, then continue the website/PWA dependencies. Later bank and receipt
sources retain phases 09 and 10 respectively. No whole acceptance row advances.
GCP and deferred desktop checks remain nonblocking.

The [authoritative balance receipts](evidence/06.5-balance-receipts.md)
now carry each changed account's locked pre-write balance alongside its committed
entity. Exact replay preserves the original values after later writes. All **3,308
units**, **297 pure files at four-metric 100%**, **1,633 platform integrations**,
**420 distinct SQL cases/nine files**, **98 components**, **seventeen static/build tasks**
and **twenty mutation smoke cases** pass across the documented runs. D1626 closes
with its original parser failure preserved. Versions are **0.0.136 / 0169 / 0168**;
backup content version 3 is unchanged. **06.5 remains active**: connect confirmed
own-write notifications, then complete personal settings and the website/PWA track.
This is a receipt dependency, not a completed notification surface. No whole
acceptance row advances; GCP/desktop remain nonblocking.

The [mounted Home dashboard and destinations](evidence/06.5-home-ui.md) now use
scoped summaries, retained cards and immediate per-device preferences. Encrypted
capture and explicit recovery adoption preserve the saved destination. Verified
checks include **3,307 units**, **297 pure files at four-metric 100%**, **1,633 platform
integrations**, **94 SQL cases**, **98 components**, **22 current browser cases**,
retained visual comparisons and **twenty mutation smoke cases**. D1615-D1625 close
with original findings and failed evidence preserved. Versions are **0.0.136 /
0167 / 0168**, backup content version 3 unchanged. **06.5 remains active**: continue
own committed balance-change notifications, then remaining personal settings and
the website/PWA dependencies. No whole acceptance row advances; GCP/desktop remain
nonblocking.

The [Home platform owner](evidence/06.5-home-ownership.md) now validates scoped
reads, publishes immutable summaries and clears private state on cancellation,
permission loss or lifetime retirement. All **3,303 units**, **296 pure files at
four-metric 100%**, **1,631 platform integrations**, **43 SQL cases**, **89 components**,
**seventeen static/build tasks** and **twenty mutation smoke cases** pass. D1612-D1614
are resolved with original failures preserved. Versions remain **0.0.135 / 0167 /
0164**. **06.5 remains active**: compose the owner into the browser session, port
retained Home cards and saved destinations, then finish balance-change notifications
and personal settings. No whole acceptance row advances; GCP/desktop are nonblocking.

The [Home read dependency](evidence/06.5-home-read.md) now returns authorized recent
receipts, lists and recipes plus personally owned theme/icon names in one stable
snapshot. All **3,302 units**, **296 pure files at four-metric 100%**, **41 SQL
cases**, **89 components**, **seventeen static/build tasks** and **twenty mutation
smoke cases** pass. D1610's invalid revocation fixture is corrected with the original
failure retained; D1611 aligns merchant whitespace fallback. Versions are **0.0.135 / 0167 / 0164**. **06.5 remains active**:
scoped platform dispatch/read ownership and mounted Home are next, followed by saved
destinations, balance-change notifications and remaining personal settings. No whole
acceptance row advances; GCP and deferred desktop checks remain nonblocking.

The [manual History audit and 06.4 review](evidence/06.4-history-creation-audit.md)
map A116 precisely to existing scheduled Resolve/Delete behavior. Fresh **164 SQL
cases/four files** pass; D1609 corrects the inaccurate independent-editor gap with
original findings preserved. Local website/PWA 06.4 implementation and mappings
are verified. **Active work is now 06.5: Home and shared settings.** Continue its
retained dashboard, aggregates, balance-change notification and personal settings
through the existing platform boundary. Versions remain **0.0.135 / 0166 / 0164**.
Phase 06 remains In progress; no whole acceptance row advances. Hosted/device/release and
later receipt/matching obligations keep their existing owners.

The [durable grouped planning owner](evidence/06.4-occurrence-batch-ownership.md)
now journals original batches, validates entire receipts and recovers exact requests
after lost replies and newer reads. All **3,283 units**, **295 pure files at four-metric
100%**, **1,599 platform integrations**, **114 SQL cases/three files**, **89 components**,
**seventeen static/build tasks** and **twenty mutation smoke cases** pass. A078's
grouped amount/rank/date mappings are verified locally. Versions remain **0.0.135 /
0166 / 0164**. Phase 06.4 stays In progress; no whole acceptance row advances.
Continue the exact A116 manual History audit and any remaining behavior, then 06.5
and the website/PWA track. D1605/D1437 and unrelated findings remain open.

The [atomic grouped planning SQL](evidence/06.4-occurrence-batch-sql.md) now applies
explicit amount/rank/date patches together, preserves actual financial rows and
replays existing Planner receipts through a shared transaction engine. All **121
SQL cases/three files**, **89 components**, **seventeen static/build tasks** and
**twenty mutation smoke cases** pass. All **295 pure files** exactly match the
previously verified four-metric 100% sources; no new unit run is claimed. D1607/D1608
close; D1605/D1437 remain open. Versions are **0.0.135 / 0166 / 0164**. Continue batch
durable ownership, A116 manual History and 06.5. Phase 06.4 remains In progress;
no whole acceptance row advances and the website/PWA track continues.

The [grouped original intent](evidence/06.4-occurrence-batch-intent.md) now pins
complete affected originals, preserves untouched fields and shares those protections
with existing Planner moves. All **3,268 units**, **295 pure files at four-metric
100%**, **1,576 platform integrations**, **50 Planner SQL cases**, **89 components**
and **twenty mutation smoke cases** pass. D1606 closes; D1605/D1437 remain open.
The batch SQL transaction and durable owner remain next, then A116 manual History
and 06.5. Phase 06.4 stays In progress; no whole acceptance row advances. Versions
remain **0.0.135 / 0165 / 0164**. Continuous website/PWA work continues.

The [grouped occurrence contract](evidence/06.4-occurrence-batch-contract.md)
now defines explicit amount, rank, pay-on and paid-date patches with strict target,
version and receipt correlation. All **3,229 units**, **293 pure files at four-metric
100%**, **1,576 platform integrations**, **89 components** and **twenty mutation
smoke cases** pass. D1604 closes with original failed coverage evidence retained. D1605 retains the
two interrupted smoke runs; the final repeat passes without runtime or deadline changes.
This is a verified core dependency: original-row intent, SQL atomicity and durable
ownership remain next before A078 is complete. A116 manual History follows.
Phase 06.4 stays In progress; no whole acceptance row advances. Versions remain
**0.0.135 / 0165 / 0164**. Continue the website/PWA track through 06.5 and beyond.

The [06.4 mounted disposal and retained recovery](evidence/06.4-budget-disposal-ui.md)
now reviews populated records, exposes current blockers, preserves original uncertain
retries and offers deleted-budget backups without a live budget or recovery-key read.
Complete encrypted archives restore exact balances and image bytes in fresh browsers.
All **3,172 units**, **292 pure files at four-metric 100%**, **1,576 platform integrations**,
**127 SQL cases/seven files**, **52 distinct browser cases/four files**, **89 components**,
static/build and **twenty mutation smoke cases** pass across the documented runs.
D1599–D1603 close with original findings and failures preserved. Versions are
**0.0.135 / 0165 / 0164**, backup content version 3 unchanged. Phase 06.4 remains In
progress; no whole acceptance row advances. Continue A078 grouped amount/date fields
and A116 manual History, then 06.5 and the website/PWA track. Real hosted deployment
and deferred desktop validation are not claimed by these local service-peer tests.

The [06.4 reviewed disposal transaction](evidence/06.4-budget-disposal-write.md)
now deletes populated budgets with current sole-owner, root/revision/resource checks,
exact replay, ordered financial cleanup and rollback. Existing encrypted recovery,
backup/download pins and unrelated personal resources remain protected. All **3,172
units**, **292 pure files at four-metric 100%**, **1,573 platform integrations**,
**200 distinct SQL cases/nine files**, **89 components**, static/build and **twenty
mutation smoke cases** pass across the documented runs. D1591/D1596/D1597 close; D1598 is dismissed,
with original findings and failed evidence retained. Versions are **0.0.134 / 0163 /
0164**, backup content version 3 unchanged. Mounted confirmation, retained recovery
and full archive/image recovery remain next before A078/A116 and 06.5. Phase 06.4
stays In progress; no whole acceptance row advances. Continue the website/PWA track.

The [06.4 independent-resource review](evidence/06.4-budget-disposal-review.md)
adds a budget-bound resource fingerprint to the owner-only deletion review. It
captures independently changing files, pins, generations, jobs, schedules and
notification delivery state without exposing their contents. All **3,171 units**,
**292 pure files at four-metric 100%**, **1,573 platform integrations**, **56 SQL
cases/six files**, **89 components**, **seventeen static/build tasks** and **twenty
mutation smoke cases** pass. Versions are **0.0.134 / 0162 / 0161**, backup content
version 3 unchanged. The populated-delete command must still consume and recheck
the review atomically. D1591/D1437 remain open; Phase 06.4 stays In progress and no
whole acceptance row advances. Continue the disposal transaction and mounted
retained recovery before A078/A116 and 06.5, then the website/PWA track.

The [06.4 retained recovery dependency](evidence/06.4-retained-budget-recovery.md)
now preserves current deleting-owner authority and exposes scoped, paginated
retained-budget discovery. Existing holds, encrypted snapshot material, image pins
and retirement protections remain enforced. All **3,170 units**, **292 pure files
at four-metric 100%**, **1,573 platform integrations**, **112 distinct SQL cases/
eight files**, **89 components**, **seventeen static/build tasks** and **twenty
smoke cases** pass across the recorded runs. D1594/D1595 close with failed evidence
preserved. Versions are **0.0.134 / 0160 / 0161**, backup content version 3. The
populated-delete command and mounted recovery entry remain pending; continue their
transactional implementation before A078/A116. D1591/D1437 remain open. Phase 06.4
stays In progress, no whole acceptance row advances, and website/PWA work continues.

The [06.4 whole-budget deletion review](evidence/06.4-budget-deletion-read.md)
now returns owner-only financial/resource counts through strict shared schemas,
a stable SQL snapshot and scoped adapter dispatch. All **3,148 units**, **291 pure
files at per-file four-metric 100%**, **1,562 platform integrations**, **65 SQL cases/
five files**, **89 components**, **seventeen static/build tasks** and **twenty
smoke cases** pass. D1592/D1593 close with failed receipts preserved. Versions are
**0.0.134 / 0159 / 0155**. Populated deletion remains blocked by the existing
empty-only command. Continue retained-recovery authority/discovery, transactional
resource handling and mounted review before A078/A116. D1591/D1437 remain open;
Phase 06.4 stays In progress and no whole acceptance row advances. Website/PWA
implementation continues.

The [populated-disposal audit](evidence/06.4-budget-disposal-audit.md) records the
confirmed requirement to keep encrypted backups recoverable after deleting live
budget data. Current populated deletion remains unimplemented. D1591 traces a
linked-cascade guard failure; ordered receipt-posting removal succeeds in disposable
probes without changing production guards. Continue the authorized disposal review,
transactional resource handling, retained recovery authority and mounted lifecycle.
This is preparation, not a passing feature gate. Phase 06.4 remains In progress;
versions **0.0.134 / 0158 / 0155** stay unchanged and website/PWA work continues.

The [06.4 independent flow requests](evidence/06.4-flow-independent-writes.md)
now verify both concurrent account/category updates and reviewed deletions with
exact financial readback, permission refusal, conflict recovery and replay under
both SQL isolation levels. All **eight new SQL cases** and **eight final static/build
tasks** pass. Production source is unchanged; prior unit, platform, component and
smoke evidence is explicitly carried forward. D1588–D1590 preserve corrected test
and verification findings. Continue populated-budget disposal, A078 grouped fields
and A116 manual History. D1437 remains open; matching stays in 09.4. Phase 06.4
remains In progress and versions **0.0.134 / 0158 / 0155** are unchanged. No whole
acceptance row advances; continuous website/PWA work continues.

The [06.4 narrow flow-reference reads](evidence/06.4-flow-reference-read.md)
now cover A091/A092 through the complete authorized collection and shared pure
selection. All **3,131 units**, **290 pure files at per-file four-metric 100%**,
**1,551 platform integrations**, **39 SQL cases/two files**, **89 components**,
**seventeen static/build tasks** and **twenty smoke cases** pass. D1586 corrects
populated-budget disposal to an explicit implementation gap; the empty-only guard
remains. Continue independent concurrent flow-write assertions, complete disposal,
A078 grouped fields and A116 manual History. D1437 stays open and matching remains
in 09.4. Phase 06.4 is In progress; versions **0.0.134 / 0158 / 0155** are unchanged.
No whole acceptance row advances; continuous website/PWA implementation continues.

The [exact retained bulk mapping](evidence/06.4-bulk-behavior-mapping.md) audits
all **nine T0088** and **sixteen T0111** cases against bound source and current
contracts. A091/A092 and A094/A095 are verified; exact independent multi-request
readback, populated-budget disposal, A078 grouped fields and remaining manual
History work still require their explicit evidence. D1437 remains open; matching/confirmation
stays with 09.4. This is a documentation audit, not a new passing runtime gate.
Phase 06.4 remains In progress, with versions **0.0.134 / 0158 / 0155** unchanged.

The [06.4 account replacement owner](evidence/06.4-flow-account-replacement-owner.md)
now dispatches strict commands, retains exact uncertain originals, serializes
same-budget writes and reloads complete state after empty and nonempty commits.
Actual SQL lost-reply/recreated-owner recovery preserves exact balances and never
applies the contribution twice. All **3,115 units**, **289 pure files at per-file
four-metric 100%**, **1,538 platform integrations**, **60 SQL cases/two files**,
**89 components**, **seventeen static/build tasks** and **twenty smoke cases** pass.
Versions remain **0.0.134 / 0158 / 0155**. Continue exact T0088/T0111 mappings, D1437
and remaining manual/bulk requirements. Phase 06.4 remains In progress; no whole
acceptance row advances. Website/PWA work continues.

The [06.4 original account replacement intent](evidence/06.4-flow-account-replacement-intent.md)
now pins complete necessary parents/postings, matches exact committed parent and
net account membership, and shares existing posting rules with combined Save.
All **3,109 units**, **289 pure files at per-file four-metric 100%**, **1,504 platform
integrations**, **94 SQL cases/two files**, **89 components**, **seventeen static/build
tasks**, the **eight-task final follow-up** and **twenty smoke cases** pass.
Versions remain **0.0.134 / 0158 / 0155**. Continue A094 adapter dispatch and durable
ownership, then exact T0088/T0111 mappings and D1437. Phase 06.4 remains In progress;
no whole acceptance row advances. Website/PWA work continues.

The [06.4 atomic account replacement](evidence/06.4-flow-account-replacement-sql.md)
now replaces primary and transfer references while moving only changed live
manual contributions, preserving overrides and frozen History, and refusing
protected or invalid contexts atomically. All **358 distinct SQL cases/11 files**,
**3,052 units**, **287 pure files at per-file four-metric 100%**, **1,504 platform
integrations**, **89 components**, **seventeen static/build tasks** and **twenty
smoke cases** pass. D1582 through D1585 close with original failures retained.
Versions are **0.0.134 / 0158 / 0155**. Continue A094 original-intent preparation,
adapter dispatch and ownership, then exact T0088/T0111 mappings and D1437.
Phase 06.4 remains In progress; no whole acceptance row advances. Website/PWA work continues.

The [06.4 durable category replacement owner](evidence/06.4-flow-category-replacement-owner.md)
now dispatches strict commands, preserves exact original retries and reloads
complete state after nonempty or empty commits. All **3,027 units**, **286 pure
files at per-file four-metric 100%**, **1,504 platform integrations**, **54 actual
SQL cases/three files**, **89 components**, **seventeen static/build tasks** and
**twenty mutation/recovery smoke cases** pass. D1581 closes with its original
fixture failure retained. Versions remain **0.0.134 / 0157 / 0155**. Continue A094
account references, then exact T0088/T0111 mappings and D1437. Phase 06.4 remains
In progress; no whole acceptance row advances. Website/PWA implementation continues.

The [06.4 atomic category replacement](evidence/06.4-flow-category-replacement-sql.md)
replaces complete base-flow references with current authority, exact replay,
positive empty receipts and unchanged payments, balances, overrides and History.
All **332 distinct SQL cases/twelve files**, **3,021 units**, **286 pure files at
per-file four-metric 100%**, **1,472 platform integrations**, **89 components**,
**seventeen static/build tasks** and **twenty mutation/recovery smoke cases** pass.
D1577 through D1580 close with original failures preserved. Versions are
**0.0.134 / 0157 / 0155**. Continue A095 dispatch and original request ownership,
then A094 and exact T0088/T0111 mappings with D1437. Phase 06.4 remains In progress;
no whole acceptance row advances. Continuous website/PWA implementation remains active.

The [06.4 bulk category replacement preparation](evidence/06.4-flow-category-replacement-intent.md)
pins complete original parents and same-direction categories, rejects unrelated
saved changes and gives empty successes a durable positive revision. All **3,021
units**, **286 pure files at per-file four-metric 100%**, **1,472 platform
integrations**, **89 components**, **seventeen static/build tasks** and **twenty
mutation/recovery smoke cases** pass. D1576 closes the draft receipt mismatch with
its original failing control retained. Versions remain **0.0.134 / 0156 / 0155**.
Continue A095's atomic SQL and ownership, then A094 and exact T0088/T0111 mappings
with D1437. Phase 06.4 remains In progress; no whole acceptance row advances.
Continuous website/PWA implementation remains active.

The [06.4 explicit History deletion UI](evidence/06.4-history-deletion-ui.md)
now confirms removal in English and Spanish from History and report inspection,
preserving balances, payments, closed occurrences and original uncertain retries.
All **2,987 units**, **285 pure files at per-file four-metric 100%**,
**1,472 platform integrations**, **89 components**, **seventeen static/build
tasks**, **58 History/Undo browser regressions** and **twenty mutation/recovery
smoke cases** pass. **32 distinct deletion browser cases** have passing evidence
across the recorded runs. D1567 through D1575 close with original findings and
failures retained. Versions are **0.0.134 / 0156 / 0155**. Continue A094/A095,
exact T0088/T0111 mappings and D1437. Phase 06.4 remains In progress and no whole
acceptance row advances. Continuous website/PWA implementation remains active.

The [06.4 durable History deletion owner](evidence/06.4-history-deletion-owner.md)
now dispatches strict commands, retains exact original retry context and reloads
complete state after a committed tombstone. Presentation keeps the ordinal closed
without inventing canonical financial rows. All **2,976 units**, **285 pure files
at per-file four-metric 100%**, **1,472 platform integrations**, **232 actual
SQL cases/seven files**, **82 components**, **seventeen static/build tasks** and
**twenty mutation/recovery smoke cases** pass. D1564 through D1566 close with
original failures retained. Versions remain **0.0.133 / 0156 / 0155**. Mount the
bilingual confirmation next. A119/T0106 and Phase 06.4 remain In progress;
no whole acceptance row advances. Website/PWA implementation continues.

The [06.4 atomic History deletion dependency](evidence/06.4-history-deletion-sql.md)
implements current-authority checks, exact replay, unchanged balances and preserved
actual payments/closed ordinals. Later amount/timing edits and schedule/flow removal
retain those effects. All **702 database cases/seventeen files**, **2,963 units**,
**285 pure files at per-file four-metric 100%**, **1,448 platform integrations**,
**82 components**, **seventeen static/build tasks** and **twenty mutation/recovery
smoke cases** pass. D1557 through D1563 close with original failures retained.
Versions are **0.0.133 / 0156 / 0155**. Continue adapter dispatch, durable exact
retry ownership and bilingual mounted confirmation. A119/T0106 and Phase 06.4
remain In progress; no whole acceptance row advances. Website/PWA remains active.

The [06.4 removed-History closure dependency](evidence/06.4-history-closure.md)
preserves closed ordinals without fabricating History, rejects concurrent live
History at removed positions and recovers the state through content version 3.
Existing version-1/version-2 captures retain their bytes and strict codecs.
All **2,963 units**, **285 pure files at per-file four-metric 100%**, **427 broad
database cases**, **36 final database controls**, **1,448 platform integrations**,
**82 components**, **seventeen static/build tasks** and **twenty mutation/recovery
smoke cases** pass. D1553 through D1556 close in their verified scopes. Versions
are **0.0.133 / 0154 / 0155**. Continue the public atomic A119/T0106 deletion command,
mutation ownership and bilingual confirmation. Phase 06.4 stays In progress; no
whole acceptance row advances. Website/PWA implementation remains active.

The [06.4 explicit History deletion preparation](evidence/06.4-history-deletion-intent.md)
pins the original complete archive and reviewed revision, rejects protected or
mismatched payments and correlates the exact committed tombstone. All **2,950 units**,
**285 pure files at per-file four-metric 100%**, **1,448 platform integrations**,
**82 components**, **seventeen static/build tasks** and **twenty mutation/recovery
smoke cases** pass. D1552 closes the corrected unused binding. Versions remain
**0.0.133 / 0152 / 0153**. Continue atomic deletion with preserved closed positions,
backup/restore, mutation ownership and bilingual confirmation. A119/T0106 and
Phase 06.4 remain In progress; no whole acceptance row advances. Website/PWA
implementation continues.

The [06.4 mounted report exports](evidence/06.4-report-export-ui.md) now provide
protected Planner/History CSV and XLSX downloads for readable viewers, editors
and owners. Complete filtered captures, visible columns, bilingual exact values,
cancellation and scope loss pass **26 Chromium/WebKit journeys**. All **2,922
units**, **283 pure files at per-file four-metric 100%**, **1,448 platform cases**,
**82 components**, **52 native delivery cases**, **sixteen existing feature
regressions** and **twenty mutation/recovery smoke cases** pass. D1519/D1520 and
D1546 through D1551 close in their recorded scopes; D1194, D1528 and D1531 remain
open. Frontend/migrations are **0.0.133 / 0152 / 0153**. Continue A119/T0106,
A094/A095, T0088/T0111 and their remaining manual/bulk dependencies. Phase 06.4
stays In progress; no whole acceptance row advances. Website/PWA remains active.

The [06.4 production report owner](evidence/06.4-report-consumer.md) composes
read-bound ephemeral enrollment, a disposable Vite Worker and verified single-use
downloads. All **2,921 units**, **283 pure files at per-file four-metric 100%**,
**1,448 platform integrations**, **78 components**, **52 native delivery cases**
and **twenty mutation/recovery smoke cases** pass. Exact dependency documentation
replacement preserves notices and the unchanged privacy gate. D1537 through D1545
close in their recorded scopes; D1194 and D1531 remain open. Frontend/migrations
are **0.0.132 / 0152 / 0153**. Mount Planner/History controls and verify complete
localized captures next. Phase 06.4 stays In progress; no whole acceptance row
advances. Continuous website/PWA implementation remains active.

The [06.4 bounded CSV source](evidence/06.4-report-csv.md) captures complete
report values and streams UTF-8 loans into the existing protected archive path.
Unicode scalars, exact money, quoting and missing-versus-zero values survive
actual saved-file recovery in both engines. All **2,912 units**, **281 pure files
at per-file four-metric 100%**, **1,402 platform integrations**, **78 components**
and **42 final native delivery cases** pass. The first native run repeats D1194
before unchanged focused and full replays pass; the uncertainty remains open.
Mounted Planner/History controls and production Worker composition remain next.
Versions remain **0.0.131 / 0152 / 0153**; Phase 06.4 stays In progress and no
whole acceptance row advances.

The [06.4 protected workbook writer](evidence/06.4-report-workbook.md) retains
Planner/History spreadsheet values, sections and styling with explicit text
preservation, exact large money and bounded plaintext loans for encryption.
All **2,911 units**, **281 pure files at per-file four-metric 100%**, **1,384
platform integrations**, **78 components**, **38 final Chromium/WebKit delivery
cases** and **twenty smoke cases** pass. Independent XML verification checks
4,099 records. The initial broad browser run reproduces D1194 before focused
and full replays pass; that uncertainty remains open. D1531 retains a separate
published-bundle concern. Mounted controls and bounded CSV encoding remain next.
Frontend/migrations stay **0.0.131 / 0152 / 0153**. Phase 06.4 remains In progress;
D1519/D1520 retain mounted obligations and no whole acceptance row advances.

The [06.4 single-use report delivery](evidence/06.4-report-delivery.md) adds an
explicit report profile with a fixed generic ZIP name while preserving existing
backup offers. Both browser engines save and independently recover small and
16 MiB protected reports; all **34 native download cases**, **2,885 units**,
**1,377 platform integrations**, **78 components** and **twenty smoke cases**
pass. All **280 pure files** reach per-file four-metric 100%. Frontend advances
to **0.0.131**, with migrations **0152 / 0153** unchanged. D1529 closes a fixture
synchronization error; D1528 records a separate unchanged mutable-input candidate.
Continue XLSX writing and mounted Planner/History XLSX/CSV controls. D1519/D1520
retain mounted obligations, and Phase 06.4 stays In progress without advancing
a whole acceptance row.

The [06.4 protected report packaging](evidence/06.4-report-package.md) adds
bounded encrypted staging, complete hashes, strict ZIP assembly and full native
readback. All **2,884 units/253 files**, **280 pure files at per-file four-metric
100%**, **1,371 platform integrations**, **seventeen static/build tasks**,
**78 components** and **24 Chromium/WebKit cases** pass. Independent recovery
uses only the copied protected identity and passphrase to recover the full
16,777,217-byte document and metadata. Inventory is **1,705 handwritten files**;
versions remain **0.0.130 / 0152 / 0153**. D1524 through D1527 close in their
verified scopes. Continue the single-use report download profile and mounted
Planner/History XLSX/CSV exports. Phase 06.4 remains In progress; no whole
acceptance row advances. Continuous website/PWA implementation stays active.

The [06.4 protected report archive profile](evidence/06.4-report-archive.md)
adds strict encrypted metadata and three-entry ZIP64 framing. Backup entry limits
remain unchanged. All **2,882 units/253 files**, **280 pure files at per-file
four-metric 100%**, **1,354 platform integrations**, **seventeen static/build
tasks** and **78 components** pass. Inventory is **1,699 handwritten files**;
versions remain **0.0.130 / 0152 / 0153**. Independent ZIP verification checks the
16,782,893-byte synthetic framing fixture. D1523 closes a test-fixture type error.
Encrypted staging, full content readback and mounted XLSX/CSV delivery remain
next; D1519/D1520 retain those mounted obligations. Phase 06.4 stays In progress,
with no whole acceptance row advanced. Website/PWA implementation continues.

The [06.4 streaming report encryption](evidence/06.4-report-encryption.md)
dependency adds bounded plaintext ownership, standard age output and cancellation.
All **2,849 units/252 files**, **277 pure files at per-file four-metric 100%**,
**1,354 platform integrations**, **seventeen static/build tasks**, **78 components**
and **four Chromium/WebKit Worker cases** pass. An independent age command recovers
all **16,777,217 synthetic bytes** exactly. Inventory is **1,694 handwritten files**;
versions remain **0.0.130 / 0152 / 0153**. D1522 closes the draft's premature
plaintext clearing. Protected report archive packaging and mounted Planner/History
XLSX/CSV exports remain next; D1519/D1520 retain those delivery obligations.
Phase 06.4 remains In progress, with no whole acceptance row advanced.
Continuous website/PWA implementation remains active.

The [06.4 reporting table preparation](evidence/06.4-report-table.md) adds typed
Planner/History export values and protected CSV serialization. All **2,833 units/
251 files**, **276 pure files at per-file four-metric 100%**, **seventeen static/
build tasks**, **78 components** and **twenty mutation/recovery smoke cases** pass.
An independent parser recovers **1,025 synthetic CSV records** with exact text
and currency values. Inventory is **1,689 handwritten files**; versions remain
**0.0.130 / 0152 / 0153**. D1521 closes the malformed-cell test fixture. D1519/D1520
retain mounted-delivery obligations despite passing preparation regressions.
Continue platform encryption/delivery and Planner/History XLSX/CSV controls;
PDF consumers retain their assigned feature scope. Phase 06.4 remains In progress,
with no whole acceptance row advanced. Website/PWA implementation continues.

The [06.4 mounted cashflow diagram](evidence/06.4-report-sankey-ui.md) adds scoped
Sankey settings, responsive details, retained drawing and shared committed actions.
All **2,780 units/250 files**, **272 pure files at per-file four-metric 100%**,
**seventeen static/build tasks**, **78 components**, **twenty distinct Sankey cases
across the recorded browser runs**, **fourteen cashflow regressions** and
**twenty mutation/recovery smoke cases** pass.
Seventy-two matched views pass 12,600 comparisons with zero geometry difference;
native emulated double taps pass in both engines. Inventory is **1,684 handwritten
files**; versions are **0.0.130 / 0152 / 0153**. D1493/D1504/D1505/D1509/D1510/D1512
and D1513 through D1517 close in their verified scopes. The broader PWA run retains
D1518's separately reproduced WebKit update-dismissal failure and its expected
installation skip; it is not an all-passing broad run. D1519/D1520 record retained
CSV findings for the following encrypted-export slice. Continue protected report
delivery and remaining manual/bulk work. Phase 06.4 remains In progress; no whole
acceptance row advances. Continuous website/PWA implementation remains active.

The [06.4 Sankey drawing preparation](evidence/06.4-report-sankey-drawing.md)
adds immutable drawing copies, retained sizing/colors and exact localized labels.
All **2,767 units/249 files**, **270 pure files at per-file four-metric 100%**,
**seventeen static/build tasks**, **71 components** and **twelve Chromium/WebKit
category/cashflow regressions** and **twenty mutation/recovery smoke cases** pass.
Sixteen extracted reference scenarios match
all 1,048 numerical comparisons and node colors. Inventory is **1,677 handwritten
files**; versions remain **0.0.129 / 0152 / 0153**. D1511 preserves coverage timing
uncertainty; D1512 records a retained subcategory total changing with visibility.
Sankey findings retain mounted obligations. Continue mounted UI, encrypted
exports and remaining manual/bulk work. Phase 06.4 remains In progress; no whole
acceptance row advances. Continuous website/PWA implementation remains active.

The [06.4 Sankey graph preparation](evidence/06.4-report-sankey.md) preserves
exact visible amounts, original frozen rows and independent branches across all
**512 level/detail combinations**. All **2,752 units/248 files**, **267 pure files
at per-file four-metric 100%**, **seventeen static/build tasks**, **71 components**,
**twelve Chromium/WebKit category/cashflow regressions** and **twenty mutation/
recovery smoke cases** pass. Inventory is **1,672 handwritten files**; versions
remain **0.0.129 / 0152 / 0153**. D1493/D1504/D1505/D1509/D1510 retain mounted
Sankey obligations. Continue drawing and mounted UI, encrypted exports and
remaining manual/bulk work. Phase 06.4 remains In progress; no whole acceptance
row advances. Continuous website/PWA implementation remains active.

The [06.4 mounted cashflow bars](evidence/06.4-report-cashflow-ui.md) add paired
stacks, responsive details, net trend, scoped settings and shared committed
actions while retaining exact amounts and frozen History. All **2,731 units/247
files**, **266 pure files at per-file four-metric 100%**, **seventeen static/build
tasks**, **71 components**, **62 distinct report/offline browser cases across the
recorded runs** and **twenty mutation/recovery smoke cases** have passing evidence.
Forty-eight matched chart pairs, twelve tooltip pairs and both-engine native
emulated touch checks pass. Inventory is **1,670 handwritten files**; versions are
**0.0.129 / 0152 / 0153**. D1494, D1497 through D1503, D1506 and D1508 close in their
recorded scopes. Continue Sankey, including D1493/D1504/D1505, then encrypted
exports and remaining manual/bulk work. Phase 06.4 remains In progress; no whole
acceptance row advances. Continuous website/PWA implementation remains active.

The [06.4 cashflow drawing preparation](evidence/06.4-report-cashflow-drawing.md)
preserves original event identities, exact amounts, aggregate-only blocks and
separate bar/net scaling. All **2,723 units/247 files**, **262 pure files at
per-file four-metric 100%**, **seventeen static/build tasks** including **63
components**, **twelve unresolved Chromium/WebKit regressions** and **twenty
Chromium mutation/recovery smoke cases** have passing evidence. Forty-two
extracted reference scenarios match across 25,740 numerical comparisons.
Inventory is **1,660 handwritten files**; versions remain **0.0.128 / 0152 / 0153**.
D1495 records corrected verification orchestration; D944's repeated combined-run
timeout and D1496's category paid-marker candidate remain open. D1493/D1494 still
require mounted cashflow correction. Continue cashflow bars/Sankey, encrypted
exports and remaining manual/bulk work. Phase 06.4 remains In progress; no whole
acceptance row advances. Continuous website/PWA implementation remains active.

The [06.4 cashflow report preparation](evidence/06.4-report-cashflow.md)
reuses shared period totals and navigation while preserving original frozen rows,
scoped visibility and distinct schedule identities. All **2,714 units/246 files**,
**260 pure files at per-file four-metric 100%**, **seventeen static/build tasks**
including **63 components**, and **twenty Chromium mutation/recovery smoke cases**
pass. Two static tasks use cache. Inventory is **1,656 handwritten files**;
frontend/shared/hosted migrations remain **0.0.128 / 0152 / 0153**. D1493/D1494
record reproduced retained headline-filtering and stack-key defects; their mounted
corrections remain pending. Continue cashflow drawing/bars/Sankey, encrypted
downloads and remaining manual/bulk obligations. Phase 06.4 remains In progress;
no whole acceptance row advances. Continuous website/PWA work remains active.

The [06.4 mounted unresolved report](evidence/06.4-report-unresolved-ui.md)
adds retained bars, account details, scoped settings, exact amounts and shared
committed editors. All **2,695 units/245 files**, **259 pure files at per-file
four-metric 100%**, **seventeen uncached static/build tasks**, including **63
components**, **48 Chromium/WebKit report/offline cases across the recorded runs**
and **twenty Chromium mutation/recovery smoke cases** have passing evidence.
Twenty-four matched synthetic pairs and both-engine native touch checks pass.
Inventory is **1,654 handwritten files**; frontend/shared/hosted migrations are
**0.0.128 / 0152 / 0153**. D1486 through D1492 are resolved in their recorded scopes.
Continue directly with cashflow bars/Sankey, encrypted downloads and remaining
manual/bulk obligations. Phase 06.4 remains In progress; no whole acceptance row
advances. Continuous website/PWA implementation remains active.

The [06.4 unresolved report preparation](evidence/06.4-report-unresolved.md)
reuses shared forecasts, urgency and navigation for immutable open-expense rows,
scoped visibility and exact account totals. All **2,685 units/244 files**,
**257 pure files at per-file four-metric 100%**, **seventeen static/build tasks**
(including **58 components**) and **twenty Chromium mutation/recovery smoke cases**
pass. Three static tasks use existing cache entries. Inventory is **1,645 handwritten
files**; frontend/shared/hosted migrations remain **0.0.127 / 0152 / 0153**.
D1486 records a reproduced reference bar-label collision; mounted correction is
next. **Implementation resumed at developer request on 2026-11-12.** Continue
unresolved/cashflow charts, encrypted downloads and remaining manual/bulk obligations.
Phase 06.4 remains In progress; no whole acceptance row advances.

The [06.4 mounted category report](evidence/06.4-report-category-ui.md)
adds the retained sunburst, responsive legend, saved selector/settings, frozen
History inspection and shared committed editing. All **2,673 units/243 files**,
**256 pure files at per-file four-metric 100%**, **seventeen static/build tasks**,
including **58 components**, **36 Chromium/WebKit report/offline cases** and
**twenty Chromium mutation/recovery smoke cases** pass. Twelve measured synthetic
chart pairs retain reference geometry, colors and center text. Inventory is
**1,643 handwritten files**; frontend/shared/hosted migrations are
**0.0.127 / 0152 / 0153**. D1476 through D1484 are corrected within their recorded
scopes; D1471, D1475, D1485 and D613 remain open. Phase 06.4 remains In progress; no whole
acceptance row advances. **Paused at developer request after this checkpoint.**
On resumption, continue unresolved/cashflow charts, encrypted downloads and the
remaining manual/bulk obligations, preserving banking dependencies.

The [06.4 category display levels](evidence/06.4-report-category-display.md)
select hierarchy levels by meaning while preserving total amounts, frozen History
and actionable identities. All **32 level/event combinations** pass. Full evidence
is **2,635 units/241 files**, **254 pure files at per-file four-metric 100%**,
**seventeen static/build tasks**, including **53 components**, and **twenty Chromium
smoke cases**. Inventory is **1,631 handwritten files**. Frontend/shared/hosted
migrations remain **0.0.126 / 0152 / 0153**. D1476's shared transformation is
corrected; mounted category chart/settings/selection actions remain next, so the
defect stays open. Continue remaining charts, encrypted downloads and manual/bulk
obligations. Phase 06.4 remains In progress; no whole acceptance row advances.

The [06.4 category report hierarchy](evidence/06.4-report-category.md) groups
coherent expense rows into immutable account/category/subcategory/flow/event
nodes, preserving frozen labels, explicit live references and safe integer totals.
All **2,597 units/240 files**, **253 pure files at per-file four-metric 100%**,
**seventeen static/build tasks**, including **53 components**, and **twenty Chromium
smoke cases** pass. Inventory is **1,629 handwritten files**. Frontend/shared/hosted
migrations remain **0.0.126 / 0152 / 0153**. D1476 records the reference's
position-dependent level toggles; semantic projection and mounted category UI
remain next. Continue other retained charts, encrypted downloads and manual/bulk
obligations. Phase 06.4 remains In progress; no whole acceptance row advances.

The [06.4 mounted account-balance reports](evidence/06.4-report-ui.md) add
retained period controls, all-account/carried balances, shared committed editors,
responsive details, D3 interactions and scoped settings with retry. Frontend is
**0.0.126**; shared/hosted migrations remain **0152 / 0153**. All **2,581 units/239
files**, **252 pure files at per-file four-metric 100%**, **seventeen static/build
tasks**, including **53 components**, **twenty Chromium/WebKit report/regression
cases** and **twenty Chromium mutation/recovery smoke cases** pass. Twelve matched
synthetic layout pairs retain geometry with documented control adaptations.
Inventory is **1,627 handwritten files**. D1471/D1475 retain broader fixture work;
D613's existing tooling advisories remain open. Continue category/unresolved/cashflow
charts, frozen History inspection and encrypted downloads, preserving manual/bulk
and banking dependencies. Phase 06.4 remains In progress; no whole row advances.

The [06.4 complete report forecast](evidence/06.4-report-forecast.md) composes
finite open events, all retained History, unfiltered date facts, frozen labels
and reusable balances through the existing shared owner. D1469's mutable nested
open-event data is corrected. All **2,565 units/238 files**, **251 pure files at
per-file four-metric 100%**, **seventeen static/build tasks**, including fifty
components, and **twenty Chromium smoke cases** pass. Inventory is **1,615
handwritten files**. Frontend/shared/hosted migrations remain
**0.0.125 / 0152 / 0153**. Continue mounted retained charts and encrypted downloads.
Phase 06.4 remains In progress; no whole acceptance row advances.

The [06.4 report balance dependency](evidence/06.4-report-balances.md) calculates
one complete open timeline and selects inclusive periods with carried balances.
Every visible account participates, and hidden transfer endpoints remain correct.
D1467/D1468 are corrected at the shared-data boundary; mounted chart regressions
remain pending. All **2,555 units/237 files**, **250 pure files at per-file
four-metric 100%**, **seventeen static/build tasks**, including fifty components,
and **twenty Chromium smoke cases** pass. Inventory is **1,613 handwritten files**.
Frontend/shared/hosted migrations remain **0.0.125 / 0152 / 0153**. Continue complete
forecast/date-fact composition, retained charts and encrypted downloads. Phase 06
and slice 06.4 remain In progress; no whole acceptance row advances.

The [06.4 report display dependency](evidence/06.4-report-view.md) preserves
coherent current labels and frozen History identities, parent hierarchy, icons,
transfer destinations and colors through the shared occurrence owner. D1465 is
corrected at this presentation boundary; mounted report UI remains pending.
All **2,540 units/236 files**, **249 pure files at per-file four-metric 100%**,
**seventeen static/build tasks**, including fifty components, and **twenty Chromium
smoke cases** pass. Inventory is **1,611 handwritten files**. Frontend/shared/hosted
migrations remain **0.0.125 / 0152 / 0153**. D1467's reference five-account limit
remains open. Continue retained chart/data composition and encrypted downloads.
Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 report preference dependency](evidence/06.4-report-preferences.md)
connects strict scoped chart choices to explicit encrypted device capture and
restoration. Omitted old choices preserve stored values; explicit defaults reset;
projected account references remain correctly live or inactive. All **2,531 units/
235 files**, **248 pure files at per-file four-metric 100%**, **117 selected SQL
cases**, **1,328 platform cases**, **sixteen Chromium/WebKit export/recovery cases**,
**twenty Chromium smoke cases** and **seventeen static/build tasks**, including
fifty component cases, pass. D1466 is resolved without privacy or license exceptions;
D1465 remains open for report-label presentation. Inventory is **1,609 handwritten
files**. Frontend/shared/hosted migrations are **0.0.125 / 0152 / 0153**. Continue
retained report composition, controls and encrypted downloads. Phase 06 remains
In progress; no whole acceptance row advances.

The [06.4 report navigation dependency](evidence/06.4-report-navigation.md) uses
retained-data/calendar bounds, shared period ranges, explicit full-budget date
facts and chart candidate filters. Unresolved charts can stop Previous at the
current period. D1464's displayed-bill/navigation mismatch is corrected in the
replacement; report UI remains pending. All **2,528 units/235 files**, **248 pure
files at per-file four-metric 100%**, **seventeen static/build tasks**, including
48 component cases, and **twenty mutation/recovery smoke cases** pass. Inventory
is **1,607 handwritten files**. Frontend/shared/hosted migrations remain
**0.0.124 / 0152 / 0152**. Continue retained charts/interactions and encrypted
downloads. Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 report aggregation dependency](evidence/06.4-report-aggregates.md)
preserves integer totals, frozen archive direction, payment-date membership,
calendar/occupied pay-period bins and unresolved expense urgency. D1462's final
bin overrun is corrected in the replacement calculation; report UI remains pending.
All **2,497 units/234 files**, **247 pure files at per-file four-metric 100%**,
**seventeen static/build tasks**, including 48 component cases, and **twenty
mutation/recovery smoke cases** pass. Ten-year checks preserve 12,000 identities
and exact totals. Inventory is **1,605 handwritten files**. Frontend/shared/hosted
migrations remain **0.0.124 / 0152 / 0152**. Continue data-aware navigation, retained
charts and encrypted downloads. Phase 06 remains In progress; no whole acceptance
row advances.

The [06.4 shared report presentation](evidence/06.4-report-presentation.md) now
reuses Planner's receipt/draft preparation for complete payment-date membership.
Pending moves, updates/reset, newer reads, tombstones and frozen History preserve
existing identity and payment rules. All **2,474 units/233 files**, **246 pure
files at per-file four-metric 100%**, **1,328 platform cases**, **66 occurrence browser
regressions**, **twenty smoke cases** and **seventeen static/build tasks**, including
48 component cases, pass. D1463 is corrected with a held read regression; the
original broad run remains recorded as 259 passed/one failed. Inventory is **1,603 handwritten files**. Frontend/shared/
hosted migrations are **0.0.124 / 0152 / 0152**. Continue report date facts,
aggregations/bins, navigation, retained charts and encrypted downloads. Phase 06
remains In progress; no whole acceptance row advances.

The [06.4 report period dependency](evidence/06.4-report-periods.md) supplies strict
inclusive calendar and pay-period ranges with explicit current date, safe offsets,
deduplicated income boundaries and disjoint extrapolation. D1459 is resolved by
the verified replacement; the reference remains unchanged. All **2,460 units/232
files**, **246 pure files at per-file four-metric 100%**, **seventeen static/build
tasks** including 48 component cases, and **twenty mutation/recovery smoke cases**
pass. Inventory is **1,602 handwritten files**. Frontend/shared/hosted migrations
remain **0.0.123 / 0152 / 0152**. Continue shared report presentation, aggregations,
navigation controls, retained charts, encrypted downloads and outstanding manual/
bulk obligations. Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 report selection dependency](evidence/06.4-report-occurrences.md) selects
complete payment-date ranges through shared bounded schedule lookup and financial
projection. Moved-in/out events and frozen History retain exact identities.
Calendar pointer-down now pins an eligible original through a read before drag
activation, with permission and cancellation cleanup. All
**2,436 units/231 files**, **245 pure files at per-file four-metric 100%**, **86 SQL
cases**, **1,328 platform cases**, **44 movement browser cases**, **twenty smoke
cases** and **seventeen static/build tasks** pass, including 48 component cases.
Ten-year checks verify 12,000 identities and exact totals; separate 120,000-event
measurements preserve full output hashes after indexed lookup. D1457, D1458, D1460 and D1461 are
resolved; D1459 remains open for report navigation. Inventory is **1,600 handwritten
files**. Frontend/shared/hosted migrations are **0.0.123 / 0152 / 0152**. Continue
report periods, aggregations, retained charts, encrypted downloads and outstanding
manual/bulk obligations. Phase 06 remains In progress; no whole acceptance row
advances.

The [06.4 mounted Planner movement](evidence/06.4-planner-move-ui.md) now provides
bilingual grid dragging, keyboard/form movement, calendar day/order movement and
explicit conflict review through the shared occurrence owner. Original gestures
survive background reads; unknown outcomes retain exact recovery intent and
older receipt replay focuses the current event date. All **2,408 units/229 files**,
**244 pure files at per-file four-metric 100%**, **86 SQL cases**, **1,328 platform
cases**, **265 distinct browser regression cases**, **twenty smoke cases** and **seventeen
static/build tasks** pass, including 48 component cases. One existing WebKit
installability protocol case is skipped. Final visual checks cover 48 cases,
24 static predecessor pairs and 168 screenshots with zero measured differences.
D1447–D1456 retain their original findings and verified corrections. Frontend/
shared/hosted migrations are **0.0.122 / 0152 / 0152**. Continue manual/bulk contract
reconciliation and retained reports with encrypted downloads. Phase 06 remains
In progress; no whole acceptance row advances.

The [06.4 shared Planner move owner](evidence/06.4-occurrence-move-ownership.md)
persists complete original batches, serializes same-budget occurrence writes,
validates all affected originals before optimistic display and adopts complete
committed receipts together. Uncertain requests survive reload and newer reads
for unchanged replay. All **2,408 units/229 files**, **244 pure files at per-file
four-metric 100%**, **86 SQL cases**, **1,327 platform cases**, **twenty smoke cases**
and **seventeen static/build tasks** pass, including 38 component cases. D1446 is
resolved; frontend/shared/hosted migrations remain **0.0.121 / 0152 / 0152**.
Continue retained grid/calendar movement controls. Phase 06 remains In progress;
no whole acceptance row advances.

The [06.4 complete Planner move preparation](evidence/06.4-planner-move-preparation.md)
uses bounded exact schedule lookup and shared financial projection to include all
target-day peers, including hidden rows and dates outside the display window.
Compact original semantic context survives peer-only rank repair and stays out of
public commands. All **2,393 units/228 files**, **244 pure files at per-file
four-metric 100%**, **86 SQL cases**, **1,309 platform cases**, **twenty smoke cases**
and **seventeen static/build tasks** pass, including 38 component cases. D1445 is
resolved; frontend/shared/hosted migrations remain **0.0.121 / 0152 / 0152**.
Continue journal/shared ownership and retained movement controls. Phase 06 remains
In progress; no whole acceptance row advances.

The [06.4 original Planner move intent](evidence/06.4-occurrence-move-intent.md)
pins the complete original scope and affected parents/customizations, strips that
context from public commands and verifies untouched fields, stable IDs and coherent
timestamps in committed receipts. All **2,364 units/226 files**, **242 pure files at
per-file four-metric 100%**, **86 SQL cases**, **1,309 platform cases**, **twenty smoke
cases** and **seventeen static/build tasks** pass, including 38 component cases.
No new defect is recorded. Frontend/shared/hosted migrations remain
**0.0.121 / 0152 / 0152**. Continue complete semantic move preparation, journal/shared
ownership and retained movement controls. Phase 06 remains In progress; no whole
acceptance row advances.

The [06.4 Planner move receipt boundary](evidence/06.4-occurrence-move-receipts.md)
validates exact request/scope, complete affected membership, open targets, next
versions and requested dates/ranks before accepting the committed response.
Browser hosted dispatch uses one RPC; deferred native transports refuse before
credentials or IPC. All **2,327 units/225 files**, **241 pure files at per-file
four-metric 100%**, **51 SQL cases**, **1,309 platform cases**, **twenty smoke cases**
and **seventeen static/build tasks** pass, including 38 component cases. No new
defect is recorded. Frontend/shared/hosted migrations remain **0.0.121 / 0152 / 0152**.
Continue durable original move intent, journal/shared ownership and retained
movement controls. Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 atomic Planner date/rank command](evidence/06.4-occurrence-move.md)
pins original scope and row versions, commits every affected occurrence together,
and advances each parent once with one grouped revision and durable replay receipt.
All **2,298 units/224 files**, **240 pure files at per-file four-metric 100%**,
**272 SQL cases/seven files**, **1,302 platform cases**, **twenty smoke cases** and
**seventeen static/build tasks** pass, including 38 component cases. The complete
local/hosted privilege inventory is reconciled and verified. D1443–D1444 retain
original findings and verified corrections. Frontend/shared/hosted migrations are
**0.0.121 / 0152 / 0152**. Continue receipt correlation, adapter dispatch, durable
intent/ownership and retained movement controls. Phase 06 remains In progress;
no whole acceptance row advances.

The [06.4 pure Planner move preparation](evidence/06.4-planner-move.md) preserves
headed-grid drop behavior, complete hidden peers, financial-type priority and
exact bounded decimal ranks. Only identity/date/rank patches are returned; original
payments and unrelated fields remain intact. All **2,264 units/223 files**,
**239 pure files at per-file four-metric 100%**, **1,302 platform cases**, **twenty
smoke cases** and **seventeen static/build tasks** pass, including 38 component
cases. Frontend/shared/hosted migrations remain **0.0.121 / 0151 / 0151**. Continue
the atomic SQL command, receipt correlation, durable ownership and retained
movement controls. Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 mounted History](evidence/06.4-history-ui.md) now provides bilingual
indexed search, frozen Event/current Flow inspection, persistent grid/status
choices and pinned Undo with durable recovery and explicit conflict review.
All **2,237 units/222 files**, **238 pure files at per-file four-metric 100%**,
**264 SQL cases**, **1,302 platform cases**, **227 distinct browser regression cases**,
**twenty smoke cases** and **seventeen static/build tasks** pass, including 38
component cases. Original tab-list/test-expectation failures are preserved; the
corrected complete 52-case Planner suite passes. One existing WebKit installability protocol check is skipped.
Visual evidence covers 60 reference/current pairs and 60 Spanish captures, with
16 exact reviewed narrow-screen geometry differences and zero unexpected changes.
D1424–D1436 and D1438–D1442 are resolved with original findings retained; D1301 and the inherited
bulk-test finding D1437 remain open. Frontend/shared/hosted migrations are
**0.0.121 / 0151 / 0151**. Continue atomic Planner moves and remaining manual/bulk
scope, then encrypted reports. Phase 06 remains In progress; no whole acceptance
row advances.

The [06.4 History presentation and preferences](evidence/06.4-history-presentation.md)
retain frozen labels/colors, signed amounts, exact archived-payment totals and
portable eight-column layouts with explicit status filters. All **2,237 units/222
files**, **238 pure files at per-file four-metric 100%**, **1,302 platform cases**,
**41 SQL cases**, **twenty smoke cases** and **seventeen static/build tasks** pass,
including 38 mounted component cases. D1420–D1423 retain original findings and
verified corrections. Frontend/shared/hosted migrations are **0.0.119 / 0151 / 0151**.
Continue mounted bilingual History, then manual/bulk work and encrypted reports.
Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 indexed History read](evidence/06.4-history-search.md) implements
scoped text, money and local-date search with pinned financial/reindex revisions,
chronological paging and exact archived rows. All **2,201 units/220 files**,
**236 pure files at per-file four-metric 100%**, **1,302 platform cases**, **201 SQL
cases**, **twenty smoke cases** and **seventeen static/build tasks** pass, including
38 mounted component cases. Ten-year fixtures reach all 3,653 and 36,530 distinct
rows through 37 and 366 pages. D1414–D1419 retain original findings and verified
corrections. Frontend/shared/hosted migrations are **0.0.119 / 0150 / 0150**.
Continue retained bilingual History UI, then manual/bulk work and encrypted
reports. Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 pinned History search pages](evidence/06.4-history-pages.md) correlate
exact queries, statuses, chronological cursors, budget revision and reindex progress
across complete actual results. All **2,201 units/220 files**, **236 pure files at
per-file four-metric 100%**, **1,280 platform cases**, **twenty smoke cases** and
**seventeen static/build tasks** pass, including 38 mounted component cases.
D1413 preserves the original lint finding and correction. Frontend/migrations
remain **0.0.119 / 0149 / 0149**. Continue actual indexed SQL/read adapter and History
UI, then manual/bulk work and encrypted reports. Phase 06 remains In progress; no
whole acceptance row advances.

The [06.4 localized History query boundary](evidence/06.4-history-query.md)
preserves raw operators and recognizes complete localized money/date terms with
explicit action timezone. All **2,170 units/219 files**, **235 pure files at per-file
four-metric 100%**, **1,280 platform cases**, **twenty smoke cases** and **seventeen
static/build tasks** pass, including 38 mounted component cases. D1412 preserves
the original Spanish fixture finding and correction. Frontend/migrations remain
**0.0.119 / 0149 / 0149**. Continue strict paging, indexed SQL/adapter and retained
History UI, then manual/bulk work and encrypted reports. Phase 06 remains In
progress; no whole acceptance row advances.

The [06.4 pinned History undo preparation](evidence/06.4-history-undo.md) retains
original history/parent versions and complete actual payments, safe financial
readiness and explicit balance-reversal choices through the shared unresolve
intent. All **2,122 units/218 files**, **234 pure files at per-file four-metric
100%**, **1,280 platform cases**, **124 SQL cases**, **twenty smoke cases** and
**seventeen static/build tasks** pass, including 38 mounted component cases.
D1411 preserves the reviewed assertion correction. Frontend/migrations remain
**0.0.119 / 0149 / 0149**. Continue indexed search/read and retained History UI,
manual/bulk work and encrypted reports. Phase 06 remains In progress; no whole
acceptance row advances.

The [06.4 frozen History inspection boundary](evidence/06.4-history-view.md)
pins recorded labels, exact history version/scope revision and complete actual
archived-payment membership. All **2,093 units/217 files**, **233 pure files at
per-file four-metric 100%**, **1,280 platform cases**, **34 SQL cases**, **twenty
smoke cases** and **seventeen static/build tasks** pass, including 38 mounted
component cases. D1409–D1410 preserve original command/fixture failures and verified
corrections. Frontend/migrations remain **0.0.119 / 0149 / 0149**. Continue pinned
undo preparation, indexed search and retained History UI, then manual/bulk work and
encrypted reports. Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 Planner resolution controls](evidence/06.4-resolution-ui.md) now support
pinned resolve/delete actions, clean Add Transaction prefills, exact durable retry
and explicit current-payment review. All **2,066 units**, **232 pure files at
per-file four-metric 100%**, **1,280 platform cases**, **120 SQL cases**, **42
resolution cases**, **64 editor cases**, **52 Planner cases**, six shared-modal
cases, twenty smoke cases and seventeen static/build tasks pass, including 38
component cases. Visual comparison covers 36 pairs and 36 Spanish captures with
112 exact reviewed geometry differences and no unexpected differences. Frontend/
migrations are **0.0.119 / 0149 / 0149**. D1396–D1408 preserve original findings and
corrections. The unchanged Planner repeat passes after the existing D1301 symptom;
D1301 remains open with both outcomes preserved. Continue History viewing/undo,
manual/bulk operations and encrypted
reports. Phase 06 remains In progress; no whole acceptance row advances.

The [06.4 staged transaction editor](evidence/06.4-transaction-editor.md) combines
inline payment work and occurrence fields in one atomic header Save. Pinned
originals, exact recovery and reviewed minimal conflict patches remain intact.
All **2,037 units**, **231 pure files at per-file four-metric 100%**, **1,280 platform
cases**, **36 SQL cases**, **64 editor cases**, **52 Planner cases**, six shared-modal
cases, twenty smoke cases and seventeen static/build tasks pass. Visual evidence
covers 72 reference/current pairs and 72 Spanish captures, with 130 explicitly
reviewed responsive geometry differences and zero unexpected differences.
D1375–D1395 preserve findings and verified corrections. Frontend/migrations are
**0.0.118 / 0149 / 0149**. Continue retained resolve/delete controls, then history,
manual/bulk work and encrypted reports. Phase 06 remains In progress; no whole
acceptance row advances. GCP and desktop remain outside the website/PWA critical path.

The [06.4 shared combined Save owner](evidence/06.4-occurrence-save-ownership.md)
persists one original command, strips its internal context for dispatch and recovers
it unchanged after newer reads remove original rows. Multiple deletion/creation
replay is order independent; committed values remain separate from complete reads.
All **1,971 units**, **228 pure files at per-file four-metric 100%**, **1,280 platform
cases**, **36 SQL cases**, **34 editor cases**, **52 Planner cases**, twenty smoke
cases and seventeen static/build tasks pass. No new defect is recorded. Frontend/
migrations remain **0.0.117 / 0149 / 0149**. Continue retained staged transaction
UI, then resolution/history and encrypted reports. Phase 06 remains In progress;
no whole acceptance row advances. GCP and packaged desktop remain outside the
website/PWA critical path.

The [06.4 durable combined Save intent](evidence/06.4-occurrence-save-intent.md)
retains the original parent, customization, selected payments and posting references.
It verifies unchanged values and exact nonzero net account membership with safe
integer arithmetic; actual balances and versions remain authoritative SQL values.
All **1,956 units**, **228 pure files at per-file four-metric 100%**, **1,262 platform
cases**, **36 SQL cases**, twenty mutation smoke cases and seventeen static/build
tasks pass. D1374 preserves the corrected final formatting invocation. Frontend/migrations remain
**0.0.117 / 0149 / 0149**. Continue shared-owner/journal adoption, then retained
staged transaction UI, resolution/history and encrypted reports. Phase 06 remains
In progress; no whole acceptance row advances. GCP and packaged desktop remain
outside the website/PWA critical path.

The [06.4 combined Save receipt boundary](evidence/06.4-occurrence-save-receipts.md)
now matches the exact occurrence target, operation mappings, requested fields,
safe next versions and deletion identities before accepting an adapter reply.
Mismatches remain uncertain for unchanged retry. Browser hosted dispatch uses one
RPC; both deferred native transports refuse this capability before IPC. All
**1,896 units**, **227 pure files at per-file four-metric 100%**, **1,262 platform
cases**, **36 SQL cases**, twenty smoke cases and seventeen static/build tasks
pass. D1370–D1373 retain original findings and verified corrections. Frontend/
migrations remain **0.0.117 / 0149 / 0149**. Continue durable original combined
intent and shared ownership, then retained staged transaction UI, resolution/
history and encrypted reports. Phase 06 remains In progress; no whole acceptance
row advances. GCP and packaged desktop remain outside the website/PWA critical path.

The [06.4 atomic occurrence Save protocol and SQL](evidence/06.4-occurrence-save.md)
commit field edits and explicit payment creates, updates and deletions together.
Final account effects apply once; one parent version, grouped revision and durable
receipt cover the whole Save. Actual generated payment IDs map to stable operation
IDs. All **1,863 units**, **226 pure files at per-file four-metric 100%**, **1,255
platform cases**, **184 distinct SQL cases**, **34 editor cases**, **52 Planner
cases**, twenty smoke cases and seventeen static/build tasks pass. D1366–D1369
preserve failures and verified corrections. Frontend/migrations are
**0.0.117 / 0149 / 0149**. Command correlation, durable combined intent, adapter/
owner dispatch and retained transaction UI remain next. Phase 06 remains In
progress; no whole acceptance row advances. Continue website/PWA work; GCP and
packaged desktop remain outside its critical path.

The [06.4 pinned transaction form helpers](evidence/06.4-transaction-form.md)
retain actual open payments and effective posting context, including protected
inspection rows and explicit destination clearing. Strict localized draft parsing
preserves safe minor units, handles blank new drafts and keeps untouched prefilled
drafts clean. All **1,823 units**, **225 pure files at per-file four-metric 100%**,
seventeen static/build tasks and twenty mutation smoke cases pass. No new defect
is recorded. Frontend/migrations remain **0.0.117 / 0148 / 0148**. Continue the atomic
combined field/payment save and retained transaction UI, then resolution/history
and encrypted reports. These helpers do not yet implement the UI or whole-request
save. Phase 06 remains In progress; GCP and desktop remain outside the website/PWA
critical path.

The [06.4 shared transaction owner](evidence/06.4-transaction-ownership.md) now
uses the existing durable occurrence journal for payment create/update/delete.
Exact original context survives recovery; committed payments and per-kind deletion
tombstones remain separate from pending status and complete reads. All **1,781
units**, **1,255 platform cases**, **96 SQL cases**, **34 editor cases**, **52 Planner
cases**, twenty smoke cases and seventeen static/build tasks pass. All **224 pure
files** meet per-file four-metric 100%. D1364–D1365 preserve fixture failures and
verified corrections. Frontend/migrations remain **0.0.117 / 0148 / 0148**.
Continue pinned transaction forms and an atomic combined header Save before wiring
the retained transaction UI, then resolution/history and encrypted reports. Phase
06 remains In progress; no whole acceptance row advances. GCP and desktop remain
outside the website/PWA critical path.

The [06.4 durable payment intent](evidence/06.4-transaction-intent.md) retains the
original payment and effective occurrence posting accounts for exact recovery.
Public commands exclude that context; matching verifies unchanged original fields
and exact account membership without reconstructing balances. All **1,770 units**,
**1,240 platform cases**, **96 SQL cases**, twenty smoke cases and seventeen static/
build tasks pass. All **224 pure files** meet per-file four-metric 100%. No new
defect is recorded. Frontend/migrations remain **0.0.117 / 0148 / 0148**. Continue
transaction adoption in the shared occurrence owner/journal and presentation, then
retained transaction/resolution/history UI and encrypted reports. Phase 06 remains
In progress; no whole acceptance row advances. GCP and desktop remain outside the
website/PWA critical path.

The [06.4 manual-payment receipt contract](evidence/06.4-transaction-receipts.md)
now correlates create/update/delete replies with their exact command, open target,
requested fields and safe next versions. Mismatched replies remain uncertain for
exact retry. All **1,723 units**, **1,240 platform cases**, **75 SQL cases**, twenty
smoke cases and seventeen static/build tasks pass. All **223 pure files** meet
per-file four-metric 100%. D1362–D1363 preserve original fixture failures and
verified corrections. Frontend/migrations remain **0.0.117 / 0148 / 0148**.
Continue original payment/posting context in durable intent and shared ownership,
then retained transaction/resolution/history UI and encrypted reports. Phase 06
remains In progress; no whole acceptance row advances. GCP and desktop remain
outside the website/PWA critical path.

The [06.4 archived-payment read](evidence/06.4-history-transactions.md) supplies
complete actual payment entities for one selected history record, pinned to its
original version and complete-read revision. Pages retain current authority and
never silently rebase or expose a partial undo baseline. All **1,688 units**,
**1,237 platform cases**, **56 SQL cases**, **52 Planner cases**, twenty smoke cases
and seventeen static/build tasks pass. All **222 pure files** meet per-file
four-metric 100%. D1359–D1361 preserve fixture and invocation failures with their
verified corrections. Frontend/migrations are **0.0.117 / 0148 / 0148**. Continue
recorded-payment receipt/intent ownership, retained transaction/resolution/history
UI and encrypted reports. Phase 06 remains In progress; no whole acceptance row
advances. GCP and desktop remain outside the website/PWA critical path.

The [06.4 shared resolution owner](evidence/06.4-resolution-ownership.md)
uses the existing occurrence journal and financial lifecycle for resolve, skip
and undo. Original context survives exact recovery; committed history/payment
presentation remains separate from complete reads and pending status. All
**1,679 units**, **1,219 platform cases**, **84 SQL cases**, **34 editor cases**,
**52 Planner cases**, twenty smoke cases and seventeen static/build tasks pass.
All **220 pure files** meet per-file four-metric 100%; final browser bytes match
the tested artifacts. D1354–D1358 preserve original findings and corrections.
Frontend/migrations remain **0.0.117 / 0147 / 0146**. Continue the authorized bounded
archived-payment read, recorded transactions, retained resolution/history UI and
encrypted reports. Phase 06 remains In progress; no whole acceptance row advances.
GCP and desktop remain outside the website/PWA critical path.

The [06.4 durable resolution intent](evidence/06.4-resolution-intent.md)
retains complete original payment entities and undo history, strips internal
context from public commands and verifies stable payment values and exact reversal
accounts. All **1,671 units**, **1,207 platform cases**, **84 resolution SQL cases**,
twenty smoke cases and seventeen static/build tasks pass. All **219 pure files**
meet per-file four-metric 100%. D1353 preserves the initial zero-task invocation
and corrected executed tests. Frontend/migrations remain **0.0.117 / 0147 / 0146**.
Continue shared occurrence ownership/journal and committed presentation; undo also
needs an authorized archived-payment read before UI submission. Then implement
recorded transactions, retained resolution/history UI and encrypted reports.
Phase 06 remains In progress with no whole acceptance advance. GCP and desktop
remain outside the website/PWA critical path.

The [06.4 resolution receipt dependency](evidence/06.4-resolution-receipts.md)
binds resolve, skip and undo replies to their exact command, archival transition
and account-posting shape. Mismatched replies remain uncertain for exact retry.
All **1,633 units**, **1,207 platform cases**, **60 resolution SQL cases**, twenty
smoke cases and seventeen static/build tasks pass. All **218 pure files** meet
per-file four-metric 100%. D1350 and D1351 preserve the original fixture failures
and verified corrections. Frontend/migrations remain **0.0.117 / 0147 / 0146**.
Continue durable resolution intent in the shared occurrence owner, then recorded
transactions, retained resolution/history UI and encrypted reports. Slice 06.4
has started; 06.2, 06.3 and Phase 06 remain In progress. No whole acceptance row
advances. GCP and desktop remain outside the website/PWA critical path.

The [06.3 retained occurrence editor](evidence/06.3-occurrence-editor.md) now
supports bilingual event fields, pinned drafts, reviewed conflicts, exact durable
retry and immutable inspection through the shared platform owner. Applied manual
payment identities and amounts remain unchanged; committed account moves are
verified against SQL. All **1,616 units**, **1,204 platform cases**, **34 editor
cases**, **52 Planner cases**, twenty smoke cases and seventeen static/build tasks
pass. All **217 pure files** meet per-file four-metric 100%. Thirty-six retained
visual pairs have zero measured differences; 36 Spanish layout checks pass.
Original D1340–D1349 findings and corrections remain recorded. Frontend/migrations
are **0.0.117 / 0147 / 0146**. Continue resolution/skip/undo contracts and ownership,
recorded transactions, history and encrypted reports. Phase 06.2, 06.3 and Phase 06
remain In progress; no whole acceptance row advances. GCP and desktop remain
outside the website/PWA critical path.

The [06.3 browser occurrence ownership](evidence/06.3-occurrence-adoption.md)
now connects the shared mutation owner and scoped durable journal to active browser
sessions. Planner uses explicit pending/committed presentation while complete reads
remain separate editor baselines. Authority errors revoke the correct session;
exact reset recovery survives sign-out and a newer read. All **1,616 units**, **1,204
platform cases**, seventeen static/build tasks, **52 Planner cases** and twenty
smoke cases pass. All **217 pure files** meet per-file four-metric 100%. D1337–D1339
retain their original failures and verified corrections. Frontend/migrations are
**0.0.116 / 0147 / 0146**. Continue immediately with the retained bilingual editor,
conflict review and durable recovery, then resolution, history and encrypted reports.
Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row advances.
GCP and desktop remain outside the website/PWA critical path.

The [06.3 explicit occurrence presentation](evidence/06.3-occurrence-presentation.md)
shares existing calculations while separating actual receipt values from pending
overrides and complete editor baselines. Reset preserves payment identities, and
reordered equivalent receipts remain valid replay. All **1,613 units**, **1,190
platform cases**, seventeen static/build tasks, **52 Planner cases** and twenty
smoke cases pass. All **217 pure files** meet per-file four-metric 100%; final
browser bytes match the tested output. D1335–D1336 preserve original findings and
verified corrections. Frontend/migrations remain **0.0.115 / 0147 / 0146**.

Continue active browser/session adoption, then actual occurrence editor/resolution,
history and encrypted reports. Phase 06.2, 06.3 and Phase 06 remain In progress;
no whole acceptance row advances. Follow the [current checkpoint](checkpoint.md).
Continue through local commits; no new remote update is included.

The [06.3 occurrence mutation owner](evidence/06.3-occurrence-ownership.md)
retains complete reads separately from committed receipts and pending intent.
It reuses the shared financial pipeline for exact durable retry, correlation,
conflicts, storage recovery, denial and retired-scope cleanup. All **1,599 units**,
**1,190 platform cases**, **53 SQL cases**, twenty smoke cases and seventeen
static/build tasks pass. All **216 pure files** meet per-file four-metric 100%.
D1334 preserves the corrected lint finding. Frontend/migrations stay
**0.0.115 / 0147 / 0146**.

Continue explicit presentation projection and active browser-session adoption,
then real editor/resolution, history and encrypted reports. Phase 06.2, 06.3 and
Phase 06 remain In progress; no whole acceptance row advances. Follow the
[current checkpoint](checkpoint.md). Continue through local commits; no new remote
update is included. Earlier evidence retains its original scope.

The [durable occurrence intent](evidence/06.3-occurrence-intent.md#resumed-verification)
now has a passing unchanged mutation/recovery smoke repeat: **20/20** cases,
four uncached tasks in **1m34.173s**. Docker readiness and capacity are restored;
one positively identified stopped disposable database was removed before testing,
and no owned disposable database remains afterward. All ten implementation hashes
and 215 pure-source bindings still match the preceding unit/platform/static gates.
The original failed graph remains recorded; D1331 stays open for the unexplained
runtime failure. The requested private draft PR is open with neutral snapshot
ancestry; original local history remains private and unchanged.

Continue scoped occurrence mutation ownership, then actual editor/resolution,
history and encrypted reports. Frontend/migrations remain **0.0.115 / 0147 / 0146**.
Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row advances.
Follow the [current checkpoint](checkpoint.md). No new remote update is included.

The [06.3 durable occurrence intent](evidence/06.3-occurrence-intent.md)
retains the original customization across recovery and strips internal context
before the strict public command. Journals share scoped storage with unchanged
flow keys. All **1,586 units**, **1,176 platform cases**, seventeen static/build
tasks, nine root checks and formatting pass; **215 pure files** meet per-file
four-metric 100%. Source/privacy audit passes; runtime-resource audit is pending.

The smoke graph is **16 passed, two failed and two not run** after local disk
exhaustion and disposable Docker failures (D1331). Old rebuildable cache cleanup
restores capacity; Docker readiness and the unchanged smoke repeat remain pending.
Frontend/migrations stay **0.0.115 / 0147 / 0146**. Phase 06.2, 06.3 and Phase 06
remain In progress; no whole acceptance row advances. Follow the
[current checkpoint](checkpoint.md), finish this dependency's gates, then continue
scoped mutation ownership, real editor/resolution, history and encrypted reports.
The developer requested a private draft PR before personally restarting Docker.
The pending smoke result remains explicit; publication does not complete the gate.
Earlier evidence retains its scope; continuous website/PWA authorization persists.

The [06.3 occurrence editor form contract](evidence/06.3-occurrence-form.md)
pins a validated open occurrence from one complete read, preserves dirty drafts
and builds minimal override commands with exact money/date/rank handling. Category
stays read-only. All **1,572 units** pass; all **214 pure files** meet per-file
four-metric 100%. Seventeen static/build tasks, 53 SQL cases, twenty mutation/
recovery smoke cases and nine root checks pass. Formatting and the final privacy/
resource audit pass. Frontend/migrations remain **0.0.115 / 0147 / 0146**.

Durable original intent, scoped mutation ownership and browser editor composition
remain subsequent dependencies. Then continue actual resolution, history and
encrypted reports. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole
acceptance row advances. Follow the [current checkpoint](checkpoint.md) and
continue through local commits. Earlier evidence retains its original scope.

The [06.3 occurrence receipt contract](evidence/06.3-occurrence-receipts.md)
now correlates actual update/reset replies with the original pinned change,
normalized fields and exact next versions. Unrelated overrides, explicit null/zero
values and reset identity are preserved. All **1,531 units** and **53 occurrence
SQL cases** pass; all **213 pure files** meet per-file four-metric 100%. Seventeen
static/build tasks, nine root checks and twenty mutation/recovery smoke cases pass.
Final formatting and privacy/resource audit pass. Frontend/migrations remain **0.0.115 / 0147 / 0146**.

The helper is not yet wired into a mutation owner or browser editor. Continue
pinned editor form/baseline contracts and the durable original intent, then shared
mutation ownership, real occurrence editing/resolution, history and encrypted
reports. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row
advances. Follow the [current checkpoint](checkpoint.md). Continue through local
commits; no push or publication is authorized. Earlier entries retain their scope.

The [06.3 Planner route/focus dependency](evidence/06.3-planner-navigation.md)
is locally verified. Explicit/fallback views, coherent late/repeated event links,
selected-event focus after retried saves and virtualized grid reveal are retained.
Calendar daily limits include 20/30 and a selected marker. Narrow offline Planner
navigation preserves API/archive exclusions and native encrypted recovery.
Frontend is **0.0.115**; hosted/shared migrations remain **0147/0146**.

All **1,508 units**, **1,167 platform integrations**, **52 Planner cases**, twelve
affected shared-grid cases, eleven PWA runtime cases, four native recovery cases,
twenty smoke cases and seventeen static/build tasks pass. The PWA installation
case has its existing WebKit skip. All **212 pure files** meet per-file four-metric
100%. Twelve retained daily-limit pairs have zero differences; eight final layout
profiles/48 captures pass and are reviewed. D1312–D1323 are resolved with original
findings preserved. D1301 remains open after the earlier 49/50 graph repeats its
unexplained datetime readiness symptom; unchanged passing repeats do not resolve it.

Continue immediately with pure occurrence receipt/editor contracts, mutation
ownership and real occurrence editing/resolution, then history and reports.
Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row advances.
Follow the [current checkpoint](checkpoint.md). GCP and deferred desktop are not
website/PWA blockers. No push, publication or hosted/packaged result is claimed.
Earlier entries below retain their historical scope.

The [06.3 saved Planner preferences](evidence/06.3-planner-preferences.md) are
locally verified. Scoped layouts, grid/calendar mode, forecast, row grouping and
daily limits survive reload, explicit encrypted personal export and replacement
profile recovery. Inactive account references remain inactive after remapping.
Frontend is **0.0.114**; hosted migration **0147** extends private device helpers;
shared migration remains 0146.

All **1,502 units**, **1,167 platform cases**, **45 selected SQL cases**, eleven
migration regressions, twenty mutation/recovery smoke cases and seventeen static/
build tasks pass. All **211 pure files** meet per-file four-metric 100%. Complete
browser graphs pass **38 Planner**, **twelve shared-grid** and **sixteen personal
export/recovery** cases. Six rapid viewport repetitions and twelve resize
repetitions pass. Twelve retained English header pairs have zero differences;
48 final English/Spanish settings captures pass across widths, themes and text
sizes. Four owner budget native-download/recovery cases also pass. Archive links use an owned frame for native streaming, keeping early session
unload cancellation intact. The final mixed graph passes all sixteen personal
recovery and eight first-empty reload cases together. Original failures remain preserved. D1301's earlier date-picker readiness
failure is unexplained and stays open alongside earlier unrelated findings.
D1312 records the reviewed retry-focus gap for the immediate route dependency.

Continue immediately with Planner toolbar and route view-mode/deep links, then
occurrence editing/resolution, history and reports. Phase 06.2, 06.3 and Phase 06
remain In progress; no whole acceptance row advances. Follow the
[current checkpoint](checkpoint.md). GCP and deferred desktop validation are not
website/PWA blockers. No hosted-service, packaged desktop, full pre-push, push or
publication result is claimed. Earlier entries retain their historical scope.

The [06.3 browser Planner](evidence/06.3-planner-browser.md) now composes scoped
occurrence data with an initial retained grid/calendar and first-empty Open Budget.
Financial cells, selection, search, date picking, existing account/flow editors,
stale retry and revocation are verified locally. Frontend is 0.0.113; shared
migration remains 0146.

All 1,485 units, 1,166 platform cases, 32 selected SQL cases, twenty mutation/
recovery smoke cases and seventeen static/build tasks pass. All 211 pure TypeScript
files meet per-file four-metric 100%. All thirty Planner browser cases pass in the final complete run, including the
active-tab resize regression. The earlier navigation correction also passes six
repetitions. Thirty-six retained cell pairs, thirty-six Spanish layouts
and 48 final whole-screen captures pass their scoped checks. Original failed runs
remain preserved; D1248, D1284 and D1289 remain open.

Continue immediately with saved Planner preferences/layout, complete toolbar and
deep links, then occurrence editing/resolution, history and reports. Phase 06.2,
06.3 and Phase 06 remain In progress; no whole acceptance row advances. Follow
the [current checkpoint](checkpoint.md). GCP and deferred desktop are not
prerequisites. No complete UI/action parity, live hosted, packaged desktop, full
pre-push, push or publication result is claimed. Earlier entries retain their scope.

The [06.3 retained occurrence state](evidence/06.3-occurrence-state.md) is locally
verified. Complete financial reads are copied and deeply frozen, revisions cannot
move backward, and revoked or obsolete lifetimes clear their data. A read-only
collection reuses existing financial entry and convergence ownership for scoped
Planner inputs. Frontend remains 0.0.112; shared migration remains 0146.

All 1,476 units, 1,146 platform cases, 32 selected SQL cases, twenty mutation/
recovery smoke cases and seventeen static/build tasks pass. All 210 pure TypeScript
files meet per-file four-metric 100%. D1257–D1259 preserve corrected build/test
typing failures; D1248 remains open with its earlier cause unestablished.

Continue immediately with browser-session wiring, retained Planner UI and
first-empty Open Budget. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole
acceptance row advances. Follow the [current checkpoint](checkpoint.md). GCP and
deferred desktop are not prerequisites. No new feature-browser/visual, real hosted,
packaged desktop, complete pre-push, push or publication result is claimed. Earlier
entries retain their original scope.

The [06.3 coherent occurrence read](evidence/06.3-budget-occurrences.md) is
locally verified. Reader-authorized bounded pages assemble current financial rows
and frozen history at one permission/revision before publication. Payment-only
occurrences remain included, while archived and inert contributions cannot become
new spending. Shared migration is 0146; frontend remains 0.0.112.

All 1,471 units, 1,129 platform cases, 100 selected SQL cases, twenty mutation/
recovery smoke cases and seventeen static/build tasks pass. All 209 pure TypeScript
files meet per-file four-metric 100%. Both raw catalogs reproduce. D1252–D1256
preserve the original capacity finding, corrected fixture/type failures and review
control correction. D1248 remains open with its earlier cause unestablished.

Continue immediately with scoped occurrence/Planner state, retained Planner UI and
first-empty Open Budget. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole
acceptance row advances. Follow the [current checkpoint](checkpoint.md). GCP and
deferred desktop are not prerequisites. No new feature-browser/visual, real hosted,
packaged desktop, complete pre-push, push or publication result is claimed. Earlier
entries retain their original scope.

The [06.3 history-aware projection](evidence/06.3-occurrence-projection.md) is
locally verified. Open occurrences reuse existing financial calculations while
closed identities are excluded before calculation. Complete frozen history keeps
its original dates, labels, amounts and payment links after timing, amount or
removal operations. Frontend remains 0.0.112; shared migration remains 0145.

All 1,450 units, 1,107 platform cases, 166 selected SQL cases, twenty mutation/
recovery smoke cases and seventeen static tasks pass. All 207 TypeScript pure
files meet per-file four-metric 100%. D1250/D1251 preserve corrected fixture
failures; D1248 remains open with its original cause unestablished.

Continue immediately with a reader-authorized coherent financial snapshot through
the platform boundary, scoped Planner consumers and first-empty Open Budget.
Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row advances.
Follow the [current checkpoint](checkpoint.md). GCP and deferred desktop are not
prerequisites. No new feature-browser/visual, real hosted, packaged desktop,
complete pre-push, push or publication result is claimed. Earlier entries retain
their scope.

The [06.3 inline timing editor](evidence/06.3-schedule-timing-ui.md) is locally
verified. Current reader counts and exact writer consequences appear inline;
mixed reviews keep one accepted revision, uncertain retries keep the original
command, and current-version recovery remains available when a draft cannot retry.
Frontend is 0.0.112; shared migration remains 0145.

All 1,436 units, 1,107 platform cases, 251 selected SQL cases,
40 retained browser cases, twenty mutation/recovery smoke cases and seventeen
static tasks pass. All 206 TypeScript pure files meet per-file four-metric 100%.
The fifty new browser cases pass across the 46-case expanded run and four added
failure-boundary cases. Thirty-six inline reference pairs and thirty-six Spanish
layouts pass. D1240–D1247 and D1249 retain original failed-run evidence in resolved findings.
The first smoke graph failed one disposable database operation; its unchanged
full repeat passes, while D1248 remains open with the cause unestablished.

Continue immediately with history-aware occurrence projection, Planner and
first-empty Open Budget. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole
acceptance row advances. Follow the [current checkpoint](checkpoint.md). GCP and
deferred desktop are not prerequisites. No real hosted, packaged desktop, complete
pre-push, push or launch result is claimed. Earlier entries retain their scope.

The [06.3 informational schedule overview](evidence/06.3-schedule-overview.md)
is locally verified. Migration 0145 returns exact current customization counts,
closed markers, permission and scope to budget readers, including viewers, without
broadening writer-only timing/deletion review authority. Frontend remains 0.0.111.
All 1,431 units, 1,103 platform cases, 156 SQL cases, seventeen static tasks and
twenty mutation/recovery smoke cases pass. All 205 pure files meet per-file
four-metric 100%; both raw catalogs reproduce. No new defect was found in these
gates; next unused defect is D1240.

Continue immediately with inline bilingual timing review, preserving current
informational counts, exact coherent proposals and explicit conflict/uncertain
recovery. Then continue history-aware occurrence consumers, Planner and first-empty
Open Budget. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance
row advances. Follow the [current checkpoint](checkpoint.md). GCP and deferred
desktop are not prerequisites. No new feature-browser/visual parity, real hosted,
packaged desktop, full pre-push, push or launch result is claimed. Earlier entries
retain their historical scope.

The [06.3 retained amount editor](evidence/06.3-schedule-amount-ui.md)
now builds exact changed-amount reviews while preserving current conflict review
and uncertain retry. Migration 0144 corrects ordinary reviewed saves to refresh
collections without discarding an open editor. Frontend advances to 0.0.111.
All 1,427 units, 1,097 platform cases, 220 SQL cases, 38 retained browser regressions,
twenty mutation/recovery smoke cases and seventeen static tasks pass. All 204 pure
files meet per-file four-metric 100%. The 32 new browser cases are verified across
the 30-case expanded passing subset and two corrected touch cases; the original
failed graphs retain their scope. Both catalogs reproduce. D1232–D1239 are resolved
with original findings and failed-run evidence preserved.

Continue immediately with the reader-authorized overview needed for unchanged
schedule customization counts, then inline bilingual timing review, history-aware
occurrence consumers, Planner and first-empty Open Budget. Keep informational
counts separate from writer-only review authority. Phase 06.2, 06.3 and Phase 06
remain In progress; no whole acceptance row advances. Follow the
[current checkpoint](checkpoint.md). GCP and deferred desktop are not prerequisites.
No complete feature-browser/pre-push, hosted, packaged desktop, push or launch is
claimed. Earlier entries retain their historical scope.

The [06.3 reviewed amount operation](evidence/06.3-schedule-amount-operations.md)
adds exact amount reviews to complete flow saves. Planned amounts can change
without rewriting history, payments or balances, and safe undo uses frozen
contributions before reopening with the current plan. Shared migration is 0143;
frontend remains 0.0.110. All 44 amount cases, 48 timing cases, 51 resolution cases
and 318 remaining SQL regressions pass. All 1,424 units, 1,097 platform cases,
seventeen static tasks and twenty mutation/recovery smoke cases pass; all 203 pure
files meet per-file four-metric 100%. Both catalogs reproduce. D1230/D1231 retain
original findings and failed-run scope in resolved evidence.

Continue immediately with retained amount-editor wiring and inline bilingual
current timing review, history-aware occurrence consumers, Planner and first-empty
Open Budget. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance
row advances. Follow the [current checkpoint](checkpoint.md). GCP and deferred
desktop are not prerequisites. No complete feature-browser/pre-push, hosted,
packaged desktop, push or launch is claimed. Earlier entries retain their scope.

The [06.3 reviewed timing operation](evidence/06.3-schedule-timing-operations.md)
adds exact timing reviews inside complete flow saves, preserving frozen history,
closed positions, financial values and safe undo for unaffected positions.
Shared migration is 0142; frontend remains 0.0.110. All 48 operation cases and
369 selected SQL regressions pass. All 1,422 units, 1,097 platform integrations,
seventeen static tasks and twenty mutation/recovery smoke cases pass. All 203 pure
files meet per-file four-metric 100%; both catalogs reproduce. D1225–D1228 retain
original findings and failed-run scope in resolved evidence.

Continue immediately with dependent amount editing, retained bilingual timing
review, history-aware occurrence consumers, Planner and first-empty Open Budget.
Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row advances.
Follow the [current checkpoint](checkpoint.md). GCP and deferred desktop are not
prerequisites. No complete feature-browser/pre-push, hosted, packaged desktop,
push or launch is claimed. Historical entries retain their original scope.

The [06.3 archival-order correction](evidence/06.3-flow-archive-order.md) fixes
D1224: a complete flow save now archives removed payments before changing inherited
root labels. Original effective labels and financial values survive while the
flow receives its edited labels. Shared migration is 0141; frontend remains
0.0.110. All 144 selected SQL cases and all 36 final payment-context cases pass,
as do seventeen static tasks and twelve retained removal/recovery browser cases.
All twenty mutation/recovery smoke cases pass; final review is recorded in the
linked evidence.

Continue immediately with explicit reviewed timing writes in migration 0142,
including stable closed guards and safe undo for unaffected positions. Dependent
amount editing, retained confirmation, occurrence consumers, Planner and first-empty
Open Budget remain required. Phase 06.2, 06.3 and Phase 06 remain In progress.
Follow the [current checkpoint](checkpoint.md). GCP and deferred desktop are not
prerequisites. Historical entries retain their earlier evidence scope.

The [06.3 current timing-impact checkpoint](evidence/06.3-schedule-timing-impact.md)
adds exact proposed-timing review, current writer authority and position-scoped
counts without changing existing dependent-write refusal. Shared migration is
0140; frontend remains 0.0.110. All 109 selected SQL cases, 1,420 units, 1,097
platform integrations, seventeen static tasks and twenty mutation/recovery smoke
cases pass. All 203 pure files meet per-file four-metric 100%; both catalogs
reproduce. D1221–D1223 retain their original failed evidence and are resolved.

Continue immediately with explicit atomic timing operations, preserving historical
identities and capturing payment context before changing definitions or labels.
Dependent amount editing, occurrence consumers, Planner and first-empty Open
Budget remain required. Phase 06.2, 06.3 and Phase 06 remain In progress; no whole
acceptance row advances. Follow the [current checkpoint](checkpoint.md).
GCP and deferred desktop are not prerequisites. Historical entries retain their
original scope; no complete pre-push, publication or launch is claimed.

The [06.3 timing-classification dependency](evidence/06.3-schedule-timing-classification.md)
corrects D1214: changed starting positions now require reset analysis before
end-date shortcuts. Five permanent negative cases reproduce the old behavior.
All 1,414 units and seventeen static tasks pass; all 202 pure files meet per-file
four-metric 100%. All twenty mutation/recovery smoke cases pass. Shared migration remains
0139 and frontend remains 0.0.110. Existing dependent-edit refusal is unchanged.

Continue immediately with current timing-impact
review and explicit atomic operations with stable historical guards. Continue
occurrence consumers, Planner and first-empty Open Budget. Phase 06.2, 06.3 and
Phase 06 remain In progress; no whole acceptance row advances. Follow the
[current checkpoint](checkpoint.md). GCP and deferred desktop are not prerequisites.
Historical entries below retain their earlier scope.

The [06.3 payment-context correction](evidence/06.3-deleted-payment-context.md)
archives open payments' effective financial context before schedule, flow or
non-replacement account cleanup. Existing history and financial contributions
remain unchanged; new archives and payment links share the operation's one
revision, delivery and receipt. Shared migration is 0139; frontend remains 0.0.110.
All 439 SQL cases, 1,408 units, 1,091 platform cases and seventeen static tasks
pass. All 202 pure files meet per-file four-metric 100%. All 112 deletion browser
cases and twenty mutation/recovery smoke cases pass. D1215/D1219 are resolved;
original failed runs retain their scope. No data is invented for previously
detached payments whose old context is no longer stored.

Continue immediately with D1214 and explicit timing
operations, occurrence consumers, Planner and first-empty Open Budget. Phase 06.2,
06.3 and Phase 06 remain In progress; no whole acceptance row advances. GCP and
deferred desktop are not prerequisites. Follow the [current checkpoint](checkpoint.md).
Historical entries below retain their earlier scope.

The [06.3 retained schedule confirmation checkpoint](evidence/06.3-schedule-delete-ui.md)
adds bilingual current-impact review, staged cancellation, coherent complete saves,
explicit conflict review and exact uncertain recovery. All 90 schedule/editor
browser cases, sixteen entry/order regressions, 38 session cases, twenty mutation
smoke cases and sixty retained render pairs pass. Seventeen static tasks, 1,408
units and 1,091 platform cases pass; all 202 pure files meet per-file four-metric
100%. Frontend advances to 0.0.110; shared migration remains 0138.

Continue immediately with D1215: preserve effective financial context for open
payments when definitions and overrides are deleted, including permanent SQL and
portable-restore regression evidence. The diagnostic confirms preserved payment
values and balances but missing overridden account context. This UI checkpoint
does not establish complete retained-history acceptance. Then correct D1214 and
continue explicit timing operations, occurrence consumers, Planner and first-empty
Open Budget navigation. Phase 06.2, 06.3 and Phase 06 remain In progress. No whole
acceptance row, complete browser/pre-push gate or launch advances. GCP and deferred
desktop checks are not prerequisites. Follow the [current session handoff](checkpoint.md).
Historical checkpoints below retain their original scope.

The [06.3 atomic schedule-removal checkpoint](evidence/06.3-schedule-removal.md)
adds explicit reviewed removal within complete flow saves. Current authority,
versions and revision are checked together; history, financial contributions,
source/receipt associations, sibling schedules and flow matching rules survive.
All 332 selected SQL cases, 1,405 units, 1,087 platform integrations, seventeen
static/build/component tasks and twenty mutation/recovery smoke cases pass. All
201 pure files meet per-file four-metric 100%; both catalogs reproduce. Shared
migration is 0138 and frontend remains 0.0.109.

Continue immediately with the retained editor confirmation and staged review,
then explicit timing operations, occurrence consumers, Planner and first-empty
Open Budget navigation. Existing timing/dependency safeguards remain in place.
Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row advances.
GCP and deferred desktop validation are not prerequisites. No full browser or
pre-push gate, push or launch is claimed. Follow the [current session handoff](checkpoint.md).
Historical checkpoints below retain their earlier scope and next-action notes.

The [06.3 current schedule-deletion impact checkpoint](evidence/06.3-schedule-deletion-impact.md)
adds a stable authorized read with exact budget/flow/schedule correlation,
target-only dependency counts and complete current versions. All 77 selected SQL
cases, 1,403 units, 1,086 platform integrations, seventeen static/build/component
tasks and twenty mutation/recovery smoke cases pass. All 201 pure files meet
per-file four-metric 100%; both raw catalogs reproduce. Shared migration is 0137,
and frontend remains 0.0.109. Work continues on `feature/schedule-deletion`, based
on the retained deletion UI checkpoint `5eb2938`.

Continue immediately with explicit atomic schedule removal in complete flow
updates, then its retained editor confirmation, timing operations, occurrence
changes, Planner and first-empty Open Budget navigation. Keep existing dependent
schedule refusal until the reviewed operation and recovery/security proof exist.
Phase 06.2, 06.3 and Phase 06 remain In progress; no whole acceptance row advances.
GCP and deferred desktop validation are not prerequisites. Passing checkpoints
remain continuation points. Follow the [current session handoff](checkpoint.md).

The [retained flow-deletion UI](evidence/06.3-flow-delete-ui.md) retains its 42
passing deletion cases and forty visual pairs. Its broader failed browser runs
remain failed; D1208's WebKit reload error and D1209's settings bootstrap finding
remain open. No complete browser/pre-push gate, push, deployment or launch is
claimed here. Earlier private-push diagnostics retain their separate scope.

Earlier checkpoints below retain their original scope and results; the continuation
boundary above supersedes their next-action notes.

The [06.3 active flow lifetime](evidence/06.3-flow-lifetime.md) now binds accounts,
categories and complete flow aggregates to one budget/session lifetime. All 74
focused and 1,066 full platform integrations pass, including four-slot admission,
exact recovery, current authority and bounded restore/grouped refresh. All 1,358
units, seventeen static/build/component tasks, ten Auth cases, 26 financial browser
regressions and twenty mutation/recovery smoke cases pass. All 193 pure files meet
four-metric 100%. Frontend remains 0.0.105. Continue retained Flows/schedule controls,
then Planner and complete first-empty Open Budget navigation. Phase 06.2, 06.3 and
Phase 06 remain In progress; GCP and deferred desktop are not prerequisites.

The [06.3 flow state dependency](evidence/06.3-flow-state.md) now validates complete
aggregate receipts, preserves immutable schedule state and recovers exact uncertain
writes through a scoped journal. Accounts, categories and flows share the tested
request/journal owner while retaining their domain policies and public types.
All 33 SQL cases, 1,048 final platform integrations, 1,358 units, seventeen final
static/build/component tasks, 26 financial browser regressions and twenty smoke
cases pass. All 193 pure files meet four-metric 100%. Frontend remains 0.0.105.
Continue active flow lifetime, retained Flows/Planner consumers and complete
first-empty navigation. Phase 06.2 and Phase 06 remain In progress; 06.3 has started.
GCP and deferred desktop are not website/PWA prerequisites.

The [06.2 retained category deletion confirmation](evidence/06.2-category-delete-ui.md)
adds explicit replacement, current-impact retry/review, preserved financial history
and exact uncertain recovery in English/Spanish. All 42 deletion cases and 84
existing category/account regressions pass under the recorded combined-run scope;
eighteen corrected cross-tab executions and forty retained visual pairs pass.
All 1,350 units, 1,028 platform integrations, seventeen final static/build/component
tasks, ten Auth cases and twenty mutation/recovery smoke cases pass. All 191 pure
files meet four-metric 100%. Frontend advances to 0.0.105. Continue first-empty
financial navigation through its missing Flows/Planner consumers. Phase 06.2 and
Phase 06 remain In progress; GCP and deferred desktop are not prerequisites.

The [06.2 atomic category deletion checkpoint](evidence/06.2-category-delete.md)
adds reviewed replacement, preserved definitions/history, coherent manual-payment
balances, exact tombstones and durable replay. All 175 final SQL/privilege cases,
61 expanded deletion/actual-adapter cases, 1,028 platform integrations, 1,350 units,
seventeen static/build/component tasks and twenty mutation/recovery smoke cases
pass. All 191 pure TypeScript files meet four-metric 100%. Frontend remains
0.0.104. Continue immediately with the retained bilingual deletion confirmation,
then first-empty financial navigation. Phase 06.2 and Phase 06 remain In progress;
GCP and deferred desktop validation are not website/PWA prerequisites.

The [06.2 current category deletion-impact checkpoint](evidence/06.2-category-deletion-impact.md)
adds an authorized stable read with separate child, base-flow, override and historical
reference counts, eligible replacements and exact scoped correlation. All 95 final
SQL/privilege cases, seventeen actual adapter/SQL cases, 1,023 platform integrations,
1,345 units, seventeen static/build/component tasks and twenty mutation/recovery
smoke cases pass. All 191 pure TypeScript files meet four-metric 100%. Frontend
remains 0.0.104. Continue immediately with atomic category deletion/replacement,
its retained confirmation and first-empty financial navigation. Phase 06.2/Phase 06
remain In progress; GCP and deferred desktop validation are not website/PWA
prerequisites.

The [06.2 retained category dragging checkpoint](evidence/06.2-category-drag.md)
adds pointer/touch/keyboard ordering, complete pinned reviews, translated conflict
handling and exact uncertain recovery. Twenty final ordering cases and corrected
category/account regressions pass under the recorded combined scope. Forty enhanced
retained visual pairs, 1,343 units, 1,018 platform integrations, seventeen final
static/build/component tasks, ten Auth cases and twenty mutation/recovery smoke
cases pass. All 190 pure TypeScript files meet four-metric 100%. D1098–D1112 preserve
the corrected implementation and fixture findings, including retired drag callbacks
and ancestor opacity. Frontend advances to 0.0.104. Continue immediately with current
category deletion impact, atomic replacement deletion and the retained confirmation,
then first-empty financial navigation. Phase 06.2/Phase 06 remain In progress;
GCP and deferred desktop validation are not website/PWA prerequisites.

The [06.2 atomic category ordering checkpoint](evidence/06.2-category-order.md)
adds complete-group ordering and single-leaf reparenting with server-derived ranks,
exact receipts and durable recovery. All 128 selected SQL cases plus sixteen
privilege cases, 1,016 platform integrations, 1,339 units and seventeen static/
build/component tasks pass. All 189 pure files meet four-metric 100%; all twenty
mutation/recovery smoke cases pass. D1097 preserves the corrected nonmember-error
expectation. Frontend remains 0.0.103. Continue immediately with retained pointer,
touch and keyboard ordering controls, then category replacement deletion and
first-empty financial navigation. Phase 06.2/Phase 06 remain In progress; GCP and
deferred desktop validation are not website/PWA prerequisites.

The [06.2 retained category screens](evidence/06.2-category-ui.md) now support the
shared financial route, two-level forms/tree, explicit parent/child conflict review
and durable exact retry in English/Spanish. All 36 category cases, 28 deletion
regressions, 38 account regressions and forty scoped reference visual pairs pass.
All 1,332 units and seventeen final static/build/component tasks pass; all 188 pure
files meet four-metric 100%. Ten sign-in/session checks and twenty mutation/recovery
smoke cases pass. D1084–D1096 preserve the corrected findings, including WebKit's
post-touch compatibility click. Frontend advances to 0.0.103. Continue immediately
with transactional category ordering/reparenting, replacement deletion and
first-empty financial navigation. D1080 retains its financial-use retyping
obligation; Phase 06.2/Phase 06 remain In progress without GCP or desktop prerequisites.

The [06.2 atomic category editor](evidence/06.2-category-edit.md) now commits a
reviewed parent/child type change with exact multirow receipts and durable retry.
All eighty selected SQL cases, 1,014 platform integrations, 1,319 units and seventeen
static/build/component tasks pass. All 185 pure files meet four-metric 100%; all
twenty mutation/recovery smoke cases pass. D1082 preserves the corrected duplicate
race assertion; D1079 retains its earlier default-concurrency timing limitation.
Frontend remains 0.0.102. Continue the retained category tree/editor, ordering,
replacement deletion and financial navigation. D1080 and Phase 06.2/Phase 06 remain
In progress. GCP and desktop checks are not website/PWA prerequisites.

The [06.2 category lifetime](evidence/06.2-category-lifetime.md) now binds both
financial collections to one shared lifetime implementation, drains canceled work
before budget switches and preserves scoped uncertain category recovery. All 1,011
platform cases pass with four workers, retaining every case/deadline; D1079 records
two default-concurrency archive timing failures. All 1,313 units, seventeen final
static/build/component tasks, ten Auth cases, sixteen financial browser regressions
and twenty mutation/recovery smoke cases pass. All 185 pure files meet four-metric
100%. Frontend remains 0.0.102. Continue the atomic category editor/type cascade
(D1080), retained tree/editor, ordering, replacement deletion and financial navigation.
Phase 06.2/Phase 06 remain In progress without GCP or desktop prerequisites.

The [06.2 category-state checkpoint](evidence/06.2-category-state.md) adds
strict receipts, validated two-level trees and durable scoped recovery. All 31
selected SQL cases, 1,001 platform integrations, 1,313 units and seventeen final
static/build/component tasks pass. All 185 pure files meet per-file four-metric
100%; all twenty mutation/recovery smoke cases pass. Frontend remains 0.0.102.
Continue category lifetime/convergence, retained tree/editor, ordering and
replacement deletion, then complete financial navigation. Phase 06.2/Phase 06
remain In progress without GCP or desktop prerequisites.

The [06.2 retained account deletion dialog](evidence/06.2-account-delete-ui.md)
now supports current-impact review, eligible replacement, preserved financial
history and exact uncertain-request recovery in English/Spanish. All 28 deletion
browser cases, 38 account regressions, 24 reference visual pairs, 1,307 units and
seventeen final static/build/component tasks pass. All 183 pure files meet
four-metric 100%; all twenty mutation/recovery smoke cases pass. Frontend advances
to 0.0.102. Continue category state, retained
tree/editor, ordering and replacement deletion, then financial navigation.
Phase 06.2/Phase 06 remain In progress without GCP or desktop prerequisites.

The [06.2 transactional account deletion](evidence/06.2-account-delete.md)
now preserves history, payments and import identities through removal/replacement,
with exact replay, reviewed-impact checks and financial refresh. All 150 selected
SQL cases plus two actual backup-materialization cases, 1,307 units, 984 platform
cases and seventeen final static/build/component tasks pass. All 183 pure files
meet four-metric 100%; all twenty mutation/recovery smoke cases pass. Frontend
remains 0.0.101. Continue the retained bilingual
deletion dialog and browser/visual proof, then categories and financial navigation.
Phase 06.2/Phase 06 remain In progress without GCP or desktop prerequisites.

The [06.2 account deletion impact](evidence/06.2-account-deletion-impact.md)
adds current authorized dependency counts and replacement transfer checks through
the platform boundary. All 1,302 units, 982 platform cases and seventeen static/
build/component tasks pass; all 183 pure files meet four-metric 100%. All 42 final SQL cases, five final root checks and twenty mutation/recovery
smoke cases pass. Frontend remains 0.0.101.
Continue the transactional delete/replacement command and retained confirmation,
then categories and complete financial navigation. Phase 06.2/Phase 06 remain
In progress; GCP and desktop validation are not website/PWA prerequisites.

The [06.2 account ordering checkpoint](evidence/06.2-account-order.md) adds one
transactional complete-list reorder with current versions, server-derived ranks,
exact replay and filtered dragging. All 91 selected SQL cases, 978 platform cases,
1,300 units and seventeen final static/build/component tasks pass. All 182 pure
files meet per-file four-metric 100%. All 38 account browser cases and eight
enabled-grid reference comparisons and all twenty mutation/recovery smoke cases
pass. Frontend is 0.0.101.
Continue replacement deletion with dependent cleanup, then categories and complete
financial navigation. Phase 06.2/Phase 06 remain In progress without GCP or desktop.

The [06.2 retained account screens](evidence/06.2-account-ui.md) now support an
actual Accounts route, exact currency editing, repeated-conflict review, durable
uncertain-save recovery, name search and independent column preferences. All 28
account and 42 budget regression cases pass across Chromium/WebKit after the
recorded fixture corrections; 56 scoped reference visual pairs pass. All 977
platform integrations, 1,295 units and seventeen static/build/component tasks pass.
All 181 pure files meet per-file four-metric 100%; all twenty mutation/recovery
smoke cases pass. Frontend is 0.0.100.
Continue transactional account ordering, replacement deletion and categories.
Phase 06.2/Phase 06 remain In progress; GCP and desktop are not prerequisites.

The [06.2 atomic account editor](evidence/06.2-account-edit.md) commits balance and
all editor metadata under one version, with strict receipts and durable recovery.
All 69 SQL cases, 977 platform integrations, 1,284 units and seventeen static tasks
pass. All 178 pure files meet the four-metric 100% gate. All twenty mutation/recovery smoke cases pass.
Frontend remains 0.0.99; retained account/category screens and full 06.2 remain
In progress. Continue website/PWA implementation without GCP or desktop work.

The [06.2 active-account checkpoint](evidence/06.2-account-lifetime.md) binds
account state to the active budget and browser session, with live/periodic reads,
durable recovery and bounded restore resynchronization. The full platform run
passes 975 cases; the final affected run passes 73 after cancelable admission was
added. All 1,282 units pass and 178 pure files meet the four-metric 100% gate.
Frontend remains 0.0.99. All seventeen static/build/component tasks and ten browser
Auth cases and twenty mutation/recovery smoke cases pass. Continue retained account/category UI; 06.2/Phase 06 remain In progress
without GCP or desktop work.

The [06.2 account-state checkpoint](evidence/06.2-account-state.md) adds correlated
account receipts, immutable/optimistic records and durable scoped mutation recovery.
All 36 account/adapter SQL cases, 954 platform integrations and 1,281 units pass;
all 178 pure files meet the four-metric 100% gate. Frontend remains 0.0.99.
All seventeen static/build/component tasks and twenty mutation/recovery smoke cases
pass. Continue
account lifetime/convergence composition and retained account/category UI; Phase
06.2/Phase 06 remain In progress and require no GCP.

The [06.2 budget-entry checkpoint](evidence/06.2-budget-entry.md) adds concurrent,
coherent financial opening with bounded retries and explicit session ownership.
All 937 platform integrations, 1,277 units and seventeen static/build/component
tasks pass; all 176 pure files meet the four-metric 100% gate. Frontend remains
0.0.99. Continue retained account/category screens, financial mutations and live
route consumers. Full 06.2/Phase 06 remain In progress.

The [06.2 financial-read checkpoint](evidence/06.2-budget-contents.md) adds scoped
account/category/flow reads with current budget authority and consistent statement
snapshots. Seventy-four SQL cases, 923 platform integrations, 1,275 units and
seventeen static/build/component tasks pass. All 175 pure files meet the four-metric
100% gate. Frontend remains 0.0.99. Continue budget-entry lifetime/coherence and the
retained account/category consumers; full 06.2/Phase 06 remain In progress.

The [06.2 responsive toolbar checkpoint](evidence/06.2-budget-toolbar.md) keeps
budget actions reachable through More Options on narrow screens and with enlarged
text. All 42 form/grid/toolbar browser cases pass in Chromium/WebKit, including
touch, keyboard, focus and live permission changes. All 174 pure files meet the
four-metric 100% gate; all 1,271 units pass. Frontend is 0.0.99. Continue actual
financial Open readiness and accounts/categories. Full 06.2/Phase 06 remain
In progress; desktop and GCP are not prerequisites.

The [06.2 grouped-grid checkpoint](evidence/06.2-budget-grid.md) implements retained
grouping, within-group ordering and instance/person-scoped column settings, including
explicit layout recovery after encrypted export. All 911 platform integrations,
1,268 units, seventeen static/build/component tasks, twenty mutation/recovery smoke
cases, ten authentication cases and nine applicable PWA runtime cases pass. All
173 pure files meet per-file four-metric 100%. Eight replacement-browser cases pass;
retained visual comparison and native grid interactions have scoped evidence.
Frontend is 0.0.98. Continue responsive toolbar overflow (D1014), financial Open
readiness and accounts/categories. Full 06.2/Phase 06 remain In progress.

The [06.2 grouping read checkpoint](evidence/06.2-budget-sharing-reads.md) carries
persisted state through current reads and new receipts while preserving exact old
receipt replay. All 46 selected SQL cases pass after the recorded fixture correction;
all 910 platform integrations, 1,260 units, seventeen static/build/component tasks
and twenty mutation/recovery smoke cases pass. All 171 pure files meet per-file
four-metric 100%. The retained grouped grid and scoped settings remain next; full
06.2/Phase 06 stay In progress. Frontend remains 0.0.97.

The [06.2 grouping storage checkpoint](evidence/06.2-budget-sharing-storage.md)
persists explicit Personal/Shared state and preserves version-1 recovery while new
budget captures use version 2. The selected SQL scope has 293 passing cases after
its recorded fixture correction. All 907 platform integrations, 1,258 units,
seventeen static/build/component tasks, final root typing/lint and twenty smoke
cases pass; all 171 pure files meet per-file four-metric 100%. All eight replacement-browser
recovery cases pass. Budget read/mutation consumers and the retained grid
remain next; complete 06.2/Phase 06 and existing-data upgrade acceptance stay open.
Frontend remains 0.0.97.

The [06.2 ownership checkpoint](evidence/06.2-budget-ownership.md) resolves D988
with transactional co-owner deletion refusal, an owner-only count read and the
retained bilingual warning. All 85 selected SQL cases, 907 platform integrations,
1,256 units, seventeen static/build/component tasks, 24 form/ownership browser
cases and twenty mutation/recovery smoke cases pass. All 171 pure files meet the
four-metric gate. Thirty-two reference comparisons pass with the complete shared
style baseline. Frontend is 0.0.97. Continue explicit personal/shared state and the
grouped grid, then accounts/categories; full 06.2/Phase 06 remain open.

The [06.2 manual-form checkpoint](evidence/06.2-budget-forms.md) ports retained
create/edit and conflict dialogs, preserves confirmed full settings and protects
currency-only drafts. All 904 platform integrations, 1,254 units, seventeen static
and build tasks, twenty mutation/recovery smoke and 34 native form/onboarding
cases pass. All 170 pure files meet the per-file four-metric gate; 24 scoped
reference comparisons pass. Frontend is 0.0.96. Continue directly into the D988
co-owner delete boundary and grouped grid, then accounts/categories. Appearance,
sharing and later creation modes remain incomplete; full 06.2/Phase 06 stay open.
GCP, desktop work and a chat handoff are not prerequisites.

The [06.2 navigation controller](evidence/06.2-budget-navigation-session.md) adds
scoped durable selection/order, uncertain recovery, monotonic receipts and concurrent
settings convergence. It fixes a transport refresh boundary without changing SQL.
All 903 platform integrations, 1,251 units and seventeen static/build/component
tasks pass; all 169 pure files meet the per-file four-metric gate. All twenty
mutation/recovery smoke, ten Auth and eighteen native-browser onboarding cases pass. The retained budget grid/create/edit UI, accounts and categories
are next; full 06.2 and Phase 06 remain In progress.

The [06.2 navigation data checkpoint](evidence/06.2-budget-navigation.md) adds
current-user selection and complete ordering with version conflicts, current rights,
exact receipts and portable-source coverage. All 84 affected SQL cases, 882
platform integrations and 1,248 units pass; all 168 pure files meet the per-file
four-metric gate. All twenty mutation/recovery smoke cases pass. The retained grid
and financial-screen consumers remain pending; full 06.2 and Phase 06 remain In progress.

The [persisted welcome increment](evidence/06.1-welcome.md) implements hosted
welcome state, no-budget completion, the retained bilingual welcome, exact sample
retries and current selection. All 146 affected SQL cases, 879 platform integrations
and 1,245 units pass; all 167 pure files meet the per-file four-metric gate. The broad PWA run passes 79 cases with one existing unsupported WebKit
installation-protocol skip. After the final modal correction, eighteen onboarding,
twenty mutation/recovery smoke and 23 Auth/preferences cases pass. Sixteen retained
visual step comparisons pass across eight viewport/theme/text-size scenarios.
Continue directly into 06.2 budgets/accounts/categories; Phase 06 and mixed-platform R18 remain In progress. GCP and desktop
validation are not prerequisites.

The [explicit sample transaction](evidence/06.1-onboarding-sample.md) implements
first-budget eligibility, complete English/Spanish sample data, atomic selection
and welcome completion through shared mutations. Exact replay and concurrent
selection are verified with current authority and all-or-nothing rollback. The
final source passes 89 SQL cases, 873 platform integrations and 1,243 units; all
166 pure files meet per-file four-metric 100%. Phase 06.1 and R18 remain In progress:
bootstrap welcome state, persisted skip and the original welcome modal/browser
journeys are next. Continue website/PWA work without GCP or desktop prerequisites.

The [hosted capacity admission](evidence/05.4-hosted-capacity-admission.md) checks
current database headroom and private bucket configuration before creating a
snapshot. Exact claims, ownership, historical actors and previous generations are
preserved. All 152 selected SQL cases pass across the corrected runs; all 871
platform integrations, 1,237 units and sixteen budget-backup browser cases pass.
All 165 pure files meet per-file four-metric 100%. Phase 05 remains In progress
for deferred native and later upgrade obligations. All twenty mutation/recovery smoke cases pass. Continue directly into Phase 06.1
under the [website dependency review](evidence/05-web-dependencies.md), without GCP.

The [hosted capacity reader](evidence/05.4-hosted-capacity-reader.md) validates
current database-volume space and health through the existing server secret.
A guarded isolated free-project probe confirms the supported endpoint and actual
response shape, followed by verified deletion and independent absence. All 864
platform integrations and 1,234 units pass; all 164 pure files meet per-file
four-metric 100%. Backup-job admission still needs estimation and this observation
before capture. Phase 05 remains In progress; continue that integration without
GCP or desktop prerequisites.

The [replacement-browser proof](evidence/05.6-replacement-browser.md) removes
both the original database and persistent browser profile before recovery. Eight
focused cases pass across all four Chromium/WebKit source/destination combinations,
using separately saved budget/personal ZIPs and their passphrases. Exact rows,
images and explicit device choices survive. Destination authentication uses a
separate synthetic fixture; this is not real hosted or desktop evidence. Phase 05
remains In progress. Continue hosted storage headroom preflight without GCP or
desktop prerequisites.

The [passphrase-rotation increment](evidence/05.6-passphrase-rotation.md)
adds verified rewrapping of the existing identity, current-owner versioned SQL,
exact uncertain-save retries and English/Spanish controls. Four native browser
cases preserve old and new downloaded backups after source removal. All 116
affected integrations, four standalone CLI cases, 135 affected SQL/catalog cases
and 1,224 units pass; all 163 pure files meet per-file four-metric 100%.
All 57 PWA regression cases pass, with the existing WebKit installation-protocol
exception skipped. All twenty smoke cases, 25 components, ten affected archive
cases and final artifact checks pass. Phase 05 remains In progress. Continue fresh-profile replacement-browser proof without GCP or desktop.

The [owner-facing budget backup increment](evidence/05.5-budget-export-ui.md)
connects localized creation, durable uncertain-request replay, bounded job controls,
generation discovery and verified saved ZIPs. Eight native cases pass in Chromium
and WebKit, including actual SQL publication, independent decryption, recovery
into a fresh database after source removal, cancellation and ownership revocation.
All 52 affected integrations, 1,220 units and 53 PWA regression cases pass;
the existing WebKit installation-protocol case remains skipped. Builds, styles,
components and artifact checks pass. Phase 05 remains In progress; continue the applicable
05.6 passphrase rotation and replacement-browser requirements without GCP or desktop.

The [disposable budget export Worker increment](evidence/05.5-budget-export-worker.md)
binds one renewable generation hold to current-session metadata, bounded byte
transfers, verified encrypted assembly and streamed delivery. All 48 focused
integrations and 1,215 units pass, including consumed/late image-buffer clearing.
All 222 native storage cases pass, including eight new budget Worker cases across
Chromium and WebKit. Owner-facing generation discovery, creation and saved-file
recovery are next. Phase 05 remains In progress; continue
website/PWA work without GCP or desktop prerequisites.

The [startup archive cleanup increment](evidence/05.5-startup-archive-cleanup.md)
reclaims abandoned encrypted scratch work through a disposable Worker. Exact
ownership and exclusive locks preserve active and unverified files. Committed
metadata batches continue automatically; uncertain native work stops with a
localized retry. Both languages and browser engines verify offline cleanup and
600-name recovery, while all 214 storage and 45 PWA regression cases pass. Budget
export controls remain required. Continue website/PWA work without GCP or desktop.

The [localized restore increment](evidence/05.5-restore-ui.md) connects actual
selected ZIPs, independent passphrases, grouped SQL projection, verified images and
three explicit preference choices. Durable tracking survives reload; serialized
resolution distinguishes a committed receipt from confirmed absence. Completion
requires exact publication readback before device adoption. Native English/Spanish
recovery, missing-companion/duplicate refusals and uncertain submission pass in both
browser engines. Phase 05 remains In progress. Budget export controls and startup
temporary-job recovery remain required; continue without GCP or desktop gates.

The [production recovery runtime](evidence/05.5-recovery-runtime.md) bundles the
selected-file Worker and pinned image decoder with the website/PWA. Exact package,
asset and notice verification pass. Both browsers recover real saved archives with
the built decoder; offline byte checks and update controls pass after a bounded
static-cache correction. Localized restore, durable completion/device adoption and
combined native SQL/image evidence remain required. Continue without GCP or desktop.

The [grouped recovery controller](evidence/05.5-grouped-restore.md) processes selected
files sequentially, renews every stage through review and projects the whole group
before image upload. Explicit destination settings, notifications and device choices
remain independent. All 58 affected integrations and 57 focused SQL checks pass,
including durable publication of 130 accounts. Production decoder packaging, native
SQL/image composition and localized recovery remain required. Continue website/PWA
implementation without GCP or desktop prerequisites.

The [disposable recovery Worker](evidence/05.5-recovery-worker.md) verifies one
selected File per attempt, streams rows under the current session and binds a
separate image pass to the first authenticated manifest. Native Chromium/WebKit
controls cover saved files, retry, cancellation, transfer erasure and exact cleanup.
Production decoder packaging, whole-group SQL/image composition and localized
recovery remain required. Continue website/PWA implementation without GCP or desktop.

The [renewable restore coordinator](evidence/05.5-restore-coordinator.md) binds
staged archives to the current session, appends exact bounded chunks and resumes
per-stage projection from committed progress. Real local SQL composes a 130-account
budget and personal settings into one durable atomic restore, confirmed by readback.
Full Worker/group orchestration, verified image delivery and localized recovery
remain required. Continue website/PWA implementation without GCP or desktop.

The [ordered recovery increment](evidence/05.5-restore-image-order.md) validates
all source rows before processing any image, using bounded encrypted descriptors.
A cooperative projection boundary preserves cancellation and original failures.
All 44 affected integration cases and sixteen native delivery cases pass locally.
Full SQL restore composition, grouped selection, durable completion and the recovery
screen remain required. Continue website/PWA implementation without GCP or desktop.

The [localized personal export increment](evidence/05.5-personal-export-ui.md)
adds the signed-in English/Spanish export dialog, explicit device preferences,
passphrase recovery preparation and bounded service-worker registration. Both
browsers save actual encrypted attachments that independently recover all thirteen
personal SQL kinds and images after capture removal. Retry, cancel and modal closure
revoke native offers and release staging files. Full streamed restore, budget export
controls and pending-job startup recovery remain required. Continue website/PWA work
without GCP or desktop prerequisites.

The [disposable personal export Worker increment](evidence/05.5-personal-export-worker.md)
connects active-session capture and image reads to a dedicated archive Worker.
Only validated requests, image bytes and encrypted recovery material cross the
boundary. Actual browser delivery survives capture release, stops on session end
and terminates the Worker after bounded cleanup. Source/key correlation, message
ordering and original budget behavior remain enforced. Localized save/download and
full restore screens remain required. Continue website/PWA work without GCP.

The [current-session personal image increment](evidence/05.5-personal-image-download.md)
connects captured image reads to active Auth credentials, strict signed destinations,
bounded verified bytes and session cancellation. An actual disposable SQL capture
now composes all thirteen personal kinds and images into an encrypted archive, then
independently recovers exact bytes after confirmed capture disposal. Worker delivery,
streamed restore ordering and localized recovery UI remain required. Continue
website/PWA implementation without GCP or desktop prerequisites.

The [personal archive assembly increment](evidence/05.5-personal-archive-writer.md)
composes captured personal rows and images into encrypted portable archives using
bounded memory and encrypted temporary descriptors. Budget and personal exports
share browser ownership, complete ZIP receipt verification and session-scoped
retained reads. Independent passphrase recovery verifies exact source bytes and
catalog boundaries. Current image transport, delivery UI and streamed recovery
composition remain required. Continue website/PWA work without GCP or desktop.

The [encrypted temporary descriptor increment](evidence/05.5-personal-part-spool.md)
adds bounded, authenticated browser scratch storage for personal archive catalogs.
Only encrypted descriptors reach disk; a disposable key binds each record to its
capture and position. Native storage errors remain specific after cancellation,
and owned plaintext copies are cleared after encryption. Complete personal archive
assembly, captured images, delivery and localized recovery UI remain required.
Continue website/PWA implementation without GCP or desktop prerequisites.

The [personal export lifetime increment](evidence/05.5-personal-export-session.md)
connects captures to the active browser session, renews before use and during long
work, and attempts bounded disposal afterward. Budget and personal exports share
one lifetime manager while retaining separate validated data contracts. Sign-out,
clock changes, stale replies and changed capture metadata stop work. All 78 affected
integration cases and the real SQL adapter round trip pass. Continue encrypted
personal archive composition and localized recovery UI without GCP or desktop.

The [immutable personal export increment](evidence/05.5-personal-export-capture.md)
adds current-user capture, durable exact retry, image holds and bounded reads,
renewal and disposal. Scheduled cleanup reuses the existing restore maintenance
path. Shared contracts verify source identity, cursors, checksums and byte counts;
the web data capability cancels on session changes. All 154 affected SQL cases
and 61 transport/orchestration cases pass. Encryption, browser delivery and complete
localized recovery screens remain required. Continue website/PWA work without GCP.

The [personal export source increment](evidence/05.5-personal-export-source.md)
adds exact fixed serializers for all thirteen personal kinds and current-session
source validation. Explicit device language, locale, appearance and text scale can
be copied into archive settings without changing live settings. Operational backup
objects are excluded; unsupported documents and credential-bearing provider fields
are refused. Immutable capture, image holds, bounded public reads, encryption and
browser delivery remain required. Continue website/PWA work without GCP or desktop.

The [restored-image service increment](evidence/05.5-restore-image-api.md) connects
bounded browser uploads to current-user preparation, actual stored-byte decoding,
service-only evidence and current-user confirmation. Browser metadata cannot mark
an image verified. The initial image deadline survives concurrent staging renewal;
publication remains separate and atomic. Verification results are recorded in the
increment. Personal export/device choices, streamed recovery and localized recovery
screens remain required. Continue website/PWA work without GCP or desktop gates.

The [durable restore job increment](evidence/05.5-restore-jobs.md) accepts a
current-session commit and executes through the existing SQL scheduler after the
browser closes. Publication and successful job settlement share one transaction;
current session, membership, instance, selection, preferences and claim deadlines
remain mandatory. The shared platform exposes strictly correlated admission and
completion. Compatibility and final browser evidence are recorded in the increment.
Image-service composition, personal export/device preferences and complete localized
recovery UI remain required. Continue website/PWA work without GCP or desktop gates.

The [restore lease deadline fix](evidence/05.5-restore-lease-fencing.md) preserves
original expiry through append and whole-selection renewal. An operation that
crosses that deadline rolls back its extension and staged writes. Both original
counterexamples now refuse; all 158 affected SQL cases pass. Durable restore jobs
and complete browser composition remain required. Continue website/PWA work
without GCP or desktop prerequisites.

The [restore session authority fix](evidence/05.5-restore-session-fencing.md)
serializes Auth session changes with current identity checks and rejects expiry
by actual wall-clock time during long restore statements. A reproduced stale
snapshot previously retained access after session deletion; the corrected control
refuses it. Existing mutation authorization is preserved, and maintenance can
still discard expired stages after user session loss. Final compatibility proof
is recorded in the increment evidence. Continue durable restore jobs and browser
composition without GCP or desktop gates.

The [authenticated staging API](evidence/05.5-restore-staging-api.md) exposes bounded
row upload, immutable selection, projection, review, progress, renewal and disposal
through the shared platform adapter. Current membership and stage ownership remain
mandatory; private image attestation and publication stay closed. Strict portable
schemas correlate responses and retain exact preference versions. SQL, transport
and final artifact verification are recorded in the increment evidence. Durable
commit authorization, image-service composition, personal export and localized UI
remain required. Continue website/PWA implementation without GCP or desktop gates.

The [atomic publication increment](evidence/05.5-restore-publication.md) commits
restored native rows, fresh owner access, explicit personal choices, revisions,
durable replay receipts and staging disposal together. Receipts survive cleanup
without regranting access. Browser session invalidation rehydrates server state;
device preference archive composition remains separate. All 26 publication cases
pass; corrected catalog/constraint checks pass 69 cases after two inventory findings.
Original wide-run failures remain recorded. Current-session public restore/jobs,
personal export and localized UI remain required. Continue website/PWA work without
GCP or desktop gates, through verified checkpoints and compaction.

The [explicit preference decision guard](evidence/05.5-restore-preference-decisions.md)
binds both keep/use-backup choices to current destination settings and selected
recovery stages. Missing rows and unversioned notification kinds are covered by the
same transaction lock. Timestamp hashing is canonical across database timezones.
No preference is written or publication granted by a review alone. All 194 corrected SQL cases across twelve suites and eighteen browser smoke cases
pass, along with static and artifact checks. Original failures remain in evidence. Atomic publication, personal export, current-session restore/jobs
and localized UI remain required. Continue website/PWA work without GCP.

The [shared native writer](evidence/05.5-restore-native-materialization.md) gives
rollback validation and later publication one 43-kind database write/check path.
Every financial invariant, retained-value comparison, cycle completion and current
selected authority check remains. Private execution is closed to application roles.
All 375 SQL cases across 26 suites and eighteen browser smoke cases pass, along
with static, package and artifact gates. Actual evidence and hashes are retained.
Atomic publication, preference conflict decisions, personal export, current-session
restore/jobs and localized recovery UI remain required. Continue website/PWA work
through verified checkpoints without GCP or deferred desktop gates.

The [interrupted-operation checkpoint](evidence/05.5-restore-operation-state.md)
returns archived active work to resumable data states without creating jobs. Counts,
prior completed images and source history remain. After a fixture currency-guard
correction, all twelve state controls and 54 compatibility checks pass on unchanged
production bytes; the wide run's 213 passes/one failure remain recorded. All 1,136
units and 148 per-file pure coverage gates pass. D841–D843 are resolved. Atomic
publication and export/UI composition remain required. Continue website/PWA work
without GCP through verified checkpoints and compaction.

The [theme checkpoint](evidence/05.5-restore-theme-data.md) preserves complete
light/dark appearance, exact typography values and safe color/font syntax. All 156
SQL cases/twelve suites pass after D840's qualified-column correction; all 1,136
units and 148 pure-file four-metric coverage gates pass. The PWA gate passes thirteen
cases with its one existing Chromium-only installation check skipped in WebKit,
including four new browser color controls. D839's CSS-whitespace mismatch is fixed.
Restore publication and export/UI composition remain required. Continue website/PWA
implementation without GCP through checkpoints and compaction.

The [system-message checkpoint](evidence/05.5-restore-system-messages.md)
retains optional literal title/message text and refuses unsupported action or
authority fields. All 104 SQL cases across eight suites and 1,062 units pass;
146 pure files meet per-file four-metric 100%. All fifteen retained notification
kinds now have semantic payload validation. Appearance, atomic publication and
export/UI composition remain required. Continue website/PWA implementation without
GCP through checkpoints and compaction.

The [event-notice checkpoint](evidence/05.5-restore-notification-notices.md)
validates thirteen retained notice kinds, keeps actor/invitation history inactive
and maps bank connections only within selected source budgets. The 139-case SQL
run has 138 passes and one test-arrangement failure; all seventeen corrected
personal-projection cases pass on unchanged production bytes. All 139 cases have
passing evidence across those runs. D838 is resolved. All 1,035 units pass and
145 pure files meet per-file four-metric 100%. System messages, appearance data,
publication and export/UI composition remain required. Continue website/PWA work
without GCP through verified checkpoints and compaction.

The [bill-due digest checkpoint](evidence/05.5-restore-notification-digest.md)
retains exact per-currency totals and maps selected budget/flow references while
keeping unavailable or historical references inactive. The initial 126-case SQL
run has 123 passes/three fixture-ID failures; all ten corrected digest controls
pass on unchanged production bytes, giving all 126 cases passing evidence across
the retained runs. All 1,030 units pass and 144 pure files meet four-metric 100%.
D837 is resolved. Other notifications, appearance data, publication and export/UI
composition remain required. Continue website/PWA work without a GCP dependency.

The [provider preference checkpoint](evidence/05.5-restore-provider-preferences.md)
retains provider/model choices without credentials, endpoint configuration or
capability authority. All 116 SQL cases across nine suites and 985 units pass;
143 pure files meet per-file four-metric 100%. D836's trailing-newline mismatch is
resolved. Notification bodies, appearance data, publication and export/UI composition
remain required. Continue website/PWA implementation without a GCP prerequisite.

The [chart preference checkpoint](evidence/05.5-restore-chart-preferences.md)
adds strict retained chart choices and shared source-budget/account mapping with
planner columns. Historical references remain inactive. All 208 SQL cases across
thirteen suites and 926 units pass; 142 pure files meet per-file four-metric 100%.
D835's migration parser failure is resolved. Provider choices, notification bodies,
appearance data, publication and export/UI composition remain required. Continue
website/PWA implementation through checkpoints without a GCP dependency.

The [planner preference guard](evidence/05.5-restore-planner-preferences.md)
retains layout choices and maps account columns through explicitly selected source
budgets. Deleted columns receive durable inactive markers, including across later
restores. The wide SQL run records 195 passes and one stale routine-count assertion;
all 28 corrected planner/staging controls pass on unchanged production bytes. All
891 units pass; 140 pure files meet per-file four-metric 100%. Chart and other
personal JSON, publication and export/UI composition remain required. Continue
website/PWA implementation without GCP through checkpoints and compaction.

The [saved display preference guard](evidence/05.5-restore-display-preferences.md)
retains optional text scale and typed budget destinations without inventing defaults
or accepting arbitrary routes. Native validation rechecks exact settings; current
live settings remain untouched. All 138 affected SQL checks and 862 units pass;
139 pure files meet per-file four-metric 100%. Planner/chart/provider/notification/
appearance semantics, publication and export/UI composition remain required.
Continue website/PWA implementation without GCP through checkpoints and compaction.

The [retained receipt proposal guard](evidence/05.5-restore-receipt-proposals.md)
validates complete versioned review facts and consistently remaps every embedded
category, flow and schedule reference. Selected live resources reuse destination
IDs; deleted resources and original authors remain inert. All 245 affected SQL
checks and 841 units pass; 138 pure files meet per-file four-metric 100%. Other
personal JSON and atomic publication remain required. Continue website/PWA work
without GCP, including after checkpoints and compaction.

The [saved import interpretation guard](evidence/05.5-restore-import-options.md)
validates explicit versioned CSV/OFX/QFX settings before restore projection and
native revalidation. Format/source mismatches, ambiguous financial columns,
unsafe counters and unknown authority fields fail atomically. Empty settings stay
unspecified, while generic archive capture remains lossless. All 191 affected SQL
checks and 808 units pass; 137 pure files meet per-file four-metric 100%. Other
retained JSON and atomic publication remain required; continue website/PWA work.

The [retained shopping closeout validation](evidence/05.5-restore-closeout.md)
preserves original item names and exact decimal quantities independently of live
item edits. Shared TypeScript and private PostgreSQL rules reject malformed,
unsafe or unrecognized snapshot facts before projection commits and during native
revalidation. All 161 affected SQL checks and 803 units pass; all 136 pure files
meet per-file four-metric 100%. Other retained JSON semantics and atomic publication
remain required. Continue website/PWA implementation without GCP.

The [scheduled restore maintenance](evidence/05.5-restore-housekeeping.md)
uses the existing authenticated worker to purge at most 256 private staging records
and clean one retired image per invocation. Service selection excludes active
restores and accepts no caller-selected identity. Independent maintenance uses
explicit elapsed/UTC clocks and a four-request concurrency bound. Local SQL,
HTTP, unit/coverage and browser checks verify this increment; complete restore
publication and its user interface remain required. Continue website/PWA work
without GCP.

The [retired-image cleanup service](evidence/05.5-restored-image-cleanup.md)
composes fenced SQL claims with exact Storage deletion and object-specific absence
readback. Late uploads remain eligible for another sweep; live published metadata
and active reservations remain protected. All 796 units, 604 platform integrations
and 84 affected SQL checks pass, with all 132 pure files individually at four-metric
100%. Scheduled invocation, retained JSON semantics and atomic restore publication
remain required. Continue website/PWA implementation without GCP.

The [restored-image byte pipeline](evidence/05.5-restored-image-bytes.md) composes
private reservations, immutable uploads, actual stored-byte decoding and exact SQL
verification receipts. Lost replies, cancellation and revocation preserve recoverable
state and cleanup ownership. All 789 units pass, with all 130 pure files at per-file
four-metric 100%; 595 platform integrations and the affected real SQL controls pass.
Cleanup service composition, remaining JSON semantics and atomic publication remain
required. Continue website/PWA implementation without GCP.

The [private restored-image protocol](evidence/05.5-portable-restore-images.md)
reserves allocated file IDs without publishing metadata, binds exact trusted image
attestations and retains cleanup identities after cancellation. Retired IDs cannot
be reused while late storage deletions may still finish. Complete byte-upload/runtime
composition, remaining JSON semantics and atomic publication remain required.
Continue website/PWA implementation without GCP.

The [native financial trial](evidence/05.5-native-restore-trial.md) exercises actual
financial tables, triggers, deferred relationships and shared calculations, then
rolls back every trial write. All 208 affected SQL checks pass. Exact retained values,
permanent currency guards and complete selected dependencies must survive native
application. Images, remaining JSON semantics and atomic publication still require
completion. Continue website/PWA implementation without GCP; a successful trial is
not a publication receipt or complete recovery acceptance.

The [personal projection increment](evidence/05.5-portable-personal-projection.md)
projects all thirteen personal kinds through the shared durable receipt protocol.
Selected budgets and personal dependencies validate as one native graph. Unavailable
notification budget links and all original invitations survive as inert history,
without recreating users, invitations or access. Financial trigger validation,
remaining JSON semantics, verified images and atomic publication remain required.
Continue website/PWA implementation without GCP; no complete recovery row advances.

The [projected native-validation increment](evidence/05.5-projected-budget-validation.md)
checks durable output against actual native constraints, exact values and selected
references, including synthesized inert actors. All 168 SQL checks pass. Source
and projected rows must agree; partial, altered, occupied or expired stages fail
without live writes. Personal dependencies, financial triggers, remaining JSON
semantics, verified images and atomic publication remain required. Continue
website/PWA implementation without GCP; no complete recovery acceptance advances.

The [durable projection increment](evidence/05.5-durable-budget-projection.md)
persists at most 64 projected rows per transaction with exact retry receipts and
resumption across database sessions. Partial failure, expiry and conflicting cursors
leave committed progress intact; cancellation removes provisional output within the
existing cleanup bound. All 154 SQL checks pass. Native financial validation,
remaining JSON semantics, images and atomic publication remain required.
Continue website/PWA implementation without GCP.

The [budget projection increment](evidence/05.5-portable-budget-projection.md)
applies allocated IDs, restoring-user ownership and inert actor bindings to retained
budget rows. Historical snapshots and occurrence overrides receive consistent mapped
references while scalar precision survives. Restored bank connections require fresh
authorization. All 141 SQL checks pass. Durable projected rows, remaining JSON
semantics, financial validation, images and atomic publication remain required.
Continue website/PWA implementation without GCP.

The [actor binding increment](evidence/05.5-portable-restore-actors.md)
assigns replay-stable inert identities to selected original actors, including IDs
matching the current login. Exact origin namespaces may reuse selected historical
records; no users, memberships or live attribution records are created. All 124
relevant SQL cases have passing evidence across the wider graph and corrected
staging suite. Full row projection, financial triggers, images and atomic
publication remain required. Continue website/PWA implementation without GCP.

The [inert attribution increment](evidence/05.5-portable-attribution.md)
preserves original actors in budget-scoped historical records without creating users
or access grants. Sixteen live/inert alternatives retain required attribution and
scope constraints. The full local database graph passes 1,396 checks; subsequent
scope-test and shopping-transition corrections pass all 119 affected checks.
Actor binding, full row projection, financial triggers, images and atomic
publication remain required. Continue website/PWA implementation without GCP.

The [historical identity increment](evidence/05.5-portable-restore-history.md)
keeps stable schedule, account, category and flow identities after original resource
deletion, including transfer accounts and parent categories in historical snapshots.
Selected live rows reuse their allocated IDs; missing rows receive scoped inert IDs
without creating live resources. All 96 SQL checks and package checks pass. Inert
actor attribution, full row projection, financial triggers, images and atomic
publication remain required. Continue website/PWA work without desktop or GCP.

The [destination mapping increment](evidence/05.5-portable-restore-mapping.md)
allocates replay-stable resource IDs and maps ownership/composite keys through an
immutable selected-source set. Existing destination collisions and late expiry
roll back allocation. All 84 SQL checks and package build/lint/type checks pass.
Captured ready bank connections validate without restoring excluded credentials.
Historical identities, inert attribution, row projection, financial triggers, images
and atomic publication remain required; no whole acceptance row advances.

The [native constraint/reference increment](evidence/05.5-portable-restore-constraints.md)
checks actual native table constraints and all 127 retained foreign keys against
explicitly selected staged sources. Silent numeric rounding is rejected; JSON null
and nested numeric precision survive validation. All 70 database checks and package
build/lint/type checks pass. Financial triggers, destination identities, inert
attribution, images and atomic publication remain required. No acceptance row
advances; continue website/PWA implementation without desktop or GCP dependencies.

The [authorized row-staging increment](evidence/05.5-portable-restore-staging.md)
accepts 64 KiB units, assembles large native rows, rejects duplicate source keys and
scope mismatches, and commits exact retry receipts with transactional cleanup.
All 55 database checks, package build/type/lint checks, eighteen mutation smoke
cases and final static/artifact checks pass. Staging remains
private and never writes live financial rows. Dependency/table/financial validation,
identity remapping, images, atomic publication, public transport and shared UI remain
required. Continue website/PWA implementation without desktop or GCP dependencies.

The [lossless row-validation increment](evidence/05.5-portable-row-validation.md)
binds all 47 retained entity profiles to the actual schema and validates exact field
sets, canonical wire types and native domains inside PostgreSQL. All 39 database
checks and 782 units pass; 128 pure files retain per-file four-metric 100%.
Both type catalogs and the complete privilege matrix pass. All 574 integrations
and 25 components pass on the unchanged second package graph; D795 retains two
setup-hook timeouts from the first graph. All eighteen mutation smoke cases and
final artifact checks pass. Authorized staging, dependency/table
constraints, atomic restore, personal-asset export and shared UI remain required.
Continue website/PWA implementation without desktop or GCP dependencies.

The [logical row-framing increment](evidence/05.5-portable-row-framing.md)
validates actual newline counts, safe contiguous offsets and incremental UTF-8 across
authenticated data parts, requiring complete entity streams before recovery finishes.
All twenty focused recovery integrations and 782 units pass; 128 pure files retain
per-file four-metric 100%. Rows larger than one processing unit retain bounded state.
The final graph passes 574 integrations, 25 components, sixteen actual delivery
cases, nine PWA cases and eighteen mutation smoke cases. One Chromium-only audit
is inapplicable in WebKit. Final source/artifact checks pass.
Exhaustive JSON/field/dependency validation, personal-asset export, durable atomic
restore and shared UI remain required. Continue website/PWA work without desktop or GCP.

The [authenticated recovery increment](evidence/05.5-authenticated-archive-recovery.md)
composes bounded production key/root/page/part authentication over the native catalog,
with actual image decoding and persistent global object uniqueness. All eighteen
focused recovery integrations and sixteen actual saved-download controls pass;
775 units across 113 files and 127 pure files retain per-file four-metric 100%.
The final package graph passes 572 integrations and 25 components; all 188 native
storage/index/catalog cases, sixteen delivery cases, nine PWA cases and eighteen
mutation smoke cases pass. One Chromium-only audit is inapplicable in WebKit.
Final source/artifact checks pass.
Logical row/dependency validation, personal-asset export, durable atomic restore and
shared UI remain required. D772's earlier raw-file timeout stays open. Continue
website/PWA implementation without desktop or GCP dependencies.

The [indexed recovery increment](evidence/05.5-indexed-archive-recovery.md)
fully scans immutable selected archives into a scoped persistent catalog and reads
entries once through the shared strict CRC reader. All 770 units, 554 integrations,
25 components, 186 actual storage/index/catalog cases, sixteen delivery cases and
nine PWA cases pass; 126 pure files retain per-file four-metric 100%. Both engines
verify atomic consumption, rollback, lost commit acknowledgment, corrupt records,
261-entry recovery, admission and cancellation. All eighteen mutation smoke cases and final source/artifact checks pass. Production authenticated recovery and exhaustive row/dependency
validation, personal-asset export, atomic restore and shared UI remain required;
D772's earlier raw-file timeout stays open. Continue without desktop or GCP dependencies.

The [selected-archive staging increment](evidence/05.5-selected-archive-staging.md)
copies user-selected files into exclusive owned storage and verifies every bounded
range against intended-byte receipts before recovery validation. All 765 units,
550 integrations, 25 components, 152 actual storage cases, sixteen delivery cases
and nine PWA cases pass; 125 pure files retain per-file four-metric 100%. Both engines
preserve staged bytes after original-file replacement and reject tampering, quota,
cancellation and stalled reads with independent cleanup. All eighteen local smoke cases and final artifact review pass. D772's earlier raw selected-file timeout remains open.
Production entry catalogs, authentication, exhaustive row/dependency codecs,
personal-asset export, atomic restore and shared UI remain required. Continue
website/PWA implementation without desktop or GCP dependencies.

The [PWA and archive delivery increment](evidence/05.5-pwa-archive-delivery.md)
adds one-use bounded native browser downloads and explicit service-worker
registration with offline navigation and user-approved localized updates. All 763
units, 539 integrations, 25 components, 124 storage cases, sixteen delivery cases
and nine PWA cases pass; 124 pure files retain per-file four-metric 100%. One
Chromium-only installability audit is inapplicable in WebKit. UI advances to 0.0.76.
All eighteen local smoke cases and final artifact review pass. D772 retains a distinct
raw selected-file recovery timeout. Selected-file staging, exhaustive row/dependency
validation, personal-asset export, atomic restore and shared financial UI integration
remain required; no whole recovery acceptance row advances. Continue website/PWA
implementation without desktop or GCP dependencies.

The [encrypted budget export increment](evidence/05.5-encrypted-budget-export.md)
composes held metadata, exact data ciphertext, encrypted captured images, linked
portable pages, recovery key and encrypted root into a fully verified owned archive.
All 756 units, 518 integrations, 21 components and 124 actual Chromium/WebKit cases
pass; 123 pure files retain per-file four-metric 100%. Both engines independently
recover all 261 entries in the two-page boundary fixture, reject cross-page identity
collisions, and preserve verified local readback after hosted hold release. All eighteen local smoke cases and final artifact review pass. Actual user
download delivery, personal-asset
export and atomic restore remain required. Continue without desktop or GCP dependencies.

The [archive receipt and accounting increment](evidence/05.5-archive-receipts.md)
adds fixed-size intended-content digests and exact reverse export totals. All 756
units, 506 integrations, 21 components and 112 actual Chromium/WebKit cases pass;
123 pure files retain per-file four-metric 100%. Both browsers reject same-size
valid-ZIP replacements that pass CRC, and completely verify 2,600-entry archives
before bounded cleanup. All eighteen local smoke cases and final artifact review pass. Encrypted
export composition, download ownership and atomic restore remain required. Continue
implementation without desktop or GCP dependencies.

The [browser archive assembly](evidence/05.5-browser-archive-assembly.md) adds
bounded abandoned-job discovery and an owned archive/directory-spool writer.
All 749 units, 500 integrations, 21 components and 104 actual Chromium/WebKit cases
pass; 121 pure files retain per-file four-metric 100%. Both browsers fully recover
2,600 entries across bounded directory-copy windows and eleven cleanup steps.
All eighteen browser/database smoke cases and final artifact review pass. Encrypted
export composition,
content validation, download ownership and atomic restore remain required. Continue
implementation without desktop or GCP dependencies.

The [owned browser jobs](evidence/05.5-browser-archive-jobs.md) compose exclusive
Web Locks, scoped OPFS files, canonical markers and bounded indexed cleanup.
All 749 units, 500 integrations, 21 components and 72 actual Chromium/WebKit cases
pass; 121 pure files retain per-file four-metric 100%. Actual uncertain native
acknowledgments retain ownership until Worker termination and fresh reclamation.
Foreign files and mismatched markers are preserved. All eighteen browser/database
smoke cases and final artifact review pass. Stale-job discovery, complete encrypted archives and atomic
restore remain required. Continue implementation without desktop or GCP dependencies.

The [transactional browser index](evidence/05.5-browser-archive-index.md) adds
committed technical job ownership, atomic name uniqueness and bounded cleanup.
All 746 units, 500 integrations, 21 components, 32 actual Chromium/WebKit storage/index
cases and eighteen browser/database smoke cases pass; 120 pure files retain
per-file four-metric 100%. Actual abort-after-request-success and lost-commit-delivery
controls distinguish committed state from provisional requests. Owned OPFS job
composition, complete encrypted archives and atomic restore remain pending. Continue
implementation without a checkpoint pause or GCP dependency.

The [browser storage foundation](evidence/05.5-browser-archive-storage.md) adds
bounded checked native writes and an exclusive read lease, fixing an actual Chromium
File mutation finding. All 741 units, 500 integrations, 21 components, fourteen real
Chromium/WebKit storage cases and eighteen browser/database smoke cases pass; all
119 pure files retain per-file four-metric 100%. UI advances to 0.0.75 for complete
English/Spanish recovery error copy. Persistent indexed job staging, complete
encrypted archive composition and atomic restore remain pending; no whole acceptance
row advances. Continue implementation without a checkpoint pause or GCP dependency.

The [bounded reader increment](evidence/05.5-bounded-zip-reader.md) adds contiguous
archive traversal and strict per-entry CRC extraction through bounded range IO.
All 735 units, 473 integrations, 21 components and eighteen browser smoke cases
pass; 118 pure files retain per-file four-metric 100%. The production reader recovers
every entry in complete 65,536-entry and over-4-GiB synthetic archives, with independent
CRC validation and cleanup. Browser storage staging, complete encrypted archive
composition and atomic restore remain pending; no whole acceptance row advances.

The [bounded ZIP increment](evidence/05.5-bounded-zip.md) adds exact stored-ZIP64
framing and a bounded one-entry writer using the approved library. All 730 units,
463 integrations, 21 components and eighteen browser smoke cases pass; 117 pure
files retain per-file four-metric 100%. Complete synthetic containers cross 4 GiB
and 65,535 entries with independent CRC validation. D730 preserves an interrupted
diagnostic controller; fresh bounded validation completes. Production range reading,
disk staging, complete encrypted archives and atomic restore remain pending.

The [captured-image increment](evidence/05.5-captured-images.md) adds exact held-image
authorization and verified byte copies through the bounded noncacheable endpoint.
All 722 units, 457 integrations, 21 components, 104 scoped SQL and eighteen browser
smoke cases pass; 116 pure files retain per-file four-metric 100%. Actual managed
metadata/image composition, renewal, denial after release/expiry/revocation, runtime
budgets and independent disposable absence pass. Streamed archives, atomic restore
and storage headroom remain pending; no whole acceptance row advances.

The [retained export metadata increment](evidence/05.5-export-metadata.md) adds
current-owner held context and bounded reverse descriptor pages after plaintext
snapshot cleanup. All 719 units, 450 integrations and 21 components pass; 115 pure
files retain per-file four-metric 100%. All 116 relevant SQL cases across nine suites pass.
All eighteen browser/database smoke cases pass. Final artifact review passes. The subsequent captured-image replay also verifies actual
managed metadata composition. No acceptance row
advances; continue captured-image access, streamed archives and atomic restore.

The [automatic download lifecycle](evidence/05.5-download-renewal.md) adds immediate
renewal after begin replay, periodic renewal, conservative suspension-aware deadlines
and bounded cleanup with explicit confirmation. All 713 units, 446 integrations and
21 components pass; 114 pure files retain per-file four-metric 100%. All eighteen browser/database smoke cases and final artifact review pass. No whole acceptance row advances.
Continue immutable export metadata and archive/restore implementation.

The [05.5 authenticated download increment](evidence/05.5-download-access.md)
exposes strict scoped lease controls and bounded user-token Edge reads. The endpoint
checks current ownership and a personal hold before and after verified private IO;
direct Storage remains closed. All 712 units, 427 integrations, 21 components and
84 relevant SQL cases pass; 114 pure files retain four-metric 100%. All eighteen browser/database smoke cases pass. Actual managed reads, denial after release/expiry/revocation, runtime budgets and
independent disposable absence also pass. Final artifact and document review pass. Automatic renewal,
complete archive/restore and headroom preflight remain unfinished; no whole acceptance
row advances. Continue website/PWA work without desktop or GCP.

The [05.4 public backup management increment](evidence/05.4-backup-management.md)
adds authenticated owner creation with exact replay, published-generation discovery
and separate actor-private job discovery through the shared scoped adapter. All 710
units, 407 integrations, 21 components and 173 relevant SQL cases across eleven suites
pass; 114 pure files retain four-metric 100%. All eighteen browser/database smoke cases and actual managed
public creation, replay, discovery, revocation and independent decryption pass. Complete browser export/restore and storage headroom preflight
remain unfinished; no whole acceptance row advances. Continue without desktop or GCP.

The [05.4 automatic housekeeping increment](evidence/05.4-backup-housekeeping.md)
adds bounded scheduled staging purge, retirement, terminal discard and independently
verified ciphertext deletion. All 706 units, 401 integrations, 21 components,
153 relevant SQL cases across eleven suites and 18 browser/database smoke cases pass;
114 pure files retain four-metric 100%. Actual free Supabase cron preserves an active
download, retires the oldest generation, deletes eight ciphertext objects and a late
arrival, then independently recovers all sixteen objects in the retained pair.
Temporary-project absence is independently verified. Public creation/discovery and
complete browser export/restore remain unfinished; continue without desktop or GCP.
No whole acceptance row advances.

The [05.4 backup scheduler increment](evidence/05.4-backup-scheduler.md) registers
bounded backup execution with durable progress, earned continuation and atomic success
reconciliation. All 701 units, 389 integrations, 21 components, 215 focused SQL and
18 browser/database smoke cases pass; all 114 pure files retain four-metric 100%.
Actual isolated free Edge execution completes nine work units and independently
recovers all eight ciphertext objects. Temporary-project absence is independently
verified. All 1,264 full SQL cases across 63 suites pass. Public creation, automatic
housekeeping and complete browser export/restore remain unfinished. Continue those
dependencies without desktop or GCP; no whole acceptance row advances.

The [05.4 internal backup job increment](evidence/05.4-backup-job-execution.md)
adds SQL-selected durable phases, verified-byte progress and atomic publication/job
settlement, with original-deadline rollback. All 699 units, 379 integrations,
21 components, 184 focused SQL and 18 browser/database smoke cases pass; 114 pure
files retain four-metric 100%. Final artifacts pass. Public creation, scheduler
registration, automatic housekeeping, actual Edge execution and complete browser
recovery remain unfinished. Continue those dependencies without desktop or GCP.

The [05.4 unsuccessful-generation cleanup increment](evidence/05.4-terminal-discard.md)
adds bounded discard for failed or cancelled unpublished work. Current/prior recovery
sets, live images and active holds remain protected; opaque cleanup identities survive
for late arrivals. All 694 units, 374 integrations, 81 focused SQL and 18 browser
smoke cases pass, with four-metric 100% across 112 pure files. Actual isolated free
Supabase validation passes uncertain-upload cleanup and repeated decryption of sixteen
retained objects, with independent temporary-project absence. All 1,229 full SQL
cases across 61 suites and the final artifact audit pass. Continue public backup job execution
and complete browser export/restore without desktop or GCP prerequisites.

The [05.4 retirement increment](evidence/05.4-generation-retirement.md) adds
bounded service retirement while retaining the current/prior recovery generations,
active download holds and permanent late-upload cleanup identities. Scoped local
checks and actual isolated free Supabase validation pass: three encrypted generations,
real owner download controls, oldest-generation removal and repeated independent
decryption of both retained sets. The temporary project is independently absent.
All 1,215 full SQL cases across sixty suites and the final artifact audit pass.
Public backup jobs, complete downloads and atomic restore remain unfinished. Continue
website/PWA implementation without a desktop or GCP dependency.

The [05.4 download-lease increment](evidence/05.4-download-leases.md) adds current-owner
holds, exact request replay, atomic renewal/release and bounded expiry that retains
request identities. All 686 units, 363 integrations, 21 components and 88 focused SQL
cases pass; all 109 pure files retain four-metric 100%. Actual production ciphertext
and captured recovery material remain usable after staging purge. All 18 browser/database
smoke cases, 1,199 full SQL cases across 59 suites and final artifacts pass.
Whole-generation retirement, public backup jobs, complete downloads and restore
remain unfinished; continue directly.

The [05.4 abandoned-object cleanup increment](evidence/05.4-abandoned-objects.md)
adds retained opaque identities, fenced one-object deletion/readback and later sweeps
for delayed uploads. Recoverable objects and pins stay protected. All 682 units,
363 integrations, 21 components, 80 focused SQL cases and 18 browser/database smoke
cases pass; all 108 pure modules retain four-metric 100%. Actual isolated free
Supabase cleanup, repeated late arrival, independent recovery and resource absence
pass. All 1,179 full SQL cases across 58 suites pass. Public jobs, download leases,
complete export and restore remain unfinished; continue directly.

The [05.4 bounded cleanup increment](evidence/05.4-snapshot-purge.md) removes at
most 256 staging rows per transaction after verified publication, retaining all
recovery headers, ciphertext receipts, files, pins and current/prior generations.
All 677 units, 355 integrations, 21 components, 60 focused SQL cases and 18
browser/database smoke cases pass; all 106 pure files retain four-metric 100%.
Actual production encryption and decryption still pass after all staging rows are
purged, including a lost committed cleanup reply. All 1,163 full SQL cases across
57 suites pass. Abandoned ciphertext cleanup, public jobs, complete export and
restore remain unfinished.

The [05.4 publication increment](evidence/05.4-hosted-publication.md) verifies actual
pinned images and atomically publishes complete internal data/catalog generations,
retaining the previous good generation and reconciling lost replies. All 673 units,
351 integrations, 21 components, 79 focused SQL cases and 18 browser/database smoke
cases pass; all 104 pure files retain four-metric 100%. Actual isolated free Supabase
publication and independent recovery/cleanup pass for 504 rows, eight ciphertext
objects and one pinned image. All 1,153 full SQL cases across 56 suites pass. Public
job composition, bounded
cleanup, exports and complete restore remain pending; continue immediately.

The [05.4 catalog worker increment](evidence/05.4-catalog-worker.md) connects strict
exact-byte decoding, public-key encryption, immutable reservation/upload/readback
and fenced catalog receipts through four service-only RPC operations. All 665 units,
341 integrations, 21 components, 41 focused SQL cases and 18 browser/database smoke
cases pass; all 101 pure files retain four-metric 100%. All 1,127 full SQL cases
across 54 suites and the final artifact audit also pass. Image verification, atomic
publication, cleanup, exports and complete
restore remain pending; continue immediately.

The [05.4 durable catalog increment](evidence/05.4-durable-catalogs.md) prepares
bounded immutable pages from verified data and captured images, links pages from
last to first, and records exact ciphertext reservations and verification. All 48
focused SQL cases, 659 units, 326 integrations and 18 browser/database smoke cases
pass; all 100 pure files retain four-metric 100%. All 1,118 full SQL cases across
54 suites also pass. Catalog worker composition, publication and complete restore
remain pending; continue.

The [05.4 hosted catalog increment](evidence/05.4-hosted-catalog-format.md) adds
strict bounded encrypted metadata and captured live-image references, with generic
immutable ciphertext transport. All 659 units, 326 integration cases and four
actual SQL upload-coordinator cases pass; all 100 pure files meet four-metric 100%.
Durable catalog construction, publication and complete restore remain pending.
Continue directly through these dependencies without a checkpoint pause.

The [05.4 service RPC increment](evidence/05.4-backup-rpc.md) composes six strictly
validated service-only operations with bounded own-project transport and an outer
lease check that rolls back late writes. All 652 units, 325 integration cases,
1,102 SQL cases across 53 suites and 18 browser/database smoke cases pass; all 99
pure files meet four-metric 100%. Actual managed uploads, independent decryption, tamper rejection, lost replies
and complete cleanup also pass.
Catalogs, publication and complete restore remain pending; continue directly.

The [05.4 upload-coordinator increment](evidence/05.4-upload-coordinator.md) connects
captured-context validation, bounded encryption, immutable reservations, actual
Storage readback and fenced receipt transitions. All 647 units and 319 integration
cases pass; all 97 pure files meet four-metric 100%. All 67 targeted SQL cases
across five suites pass, including complete real-database upload coordination. Service RPC composition, catalogs, publication and complete
restore remain pending; continue directly through these dependencies.

The [05.4 Storage increment](evidence/05.4-backup-storage.md) adds private immutable
ciphertext uploads and bounded readback that verifies actual bytes. Lost replies
reconcile without repeating uploads; browser roles cannot access the backup bucket.
All 642 units and 304 integration cases pass; 96 pure files meet four-metric 100%.
All 1,086 SQL cases across 51 suites, 46 focused SQL and 18 browser/database smoke
cases pass. Private worker composition, catalogs, publication and
complete restore remain pending; continue through these dependencies.

The [05.4 upload-receipt increment](evidence/05.4-upload-receipts.md) adds private
captured-context reads, immutable reservations, exact source verification,
idempotent progress and abandonment without replacing the current generation.
All 1,079 SQL cases, 631 units, 294 integration and 18 browser/database smoke
cases pass; 93 pure files meet four-metric 100%. Real Storage transport, catalogs,
publication and complete restore remain pending. Continue through these dependencies.

The [05.4 part-preparation increment](evidence/05.4-part-preparation.md) joins
validated same-entity reads into one bounded encrypted part, preserves lookahead
cursors and cancels without exposing partial output. All 628 units, 294 integration
cases and 17 targeted SQL cases pass; 92 pure files meet four-metric 100%. Actual
SQL preparation recovers 502 records in three encrypted parts. Durable upload
receipts, publication and complete restore remain pending; continue immediately.

The [05.4 bounded-reader increment](evidence/05.4-snapshot-reader.md) validates
immutable byte ranges, exact digests, entity offsets and continuation cursors,
including oversized records and split UTF-8. All 1,057 SQL cases across 49 suites,
18 browser/database smoke cases and 623 units pass; 91 pure files meet four-metric
100%. Publication, complete downloads and restore remain pending. Continue into
durable encrypted parts and catalogs; website/PWA work needs no desktop or GCP gate.

The [05.4 encrypted-part increment](evidence/05.4-portable-encryption.md) adds
bounded canonical X25519 preflight and actual independent public-key encryption
with exact sizes and digests. All 616 unit, 285 integration and three standalone
CLI cases pass; all 90 pure files meet four-metric 100%. The CLI recovers a full
4 MiB production part and rejects corruption. Complete generation, download and
restore remain pending. Continue bounded snapshot reads and durable publication;
no desktop/GCP dependency or whole-row acceptance change is introduced.

The [05.4 snapshot increment](evidence/05.4-hosted-snapshot.md) adds private fenced
owner capture, 38 fixed serializers, permanent currency state, captured encrypted
keys and immutable image pins. The inventory covers 78 tables and 870 columns.
All 52 final focused SQL cases pass after correcting the privilege inventory;
the preceding full run records 1,031 passes and nine inventory failures, preserved
in the evidence. All 611 units, 18 browser/SQL smoke and 32 browser cases pass;
89 pure files meet four-metric 100%. Complete encrypted generations, archive IO
and restore remain pending. Continue bounded reads and encryption without stopping
at this checkpoint; desktop and GCP remain deferred. No whole acceptance row advances.

The [05.2 portable format increment](evidence/05.2-portable-format.md) implements
strict scoped content inventories, permanent currency-lock metadata, checksum-bound
catalog links, safe archive entry contracts and bounded progress with fragment
continuity and exact totals. All 606 unit cases pass; all 88 pure files meet
four-metric 100%. This is a format boundary, not a complete backup: row codecs,
coherent snapshots, archive IO and atomic restore remain pending. Continue directly
into the hosted snapshot proof; desktop and GCP remain deferred.

The [05.1 browser setup increment](evidence/05.1-recovery-setup.md) adds localized
owner enrollment, existing-key verification, exact uncertain retries, an explicit
recovery sheet and transient-secret cleanup with the production scoped Worker.
All 18 browser/PostgreSQL smoke and 32 browser regression cases pass, including
sign-out, permission loss and shared modal accessibility cleanup. All 86 pure
files retain four-metric 100%. Complete backups/restore and phase 05 remain
pending; no whole acceptance row advances. Continue directly into portable
content and coherent hosted generations without desktop or GCP work.

The [managed worker increment](evidence/04.4-managed-worker.md) now passes actual
isolated Supabase scheduling, interrupted ten-year job recovery, stale fences,
revocation, acknowledged HTTP publication, retention and redirect/header controls.
All 993 SQL cases, nine browser/SQL smoke cases and 32 controller controls pass;
all 84 pure TypeScript files retain four-metric 100% coverage. Eight observed normal
shutdowns report at most 217 ms CPU and 15,257,911 bytes memory. Source/bundle hashes
remain unchanged; independent inventories confirm cleanup. Continue directly into
05.1 hosted backup-key setup and browser recovery, then retained website/PWA
features. D600 browser owner provisioning remains open. No whole acceptance row
advances; desktop/GCP work stays deferred.

The [browser cursor and worker cleanup increment](evidence/04.4-cursor-runtime.md)
now consumes authorized cursors, recovers from pruned history through full reads,
and bounds fresh-session recovery without losing uncertain writes. The worker
performs one bounded cleanup after delivery under its existing deadline. All 28
browser cases, nine browser/SQL smoke cases, 45 focused SQL cases, 249 integration
cases and 583 unit cases pass; all 84 pure files meet four-metric 100%. Combined
actual managed proof remains next; no whole acceptance row advances.

The [acknowledged retention/cursor increment](evidence/04.4-change-retention.md)
implements bounded old-hint cleanup and current-authority cursor/full-resync reads.
All 120 final focused SQL cases, 579 unit cases, 239 integration cases and eight
browser/SQL smoke cases pass. The earlier full regression records 965 passes and
one subsequently corrected fixture failure. All 82 pure files meet four-metric
100%. Automatic maintenance, browser cursor composition and actual managed proof
remain next; no whole acceptance row advances.

The [bounded HTTP delivery increment](evidence/04.4-delivery-runtime.md) now
publishes private identifier batches, requires the exact empty HTTP 202 response,
and settles only the claimed fences. Jobs and delivery run independently under
one absolute deadline. All 239 integration cases and 575 unit cases pass; all 81
pure files meet four-metric 100% coverage. Actual managed acknowledgement,
retention/full resync and runtime budgets remain pending; no whole row advances.

The [04.4 fenced delivery increment](evidence/04.4-change-delivery.md) passes all
922 SQL cases, strict core coverage and platform regressions. Initial hints remain
unacknowledged until explicit fenced settlement. HTTP publication, retention/full
resync and actual managed runtime proof remain required; no whole row advances.

The [04.4 private scheduler](evidence/04.4-hosted-scheduler.md) passes its
867-case SQL regression and subsequent 70-case recovery/catalog/privilege checks.
Configuration remains owner-only and initially disabled. Actual managed cron,
redirect safety, acknowledged outbox delivery and runtime budgets remain pending;
no whole acceptance row advances.

The [04.4 hosted dispatcher](evidence/04.4-hosted-dispatch.md) passes local service
integration, strict builds/types, pure coverage and browser regression. Service
credentials remain outside browser capabilities. Actual Edge/cron execution and
runtime-budget measurements remain pending; no whole acceptance row advances.

The [04.4 continuation increment](evidence/04.4-job-continuation.md) adds progress-safe
fenced yield. Focused SQL, unit/coverage, static/build and browser smoke checks pass;
all 824 SQL cases pass with independent cleanup. No whole acceptance row advances.

The [04.4 user job capability](evidence/04.4-job-capability.md) adds current-authority
status/cancellation, receipt replay and reindex enqueue through the scoped platform
boundary. Focused checks pass 105 SQL, 188 integration and 557 unit cases; the full
aggregate passes 782 SQL and eight browser/SQL smoke cases with independent cleanup.
Hosted dispatch, maintenance, retained UI consumers and
external/native execution remain open. No whole acceptance row becomes Passed.

The [04.4 SQL worker increment](evidence/04.4-sql-worker.md) adds R6/R9/G2 evidence
for atomic claims, bounded retries, fencing, cancellation and execution-time
resource authorization around a real reindex consumer. All 45 focused worker cases
and 24 catalog/privilege cases pass, with all eight browser/SQL smoke cases.
The complete SQL regression passes 750 cases with independent cleanup. Public job
capability, hosted dispatcher,
maintenance, external effects and deferred native execution remain required;
no whole acceptance row becomes Passed from this increment.

The [04.3 browser realtime increment](evidence/04.3-browser-realtime.md) adds local
R3/R4/R7/R8 and G7 evidence for private identifier publication, authorized budget
reconciliation, silent event loss and cooperative revocation. Eight real-SQL browser
cases pass; measured forwarded delivery is 389 ms and silent recovery is 30,026 ms.
The [managed proof](evidence/04.3-hosted-realtime.md) also passes actual authorization,
130 ms committed publication, revocation and token expiry with independent cleanup.
The complete retained event matrix, durable maintenance and native parity remain required. No acceptance row becomes Passed from this increment.

The [04.2 browser mutation increment](evidence/04.2-browser-mutations.md) now
verifies real create/rename/delete round trips, two-writer conflict behavior and
same-ID recovery after a lost committed response and reload. It adds no acceptance
row marked Passed: realtime, complete feature ports, managed-service validation and
deferred native obligations remain open.

Status values: Planned, In progress, Passed, Blocked, or Explicitly deferred by developer. Every row starts Planned. A mandatory release row cannot become Passed through a mock, skipped test, unavailable device, or merely the presence of a file. Record actual evidence and the tested revision when it exists.

The [04.1 browser identity increment](evidence/04.1-browser-auth.md) verifies
selected-group authentication, scoped bootstrap/preferences and cross-tab sign-out
through local SDK and built-browser scenarios. It adds evidence to R16, R26, R32,
R36 and R37 without completing their full product scope. Provisioning, invitations,
financial mutation UI, real mutation smoke and managed-service acceptance remain
required; no row becomes Passed from this increment.

## Product acceptance

| ID  | Observable acceptance                                                                                                                                                                                                                       | Primary plan                | Status                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------- |
| R1  | A new online owner completes the guided five-step setup; real hosted runs validate permissions, deployment, and security headers against stub contracts.                                                                                    | 00, 07, 14                  | Planned                          |
| R2  | Every supported packaged desktop target starts offline, reaches onboarding, configures recovery, saves a budget, and retains it after relaunch.                                                                                             | 03, 13                      | Explicitly deferred by developer |
| R3  | All application tables have the correct policies/grants; unauthenticated and nonmember callers cannot access protected data; each resource's full role matrix passes.                                                                       | 02                          | In progress                      |
| R4  | Every mutation enforces authorization atomically, including revocation races and direct-call attempts to bypass RPC invariants.                                                                                                             | 02, 04                      | In progress                      |
| R5  | Money columns and schemas use safe integer minor units; shared conversion boundaries and currency-specific fixtures pass.                                                                                                                   | 01, 02, 09                  | In progress                      |
| R6  | Two-session stale edits produce typed conflicts with current data, never silent overwrites.                                                                                                                                                 | 04                          | Planned                          |
| R7  | Every retained event type updates another authorized session within the normal three-second delivery target; missed events converge within a documented recovery bound.                                                                     | 04                          | Planned                          |
| R8  | Forged/private/public topic access, removed membership, token expiry, and payload-field checks enforce the realtime policy on local and hosted systems.                                                                                     | 02, 04, 07                  | In progress                      |
| R9  | Own writes apply once despite early, late, duplicate, or reordered events and responses.                                                                                                                                                    | 04                          | Planned                          |
| R10 | Provider-by-feature contract fixtures and authorized live checks cover all supported structured-data and image capabilities.                                                                                                                | 08                          | Planned                          |
| R11 | Invalid, refused, truncated, or schema-incompatible provider output yields a typed error and no persisted result.                                                                                                                           | 08                          | Planned                          |
| R12 | Keys are absent from browser responses/storage, event payloads, databases, logs, and backups; personal secret access and local fallback protections pass.                                                                                   | 03, 08                      | In progress                      |
| R13 | Shared-budget actions use only the acting person's provider key; an owner key never supplies missing member credentials.                                                                                                                    | 08                          | Planned                          |
| R14 | CSV/OFX/QFX import handles at least three formats per type, mapping, duplicate re-imports, legitimate identical transactions, and currency rejection.                                                                                       | 09                          | Planned                          |
| R15 | SimpleFIN claim/link/sync, schedules, limits, error handling, secret isolation, matching, and Resolve pass fixtures and available live verification.                                                                                        | 09                          | Planned                          |
| R16 | Every retained feature preserves the original UI through source ports and visual comparison, has behavioral coverage on each applicable adapter and a documented test disposition, and loses no capabilities silently.                      | 01, 06-12                   | In progress                      |
| R17 | All retained features are available without commercial gates or usage-credit state.                                                                                                                                                         | 01, 06-12, 14               | Planned                          |
| R18 | Skipping the optional sample leaves zero budgets; selecting it creates one localized sample after local recovery setup.                                                                                                                     | 06                          | In progress                      |
| R19 | Reviewed repository-wide checks find no retired branding, obsolete product machinery, private identifiers, or development provenance; necessary third-party identifiers have narrow documented exceptions.                                  | 01, 14                      | In progress                      |
| R20 | Architecture, platform/security/realtime contracts, provider/bank setup, platform setup, and every retained feature are documented and exercised.                                                                                           | All, 14                     | In progress                      |
| R21 | Every AI entry point uses the shared disabled-state UI, shows the actual reason, opens settings, and re-enables without reload.                                                                                                             | 08, 10, 11                  | Planned                          |
| R22 | Random database/app termination cannot lose acknowledged writes or leave partial transactions; run the specified 100-cycle stress tests.                                                                                                    | 03, 04                      | Planned                          |
| R23 | Physical restore points and portable round trips reproduce logical data and image bytes, with explicit identity mapping, immutable images, and table coverage.                                                                              | 05                          | In progress                      |
| R24 | Backups start automatically after mandatory key setup, follow retention/catch-up, handle failure visibly, and preserve the last complete hosted generation.                                                                                 | 05                          | In progress                      |
| R25 | Upgrades of existing data require a fresh verified backup; failure leaves data intact; test every released schema and seeded pre-release compatibility fixtures.                                                                            | 05, 13                      | Planned                          |
| R26 | Default build/unit/integration/e2e gates require no hosted account or provider credentials and cannot quietly call live services.                                                                                                           | 00, 01, 14                  | In progress                      |
| R27 | Both targets use the same backup UI and shared behavior scenarios, exercised through supported browser and native test transports.                                                                                                          | 05, 13                      | In progress                      |
| R28 | All supported currency codes round-trip safely; JPY, USD/EUR, KWD/BHD, comma decimals, locale display, and money-related prompts are verified.                                                                                              | 01, 06, 08, 09              | In progress                      |
| R29 | Icons normalize to validated PNGs with explicit size/transparency behavior; no vector tracing; byte equality applies only when no transform is required.                                                                                    | 08, 11                      | Planned                          |
| R30 | Web catalog fonts work and every bundled desktop/fallback font renders offline; unavailable theme fonts have a clear notice.                                                                                                                | 11                          | Planned                          |
| R31 | Complete recovery sets remain encrypted, interoperate with age, and restore on a replacement machine with only the set and independently retrieved passphrase.                                                                              | 05                          | In progress                      |
| R32 | Complete en/es keys, variables/plurals, live language switch, pseudo-locales, RTL, translated server text, offline glyphs, search, and prompts pass.                                                                                        | 01, 06-12, 14               | In progress                      |
| R33 | Single-use invites work on web and installed desktop, with pasted/deep links, expired-link errors, correct group display, and tested member removal.                                                                                        | 07                          | Planned                          |
| R34 | Default uninstall preserves local data/backups and never deletes a hosted project; explicit group deletion requires the documented confirmation.                                                                                            | 07, 12, 13                  | Planned                          |
| R35 | N/N, N/N-1, and N-1/N client/schema/function combinations work within the declared support window; waiting/fallback screens and owner upgrades are tested.                                                                                  | 07, 13                      | Planned                          |
| R36 | Every shipped workspace follows the approved Turborepo/Bun/Vite/Vitest baseline and engineering inventory; dependency boundaries, task invalidation, and equivalent local/CI gates are verified.                                            | 01, 14                      | In progress                      |
| R37 | All handwritten pure functions have unit-only per-file 100% language-appropriate metrics under STANDARDS.md; the complete source inventory includes unimported files, negative controls fail, and native measurement has no unresolved gap. | 01, 03, all code phases, 14 | In progress                      |
| R38 | Every implementation slice has SOLID/pure-function design review, utility/dependency dispositions, and meaningful applicable unit/component/integration/browser/native/hosted evidence under the engineering standards.                     | All, 14                     | In progress                      |

## Contracts required before dependent implementation

| ID  | Artifact under docs/contracts | Required content                                                                                                                                                                        | Owner               |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| G1  | schema-inventory.md           | Effective retained schema, constraints, triggers, ownership, dependencies, platform split, exclusions, and invariant matrix.                                                            | 01, 02              |
| G2  | data-boundary.md              | API fields, nullability, safe numbers, dates, timestamps, defaults, errors, and mapper fixtures.                                                                                        | 01, 02              |
| G3  | ai-features.md                | Feature inputs, prompt semantics, output schemas, capability needs, and expected invalid-output behavior.                                                                               | 01, 08              |
| G4  | provider-wire-formats.md      | Dated official request/response contracts, schema subset, limits, capabilities, refusal and truncation handling.                                                                        | 00, 08              |
| G5  | simplefin.md                  | Token claim, access URL restrictions, protocol/version, account identity, windows, limits, and errors.                                                                                  | 00, 09              |
| G6  | bank-imports.md               | CSV/OFX/QFX field definitions, sanitized fixtures, decimal parsing, stable identity, and duplicates.                                                                                    | 01, 09              |
| G7  | change-events.md              | All retained entities, scopes, payloads, invalidation effects, tombstones/revisions, and affected views.                                                                                | 01, 04              |
| G8  | engineering-inventory.md      | Approved library dispositions, actual shared utility exports/paths, source ownership and pure/effectful classifications, coverage inclusions/exclusions, and test-layer/gate ownership. | 01, all code phases |

Do not commit raw private schemas, database contents, credentials, or reference-repository paths. Build a normalized public contract describing only the new product. Coverage inventories must enumerate individual features/tables/functions; placeholders are not complete evidence.

## Research and measurement ownership

| ID  | Required proof                                                                                                                                 | Owner          | Status                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------- |
| X1  | Native database builds, dependencies, locales/paths, installs, supervisor, updates, keychain handover, and supported OS/CPU measurements.      | 00, 03, 13     | Explicitly deferred by developer |
| X2  | Common hosted/local PostgreSQL major, extensions, UUID behavior, generated types, and upgrade constraints.                                     | 00, 02         | In progress                      |
| X3  | Private Broadcast authorization, replay, revocation, loss recovery, limits, and hosted public-channel rejection.                               | 00, 04         | Planned                          |
| X4  | Actual Edge CPU/memory/time budgets with image encoding and backup chunk encryption; direct RPC latency on large data.                         | 00, 04, 05, 08 | In progress                      |
| X5  | Vault ownership and execute grants locally and hosted; no personal key cross-use.                                                              | 02, 08         | In progress                      |
| X6  | Owner setup and developer deployment path against actual services, not only local substitutes.                                                 | 00, 07         | In progress                      |
| X7  | Personal receipt-report classification with no pooled-data dependencies.                                                                       | 01, 10         | Planned                          |
| X8  | Native plugin/API capabilities, permissions, keychain availability, HTTP, notifications, dialogs, and updater behavior.                        | 00, 03, 13     | Explicitly deferred by developer |
| X9  | Storage policies, immutable names, signatures/MIME, limits, signed URL lifetime, and garbage collection.                                       | 02, 05, 10, 11 | Planned                          |
| X10 | Ten-year backup/restore time and streamed large downloads on actual iPhone, iPad, and Android.                                                 | 00, 05         | In progress                      |
| X11 | Streaming encryption, independent CLI recovery, passphrase memory cost, key/identity lifecycle, and fresh-machine recovery.                    | 00, 05         | In progress                      |
| X12 | Language search configurations, trigram fallback, reindex jobs, and upgrade-safe stored types.                                                 | 02, 06         | In progress                      |
| X13 | Browser-specific loopback permission/CORS behavior and honest disabled states; native Ollama transport.                                        | 00, 08         | In progress                      |
| X14 | Current key formats, JWT/function authentication, signup disabled, admin invitation and reset contracts.                                       | 00, 02, 07     | In progress                      |
| X15 | Scoped Management API endpoints/permissions, idempotent deployment, token usability, deep links, version routing, and keep-alive observations. | 00, 07, 13     | In progress                      |

## Evidence rules

The [04.1 browser bootstrap increment](evidence/04.1-browser-session.md) passes
518 unit, 130 integration, 17 component, 682 database and 18 browser cases. All
68 pure TypeScript files have per-file 100% across four metrics. The browser task
graph needs no desktop/native-probe tasks or GCP commands. Auth/navigation consumers,
reconciliation, feature implementation and the real mutation smoke remain pending.
No product row advances to Passed; native-only evidence remains explicitly deferred.

Developer direction, 2026-10-31: prioritize complete website/PWA behavior and
defer desktop work until that track is complete. GCP is not required for web/PWA
implementation or acceptance. Native-only rows R2, X1 and X8 are explicitly
deferred; mixed-platform rows retain their outstanding desktop evidence and cannot
be marked globally Passed from browser results. Shared security, recovery, complete
feature coverage and real Supabase verification remain required. See the
[active browser track](web-pwa-track.md).

The 2026-10-31 resumption verifies all 28 Windows preparation scripts after
isolating payload controls from host disk capacity (D544), correcting inherited
payload count bounds (D545), and using an allowed progress filename (D546).
Exact-manifest, boundary and changed-guard controls pass; all implementation inputs
and original runtime requirements remain unchanged.
Cloud access still requires interactive reauthentication, and approximately
7.9 GiB free is below both native admission floors. The x64 guest's eleven pinned
inputs verify unchanged. Neither validation host starts, and no acceptance row
advances. Resume from the [current checkpoint](checkpoint.md).

The 2026-10-31 continuation passes both original AArch64 minimum-runtime GUI
modes on glibc 2.34 with WebKitGTK 2.54.2. Debug/release and all nine initializer
controls pass; complete archives, 676 source inputs, native/container cleanup and
idle release independently verify. Fixture commit `623e4d1` preserves impostor
arguments without weakening identity checks. D533 and D536–D542 resolve within their
recorded scopes; D543 retains portal warnings for native UX. Windows diagnostics
pass twenty-six preparation scripts, but hosted reauthentication is required.
The x64 guest remains unlaunched pending storage headroom. No phase or product
acceptance row advances; follow the [current checkpoint](checkpoint.md).

The 2026-10-30 continuation completes the internal Windows five-variant build
contract: twenty location methods, all five exact source-matched artifacts, native
absence, typed completion and independent cloud/idle cleanup pass. The original
four-variant scope remains failed; D520/D526 are resolved for collection and build
completion. The runtime scope passes all 205 predecessor queries but expires at its original
preparation deadline before supervisor completion or any packaged case (D534).
Four diagnostic files, unchanged 174/671 inputs and complete cloud/idle cleanup
verify; native completion and account cleanup remain unverified. Linux's fresh
glob-stamp scope passes complete build repetition, installation and thirty-eight
library loads on glibc 2.34; all 70,772 archive entries and cleanup independently
verify. D523/D527/D532 resolve for verifier corrections. The subsequent minimum-GUI
run stops at its execution storage floor during Cargo fetching (D533), before either
mode runs; its complete archives and cleanup verify. Both GUI modes and x64 evidence
remain required. All earlier failures and D522/D524 dependency warnings are retained.
No phase or product acceptance status advances. See the [current checkpoint](checkpoint.md).

The controlled Windows retry correction passes all three original release
lifecycles, with two real starting-to-ready transitions observed in each case.
Complete terminal/final archives, native/account cleanup, typed completion,
independent cloud absence, all 671 inputs and released idle assertions verify.
The preceding three-case failure remains preserved. D499 records a further
predecessor-PID review candidate before the draft correction can be finalized;
D500 preserves and resolves the independent review's strict banner mismatch.
The complete corrected package gate and all 03.3 requirements remain required
before 03.4/03.5. See the [current checkpoint](checkpoint.md) and
[corrected controlled evidence](evidence/03.3-windows-packaged-lifecycle.md#corrected-controlled-replay-completed-2026-10-29).

The completed three-case traced Windows diagnostic verifies all original release
assertions, complete native/account cleanup, both archives, typed completion and
independent absence of all five cloud resource types. D467 and D472 resolve within
their corrected workflow/preparation scopes. All 671 inputs match and the source
freeze and temporary idle assertion end. The earlier six-case proof and all failed
workflows remain preserved. D392 does not reproduce; D487 records a separate
readiness-transition timing candidate requiring a controlled diagnostic. No
production correction or complete 03.3 acceptance is claimed. See the
[Windows evidence](evidence/03.3-windows-packaged-lifecycle.md#completed-traced-diagnostic-workflow-2026-10-29).

The shared production-builder macOS regression passes. The recovered x64 GTK
library passes its complete component review despite the preserved vendor-build
timeout. The x64 production debug Debian artifact passes; AppImage tooling fails
(D488) and is under isolated investigation. Eleven minimum-runtime components and
35 ELF loading checks pass on glibc 2.34. WebKit configuration retains its missing
Perl/Expat failures and continues with those prerequisites supplied. Complete
minimum GUI D216, remaining production packages and all phase dependencies remain
required. No product acceptance advances.

The verified Linux resource handover passes both native architectures,
all twenty macOS regressions, both ARM64 and x64 debug/release Debian packages,
and actual ARM64 AppImage ordinary/forced-detach handover. D425 and D433 are
resolved for those scopes. D434 recovery and fresh capacity-bound execution pass;
original failed workloads and unavailable native cleanup remain preserved.
ARM64 production debug/release DEB and AppImage verification now pass. The final AppImage
also passes an actual FUSE mount review of all 1,262 entries and 699 database
files, plus the corrected GTK component. Four actual GUI launches with that
component and ordinary/forced-detach handover also pass. The release artifact
also passes actual mounted verification. x64 evidence remains required under
D439/D429. D437/D438 resolve checksum-runtime and extraction-mode
compatibility with actual evidence. The same GTK distribution source compiles
with only six non-rendering metadata attributes removed; all six icon renders
are byte-identical. D429/D430, minimum GUI D216 and remaining Windows evidence
stay open. No product row or phase dependency advances. See the
[current package evidence](evidence/03.3-linux-packaged-lifecycle.md#production-verifier-failures-and-corrections-2026-10-29).

The [Linux packaged continuation](evidence/03.3-linux-packaged-lifecycle.md)
composes the verified credential worker with the shared native commands and
private database storage. Fresh ARM64 debug/release packages pass the complete
lifecycle, 703-file resource/privacy audits and exact native cleanup; all 671
source inputs remain unchanged and the container is independently absent.
The comparison with a non-reaping container preserves its original failed
postmaster recovery; D414–D420 retain scoped findings and corrections. Corrected x64 target discovery now builds and audits the debug package (D422
resolved). Explicit kernel-backed initializer controls and exact-package replay
pass the earlier debug replay (D426/D427 resolved); the fresh debug/release
matrix and actual mount handover above complete D425's correction evidence.
Glibc 2.35 supplies no D216 minimum-GUI acceptance. Production AppImage packaging,
remaining Windows cases and all 03.3 dependencies remain before 03.4/03.5.
No product row advances. D421 retains a separate Windows collection-bound
preparation finding with local controls and pending actual Windows evidence.

The [Linux credential prerequisite](evidence/03.3-linux-credentials.md) now has
actual ARM64/x64 Secret Service and worker-cancellation evidence at glibc 2.34.
Both final twelve-method runs per architecture pass with independent credential
and container absence. Application composition, packaged lifecycle and D216
remain pending; 03.4/03.5 and all product acceptance rows retain their dependencies.

The [packaged Windows continuation](evidence/03.3-windows-packaged-lifecycle.md)
now verifies all five rebuilt MSI variants after storage commit `4cb78d5`.
All twenty native location methods, five owner controls, both full initializations
and five independent 720-file artifact reviews pass. Native absence, typed
completion and all five cloud absence checks pass; the controller exits zero in
60.448 minutes. D378 removes the unnecessary AC-only admission rule, and the
completed workflow includes observed battery operation without interruption.
The scheduled shared-probe correction now passes both actual Windows build modes
for held startup, progress, cancellation and native admission, resolving D380
within that scope. The independently archived debug lifecycle passes in 180.427
seconds. Release fails after its second owned postmaster crash: the next bootstrap
returns `retry_later` again instead of the committed identity (D392). Its case ends
after 93.195 seconds; four initializer controls remain unexecuted. The 42-file
terminal archive precedes account cleanup, and the 44-file final archive preserves
all case bytes. Native, account, network and cloud cleanup pass.

The bounded replay verifies all 140 predecessor queries, nineteen payload hashes
and early operation controls, resolving D395 within its command-verification scope.
Both diagnostic modes fail before startup at credential reads (D396); their exact
671-input copied source is independently verified. All six ordinary cases execute,
but status replacement fails twice after the final case (D397), leaving a running
receipt despite task exit one. The bounded network restoration passes; late archive
admission fails (D398). Case archives and native/account cleanup remain unavailable.
The controller exits -2 in 70.327 minutes, and all five cloud types are independently
absent. No reported case exit substitutes for the missing complete evidence.
D379/D381, D386/D387, D338 and the earlier build/control findings retain their
recorded unresolved scope; original failures remain in the linked evidence.
Follow the [checkpoint](checkpoint.md). Complete Windows long-path and Linux 03.3
work before 03.4/03.5; no product acceptance row advances.

The Windows supervisor and shared worker backend are verified after `d44cdd8`.
All twelve supervisor/worker methods, fifteen adoption methods, sixty ownership
controls per native gate and three exact negative controls pass. Native scopes,
credentials and account resources are absent; typed completion, controller
cleanup and five fresh complete cloud queries pass. The unchanged 661-input map
is recorded in the [supervisor evidence](evidence/03.3-windows-supervisor.md).
D348–D356 are resolved within their recorded scopes. D338 remains unexplained.
Packaged Windows application composition, complete 03.3 acceptance and 03.4/03.5
remain required. No product acceptance row advances.

The [shared native result runner](evidence/03.3-windows-suite-completeness.md)
resolves D347 across eleven Windows entry points. The actual location entry
reproduces four false successes; the correction and weakened-source rejection
pass seven new controls, eleven receipt controls and the full native/static
graphs. Native implementation inputs are unchanged, and no new Windows feature
result is inferred. Continue supervisor/stale-record/packaged work and 03.4/03.5.

The [unique Windows metadata writer](evidence/03.3-windows-metadata-writer.md)
now preserves one mutable publication capability beside pinned data and servers.
Both compiler targets pass 52 ownership controls; native execution passes all
17 location methods, fifteen adoption methods and three ordinary-account writer
methods. Native absence, typed completion and independent five-kind cloud absence
pass. D346 is resolved with failed evidence preserved. D347 records remaining
legacy runner completeness checks and is next, before supervisor integration.
D338 remains unexplained; full supervisor, stale-record and packaged lifecycle
work, 03.4/03.5 and product acceptance remain pending.

The [guarded Windows adoption replay](evidence/03.3-windows-adoption-guarded.md)
now passes all fifteen adoption methods, thirty ownership compiler controls,
eight evidence controls, native diagnostics and exact receipt completeness.
Ordinary-account diagnostics, all native absence checks, typed completion,
controller cleanup and five independent complete service queries pass. The
finished session has no remaining cloud resource. D338's historical cause and
full adoption acceptance stay pending. Continue the unique metadata writer,
then supervisor/stale-record/packaged work and 03.4/03.5; no product row advances.

The [cloud-query correction](evidence/03.3-cloud-query-completeness.md)
resolves D344 for the native controller: warning-bearing empty or partial lists
cannot establish absence or authorize cleanup. The actual denied zero-exit query
is rejected; 495 unit cases, six controller controls, focused integration and all
21 static tasks pass. The refreshed account lacks project permissions while the
configured account still requires sign-in. No host starts. D345 records the
unrelated verifier candidate; D338 and all native acceptance remain pending.

The [Windows receipt completeness correction](evidence/03.3-windows-receipt-completeness.md)
resolves D343: empty suites, expected failures and incomplete execution can no
longer publish successful native receipts. Eleven portable methods, all five
native tasks and all 21 static tasks pass. Actual Windows replay is blocked by
interactive cloud reauthentication. D338, adoption acceptance and the unintegrated
writer prototype retain their existing status; no product row advances.

The [Windows ownership compiler gate](evidence/03.3-windows-ownership-gate.md)
resolves D342 by replacing private-only lifetime controls with a repository task.
Both Windows compiler targets pass thirty ownership controls and eight portable
evidence controls; a complete weakened-destructor run is correctly rejected.
The native/static graphs pass. Production behavior and the private writer
prototype are unchanged; D338 and complete adoption remain pending. No product
row advances, and remote CI wiring is not an executed CI result.

The [Windows deletion observation continuation](evidence/03.3-windows-deletion-observation.md)
adds bounded file-user diagnostics and verifies known open-file and image-mapping
holders in both account contexts. All 24 crash exits pass without reproducing
D338. Corrected ten-method fallback and two-method ordinary-account replays,
ten portable receipt controls and independent native absence checks pass. D341's
mapping-control cleanup guard is corrected with the original failing control
preserved. D338 and complete adoption remain pending; no product row advances.

The [Windows adoption recovery continuation](evidence/03.3-windows-adoption-recovery.md)
resolves D336 with checked ancestor descent, native junction refusals and a
weakened-walk control. Complete ordinary-account and final replays each pass
fifteen methods; all 47 adjacent regressions, six receipt controls and native
absence checks pass. Compiler, native/static and thirteen lifetime controls pass.
D339/D340 retain their original findings and verified corrections. D338 remains
open: the diagnostic image-mapping control proves fresh failure collection, not
the earlier failure's cause. The previous failed replay remains failed. The bounded
controller exits zero, and independent queries confirm all five cloud resource
types absent. No complete adoption or product acceptance advances.

The [authenticated Windows adoption increment](evidence/03.3-windows-authenticated-adoption.md)
passes fourteen initial and ordinary-account methods, all 33 regressions and four
fault controls with seven reviewed expected failures. Local gates, thirteen
lifetime controls and both Linux regressions pass. The final replay has thirteen
passing methods and one teardown error (D338); native fallback-scope absence fails.
All receipts are collected. The controller ends without workload success, and
VM/disk/firewall/subnet/network absence is independently confirmed. D335/D337 are
resolved at that checkpoint, with D336 and D338 then open. At the developer's
subsequent request, implementation, fixtures and handoff documentation were
retained together in a local checkpoint commit. That historical pause is
superseded by the recovery continuation above; complete product acceptance
remains pending. Resume from the current checkpoint.

The [signed signal guard](evidence/03.3-windows-signal-identifiers.md) follows
created-server commit `a8fef87`. Exact numeric boundaries, 97 policy cases,
22-file four-metric Rust coverage, both Windows compiler targets and local gates
pass. D333/D334 are resolved with the initial compiler failure preserved. The
next native adoption replay must include creation/shutdown on this correction;
complete 03.3, 03.4 and 03.5 acceptance remains pending.

The [persistent Windows creation continuation](evidence/03.3-windows-server-creation.md)
passes the focused record correction, all six ordinary-account and final server
methods, three native fault controls and 33 regressions. The initial five passing
methods and three fixture failures remain preserved. Thirteen lifetime controls,
local native/static gates and both Linux regressions pass; unchanged pure owners
retain per-file four-metric 100%. D329–D332 are resolved with original failures
retained. Final native absence, typed controller completion and independent
VM/disk/firewall/subnet/network absence pass. Authenticated adoption, supervisor
composition, 03.4 and 03.5 remain pending; D286/D272 and all product gates retain
their remaining obligations.

The [Windows process-record prerequisite](evidence/03.3-windows-server-ownership.md)
adds bounded incremental observations without process authority. All 95 native
policy cases, 22 pure-file four-metric coverage gates, Windows compiler targets
and native/static graphs pass. D326–D328 are resolved with the failed coverage
import, malformed-field regression and capacity interruption retained. Persistent
creation/adoption, 03.4 and 03.5 remain in progress; no acceptance row advances.

The [Windows installation-location continuation](evidence/03.3-windows-installation-selection.md)
holds both roots in a fixed order, preserves recorded data and checks original-path
compatibility before selection. Both fourteen-method Windows replays, five exact
refusal controls, all fourteen ordinary-account location methods and 47 regression
methods pass. All 21 pure Rust files reach four-metric 100%; local gates and both
Linux regressions pass. D317–D325 are resolved with original failures retained.
The expired controller remains failed; its separate regression collection is
unavailable after VM/disk deletion. Its remaining network resources were removed
under exact ownership guards. A fresh bounded final-only controller exits zero,
verifies its durable outcome and completes cleanup; independent queries confirm
all five resource types absent for both sessions. Persistent server ownership and
packaged composition remain next. No product acceptance row advances; D286/D272
retain their scope.

The [Windows resource-preparation continuation](evidence/03.3-windows-resource-preparation.md)
passes both complete fifteen-method native replays, four exact refusal controls,
seven resource/initialization methods under an authenticated ordinary account,
and the fallback/storage/password regressions. Protected copying, interrupted
recovery, nonreplacement publication and consumer file ownership are verified.
All nineteen pure Rust files reach four-metric 100%; local gates and both Linux
regressions pass. D313–D316 are resolved with original failures retained. The
native checks pass independently of the failed controller transport (D317);
all owned native/cloud resources are independently absent. Safe installation
selection and persistent supervisor ownership remain next; D286/D272 and product
acceptance retain their scope.

The [private Windows fallback storage continuation](evidence/03.3-windows-fallback-storage.md)
passes three eight-method actual replays, six standard-account methods, four verified
refusal controls, fourteen storage regressions and seven credential methods in an
authenticated user session. Pinned initialization through the fallback passes
with a verified copy from a long Unicode source. The focused redirection control
observes the redirected child and fails at the exact required assertion; its
review also rejects the preserved false-positive log. All owned resources are
absent. D302–D310 are resolved with failed attempts retained. D286 remains open
for production resource staging and safe supervisor selection. No product
acceptance row advances.

The [Windows password/full-initialization continuation](evidence/03.3-windows-password-initialization.md)
passes two complete actual ten-method password replays, six refusal controls,
three standard-account methods and twelve authenticated transport regressions.
Full initialization, SCRAM, checksums, exact client authorization and supported
shutdown are verified. Local gates, sixteen-file pure Rust coverage and both Linux
regressions pass. All native fixture scopes and temporary account/profile resources
are absent. The controller exits zero and all five cloud resource types are
independently absent; earlier failed workflows remain preserved. D286's three measured
long-path failures require the approved owner-only ASCII fallback next. Supervisor,
package and every product acceptance row remain pending.

The [restricted Windows initialization-process continuation](evidence/03.3-windows-initialization-process.md)
passes both eleven-method actual Windows replays, six weakened-source controls,
twelve data regressions and twelve authenticated connection regressions. Native
job ownership, restricted tokens, argument handling and exact event isolation are
verified. Both compiler targets, local gates, fifteen-file pure Rust coverage and
both Linux regressions pass. The controller exits zero; all retained owned scopes
and all five cloud resource types are independently absent. D289/D290 are resolved
with the original failed workflow preserved. The later password boundary establishes full initialization and the separate
standard-account case; supervisor/package acceptance remains pending.
No product acceptance row advances.

The [protected Windows data-directory continuation](evidence/03.3-windows-data-directory.md)
passes both complete twelve-method actual Windows replays, three native refusal
controls and reproduction of the original fixture-privilege failure. Protected
creation, held directory ownership and bounded private inherited-record reads
are verified. Storage/metadata and twelve authenticated connection regressions
pass, as do both compiler targets, local gates and thirteen-file pure coverage.
All retained database fixtures stop and remove owned storage; the controller exits
zero and all five cloud resource types are independently absent. D287/D288 are
resolved with the original failures preserved. Restricted initialization, supervisor
composition and packaged acceptance remain pending. No product acceptance row advances.

The [authenticated Windows transport continuation](evidence/03.3-windows-authenticated-transport.md)
passes all twelve actual Windows connection methods, two refusal controls and
a complete restored-source replay. The shared client verifies the connected
loopback tuple against a held native process before authentication. Both compiler
targets, local gates, thirteen-file native coverage and macOS/Linux regressions
pass. All five database fixtures stop and remove owned storage; the controller
exits zero and all five cloud resource types are independently absent. Supervisor
composition and packaged/client acceptance remain pending. No acceptance row advances.

The [Windows process-ownership prerequisite](evidence/03.3-windows-process-ownership.md)
passes all nine actual child/user methods, pinned PostgreSQL identity and shutdown,
four native refusal controls, the original-launcher control and restored-source
replay. The connected reverse tuple belongs to the held postmaster in both
successful observations. Both compiler targets and scoped local gates pass;
all owned cloud resources are independently absent. D284/D285 are resolved; the
original nonzero controller result is preserved with a verified receipt correction.
Supervisor composition and packaged/client acceptance remain pending. No product acceptance row advances.

The [Windows credential-persistence prerequisite](evidence/03.3-windows-credential-persistence.md)
passes all seven actual Windows credential methods, fourteen storage methods,
eight metadata regressions, five refusal controls and a second-boot persistence
proof. The restored and post-boot strict tasks pass; all 31 historical synthetic
credential scopes and all five cloud resource types are independently absent.
Local/cross-target checks pass. D282/D283 are resolved; authenticated Windows
connections, supervisor composition and packaged/client acceptance remain pending.
No product acceptance row advances.

The [Windows client-library prerequisite](evidence/03.3-windows-client-library.md)
passes all eight actual Windows methods, three independent refusal controls and
a complete restored-source replay. Unicode paths, resource integrity, loader
lifetime, search restrictions and preloaded-library conflicts are verified.
Both compiler targets, local native/static gates and macOS/Linux connection
regressions pass. Its controller exits zero and all owned cloud resources and
containers are independently absent. Windows credential persistence, authenticated
connections, supervisor composition and packaged/client gates remain pending.
No product acceptance row advances.

The [Windows credential entropy prerequisite](evidence/03.3-windows-credential-entropy.md)
passes both actual Windows generation/failure methods, native analysis and fifty
policy cases. Both compiler targets, all 21 scoped static tasks, the native graph
and both focused Linux regressions pass. Its controller exits zero; all owned
cloud resources, containers and local socket scopes are independently absent.
Credential persistence, authenticated Windows connections and full supervisor
composition remain pending. No product acceptance row advances.

The [03.2 Windows production resource preflight](evidence/03.2-windows-resource-preflight.md)
adds static archive/dependency evidence for X1 and G8. All 711 selected files and
51 x64 binaries are inspected; four existing publication/privacy tests pass.
D272 retains production redistribution obligations for dependency source/build
correspondence and runtime distribution. The
[implementation continuation](evidence/03.2-windows-resource-preparation.md)
now passes complete preparation and reconstruction of all 711 files, four tamper
controls, compiled trust and Unicode binary/data initialization on actual Windows
Server 2022 x64. Eleven applicable resource methods, fifty policy cases and native
analysis pass; one Unix-only method is skipped. The eighth strict task takes
2 minutes 56.607 seconds, its controller exits zero and all five cloud resource
types are independently absent. D279/D281 are resolved within this scope, with
seven failed workflows preserved. D272 remains open. No authenticated-server,
packaged-app, Windows client/minimum-version or product acceptance pass is inferred.
No row status changes.

The [engineering standards](../../architecture/STANDARDS.md) are mandatory for every phase. R36-R38 are In progress from the executable 01.1 workspace gates and scoped evidence; subsequent foundation/feature phases extend enforcement and verification before final acceptance.

Each completed row links actual test/measurement evidence, identifies the applicable platform and versions, and states any unsupported cases. Device gaps and paid-service checks remain pending until run or explicitly excluded by a developer decision. Do not claim current service limits from old research without rechecking them.

For each L1-L48 decision, the phase that owns its implementation must record where it is enforced and which R/G/X evidence demonstrates it. The final release review performs both directions: every requirement has implementation/evidence, and every shipped feature belongs to an approved requirement.

Latest device checkpoint, 2026-10-16 UTC: The final current-source physical Android regression passes all six cases. The same signed readback package passes archive download, generation/save-prompt cancellation, physical storage refusal, staging cleanup, release and retry on both iPhone and iPad. Both saved 1,000,244,893-byte Apple archives independently pass cloud SHA-256, ZIP CRC and age-header verification. All device reservations are terminal, all verifier/Android host resources and Apple buckets are independently absent. D092 is resolved; D090 retains the unexplained earlier pressure variation without converting failed attempts into passes. No mid-copy Apple cancellation, current-iPadOS release coverage or physical low-memory termination is claimed. See the [00.4 evidence](evidence/00.4-recovery-progress.md).

## Current evidence

The [Windows connection-environment prerequisite](evidence/03.3-windows-environment-isolation.md)
passes all six actual Windows process methods, including the independent native
runtime negative control. Both compiler targets, the local native/static gates
and both focused Linux runs pass. D280 is resolved and cloud/container cleanup
is independently verified. Authenticated Windows connections, application entry
and full supervisor composition remain pending; no acceptance row advances.

The [Windows metadata prerequisite](evidence/03.3-windows-initialization-state.md)
adds scoped X1/G8/R37/R38 evidence. Actual Windows Server 2022 x64 passes eleven
storage methods, eight metadata methods and fifty native policy cases. Both
Windows compiler targets and both focused Linux regressions pass; all twelve
pure native files and 67 pure TypeScript files retain their four-metric gates.
Independent audits confirm cloud/container/socket cleanup. Complete supervision,
client/minimum-version and packaged acceptance remain pending; no row advances.

The [Windows storage prerequisite](evidence/03.3-windows-storage.md) adds scoped
G8/R37/R38 policy, compilation and local regression evidence, plus scoped X1
execution on Windows Server 2022 x64. Eleven actual ACL/process methods and fifty
native policy cases pass. All twelve pure native files meet their four-metric
gates; both Windows compiler targets pass analysis. Earlier failures and cleanup
audits remain recorded. Windows client/minimum-version and packaged runtime
requirements remain pending; no product row or supported-platform gate advances.

The [connection-scoped startup progress continuation](evidence/03.3-startup-progress.md)
adds scoped X1/X8/G2/G8/R16/R32/R37/R38 evidence. Sanitized snapshots bypass startup
admission, remain connection-scoped and never establish identity or recovery.
The retained loading presentation passes eighteen exact original/port comparisons;
477 unit, 136 integration, 682 database, seventeen component and twenty-four
browser cases pass. All 67 pure TypeScript and eleven pure native files meet their per-file
four-metric gates. All four macOS lifecycles, four ordinary packages and both
Linux process suites pass. Full mode-entry composition and phase acceptance retain their owners;
no product row becomes Passed.

The [local bootstrap lifetime prerequisite](evidence/03.3-bootstrap-lifetime.md)
adds scoped X1/X8/G8/R37/R38 evidence and resolves D257. Local startup remains
cancellable beyond ordinary deadlines; actual packaged tests verify retained
native admission and late-result isolation. All four current lifecycles and
ordinary production packages pass, along with 476 unit, 682 database, 125
integration, thirteen component and twenty browser cases. D258 preserves an
earlier failed driver request. Progress UI and complete phase acceptance remain
pending; no product row becomes Passed.

The [post-restart packaged replay](evidence/03.3-post-restart-lifecycle.md)
resolves D249's measured host blocker and D255's outdated readiness selector.
All four current macOS ARM/x64 debug/release lifecycle scenarios and ordinary
packages pass with the original shared UI. Independent cleanup and resource
restoration, static/privacy checks and twenty browser cases pass. This extends
X1/X8/G8/R38 evidence; no product row becomes Passed.

The [original shared UI foundation port](evidence/03.3-original-ui-foundation.md)
adds scoped R16/R32/R36–R38/G8 evidence and resolves D248. Matching synthetic
captures include ninety exact pixel pairs and thirty explained composition or
accessibility differences. The scoped gate passes 475 unit, thirteen component,
one preference integration and twenty browser cases, plus build/static/privacy
checks. Full retained-feature fidelity and native packaged visual acceptance
remain pending. No product row becomes Passed.

The [actual packaged lifecycle continuation](evidence/03.3-packaged-lifecycle.md)
adds scoped X1/X8/G8/R38 evidence through actual macOS ARM debug/release and x64
debug WebView/keychain/exit lifecycles. Native relaunch/adoption/crash recovery
passes in those runs. The initial x64 release host allocation failure D249 is
preserved; its current replay is covered above. The full foundation and Linux
regressions passed at that earlier checkpoint. The temporary shell used in those
native runs is no visual acceptance evidence; the later shared UI correction
is separately scoped above. No row becomes Passed.

The [running-worker correction](evidence/03.3-worker-recovery.md) adds scoped
X1/X8/R38 evidence for retry after a database crash while the app remains open.
Both macOS and both Linux process suites, native coverage and four macOS packages
pass. Actual packaged event-loop lifecycle remains pending. No product acceptance
row changes to Passed.

The [temporary socket recovery correction](evidence/03.3-socket-recovery.md)
adds scoped X1/X8/R38 crash/relaunch evidence while preserving credential,
process and storage refusal boundaries. Both macOS and both Linux process runs,
native coverage and all four macOS package checks pass. Running-worker recovery
and packaged event-loop lifecycle remain pending. No row changes to Passed.

The [authenticated supervisor continuation](evidence/03.3-supervisor-lifecycle.md)
adds scoped X1/X8/G8/R37/R38 evidence for committed initialization, restricted
native login, authenticated adoption, cancellation and supported shutdown.
Both macOS process/keychain runs, both Linux process runs, native policy coverage,
all four macOS packages and the full foundation aggregate pass. Actual packaged
event-loop lifecycle, independent recovery and 03.5 financial transaction stress
remain pending. No acceptance row becomes Passed.

The [initialization metadata and compiled baseline](evidence/03.3-initialization-state.md)
add scoped X1/G8/R37/R38 evidence for ordered private metadata, interrupted
publication, unknown-data refusal and embedded checked local SQL. Actual
database execution retains stable identity and recovery-required bootstrap.
The complete foundation aggregate, final native replays, four macOS package
checks and review pass. Supervisor lifecycle, independent recovery and product
acceptance remain pending. No row changes to Passed.

The [private socket prerequisite](evidence/03.3-private-sockets.md) adds short
namespaces and refuses missing-state replacement. macOS/Linux native checks,
coverage, scoped database regressions and package/review checks pass. Durable
initialization remains pending. No product row changes to Passed.

The [local database credential prerequisite](evidence/03.3-local-credentials.md)
adds atomic macOS keychain storage and portable secret representation/entropy.
Actual macOS and Linux scoped checks and final review pass; complete integration,
OS prompt/update behavior and other-platform credentials remain pending. No row
changes to Passed and the independent recovery requirement is unchanged.

The [authenticated Unix connection prerequisite](evidence/03.3-authenticated-connection.md)
adds native environment isolation, required SCRAM/peer authentication and fixed
readiness with cleanup. All four native target replays and both macOS
architectures’ debug/release package checks pass for their explicit scopes;
no acceptance row changes to Passed. Durable initialization, secret storage,
recovery enrollment and the outstanding platform requirements remain pending.

The [Unix storage prerequisite](evidence/03.3-storage-locks.md) adds verified
private-entry/ancestor/ACL policy, persistent process locking and explicit release.
The complete macOS native gate and both glibc 2.34 Linux storage replays pass;
all five pure native files meet per-file 100% across four LLVM metrics. D220–D223
preserve original findings and scoped corrections. Windows ACLs, the application
consumer, authenticated database lifecycle and packaged durability remain pending.
No acceptance row or complete phase is marked Passed by this prerequisite.

The [supported-target resource continuation](evidence/03.2-resource-integrity.md#supported-target-continuation-after-44a9510)
adds passing macOS ARM/x64 debug/release package inspection and database-tool
scenarios, plus both Linux resource/runtime targets at glibc 2.34. All source
builds now require 699 files including component notices; each reproduces the
previous 698 files byte for byte. Mac packages contain 704 files and reject an
omitted notice. x64 execution uses local translation/emulation, not Intel or
minimum-macOS hardware. The complete aggregate passes 473 unit, 677 database,
121 integration, 13 component and 14 browser cases, native coverage and every
rejection/cache control. All four final macOS packages also pass with frontend `0.0.51`. D216 retains the old
GUI fixture issue; D217-D219 preserve corrected findings and earlier failures.
Full Linux/Windows packaging, Windows redistribution and durable supervision
remain pending; no requirement row changes to Passed.

[Database resource continuation](evidence/03.2-resource-integrity.md) adds strict
complete resource policy, bounded native filesystem checks and compiled manifest
trust. The macOS ARM source build, corrected 703-file debug package, actual
compiled-anchor tamper controls and authenticated packaged database-tool fixture
pass. Twenty-four policy tests reach per-file 100% LLVM coverage; five filesystem
and three publication/privacy/permission cases pass. D212–D215 preserve corrected
failures. The complete aggregate passes 473 unit, 677 database, 121 integration,
13 component and 14 browser cases, all native and rejection/cache controls.
The final scoped permission correction and a byte-identical second source build
also pass. Other production targets and durable native supervision remain pending.
No requirement row changes to Passed.

[Native HTTP continuation](evidence/03.1-native-http.md) passes focused shared
platform tests, native command/network tests, actual untrusted-certificate
refusal and per-file TypeScript/Rust coverage. The first isolated managed proof
passes all eight operations and image regression with verified cleanup. D209/D210
corrections pass local checks and a fresh managed data run with independent
cleanup. The complete foundation aggregate passes 473 unit, 677 database, 121
integration, 13 component and 14 browser cases, native checks and all rejection/
cache controls. Frontend `0.0.49` is preserved. These checks add
scoped R12/R37/R38 evidence without changing any product row to Passed.

[Phase 03.1 in progress](evidence/03.1-adapter-boundary.md) adds connection/session
isolation, shared typed data orchestration and the bounded current-user hosted
transport. The complete foundation gate passes 446 unit, 677 database, 109
integration, 13 component and 14 browser cases, native coverage and all rejection/
cache controls. All 57 pure files reach per-file 100% across four metrics
(1351/881/359/1232); frontend `0.0.47` is preserved. Actual hosted execution passes
all eight operations, replay/conflict controls, independent financial readback,
revoked-session refusal and image-service regression. Independent deletion audit
at 2026-10-18T17:09:07 UTC confirms all 66 historical targets absent and the
original healthy. R4/R5/R37/R38 gain scoped evidence; native execution, other
capabilities and packaged conformance remain pending. No complete phase or
product row becomes Passed from these checks.

[Completed slice 01.4](evidence/01.4-localization-ui.md) establishes typed complete
English/Spanish common/error catalogs, lazy feature namespaces, scoped session
preferences, separate language/format locales, development pseudo-locales/RTL,
shared modal/navigation and visible-literal/key rejection controls. The final
foundation aggregate passes 312 unit cases, all 26 pure TypeScript files at
per-file 100% across four metrics, 13 component, 20 integration and 12 browser
cases, native checks, eleven foundation rejection controls and cache controls.
R32 is now In progress; complete feature/server/search/prompt/glyph evidence
remains with its phase owners. D113–D115 are resolved. D098/D100 and actual
mutation-smoke availability remain unchanged. 01.5 hygiene is next.

[Completed slice 01.3](evidence/01.3-core-utilities.md) implements inferred
primitive schemas, exact money/rank conversion, explicit calendar/instant
utilities, stable schedules, immutable occurrence/balance/planner projections
and canonical versioned hashing. All 162 runtime currencies pass seeded
round trips; four process zones each pass 44 calendar/calculation cases.
The full local foundation gate passes 262 unit cases, all 21 pure TypeScript
files at per-file 100% across four metrics, the separate Rust LLVM gate,
19 integration cases, two component/two browser cases, macOS native checks,
nine foundation rejection controls and sequential cache controls. R5/R28/
R36–R38 gain scoped core evidence, not product acceptance. SQL, adapters,
imports, prompts, localization and feature consumers remain pending. D106's
remaining enforcement work, D098 audit and D100 bundle warnings remain open.
Mutation smoke still refuses to pass before the real database/platform contract.
No hosted resource was used or deferred observation restarted. 01.4 has since added the scoped evidence above.

[Completed slice 01.2](evidence/01.2-behavior-schema.md) establishes substantive
G1–G3/G6–G8 inventories/contracts: retained features/screens/storage, 355 schema
objects, 347 route operations, 1,152 test-file dispositions, 89 wrapper calls
and 172 utility exports/public methods. Two corrected PostgreSQL 18 reference
replays apply all 154 migrations, with empty financial data and guarded cleanup.
PostgreSQL 17 fails at the reference UUID dependency (D105); unsafe/currency
boundaries remain D106. R5/R16/R20 are In progress from contracts and identified
implementation obligations, not passing feature tests. Actual target schema,
adapters, localization and feature verification remain pending; 01.3 now supplies
the core utilities described above.
No product row is Passed and no hosted capacity was used.

[Completed slice 01.1](evidence/01.1-workspace-gates.md) establishes the shared
web/desktop workspace, core/platform boundaries, source classification,
per-file coverage and matching local/CI command definitions. The full local
aggregate passes 190 unit cases, 19 integration cases, two component cases,
two built Chromium shells, macOS native formatting/Clippy/build, twelve
TypeScript files at per-file 100% across all four metrics, separate Rust LLVM
coverage, eight foundation/four native rejection controls and cold/warm/source/
configuration cache checks. A fresh source copy installs frozen dependencies
and executes all four builds without cache hits or hosted credentials. G8 and
R26/R36–R38 remain In progress: retained behavior/utilities, localization,
actual mutation smoke, hosted CI and the new application's full native matrix
are not yet verified. D098 retains the unpatched tooling advisory; D100 retains
the bundle warning. The next implementation slice is 01.5, following the completed localization/UI foundation. No observation was
restarted and no product acceptance row is newly passed.

[Slice 00.5](evidence/00.5-external-capabilities.md) establishes initial
[G4](../../contracts/provider-wire-formats.md) and
[G5](../../contracts/simplefin.md) contracts, plus scoped Chrome, macOS
keychain, font-delivery and synthetic bank-demo proofs. D093 retains the
production SimpleFIN/version discrepancy. X8/X13/X15 remain In progress:
the short self-ping run was stopped by developer direction and its disposable
project deleted, with absence independently verified. The desktop arm never
started. Both ten-day observations are deferred until migration implementation
is complete, with 14.5 owning their eventual evidence. The existing validation
project remains healthy and the spare slot is available for migration tests.
Phase 01 proceeds from the completed initial harness/platform proofs.
No production adapter, full device matrix, provider inference or product
acceptance is passed by these fixtures. Read-only reference reconciliation is
complete for this slice; the full feature inventory remains phase 01 work.

[Completed slice 00.4](evidence/00.4-recovery-progress.md) records passing age/CLI interoperability, eleven desktop Worker/archive cases, native physical recovery on all three OS families, six current-source physical Android cases, all three current-source Apple scenarios on both devices, independent saved-archive integrity and nine hosted resource measurements. Fresh Linux and Windows repetitions pass the approved non-WAL under-5% metric while retaining all WAL and reporting both ratios. All twelve Android reservations are independently FINISHED; all host resources and Apple test buckets are independently absent. Hosted measurements support a provisional 4 MiB part bound; peak/concurrent memory and direct-RPC latency remain pending in their owning phases. D092 is resolved by stored-byte readback and its negative/regression controls. D090 preserves earlier unexplained pressure variation; current strict refusal/cleanup/retry proofs pass on both Apple devices. Free Personal Team signing is established for the disposable harness; mobile PWA users require no store developer account. Large archives stay on device/cloud hosts. X4, X10 and X11 remain In progress for complete product implementation and release coverage. No product acceptance row passes from these fixture results.

[Slice 00.1](evidence/00.1-environment.md) establishes the environment and guarded local PostgreSQL harness. R26 is in progress for that scope only. No product acceptance row is Passed. Full local/CI enforcement, native/browser/hosted checks, and the phase 00 gate remain pending.

[Completed slice 00.2](evidence/00.2-native-progress.md) records passing shared packaged scenarios on macOS arm64, Linux arm64/x64, and an interactive Windows x64 fixture. [Linux evidence](evidence/00.2-linux-progress.md) distinguishes fresh Ubuntu builds from the passing x64 minimum-runtime continuation; a fresh arm64 minimum-runtime replay also passed and its cloud cleanup is independently verified. [Windows evidence](evidence/00.2-windows-progress.md) records the noninteractive-session failure, passing interactive continuation and fresh native task, and passing byte-preserving collection. The final public replay including that correction passed with outer exit zero and independently verified cleanup. At completion of 00.2, independent provider queries confirmed all test VMs, disks, and networks were removed; no controller or cloud proof from that slice remained active. The fully disconnected Mac run passed on 2026-10-15: nine network observations, one passed native scenario, and matching current executable/scenario hashes. Supported desktop/minimum-version, real installer, and OS-prompt checks retain their explicit pending scopes. Windows Server does not prove Windows 10/11 desktop compatibility.

The approved Rust LLVM regions/branches/functions/lines gate and rejection controls pass for the classified fixture guard. The latest root verification also executed 67 unit cases with three pure TypeScript files at 100% for all four metrics, plus four real PostgreSQL integration cases. X1/X8 remain In progress, and R37 remains pending for complete production classification and enforcement. No product acceptance row is newly passed.

[Completed slice 00.3](evidence/00.3-hosted-preflight.md#current-checkpoint) records a complete passing hosted scenario: disposable creation, signup enforcement, owner bootstrap and RLS readback, migration rollback/retry, valid restricted-token read/write denial, private/public/anonymous Realtime, authenticated function access, pause/resume, and guarded cleanup. Independent complete organization listings confirmed all eleven targets absent. The shared local Management API scenario passes against real disposable PostgreSQL. The latest 135 unit cases cover all five pure TypeScript files at 100% across all four metrics; the local gate passes all 11 integration cases. X6/X14/X15 remain In progress because complete product provisioning, invitation/reset, lifecycle, and long observations belong to later slices. Failed attempts and D051/D054 uncertainty remain recorded. No product row or phase gate is passed.

Slice 01.5 adds [repository hygiene evidence](evidence/01.5-repository-hygiene.md):
source/frontend privacy and retired-identifier checks, exact exceptions and
binary receipts, all 1,219 locked license declarations and sixteen rejection
controls. R19 is In progress; final native payloads, notices and D091 historical
metadata remain publication obligations. The local aggregate passes 320 unit
cases, 28 pure TypeScript files at per-file 100% and unchanged native/component/
integration/browser scopes. The clean-clone phase gate passes at `bce757a`, with all 27 initial tasks
uncached and all sequential controls passing. Phase 01 is complete for that
local foundation scope; product acceptance rows retain their later obligations.

The [first 02.1 checkpoint](evidence/02.1-database-baseline.md) adds real
PostgreSQL 17 initialization/replay, safe domains, currency parity, current
same-budget constraints, deny-by-default grants/RLS and catalog-derived types.
R3 is In progress for this narrow baseline denial scope; authorized-role matrices,
remaining tables, financial RPCs and hosted execution are still required.
R5/R36–R38 gain scoped evidence without passing any product or phase 02 gate.

Identity/bootstrap evidence is recorded in [slice 02.2](evidence/02.2-identity-bootstrap.md).
R3/R4/R8/X2/X14 have partial database and hosted evidence: narrow grants, atomic
owner selection, active-owner guards and session revocation. Invitation/reset,
full resource matrices, financial commands and client/group invalidation remain
pending. No row becomes Passed from this slice alone.

The first [02.3 checkpoint](evidence/02.3-database-invariants.md) adds exact
principal/resource privileges, category and transfer coherence, numeric input
helpers and durable currency locking. The full local aggregate and corrected
hosted privilege/identity validation pass. R3/R5/X2 gain scoped evidence while
financial commands, history, adapters and recovery retain their pending owners.
D130/D131 preserve corrected failures. No product row becomes Passed.

The [02.3 continuation](evidence/02.3-database-invariants.md#receipt-occurrence-and-exact-decimal-continuation)
adds receipt-cycle, occurrence/source-pair and exact decimal storage/input evidence.
The corrected 121-case database/full foundation gate and final hosted installation/
privilege/identity proof pass, with all disposable resources independently absent.
R3/R5/X2 remain In progress; complete snapshots, authorized financial commands,
adapters, imports and recovery remain required. D132–D136 preserve the failed
attempts and corrections. No product row becomes Passed.

The [complete history continuation](evidence/02.3-database-invariants.md#complete-history-snapshot-continuation)
adds strict retained snapshots and an actual private SQL-to-schema mapper, with
129 database cases and the full foundation gate passing. Real hosted installation/privilege/identity continuation and independent cleanup
pass. R3/R5/G2/G8/X2 remain In progress: authorized commands, feature reads,
adapters, aggregates and recovery remain required. D137/D138 preserve the failed
expectation/cast regressions and corrections. No product row becomes Passed.

The [budget command continuation](evidence/02.3-database-invariants.md#authorized-budget-command-continuation)
adds scoped R3/R4/G2/G7/G8 evidence for atomic budget ownership, versions, durable
request receipts, minimal change records and revocation races. All 164 database
cases and the corrected full foundation aggregate pass. Real hosted RPC and
identity validation, guarded deletion and independent cleanup pass. R3/R4 and every other incomplete product row remain In progress or
Planned: local recovery readiness, accounting commands, populated disposal,
adapters, typed UI conflicts and actual delivery remain pending. D139–D141
preserve the deadlock, fixture and hosted conflict failures plus corrections.

The [account continuation](evidence/02.3-database-invariants.md#authorized-account-and-exact-aggregate-continuation)
adds scoped R3/R5/G2/G7/G8 evidence for account commands, exact final aggregates,
Unicode uniqueness, current editor authorization and durable committed results.
The corrected 199-case database/full foundation gate and expanded real hosted
account validation pass, with independent cleanup confirmed. D142/D143 preserve the original aggregate and collation
findings. Account deletion, category/flow/occurrence and receipt commands,
adapters, imports and recovery remain required. No product row becomes Passed.

The [category continuation](evidence/02.3-database-invariants.md#authorized-category-metadata-and-tree-continuation)
adds scoped R3/R5/G2/G7/G8 evidence for category metadata/tree commands,
Unicode uniqueness, canonical replay, current editor authorization and complete
committed results. The 224-case database/full foundation gate passes. Expanded
real hosted category validation and independent cleanup pass. Flow/occurrence
commands, dependent retyping/deletion, feature reads, adapters, imports and
recovery remain required. No product row becomes Passed.

The [flow continuation](evidence/02.3-database-invariants.md#authorized-flow-and-stable-schedule-continuation)
adds scoped R3/R5/G2/G7/G8 evidence for flow aggregates, atomic schedule edits,
complete flat schedule results, strict timing/money, current editor permission
and preserved financial dependencies. All 256 database cases and the full local
foundation aggregate pass. Expanded real hosted flow proof and independent cleanup pass.
D144/D145 retain the corrected build/import overlap and incomplete synthetic
fixture. Occurrence commands, explicit reversal/reposting, dependent deletion,
feature reads, adapters, imports and recovery remain required. No product row
becomes Passed.

The [occurrence-date continuation](evidence/02.3-database-invariants.md#authoritative-occurrence-dates-and-skipped-zone-correction)
adds scoped G2/G8 evidence for stable authoritative dates and D147's corrected
skipped-zone formatting. All 267 database cases and the full local foundation
gate pass. Expanded hosted calendar verification and independent cleanup pass.
Financial commands, D146's full-identity archival regression and all
remaining adapter/product requirements retain their owners. No product row
becomes Passed.

The [manual-transaction continuation](evidence/02.3-database-invariants.md#authorized-manual-transactions-and-grouped-financial-commits)
adds scoped R3/R4/R5/G2/G7/G8 evidence for authoritative manual posting,
exact deltas and aggregates, protected source/receipt links, grouped changes,
current access and reversal. All 320 database cases and the full foundation
gate pass, including ten new synchronized financial scenarios. Expanded real
hosted transaction validation and independent cleanup pass. D148–D150
preserve the reproduced sign error and both initial SQL failures. Occurrence
resolution, D146 archival coverage, feature reads/adapters and all remaining
product obligations retain their owners. No product row becomes Passed.

The [occurrence override continuation](evidence/02.3-database-invariants.md#authorized-occurrence-overrides-and-combined-account-effects)
adds explicit set/inherit and versioned update/reset, preserving transaction
identities while atomically reposting manual payments. All 354 unit cases and
39 pure files at per-file 100% pass; the expanded focused database run passes
146 cases. The complete foundation gate passes all 365 database cases and
every remaining check; expanded hosted verification and independent cleanup
pass. Resolution, receipt/
import integration, UI and adapter acceptance remain pending; no row advances
to passing from this intermediate evidence.

The [resolution continuation](evidence/02.3-database-invariants.md#authoritative-resolution-and-full-identity-archival)
adds stored snapshots, signed actuals, stable manual payment archival, skip and
explicit undo reversal. All 360 unit cases and 40 pure files at per-file 100%
pass; the corrected focused database run passes 172 cases. D146's full new
command regression preserves another same-flow schedule at the same position.
The complete foundation gate passes all 416 database cases and every remaining
check; expanded real hosted verification and independent cleanup pass. Receipt/import lifecycle,
manual history editing, bulk operations, adapters and UI remain future owners;
no acceptance row changes to passing from this partial evidence.

The [02.4 image boundary](evidence/02.4-files-secrets.md) is in progress. The full
local gate passes 416 database, 366 unit and 28 integration cases; 41 pure files
meet per-file 100%. Real hosted decoder verification and independent cleanup
pass. Private storage confirmation,
secret protocols and D157 embedded-engine review remain pending. This partial
evidence does not pass an acceptance row.

The image-intent continuation passes 462 database cases, 369 unit cases and
per-file 100% across all four metrics for 42 pure files in the final complete
aggregate. Actual isolated hosted verification establishes immutable private
Storage behavior, exact stored-byte validation, current-user confirmation and
personal/budget isolation, with independent cleanup. The strengthened distinct-payload race control also passes. Signed reads/pins, reference-safe cleanup,
production transport, secret protocols and D157 remain pending. This is partial
phase 02.4 evidence; no product acceptance row changes to Passed.

The file-lifecycle continuation passes the full aggregate with 507 database,
370 unit, 28 integration, 13 component and 12 browser cases. All 42 pure files
meet per-file 100% across four metrics. Actual hosted signing/expiry, revoked
reader denial, protected retirement, API deletion and controlled late-completion
reconciliation pass; all 38 historical disposable targets are independently
absent. Separate local/hosted catalogs and unchanged lock-order races pass.
Production transport, secret protocols, native adaptation and D157 remain
pending. No product acceptance row changes to Passed.

The shared file-service continuation passes 377 unit, 507 database and
39 integration cases in the complete aggregate, plus component/browser/native
checks and thirteen foundation rejection controls. All 44 pure files meet
per-file 100% across all four metrics. Service confirmation, signed delivery and
cleanup now share the implemented orchestration; concrete HTTP/Edge transport
and actual hosted execution of that code remain pending. Previous hosted proof
continues to cover only the recorded database/Storage protocol. No product row
changes to Passed.

The concrete hosted image HTTP continuation passes the complete aggregate with
391 unit, 507 database, 77 integration, 13 component and 12 browser cases;
47 pure files meet per-file 100% across all four metrics. Both actual deployed
handlers pass confirmation/replay, authenticated signed delivery, revocation,
URL/pin expiry, cleanup and signed-out session classification. All 40 historical
disposable targets are independently absent. Source, frontend and Edge artifact
privacy, thirteen foundation controls, seventeen hygiene/license controls and
all five build cache checks pass. Vault secrets, native adaptation, scheduling
and D157 remain with their explicit owners. No product row changes to Passed.

The personal Vault continuation adds scoped X5/R12/G2/G8 evidence. Sixty focused
secret PostgreSQL cases and actual hosted encryption, ownership, rotation,
rollback, expiry/session revocation, removal and observed-log checks pass. All
60 historical disposable projects are independently absent. The service role
remains a trusted backend principal; no containment of a compromised service key
is promised. Intermediate managed row/WAL observation and direct ciphertext
corruption injection are unavailable. The full local aggregate, native keychain,
provider consumers and rollout integration retain their remaining owners. X5/R12
stay In progress; no product row changes to Passed.

The [personal Vault continuation](evidence/02.4-files-secrets.md#complete-personal-secret-local-gate-and-review)
now passes the complete local gate: 394 unit, 567 database, 77 integration,
13 component and 12 browser cases, with all 48 pure files at per-file 100% across
four metrics. Actual hosted owner/session isolation, ciphertext, rollback,
revocation and bounded observed-log controls pass with independent cleanup.
Native/provider consumers, automated rollout and D157 retain their explicit
owners. X5 and R12 remain In progress; no product row becomes Passed.

The [02.5 maintained-document continuation](evidence/02.5-search-errors.md) adds
68 focused database/catalog cases across both modes, including 44 search cases.
It preserves private grants, language-aware text, exact canonical history terms
and full-text/trigram index eligibility. Managed validation and independent
cleanup pass. The complete aggregate passes 611 database, 394 unit, 77 integration,
13 component and 12 browser cases, with 48 pure files at per-file 100% across four
metrics. Reindex jobs, localized feature queries, translated errors and adapter
acceptance remain pending. X12 is In progress; no product row becomes Passed.

The [02.5 error continuation](evidence/02.5-search-errors.md) implements strict
portable failures and complete English/Spanish dialog messages. Focused checks
pass 432 unit, ten real PostgreSQL, 59 platform integration and 14 browser cases;
all 50 pure files meet per-file 100% across four metrics. Actual managed replay
and independent cleanup pass. Its complete aggregate passes 432 unit, 621 database,
78 integration, 13 component and 14 browser cases; final catalog-only checks pass. R32 remains In progress; complete G2 adapter verification and required
native/hosted adapter lifecycle, runtime reconciliation and reindex jobs are not
replaced by schema or browser evidence.

The [02.5 reindex continuation](evidence/02.5-search-errors.md) adds canonical
language generations, bounded resource pages, private claim fencing, current
authority and complete rollback when a lease expires during writes. All 55
reindex database cases pass in both modes, including content/revocation/generation
races and exact managed-fixture replay. Actual isolated hosted validation and
independent cleanup pass. X12 remains In progress: generic workers, settings
consumers, feature queries and scale evidence still belong to later phases.
The corrected full local aggregate passes 436 unit, 676 database, 78 integration,
13 component and 14 browser cases; all 51 pure files meet per-file 100% across
four metrics. The first aggregate failure and its corrected exact trigger
inventory remain recorded. No acceptance row becomes Passed from this increment.

The [03.1 native boundary increment](evidence/03.1-native-boundary.md) passes
focused command permissions, strict protocol, cancellation, bounded admission
and pure coverage checks. Native database execution, packaged WebView behavior,
remaining capability families and full adapter conformance remain pending. The
mock-runtime IPC tests do not establish packaged acceptance. No product row
changes to Passed.

The complete native-boundary aggregate now passes 452 unit, 677 database,
117 integration, 13 component and 14 browser cases, plus native checks and all
rejection/cache controls. All 58 pure TypeScript files and both native policy
owners meet their per-file four-metric coverage gates. This strengthens the
scoped 03.1/G8 evidence; packaged execution and remaining capability implementations
are still pending. No product row changes to Passed.

The [typed capability continuation](evidence/03.1-capability-contracts.md) defines
all ten platform families and passes focused static, 469 unit, 98 integration,
36 identity database, 13 component and 14 browser checks. All 65 pure TypeScript
files meet their per-file four-metric coverage gate. Type/schema validation does
not establish service delivery, worker execution, backup integrity, restored
recovery or packaged native availability. No product row changes to Passed.
