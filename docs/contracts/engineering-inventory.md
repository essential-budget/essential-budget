# Engineering inventory

Release packaging adds one pure release module and its unit suite, one effect build script chained
into the platform's Edge build, and one exported schema in an existing core module. Inventory
**2,461**; **395 pure sources** meet per-file four-metric 100% across **5,837 units/360 files**. All
**4,538 platform cases/252 files** ran, with three load-related timeouts that pass alone. The full
gate was not run and is not passing; see the
[release packaging evidence](../plans/migration/evidence/07.2-provisioning-release-packaging.md).
No new dependency, SQL migration, UI/version, Edge function source or coverage exclusion.

Migration remediation adds one pure diagnosis module and its unit suite, a shared ledger comparison
and guard table fragment in existing core modules, a read-only probe, two platform methods and one
PostgreSQL suite. Inventory **2,458**; **394 pure sources** meet per-file four-metric 100% across
**5,804 units/359 files**. All **4,537 platform cases/252 files** pass. The full gate was not run and
is not passing; see the
[migration remediation evidence](../plans/migration/evidence/07.2-provisioning-migration-remediation.md).
No new dependency, SQL migration, UI/version, Edge function or coverage exclusion.

Guided owner recovery adds one pure recovery-step mapping to the existing handoff contract, one
verification operation to the existing owner effect module and one session method; it adds no source
file. Inventory **2,455** is unchanged; **393 pure sources** meet per-file four-metric 100%
across **5,748 units/358 files**. All **4,516 platform cases/252 files** pass. The full gate was not
run for this slice and is not passing; see the
[owner recovery evidence](../plans/migration/evidence/07.2-provisioning-owner-recovery.md). D2030
and D2056 remain open. No new dependency, SQL migration, UI/version, Edge function or coverage
exclusion.

Browser owner sign-in adds one pure connection-binding helper to the existing handoff contract, one
effect module, one session method and two integration suites. Inventory **2,455**; **393 pure
sources** meet per-file four-metric 100% across **5,744 units/358 files**. All **4,476 platform cases/252 files** pass. The full gate was not
completed and is not passing; see the
[owner sign-in evidence](../plans/migration/evidence/07.2-provisioning-owner-sign-in.md) for each
stage, including the unattributed browser failures in D2056. D2030 remains open. No new dependency,
SQL migration, UI/version, Edge function or coverage exclusion.

Deliberate owner composition adds one pure handoff/access contract, its unit suite, a privileged
orchestrator, synthetic fixture and integration suite. The existing password outcome enum moves to
core without changing its values. Inventory **2,452**; **393 pure sources** meet per-file four-metric
100% across **5,743 units/358 files**. All **4,413 platform cases/250 files**, fourteen uncached
static/build tasks, ten-service Edge build, twenty mutation smoke journeys and **71 artifacts** pass.
Byte-identical artifacts retain prior **31 actual executable scenarios**. D2053-D2055 resolve;
D2030 remains open. No new dependency, SQL migration, UI/version, ordinary client export of privileged
code or coverage exclusion. See the [owner composition evidence](../plans/migration/evidence/07.2-provisioning-owner-setup.md).

Existing-project initialization adds one orchestration effect, a synthetic HTTP/store fixture and an
integration suite. Inventory **2,447**. **36 initializer controls** pass; the complete **4,386-case
platform graph/249 files** plus two added focused controls verifies **4,388 current cases**. Fourteen
uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys and **71 artifacts**
pass. The exact **392 unchanged pure sources** retain prior four-metric 100% and **5,733 units/357
files**; byte-identical artifacts retain **31 actual executable scenarios**. Unit/coverage and runtime
execution graphs are not rerun. D2050-D2052 resolve; D2030 remains open. No dependency, UI/version,
initializer SQL, migration, ordinary client export or coverage exclusion changes. See the
[composition evidence](../plans/migration/evidence/07.2-provisioning-initializer.md).

The complete-set runtime reader adds one pure expectations/response contract, a privileged reader
and its integration suite. Inventory **2,444**; **392 pure sources** meet four-metric per-file 100%
across **5,733 units/357 files**. All **4,352 platform cases/248 files**, **31 actual built-function
scenarios**, fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke
journeys and **71 artifacts** pass. D2048-D2049 resolve fixture verification findings; D2030 remains
open. No initializer, application migration, UI/version, coverage exclusion or ordinary client export
changes. See the [reader evidence](../plans/migration/evidence/07.2-provisioning-runtime-reader.md).

Function runtime identity adds one pure build/observation contract, a private request handler, unit/
integration controls, an executable Deno harness and its fixture. Inventory **2,441**; **391 pure
sources** meet per-file four-metric 100% across **5,726 units/357 files**. All **4,312 platform cases/247
files**, **31 actual built-function scenarios**, fourteen uncached static/build tasks, ten-service Edge
build, twenty mutation smoke journeys and **71 artifacts** pass. D2044-D2047 resolve; D2030 remains
open. The exact external fixture joins the analysis entrypoints; no coverage exclusion, application
migration, initializer or frontend version change. See the
[runtime evidence](../plans/migration/evidence/07.2-provisioning-function-runtime.md).

Deliberate completion of a selected archived first owner extends existing recovery contracts, guarded
SQL, policy and journal. Inventory remains **2,435**; **390 pure sources** meet per-file four-metric
100% across **5,721 units/356 files**. All **4,296 platform cases/246 files**, **98 actual SQL cases**,
fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys and
**70 artifacts** pass. D2030 remains open. No initializer, application migration, frontend version or
coverage exclusion changes. See the
[selection evidence](../plans/migration/evidence/07.2-provisioning-first-owner-selection.md).

Bounded first-owner history discovery adds one pure cursor/page contract and its unit suite. Inventory
**2,435**; **390 pure sources** meet per-file four-metric 100% across **5,716 units/356 files**. All
**4,272 platform cases/246 files**, **69 actual SQL cases**, fourteen uncached static/build tasks,
ten-service Edge build, twenty mutation smoke journeys and **70 artifacts** pass. D2030 remains open.
Application migrations, initializer, frontend version and coverage exclusions are unchanged. See the
[history evidence](../plans/migration/evidence/07.2-provisioning-first-owner-history.md).

Explicit first-owner retirement/replacement adds one pure core contract and its unit suite, and extends
the existing SQL, policy, journal and tests. Inventory **2,433**; **389 pure sources** meet per-file
four-metric 100% across **5,709 units/355 files**. All **4,267 platform cases/246 files**, **64 actual
SQL cases**, fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke
journeys and **70 artifacts** pass. D2030 remains open. Application migrations, initializer, frontend
version and coverage exclusions are unchanged. See the
[replacement evidence](../plans/migration/evidence/07.2-provisioning-first-owner-replacement.md).

Privileged first-owner Auth creation/readback adds one pure policy, one coordinator and focused
unit/integration suites, plus two actual SQL journeys. Inventory **2,431**; **388 pure sources** meet
per-file four-metric 100% across **5,697 units/354 files**. All **4,253 platform cases/246 files**,
**43 actual SQL cases**, fourteen uncached static/build tasks, ten-service Edge build, twenty mutation
smoke journeys and **70 artifacts** pass. D2043 resolves a fixture import; D2030 remains open.
Application migrations, initializer, frontend version and coverage exclusions are unchanged. See the
[Auth coordinator evidence](../plans/migration/evidence/07.2-provisioning-first-owner-auth.md).

Protected first-owner finalization extends the existing SQL, descriptor and journal modules. Inventory
remains **2,427**; **387 pure sources** meet per-file four-metric 100% across **5,691 units/353 files**.
All **4,218 platform cases/245 files**, **41 actual SQL cases**, fourteen uncached static/build tasks,
ten-service Edge build, twenty mutation smoke journeys and **70 artifacts** pass. D2042 resolves a
fixture expectation; D2030 remains open. Application migrations, initializer, frontend version and
coverage exclusions are unchanged. See the
[finalization evidence](../plans/migration/evidence/07.2-provisioning-first-owner-finalization.md).

First-owner recovery adds three pure policies, one privileged journal, focused unit/integration/SQL
suites and a synthetic fixture. Inventory **2,427**; **387 pure sources** meet per-file four-metric
100% across **5,689 units/353 files**. All **4,210 platform cases/245 files**, **19 actual SQL cases**,
fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys and
**70 artifacts** pass. D2040-D2041 resolve fixture errors; D2030 remains open. Application migrations,
initializer, frontend version and coverage scope exclusions are unchanged. See the
[journal evidence](../plans/migration/evidence/07.2-provisioning-first-owner-journal.md).

Vault initialization adds two pure SQL/descriptor policies, a privileged coordinator, unit/integration
suites and a disposable SQL suite. Inventory **2,418**; **384 pure sources** meet per-file four-metric
100% across **5,671 units/351 files**. All **4,187 platform cases/244 files**, **18 actual SQL cases**,
fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys and
**70 artifacts** pass. D2039 resolves fixture failures; D2030 remains open. No application migration,
initializer, mounted UI/version, dependency or coverage exclusion changes. See the
[Vault evidence](../plans/migration/evidence/07.2-provisioning-vault.md).

Privileged key discovery adds one pure core policy/unit suite and one server reader/integration
suite. The existing service secret-key schema moves unchanged to the portable provider contract;
its server export remains compatible. Inventory **2,412**; **382 pure sources** meet per-file
four-metric 100% across **5,665 units/350 files**. All **4,167 platform cases/243 files**, fourteen
uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys and **70
artifacts** pass. D2037-D2038 resolve fixture findings; D2030 remains open. Browser/SQL suites
retain prior evidence and are not rerun. See the
[key-reader evidence](../plans/migration/evidence/07.2-provisioning-key-reader.md).

Service configuration adds two pure policies, their unit suites, one coordinator/integration suite
and a browser probe/suite. Inventory **2,408**; **381 pure sources** meet per-file four-metric 100%
across **5,656 units/349 files**. All **4,146 platform cases/242 files**, **14 service browser
journeys**, fourteen uncached static/build tasks, ten-service Edge build, twenty mutation smoke
journeys and **70 artifacts** pass. D2034-D2036 resolve; D2030 remains open. No dependency, SQL,
application migration, mounted UI/version or coverage exclusion changes. See the
[service configuration evidence](../plans/migration/evidence/07.2-provisioning-service-configuration.md).

Complete-set publication adds one effect, integration suite, browser probe and browser suite;
existing pure function metadata/request policies own serialization and response validation.
Inventory **2,400**; **379 pure sources** meet per-file four-metric 100% across **5,646 units/347
files**. All **4,117 platform cases/241 files**, **14 browser publication journeys**, fourteen
uncached static/build tasks, ten-service Edge build, twenty mutation smoke journeys and **70
artifacts** pass. D2033 resolves the reproduced stale-remote/local-history defect; D2030 remains
open. SQL and storage suites retain their prior scope and are not rerun. No dependency, SQL,
application migration, mounted UI/version or coverage exclusion changes. See the
[publisher evidence](../plans/migration/evidence/07.2-provisioning-function-publisher.md).

Durable function publication extends existing pure schemas/policies, the stage coordinator and
its SQL/browser suites. Inventory remains **2,396**; **379 pure sources** meet per-file four-metric
100% across **5,638 units/347 files**. All **25 PostgreSQL cases**, **66 Chromium/WebKit storage
journeys**, **4,094 platform cases/240 files**, fourteen uncached static/build tasks, ten-service
Edge build, twenty mutation smoke journeys and **70 artifacts** pass. D2032 resolves with its
original failure preserved; D2030 remains open. No source classification, dependency, SQL text,
application migration, UI/version or coverage exclusion changes. See the
[publication evidence](../plans/migration/evidence/07.2-provisioning-function-publication.md).

Bounded complete-set reconciliation adds one effect and its integration suite. Inventory **2,396**;
all **379 pure sources** are byte-identical to the prior 5,633-unit/347-file four-metric 100%
coverage binding. Fifteen focused cases, **4,080 platform cases/240 files**, fourteen uncached
static/build tasks, twenty mutation smoke journeys and **70 artifacts** pass. A removed-guard
negative control rejects late owner retirement; the guard is restored before final verification.
D2030 remains open and the upload browser gate is not rerun or waived. No dependency, SQL, UI,
version or coverage exclusion changes. See the
[reconciler evidence](../plans/migration/evidence/07.2-provisioning-function-reconciler.md).

Complete-set reconciliation extends the existing pure function metadata module and unit suite.
Inventory remains **2,394** with **379 pure sources** at per-file four-metric 100% across **5,633
units/347 files**. Fourteen uncached static/build tasks, twenty mutation smoke journeys and
**70 artifacts** pass. No effect, dependency, SQL, UI, version or coverage exclusion changes.
The D2030 upload browser failure remains pending; its suite and the full platform/SQL graphs
were not rerun for this pure addition. See the
[reconciliation evidence](../plans/migration/evidence/07.2-provisioning-function-reconciliation.md).

Function upload adds one pure descriptor module, one effect, a shared synthetic fixture, unit and
integration suites, a browser probe and a browser suite. Inventory **2,394**; **379 pure sources**
meet per-file four-metric 100% across **5,613 units/347 files**. All **4,065 platform cases/239 files**,
fourteen uncached static/build tasks, twenty mutation smoke journeys and **70 artifacts** pass.
The new browser graph has **seven passes and one failure**: D2030 preserves Chromium redelivery
of one claimed POST. The gate remains failing; no complete upload acceptance is claimed. Existing
SQL, dependencies, mounted UI, versions and coverage exclusions are unchanged. See the
[upload evidence](../plans/migration/evidence/07.2-provisioning-function-upload.md).

Function staging coordination adds one effect module and its integration suite. The existing
pure stage policy gains original binding and remote-to-local recovery; browser and database
suites exercise the real transaction boundaries. Inventory **2,387**; **378 pure sources** at
per-file four-metric 100% across **5,594 units/346 files**. All **4,046 platform cases/238 files**,
**22 PostgreSQL cases**, **58 browser journeys**, fourteen uncached static/build tasks, twenty
mutation smoke journeys and **70 artifacts** pass. No dependency, SQL, migration, mounted UI,
version or coverage exclusion changes. See the
[coordinator evidence](../plans/migration/evidence/07.2-provisioning-function-coordinator.md).

Protected remote staging adds two pure modules, one synthetic fixture and unit/PostgreSQL suites.
Inventory **2,385**; all **378 pure sources** meet per-file four-metric 100% across **5,586 units/346
files**. All **53 PostgreSQL cases/five files**, **4,024 platform cases/237 files**, **46 browser
journeys**, fourteen uncached static/build tasks, twenty mutation smoke journeys and **70 artifacts**
pass. The shared migration preparation text is exported unchanged; both complete application
transactions stay byte-identical. A nullable operational stage column extends only new private
setup origins; the initializer remains within its measured limit. No dependency, application
migration, UI version or coverage exclusion changes. See the
[remote staging evidence](../plans/migration/evidence/07.2-provisioning-function-remote.md).

Initial function staging adds one pure module, two effect modules, a unit suite, a browser
fixture and a browser suite. Inventory **2,380**; all **376 pure sources** meet per-file
four-metric 100% across **5,573 units/345 files**. All **4,024 platform cases/237 files** and
**46 Chromium/WebKit storage journeys** pass, along with fourteen uncached static/build tasks,
twenty mutation smoke journeys and **70 artifacts**. The existing project store shares its
bounded commit-confirmed database lifetime with the new journal; original storage format and
API remain intact. No dependency, SQL, coverage exclusion or mounted UI change. See the
[staging evidence](../plans/migration/evidence/07.2-provisioning-function-stage.md).

Function observations add two pure modules, one bounded read effect and three suites. Inventory
**2,374**; all **375 pure sources** meet per-file four-metric 100% across **5,553 units/344 files**.
All **4,024 platform cases/237 files**, fourteen uncached static/build tasks, twenty mutation smoke
journeys and **70 artifacts** pass. Existing Management transport and artifact contracts are reused;
no dependency, coverage exclusion, runtime UI or SQL changes. See the
[reader evidence](../plans/migration/evidence/07.2-provisioning-function-reader.md).

The complete function artifact contract adds one pure module and one unit suite, with the
existing build effect renamed to typed TypeScript. Inventory **2,368**; all **373 pure sources**
meet per-file four-metric 100% across **5,528 units/342 files**. All **4,011 platform cases**,
fourteen uncached static/build tasks, twenty mutation smoke journeys and **70 artifacts** pass.
The ten-service catalog checks production entry points, gateway configuration and local source
integrity; no dependency or coverage exclusion is added. See the
[artifact evidence](../plans/migration/evidence/07.2-provisioning-function-artifacts.md).

Guarded initial migration adds three pure modules, one coordinator effect, one synthetic
fixture and three test suites, bringing classification to **2,366** sources. All **372 pure
files** meet per-file four-metric 100% across **5,516 units/341 files**. All **33 PostgreSQL
cases**, **4,011 platform cases/236 files** and **24 Chromium/WebKit storage journeys** pass.
Root tooling and platform submission share the portable SQL generator through existing hashing
dependencies; complete root transactions remain byte-identical. The initializer is now 1,002
bytes with a private invoker bridge. No dependency or coverage exclusion is added. See the
[submission evidence](../plans/migration/evidence/07.2-provisioning-migration-submission.md).

The protected remote origin adds three pure modules, one coordinator effect and four test
suites, bringing classification to **2,358** sources. All **369 pure files** pass per-file
four-metric 100% across **5,506 units/340 files**. Nineteen actual PostgreSQL cases, all **3,996
platform cases/235 files** and 24 Chromium/WebKit storage journeys pass. The 708-byte initializer
and parameterized origin claim reuse the existing Management HTTP boundary and migration lock.
No dependency or coverage exclusion is added. See the
[origin evidence](../plans/migration/evidence/07.2-provisioning-origin.md).

Migration reconciliation adds two pure modules, one bounded read effect and four test suites,
bringing classification to **2,350** sources. All **366 pure files** pass per-file four-metric
100% across **5,484 units/338 files**. Ten actual PostgreSQL cases and all **3,983 platform
cases/234 files** pass. Root tooling and platform readers share core manifest/selection rules;
both complete generated transactions are byte-identical to their previous committed versions.
No dependency or coverage exclusion is added. See the
[ledger evidence](../plans/migration/evidence/07.2-provisioning-migration-reader.md).

Reviewed provisioning creation adds two pure modules, three orchestration effects and three
test suites, bringing classification to **2,343** sources. All **364 pure files** pass per-file
four-metric 100% across **5,441 units/336 files**. All **3,973 platform cases/233 files** and
24 actual Chromium/WebKit storage journeys pass. The bounded Management HTTP effect is
shared by reads and single-attempt creation. No dependency or coverage exclusion is added.
See the [creation evidence](../plans/migration/evidence/07.2-provisioning-project-creation.md).

Atomic provisioning storage adds one IndexedDB effect, one test-only browser probe and
one actual-browser suite, bringing classification to **2,335** sources. All **362 pure
files** pass per-file four-metric 100% across **5,402 units/334 files**. Twenty Chromium/
WebKit storage cases and all 3,943 platform cases pass. Existing IndexedDB ports and core
recovery rules are reused. See the [store evidence](../plans/migration/evidence/07.2-provisioning-project-store.md).

Management discovery adds two pure policies, one HTTP orchestration effect and two test
suites, for **2,332** classified sources. All **362 pure files** pass per-file four-metric
100% across **5,400 units/334 files**. All **3,943 platform cases/232 files** pass. The
existing project-page schema is reused; no new dependency or measurement exclusion is
introduced. See the [reader evidence](../plans/migration/evidence/07.2-provisioning-management-reader.md).

Portable provisioning adds three pure modules and two unit suites, bringing classified
source to **2,327**. All **360 pure sources** pass per-file four-metric 100% across
**5,344 units/333 files**. No dependency or measurement exclusion is added. Explicit
core exports expose project intent, public recovery and complete discovery. See the
[provisioning evidence](../plans/migration/evidence/07.2-provisioning-project-contract.md).

The retained email settings add four UI effect sources and one component test, for **2,322** classified
files. Shared modal form association, scoped ownership and native input validation are exercised by
322 components, 12 configuration browsers, 24 existing email browsers and six shared-dialog browsers.
All **357 pure sources** have fresh per-file four-metric 100% from **5,274 units/331 files**. The catalog
is the only changed pure source; no new dependency, schema or measurement exclusion is introduced.
See the [controls evidence](../plans/migration/evidence/07.1-instance-email-configuration-controls.md).

The composed mode controls add four classified files, bringing ownership to **2,296**. The mode panel
and shared scoped-read coordinator are effects; two new integration suites are tests. All **353 pure
files** retain fresh per-file four-metric 100% across **5,140 units/327 files**. All **3,781 platform
cases/226 files**, **307 components/37 files**, seven composed SQL cases, 22 sharing browsers,
fourteen uncached static/build tasks and twenty mutation smoke cases pass. Frontend **0.0.151**;
no dependency, schema or threshold changes. See the
[mode controls evidence](../plans/migration/evidence/07.1-budget-sharing-mode-controls.md).

The reviewed mode mutation owner adds six classified files, bringing ownership to **2,292**.
Its new pure helper brings coverage to **353 files**, with **5,140 units/327 files** and per-file
100% statements/branches/functions/lines (9,780/8,315/2,492/8,893). The effect boundary has 33 lifecycle
controls and three actual adapter/SQL owner cases. See the
[mode owner evidence](../plans/migration/evidence/07.1-budget-sharing-mode-session.md).

The current mode review and durable journal add four classified sources, bringing ownership to
**2,286**. One new pure review module brings complete coverage to **352 files**, with **5,138 units/
326 files** and per-file **100% statements/branches/functions/lines** (9,770/8,304/2,490/8,885).
The scoped storage boundary is an effect; six review and seventeen journal controls cover its
behavior. See the [review/journal evidence](../plans/migration/evidence/07.1-budget-sharing-mode-review-journal.md).

The mode platform operation adds two classified test sources, bringing ownership to **2,282**.
The existing operation catalog, RPC mapping, adapter and native capability gates carry the command.
All **351 pure files** pass fresh complete coverage: **5,132 units/325 files**, per-file **100%
statements/branches/functions/lines** (9,756/8,285/2,484/8,871). See the
[platform evidence](../plans/migration/evidence/07.1-budget-sharing-mode-platform.md).

The Personal/Shared transaction adds two classified sources, bringing ownership to **2,280**.
The hosted-only SQL effect and its disposable database tests preserve all **351 pure sources** and
their exact prior 5,132-unit four-metric 100% coverage binding. Generated hosted types add the
new RPC; local types remain unchanged. See the
[transaction evidence](../plans/migration/evidence/07.1-budget-sharing-mode-sql.md).

The explicit Personal/Shared contract adds two classified sources, bringing ownership to **2,278**.
All **5,132 units/325 files** pass with **351 pure files** at per-file **100%
statements/branches/functions/lines**. Fourteen uncached static/build tasks and final core lint/types
pass. No dependency, exclusion, threshold or schema changes. See the
[portable contract evidence](../plans/migration/evidence/07.1-budget-sharing-mode-contract.md).

Recovery/PWA lifecycle corrections retain **2,276** classified sources and **350** pure sources.
Their hashes retain the actual **5,127-unit/324-file** per-file four-metric 100% binding; coverage was
not rerun. All **297 components/37 files**, **3,698 platform cases/221 files**, **74 mounted browser
journeys** and fourteen uncached static/build tasks pass. Frontend **0.0.150**; schema, dependency,
exclusions and thresholds unchanged. Original timing/fixture failures remain recorded; see the
[lifecycle evidence](../plans/migration/evidence/07.1-recovery-pwa-lifecycle.md).

Owner recovery controls add seven classified UI/test/fixture sources, bringing ownership to **2,276**.
Frontend **0.0.149** includes complete English/Spanish controls and existing shared modal/code reuse.
All **5,127 units/324 files**, **350 pure sources** at per-file **100% statements/branches/functions/lines**,
**296 components/37 files**, **3,696 platform cases/221 files**, **26 mounted owner/member journeys** and
fourteen uncached static/build tasks pass. No dependency, exclusion, threshold or schema changes.
See the [guided controls evidence](../plans/migration/evidence/07.1-instance-owner-recovery-controls.md).

Owner browser composition adds seven classified effect/test/fixture sources, bringing ownership to
**2,269**. All **43 focused cases**, **3,696 platform cases/221 files**, twelve actual Chromium/WebKit
composition controls and fourteen uncached static/build tasks pass. All **350 pure hashes** retain the
actual **5,127-unit/324-file** per-file four-metric 100% binding. No dependency, exclusion, threshold,
schema or frontend version changes. See the [composition evidence](../plans/migration/evidence/07.1-instance-owner-recovery-browser.md).

Owner grant state adds two classified effect/test sources, bringing ownership to **2,262**.
All **48 focused cases**, **3,653 platform cases/219 files** and fourteen uncached static/build tasks
pass. The stored-record deletion control preserves its original failure and verified correction;
existing member behavior remains a separate candidate. All **350 pure hashes** retain the actual
**5,127-unit/324-file** per-file four-metric 100% coverage binding. No new dependency, exclusion or
threshold changes. See the [grant state evidence](../plans/migration/evidence/07.1-instance-owner-recovery-session.md).

Owner-recovery browser transport adds four classified effect/test/fixture sources, bringing ownership
to **2,260**. All **56 focused cases**, **3,605 platform cases/218 files**, twelve actual Chromium/WebKit
fetch controls, fourteen uncached static/build tasks and final fixture types/lint pass. All **350 pure
hashes** retain the preceding actual **5,127-unit/324-file** per-file four-metric 100% coverage binding.
No dependency, exclusion, threshold, schema or frontend version changes. See the
[transport evidence](../plans/migration/evidence/07.1-instance-owner-recovery-transport.md).

Owner-recovery state and storage add nine classified sources, bringing ownership to **2,256**.
The two new pure modules bring coverage to **350 pure sources**, all at per-file **100%
statements/branches/functions/lines** in **5,127 units/324 files**. All **3,549 platform cases/217 files**,
eight native Chromium/WebKit Storage controls and fourteen uncached static/build tasks pass. No
new dependency, coverage exclusion or threshold change. See the
[state and storage evidence](../plans/migration/evidence/07.1-instance-owner-recovery-state.md).

The protected Management handler adds three classified effect/test sources, bringing ownership to
**2,247**. Its expanded provider/configuration/result policy is measured in **5,046 units/322 files**;
all **348 pure sources** achieve per-file **100% statements/branches/functions/lines**. All **3,524
platform cases/216 files**, including 46 new handler controls, and fourteen uncached static/build tasks
pass. The new Edge bundle has an explicit executable root and function entry. No dependency, exclusion
or threshold changes. See the [handler evidence](../plans/migration/evidence/07.1-instance-owner-recovery-handler.md).

Owner-recovery SQL adds one effect migration and one test source, bringing ownership to **2,244**.
All **443 distinct SQL cases/twelve suites**, including 90 owner cases, and fourteen uncached
static/build tasks pass. Five new routine signatures and nullable grant actor fields reconcile in the
hosted raw catalog; local types remain unchanged. All **348 pure sources** retain the preceding actual
**5,005-unit/322-file** per-file four-metric 100% binding. No dependency, exclusion or threshold changes.
See the [SQL evidence](../plans/migration/evidence/07.1-instance-owner-recovery-sql.md).

Owner recovery adds four classified policy/schema/test sources, bringing ownership to **2,242**.
All **348 pure files** achieve per-file **100% statements/branches/functions/lines** in the actual
**5,005-unit/322-file** run. All **3,478 platform cases/215 files** and fourteen uncached static/build
tasks pass. The existing hosted secret-key validator is shared without changing its rules. No new
dependency, coverage exclusion or threshold change. See the
[contract evidence](../plans/migration/evidence/07.1-instance-owner-recovery-contract.md).

Mounted recovery adds twelve classified component, fixture, test and portable-policy sources,
bringing ownership to **2,238**. The code parser and complete catalogs join the actual measured
**346 pure files**, all at per-file **100% statements/branches/functions/lines** in **4,915 units/320
files**. All **286 components/36 files**, **3,478 platform cases/215 files** and fourteen uncached
static/build tasks pass. All seventy actual Chromium/WebKit controls pass. No dependency, exclusion
or threshold changes. All twenty mutation smoke journeys pass; see the
[controls evidence](../plans/migration/evidence/07.1-instance-member-reset-controls.md).

Browser redemption composition adds four classified effect/fixture/test sources, bringing ownership to
**2,226**. Its browser-session registration passes **18 focused cases**, **3,478 platform cases/215 files**
and **ten native Chromium/WebKit controls**. All **345 pure hashes** retain the preceding actual
**4,895-unit/319-file** per-file four-metric 100% binding. D1939-D1942 preserve original findings and
verified corrections. No dependency, exclusion or threshold changes. See the
[composition evidence](../plans/migration/evidence/07.1-instance-member-reset-redemption.md).

The scoped redemption owner adds two classified effect/test sources, bringing ownership to **2,222**.
All **52 focused cases** and **3,460 platform cases/214 files** pass. All **345 pure source hashes**
match the preceding actual **4,895-unit/319-file** per-file four-metric 100% run. No dependency,
exclusion or threshold changes. See the
[owner evidence](../plans/migration/evidence/07.1-instance-member-reset-session.md).

The durable redemption journal adds nine classified production/test sources, bringing ownership to
**2,220**. Its record and content-address policies raise measured pure sources to **345**, all at
per-file four-metric 100% in **4,895 units/319 files**. Full platform integration passes **3,408 cases**,
and native Chromium/WebKit Storage passes eight controls. No dependency, exclusion or threshold changes.
See the [journal evidence](../plans/migration/evidence/07.1-instance-member-reset-journal.md).

The pre-session reset transport adds four classified production/test sources, bringing ownership to
**2,211**. Actual Chromium/WebKit checks pass eight cases and full platform integration passes
**3,382 cases/212 files**. All 343 pure source hashes match the preceding actual 4,867-unit per-file
four-metric 100% coverage run; no pure source or dependency changes. D1936-D1938 retain the original
type/fixture/lint failures and verified corrections. See the
[transport evidence](../plans/migration/evidence/07.1-instance-member-reset-transport.md).

The protected reset handler adds seven classified sources/tests, bringing ownership to **2,207**.
Its pure request/permit policy raises measured pure sources to **343**, all at per-file four-metric
100% in **4,867 units/317 files**. Full platform integration passes **3,341 cases/211 files**, including
36 handler controls. Migration 0199 adds three service-only RPCs; shared exchange modes, generated
hosted types, the Edge build and exact configuration entries are reconciled. No dependency or coverage
exclusion changes. See the [handler evidence](../plans/migration/evidence/07.1-instance-member-reset-handler.md).

The scoped reset issuance owner and shared SQL fixture add six classified sources/tests, bringing
ownership to **2,189**. Its new pure selection/material policy raises measured pure sources to **342**;
all pass per-file four-metric 100% in **4,858 units/316 files**. The complete platform graph passes
**3,291 cases/209 files**, and nine SQL cases verify actual original recovery and current authority.
D1915-D1920 retain their original findings and verified resolutions. No coverage exclusions,
thresholds, dependencies, schema or frontend versions change.

The durable reset issuance journal adds six classified sources/tests, bringing ownership to **2,183**.
The two new pure production files raise the measured inventory to **341**, all at per-file 100% across
statements, branches, functions and lines in the actual **4,833-unit/315-file** coverage run. Platform
integration passes 3,253 cases/208 files and components pass 263/34. Initial concurrent timing failures
remain recorded as D1913/D1914. No exclusion, threshold, dependency or version changes.

## Member reset grant transport in 07.1

Two named operations extend the shared DataAdapter and hosted RPC policy for issuance and read-only
original recovery. Local/deferred native transports reject both before effects. Three appended test/
fixture classifications advance source ownership to 2,177; no new production source file or dependency
is added. All 339 pure files pass per-file four-metric 100% across 4,795 unit cases. Database, adapter,
component and full platform evidence is recorded in the
[transport dependency](../plans/migration/evidence/07.1-instance-member-reset-platform.md).

## Member reset concurrency diagnostic follow-up in 07.1

The existing synthetic Auth fixture now has explicit sign-in, self-update, refresh and re-encryption
race controls plus a separately pinned candidate comparison. Inventory remains 2,174 and its existing
fixture classification is expanded; no pure production source, dependency, schema or UI changes.
The four stable race expectations fail and remain tracked as D1906-D1909. Sequential checks and the
candidate re-encryption comparison have separate evidence. See the
[return checkpoint](../plans/migration/evidence/07.1-instance-member-reset-concurrency.md).

## Protected member reset grants in 07.1

Two appended classifications advance source ownership to 2,174: the hosted grant/retirement migration
and its 109-case SQL suite. The generated hosted catalog adds one private table and four callable
signatures; the exact routine inventory includes two additional trigger functions. Local raw types
are unchanged. All 339 pure files match the preceding executed coverage source hashes and retain
per-file four-metric 100% evidence; no pure file or exclusion changed. Hosted schema advances to 0196;
frontend, local schema, dependencies and backup content remain unchanged. See the
[executed evidence](../plans/migration/evidence/07.1-instance-member-reset-grants.md).

## Private credential generations in 07.1

Two appended classifications advance source ownership to 2,172: the hosted migration and its real
PostgreSQL suite. The generated hosted catalog adds one private table with UUID and generation fields;
local types are unchanged. All 339 pure files retain per-file four-metric 100% across 4,794 units with
unchanged measured source hashes. Hosted schema advances to 0195; frontend, local schema, dependencies
and backup content do not change. Exact routine/grant and statement-lock inventories are reconciled
without changing permissions or weakening assertions. See the
[executed evidence](../plans/migration/evidence/07.1-instance-credential-generations.md).

## Portable member reset contract in 07.1

Two appended classifications advance source ownership to 2,170: one pure contract module and its
99-case unit suite. All 339 pure files meet per-file four-metric 100% across 4,794 units. Public core
exports expose strict issuance/redemption/recovery/outcome shapes and inferred types; existing
identity, password and sanitized error boundaries are reused. No dependency, UI version, schema,
coverage rule or backup-content change occurs. See the
[executed evidence](../plans/migration/evidence/07.1-instance-member-reset-contract.md).

## Member reset Auth runtime prerequisite in 07.1

One nonproduction Python fixture advances source ownership to 2,168. The uncached `probe:auth-reset`
root/workspace task exercises digest-bound local Auth and the existing PostgreSQL fixture image with
synthetic data and owned cleanup. It adds no application dependency, pure production file or coverage
exclusion; 338 pure files remain in scope. Six static/build tasks and the 17-check runtime probe pass.
Source/runtime bindings, failed fixture attempts and pending production checks are in the
[executed evidence](../plans/migration/evidence/07.1-instance-member-reset-auth.md).

## Scoped member lookup in 07.1

Four appended classifications advance source ownership from 2,163 to 2,167: the effectful scoped
selection owner, synthetic fixture and two platform suites. Existing pure operation/routing contracts
extend the approved DataAdapter; all 338 pure files retain per-file four-metric 100% across 4,695 units.
No dependency, schema, UI version or backup-content change occurs. See
[executed evidence](../plans/migration/evidence/07.1-instance-member-lookup-platform.md).

## Member lookup prerequisite in 07.1

Four append-only classifications advance source ownership from 2,159 to 2,163: the pure portable
contract, unit suite, hosted SQL reader and disposable database suite. All 338 pure files achieve
per-file 100% statements, branches, functions and lines across 4,695 units. The generated hosted type
catalog adds only the lookup RPC; local types, dependencies, UI version and backup content are unchanged.
See [executed evidence](../plans/migration/evidence/07.1-instance-member-lookup.md).

## Mounted invitation email controls in 07.1

Three appended files advance source inventory to 2,159: effectful shared-modal form and outcome-history
components, and a nonproduction component suite. Existing platform exports expose the strict email
schemas and inferred choice type; the existing administrator panel composes the optional email facet.
The disposable browser fixture now runs the real protected handler and SQL reservation/read/finish
with synthetic provider effects. No provider credential or raw capability enters tracked artifacts.
All 337 pure files retain per-file four-metric 100% across 4,647 unit cases. Frontend advances to
0.0.147; schemas and backup content are unchanged. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-email-ui.md).

## Administrator email composition in 07.1

One appended production-composition integration suite advances source inventory to 2,156. The existing
pure email contract gains a strict UI choice schema that excludes raw material and authority. All 337
pure files retain per-file 100% statements, branches, functions and lines across 4,647 unit cases.
The existing administrator effect owner composes email journals, selected-project transport and
original recovery with its child lifetime; the production browser session supplies captured Auth and
clock effects. The shared synthetic fixture accepts an explicit clock for deterministic expiry checks.
No dependency, schema, frontend version or backup-content version changes. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-email-composition.md).

## Browser invitation email recovery in 07.1

Nine appended classifications advance inventory to 2,155. The new core recovery policy owns strict
versioned digest records, monotonic public observations and append-only keys. All 337 pure files pass
per-file 100% statements, branches, functions and lines across 4,637 unit cases. Browser storage,
selected-project HTTP and current-lifetime mutation/recovery coordination are effect modules; their
schemas and outcome merge decisions remain portable. Three integration suites and a shared synthetic
fixture cover the boundaries, while the existing SQL handler suite now exercises the browser owner
and transport through real disposable transactions. No dependencies, schemas, frontend version or
backup-content version change. See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-email-browser.md).

## Configured invitation email in 07.1

Fourteen append-only source classifications advance inventory to 2,146. Two new measured server policy
modules bring pure coverage to 336 files, all at four-metric 100% across 4,606 unit cases. Provider HTTP,
DNS/SMTP lifecycle, handler orchestration, Edge wiring and synthetic fixtures remain explicit effects.
Nodemailer 10.6.0 (MIT-0) and ipaddr.js 2.5.0 (MIT) are newly required server dependencies with no runtime
transitives. Existing code had no maintained SMTP client or general IP range classifier. Exact registry
metadata/tarball integrity, package source/types, runtime/cancellation, licensing, current advisories,
bundle impact and local testability were checked. The license inventory grows by two to 1,395 versions;
complete release redistribution review remains separate. No browser consumer imports these adapters.
The hosted connection subpath avoids unrelated core initialization in the Edge artifact without
stripping legal text. See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-email-provider.md).

## Atomic invitation email attempt in 07.1

Four append-only classifications advance source ownership to 2,132: the pure service contract, unit
suite, hosted migration and disposable SQL suite. All 334 pure files achieve per-file four-metric
100% across 4,512 unit cases. Hosted schema advances to 0193 with a private attempt table and five
narrowly privileged routines. Raw hosted types reflect those additions; local types, dependencies,
frontend version and backup content remain unchanged. See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-email-attempt.md).

## Invitation email contract in 07.1

Two append-only entries advance classification to 2,128: one portable pure email contract and its
unit suite. There are 333 pure files, all at per-file four-metric 100% across 4,474 unit cases. The
contract reuses strict fragment links, current invitation lifecycle, DateUtils and typed English/Spanish
catalogs. No dependency, runtime schema, frontend version or backup-content change occurs.
See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-email-contract.md).

## Administrator invitation UI in 07.1

Nine append-only classifications advance source ownership from 2,117 to 2,126: the platform clipboard
boundary and integration suite, three administrator UI components, component fixture/suite, SQL
browser suite and the hosted precision-cursor correction migration. The existing pure invitation-state module now shares validated display lifecycle;
all 332 pure files retain per-file 100% statements, branches, functions and lines across 4,402 unit
cases. Browser close is idempotent after parent retirement. Current-role authorization, journals,
receipt correlation and transient token generation remain with existing platform/SQL owners.
Frontend advances to 0.0.146 and hosted schema to 0192; local schema, backup content and dependencies are unchanged.
See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-ui.md).

## Mounted group joining in 07.1

Eight appended classifications advance the source inventory from 2,109 to 2,117: transient browser
link effects and integration tests, two mounted components, a component fixture/suite, and a disposable
SQL browser fixture/suite. No pure module is added; all 332 pure files retain per-file 100% statements,
branches, functions and lines across 4,397 unit cases. Shared schemas, admission owners, currency/date
utilities and mutation boundaries remain authoritative. Frontend advances to 0.0.145; database schemas
and backup content stay unchanged. See [executed
evidence](../plans/migration/evidence/07.1-instance-admission-ui.md).

## Browser admission composition in 07.1

Five append-only classifications advance the inventory from 2,104 to 2,109. The pure
`packages/platform/src/browser-instance-admission-policy.ts` validates stable signed-out or authenticated
identity; all 332 pure files pass per-file 100% statements, branches, functions and lines across 4,397
unit cases. `browser-instance-admission.ts` composes Auth lifetimes, journals, transport and receipt
cleanup; `browser-session.ts` supplies the actual fresh bootstrap boundary. Three test classifications
cover strict identity policy, coordinator effects and the production browser controller with synthetic
network effects. No dependency, server/schema, UI or frontend version changes. See
[executed evidence](../plans/migration/evidence/07.1-instance-admission-composition.md).

## Scoped admission state and durable receipts in 07.1

Four append-only classifications advance 2,100 to 2,104. The new pure
`packages/core/src/instance-admission-record.ts` owns strict versioned records, immutable historical
receipts, same-invitation recovery conflicts, nonsecret summaries and current-context correlation.
All 331 pure files pass per-file 100% statements/branches/functions/lines across 4,386 units.
`packages/platform/src/instance-admission-session.ts` owns captured effects, shared mutation execution,
explicit retry, cancellation and local handoff cleanup. The existing journal reads version-1 originals
without rewriting them and stores correlated receipts in version-2 envelopes. Test classifications
cover both additions and the actual journal/HTTP boundary. No dependencies, schemas, frontend version
or UI change. See [executed evidence](../plans/migration/evidence/07.1-instance-admission-state.md).

## Browser admission transport and recovery contract in 07.1

Seven append-only classifications advance 2,093 to 2,100. The new pure
`packages/core/src/instance-admission-recovery.ts` validates digest-only original intent, canonical
email and connection/account binding, reconstructs exact requests from transient re-entry and
correlates historical receipts. All 330 pure files pass per-file 100% statements/branches/functions/
lines across 4,342 unit cases. `packages/platform/src/hosted-instance-admission.ts` owns fixed-origin
HTTP, current Auth session checks, bounded reads and cancellation; `instance-admission-journal.ts`
owns separate project/connection/account/request storage keys. Test fixtures and unit/integration
suites are classified explicitly. No dependencies, database contracts, frontend version or UI change.
See [executed evidence](../plans/migration/evidence/07.1-instance-admission-browser.md).

## Protected instance admission in 07.1

Ten appended source/test classifications advance 2,083 to 2,093. Two new pure modules bring the full
scope to 329 files at per-file 100% statements/branches/functions/lines. Hosted migration 0191 adds
private enrollment, authenticated identity proof and service-only admission; local schema 0188 and
backup content 3 remain unchanged. Generated hosted types and resource/grant inventory match the
actual catalog. Explicit core exports and a sixth Edge entry are included in builds and unused-source
checks. No dependency or mounted UI change is introduced. See
[executed evidence](../plans/migration/evidence/07.1-instance-admission.md), including the outstanding
managed credential prerequisite and preserved verification failures.

## Instance invitation browser composition in 07.1

One effect facade composes scoped recovery, transient generation and lazy administration with browser
role/lifetime transitions. Four append-only source/test/fixture classifications advance 2,079 to 2,083.
The unchanged 327 pure modules meet per-file 100% statements/branches/functions/lines. Browser/session
and actual SQL regressions cover authority, recovery and independent convergence. No dependency, schema,
mounted UI or backup format changes. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-browser-session.md).

## Scoped instance invitation commands in 07.1

One new pure module validates safe observable intent, exact command identity and current issue status.
One effect owner composes captured data/journal/token ports with the existing reader and mutation
pipeline. Five append-only classifications advance 2,074 to 2,079. All 327 pure modules meet per-file
100% statements/branches/functions/lines. No dependency, SQL schema, UI or backup format changes. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-state.md).

## Current invitation platform/state in 07.1

One new pure module freezes and assembles current invitation pages using shared exact progress; one
scoped effect owner captures reads and lifetime cancellation. The hosted adapter/policy gains the
named read operation with actor/instance/cursor/revision binding, and native paths explicitly refuse.
Six append-only classifications advance 2,068 to 2,074. All 326 pure modules meet per-file 100%
statements/branches/functions/lines. No dependency, SQL schema, UI or backup format changes. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitations-platform.md).

## Current instance invitation reader in 07.1

One pure core module owns strict lifecycle/cursor/page schemas, actor/instance matching and exact
traversal through the existing progress utility. Hosted SQL owns active-session administration and
safe bounded reads. Four appended classifications advance the inventory from 2,064 to 2,068; all
325 pure modules meet per-file 100% statements/branches/functions/lines. The generated hosted catalog
adds only the new reader RPC. No dependency, UI or backup-content change is introduced. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitations-read.md).

## Invitation token cryptography in 07.1

Six append-only classifications bring the inventory to 2,064 entries: two pure token/schema and
digest modules, one effectful browser CSPRNG capability and three verification files. The existing
reviewed cryptographic dependency supplies standard SHA-256 and hex encoding. Thirty-eight new units
bring full verification to 4,067 cases/298 files and 324 pure TypeScript files at per-file 100%
statements, branches, functions and lines. Nine new platform cases bring full verification to 2,620
cases/184 files. The existing SQL recovery suite adds generated-token issuance. No dependency,
frontend, schema or backup-format change occurs. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-token.md).

## Instance invitation platform in 07.1

Five append-only classifications bring the source inventory to 2,058 entries: one effectful browser
journal, its synthetic fixture, two platform suites and an actual SQL composition suite. The existing
pure operation/destination policies gain the explicit hosted RPC. All 4,029 units/296 files cover the
unchanged 322-file pure scope at per-file 100% statements, branches, functions and lines. Eighteen
adapter and 28 journal cases bring full platform verification to 2,611 cases/183 files. No dependency,
frontend, SQL or backup-format change occurs. See
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-platform.md).

## Instance invitation commands in 07.1

Four append-only classifications bring the source inventory to 2,053 entries: the pure core
command/receipt module, its unit suite, disposable SQL tests and the effectful migration. Public core exports expose strict
issue/revoke schemas and actor/instance receipt correlation. All 4,028 units/296 files cover 322 pure
files at per-file 100% statements, branches, functions and lines. Hosted migration 0189 adds one
transactional API and its generated type; local catalog, frontend, dependencies and backup format
remain unchanged. See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-commands.md).

## Copied invitation link contract in 07.1

Two append-only classifications bring the inventory to 2,049 entries: one pure core module and its
unit suite. Public core/platform exports reuse the existing connection validator. Fifty-three new
cases plus four connection regressions pass; 3,982 units/295 files cover all 321 pure files at per-file
100% statements, branches, functions and lines. No dependency, schema, frontend or backup format
changes. See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-link.md).

## Retained notification UI in 07.1

Fifteen append-only classifications bring the source inventory to 2,047 entries: shared presentation,
effectful action/context ownership, synthetic fixtures and component/browser verification. SCSS remains
under the existing stylesheet gate, outside code-source classification. The unchanged 320-file pure
scope includes the updated catalogs and reaches all four per-file 100% metrics from 3,929 units/294
files. All 223 components/31 files pass. Frontend advances once to 0.0.144; schemas 0188 and backup
content 3 remain unchanged. See [executed evidence](../plans/migration/evidence/07.1-notification-ui.md).

## Notification browser composition in 07.1

Four classified additions bring the inventory to 2,032 entries: one effectful composition owner,
one synthetic browser fixture and two platform lifecycle suites. Existing order and classifications
remain intact. Nineteen owner and ten browser composition cases bring platform verification to 2,565
cases/181 files. Four actual SQL composition cases extend the existing suite; 78 relevant SQL cases
pass. The unchanged 320-file pure scope reaches all four per-file 100% metrics from 3,929 units/294
files. No schema, frontend, dependency or backup-format change occurs. See
[executed evidence](../plans/migration/evidence/07.1-notification-browser-session.md).

## Captured notification read batches in 07.1

Three classified additions bring the inventory to 2,028 entries: one pure batch contract, its unit
suite and a platform lifecycle suite. All existing classifications remain intact. Thirty-seven new
units bring the total to 3,929 across 294 files; all 320 pure files meet four-metric per-file 100%.
Eighteen new owner cases bring platform verification to 2,536 cases/179 files. Three actual SQL bulk
scenarios extend the existing suite; 74 relevant SQL cases pass. No schema, dependency, frontend or
backup-format change occurs. See [executed evidence](../plans/migration/evidence/07.1-notification-read-bulk.md).

## Scoped notification read actions in 07.1

Five classified additions bring the inventory to 2,025 entries: a pure selection/presentation module,
its unit suite, the platform owner, one fixture and its lifecycle suite. Existing classifications remain
unchanged. Sixteen new units bring the total to 3,892 across 293 files; all 319 pure files meet four-metric
per-file 100%. Forty owner cases bring platform verification to 2,518 cases/178 files. Seven actual SQL
owner cases extend the existing integration suite; 71 relevant SQL cases pass. No schema, frontend,
dependency or backup-format change occurs. See [executed evidence](../plans/migration/evidence/07.1-notification-read-state.md).

## Notification read-command platform in 07.1

Five classified additions bring the inventory to 2,020 entries: one effectful durable journal,
one synthetic fixture, two platform suites and one actual SQL suite. Existing classifications
remain unchanged. Seventeen new adapter cases and 25 journal cases bring the platform total to
2,478 across 177 files. Seven actual SQL boundary/recovery cases plus command and adapter
regressions pass 64 cases. The unchanged 318-file pure scope reaches all four per-file 100% metrics
from 3,876 units. No schema, frontend, dependency or backup-format change occurs. See
[executed evidence](../plans/migration/evidence/07.1-notification-read-platform.md).

## Personal notification read-state commands in 07.1

Four classified additions bring the inventory to 2,015 entries: one pure command/receipt module,
its unit suite, shared migration 0188 and its SQL suite. All earlier classifications remain intact.
The 318-file pure scope meets all four per-file 100% metrics from 3,876 unit cases. Fifty-six new
SQL cases and existing relevant regressions pass 272 cases across seven files. Generated catalogs
reflect only the installed RPC and the reused local private helper. No dependency, frontend UI or
backup-format change occurs. See [executed evidence](../plans/migration/evidence/07.1-notification-read-commands.md).

## Scoped notification inbox in 07.1

Four classified additions bring the inventory to 2,011 entries: a pure page assembler, its unit
suite, a platform lifecycle owner and its integration suite. All earlier classifications remain
intact. The assembler reuses existing strict pages, traversal accounting and recursive snapshot
freezing. The 317-file pure scope reaches all four per-file 100% metrics from 3,845 unit cases.
Twenty-nine owner cases bring the platform total to 2,436 across 175 files; five actual SQL owner
scenarios bring the reader suite to 48 cases. No dependency, schema, frontend version or backup
format changes. See [executed evidence](../plans/migration/evidence/07.1-notification-inbox-state.md).

## Notification platform integration in 07.1

Two classified verification additions bring the inventory to 2,007 entries, preserving every
existing classification. The named operation, existing hosted RPC policy and shared adapter
expose the verified personal reader. Both native transports retain explicit capability refusal.
No dependency, schema, frontend version or backup-format change is introduced. The unchanged
316-file pure scope passes all four per-file 100% metrics from 3,824 unit cases. The new adapter
suite adds 21 cases, bringing platform coverage to 2,407 cases across 174 files. Nine added SQL
boundaries and existing conformance/reader assertions pass 44 cases. See
[executed evidence](../plans/migration/evidence/07.1-notification-inbox-platform.md).

## Notification inbox reader in 07.1

Four classified additions bring the inventory to 2,005 entries: one pure contract module, its
unit suite, the SQL migration and its database suite. All prior classifications remain intact.
The pure scope grows to 316 files, each at 100% statements, branches, functions and lines from
3,824 unit cases. Shared 0187 reuses existing payload validators and adds authenticated bounded
history reads; generated local/hosted catalogs reflect the actual schemas. No dependency, UI
version or backup-format change is introduced. D1777 now checks exact recorded race outcomes,
with the original failure retained. All 167 SQL regression cases pass. See [executed evidence](../plans/migration/evidence/07.1-notification-inbox-read.md).

## Budget sharing controls and recovery in 07.1

Thirteen classified source/test additions bring the inventory to 2,001 entries. Six React
components and one request-lifetime hook expose the stable budget-sharing owners, current
member action policy and read-only recovery discovery. The existing pure member-state file
adds immutable presentation controls without replacing SQL authority; 315 pure files retain
per-file 100% across all four metrics. Eighteen new component cases bring the total to 162.
Eleven new platform discovery cases bring the total to 2,386. Twelve new browser/SQL journeys
and eighteen grid/toolbar journeys with original behavioral assertions pass. Typed English/Spanish catalogs and frontend
0.0.143 accompany unchanged database catalogs and backup content. See
[executed evidence](../plans/migration/evidence/07.1-budget-sharing-ui.md).

## Budget sharing composition in 07.1

Two effect modules compose captured per-budget owners and the lazy browser registry. Four
platform fixture/test files and one SQL test file bring the source inventory to 1,988 entries;
the pure scope remains 315 files. Twenty-eight new platform cases cover coordination and
actual browser Auth/Realtime lifetimes. Five new disposable SQL cases supplement the 59
unchanged member command cases. The broad gate passes 2,375 platform cases, 3,786 units,
144 components, seventeen static/build tasks and twenty mutation smoke cases. No frontend,
schema/catalog, backup-content or dependency version changes. See
[executed evidence](../plans/migration/evidence/07.1-budget-sharing-session.md).

## Recipient invitation UI in 07.1

Four mounted components isolate session scope, invitations, private blocks and shared recovery
feedback. Typed English/Spanish catalogs, retained Ionic actions/settings layout, scoped SASS
and service-worker navigation expose the existing platform contracts without new SQL or business
logic. Eight new inventory entries classify components, synthetic public-boundary fixtures and
component/browser tests. The per-file pure scope stays at 315 files. Nineteen new component cases
bring the total to 144; twelve Chromium/WebKit journeys use actual disposable SQL. Versions
are 0.0.142 / 0185 / 0186. See
[executed evidence](../plans/migration/evidence/07.1-invitation-recipient-ui.md).

## Actual personal sharing composition in 07.1

A platform effect coordinator owns recipient responses and private blocks within the actual
browser session. Five classified source/test additions cover fixed effect ports, durable
journals, concurrent observed reads, post-write access reconciliation and authority teardown.
Thirty-two new cases include actual Auth client and private-realtime composition; all 159
focused platform cases and 97 SQL cases pass after D1737-D1739 corrections. The broad gate
passes 2,347 platform cases, 3,786 units, 315 pure files at four-metric 100%, 125 components,
seventeen static/build tasks and twenty mutation smoke cases. No schema/catalog, backup,
dependency or frontend version changes. See
[executed evidence](../plans/migration/evidence/07.1-personal-sharing-session.md).

## Partial bulk response ownership in 07.1

One pure module validates immutable exact batch consent and produces ordered individual
outcomes. The existing personal response owner runs groups of two through its scalar path,
with active-batch deduplication, explicit unknown recovery and lifetime retirement. Thirty-four
new pure units, nineteen bulk integrations and actual SQL mixed outcomes verify partial
success without bulk blocking. The broad gate passes 2,315 platform cases, 3,786 units,
315 pure files at four-metric 100%, 125 components, seventeen static/build tasks and twenty
mutation smoke cases. D1735 corrects an omitted focused regression selector; original output
is retained. SQL schema/catalogs, backup format, dependencies and frontend version are
unchanged. See [executed evidence](../plans/migration/evidence/07.1-invitation-response-bulk.md).

## Scoped recipient response state in 07.1

A pure exact-match removal helper joins the per-file coverage inventory. A personal effect
owner composes the existing pending reader, durable response journal and mutation pipeline,
with captured ports, explicit recovery and current-authority reconciliation. Eleven new pure
units and 56 state integrations cover exact optimism, uncertain and known outcomes, current
revision floors, retirement, reentrant observers and cleanup. Actual SQL replaces the owner
between lost replies and retries. The broad gate passes 2,296 platform cases, 3,752 units,
314 pure files at four-metric 100%, 125 components, seventeen static/build tasks and twenty
mutation smoke cases. No SQL, catalog, backup format, dependency or frontend version changes.
See [executed evidence](../plans/migration/evidence/07.1-invitation-response-state.md).

## Recipient response transport and durable intent in 07.1

The existing operation enum, DataAdapter and hosted map now carry exact authenticated
response receipts; both native paths refuse before credentials or IPC. A personal durable
journal retains minimal consent with isolated namespaces, exact request identity and
preserved corrupt bytes. Specific acceptance/private-decline fixtures, 45 focused adapter/
journal cases and real SQL lost-reply recovery verify the boundary. The broad gate passes
2,240 platform cases, 3,741 units, 313 pure files at four-metric 100%, 125 components,
seventeen static/build tasks and twenty mutation smoke cases. D1733-D1734 retain and resolve
typed test setup failures. SQL/catalogs, portable content, dependencies and frontend version
stay unchanged. Scoped writes and UI remain next. See
[executed evidence](../plans/migration/evidence/07.1-invitation-response-platform.md).

## Recipient response transaction dependency in 07.1

Strict core response intent and personal receipt matching accompany shared 0185 history
checks and hosted 0186 recipient transactions. The existing private block insertion and
pending-delivery suppression effect has one helper, with public mutation/replay semantics
preserved. Both routine inventories, source classification and actual generated hosted
catalog are updated. 584 SQL cases, 2,195 platform cases, 3,741 units, 313 pure files
at four-metric 100%, 125 components, seventeen static/build tasks and twenty mutation
smoke cases pass. Portable columns/profile/content, dependencies and frontend version stay
unchanged. Recipient transport/state and retained UI remain required. See
[executed evidence](../plans/migration/evidence/07.1-invitation-response.md).

## Phase 07.1 binding transport and scoped ownership

The existing operation mapping, DataAdapter, native refusals, journal module and common
invitation write owner now include binding. Core write unions, matching and overlap remain
measured; binding creates no optimistic identity. One classified adapter test addition
brings the inventory to **1,950 files**, with **312 pure files** at per-file four-metric
100% across **3,689 units**. Focused platform passes **144 cases**, full platform **2,195
cases/164 files**, and SQL **219 cases/four files** including actual lost-reply/session/
owner/re-invitation reconciliation. Seventeen static/build tasks, 125 components and twenty
mutation smoke cases pass. No migration, catalog, dependency, portable content or UI
version change occurs. Actual invalidation/lifetime wiring and retained UI remain pending.
See [executed evidence](../plans/migration/evidence/07.1-invitation-bind-platform.md).

## Phase 07.1 explicit invitation recipient binding

One measured core module owns the strict minimal binding command, historical receipt
and exact actor/intent/version match. Hosted 0184 adds the transactional command and its
explicit access-matrix entry. Actual raw catalogs are regenerated; only the hosted
catalog changes. Four classified additions bring the inventory to **1,949 files**,
including **312 pure files** at per-file four-metric 100% across **3,682 units**.
**421 SQL cases/ten files**, 2,136 platform cases, 125 components, seventeen static/build
tasks and twenty mutation smoke cases pass. D1728-D1732 preserve and correct the notice
envelope assertion a race fixture that attempted protected co-owner demotion, and the missing reviewed routine inventory entry.
No table shape, portable profile/content, dependency or frontend version changes occur.
Binding transport/state and retained UI remain required. See
[executed evidence](../plans/migration/evidence/07.1-invitation-bind.md).

## Phase 07.1 scoped issuance and pending-role state

The core write-state module owns strict command/receipt unions, exact matching,
unresolved-target overlap and immutable exact role optimism. The scoped platform owner
composes the existing sharing reader, common mutation pipeline and separate journals;
it captures lifetime/context/ports and reconciles from fresh reads after old work drains.
Five classified additions bring the inventory to **1,945 files**, including **311 pure
files** at per-file four-metric 100% across **3,647 units**. **2,136 platform cases**,
**144 SQL cases/three files**, 125 components, seventeen static/build tasks and twenty
mutation smoke cases pass. D1727 corrects only a structured-error assertion; original
failure evidence remains. No migration, catalog, portable format/profile, dependency or
frontend version changes occur. Actual invalidation/lifetime wiring and retained UI
remain required. See [executed evidence](../plans/migration/evidence/07.1-invitation-write-state.md).

## Phase 07.1 issuance and pending-role platform boundary

Both commands use existing operation routing, strict core receipt matching and shared
DataAdapter uncertainty handling. Native paths refuse before credentials or IPC. One
browser-storage module exports separate issuance and role journals using measured core
schemas and scope policy. Five classified effect/test/fixture additions bring the
inventory to **1,940 files**, with **310 pure files** at per-file four-metric 100%
across **3,632 units**. **144 SQL cases/three files**, **2,076 platform cases**, 125
components, seventeen static/build tasks and twenty traced mutation smoke cases pass.
D1726 preserves the first smoke interruption and closes after authorized Docker
capacity recovery with unchanged assertions. No dependency, migration, catalog,
backup format/profile or frontend version changes occur. Scoped ownership and retained
UI remain required. See [executed evidence](../plans/migration/evidence/07.1-invitation-write-platform.md).

## Phase 07.1 named invitation issuance

Shared 0182 distinguishes named and join-link storage, adds pending identity/email
uniqueness and serializes indexed email lookup with public identity writes. Hosted
0183 serializes Auth email changes, updates null-expiry read/unblock eligibility,
binds the complete recovery schema and adds strict current-owner issuance. Both actual
catalogs are regenerated. Five classified additions bring the inventory to **1,935
files**, with **310 pure files** at per-file four-metric 100% across **3,632 units**.
**474 SQL cases/sixteen files**, 2,020 platform cases, 125 components, seventeen
static/build tasks and twenty mutation smoke cases pass. Excluded invitation columns
change without changing portable row serializers or backup content version 3.
Frontend version stays 0.0.141; no UI or dependency change occurs. See
[executed evidence](../plans/migration/evidence/07.1-invitation-issue.md).

## Phase 07.1 pending invitation role intent

Strict core role commands and receipts bind actor, request, budget, invitation,
requested view/edit/owner role and the exact next version. Hosted migration 0181
owns authorization, current pending state, audit, notice metadata, private delivery
suppression, cursor invalidation and exact receipt in one identity-serialized transaction.
The four classified additions bring the inventory to **1,930 files** with **309 pure
files** at per-file four-metric 100% across **3,583 units**. **266 SQL cases/seven files**,
2,020 platform cases, 125 components, seventeen static/build tasks and twenty mutation
smoke cases pass. Actual local/hosted catalogs are regenerated; only the hosted function
catalog changes. No table/portable format, dependency or frontend version changes.
See [executed evidence](../plans/migration/evidence/07.1-invitation-role.md).

## Phase 07.1 scoped private-block state

`invitation-blocks-session.ts` owns private reads and monotonic personal revision;
`invitation-block-mutation-session.ts` composes durable commands, shared mutation
pipeline and fresh authorized readback. Pure `invitation-block-state.ts` limits
optimism to exact removal identities/versions. Six classified additions bring the
inventory to **1,926 files**, with **308 pure files** at per-file four-metric 100%
across **3,545 units**. **2,020 platform cases**, **64 SQL cases**, 125 components,
seventeen static/build tasks and twenty mutation smoke cases pass. Shared test
fixtures retain precise command discriminators through their specific schemas.
SQL, dependencies, backup content and frontend versions remain unchanged. See
[executed evidence](../plans/migration/evidence/07.1-invitation-block-state.md).

## Phase 07.1 private-block platform boundary

Existing operation, adapter and hosted routing modules now bind strict private
block reads and exact add/remove replies. Deferred local/native paths refuse before
admission or credentials. The browser journal persists minimal personal intent;
five new effect/test/fixture entries bring source classification to **1,920 files**.
All **307 pure files** reach per-file four-metric 100% across **3,538 units**.
**1,962 platform cases**, **64 SQL cases**, 125 components, seventeen static/build
tasks and twenty mutation smoke cases pass. No SQL/catalog, dependency, backup
content or frontend version changes occur. Scoped personal ownership and UI remain
next. See [executed evidence](../plans/migration/evidence/07.1-invitation-block-platform.md).

## Phase 07.1 private invitation blocking

`invitation-blocks.ts` owns strict personal projections, command/receipt matching
and immutable snapshots. Shared 0179 owns closed live identity relationships;
hosted 0180 owns current authorization, transactional add/remove, notice recovery,
personal invalidation and historical receipts. Exact catalogs, privilege matrices,
portable exclusion and complete schema guards include every new resource/column.
Five additions bring the inventory to **1,915 files**, including **307 pure files**
at per-file four-metric 100% across **3,538 units**. **285 SQL cases**, **1,902
platform cases**, 125 components, seventeen static/build tasks and twenty mutation
smoke cases pass. Dependencies, frontend and backup content versions are unchanged.
Platform ownership, issuer/response integration and UI remain pending. See
[executed evidence](../plans/migration/evidence/07.1-invitation-blocks.md).

## Phase 07.1 scoped sharing and cancellation state

`budget-sharing-invitations-session.ts` owns bounded budget-scoped reads and
monotonic revision. `budget-invitation-cancel-session.ts` composes the existing
pipeline, strict journal and authorized reader for durable recovery. Pure
`budget-invitation-cancel-state.ts` owns detached optimistic pending-row filtering.
Two new platform suites and expanded pure/SQL adapter tests cover lifecycle and
independent committed readback. Five additions bring the inventory to **1,910 files**,
including **306 pure files** at per-file four-metric 100% across **3,495 units**.
**1,902 platform cases**, **82 SQL cases**, 125 components, seventeen static/build
tasks and twenty mutation smoke cases pass. UI, SQL catalogs, dependencies, backup
content and frontend versions stay unchanged. See
[executed evidence](../plans/migration/evidence/07.1-invitation-state.md).

## Phase 07.1 invitation transport and cancellation journal

The existing operation enum, DataAdapter, hosted policy and native refusal paths
now include the sharing-list read and exact cancellation mutation. Five classified
platform additions cover scoped durable storage and its fixtures/integrations.
The inventory has **1,905 files**, including **305 pure files** at per-file
four-metric 100% across **3,488 units**. **1,838 integrations**, **82 SQL cases**,
seventeen static/build tasks, 125 components and twenty mutation smoke cases pass.
SQL catalogs, backup content and frontend versions remain unchanged. See
[executed evidence](../plans/migration/evidence/07.1-invitation-platform.md).

## Phase 07.1 budget pending sharing list

`budget-sharing-invitations.ts` owns strict budget-scoped pending metadata,
visibility, actor binding and immutable snapshots. Hosted 0178 adds the stable
authorized list. Both exact privilege inventories and the hosted raw catalog gain
that routine. The source inventory contains **1,900 files**, including **305 pure
files** at per-file four-metric 100% across **3,488 units**. **171 SQL cases**,
seventeen static/build tasks, 125 components and twenty mutation smoke cases pass.
No portable column, backup format, dependency or mounted UI changes. See
[executed evidence](../plans/migration/evidence/07.1-sharing-invitations.md).

## Phase 07.1 pending invitation cancellation

`budget-invitation-cancel.ts` owns strict versioned commands and exact historical
acknowledgements. Hosted migration 0177 owns current authorization, cancellation,
notice retirement, audit, invalidation and durable receipts. The inventory has
**1,896 files**, including **304 pure files** at per-file four-metric 100% across
**3,451 units**. **195 SQL cases**, seventeen static/build tasks, 125 components
and twenty mutation smoke cases pass. Both raw catalogs were reproduced; only the
hosted catalog gains a routine. Public row shapes, backup format and frontend
version remain unchanged. See [executed evidence](../plans/migration/evidence/07.1-invitation-cancel.md).

## Phase 07.1 scoped invitation platform state

The operation enum, hosted mapping and DataAdapter use strict recipient binding;
both native paths refuse before credentials/IPC. The new effect owner captures
personal lifetime and monotonic revision, with four classified platform additions.
Both sharing readers also reject a revision raised during result publication.
The inventory contains **1,892 files**, including **303 pure files** at unit-only
per-file four-metric 100% across **3,420 units**. **1,795 integrations**, **63 SQL
cases**, seventeen static/build tasks, 125 components and twenty mutation smoke
cases pass. SQL, backup content and frontend versions are unchanged. See
[executed evidence](../plans/migration/evidence/07.1-invitations-owner.md).

## Phase 07.1 recipient invitation read

`budget-invitations.ts` owns strict recipient metadata, actor binding and immutable
snapshots. Shared 0175 adds explicit nullable recipient fields; hosted 0176 adds the
hardened read and updates the exact excluded-column recovery guard. The inventory
contains **1,888 files**, including **303 pure files** at unit-only per-file
four-metric 100% across **3,420 units**. **125 SQL cases**, seventeen static/build
tasks, 125 components and twenty mutation smoke cases pass. No new dependency,
transport, exported backup field or mounted UI is added. See [executed evidence](../plans/migration/evidence/07.1-invitations-read.md).

## Phase 07.1 durable member state

`budget-member-state.ts` owns strict subject identity and immutable optimistic
presentation. The scoped mutation owner orchestrates journal, shared pipeline,
current parent/roster reads and cleanup. The reader enforces monotonic minimum
revision before publication. The inventory contains **1,883 files** and **302 pure
files** at unit-only per-file four-metric 100% across **3,393 units**. **1,753 platform
integrations**, **91 selected SQL cases**, seventeen static/build tasks, 125
components and twenty mutation smoke cases pass. No dependency, transport, SQL,
backup format or mounted UI is added. See [executed evidence](../plans/migration/evidence/07.1-member-state.md).

## Phase 07.1 member transport and recovery journal

The existing data boundary gains one named hosted command, strict receipt binding
and early refusal for deferred native dispatch. The browser journal is a scoped
storage effect using covered command and hosted-origin contracts. Hosted 0174
extends the stable read with the existing budget revision. The inventory contains
**1,878 files**, including **301 pure files** at unit-only per-file four-metric 100%
across **3,388 unit cases**. **1,731 platform integrations**, **115 SQL cases**,
seventeen static/build tasks, 125 components and twenty mutation smoke cases pass.
No dependency, transport, table, backup format or UI is added. Mutation state
ownership remains next; see [executed evidence](../plans/migration/evidence/07.1-member-client-boundary.md).

## Phase 07.1 member command dependency

`budget-member-mutations.ts` owns strict inferred command/receipt schemas and
exact historical acknowledgement binding. Hosted 0173 owns current transactional
authority, existing locks, audit and invalidation. The inventory contains **1,874
files**, including **301 pure files** at unit-only per-file 100% statements/branches/
functions/lines, verified by **3,387 units**. **112 real SQL cases**, seventeen broad
static/build tasks, 125 components and twenty mutation smoke cases pass. No new
dependency, table, transport, backup format or UI. Durable client ownership remains
next; see [executed evidence](../plans/migration/evidence/07.1-member-commands.md).

## Phase 07.1 scoped member read

`budget-members-session.ts` is an effect owner using existing adapter leases,
read admission and interruption. The named operation and hosted RPC policy remain
pure; their complete coverage is rerun with all **300 pure files** at unit-only
per-file 100% statements/branches/functions/lines across **3,373 unit cases**.
The inventory now contains **1,870 files**, adding one owner, one synthetic fixture
and two integration suites. **1,707 platform integration cases**, **80 real SQL
cases**, complete static/build checks and mutation smoke pass. No dependency,
transport, schema, backup format or UI change. See
[executed evidence](../plans/migration/evidence/07.1-members-owner.md).

## Phase 07.1 accepted-member read dependency

`packages/core/src/budget-members.ts` owns strict inferred request/member/result
schemas, authenticated actor/budget binding and detached immutable snapshots.
Hosted migration 0172 owns the stable authorization/visibility read and explicit
grants. The executable inventory contains **1,866 files** and **300 pure files**
at unit-only per-file 100% statements/branches/functions/lines, verified by **3,373
unit cases**. Real SQL checks cover the new boundary and complete catalogs/policies.
No new dependency, table, backup format, UI or platform transport is introduced.
Scoped platform ownership now has separate verified evidence above. See
[executed evidence](../plans/migration/evidence/07.1-members-read.md).

## Phase 06.5 balance receipt dependency

The shared account mutation entry is a pure schema reused by the financial
receipt families. Shared 0169 owns locked pre-write capture without a new read,
table or dependency. All 297 pure files retain four-metric 100% coverage; the
source inventory has 1,835 entries. The committed-feedback owner and mounted
notification remain next. See [executed evidence](../plans/migration/evidence/06.5-balance-receipts.md).

## Phase 06.5 mounted Home ownership

`home-navigation.ts` is a pure schema/route boundary with unit-only per-file 100%
coverage. BrowserSession composes the existing Home effect owner; `ReadyHome`,
`HomeCard` and `BudgetClickSettingsModal` retain presentation and lifecycle effects.
The locale session owns persistence; the inferred destination type and device
capture schema stay in core. Hosted 0168 owns export/adoption SQL and adds no table
or dependency. Source inventory: 1,834 entries, including 297 fully covered pure
files. Component, SQL, browser, visual and mutation evidence is in
[the Home increment](../plans/migration/evidence/06.5-home-ui.md). Balance notifications
and remaining personal settings continue in this phase.

## Durable grouped planning ownership in 06.4

Inventory contains **1,817 handwritten files**, including **295 pure files** at
per-file 100% statements/branches/functions/lines from **3,283 unit cases**. Existing
occurrence state and presentation own grouped drafts; platform orchestration owns
strict dispatch, durable originals, receipt correlation and exact recovery. Four
test/fixture files cover pure reconciliation, adapter boundaries and owner lifetime.
The existing real SQL adapter test now covers a committed lost reply, a subsequent
edit and recreated-owner replay with independent financial readback. No dependency,
table, journal version or mounted control is added. See
[executed evidence](../plans/migration/evidence/06.4-occurrence-batch-ownership.md).

## Atomic grouped planning writes in 06.4

Inventory contains **1,813 handwritten files**, including the same **295 pure
files** verified at per-file 100% across four metrics in the preceding intent
increment. Exact source hashes establish that carried coverage remains applicable.
Shared SQL migration 0166 and both generated catalogs add strict batch validation,
a private grouped mutation engine and the public batch command. Planner tests share
the original seed unchanged; batch fixtures add distinct synthetic archived data.
See [executed evidence](../plans/migration/evidence/06.4-occurrence-batch-sql.md).

## Shared grouped original preservation in 06.4

Inventory contains **1,810 handwritten files**, including **295 pure files**, all
with 100% statements, branches, functions and lines from units. The new internal
`occurrence-group-original.ts` owns complete original membership and preserved-row
comparison for both Planner moves and batch planning edits. Batch intent reuses
that owner and existing override comparison; no library or UI dependency changes.
See [executed evidence](../plans/migration/evidence/06.4-occurrence-batch-intent.md).

## Grouped occurrence contract in 06.4

Inventory is **1,807 handwritten files**, including **293 pure files** with all
four per-file unit-coverage metrics at 100%. Core reuses the existing occurrence
patch primitives for a strict four-field batch command and committed receipt
correlation. No dependency, runtime, adapter or UI owner changes in this increment.
Original-row intent, SQL and durable ownership remain pending. See
[executed evidence](../plans/migration/evidence/06.4-occurrence-batch-contract.md).

## Mounted disposal and retained recovery in 06.4

Inventory is **1,804 handwritten files**, including **292 pure files** with all
four per-file coverage metrics at 100%. Shared migration 0165 supplies the same
private blocker policy to the owner review and disposal transaction. Both generated
catalogs and access/resource/source inventories match. Existing mutation ownership,
backup download holds and archive/recovery workers serve the new bilingual screens.
All 3,172 units, 1,576 platform integrations, 127 SQL cases, 52 distinct browser
cases, 89 components and the mandatory mutation smoke gate pass across documented
runs. See [executed evidence](../plans/migration/evidence/06.4-budget-disposal-ui.md).

## Reviewed populated-budget disposal in 06.4

Inventory is **1,800 handwritten files**, including **292 pure files** with all
four per-file coverage metrics at 100%. Shared migration 0163 extends existing
budget mutation/validation, adds three private disposal helpers and reuses the
durable image cleanup queue. Hosted 0164 specializes backup publication settlement.
Generated catalogs and access/resource/source inventories match. All **3,172 units**,
**1,573 platform integrations**, **200 distinct SQL cases/nine files**, **89 components**,
static/build and mutation smoke checks pass across the recorded runs. No duplicate
frontend mutation owner or business implementation is introduced. See
[executed evidence](../plans/migration/evidence/06.4-budget-disposal-write.md).

## Independent-resource disposal review in 06.4

Inventory is **1,797 handwritten files**, including **292 pure files** with all
four per-file coverage metrics at 100%. Shared migration 0162 adds a private stable
resource fingerprint and extends the owner-only review response. Generated catalogs,
access/resource inventories and source classification match. All **3,171 units**,
**1,573 platform integrations**, **56 SQL cases**, **89 components**, static/build
and mutation smoke checks pass. This is a reviewed-state dependency; public populated
disposal and mounted recovery are still pending. See
[executed evidence](../plans/migration/evidence/06.4-budget-disposal-review.md).

## Retained-budget recovery authority and discovery in 06.4

Inventory is **1,794 handwritten files**, including **292 pure files** with all
four per-file coverage metrics at 100%. Shared/hosted migrations 0160/0161 add one
private operational disposal identity, three private authority routines and one
hosted discovery read, and update the existing backup read/download authority.
All **3,170 units**, **1,573 platform integrations**, **112 distinct SQL cases/eight
files**, **89 components**, **seventeen static/build tasks** and **twenty mutation
smoke cases** pass across the documented runs. D1594/D1595 preserve fixture and
catalog-count corrections. Portable inventory classifies 105 tables; content version
3 and frontend 0.0.134 are unchanged. See
[executed evidence](../plans/migration/evidence/06.4-retained-budget-recovery.md).
Populated disposal and mounted recovery remain the next dependency.

## Authorized whole-budget deletion review in 06.4

Inventory is **1,788 handwritten files**, including **291 pure files** with
per-file statements/branches/functions/lines at 100%. The new pure review contract,
shared adapter operation, stable shared SQL read, generated raw types and three
new test files preserve current authority, exact scope, resource counts and cleanup.
All **3,148 units**, **1,562 platform integrations**, **65 SQL cases/five files**,
**89 components**, **seventeen static/build tasks** and **twenty mutation smoke
cases** pass. D1592/D1593 preserve verification ordering/classification corrections.
No UI, dependency or backup format changes. Shared migration is 0159; hosted remains
0155 and frontend 0.0.134. Full populated disposal is still pending; see
[executed evidence](../plans/migration/evidence/06.4-budget-deletion-read.md).

## Independent concurrent flow assertions in 06.4

Inventory is **1,783 handwritten files**. One new SQL test file verifies eight
Read Committed/Repeatable Read cases for independent updates and reviewed deletion.
Eight final static/build dependency tasks pass. Production implementation, all
290 pure-source hashes and all 64 artifact hashes match the preceding verified
read dependency; its runtime gates are carried forward, not rerun or newly claimed.
D1588–D1590 preserve corrected test and verification findings. See
[executed evidence](../plans/migration/evidence/06.4-flow-independent-writes.md).
Continue complete populated-budget disposal and remaining 06.4 work.

## Narrow flow-reference reads in 06.4

Inventory is **1,782 handwritten files**. One new pure module and two test files
add strict base-account/category selection over the existing complete authorized
read. All **290 pure files** meet per-file four-metric 100% across **3,131 units**.
All **1,551 platform integrations**, **39 SQL cases**, **89 components** and
**twenty smoke cases** pass. No new RPC, dependency, migration, storage field,
backup format or mounted UI change is added. See [contract](budget-contents.md#flows-selected-by-base-account-or-category)
and [executed evidence](../plans/migration/evidence/06.4-flow-reference-read.md).
D1586 corrects the bulk audit's populated-deletion overstatement; complete disposal
remains an implementation dependency. Continuous website/PWA work continues.

## Durable account-reference replacement in 06.4

Inventory is **1,779 handwritten files**. Four new test/fixture files verify the
shared owner, adapter and actual financial presentation. No new production module
is required; strict dispatch and original ownership extend existing boundaries.
All **289 pure files** meet per-file four-metric 100% across **3,115 units**.
All **1,538 platform integrations**, **60 actual SQL cases**, **89 components** and
**twenty smoke cases** pass. No dependency, migration, stored field, backup format
or mounted UI change is added. See [contract](flow-account-replacement.md) and
[executed evidence](../plans/migration/evidence/06.4-flow-account-replacement-owner.md).
Continue exact retained bulk mappings and the remaining 06.4 requirements.

## Original account-reference replacement in 06.4

Inventory is **1,775 handwritten files**. Two new pure modules own original-intent
preparation and extracted shared posting rules; the latter is also used by combined
Save. Two new test/fixture files remain non-production. All **289 pure files** meet
per-file four-metric 100% across **3,109 units**. All **1,504 platform integrations**,
**94 actual SQL cases**, **89 components** and **twenty smoke cases** pass.
No dependency, migration, stored field, backup format or mounted UI change is added.
See [contract](flow-account-replacement.md) and
[executed evidence](../plans/migration/evidence/06.4-flow-account-replacement-intent.md).
Continue adapter dispatch and scoped durable ownership.

## Atomic account-reference replacement in 06.4

Inventory is **1,771 handwritten files**. One new pure module owns strict wire
contracts; one shared migration owns authoritative financial effects; four new
test/fixture files remain non-production. All **287 pure TypeScript files** meet
per-file four-metric 100% across **3,052 units**. All **358 distinct SQL cases**,
**1,504 platform integrations**, **89 components** and **twenty smoke cases** pass.
Existing posting/balance helpers are reused. No dependency, stored field, backup
format or mounted UI change is added. Versions are **0.0.134 / 0158 / 0155**.
See [contract](flow-account-replacement.md) and
[executed evidence](../plans/migration/evidence/06.4-flow-account-replacement-sql.md).
Continue complete original intent and scoped client ownership.

## Durable bulk category replacement in 06.4

Inventory is **1,765 handwritten files**. Four new test/fixture files are
non-production; the existing **286 pure TypeScript files** retain per-file
four-metric 100% across **3,027 unit cases**. Existing adapter, journal and complete
budget owners provide dispatch, exact uncertain recovery and committed reload.
All **1,504 platform integrations**, **54 database cases**, **89 components** and
**twenty smoke cases** pass. No dependency, migration, backup format or mounted UI
change is added. Frontend/shared/hosted versions remain **0.0.134 / 0157 / 0155**.
See [contract](flow-category-replacement.md) and
[executed evidence](../plans/migration/evidence/06.4-flow-category-replacement-owner.md).
Continue A094 account references and remaining bulk/manual acceptance mappings.

## Bounded CSV source in 06.4

Inventory is **1,715 handwritten files**, with **281 pure TypeScript files** at
per-file four-metric 100% across **2,912 units**. The existing CSV serializer
rejects malformed Unicode; one new platform effect owns sequential UTF-8 loans,
cancellation and cleanup. Two new test/fixture files remain non-production.
There are no new dependencies or migrations; the license inventory remains
**1,393 versions**. All **1,402 platform integrations**, **78 components** and
**42 final native delivery cases** pass. The initial WebKit cleanup failure
repeats D1194 and remains documented despite passing unchanged replays. See the
[contract](report-table.md) and
[executed evidence](../plans/migration/evidence/06.4-report-csv.md).
Continue the production report Worker and mounted Planner/History exports.

Twenty mutation/recovery smoke cases also pass. Independent standard-library
CSV parsing verifies every one of 4,100 records in 1,623,013 bytes. All 63
production artifacts remain byte-identical; frontend version stays 0.0.131.

## Protected workbook writer in 06.4

Inventory is **1,712 handwritten files**, with **281 pure TypeScript files** at
per-file four-metric 100% across **2,911 units**. One new pure module prepares
workbook text, precision, format bounds and layout. One platform effect owns the
in-memory library, cancellation and cleared sequential plaintext loans. Four
new test/fixture files remain non-production. Retained ExcelJS **4.4.0** gains
reviewed UUID **11.1.1** and unzipper **0.12.5** resolutions; the declared license
inventory covers **1,393 versions** and the eight baseline audit findings remain
unchanged. The published browser bundle has a separate open concern under D1531.

All **1,384 platform integrations**, **78 components**, **38 final native browser
cases** and **twenty smoke cases** pass. Independent ZIP/XML parsing verifies
4,099 records. D1530/D1532/D1533/D1534/D1536 close; D1535 is consolidated into
existing D1194. The initial native cleanup failure remains documented despite
passing replays. No mounted UI or database migration changes; all 63 production
build artifacts remain identical. See the [contract](report-workbook.md) and
[executed evidence](../plans/migration/evidence/06.4-report-workbook.md).
Continue bounded CSV encoding and mounted Planner/History protected exports.

## Single-use report delivery in 06.4

Inventory is **1,706 handwritten files**, with **280 pure TypeScript files** at
per-file four-metric 100% across **2,885 units**. The shared delivery protocol
admits only fixed backup/report profiles; the existing service captures the
profile before asynchronous client lookup. One new bounded synthetic fixture
covers saved report recovery and remains non-production. All **1,377 platform
integrations**, **78 components**, **34 Chromium/WebKit download cases** and
**twenty mutation/recovery smoke cases** pass. Frontend advances to **0.0.131**;
no dependency or database migration changes. D1529 closes a fixture correction,
and D1528 remains a separate mutable-input candidate. See the
[contract](report-archive.md) and
[executed evidence](../plans/migration/evidence/06.4-report-delivery.md).
Continue retained XLSX generation and mounted Planner/History exports.

## Protected report packaging in 06.4

Inventory is **1,705 handwritten files**, with **280 pure TypeScript files** at
per-file four-metric 100% across **2,884 unit cases**. Four new platform effects
own bounded I/O, ZIP assembly, strict readback and the native report job. A new
integration suite and actual-storage fixture are non-production. Core report
metadata adds early title bounds and an exact ephemeral readback receipt.
Streaming encryption adds complete plaintext/ciphertext hashes and hash-state
cleanup. Explicit `@noble/hashes` 2.4.0 reuses the existing locked version with
no new package versions; the 1,325-entry license inventory and eight existing
audit findings are unchanged.

All **1,371 platform integrations**, **78 components** and **24 Chromium/WebKit
cases** pass. Independent ZIP/age recovery uses the copied protected identity
and passphrase, with exact full-document hashes. D1524 through D1527 close.
See the [contract](report-archive.md) and
[executed evidence](../plans/migration/evidence/06.4-report-package.md).
The report download profile and mounted exports remain pending. No database
migration or shipped UI change is added.

## Protected report archive profile in 06.4

Inventory is **1,699 handwritten files**, with **280 pure TypeScript files** at
per-file four-metric 100% across **2,882 unit cases**. The shared stored-ZIP codec
owns canonical binary records; existing backup wrappers retain their original
names and size bounds. Separate pure report modules own canonical encrypted
metadata and the strict three-entry layout. The new test and independent writer
record fixture are non-production. See the [contract](report-archive.md) and
[executed evidence](../plans/migration/evidence/06.4-report-archive.md).
No dependency, mounted download or database migration is added. Platform staging,
full content verification and protected report delivery remain next.

## Streaming report encryption in 06.4

Inventory is **1,694 handwritten files**, with **277 pure TypeScript files** at
per-file four-metric 100% across **2,849 unit cases**. Shared pure age framing owns
safe stream counts, canonical header checks and bounded plaintext capture. The
existing portable-backup cipher keeps its original part restriction. A platform
effect owns streaming encryption, provisional bounded writes, cancellation,
idle-progress deadlines and buffer lifetimes. The new browser fixture runs only
in disposable test Workers. All **1,354 platform integrations**, **78 components**
and **four Chromium/WebKit Worker cases** pass. Independent command-line decryption
recovers all 16,777,217 bytes exactly. See the
[contract](report-encryption.md) and
[executed evidence](../plans/migration/evidence/06.4-report-encryption.md).
No mounted report, archive profile or dependency installation is claimed.

## Reporting table preparation in 06.4

Inventory is **1,689 handwritten files**, with **276 pure TypeScript files** at
per-file four-metric 100% across **2,833 unit cases**. Four pure modules own the
strict table contract, Planner and History preparation, and CSV record encoding.
They reuse shared money, dates, recorded snapshots, layout identities and complete
Planner calculations. The [report table contract](report-table.md) documents
missing versus zero cells, section totals, CSV prefixes and precision limits.
No library, SQL migration, mounted control or file-delivery path is added. All
78 components and twenty mutation/recovery smoke cases pass. See
[executed evidence](../plans/migration/evidence/06.4-report-table.md) for failures,
independent parsing, exact coverage and the encrypted-delivery continuation.

## Mounted cashflow diagram in 06.4

Inventory is **1,684 handwritten files**, with **272 pure TypeScript files** at
per-file four-metric 100% across **2,780 unit cases**. Pure Sankey selection and
dimension controls own downstream membership and strict saved spacing. Mounted
components own measurement, interaction, settings and cleanup; the cashflow legend
shares original identities, responsive ancestry and committed status markers.
The shared route contract admits the new implemented page online and offline.
No dependency, SQL migration or financial mutation owner is added. All 78 components,
twenty distinct Sankey cases across the recorded browser runs and fourteen cashflow
regressions and twenty mutation/recovery smoke cases pass. Seventy-two
reference/current views match 12,600 comparisons.
D1518 preserves a separately reproduced existing WebKit update-dismissal failure;
the broad PWA run is not fully passing. See [mounted Sankey evidence](../plans/migration/evidence/06.4-report-sankey-ui.md)
for exact runs, failures, bindings and encrypted-export continuation.

## Sankey drawing preparation in 06.4

Inventory is **1,677 handwritten files**, with **270 pure TypeScript files** at
per-file four-metric 100% across **2,767 unit cases**. Two pure Sankey drawing
owners and shared RGB shading preserve immutable financial references, retained
layout/colors and exact localized labels. D3 receives copied floating drawing
state. Hidden account junctions carry no labels or editable authority. The
runtime pins `d3-sankey` 0.12.3 and its types pin 0.12.5; the license inventory
covers 1,325 exact versions. Before/after audits retain the same eight existing
advisories (D613). All 71 components, twelve category/cashflow browser cases and
twenty mutation/recovery smoke cases pass. See [Sankey drawing evidence](../plans/migration/evidence/06.4-report-sankey-drawing.md)
for reference comparisons, failure history and pending mounted UI.

## Sankey graph preparation in 06.4

Inventory is **1,672 handwritten files**, with **267 pure TypeScript files** at
per-file four-metric 100% across **2,752 unit cases**. One pure graph owner reuses
cashflow membership, existing strict preferences and shared frozen grouping.
Invisible account junctions retain independent branch amounts and carry no
editable entity. Original event paths govern links and the projected legend;
layout coordinates cannot replace exact financial values. The dependency adds
no mounted UI, transport, persistence, migration or package dependency. All **71
components**, **twelve category/cashflow browser regressions** and **twenty smoke
cases** pass. See [Sankey graph evidence](../plans/migration/evidence/06.4-report-sankey.md)
for 512 visibility/detail combinations, frozen History identity, retained findings
and the pending drawing dependency.

## Mounted cashflow bars in 06.4

Inventory is **1,670 handwritten files**, with **266 pure TypeScript files** at
per-file four-metric 100% across **2,731 unit cases**. Shared pure owners provide
frozen report grouping, exact/compact amount labels and bar shapes; cashflow owns
its retained drawing geometry. Mounted components own measurement, cleanup,
keyboard/touch actions and responsive details. Report resolution actions now
have distinct lifetimes with guarded dismissal and payment handoff. Existing
platform mutation, report preferences and layout contracts remain authoritative.
No dependency, lockfile or SQL migration changes. All **71 components**, **62
distinct report/offline browser cases across the recorded runs** and **twenty
smoke cases** have passing evidence. See
[mounted cashflow evidence](../plans/migration/evidence/06.4-report-cashflow-ui.md)
for the failed controls, corrected runs and matched visual evidence.

## Cashflow drawing preparation in 06.4

Inventory is **1,660 handwritten files**, with **262 pure TypeScript files** at
per-file four-metric 100% across **2,723 unit cases**. New pure owners provide
cashflow stacks and shared visual caps/weights; unresolved bars consume the same
cap owner without a visual change. Aggregate blocks carry no constituent event.
All 63 components, twelve unresolved browser regressions and twenty smoke cases
pass. The extracted reference comparison covers 42 scenarios. No new dependency,
financial calculation, migration or mounted cashflow UI is introduced. See
[cashflow drawing evidence](../plans/migration/evidence/06.4-report-cashflow-drawing.md).

## Cashflow report preparation in 06.4

Inventory is **1,656 handwritten files**, with **260 pure TypeScript files** at
per-file four-metric 100% across **2,714 unit cases**. One pure composition owner
uses existing period totals/navigation and retains original immutable financial
rows, scoped account visibility and date-based bins. It adds no alternate money
calculation, dependency, SQL migration or mounted UI. See
[cashflow preparation evidence](../plans/migration/evidence/06.4-report-cashflow.md)
for regression coverage, reference findings and the next drawing dependency.

## Mounted unresolved reports in 06.4

Inventory is **1,654 handwritten files**, with **259 pure TypeScript files** at
per-file four-metric 100% across **2,695 units**. Two pure drawing modules own
normalized geometry/labels and measured tooltip placement; mounted components
own observers, pointer/keyboard input and account details. Existing report data,
settings, layout, zoom and committed editors remain authoritative. No dependency,
lockfile, financial persistence or SQL migration changes. All **63 components**,
**48 distinct applicable browser cases across recorded runs**, twenty smoke cases,
twenty-four matched chart pairs and both-engine native touch checks pass. See
[mounted unresolved evidence](../plans/migration/evidence/06.4-report-unresolved-ui.md)
for failure history, source bindings and measured-axis adaptations.

## Unresolved report preparation in 06.4

Inventory is **1,645 handwritten files** with **257 pure TypeScript files** at
per-file four-metric 100% across **2,685 unit cases**. One pure module composes
existing forecast rows, urgency and navigation with shared account-reference
validation; it adds immutable display grouping without a second financial owner.
No dependency, migration or mounted UI changes. See the
[unresolved report evidence](../plans/migration/evidence/06.4-report-unresolved.md).

## Mounted category reports in 06.4

Inventory is **1,643 handwritten files**, with **256 pure TypeScript files** at
per-file four-metric 100% across **2,673 unit cases**. A lean shared report route
contract aligns browser lifetime, static serving and offline navigation. UI pure
helpers own partition geometry, colors, date labels and legend ordering; effect
components own observers, input, modal staging and existing committed editors.
No new financial, transport or persistence owner is added.

**d3-hierarchy 3.1.3 (ISC)** and **@types/d3-hierarchy 3.1.7 (MIT)** are retained for
the mounted typed sunburst. The lock adds only these two packages; the reviewed
license inventory has **1,317 declarations**. Exact-version registry/OSV reviews
have no findings, while D613's eight existing tooling advisories remain open.
See [category UI evidence](../plans/migration/evidence/06.4-report-category-ui.md)
for bundle delta, measured reference presentation, executed gates and pause state.

## Category report display levels in 06.4

Inventory is **1,631 handwritten files**; **254 pure TypeScript files** meet
per-file four-metric 100% across **2,635 units**. A pure semantic projection and
38 cases retain independent hierarchy levels, disjoint integer weights, frozen
inspection, honest empty states and the existing preference schema. No drawing
library, financial owner or persistence boundary is added. D1476's mounted
regressions remain pending. See
[category display evidence](../plans/migration/evidence/06.4-report-category-display.md).

## Category report hierarchy in 06.4

One pure module and its test bring inventory to **1,629 handwritten files**.
All **253 pure TypeScript files** meet per-file four-metric 100% across **2,597
units**. The hierarchy consumes coherent report display rows, preserving frozen
labels, explicit live references, scoped visibility and safe integer aggregates.
No calculation, transport or persistence owner is duplicated; no new dependency,
SQL migration or mounted UI is introduced. Semantic level projection and D1476
regressions remain next. See
[category hierarchy evidence](../plans/migration/evidence/06.4-report-category.md).

## Mounted account-balance reports in 06.4

Inventory is **1,627 handwritten files**, with **252 pure TypeScript files** at
per-file four-metric 100% across **2,581 unit cases**. UI modules own D3 drawing,
responsive measurement, period controls, zoom, legend and existing editor
composition. Pure geometry is isolated and classified. Core navigation compares
actual adjacent dates; existing forecast/balance calculations remain shared.
No new persistence/transport owner or SQL migration is added.

Six pinned D3 runtime modules and their type packages have mounted consumers;
**28 lock entries** and **1,315 license declarations** are reviewed. The installed
audit retains D613's eight existing tooling findings. Browser JavaScript grows
**131,518 bytes / 41,156 gzip bytes** from the reviewed base. Shared modal owner
closure now waits for Ionic's inline host restoration and has mounted regression
coverage. See [report UI evidence](../plans/migration/evidence/06.4-report-ui.md).

## Complete report forecast in 06.4

One pure composition module and its test bring inventory to **1,615 handwritten
files**. All **251 pure TypeScript files** meet per-file four-metric 100% across
**2,565 units**. Ten new cases exercise coherent complete projections, retained
archives, full date facts, overdue bills, shared receipts/drafts and immutable
reusable preparation. No SQL, dependency or mounted UI change occurs. See
[forecast evidence](../plans/migration/evidence/06.4-report-forecast.md).

## Report balance data in 06.4

One pure module and its test bring inventory to **1,613 handwritten files**.
All **250 pure TypeScript files** meet per-file four-metric 100% across **2,555
units**. Fifteen new cases cover all-account totals, carried periods, transfer
visibility, payment states, immutable preparation, retained long ranges and
failure boundaries. No SQL, dependency or mounted UI change occurs. See
[balance evidence](../plans/migration/evidence/06.4-report-balances.md).

## Report display rows in 06.4

One pure module and its test bring inventory to **1,611 handwritten files**.
All **249 pure TypeScript files** meet per-file four-metric 100% across **2,540
units**. Nine new cases retain live/archived metadata, transfer labels, frozen
hierarchy/color, orphaned identities, committed/stale/fresh draft behavior and
shared input failures. No dependency, SQL or mounted UI change occurs. See
[display evidence](../plans/migration/evidence/06.4-report-view.md).

## Report device preferences in 06.4

One hosted migration and its database test bring inventory to **1,609 handwritten
files**. The existing **248 pure TypeScript files** all meet per-file four-metric
100% across **2,531 unit cases**. Shared chart schema, scoped preferences and locale
persistence own report choices; private capture/adoption helpers use existing
projected references. Bounded decimal layout comparison avoids bringing an
unnecessary financial library into recovery metadata. No dependency, lockfile,
privacy rule or library notice changes. See
[preference evidence](../plans/migration/evidence/06.4-report-preferences.md).

## Report navigation in 06.4

One pure navigation module and its test file bring the inventory to **1,607
handwritten files**. All **248 pure TypeScript files** meet per-file four-metric
100% across **2,528 units**. The new 31 cases retain exact period bounds, old
archives, candidate/anchor separation, unresolved membership and adjacent errors.
The event normalizer is exported for shared core reuse without a body change.
No dependency, UI, SQL or migration change is introduced. See
[navigation evidence](../plans/migration/evidence/06.4-report-navigation.md).

## Report aggregation in 06.4

One pure module and its test file bring the inventory to **1,605 handwritten
files**. All **247 pure TypeScript files** meet per-file four-metric 100% across
**2,497 unit cases**. The new 23 cases cover stable/frozen identities, retained bins,
long-range totals, effective amounts, overflow and unresolved expense summaries.
No dependency, UI, SQL or migration change is introduced. See
[aggregation evidence](../plans/migration/evidence/06.4-report-aggregates.md).

## Shared report presentation in 06.4

One new test file brings the inventory to **1,603 handwritten files**. Fourteen
new cases cover pending/committed range membership, grouped identities, resets,
newer reads, tombstones, read-only authority and frozen archives. All **246 pure
TypeScript files** meet per-file four-metric 100% across **2,474 units**. Existing
Planner preparation is shared once, with its original output preserved. Full
platform and pure-source evidence remains bound; corrected occurrence browser
and mutation smoke checks pass. The new report API remains unmounted. D1463 also
disables existing conflict retry during a pending read; frontend is 0.0.124. See
[presentation evidence](../plans/migration/evidence/06.4-report-presentation.md).

Status: slices 01.1–01.5 establish workspace/gates, retained-behavior inventories, core utilities, localization/UI foundations and repository hygiene. Phase 02.1 completes the guarded structural database baseline; 02.2 completes the database/hosted identity boundary. The machine-readable source inventory covers 1607 handwritten files. G8 remains In progress for feature/adapter consumers. Earlier slice entries below retain their historical measurement scope.

## Report period selection in 06.4

Two new inventoried files add the pure period helper and 24 unit cases, including
100 seeded randomized interval checks. Inventory is **1,602 handwritten files**.
All **246 pure TypeScript files** meet per-file four-metric 100% across **2,460
units**. Existing saved period schemas and UTC date utilities remain the owners;
no new calendar implementation, UI version or dependency is introduced. D1459 is
resolved with exact non-repeating extrapolation and explicit current-date evidence.
See [period evidence](../plans/migration/evidence/06.4-report-periods.md).

## Complete report selection in 06.4

Three new inventoried files add pure report selection and two unit suites with
28 new cases. Inventory is **1,600 handwritten files**. All **245 pure TypeScript
files** meet per-file four-metric 100% across **2,436 units**. Shared schedule
counting, exact projection and financial amounts remain the owners. Complete
payment-date selection handles moved and archived identities; indexed membership
and grouped positions avoid repeated scans. D1460 also fixes pending calendar gesture capture before a read starts; three
new browser scenarios cover that read and authority boundary. Frontend is 0.0.123;
no dependency changes are introduced.
See [report evidence](../plans/migration/evidence/06.4-report-occurrences.md).

## Mounted Planner movement in 06.4

Four new inventoried files add the mounted coordinator, shared-layout move dialog,
ten component cases and a browser suite with 38 actual-SQL cases across two
engines. Inventory is **1,597 handwritten files**. All **244 pure TypeScript files**
retain per-file four-metric 100% across **2,408 units**. Existing projection,
mutation ownership, journal, date picker and grids are reused. A defensive pending
intent accessor preserves original recovery context without exposing mutable
journal objects. Frontend advances to **0.0.122**; migrations remain **0152**.
See [movement evidence](../plans/migration/evidence/06.4-planner-move-ui.md).

## Shared Planner move ownership in 06.4

Three new inventoried files add fifteen pure state tests, a synthetic multi-flow
fixture and sixteen owner integrations; the existing active-session suite adds
two lifecycle cases. Inventory is **1,593 handwritten files**, with all **244 pure
TypeScript files** at per-file four-metric 100% across **2,408 units**. The existing
financial journal, owner, receipt presentation and scoped session support grouped
moves without another persistence implementation. Actual SQL verifies owner commit,
lost reply, original replay and unchanged financial readback. D1446 completes the
declared session method selection. See the
[ownership evidence](../plans/migration/evidence/06.4-occurrence-move-ownership.md).

## Complete Planner move preparation in 06.4

Four new inventoried files add two pure preparation/context modules and two unit
suites with 29 cases. Inventory is **1,590 handwritten files**; all **244 pure
TypeScript files** retain per-file four-metric 100% across **2,393 units**. Calendar
selection and financial/archive projection are shared with existing behavior.
Complete target-day selection and compact semantic originals precede journal/owner
adoption. D1445 removes unnecessary payment arrays from display context. See the
[preparation evidence](../plans/migration/evidence/06.4-planner-move-preparation.md).

## Original Planner move intent in 06.4

Three new inventoried files add the strict pure intent, its 37-case suite and a
shared synthetic receipt fixture. Inventory is **1,586 handwritten files**; all
**242 pure TypeScript files** retain per-file four-metric 100% across **2,364 units**.
Parent-content and override comparisons are shared with existing Save/edit intent.
Actual multi-flow SQL and adapter conformance validate serialized originals against
committed receipts. Semantic preparation and journal/owner adoption remain next.
See the [intent evidence](../plans/migration/evidence/06.4-occurrence-move-intent.md).

## Planner move receipt and adapter boundary in 06.4

Four new inventoried files add one pure matcher, its unit suite, a synthetic
platform fixture and six adapter lifecycle cases. Inventory is **1,583 handwritten
files**; all **241 pure TypeScript files** retain per-file four-metric 100% across
**2,327 units**. Existing data-adapter scope/cleanup and hosted transport mechanisms
carry the narrow batch operation. Both deferred native transports refuse before
IPC. Actual SQL conformance and 1,309 platform cases pass. See the
[receipt evidence](../plans/migration/evidence/06.4-occurrence-move-receipts.md).

## Atomic Planner move protocol in 06.4

Four new inventoried files add strict core command/result schemas, their unit suite,
one shared SQL migration and its real database suite. Inventory is **1,579
handwritten files**, with all **240 pure TypeScript files** at per-file four-metric
100% across **2,298 units**. Existing exact rank/date/open-occurrence validators,
budget locking, grouped publication and durable receipt storage are reused.
Both raw catalogs and the exact privilege inventory include the new routines;
272 SQL cases verify the scoped regression. Frontend/shared/hosted migrations are
0.0.121/0152/0152. Adapter, intent, owner and UI adoption follow. See the
[atomic move evidence](../plans/migration/evidence/06.4-occurrence-move.md).

## Planner move preparation in 06.4

One pure core module and its unit suite bring the inventory to **1,575 handwritten
files** and **239 pure TypeScript files**, all at per-file four-metric 100% across
**2,264 units**. Public core/platform exports expose headed-grid target selection
and exact date/rank preparation. Existing ordering, date-only and occurrence
contracts are reused without new dependencies. The atomic SQL/owner/UI consumers
remain next. See [move evidence](../plans/migration/evidence/06.4-planner-move.md).

## Mounted History in 06.4

Seven new production UI modules and one browser suite mount and verify History through the existing financial
session, shared occurrence owner, indexed/archive reads, mutation journal and
grid-preference store. Inventory is **1,573 handwritten files**; the unchanged
**238 pure files** retain per-file four-metric 100% across **2,237 units**. The new
58-case History browser suite covers bilingual behavior, committed SQL writes,
durable recovery, conflict review, storage failure and authority retirement.
Static/PWA and matching visual checks pass. Frontend advances to **0.0.121**;
migrations remain **0151**. See [mounted evidence](../plans/migration/evidence/06.4-history-ui.md).

## History presentation and preferences in 06.4

Five new inventoried files add two pure modules, two unit suites and
one preference-validator migration. Inventory is 1,565 handwritten files; all 238
pure TypeScript files retain per-file four-metric 100% across 2,237 units. Existing
palette, layout persistence and export/adoption boundaries are extended without a
second storage pipeline. Actual SQL archive and preference cases pass. See
[presentation evidence](../plans/migration/evidence/06.4-history-presentation.md).

## Indexed History SQL and shared read in 06.4

Six new inventoried files add one SQL migration, one effect-only sequential reader
and four synthetic fixture/test files. Inventory is 1,560 handwritten files;
236 pure TypeScript files remain at per-file four-metric 100% across 2,201 units.
All 1,302 platform cases, 201 SQL cases, twenty smoke cases and seventeen
static/build tasks pass, including 38 mounted component cases. Both ten-year
sizes reach every distinct row through terminal chronological cursors. Frontend/
migrations are 0.0.119/0150/0150. Mounted History follows. See
[indexed search evidence](../plans/migration/evidence/06.4-history-search.md).

## Pinned History search pages in 06.4

One new pure module and 31 unit cases preserve exact query/cursor/reindex correlation
and complete actual rows across pages. Inventory is 1,554 handwritten files and
236 pure TypeScript files, all at per-file four-metric 100% across 2,201 units.
All 1,280 platform cases, twenty smoke cases and seventeen static/build tasks pass,
including 38 mounted component cases. No SQL or UI changes; frontend/migrations
remain 0.0.119/0149/0149. See [paging evidence](../plans/migration/evidence/06.4-history-pages.md).

## Localized History query terms in 06.4

One new pure module and 48 unit cases preserve raw search text and exact localized
money/date interpretation. Inventory is 1,552 handwritten files and 235 pure
TypeScript files, all at per-file four-metric 100% across 2,170 units. All 1,280
platform cases, twenty smoke cases and seventeen static/build tasks pass, including
38 mounted component cases. No SQL or UI changes; frontend/migrations remain
0.0.119/0149/0149. See [query evidence](../plans/migration/evidence/06.4-history-query.md).

## Pinned History undo preparation in 06.4

One new pure module and 29 unit cases preserve original undo identity, financial
readiness and explicit balance reversal. Inventory is 1,550 handwritten files and
234 pure TypeScript files, all at per-file four-metric 100% across 2,122 units.
All 1,280 platform cases, 124 SQL cases, twenty smoke cases and seventeen static/build
tasks pass, including 38 mounted component cases. Six new SQL journeys verify
actual context/command/receipt compatibility, balances, restored identities and
exact replay. Frontend/migrations remain 0.0.119/0149/0149. See
[undo preparation evidence](../plans/migration/evidence/06.4-history-undo.md).

## Frozen History inspection in 06.4

One new pure module and 27 independent unit cases preserve frozen originals and
exact complete archived-payment correlation. Inventory is 1,548 handwritten files
and 233 pure TypeScript files, all at per-file four-metric 100% across 2,093 units.
All 1,280 platform cases, 34 SQL cases, twenty smoke cases and seventeen static/build
tasks pass, including 38 mounted component cases. The two new SQL cases establish
owner/viewer compatibility with actual complete snapshot and archived-payment reads.
Frontend/migrations remain 0.0.119/0149/0149; the UI remains subsequent work. See
[History inspection evidence](../plans/migration/evidence/06.4-history-view.md).

## Planner resolution controls in 06.4

One new pure module and 29 unit cases pin original resolution context and clean
transaction prefills. Mounted controls reuse the shared owner, journal, editor
and conflict review. Inventory is 1,546 handwritten files and 232 pure TypeScript
files. All four pure metrics are per-file 100% across 2,066 units. All 1,280
platform cases, 120 SQL cases, 42 resolution cases, 64 editor cases, 52 Planner
cases, six shared-modal cases, twenty smoke cases and seventeen static/build tasks
pass, including 38 component cases. Visual comparison covers 36 pairs and 36
Spanish captures with 112 exact reviewed geometry differences. Frontend/migrations
are 0.0.119/0149/0149. See [resolution evidence](../plans/migration/evidence/06.4-resolution-ui.md).

## Staged transaction editor in 06.4

Three new pure modules and their unit suites model staged rows, pinned header
intent and shared progress. Four mounted UI/style modules and a component suite
connect them to the existing dialog and owner. Inventory is 1,541 handwritten files
and 231 pure TypeScript files. All four pure metrics remain per-file 100% across
2,037 units. All 1,280 platform cases, 36 SQL cases, 64 editor cases, 52 Planner
cases, six shared-modal cases, twenty smoke cases and seventeen static/build tasks
pass, including thirty-five component cases. Visual comparison covers 72 pairs and
72 Spanish captures with only the exact reviewed responsive geometry differences.
Frontend/migrations are 0.0.118/0149/0149. See
[editor evidence](../plans/migration/evidence/06.4-transaction-editor.md).

## Shared combined Save ownership in 06.4

The existing write union, state and collection/session boundaries now accept
combined Save without a new journal or lifecycle. Fifteen new pure-state cases,
fifteen owner integrations and three active-session cases verify exact recovery,
canonical multi-row replay, original context and committed presentation. The actual
SQL adapter scenario exercises owner dispatch and lost reset/delete recovery after
newer reads remove original rows. Inventory is 1,531 handwritten files and 228 pure
TypeScript files. All four pure metrics are per-file 100%; 1,971 units, 1,280 platform
cases, 36 SQL cases, 34 editor cases, 52 Planner cases, twenty smoke cases and seventeen
static/build tasks pass. Frontend/migrations remain 0.0.117/0149/0149. Retained staged
transaction UI follows. See [owner evidence](../plans/migration/evidence/06.4-occurrence-save-ownership.md).

## Durable combined Save intent in 06.4

One pure module, sixty new units and a shared fixture retain original parent,
customization, payments and posting references. Individual and combined payment
matching share original unchanged-field checks. Six actual SQL first/replay scenarios
and the complete-read adapter scenario verify receipt compatibility independently
of unit fixtures. Inventory is 1,528 handwritten files and 228 pure TypeScript files.
All four pure metrics are per-file 100%; 1,956 units, 1,262 platform cases, 36 SQL
cases, twenty smoke cases and seventeen static/build tasks pass. D1374 records the
corrected final formatting invocation. Frontend/migrations remain 0.0.117/0149/0149. Shared ownership and retained
UI follow. See [intent evidence](../plans/migration/evidence/06.4-occurrence-save-intent.md).

## Combined Save receipt boundary in 06.4

One pure matcher reuses actual payment checks and occurrence override fields.
Thirty-three new units, six adapter integrations and one hosted-envelope control
verify exact command correlation, uncertainty/retry, cleanup and explicit deferred
native capability refusal. The actual SQL adapter scenario independently verifies
combined Save, reset/deletion and replay after a later write. Inventory is 1,525
handwritten files and 227 pure TypeScript files. All 1,896 units, 1,262 platform
cases, 36 SQL cases, twenty smoke cases and seventeen static/build tasks pass;
all four pure metrics are per-file 100%. D1370–D1373 preserve original findings
and corrections. Frontend/migrations remain 0.0.117/0149/0149. Original combined
intent, shared ownership and retained UI follow. See
[receipt evidence](../plans/migration/evidence/06.4-occurrence-save-receipts.md).

## Atomic field and payment Save in 06.4

One pure protocol module, forty unit cases, one shared SQL migration and thirty-five
real database cases establish combined occurrence Save. The existing single-write
wrappers share its authoritative apply routine while preserving their contracts.
Both generated database types come from actual catalogs. Inventory is 1,520
handwritten files and 226 pure TypeScript files. All 1,863 units, 1,255 platform
cases, 184 distinct SQL cases, 34 editor cases, 52 Planner cases, twenty smoke
cases and seventeen static/build tasks pass. Pure coverage is per-file 100%
across all four metrics. D1366–D1369 preserve original failures and corrections.
Frontend/migrations are 0.0.117/0149/0149. Receipt correlation, original combined
intent, adapter/owner dispatch and retained UI follow. See
[protocol and SQL evidence](../plans/migration/evidence/06.4-occurrence-save.md).

## Pinned manual payment forms in 06.4

One pure module and one unit file retain original open-payment context and validate
localized drafts without dispatching writes. Forty-two new cases cover frozen
context, protected rows, posting inheritance/clearing, positive safe amounts,
strict date/text input and dirty/blank behavior. Inventory is 1,516 handwritten
files and 225 pure TypeScript files. All 1,823 units, seventeen static/build tasks
and twenty mutation smoke cases pass; all four pure metrics are per-file 100%.
No new defect is recorded. Frontend/migrations remain 0.0.117/0148/0148. Atomic
combined saves and retained UI follow. See
[form evidence](../plans/migration/evidence/06.4-transaction-form.md).

## Shared manual payment ownership in 06.4

Three behavioral test/fixture files extend verification of the existing occurrence
owner, journal and presentation. All three command families share durable recovery,
parent-flow overlap and complete-read separation. Transaction tombstones prevent
stale resurrection and preserve unrelated entity kinds. Inventory is 1,514
handwritten files and 224 pure TypeScript files. All 1,781 units, 1,255 platform
cases, 96 SQL cases, 34 editor cases, 52 Planner cases, twenty smoke cases and
seventeen static/build tasks pass. All four pure metrics remain per-file 100%.
D1364–D1365 retain fixture failures and verified corrections. Frontend/migrations
remain 0.0.117/0148/0148. See
[ownership evidence](../plans/migration/evidence/06.4-transaction-ownership.md).

## Durable manual payment intent in 06.4

One pure module, one unit file and a shared test fixture retain original payment
and effective posting context, strip it from public commands and correlate actual
receipts. Forty-seven new units and 42 actual SQL first/replay profiles cover parent
and override contexts; the existing receipt assertions remain. Inventory is 1,511
handwritten files and 224 pure TypeScript files. All four pure metrics are per-file
100%; 1,770 units, 1,240 platform cases, 96 SQL cases, twenty smoke cases and seventeen
static/build tasks pass. Frontend/migrations remain 0.0.117/0148/0148. Shared owner,
journal and UI adoption follow next. See
[intent evidence](../plans/migration/evidence/06.4-transaction-intent.md).

## Manual payment receipts in 06.4

One new pure module and one unit file add exact manual-payment command/receipt
correlation; the existing adapter applies it before accepting a committed reply.
Thirty-five new unit cases, three adapter scenarios and 21 actual SQL first/replay
profiles cover the added boundary. Inventory is 1,508 handwritten files and 223
pure TypeScript files. All four pure metrics are per-file 100%; 1,723 units, 1,240
platform cases, 75 SQL cases, twenty smoke cases and seventeen static/build tasks
pass. Frontend/migrations remain 0.0.117/0148/0148. Original context and UI ownership
remain subsequent dependencies. See
[receipt evidence](../plans/migration/evidence/06.4-transaction-receipts.md).

## Archived payment reads in 06.4

Two pure modules provide pinned archived-payment schemas/assembly and shared
counted-page progression. One effect module owns sequential cancellable transport.
Shared migration 0148 adds the hardened authorized read; both database type files
come from disposable catalogs. Nine new units, seventeen platform cases and
thirty-two real SQL cases cover complete traversal and failure/security boundaries.
Inventory is 1,506 handwritten files and 222 pure TypeScript files. All four pure
metrics are per-file 100%; 1,688 units, 1,237 platform cases, 56 SQL cases, 52 Planner
cases, twenty smoke cases and seventeen static/build tasks pass. Frontend remains
0.0.117; hosted/shared migrations are 0148/0148. No new UI or dependency is added.
See [archived-payment evidence](../plans/migration/evidence/06.4-history-transactions.md).

## Shared resolution ownership in 06.4

One new pure union module and one unit file compose existing editor/resolution
contracts. The existing state, presentation, journal, owner and session wrappers
retain their shared lifecycle. A local synthetic graph fixture and twelve new
platform cases exercise resolution ownership; existing editor/Planner regressions
remain the browser gate. Inventory is 1,499 handwritten files and 220 pure
TypeScript files. All four per-file pure metrics are 100%; 1,679 units, 1,219
platform cases, 84 SQL cases, 34 editor cases, 52 Planner cases, twenty smoke cases
and seventeen static/build tasks pass. No dependency, public RPC, migration or
frontend component/style change; frontend stays 0.0.117.
See [ownership evidence](../plans/migration/evidence/06.4-resolution-ownership.md).

## Durable resolution intent in 06.4

One new pure module and one unit file retain strict original history/payment
context and correlate archival/restoration values without calculating balances.
SQL controls add twenty-four profile combinations and verify real first/replay
receipts against captured original context. Inventory is 1,495 handwritten files
and 219 pure TypeScript files. All four per-file metrics are 100%; 1,671 units,
1,207 platform cases, 84 SQL cases, twenty smoke cases and seventeen static/build tasks pass. No UI, dependency, RPC or migration change; frontend remains 0.0.117.
See [intent evidence](../plans/migration/evidence/06.4-resolution-intent.md).

## Resolution receipt correlation in 06.4

One new pure matcher, one unit fixture and one unit file compose existing strict
schemas. The platform adapter rejects mismatched replies as uncertain, while
real SQL controls independently exercise archival, restoration and replay.
Inventory is 1,493 handwritten files and 218 pure TypeScript files. All four
per-file metrics are 100%; 1,633 units, 1,207 platform cases, sixty SQL cases,
twenty smoke cases and seventeen static/build tasks pass. No UI, dependency,
RPC or migration changes; frontend remains 0.0.117. See
[receipt evidence](../plans/migration/evidence/06.4-resolution-receipts.md).

## Retained occurrence editor in 06.3

Two Ionic/React components own occurrence field interaction and modal lifecycle;
their form, validation, intent and financial decisions reuse measured core helpers.
One new browser suite exercises actual disposable SQL through the existing fixture.
Shared field labels gain an optional retained lock icon. Planner opens event
baselines and preserves mounted grid cells through selection by retaining renderer
parameters. No dependency, RPC, migration or pure module is added. Inventory is
1,490 handwritten files and 217 pure TypeScript files, with all four per-file
metrics at 100%. All 1,616 units, 1,204 platform cases, 34 editor cases, 52 Planner
cases, twenty smoke cases and seventeen static/build tasks pass. Frontend is
0.0.117. See [editor evidence](../plans/migration/evidence/06.3-occurrence-editor.md).

## Browser occurrence ownership in 06.3

Existing modules now connect occurrence ownership, scoped journals and explicit
presentation to browser sessions and Planner. The facade keeps complete data and
stable status snapshots; pure status/identity helpers stay in the measured core
module. The shared financial owner preserves revocation causes. No module, RPC,
migration or dependency is added. Inventory remains 1,487 handwritten files and
217 pure TypeScript files; all four per-file metrics remain 100%. The final graph
passes 1,616 units, 1,204 platform cases, seventeen static/build tasks, 52 Planner
cases and twenty smoke cases. Frontend advances to 0.0.116. See
[adoption evidence](../plans/migration/evidence/06.3-occurrence-adoption.md).

## Occurrence presentation in 06.3

One pure presentation module and one unit file extend the inventory to 1,487
handwritten files and 217 pure TypeScript files. The existing budget-occurrence
module extracts shared calculation input construction; occurrence state compares
duplicate receipts in canonical entity identity order. No IO, dependency, RPC,
migration or UI change is added. All 1,613 units, 1,190 platform cases, seventeen
static/build tasks, 52 Planner cases and twenty smoke cases pass; all pure files
meet every per-file 100% metric. Exact final browser bytes match the tested output.
See [presentation evidence](../plans/migration/evidence/06.3-occurrence-presentation.md).

## Occurrence mutation ownership in 06.3

`packages/core/src/occurrence-state.ts` is pure and measured per file. It owns
immutable complete-read revisions, separate committed receipt retention and
explicit pending presentation contexts. `occurrence-collection.ts` in the platform
package is wiring into the existing financial mutation owner; its read/write
callbacks bind effectful adapters without duplicating mutation lifecycle policy.
Two focused unit/integration files are nonproduction tests. Inventory is 1,485
handwritten files and 216 pure TypeScript files. No dependency, RPC, database
migration or UI version changes. The existing read-only Planner collection and
its controls remain intact. See
[ownership evidence](../plans/migration/evidence/06.3-occurrence-ownership.md).

## Durable occurrence intent and storage in 06.3

A new pure intent module, shared journal IO owner, occurrence wiring and focused
unit/integration controls extend existing contracts. The flow wrapper is now
wiring with unchanged keys and behavior. Inventory is 1,481 handwritten files and
215 pure TypeScript files. All 1,586 units, 1,176 platform cases and seventeen
static/build tasks pass; pure files meet every per-file 100% metric. Smoke remains
16 passed/two failed/two not run after D1331 local disk/Docker failures; its repeat
and runtime-resource audit are pending. Formatting, nine root checks and the
source/privacy audit pass. Final hygiene covers 1,952 sources and 62 artifacts. No UI, RPC or migration change.
See [intent evidence](../plans/migration/evidence/06.3-occurrence-intent.md).

## Occurrence editor forms in 06.3

One new pure form module and one unit file add pinned open-occurrence baselines,
retained minimal commands and current-reference validation. The shared exact-rank
module adds the retained half-step placement helper. Inventory is 1,476 handwritten
files and 214 pure TypeScript files. All 1,572 units and seventeen static/build
tasks pass; every pure file meets all four per-file 100% metrics. All 53 SQL cases,
twenty smoke cases, nine root checks, formatting and privacy/resource audit pass.
Final hygiene covers 1,946 sources, 62 artifacts and seven documented exceptions;
license inventory remains 1,287. No UI, public RPC or migration changes.
See [form evidence](../plans/migration/evidence/06.3-occurrence-form.md).

## Occurrence receipt correlation in 06.3

The new pure `occurrence-receipt.ts` composes existing schemas and validates exact
committed replies against the original pinned change. One new unit file and eight
additional real SQL cases cover normalization, inheritance, untouched fields,
versions, reset identity, applied-payment reassignment and idempotent replay.
No RPC, schema, migration or UI behavior changes. Durable intent and editor
composition remain subsequent dependencies.

Inventory is 1,474 handwritten files and 213 pure TypeScript files. All 1,531 units,
53 occurrence SQL cases and seventeen static/build tasks pass. Every pure file
meets all four per-file 100% metrics. Nine root checks, twenty mutation/recovery
smoke cases, final formatting and the privacy/resource audit pass. Hygiene covers
1,943 source files, 62 built artifacts and seven documented exceptions; the
license inventory remains 1,287.
See [receipt evidence](../plans/migration/evidence/06.3-occurrence-receipts.md).

## Planner navigation in 06.3

One new pure module owns strict route/query parsing, view precedence and immutable
selection-focus decisions. The narrow platform export supplies the shared offline
path policy. Browser history, calendar/grid mounting and scroll APIs remain
explicit effects. A new unit fixture includes failure and deferred-data controls.
Inventory is 1,472 handwritten files and 212 pure TypeScript files.

All 1,508 units pass; every pure file meets all four per-file 100% metrics.
All 1,167 platform cases, 52 Planner cases, twelve affected shared-grid cases,
eleven PWA runtime cases, four native recovery cases, twenty smoke cases and
seventeen static/build tasks pass. The installation case retains its WebKit skip.
Twelve retained daily-limit pairs and 48 whole-calendar captures pass. D1301 remains
open with its earlier/repeated cause unknown. See
[route evidence](../plans/migration/evidence/06.3-planner-navigation.md).

## Saved Planner preferences in 06.3

The existing pure `planner-preferences.ts` owns scoped layout resolution, complete
capture, measurement, reorder and reset. Device schemas compose its validation;
no pure module is removed from coverage. The shared grid hook and locale session
own grid/storage effects. New unit and database fixtures plus hosted migration
0147 and the owned archive-target hook increase the inventory to 1,469 handwritten files; the pure TypeScript scope
remains 211 files. The migration extends existing private export/adoption helpers
without a new archive format, table or public function signature.

All 1,502 units pass with all 211 pure files at per-file four-metric 100%.
All 1,167 platform cases, 45 selected SQL cases, eleven migration regressions,
38 Planner browser cases, twelve shared-grid cases, sixteen personal export/
recovery cases, twenty smoke cases and seventeen static/build tasks pass.
Twelve retained header pairs and 48 final settings captures pass their scoped
checks. The static graphs include a complete seventeen-task uncached pass and a
final rerun after the owned archive-target correction. D1301 remains open with its cause unknown.
See [saved Planner evidence](../plans/migration/evidence/06.3-planner-preferences.md).
The prior entries retain their historical scope.

## Initial browser Planner in 06.3

The new pure `planner-view.ts` composes complete occurrence projection, running
balances, whole-forecast groups, search and retained financial display facts.
Existing category color utilities add validated tile contrast. Platform effects
install occurrence ownership in browser sessions and coordinate bounded read
batches without increasing transport limits. Manual refresh and convergence share
admission; exact-client realtime guards isolate retired connections. Browser
pages, grid/calendar rendering, date/overlay lifecycles and first-empty navigation
remain effect/UI responsibilities.

The inventory covers 1,465 handwritten files. All 211 pure TypeScript files meet
per-file four-metric 100% across 1,485 units. All 1,166 platform integrations,
32 selected SQL cases, seventeen static/build tasks, 28 component cases and twenty
mutation/recovery smoke cases pass. Frontend advances to 0.0.113; migration remains 0146. The first smoke attempt's OCI process-start failure remains open as D1248.
FullCalendar core/React/day-grid/interaction 6.1.22 and Preact 10.12.1 use MIT
licenses, are pinned in the 1,287-version inventory and ship full notices in the
existing offline asset. The dated compatibility/advisory review and lazy-chunk/
precache measurements are in [Planner evidence](../plans/migration/evidence/06.3-planner-browser.md).
Saved preferences/layout, complete toolbar/deep links and occurrence actions remain
required; initial retained cells do not establish full screen/action parity.

## Retained occurrence state in 06.3

One new pure module retains strict copied/frozen financial snapshots, enforces
monotonic complete reads and clears revoked data. Two platform effect owners
manage read lifecycle and reuse existing financial entry/convergence ownership.
The inventory covers 1,452 handwritten files; all 210 pure TypeScript files meet
per-file four-metric 100% across 1,476 units. All 32 selected SQL cases, 1,146
platform integrations, seventeen static/build tasks and twenty mutation/recovery
smoke cases pass. Frontend remains 0.0.112 and migration remains 0146. Browser
composition and retained Planner UI remain required. See
[state evidence](../plans/migration/evidence/06.3-occurrence-state.md).

## Coherent occurrence reads in 06.3

Two new pure modules validate complete persisted snapshots, project open payments
through existing financial utilities, and enforce exact paged counts/cursors and
complete same-revision assembly. Platform owns three concurrent family traversals,
one coherent restart and cancellation cleanup. Shared migration 0146 provides
current reader authority and bounded UUID-ordered pages through existing mappers.
The inventory covers 1,445 handwritten files; all 209 pure TypeScript files meet
per-file four-metric 100% across 1,471 units. All 100 selected SQL cases, 1,129
platform integrations, seventeen static/build tasks and twenty mutation/recovery
smoke cases pass. Both catalogs reproduce. Frontend remains 0.0.112; scoped Planner
state and retained UI remain required. See
[read evidence](../plans/migration/evidence/06.3-budget-occurrences.md).

## History-aware occurrence composition in 06.3

One new pure module composes existing open-event calculations with immutable
history, excluding closed schedule/position keys before current context is used.
It preserves detached archives without creating future spending. The inventory
covers 1,436 handwritten files; all 207 pure TypeScript files meet per-file
four-metric 100% across 1,450 units. All 166 selected SQL cases, 1,107 platform
integrations, seventeen static tasks and twenty mutation/recovery smoke cases
pass. Frontend remains 0.0.112 and shared migration remains 0145. Coherent
feature reads and Planner consumers remain required. See
[projection evidence](../plans/migration/evidence/06.3-occurrence-projection.md).

## Retained inline schedule review in 06.3

One new pure module binds exact canonical timing targets and combines current
removal/timing/amount reviews at a coherent scope. Platform owns bounded mixed
reads and cancellation; the mounted editor owns informational/proposal lifetimes.
The inline notes use complete typed English/Spanish catalogs. Current aggregate
recovery is independent of whether the draft can retry. Frontend is 0.0.112 and
shared migration remains 0145. The inventory covers 1,433 sources; all 206
pure TypeScript files meet per-file four-metric 100% across 1,436 units.
All 1,107 platform cases, 251 SQL cases, 40 retained browser cases,
twenty mutation/recovery smoke cases and seventeen static tasks pass. Fifty new
browser cases and scoped inline presentation evidence retain their exact passing
run scope. See [timing editor evidence](../plans/migration/evidence/06.3-schedule-timing-ui.md).

## Reader-authorized schedule overview in 06.3

One new pure module validates complete informational counts and request/result
correlation. Platform owns the read lifecycle and explicit native refusal; shared
migration 0145 owns the stable current reader authorization and SQL counts. Both
raw catalogs and complete grant/resource inventories reproduce. The handwritten
inventory covers 1,426 files, including 205 pure files with per-file four-metric
100% across 1,431 units. All 1,103 platform cases, 156 SQL cases, seventeen static
tasks and twenty mutation/recovery smoke cases pass. No UI behavior changes;
frontend remains 0.0.111. See
[overview evidence](../plans/migration/evidence/06.3-schedule-overview.md).

## Retained amount editing and scoped refresh in 06.3

One new pure module assembles exact changed persisted amount reviews. The form
command accepts one schema-derived review object; the retained editor preserves
accepted removal revisions and pinned uncertain commands. Migration 0144 changes
only the ordinary reviewed-flow budget refresh hint, preserving active drafts
without weakening restore, explicit invalidation or cursor resync. Both catalogs
reproduce unchanged. Frontend is 0.0.111 and the inventory covers 1,422 sources.
All 1,427 units pass; all 204 pure files meet per-file four-metric 100%. All 220 SQL
cases, 1,097 platform integrations, seventeen static tasks, 38 retained browser
regressions and twenty mutation/recovery smoke cases pass. The 32 new browser cases
retain their split run scope and corrected touch evidence.
See [amount editor evidence](../plans/migration/evidence/06.3-schedule-amount-ui.md).

## Reviewed schedule amount operations in 06.3

Shared migration `0143` adds private current amount review and missing historical
marker repair. Public preflight checks amount and timing eligibility independently
before cleanup. Core validates coherent reviews and one child version advance;
existing platform collections and journals preserve exact replay. The inventory
covers 1,419 handwritten files. All 203 pure files meet per-file four-metric 100%
across 1,424 units. The final 44 amount cases, 48 timing/51 resolution regressions,
318 remaining SQL cases, 1,097 platform integrations, seventeen static tasks
and twenty mutation/recovery smoke cases pass. Both catalogs reproduce. No UI
change; frontend remains 0.0.110.
See [amount operation evidence](../plans/migration/evidence/06.3-schedule-amount-operations.md).

## Reviewed schedule timing operations in 06.3

Shared migration `0142` adds private position-aware cleanup and exact complete-save
reviews. Core validates reviewed proposals and receipt revision/child advances;
the existing platform flow pipeline owns scoped replay and journal recovery.
The inventory covers 1,417 handwritten files. All 203 pure files meet four-metric
100% across 1,422 units. All 48 timing SQL cases, 369 selected SQL regressions,
1,097 platform integrations, seventeen static tasks and twenty mutation/recovery
smoke cases pass. Both raw catalogs reproduce. No UI change; frontend remains
0.0.110. See [timing operation evidence](../plans/migration/evidence/06.3-schedule-timing-operations.md).

## Pre-edit archival ordering in 06.3

Migration `0141` moves reviewed schedule removal before root metadata updates in
the existing complete-save dispatcher. No public shape, privilege or catalog
signature changes. The inventory covers 1,415 handwritten files; all 203 pure
source/report bindings exactly match the earlier verified 1,420-unit coverage
result. Both catalogs regenerate unchanged. All 144 selected SQL cases, 36 final
context cases, seventeen static tasks and twelve selected browser cases pass.
All twenty mutation/recovery smoke cases pass. No UI change; frontend remains
0.0.110.
See [archival-order evidence](../plans/migration/evidence/06.3-flow-archive-order.md).

## Current timing-impact review in 06.3

Shared migration `0140` adds a stable authorized timing review and two private
calendar helpers. Core owns canonical request/response validation, bounded scalar
cutoff counting and exact proposal correlation; platform owns deadline, admission
and cancellation. Both catalogs and complete privilege inventories reproduce.
The handwritten inventory covers 1,414 files; all 203 pure files meet per-file
four-metric 100% across 1,420 units. All 109 selected SQL cases, 1,097 platform
cases, seventeen static tasks and twenty mutation/recovery smoke cases pass.
No stored field, archive, dependency or UI changes; frontend remains 0.0.110.
See [timing-impact evidence](../plans/migration/evidence/06.3-schedule-timing-impact.md).

## Starting-position classification in 06.3

The existing pure schedule classifier now treats changed starting positions as
resets before unchanged/extended/cleared end bounds. No source ownership or
classification changes: the inventory remains 1,410 files and 202 pure files.
All 1,414 units meet per-file four-metric 100%; seventeen static tasks pass.
All twenty mutation/recovery smoke cases pass. No schema, adapter, dependency or UI changes;
frontend remains 0.0.110 and migration remains 0139. See
[classification evidence](../plans/migration/evidence/06.3-schedule-timing-classification.md).

## Deleted-payment context correction in 06.3

Shared migration `0139` owns one private archival helper reused by schedule,
flow and non-replacement account deletion. It reads authoritative occurrence,
schedule and category contracts and stores context through existing history and
transaction profiles. No new portable field, public command, dependency or UI
version is introduced. Both raw catalogs and private privilege inventories include
the helper. The handwritten source inventory covers 1,410 files; all 202 pure
files retain per-file four-metric 100% across 1,408 units. All 439 SQL cases,
1,091 platform cases, seventeen static tasks, 112 deletion browser cases and twenty
mutation/recovery smoke cases pass. D1215/D1219 are resolved without changing the
immutable snapshot or financial-value expectations. See [correction evidence](../plans/migration/evidence/06.3-deleted-payment-context.md).

## Retained schedule confirmation in 06.3

Core owns the pure persisted-omission and coherent review helper; platform owns
bounded concurrent impact reads and their cancellation/retry lifecycle. The
shared flow editor owns staged review and bilingual confirmation through the
existing modal and mutation contracts. The handwritten inventory covers 1,408
files; all 202 pure files meet per-file four-metric 100% across 1,408 units.
All 1,091 platform cases, seventeen static tasks, 90 schedule/editor browser cases,
sixteen entry/order regressions, 38 session cases, twenty smoke cases and sixty
retained render pairs pass. No migration, archive format or dependency changes;
frontend advances to 0.0.110. D1215 effective payment-context preservation remains
a required backend correction before complete historical acceptance. See
[confirmation evidence](../plans/migration/evidence/06.3-schedule-delete-ui.md).

## Atomic reviewed schedule removal in 06.3

Existing pure flow schemas and receipt correlation now support an explicit
removal review within complete flow updates. Shared migration `0138` extends the
normalizer/dispatcher and adds a private helper; current collection/journal effect
ownership remains unchanged. Both catalogs, routine inventories and 1,403-file
source classification include this boundary. All 201 pure files retain per-file
four-metric 100% across 1,405 units. All 332 selected SQL cases, 1,087 platform
integrations, seventeen static/build/component tasks and twenty mutation/recovery
smoke cases pass. No UI, stored field, archive or dependency changes;
frontend remains 0.0.109. See
[removal evidence](../plans/migration/evidence/06.3-schedule-removal.md).

## Current schedule deletion impact in 06.3

One new pure module owns the strict schedule-impact schema, aggregate consistency
and exact request correlation. The platform method uses the existing scoped read
owner and named RPC mapping; shared migration `0137` adds a stable authorized read
with explicit grants and hardened search path. Both catalogs and routine inventories
include it, and the source inventory covers 1,401 files. All 201 pure TypeScript
files meet per-file four-metric 100% across 1,403 units. All 77 selected SQL cases,
1,086 platform integrations, seventeen static/build/component tasks and twenty
mutation/recovery smoke cases pass. No UI, stored field, archive or dependency
changes; frontend remains 0.0.109. See
[impact evidence](../plans/migration/evidence/06.3-schedule-deletion-impact.md).

## Retained flow deletion confirmation in 06.3

The new effectful dialog owns a scoped impact review and delegates writes and
exact uncertain recovery to the existing collection/journal. It uses retained
components and SASS, explicit product replacement, typed bilingual copy and
retired drag gestures while dialogs are open. The source inventory contains
1,397 classified files; all 200 pure files retain four-metric 100% across 1,400
units. All 42 deletion browser cases and forty visual pairs pass, with full
platform, static/build/component, Auth and mutation/recovery smoke checks passing.
The broader 108/112 browser graph and repeated regression failures remain recorded
under D1207–D1209; these are not a complete passing browser gate. Frontend advances
to 0.0.109. No migration, archive format or dependency changes. See
[confirmation evidence](../plans/migration/evidence/06.3-flow-delete-ui.md).

## Atomic flow deletion in 06.3

Existing pure flow schemas, receipt correlation and immutable state now support
reviewed deletion and scoped tombstones. The current financial collection and
journal retain their effect ownership, with additional lost-response recovery
checks. Shared migration `0136` adds a private transactional helper and extends
the existing normalizer/dispatcher; generated types and both routine inventories
include it. No new pure module, stored field, archive format or dependency is added.
The source inventory covers 1,395 classified files. All 200 pure files meet the
four-metric 100% gate, with 1,400 passing units. All 155 distinct SQL cases, 1,080
platform integrations, seventeen static/build/component tasks and twenty mutation/
recovery smoke cases pass. Frontend remains 0.0.108; the retained confirmation is
next. See [atomic flow deletion evidence](../plans/migration/evidence/06.3-flow-delete.md).

## Retained flow and schedule form contracts in 06.3

Two pure modules own typed draft initialization, scope/reference and currency/date
validation, immutable baseline selection and complete atomic command assembly.
Shared editor schemas reuse the existing wire contract; local row keys and financial
summaries never enter mutations. All 1,374 units pass and all 195 pure files meet
four-metric 100%. Actual adapter/SQL tests assemble drafts through these helpers
and preserve complete-save/lost-response replay assertions. All 33 SQL cases, 1,066
platform integrations, seventeen static/build/component tasks and twenty mutation/
recovery smoke cases pass. Frontend remains 0.0.105; retained screens remain open.
See [form evidence](../plans/migration/evidence/06.3-flow-form.md).

## Active flow lifetime in 06.3

The new effectful budget-flow owner delegates to the shared financial lifetime;
BrowserSession composes all three collections with scoped journals, canceled-work
drain, disposal and ready capabilities. Explicitly classified lifetime integrations
exercise actual adapter admission, unknown schedule recovery, current authority and
bounded full refresh. All 74 focused and 1,066 full platform integrations, 1,358
units, seventeen static/build/component tasks, ten Auth cases, 26 financial browser
regressions and twenty mutation/recovery smoke cases pass. All 193 pure files retain
four-metric 100%. Frontend remains 0.0.105; SQL, storage and UI presentation are
unchanged. See [flow lifetime evidence](../plans/migration/evidence/06.3-flow-lifetime.md).

## Flow aggregate state and shared financial ownership in 06.3

Two new pure core modules correlate complete flow/schedule receipts and reconcile
deeply immutable scoped state with explicit optimistic drafts. They join the
193-file unit-only four-metric 100% scope; all 1,358 units pass. Effectful collection
and journal modules reuse one typed request/journal owner shared with accounts and
categories, preserving existing public APIs and policies. New verification files
are classified explicitly. All 33 SQL cases, 1,048 final platform integrations,
seventeen final static/build/component tasks, 26 financial browser regressions and
twenty mutation/recovery smoke cases pass. Actual SQL proves complete schedule
save, lost-response reload/replay, retained child metadata and independent balances.
Frontend remains 0.0.105; no SQL runtime, stored field, archive format or dependency
changes. See [flow state evidence](../plans/migration/evidence/06.3-flow-state.md).

## Retained category deletion confirmation in 06.2

The shared financial screen now binds the category deletion dialog to current
platform impact, exact reviewed commands and durable collection recovery.
`StandardModalLayout`, optional stacked `FieldLabel`, retained glyphs and complete
English/Spanish copy preserve the approved presentation. New effectful dialog and
browser test files are classified; no pure scope is excluded. All 191 pure files
meet four-metric 100% across 1,350 units. The 42 deletion cases and 84 regressions
pass under the recorded combined scope; eighteen corrected cross-tab cases and
forty final visual pairs pass. Full platform, static/build/component, Auth and
mutation/recovery smoke checks pass. The realtime test peer now owns all tabs in
its fixture context with unchanged authenticated private-join/RPC assertions.
Frontend advances to 0.0.105; no migration, archive or dependency changes. See
[confirmation evidence](../plans/migration/evidence/06.2-category-delete-ui.md).

## Atomic category deletion in 06.2

Shared migration `0132` adds a private deletion helper and extends the current
category dispatcher/normalizer. Reviewed versions/revision, child refusal and
same-type replacement retain definitions, histories and linked financial evidence.
Open manual-payment direction changes reconcile balances atomically; existing
protected-evidence and historical-undo boundaries remain. Pure command/receipt
schemas and immutable tombstones feed the existing scoped collection/journal;
grouped budget invalidation refreshes all financial contents. No stored field,
archive format or dependency changes. Both catalog type files and privilege
inventories include the private routine. All 175 final SQL/privilege cases,
1,028 platform integrations, 1,350 units, seventeen static/build/component tasks
and twenty mutation/recovery smoke cases pass. All 191 pure files meet four-metric
100%. Frontend remains 0.0.104. See
[deletion evidence](../plans/migration/evidence/06.2-category-delete.md).

## Current category deletion impact in 06.2

A strict pure snapshot/correlation schema and the existing scoped data adapter
expose current category deletion-impact reads. Shared
migration `0131` adds one stable authorized read with separate child, base-flow,
occurrence-override and retained-history counts. Replacement snapshots must be
unique, same-budget and same-type, excluding self and children. This read never
authorizes a write. No stored field, dependency or archive format changes; frontend
remains 0.0.104. All 95 final SQL/privilege cases, seventeen actual adapter/SQL
cases, 1,023 platform integrations, 1,345 units, seventeen static/build/component
tasks and twenty mutation/recovery smoke cases pass. All 191 pure TypeScript files
meet four-metric 100%. See the
[impact evidence](../plans/migration/evidence/06.2-category-deletion-impact.md).

## Retained category drag controls in 06.2

The shared UI restores the retained drag libraries at
exact versions: `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0 and
`@dnd-kit/utilities` 3.2.2, with transitive accessibility 3.1.1. Registry metadata
and installed license declarations identify MIT licenses and compatible React
peer ranges. The existing React/Ionic/SASS stack remains in place. The official
[sensor documentation](https://dndkit.com/legacy/api-documentation/sensors/) and
[sortable documentation](https://dndkit.com/legacy/presets/sortable/overview/)
now label these retained APIs Legacy; this is a deliberate compatibility choice
for the retained UI. No migration to the replacement API is implied.

The complete dependency audit still reports eight advisories across five existing
tooling packages and none for the four added drag packages. D613 retains that
existing audit scope. Exact lockfile integrity and license inventory include all
four additions; the license inventory contains 1,279 entries. The final passing
build grows the main bundle from 462.04 to 515.64 kB minified and 135.54 to 153.69 kB
compressed. The twenty final ordering browser cases pass in both engines.

The pure projection owns visible-neighbor depth and complete-tree mapping. Sensor
measurements, drag lifecycle, focus and translated announcements remain UI effects.
The retained icon handle, 50-pixel indentation and tree styles remain the UI
contract. The complete rows/versions are pinned at drag start; uncertain recovery
continues through the existing collection. Frontend advances to 0.0.104.
All 190 pure TypeScript files meet four-metric 100%. The
[dragging evidence](../plans/migration/evidence/06.2-category-drag.md) records the
combined browser scope, enhanced visual comparisons, complete platform/static/
unit/Auth/smoke results and original corrected findings.

## Atomic category ordering in 06.2

The pure `category-order` projection joins the existing command, receipt and
immutable state modules. Shared migration `0130` owns the complete-group transaction
and single-category parent change. Existing collection/journal boundaries preserve
scoped lifetime and exact recovery. Both catalog-derived type files, resource/access
inventories and source classifications include the private helper. No dependency,
stored field, public transport operation or archive format changes. Frontend remains
0.0.103; retained ordering controls follow this command checkpoint. See the
[ordering evidence](../plans/migration/evidence/06.2-category-order.md).

## Retained category screens in 06.2

Pure category form, tree and palette modules own editor mapping, complete review
snapshots, name filtering and scoped colors. Shared financial route, retained
modals/tree, icon controls and observers remain UI effects and use the platform
public boundary. All executable additions are classified, and all 188 pure files
meet four-metric 100% across 1,332 units. No dependency, migration or public
transport operation changes. Frontend advances to 0.0.103. The
[screen evidence](../plans/migration/evidence/06.2-category-ui.md) records final
browser, visual, static, session and smoke results and corrected findings.

## Atomic category editor in 06.2

The category editor extends existing pure command, receipt and immutable state
modules with complete reviewed child sets and overlapping-resource detection.
Shared migration `0129` owns the authoritative transaction; the existing platform
collection/journal remain the effect boundary. Both catalog-derived type files,
resource/access inventories and source classifications include the private helper.
No dependency, stored field, transport operation or archive format is added.
Retained screen composition follows the command checkpoint; frontend stays
0.0.102. Verification results are recorded in the category editor evidence.

## Retained account deletion dialog in 06.2

The [dialog checkpoint](../plans/migration/evidence/06.2-account-delete-ui.md)
ports the retained confirmation and adds typed English/Spanish copy and actual
SQL-backed browser coverage. No dependency, database field or archive format is
added. All 28 deletion browser cases, 38 account regressions, 24 retained visual
pairs, 1,307 units and seventeen final static/build/component tasks pass. All 183
pure files meet four-metric 100%; twenty mutation/recovery smoke cases pass.
Frontend advances to 0.0.102; category consumers
remain next.

## Transactional account deletion in 06.2

The [deletion checkpoint](../plans/migration/evidence/06.2-account-delete.md)
extends existing command/receipt/state contracts with strict tombstones and
replacement semantics. Shared migration `0128` adds one private helper, preserving
current public transport/grants and archive format. No dependencies or stored
fields are added. All 183 pure files meet four-metric 100% across 1,307 units;
984 platform cases, seventeen final static/build/component tasks and twenty
mutation/recovery smoke cases pass. The
150 selected SQL cases include fourteen synchronized races, and two additional
captured graphs pass actual native recovery materialization. The retained UI
remains next; frontend stays 0.0.101.

## Account deletion impact in 06.2

The [impact checkpoint](../plans/migration/evidence/06.2-account-deletion-impact.md)
adds one pure strict schema/correlation module and the platform's existing scoped
read orchestration. Shared migration `0127` adds a private dependency helper and
one authenticated public read. Both actual catalogs, routine/access inventories
and source classification are updated. All 183 pure files meet four-metric 100%
across 1,302 units; all 982 platform cases, 42 final database cases and twenty
mutation/recovery smoke cases pass. No dependency, stored field, archive format
or UI is introduced.

## Atomic account ordering in 06.2

The [ordering checkpoint](../plans/migration/evidence/06.2-account-order.md) adds
one pure filtered-drop helper and extends existing command, receipt and immutable
state contracts. Shared migration `0126` replaces existing routines without new
identities, grants or stored fields. It derives ranks under the same locks and
uses the existing batch event routine. All 182 pure files meet four-metric 100%
across 1,300 units; 91 selected SQL and 978 platform cases pass. All 38 account
browser cases and eight enabled-grid reference comparisons pass. Frontend advances
to 0.0.101. Replacement deletion and categories retain their phase owners.

## Retained account UI in 06.2

The [account screen checkpoint](../plans/migration/evidence/06.2-account-ui.md)
adds pure form mapping, default grid palette/search and bundled icon catalog
modules. Shared grid preferences retain strict inferred column types. Route,
modal, native input accessibility and grid persistence stay at the UI effect
boundary; current data and mutations use the existing platform-owned collection.
The source inventory classifies all new modules and browser fixtures. All 181
pure files meet the four-metric gate across 1,295 units. Hosted migration `0125`
extends the existing private archive validator without new objects or grants.
No dependency is added. Frontend advances to 0.0.100; complete executed results
and remaining ordering/deletion/category obligations are recorded in the evidence.

## Atomic account editor in 06.2

The [editor command checkpoint](../plans/migration/evidence/06.2-account-edit.md)
extends the existing pure account schema/receipt correlation and two existing
SQL routines. Migration `0124` is an authoritative effect. No dependency, table,
archive field or new transport operation is added. All 178 pure files meet the
four-metric gate across 1,284 units. All 69 selected SQL cases and 977 platform
integrations pass. Retained editor/grid composition remains next.

## Active account lifetime in 06.2

The [lifetime checkpoint](../plans/migration/evidence/06.2-account-lifetime.md)
adds one effect module for active budget ownership and extends the measured entry
policy for cursor resync/restore. Existing scoped journals, mutation pipeline,
subscription/convergence and cancellation boundaries remain shared. The account
collection exposes settlement for replacement admission; no slot limit changes.
There is no new dependency, stored schema, archive field or UI. All 178 pure files
meet the four-metric gate across 1,282 units. The complete 975-case platform run
and final 73-case affected run pass; retained screen composition remains next.

## Account mutation state in 06.2

The [account-state checkpoint](../plans/migration/evidence/06.2-account-state.md)
adds two pure modules for receipt correlation and immutable reconciliation/drafts,
plus effect modules for durable journal IO and scoped collection orchestration.
It reuses the shared mutation pipeline, command schemas, exact rank comparison and
integer monetary boundary. No dependency, stored schema or UI is added. All 178
pure files meet the four-metric gate, with 1,281 units and 954 platform cases passing.
The 36-case SQL run includes committed-response-loss recovery through the actual
adapter. Financial lifetime, convergence and retained UI composition remain next.

## Budget-entry ownership in 06.2

The [entry checkpoint](../plans/migration/evidence/06.2-budget-entry.md) separates
pure snapshot/destination decisions from concurrent read and session lifecycle
operations. It adds no dependency or stored data. The browser session owns one
entry controller; switch/close/disposal cancel old work and preserve adapter-slot
cleanup. All 176 pure files meet the four-metric gate, and all 937 platform cases
pass. Retained financial route, mutation and convergence consumers remain next.

## Financial collections in 06.2

The [read checkpoint](../plans/migration/evidence/06.2-budget-contents.md) adds one
pure collection-validation module, three scoped adapter methods and one shared
migration. Existing entity serializers, monetary/date schemas and operation
lifetimes remain authoritative. It adds no dependency, UI change or stored field.
All 175 pure files meet the four-metric gate; 1,275 units and 923 platform
integrations pass. Exact SQL inventories and both catalogs include the reads and
correct the prior omitted private grid validator. Financial entry and editable
account/category consumers remain next.

## Responsive toolbar in 06.2

The [toolbar checkpoint](../plans/migration/evidence/06.2-budget-toolbar.md) extracts
measured width decisions into a pure module. Observer, font and modal/focus
lifecycle stay at the UI effect boundary. It adds no dependency and reuses the
retained SASS and Ionic controls. The current 174 pure files pass all four 100%
metrics; 1,271 unit cases pass. Native browser coverage includes touch, keyboard,
live rights changes and existing form/grid regressions. Future financial routes
retain separate scoped read and mutation contracts.

## Retained grid dependencies and scoped layouts in 06.2

The [grid checkpoint](../plans/migration/evidence/06.2-budget-grid.md) adds
Community/React 36.3.0 for the retained budget consumer. Only ag-stack 36.3.0 and
ag-charts-types 14.3.0 are new transitive lock entries. All nine resolved runtime
packages are MIT, with retained notices in the static build and PWA cache; the
recorded advisory/deprecation review reports no selected findings. The current
React/TypeScript baseline is supported. The grid loads dynamically and registers
only required Community modules. Version-specific legacy SASS adaptations preserve
the reference geometry without a diagnostic overlay.

Two pure core modules own strict versioned column preferences and grouping/reorder
policy. Browser measurement and committed preference writes stay at the effect
boundary; hosted SQL independently validates archived layouts. Existing personal
formats remain compatible, and restore uses explicit device-preference adoption.
All 173 pure files meet unit-only per-file four-metric 100%; the evidence records
1,268 units, 911 integrations, final build checks and scoped browser proof. The
full JS/CSS output adds 1,074,707 raw bytes, including the separate grid chunk and
styles. Its code is absent from the static entry dependency graph; it is precached
for the PWA. This does not complete all financial consumers or release gates.

## Grouping projection and exact old receipts in 06.2

The [read checkpoint](../plans/migration/evidence/06.2-budget-sharing-reads.md)
requires saved grouping on current reads while preserving the exact historical
receipt shape. The collection withholds missing details and refreshes them through
the scoped adapter, including after an older in-flight read. The inventory adds one
migration effect; no dependency or UI changes. All 171 pure files meet the four-metric
gate. The retained grouped grid and scoped settings are next.

## Explicit grouping and compatible recovery in 06.2

The [storage checkpoint](../plans/migration/evidence/06.2-budget-sharing-storage.md)
adds authoritative Personal/Shared state and versioned strict recovery codecs.
Snapshots retain their original content version, old source rows remain unchanged,
and only destination projections supply the setting absent from version 1. No
library or UI changes. All 171 pure files retain per-file four-metric 100%; the
source inventory adds two migration effects and one database test. Budget consumers
and the grouped grid remain next. All eight replacement-browser recovery cases pass.

## Co-owner deletion and count projection in 06.2

The [ownership checkpoint](../plans/migration/evidence/06.2-budget-ownership.md)
adds one strict pure count contract and a shared owner-only read. Mutation-time
serialization prevents deletion racing a new owner; the retained bilingual warning
uses a bounded scoped read without treating it as authority. Both generated
catalogs and resource/access inventories include the routine. All 171 pure files
meet the four-metric gate. No table, archive format or dependency changes; frontend
is 0.0.97. Complete global-style visual fixtures repeat all 32 form/conflict/warning
comparisons. Explicit personal/shared state and the grouped grid remain next.

## Retained manual budget consumers in 06.2

The [form checkpoint](../plans/migration/evidence/06.2-budget-forms.md) adds one pure
name-feedback module, immutable full confirmed collection details, retained
create/edit/error controls and explicit conflict choices. Native browser tests
exercise committed SQL, repeated conflicts, uncertain replay, draft protection
and revocation. All 170 pure files meet the four-metric gate. Sixteen manual-row
and eight conflict-layout comparisons cover retained source geometry and styles.
No dependency, SQL object or archive format changes; frontend advances to 0.0.96.
The grouped grid, authoritative sharing state and D988 deletion rule remain next.

## Durable navigation controller in 06.2

The [controller checkpoint](../plans/migration/evidence/06.2-budget-navigation-session.md)
adds one pure state module, a scoped journal, a session controller and composition
coverage through the actual Auth/Realtime SDKs with synthetic peers. The hosted
same-session bootstrap refresh preserves concurrent reads while retaining revoked,
failed and stale-session fencing. All 169 pure files meet per-file four-metric
100%; platform, SQL and browser results remain separate measured evidence. No new
dependency or frontend UI is added. The retained grid and financial dialogs follow.

## Personal budget navigation in 06.2

The [navigation checkpoint](../plans/migration/evidence/06.2-budget-navigation.md)
adds one pure contract module, scoped platform operations and three SQL functions.
Existing personal settings/sort rows and portable serializers remain authoritative.
All 168 pure TypeScript files meet per-file four-metric 100%; actual SQL, platform
integration and mutation smoke remain separate evidence. Both generated catalogs
include the shared functions; native operation mapping is explicitly deferred.
No dependency or frontend UI changes. The original grid and financial consumers remain pending.

## Persisted hosted welcome in 06.1

The [welcome increment](../plans/migration/evidence/06.1-welcome.md) adds strict
portable completion contracts, required hosted bootstrap state, current-session
adapter validation and a hosted-only idempotent transaction. Existing settings,
personal revisions, receipts and backup entities are reused. Implemented settings
invalidations refresh prerequisites without remounting ready UI and discard
revoked or late session work. The retained welcome and feature-list components
use complete typed catalogs and the shared bounded modal/mutation boundaries.
All 167 pure files meet per-file four-metric 100%; actual SQL, platform integration
and browser evidence remains separate. No dependency or deployed resource is added.

## Hosted backup capacity admission in 05.4

`packages/core/src/backup-capacity.ts` owns the strict pure observation schema.
The existing provider parser and job contract consume it; the hosted job adapter
owns metric IO and fenced admission. Migration 0114 shares the effective 39 source
serializers between estimation and capture through a private view, with unchanged
portable schemas and no new public table or signature. Resource and access
inventories include the view and private estimate routine. English/Spanish errors
advance the frontend to 0.0.93. No dependency changes are required.

All 1,237 unit cases across 148 files pass. All 165 pure TypeScript files meet
per-file unit-only 100% statements, branches, functions and lines, totaling
3,919/3,142/821/3,627. The [capacity contract](hosted-capacity.md) defines observation
freshness, transactional checks, the estimate and its allocation limits.

## Production recovery runtime in 05.5

The [production recovery runtime](../plans/migration/evidence/05.5-recovery-runtime.md) bundles the
selected-file Worker and pinned image decoder with the website/PWA. Exact package,
asset and notice verification pass. Both browsers recover real saved archives with
the built decoder; offline byte checks and update controls pass after a bounded
static-cache correction. Localized restore, durable completion/device adoption and
combined native SQL/image evidence remain required. Continue without GCP or desktop.

Seven new wiring, effect and fixture sources bring inventory to 1,118. The pinned
image decoder gains exact package/lock/asset verification and its unchanged upstream
notices. All 1,203 units/141 files pass; all 158 pure files retain per-file four-metric
100%, totaling 3,747 statements, 2,962 branches, 795 functions and 3,462 lines.
No dependency version or database schema changes. Frontend advances to 0.0.88.

## Grouped recovery composition in 05.5

The [grouped recovery controller](../plans/migration/evidence/05.5-grouped-restore.md) processes selected
files sequentially, renews every stage through review and projects the whole group
before image upload. Explicit destination settings, notifications and device choices
remain independent. All 58 affected integrations and 57 focused SQL checks pass,
including durable publication of 130 accounts. Production decoder packaging, native
SQL/image composition and localized recovery remain required. Continue website/PWA
implementation without GCP or desktop prerequisites.

Seven new policy, effect, migration and fixture sources bring inventory to 1,111.
All 1,202 units across 141 files pass; all 158 pure files meet per-file four-metric
100%, totaling 3,744 statements, 2,949 branches, 793 functions and 3,459 lines.
The additive hosted device-preference read changes no tables, columns or dependencies.
Frontend remains 0.0.87; production UI wiring is the next increment.

## Disposable selected-file recovery in 05.5

The [disposable recovery Worker](../plans/migration/evidence/05.5-recovery-worker.md) verifies one
selected File per attempt, streams rows under the current session and binds a
separate image pass to the first authenticated manifest. Native Chromium/WebKit
controls cover saved files, retry, cancellation, transfer erasure and exact cleanup.
Production decoder packaging, whole-group SQL/image composition and localized
recovery remain required. Continue website/PWA implementation without GCP or desktop.

Nine new effect, policy and fixture modules bring inventory to 1,104. The shared
image decoder retains one implementation and its server compatibility entry. All
1,194 units/140 files pass; all 157 pure files meet per-file four-metric 100%, with
3,692/2,914/786/3,408 statements/branches/functions/lines. No dependency, database
schema or UI version change is included.

## Renewable restore coordination in 05.5

The [renewable restore coordinator](../plans/migration/evidence/05.5-restore-coordinator.md) binds
staged archives to the current session, appends exact bounded chunks and resumes
per-stage projection from committed progress. Real local SQL composes a 130-account
budget and personal settings into one durable atomic restore, confirmed by readback.
Full Worker/group orchestration, verified image delivery and localized recovery
remain required. Continue website/PWA implementation without GCP or desktop.

Six new effect/fixture modules bring the inventory to 1,095. Pure policies extend
existing measured modules; all 156 retain per-file four-metric 100%, with
3,630/2,846/776/3,349 statements/branches/functions/lines. No dependency, database
schema or UI version change is included.

## Ordered streamed recovery in 05.5

The [ordered recovery increment](../plans/migration/evidence/05.5-restore-image-order.md) validates
all source rows before processing any image, using bounded encrypted descriptors.
A cooperative projection boundary preserves cancellation and original failures.
All 44 affected integration cases and sixteen native delivery cases pass locally.
Full SQL restore composition, grouped selection, durable completion and the recovery
screen remain required. Continue website/PWA implementation without GCP or desktop.

The existing platform orchestration owns these effects. Inventory remains 1,089;
all 156 pure files retain per-file four-metric 100%. No dependency, schema, new
production module or UI version change is required.

## Localized personal export and native delivery in 05.5

The [localized personal export increment](../plans/migration/evidence/05.5-personal-export-ui.md)
adds the signed-in English/Spanish export dialog, explicit device preferences,
passphrase recovery preparation and bounded service-worker registration. Both
browsers save actual encrypted attachments that independently recover all thirteen
personal SQL kinds and images after capture removal. Retry, cancel and modal closure
revoke native offers and release staging files. Full streamed restore, budget export
controls and pending-job startup recovery remain required. Continue website/PWA work
without GCP or desktop prerequisites.

The existing archive-delivery pure module now checks exact app-worker scope,
script and activation. Platform effects own registration and transient UI state.
The fixture gateway uses the existing OpenSSL system utility for disposable local
certificates; no package dependency or production TLS policy changes. Source
inventory is 1,089; frontend is 0.0.87. All 1,180 units/139 files pass; 156 pure
files retain per-file four-metric 100%, totaling 3,588 statements, 2,798 branches,
769 functions and 3,309 lines. All 144 affected integrations/fourteen suites pass.
Whole-phase acceptance remains open; final evidence records each gate.

## Disposable personal export Worker in 05.5

The [disposable personal export Worker increment](../plans/migration/evidence/05.5-personal-export-worker.md)
connects active-session capture and image reads to a dedicated archive Worker.
Only validated requests, image bytes and encrypted recovery material cross the
boundary. Actual browser delivery survives capture release, stops on session end
and terminates the Worker after bounded cleanup. Source/key correlation, message
ordering and original budget behavior remain enforced. Localized save/download and
full restore screens remain required. Continue website/PWA work without GCP.

One new pure module owns strict Worker messages and exact job, source, request and
recovery-key correlation. All 156 pure files meet per-file 100% statements, branches,
functions and lines, with 3,584/2,794/768/3,305 covered units. All 1,179 unit cases
across 139 files pass. Source inventory is 1,081; catalog remains 104 tables/1,051
columns; portable kinds/references 48/144; licenses 1,271; frontend 0.0.86.
No new dependency, SQL migration or product copy is introduced.

## Current-session personal image reads in 05.5

The [current-session personal image increment](../plans/migration/evidence/05.5-personal-image-download.md)
connects captured image reads to active Auth credentials, strict signed destinations,
bounded verified bytes and session cancellation. An actual disposable SQL capture
now composes all thirteen personal kinds and images into an encrypted archive, then
independently recovers exact bytes after confirmed capture disposal. Worker delivery,
streamed restore ordering and localized recovery UI remain required. Continue
website/PWA implementation without GCP or desktop prerequisites.

Pure signed-response validation binds origin, object, captured metadata and expiry.
Shared image verification clears its owned copy after signature/hash refusal while
preserving caller ownership. All 155 pure files meet per-file 100% statements,
branches, functions and lines: 3,546/2,750/762/3,268 covered units. All 1,175 unit
cases across 138 files pass. Source inventory is 1,071; catalog remains 104 tables/
1,051 columns; portable kinds/references 48/144; licenses 1,271; frontend 0.0.85.
No new dependency, migration or product copy is introduced.

## Personal archive composition in 05.5

The [personal archive assembly increment](../plans/migration/evidence/05.5-personal-archive-writer.md)
composes captured personal rows and images into encrypted portable archives using
bounded memory and encrypted temporary descriptors. Budget and personal exports
share browser ownership, complete ZIP receipt verification and session-scoped
retained reads. Independent passphrase recovery verifies exact source bytes and
catalog boundaries. Current image transport, delivery UI and streamed recovery
composition remain required. Continue website/PWA work without GCP or desktop.

Two new pure modules own exact source accounting/root construction and bounded
fixed-shape personal image row framing. Effects own capture reads, age encryption,
reverse catalog composition and shared browser archive ownership. All 155 pure
files meet per-file four-metric 100%, with 3,522/2,740/759/3,247 covered statements,
branches, functions and lines. All 1,168 units/138 files pass. Source inventory is
1,068; catalog remains 104 tables/1,051 columns; portable kinds/references 48/144;
licenses 1,271. Frontend advances to 0.0.84. No dependency or migration changes.

## Encrypted temporary descriptors in 05.5

The [encrypted temporary descriptor increment](../plans/migration/evidence/05.5-personal-part-spool.md)
adds bounded, authenticated browser scratch storage for personal archive catalogs.
Only encrypted descriptors reach disk; a disposable key binds each record to its
capture and position. Native storage errors remain specific after cancellation,
and owned plaintext copies are cleared after encryption. Complete personal archive
assembly, captured images, delivery and localized recovery UI remain required.
Continue website/PWA implementation without GCP or desktop prerequisites.

One new pure module owns bounded descriptor schemas, authenticated context, nonce
construction and reverse framing. Effectful modules own native crypto, bounded IO
and browser job composition. All 153 pure files meet per-file four-metric 100%,
with 3,466/2,690/753/3,195 statements/branches/functions/lines. All 1,160 units/136
files pass. Source inventory is 1,058; catalog remains 104 tables/1,051 columns;
portable kinds/references 48/144; licenses 1,271. Frontend advances to 0.0.83.
No dependency, database migration or product copy changes.

## Personal export lifetime in 05.5

The [personal export lifetime increment](../plans/migration/evidence/05.5-personal-export-session.md)
connects captures to the active browser session, renews before use and during long
work, and attempts bounded disposal afterward. Budget and personal exports share
one lifetime manager while retaining separate validated data contracts. Sign-out,
clock changes, stale replies and changed capture metadata stop work. All 78 affected
integration cases and the real SQL adapter round trip pass. Continue encrypted
personal archive composition and localized recovery UI without GCP or desktop.

The common effectful lifetime manager preserves scoped admission, conservative
wall/monotonic deadlines, bounded renew/release calls and guaranteed slot cleanup.
Pure renewal validation binds every immutable capture field and all content counts.
All 152 pure files retain four-metric per-file 100%, with 3,431/2,678/746/3,161
covered statements/branches/functions/lines. Source inventory is 1,052; catalog
remains 104 tables/1,051 columns, portable kinds/references 48/144 and licenses 1,271.
Frontend advances to 0.0.82. No dependency, database migration or product copy changes.

## Immutable personal export in 05.5

The [immutable personal export increment](../plans/migration/evidence/05.5-personal-export-capture.md)
adds current-user capture, durable exact retry, image holds and bounded reads,
renewal and disposal. Scheduled cleanup reuses the existing restore maintenance
path. Shared contracts verify source identity, cursors, checksums and byte counts;
the web data capability cancels on session changes. All 154 affected SQL cases
and 61 transport/orchestration cases pass. Encryption, browser delivery and complete
localized recovery screens remain required. Continue website/PWA work without GCP.

Migration 0110 adds three closed private tables, five private helpers and one
current-user RPC. The existing scheduled housekeeping function handles both restore
and personal export disposal. Catalog counts are 104 tables and 1,051 columns;
portable kinds/references remain 48/144. Source inventory is 1,049; licenses 1,271.
All 152 pure files meet per-file 100% statements/branches/functions/lines, with
3,425/2,668/744/3,155 covered units. Frontend advances to 0.0.81 for the shared web
capability. No dependency or new product copy is introduced.

## Personal export source in 05.5

The [personal export source increment](../plans/migration/evidence/05.5-personal-export-source.md)
adds exact fixed serializers for all thirteen personal kinds and current-session
source validation. Explicit device language, locale, appearance and text scale can
be copied into archive settings without changing live settings. Operational backup
objects are excluded; unsupported documents and credential-bearing provider fields
are refused. Immutable capture, image holds, bounded public reads, encryption and
browser delivery remain required. Continue website/PWA work without GCP or desktop.

Migration 0109 adds three private helpers with no application/service grants.
The existing set-of-JSONB catalog contract carries lossless row envelopes; explicit
serializer coverage binds every retained personal column to the portable inventory.
Source inventory is 1,042. Table/column counts remain 101/1,029; portable kinds and
references remain 48/144. All 150 pure TypeScript files retain per-file four-metric
100% coverage. Frontend remains 0.0.80 because this private SQL increment changes
no browser runtime or UI. No dependency or product copy is added.

## Restored-image service in 05.5

The [restored-image service increment](../plans/migration/evidence/05.5-restore-image-api.md) connects
bounded browser uploads to current-user preparation, actual stored-byte decoding,
service-only evidence and current-user confirmation. Browser metadata cannot mark
an image verified. The initial image deadline survives concurrent staging renewal;
publication remains separate and atomic. Verification results are recorded in the
increment. Personal export/device choices, streamed recovery and localized recovery
screens remain required. Continue website/PWA work without GCP or desktop gates.

Migration 0108 adds one private evidence column, one private helper and three
narrow RPCs. The fifth Edge entry composes existing decoder, Storage, credential,
response and image-worker utilities. The browser session exposes scoped restoreImages
uploads. Source inventory is 1,040; catalog 101 tables/1,029 columns; pure inventory
150 files; licenses 1,271. Frontend advances to 0.0.80. No new dependency is added.

## Durable restore jobs in 05.5

The [durable restore job increment](../plans/migration/evidence/05.5-restore-jobs.md) accepts a
current-session commit and executes through the existing SQL scheduler after the
browser closes. Publication and successful job settlement share one transaction;
current session, membership, instance, selection, preferences and claim deadlines
remain mandatory. The shared platform exposes strictly correlated admission and
completion. Compatibility and final browser evidence are recorded in the increment.
Image-service composition, personal export/device preferences and complete localized
recovery UI remain required. Continue website/PWA work without GCP or desktop gates.

Two private operational tables add fourteen catalog columns and are explicitly
excluded from portable archives. Three private invokers and two authenticated
entry points retain exact privilege inventories. Restore-specific authority uses
an actual transaction context and captured session; global mutation identity is
unchanged. The shared core result contract joins job identity, owner, progress and
publication correlation. All 150 pure files meet per-file four-metric 100% coverage.
Frontend is 0.0.79; licenses remain 1,271 and local database types are unchanged.

## Restore lease deadlines in 05.5

The [restore lease deadline fix](../plans/migration/evidence/05.5-restore-lease-fencing.md) preserves
original expiry through append and whole-selection renewal. An operation that
crosses that deadline rolls back its extension and staged writes. Both original
counterexamples now refuse; all 158 affected SQL cases pass. Durable restore jobs
and complete browser composition remain required. Continue website/PWA work
without GCP or desktop prerequisites.

Migration 0106 changes existing SQL bodies without adding routines or tables.
All 149 pure files retain per-file four-metric 100% coverage. Catalog counts remain
99 tables/1,014 columns, license entries 1,271 and frontend version 0.0.78.

## Restore session authority in 05.5

The [restore session authority fix](../plans/migration/evidence/05.5-restore-session-fencing.md)
serializes Auth session changes with current identity checks and rejects expiry
by actual wall-clock time during long restore statements. A reproduced stale
snapshot previously retained access after session deletion; the corrected control
refuses it. Existing mutation authorization is preserved, and maintenance can
still discard expired stages after user session loss. Final compatibility proof
is recorded in the increment evidence. Continue durable restore jobs and browser
composition without GCP or desktop gates.

One private invoker checks the current session's wall-clock expiry after existing
mutation authorization. Restore begin, require, selection, user disposal and
publication reuse it. An Auth session statement trigger extends the established
identity lock to session insertion, updates and deletion. The installed lock
inventory remains exact. No table, portable content, dependency or UI copy changes.
All 149 pure files retain per-file four-metric 100% coverage. Frontend version stays
0.0.78; catalog 99 tables/1,014 columns and license inventory 1,271 are unchanged.

## Authenticated staging API in 05.5

The [authenticated staging API](../plans/migration/evidence/05.5-restore-staging-api.md) exposes bounded
row upload, immutable selection, projection, review, progress, renewal and disposal
through the shared platform adapter. Current membership and stage ownership remain
mandatory; private image attestation and publication stay closed. Strict portable
schemas correlate responses and retain exact preference versions. SQL, transport
and final artifact verification are recorded in the increment evidence. Durable
commit authorization, image-service composition, personal export and localized UI
remain required. Continue website/PWA implementation without GCP or desktop gates.

The only added SQL routine is the authenticated definer fn_restore_stage, hardened
to pg_catalog and composing existing private helpers. The 99-table/1,014-column
catalog and all 48 portable kinds/144 references remain unchanged. One new pure
module validates requests/results and bounded progress; the shared data adapter
owns session cancellation, deadlines, admission and cleanup. All 149 pure files
reach per-file 100% statements/branches/functions/lines (3,360/2,598/732/3,090).
Frontend version is 0.0.78; dependencies and 1,271 license entries are unchanged.

## Atomic private publication in 05.5

The [atomic publication increment](../plans/migration/evidence/05.5-restore-publication.md) commits
restored native rows, fresh owner access, explicit personal choices, revisions,
durable replay receipts and staging disposal together. Receipts survive cleanup
without regranting access. Browser session invalidation rehydrates server state;
device preference archive composition remains separate. All 26 publication cases
pass; corrected catalog/constraint checks pass 69 cases after two inventory findings.
Original wide-run failures remain recorded. Current-session public restore/jobs,
personal export and localized UI remain required. Continue website/PWA work without
GCP or desktop gates, through verified checkpoints and compaction.

One private invoker publisher and its eight-column durable operational receipt
advance the catalog to 99 tables/1,014 columns. The receipt is explicitly excluded
from portable content, which remains 48 kinds and 144 retained references. Private
restore routines number 41 and tables ten; all application/service grants remain
closed. The shared change-kind schema adds restore, with SQL delivery/cursor and
browser rehydration consumers. All 148 pure files individually reach 100% statements,
branches, functions and lines (3,316/2,540/722/3,048). UI advances to 0.0.77; licenses
remain 1,271 and local types unchanged. No dependency or external service is added.

## Explicit preference decisions in 05.5

The [explicit preference decision guard](../plans/migration/evidence/05.5-restore-preference-decisions.md)
binds both keep/use-backup choices to current destination settings and selected
recovery stages. Missing rows and unversioned notification kinds are covered by the
same transaction lock. Timestamp hashing is canonical across database timezones.
No preference is written or publication granted by a review alone. All 194 corrected SQL cases across twelve suites and eighteen browser smoke cases
pass, along with static and artifact checks. Original failures remain in evidence. Atomic publication, personal export, current-session restore/jobs
and localized UI remain required. Continue website/PWA work without GCP.

Two private invoker helpers and three hosted statement locks reuse the existing
identity serialization boundary. The private restore function inventory reaches 40. No pure implementation changes: all 148 pure files reach per-file 100% statements,
branches, functions and lines, totaling 3,316/2,540/722/3,048. Hosted tables/columns
remain 98/1,006, UI 0.0.76 and licenses 1,271. Local types remain unchanged.

## Shared native restore writer in 05.5

The [shared native writer](../plans/migration/evidence/05.5-restore-native-materialization.md) gives
rollback validation and later publication one 43-kind database write/check path.
Every financial invariant, retained-value comparison, cycle completion and current
selected authority check remains. Private execution is closed to application roles.
All 375 SQL cases across 26 suites and eighteen browser smoke cases pass, along
with static, package and artifact gates. Actual evidence and hashes are retained.
Atomic publication, preference conflict decisions, personal export, current-session
restore/jobs and localized recovery UI remain required. Continue website/PWA work
through verified checkpoints without GCP or deferred desktop gates.

One private invoker helper is added, taking the private restore routine inventory
from 37 to 38 without role grants. No pure implementation changes: all 148 pure
files pass 100% statements/branches/functions/lines, totaling
3,316/2,540/722/3,048. Tables/columns remain 98/1,006. UI remains 0.0.76 and license
entries 1,271. Hosted types regenerate for the helper; local types remain unchanged.

## Interrupted source operations in 05.5

The [interrupted-operation checkpoint](../plans/migration/evidence/05.5-restore-operation-state.md)
returns archived active work to resumable data states without creating jobs. Counts,
prior completed images and source history remain. After a fixture currency-guard
correction, all twelve state controls and 54 compatibility checks pass on unchanged
production bytes; the wide run's 213 passes/one failure remain recorded. All 1,136
units and 148 per-file pure coverage gates pass. D841–D843 are resolved. Atomic
publication and export/UI composition remain required. Continue website/PWA work
without GCP through verified checkpoints and compaction.

Two existing private projection functions normalize only source execution states.
No pure implementation, table, routine or privilege is added. All 148 pure files
retain 100% statements/branches/functions/lines: 3,316/2,540/722/3,048. Catalog
columns/tables and both type outputs remain unchanged. UI stays 0.0.76, private
restore routines 37 and license entries 1,271.

## Retained theme appearance in 05.5

The [theme checkpoint](../plans/migration/evidence/05.5-restore-theme-data.md) preserves complete
light/dark appearance, exact typography values and safe color/font syntax. All 156
SQL cases/twelve suites pass after D840's qualified-column correction; all 1,136
units and 148 pure-file four-metric coverage gates pass. The PWA gate passes thirteen
cases with its one existing Chromium-only installation check skipped in WebKit,
including four new browser color controls. D839's CSS-whitespace mismatch is fixed.
Restore publication and export/UI composition remain required. Continue website/PWA
implementation without GCP through checkpoints and compaction.

Two pure modules define color/font values and complete theme data; exact private SQL
rechecks them before personal projection. All 148 pure files reach 100% statements/
branches/functions/lines: 3,316/2,540/722/3,048. Catalog tables/columns remain 98/1,006;
local types, private restore routine count 37, UI 0.0.76 and 1,271 licenses stay.

## Retained system-message text in 05.5

The [system-message checkpoint](../plans/migration/evidence/05.5-restore-system-messages.md)
retains optional literal title/message text and refuses unsupported action or
authority fields. All 104 SQL cases across eight suites and 1,062 units pass;
146 pure files meet per-file four-metric 100%. All fifteen retained notification
kinds now have semantic payload validation. Appearance, atomic publication and
export/UI composition remain required. Continue website/PWA implementation without
GCP through checkpoints and compaction.

One pure schema and a private immutable SQL validator preserve literal text with
no action defaults or authority. All 146 pure files reach 100% statements/branches/
functions/lines: 3,276/2,509/714/3,012. Catalog tables/columns remain 98/1,006; local
types, private restore routine count 37, UI 0.0.76 and 1,271 licenses stay unchanged.

## Retained event notices in 05.5

The [event-notice checkpoint](../plans/migration/evidence/05.5-restore-notification-notices.md)
validates thirteen retained notice kinds, keeps actor/invitation history inactive
and maps bank connections only within selected source budgets. The 139-case SQL
run has 138 passes and one test-arrangement failure; all seventeen corrected
personal-projection cases pass on unchanged production bytes. All 139 cases have
passing evidence across those runs. D838 is resolved. All 1,035 units pass and
145 pure files meet per-file four-metric 100%. System messages, appearance data,
publication and export/UI composition remain required. Continue website/PWA work
without GCP through verified checkpoints and compaction.

One pure discriminated schema and exact SQL validate thirteen event bodies. A
private selected-source projector maps bank references while preserving inactive
history and original JSON text when values are unchanged. All 145 pure files reach
100% statements/branches/functions/lines: 3,271/2,507/713/3,008. Tables/columns stay
98/1,006; local types, UI 0.0.76 and 1,271 license entries remain unchanged. Private
restore routines advance to 37 with every hardening/role-denial assertion retained.

## Retained notification digests in 05.5

The [bill-due digest checkpoint](../plans/migration/evidence/05.5-restore-notification-digest.md)
retains exact per-currency totals and maps selected budget/flow references while
keeping unavailable or historical references inactive. The initial 126-case SQL
run has 123 passes/three fixture-ID failures; all ten corrected digest controls
pass on unchanged production bytes, giving all 126 cases passing evidence across
the retained runs. All 1,030 units pass and 144 pure files meet four-metric 100%.
D837 is resolved. Other notifications, appearance data, publication and export/UI
composition remain required. Continue website/PWA work without a GCP dependency.

One pure module validates bill snapshots and totals. Exact SQL validates currencies
and groups, and a private selected-source projector preserves inactive references.
All 144 pure files individually reach 100% statements/branches/functions/lines:
3,260/2,505/712/2,998. Tables/columns remain 98/1,006; local types, UI 0.0.76 and
1,271 locked license entries remain unchanged. The private restore routine count
advances to 36 with all grant and hardening assertions preserved.

## Saved provider preferences in 05.5

The [provider preference checkpoint](../plans/migration/evidence/05.5-restore-provider-preferences.md)
retains provider/model choices without credentials, endpoint configuration or
capability authority. All 116 SQL cases across nine suites and 985 units pass;
143 pure files meet per-file four-metric 100%. D836's trailing-newline mismatch is
resolved. Notification bodies, appearance data, publication and export/UI composition
remain required. Continue website/PWA implementation without a GCP prerequisite.

One pure schema and one private SQL validator preserve configuration choices without
reconnecting providers. All 143 pure files individually reach 100% statements,
branches, functions and lines: 3,230/2,487/706/2,970. Catalog tables/columns remain
98/1,006; local types, UI 0.0.76 and 1,271 locked license entries remain unchanged.

## Saved chart preferences in 05.5

The [chart preference checkpoint](../plans/migration/evidence/05.5-restore-chart-preferences.md)
adds strict retained chart choices and shared source-budget/account mapping with
planner columns. Historical references remain inactive. All 208 SQL cases across
thirteen suites and 926 units pass; 142 pure files meet per-file four-metric 100%.
D835's migration parser failure is resolved. Provider choices, notification bodies,
appearance data, publication and export/UI composition remain required. Continue
website/PWA implementation through checkpoints without a GCP dependency.

Two pure modules provide chart choices and shared account-reference validation;
planner reuses the latter without changing its contract. Exact private SQL preserves
layout/visibility facts and dispatches both reference families through shared mapping.
Tables/columns remain 98/1,006; local types stay unchanged. All 142 pure files reach
100% statements/branches/functions/lines: 3,221/2,485/704/2,962. UI stays 0.0.76 and
licenses stay 1,271. No external provider call or current model-capability claim is
introduced.

## Saved planner preferences in 05.5

The [planner preference guard](../plans/migration/evidence/05.5-restore-planner-preferences.md)
retains layout choices and maps account columns through explicitly selected source
budgets. Deleted columns receive durable inactive markers, including across later
restores. The wide SQL run records 195 passes and one stale routine-count assertion;
all 28 corrected planner/staging controls pass on unchanged production bytes. All
891 units pass; 140 pure files meet per-file four-metric 100%. Chart and other
personal JSON, publication and export/UI composition remain required. Continue
website/PWA implementation without GCP through checkpoints and compaction.

One pure module retains optional planner/forecast/grid choices with source-scoped
account columns and explicit historical variants. Private exact-JSON SQL shares
one account-reference inventory between historical allocation and personal
projection. A private resolver binds exactly one selected source budget. Tables/
columns remain 98/1,006; local types stay unchanged. All 140 pure files individually
reach 100% statements/branches/functions/lines: 3,200/2,473/701/2,942. UI stays
0.0.76 and licenses stay 1,271. D833's durable inactivity and D834's exact routine
inventory are resolved without weakening private privilege assertions.

## Saved display preferences in 05.5

The [saved display preference guard](../plans/migration/evidence/05.5-restore-display-preferences.md)
retains optional text scale and typed budget destinations without inventing defaults
or accepting arbitrary routes. Native validation rechecks exact settings; current
live settings remain untouched. All 138 affected SQL checks and 862 units pass;
139 pure files meet per-file four-metric 100%. Planner/chart/provider/notification/
appearance semantics, publication and export/UI composition remain required.
Continue website/PWA implementation without GCP through checkpoints and compaction.

One pure module defines strict saved display preferences and supported report IDs.
The existing frontend preference schema reuses its identical text-scale bound.
Private SQL validates the original JSON and guards personal projection/native
revalidation. Tables/columns remain 98/1,006; local types remain unchanged. All
139 pure files individually reach 100% statements/branches/functions/lines:
3,176/2,454/700/2,921. UI stays 0.0.76, with no behavior/copy change; licenses remain
1,271. This does not connect current browser-local preferences to personal export
or add navigation UI. No new defect is found.

## Retained receipt proposal validation in 05.5

The [retained receipt proposal guard](../plans/migration/evidence/05.5-restore-receipt-proposals.md)
validates complete versioned review facts and consistently remaps every embedded
category, flow and schedule reference. Selected live resources reuse destination
IDs; deleted resources and original authors remain inert. All 245 affected SQL
checks and 841 units pass; 138 pure files meet per-file four-metric 100%. Other
personal JSON and atomic publication remain required. Continue website/PWA work
without GCP, including after checkpoints and compaction.

One pure module defines complete retained proposal facts and internal reference
rules. Historical labels reuse the existing database-text rule without trimming.
Private exact-JSON SQL validates proposals, enumerates references once, extends
historical mapping and recomputes projected bodies during native validation.
Catalogs preserve 98 tables/1,006 columns; the local catalog is unchanged. All 138
pure files individually reach 100% statements/branches/functions/lines:
3,168/2,452/699/2,914. UI remains 0.0.76; licenses remain 1,271. D832 records and
resolves the initially unsupported anonymous record return using the existing
set-of-JSONB catalog boundary.

## Saved import interpretation in 05.5

The [saved import interpretation guard](../plans/migration/evidence/05.5-restore-import-options.md)
validates explicit versioned CSV/OFX/QFX settings before restore projection and
native revalidation. Format/source mismatches, ambiguous financial columns,
unsafe counters and unknown authority fields fail atomically. Empty settings stay
unspecified, while generic archive capture remains lossless. All 191 affected SQL
checks and 808 units pass; 137 pure files meet per-file four-metric 100%. Other
retained JSON and atomic publication remain required; continue website/PWA work.

One pure module defines the versioned retained interpretation and source context
binding. Private SQL independently validates exact JSON values before projection;
raw backup capture/framing remains unchanged. The generated hosted catalog adds only
the private helper; table/column totals stay 98/1,006 and the local catalog stays
unchanged. All 137 pure files pass individual 100%: 3,114 statements, 2,404 branches,
694 functions and 2,862 lines. UI remains 0.0.76; licenses remain 1,271.

## Retained closeout validation in 05.5

The [retained shopping closeout validation](../plans/migration/evidence/05.5-restore-closeout.md)
preserves original item names and exact decimal quantities independently of live
item edits. Shared TypeScript and private PostgreSQL rules reject malformed,
unsafe or unrecognized snapshot facts before projection commits and during native
revalidation. All 161 affected SQL checks and 803 units pass; all 136 pure files
meet per-file four-metric 100%. Other retained JSON semantics and atomic publication
remain required. Continue website/PWA implementation without GCP.

The shared exact-quantity scalar preserves decimal text with at most eight fractional
places within the existing positive-quantity domain. The closeout schema contains
only the complete frozen item name and nullable original quantity. Its private SQL
counterpart guards projection and is rechecked by complete native validation. No
user/service execution authority is added. Hosted tables/columns stay 98/1,006;
local catalog is unchanged. Coverage spans 136 pure files: 3,091 statements,
2,388 branches, 691 functions and 2,839 lines at individual 100%. UI remains 0.0.76
and licenses 1,271. Existing unrelated defects retain their status.

## Scheduled restore maintenance in 05.5

The [scheduled restore maintenance](../plans/migration/evidence/05.5-restore-housekeeping.md)
uses the existing authenticated worker to purge at most 256 private staging records
and clean one retired image per invocation. Service selection excludes active
restores and accepts no caller-selected identity. Independent maintenance uses
explicit elapsed/UTC clocks and a four-request concurrency bound. Local SQL,
HTTP, unit/coverage and browser checks verify this increment; complete restore
publication and its user interface remain required. Continue website/PWA work
without GCP.

Two pure modules define the fixed purge request, bounded result, destination and
private summary. Two effect modules compose trusted HTTP and one purge/cleanup
step. The existing Edge dispatcher uses these without a new endpoint or scheduler.
Hosted tables/columns stay 98/1,006; the local catalog is unchanged. All 134 pure
TypeScript files pass unit-only per-file 100%: 3,085 statements, 2,386 branches,
689 functions and 2,833 lines in 800 units across 120 files. UI stays 0.0.76;
licenses stay 1,271.

## Fenced retired image service in 05.5

The [retired-image cleanup service](../plans/migration/evidence/05.5-restored-image-cleanup.md)
composes fenced SQL claims with exact Storage deletion and object-specific absence
readback. Late uploads remain eligible for another sweep; live published metadata
and active reservations remain protected. All 796 units, 604 platform integrations
and 84 affected SQL checks pass, with all 132 pure files individually at four-metric
100%. Scheduled invocation, retained JSON semantics and atomic restore publication
remain required. Continue website/PWA implementation without GCP.

A narrow service-only maintenance RPC exposes strict claim/finish operations over
the existing private image cleanup state. No table/column count changes; hosted
inventory remains 98/1,006 and local catalog remains unchanged. Two pure modules
bind cleanup authority and fixed destinations; two platform effect modules compose
one deletion with exact absence and finish checks. Coverage now spans 132 pure files:
3,077 statements, 2,380 branches, 687 functions and 2,826 lines at per-file 100%.
UI remains 0.0.76 and licenses 1,271.

## Actual restored image bytes in 05.5

The [restored-image byte pipeline](../plans/migration/evidence/05.5-restored-image-bytes.md) composes
private reservations, immutable uploads, actual stored-byte decoding and exact SQL
verification receipts. Lost replies, cancellation and revocation preserve recoverable
state and cleanup ownership. All 789 units pass, with all 130 pure files at per-file
four-metric 100%; 595 platform integrations and the affected real SQL controls pass.
Cleanup service composition, remaining JSON semantics and atomic publication remain
required. Continue website/PWA implementation without GCP.

Two new pure modules bind selected work/receipts and fixed Storage requests; two
platform effect modules coordinate actual validation and immutable upload/readback.
Shared metadata comparison and service exchange remain the single existing rules.
The platform owns decoder fixture initialization. Hosted catalog remains 98/1,006,
UI 0.0.76 and licenses 1,271. Actual coverage now spans 130 pure files, with 3,042
statements, 2,351 branches, 681 functions and 2,797 lines individually at 100%.

## Private restored-image lifecycle in 05.5

The [private restored-image protocol](../plans/migration/evidence/05.5-portable-restore-images.md)
reserves allocated file IDs without publishing metadata, binds exact trusted image
attestations and retains cleanup identities after cancellation. Retired IDs cannot
be reused while late storage deletions may still finish. Complete byte-upload/runtime
composition, remaining JSON semantics and atomic publication remain required.
Continue website/PWA implementation without GCP.

Two private hosted RLS tables record reservations and permanent cleanup identities.
Eight private invoker routines and one hardened file-insert trigger bind metadata,
authority, completion, cleanup fencing and non-reusable IDs. The existing file
statement lock now includes insert while preserving update and delete coverage.
Hosted inventory is 98 tables/1,006 columns; local catalog remains unchanged.
All 128 existing pure sources retain byte-identical prior four-metric 100% proof.
UI remains 0.0.76 and the license inventory remains 1,271.

## Actual native financial restore trial in 05.5

The [native financial trial](../plans/migration/evidence/05.5-native-restore-trial.md) exercises actual
financial tables, triggers, deferred relationships and shared calculations, then
rolls back every trial write. All 208 affected SQL checks pass. Exact retained values,
permanent currency guards and complete selected dependencies must survive native
application. Images, remaining JSON semantics and atomic publication still require
completion. Continue website/PWA implementation without GCP; a successful trial is
not a publication receipt or complete recovery acceptance.

Two private hosted invoker routines define the fixed 43-kind insertion order and
perform the rollback-only trial. No tables or columns change. Hosted inventory stays
96/991, local catalog unchanged, UI 0.0.76 and licenses 1,271. All 128 pure files retain
unchanged prior four-metric 100% proof. Native personal settings/inbox publication,
verified image storage and full restore transport remain separate required work.

## Personal projection and selected graph validation in 05.5

The [personal projection increment](../plans/migration/evidence/05.5-portable-personal-projection.md)
projects all thirteen personal kinds through the shared durable receipt protocol.
Selected budgets and personal dependencies validate as one native graph. Unavailable
notification budget links and all original invitations survive as inert history,
without recreating users, invitations or access. Financial trigger validation,
remaining JSON semantics, verified images and atomic publication remain required.
Continue website/PWA implementation without GCP; no complete recovery row advances.

Two nullable inert notification fields extend the shared catalog with exclusive
live/historical alternatives. Five private hosted routines share projection and
validate complete selected graphs; existing budget entry points retain scope guards.
Both raw catalogs regenerate. Hosted tables/columns are 96/991. UI stays 0.0.76,
licenses 1,271 and all 128 pure files retain unchanged prior four-metric 100% proof.

## Native validation of projected budgets in 05.5

The [projected native-validation increment](../plans/migration/evidence/05.5-projected-budget-validation.md)
checks durable output against actual native constraints, exact values and selected
references, including synthesized inert actors. All 168 SQL checks pass. Source
and projected rows must agree; partial, altered, occupied or expired stages fail
without live writes. Personal dependencies, financial triggers, remaining JSON
semantics, verified images and atomic publication remain required. Continue
website/PWA implementation without GCP; no complete recovery acceptance advances.

Two private invoker routines provide complete projected rows and validate native
CHECKs, uniqueness, lossless coercion and references. Both raw catalogs reproduce;
hosted tables/columns remain 96/989, local catalog unchanged. UI stays 0.0.76,
licenses 1,271 and all 128 pure files retain unchanged prior four-metric 100% proof.

## Durable budget projection in 05.5

The [durable projection increment](../plans/migration/evidence/05.5-durable-budget-projection.md)
persists at most 64 projected rows per transaction with exact retry receipts and
resumption across database sessions. Partial failure, expiry and conflicting cursors
leave committed progress intact; cancellation removes provisional output within the
existing cleanup bound. All 154 SQL checks pass. Native financial validation,
remaining JSON semantics, images and atomic publication remain required.
Continue website/PWA implementation without GCP.

One private invoker routine adds paired projected row/key columns, a unique projected
key index, a pending-row index and scoped offset/receipt state. Hosted tables/columns
are 96/989; local catalog unchanged. UI stays 0.0.76, licenses 1,271 and all 128 pure
files retain unchanged prior four-metric 100% proof. No whole recovery row advances.

## Provisional budget row projection in 05.5

The [budget projection increment](../plans/migration/evidence/05.5-portable-budget-projection.md)
applies allocated IDs, restoring-user ownership and inert actor bindings to retained
budget rows. Historical snapshots and occurrence overrides receive consistent mapped
references while scalar precision survives. Restored bank connections require fresh
authorization. All 141 SQL checks pass. Durable projected rows, remaining JSON
semantics, financial validation, images and atomic publication remain required.
Continue website/PWA implementation without GCP.

One private invoker routine and its disposable PostgreSQL suite are classified.
Both catalogs reproduce; hosted tables/columns remain 96/985 and local types are
unchanged. UI stays 0.0.76, licenses 1,271 and all 128 pure files retain unchanged
prior four-metric 100% coverage. No full restore acceptance is claimed.

## Scoped restore actor bindings in 05.5

The [actor binding increment](../plans/migration/evidence/05.5-portable-restore-actors.md)
assigns replay-stable inert identities to selected original actors, including IDs
matching the current login. Exact origin namespaces may reuse selected historical
records; no users, memberships or live attribution records are created. All 124
relevant SQL cases have passing evidence across the wider graph and corrected
staging suite. Full row projection, financial triggers, images and atomic
publication remain required. Continue website/PWA implementation without GCP.

One private staging table, two private invoker routines and a partial source-origin
lookup index are classified. The hosted catalog is 96 tables/985 columns; local
catalog unchanged. UI remains 0.0.76, licenses 1,271 and all 128 pure files retain
byte-identical prior four-metric 100% coverage. No complete recovery row advances.

## Inert historical attribution in 05.5

The [inert attribution increment](../plans/migration/evidence/05.5-portable-attribution.md)
preserves original actors in budget-scoped historical records without creating users
or access grants. Sixteen live/inert alternatives retain required attribution and
scope constraints. The full local database graph passes 1,396 checks; subsequent
scope-test and shopping-transition corrections pass all 119 affected checks.
Actor binding, full row projection, financial triggers, images and atomic
publication remain required. Continue website/PWA implementation without GCP.

The shared schema adds one inert budget table and sixteen alternative actor fields;
two formerly required live actor columns now require exactly one live/inert actor.
Two private trigger routines preserve immutable source identities and safe later
edits. Both raw catalogs reproduce; hosted tables/columns are 95/981. Fixed wire,
snapshot and reference profiles cover 48 entities and 144 foreign keys. UI remains
0.0.76, licenses 1,271, and all 128 pure files retain unchanged prior coverage proof.

## Historical restore identities in 05.5

The [historical identity increment](../plans/migration/evidence/05.5-portable-restore-history.md)
keeps stable schedule, account, category and flow identities after original resource
deletion, including transfer accounts and parent categories in historical snapshots.
Selected live rows reuse their allocated IDs; missing rows receive scoped inert IDs
without creating live resources. All 96 SQL checks and package checks pass. Inert
actor attribution, full row projection, financial triggers, images and atomic
publication remain required. Continue website/PWA work without desktop or GCP.

One private staging table and three private invoker routines are classified.
The hosted catalog is 94 tables and 961 columns; the local catalog is unchanged.
UI stays 0.0.76, licenses 1,271, and all 128 pure files retain byte-identical
preceding four-metric 100% proof. No complete recovery acceptance is claimed.

## Replay-stable destination mapping in 05.5

The [destination mapping increment](../plans/migration/evidence/05.5-portable-restore-mapping.md)
allocates replay-stable resource IDs and maps ownership/composite keys through an
immutable selected-source set. Existing destination collisions and late expiry
roll back allocation. All 84 SQL checks and package build/lint/type checks pass.
Captured ready bank connections validate without restoring excluded credentials.
Historical identities, inert attribution, row projection, financial triggers, images
and atomic publication remain required; no whole acceptance row advances.

Two private routines and two excluded staging columns retain identity allocation
inside the existing bounded cleanup lifecycle. Hosted catalog: 93 tables and 956
columns; local catalog unchanged. UI stays 0.0.76, licenses 1,271, and all 128 pure
files retain their byte-identical preceding four-metric 100% proof.

## Native restore constraints and selected dependencies in 05.5

The [native constraint/reference increment](../plans/migration/evidence/05.5-portable-restore-constraints.md)
checks actual native table constraints and all 127 retained foreign keys against
explicitly selected staged sources. Silent numeric rounding is rejected; JSON null
and nested numeric precision survive validation. All 70 database checks and package
build/lint/type checks pass. Financial triggers, destination identities, inert
attribution, images and atomic publication remain required. No acceptance row
advances; continue website/PWA implementation without desktop or GCP dependencies.

Three private invoker routines and one partial lookup index are classified.
The hosted catalog remains 93 tables and 954 columns; the local catalog is unchanged.
All 128 pure source files retain their byte-identical prior four-metric 100% proof.
UI stays 0.0.76 and exact locked licenses stay 1,271.

## Authorized isolated restore staging in 05.5

The [authorized row-staging increment](../plans/migration/evidence/05.5-portable-restore-staging.md)
accepts 64 KiB units, assembles large native rows, rejects duplicate source keys and
scope mismatches, and commits exact retry receipts with transactional cleanup.
All 55 database checks, package build/type/lint checks, eighteen mutation smoke
cases and final static/artifact checks pass. Staging remains
private and never writes live financial rows. Dependency/table/financial validation,
identity remapping, images, atomic publication, public transport and shared UI remain
required. Continue website/PWA implementation without desktop or GCP dependencies.

Five private tables and six ungranted invoker routines are explicitly classified.
The hosted catalog has 93 tables and 954 columns; the local catalog is unchanged.
All 128 pure source files remain byte-identical to the preceding four-metric 100%
coverage proof. UI stays 0.0.76 and locked licenses remain 1,271.

## Lossless portable row validation in 05.5

The [lossless row-validation increment](../plans/migration/evidence/05.5-portable-row-validation.md)
binds all 47 retained entity profiles to the actual schema and validates exact field
sets, canonical wire types and native domains inside PostgreSQL. All 39 database
checks and 782 units pass; 128 pure files retain per-file four-metric 100%.
Both type catalogs and the complete privilege matrix pass. All 574 integrations
and 25 components pass on the unchanged second package graph; D795 retains two
setup-hook timeouts from the first graph. All eighteen mutation smoke cases and
final artifact checks pass. Authorized staging, dependency/table
constraints, atomic restore, personal-asset export and shared UI remain required.
Continue website/PWA implementation without desktop or GCP dependencies.

The inventory covers 898 handwritten files. This increment adds private SQL
helpers and database controls, with both generated catalogs updated. All 47 retained
profiles bind to exact column types, keys, ownership and attribution classifications.
Table/column totals remain 88/926, UI stays 0.0.76 and licenses remain 1,271.

## Bounded logical row framing in 05.5

Shared pure row framing validates native incremental UTF-8, actual newline counts,
contiguous offsets, safe counters and complete entity streams. State retains at most
three pending UTF-8 bytes per entity and no row contents. Recovery applies this after
part authentication and before provisional callbacks. Rows larger than one processing
unit remain supported. Exact JSON/field/dependency codecs and atomic restore remain
required; framing alone does not establish logical validity.

All twenty focused recovery integrations and 782 units across 114 files pass.
All 128 pure files retain per-file four-metric 100%: 3,015 statements, 2,324 branches,
676 functions and 2,770 lines. The final graph passes 574 integrations, 25 components, sixteen actual delivery
cases, nine PWA cases and eighteen mutation smoke cases. One Chromium-only audit
is inapplicable in WebKit. Final source/artifact checks pass. UI stays 0.0.76, tables/columns stay 88/926 and licenses
stay 1,271. See [row-framing evidence](../plans/migration/evidence/05.5-portable-row-framing.md).

## Authenticated bounded archive recovery in 05.5

Shared pure boundaries validate exact identity lines, bounded strict UTF-8 JSON,
root key/count bindings and decoded image metadata. The platform authenticates each
page and part, verifies shared progress, owns deadlines/cancellation and clears
provisional plaintext after acknowledgment. Native image uniqueness uses a separate
opaque namespace with transactional ownership. Actual saved-file Workers now use
the production pipeline and the existing bounded pixel decoder.

All eighteen focused recovery integrations, sixteen saved-download controls and
775 units across 113 files pass. All 127 pure files retain per-file four-metric
100%: 2,970 statements, 2,297 branches, 670 functions and 2,731 lines. The final graph passes 572 integrations, 25 components, 188 native storage cases,
sixteen delivery cases, nine PWA cases and eighteen mutation smoke cases. One
Chromium-only audit is inapplicable in WebKit. Final source/artifact checks pass. UI stays 0.0.76,
tables/columns remain 88/926 and licenses remain 1,271. Logical row/dependency
validation, personal-asset export, atomic restore and shared UI remain required.
See [authenticated recovery evidence](../plans/migration/evidence/05.5-authenticated-archive-recovery.md).

## Scoped indexed archive recovery in 05.5

Core locator/reservation policy captures immutable bounded offsets, binds consumed
records and requires complete structural/consumption counts. The platform persists
opaque locators in the existing native name store with same-transaction ownership,
unique reservation and consume-once writes. Catalogs fully scan before use and
reuse the strict single-entry ZIP extraction path. They admit one extraction at a
time and own failure/cancellation cleanup. Actual saved-file recovery uses indexed
reads with bounded key/root caching, without a complete ciphertext Map.

All 770 units, 554 integrations, 25 components, 186 actual storage/index/catalog
cases, sixteen delivery cases and nine PWA cases pass. All 126 pure files retain
per-file four-metric 100%: 2,953 statements, 2,279 branches, 665 functions and
2,714 lines. UI stays 0.0.76; tables/columns remain 88/926 and licenses remain 1,271.
No dependency, SQL or native index version/schema change is introduced. All eighteen
smoke cases and final source/artifact checks pass. Authenticated production recovery,
row/dependency validation and atomic restore remain required; D772 stays open.
See [indexed recovery evidence](../plans/migration/evidence/05.5-indexed-archive-recovery.md).

## Immutable selected-file staging in 05.5

Core selection arithmetic owns exact fixed-range receipts and safe storage/margin
accounting. The platform reads selected Files through bounded abortable native
FileReader events, then owns copying, exclusive readback, progress and cleanup.
Actual Chromium/WebKit controls prove external-file replacement cannot change the
returned source. Both engines reject native quota/zero progress, tampered or enlarged
archive/receipt files, cancellation and timeouts with independent cleanup.
Saved encrypted download recovery now uses this production staging boundary.

All 765 units, 550 integrations, 25 components, 152 actual storage cases, sixteen
delivery cases and nine PWA cases pass. All 125 pure files retain per-file four-metric
100%: 2,925 statements, 2,265 branches, 656 functions and 2,689 lines. UI stays 0.0.76;
tables/columns remain 88/926 and licenses remain 1,271. No new dependency or SQL
change is introduced. All eighteen local smoke cases and final artifact review pass.
Production indexed recovery, exhaustive row validation and atomic restore remain
required; D772 retains its earlier unexplained raw-file timeout. See
[selected staging evidence](../plans/migration/evidence/05.5-selected-archive-staging.md).

## Bounded browser delivery and active PWA in 05.5

Core archive-delivery contracts own strict offers, channels, capabilities and native
client checks; the platform owns streaming backpressure, scoped registration and
lifecycle cleanup. The exclusive archive source now reads checked native ranges,
including positive partial progress and monotonic deadlines. Actual WebKit evidence
identified the prior Blob read failure. The built application registers its custom
Workbox worker and displays typed English/Spanish update and retry actions. UI is
0.0.76; three already locked Workbox 7.4.1 packages become direct build dependencies.
No package version/integrity or SQL changes are introduced.

All 763 units, 539 integrations, 25 components, 124 storage cases, sixteen delivery
cases and nine PWA cases pass. All 124 pure files retain per-file four-metric 100%:
2,909 statements, 2,259 branches, 654 functions and 2,675 lines. Tables/columns remain
88/926 and exact locked licenses remain 1,271. All eighteen local smoke cases and final artifact review pass. D772 remains open for the separate raw selected-file recovery
stall; immutable production staging and complete restore remain required.
See [PWA/delivery evidence](../plans/migration/evidence/05.5-pwa-archive-delivery.md).

## Complete encrypted budget archive composition in 05.5

Held-generation export writes exact captured ciphertext, separately encrypted
images, bounded linked pages, encrypted root and recoverable key. The dedicated
Worker owner verifies every archive entry before returning its exclusive source;
its user-session lifetime remains independent of the completed hosted hold.
All 756 units, 518 integrations, 21 components and 124 actual browser cases pass;
123 pure files retain per-file four-metric 100%. Both engines independently decrypt
the complete 261-entry fixture and reject cross-page identity collisions. All eighteen local smoke cases and final artifact review pass. No UI, SQL or
dependency change is introduced.
See [encrypted export evidence](../plans/migration/evidence/05.5-encrypted-budget-export.md).

## Archive receipts and export accounting in 05.5

The writer stores one fixed-size intended-content receipt per entry and verifies
complete ZIP contents against exact names, sizes and SHA-256 digests. The fixed
owned-file inventory adds a receipt spool with exclusive read lifetime and bounded
cleanup. Reverse export accounting enforces generation, ordering, totals and
per-entity fragment completion. All 756 units, 506 integrations, 21 components and
112 actual browser cases pass; 123 pure files retain per-file four-metric 100%.
Both engines reject same-size valid-ZIP replacements and completely verify all
2,600 scale entries. All eighteen local smoke cases and final artifact review pass. No UI, SQL or
dependency change is introduced. See
[receipt evidence](../plans/migration/evidence/05.5-archive-receipts.md).

## Browser archive discovery and assembly in 05.5

The sweep streams bounded metadata pages and native directory entries, preserves
live/foreign work and stops after pending cleanup. The writer owns archive/spool
files, admits one entry at a time and copies directory ranges at most 256 KiB before
exclusive provisional readback. Classified sink failures survive library annotation.
All 749 units, 500 integrations, 21 components and 104 actual browser cases pass;
121 pure files retain per-file four-metric 100%. Both engines fully recover 2,600
entries across the directory-copy boundary and eleven cleanup steps. All eighteen
browser/database smoke cases and final artifact review pass. No UI, SQL or dependency change is introduced.
See [assembly evidence](../plans/migration/evidence/05.5-browser-archive-assembly.md).

## Owned browser archive jobs in 05.5

A dedicated Worker owns scoped OPFS archive/spool files through an exclusive Web
Lock, strict marker and committed index. Uncertain native mutations retain ownership;
cleanup removes known files nonrecursively before bounded names and final metadata.
Both engines prove foreign preservation, cancelled work, orphan recovery and fresh
reclamation after Worker termination. All 749 units, 500 integrations, 21 components
and 72 actual browser cases pass; 121 pure files retain per-file four-metric 100%.
Unique fixture origins and explicit namespace teardown correct an actual WebKit
profile-isolation finding. All eighteen browser/database smoke cases and final
artifact review pass.
No UI, SQL or dependency change is introduced. See
[job evidence](../plans/migration/evidence/05.5-browser-archive-jobs.md).

## Transactional browser archive staging in 05.5

The native IndexedDB adapter stores only strict technical job ownership and opaque
entry names. Unique reservations and ownership checks share one transaction; success
waits for commit. Cleanup deletes at most 256 matching names per transaction and
metadata pages contain at most 64 jobs. Actual Chromium/WebKit controls cover abort
after request success, concurrent uniqueness, lost commit delivery, cancellation,
version changes, blocked upgrades and foreign-job preservation. All 746 units, 500
integrations, 21 components, 32 browser storage/index cases and eighteen browser/
database smoke cases pass; 120 pure files retain per-file four-metric 100%. No SQL,
dependency or UI change is introduced. See
[index evidence](../plans/migration/evidence/05.5-browser-archive-index.md).

## Browser archive storage in 05.5

Checked partial native writes, bounded File reads under an exclusive native lease,
quota/memory classification and advisory headroom now sit behind the platform.
Actual Chromium exposed mutable File snapshots; the lease prevents replacement for
the full read lifetime. Both engines pass all fourteen storage controls, with
isolated persistent profiles and worker termination reclamation. All 741 units,
500 integrations, 21 components and eighteen browser/database smoke cases pass;
119 pure files retain per-file four-metric 100%. UI advances to 0.0.75 for localized
recovery copy. No dependency or SQL change is introduced. See
[storage evidence](../plans/migration/evidence/05.5-browser-archive-storage.md).

## Bounded archive range reading in 05.5

The pure range/cursor module and central-prefix inspection enforce safe bounded
reads and complete contiguous local/directory regions. The platform reserves names
through caller-owned staging and admits one strict library extraction at a time.
All 735 units, 473 integrations, 21 components and eighteen browser smoke cases pass;
118 pure files retain per-file four-metric 100%. Actual complete large-count/offset
containers recover through the production reader and pass independent CRC checks.
No dependency, SQL or UI choice changes. See
[reader evidence](../plans/migration/evidence/05.5-bounded-zip-reader.md).

## Bounded ZIP framing and entry writing in 05.5

A new pure core codec validates exact stored-ZIP64 structures and safe offsets.
The platform owns one approved-library writer per bounded input and captures only
its small close tail. The existing library version and license inventory remain
unchanged. All 730 units, 463 integrations, 21 components and eighteen browser smoke
cases pass; 117 pure files retain per-file four-metric 100%. Complete synthetic
large-offset/count containers pass independent CRC checks. Bounded production
reading and disk staging remain next. See
[ZIP evidence](../plans/migration/evidence/05.5-bounded-zip.md).

## Captured-image download copies in 05.5

One authenticated predicate binds every image field to a confirmed captured file,
verified publication and the actor's own live hold. The bounded endpoint/client
verify identical bytes before returning a private copy. All 722 units, 457
integrations, 21 components, 104 relevant SQL and eighteen browser smoke cases pass;
116 pure files retain per-file four-metric 100%. Actual managed metadata/image
composition, runtime observations and independent cleanup pass. Tables/columns
remain 88/926 and UI remains 0.0.74. See
[image evidence](../plans/migration/evidence/05.5-captured-images.md).

## Retained export metadata in 05.5

One authenticated RPC and two private helpers expose held immutable context and
bounded reverse pages. The exact function inventories and generated hosted types
include all three; local types remain unchanged. A partial generation/image index
supports keyset traversal. The new pure metadata contract retains per-file 100%
across four metrics with all 115 pure files in 719 units. All 450 integrations and
21 components pass. All 116 relevant SQL cases across nine suites and eighteen browser/database smoke
cases pass. Final artifact review passes; the subsequent captured-image replay verifies actual
managed metadata composition.
See [metadata evidence](../plans/migration/evidence/05.5-export-metadata.md).

## Automatic browser download lifecycle in 05.5

A scoped effect coordinates begin replay, periodic renewal, deadlines and bounded
cleanup. The existing pure lease module checks immutable renewal fields directly;
114 pure files retain per-file four-metric 100% in 713 unit cases. Nineteen new
lifecycle cases pass within 446 integrations; 21 components also pass. There are no
SQL, dependency or UI changes. All eighteen browser/database smoke cases and final artifact review pass. See
[renewal evidence](../plans/migration/evidence/05.5-download-renewal.md).

## Authenticated hosted download access in 05.5

One authenticated Boolean helper binds ciphertext access to current ownership,
publication and the actor's own live generation hold. A bounded noncacheable Edge POST
checks the helper before and after private Storage IO; direct bucket access stays closed.
The shared adapter exposes lease controls and a scoped client verifies returned bytes.
All 712 units, 427 integrations, 21 components and 84 relevant SQL cases pass;
114 pure files retain four-metric 100%, and tables/columns remain 88/926.
All eighteen browser/database smoke cases pass. Actual managed reads, denial after release/expiry/revocation, runtime budgets and
independent disposable absence also pass. Final artifact and document review pass.
See [download access evidence](../plans/migration/evidence/05.5-download-access.md).

## Public hosted backup management in 05.4

Four authenticated RPCs and three private helpers add owner creation, exact personal
receipts, published-generation discovery and actor-private job discovery. Seven routines
and two bounded-discovery indexes are included in the exact installed inventories.
All 710 units, 407 integrations, 21 components and 173 relevant SQL cases pass;
114 pure files retain per-file four-metric 100%. Tables/columns remain 88/926.
All eighteen browser/database smoke cases and actual managed public-adapter
creation/discovery/revocation and independent decryption pass. See
[management evidence](../plans/migration/evidence/05.4-backup-management.md).

## Durable internal backup job execution in 05.4

SQL selects phases from committed receipts and settles publication in one transaction.
Strict service contracts preserve fencing, original deadlines and meaningful errors.
All 699 unit cases and 114 pure files pass four-metric 100%; all 184 relevant SQL,
379 integration, 21 component and 18 browser/database smoke cases pass. The database
remains at 88 tables/926 columns. The final artifact audit covers 1,069 inputs and
35 artifacts. Public scheduler registration and actual Edge composition remain
pending. See [execution evidence](../plans/migration/evidence/05.4-backup-job-execution.md).

## Terminal unsuccessful-generation cleanup in 05.4

A shared private unlink routine preserves separate verified-retirement and
failed/cancelled-discard eligibility. All 112 pure files retain four-metric 100% in
694 units. Scoped SQL, package, browser and actual isolated free managed verification
pass, as do all 1,229 full SQL cases across 61 suites and the final artifact audit. The database remains
at 88 tables/926 columns. Both function privilege inventories explicitly classify
the new helper and service RPC. See
[discard evidence](../plans/migration/evidence/05.4-terminal-discard.md).

## Bounded generation retirement in 05.4

Strict retirement/expiry service contracts and durable SQL removal preserve current,
prior and active-download recovery. All 111 pure files retain four-metric 100% in
691 unit cases. Inventories classify 88 tables and 926 columns; all four added
retirement-state columns are operational and excluded from portable content.
Scoped local and actual isolated free managed verification pass, as do all
1,215 full SQL cases across sixty suites and the final artifact audit. See
[retirement evidence](../plans/migration/evidence/05.4-generation-retirement.md).

## Active download protection in 05.4

Private generation holds and exact archive-root pins retain recovery data during
owner downloads. Strict core schemas validate operation and reply identities.
All 109 pure files retain four-metric 100% in 686 unit cases. Inventories classify
87 tables and 922 columns; all eight download-state columns are excluded from
portable content. All 88 focused SQL cases pass, including current/prior retention,
revocation, expiry, rollback and concurrency. All 18 browser/database smoke cases
pass. All 1,199 full SQL cases across 59 suites and final artifacts pass. See
[download evidence](../plans/migration/evidence/05.4-download-leases.md).

## Guarded abandoned-object cleanup in 05.4

Private retained identities and fenced service effects delete one abandoned object
and verify absence, retaining a future sweep for late uploads. All 108 pure files
retain four-metric 100% in 682 unit cases. Inventories classify 86 tables and 914
columns; nine added operational columns are excluded from recovery content.
Scoped local and actual isolated free managed checks pass, as do all 1,179 full SQL
cases across 58 suites.
See [abandoned-object evidence](../plans/migration/evidence/05.4-abandoned-objects.md).

## Bounded staging cleanup in 05.4

Strict service housekeeping removes redundant staging plaintext after publication,
with exact cumulative counts and rollback. The inventories classify 85 tables and
905 columns; three new operational columns are excluded from portable content.
All 106 pure files retain four-metric 100% in 677 unit cases. Scoped integration,
real-database and browser checks pass, as do all 1,163 full SQL cases across 57
suites. See
[cleanup evidence](../plans/migration/evidence/05.4-snapshot-purge.md).

## Verified images and publication in 05.4

Strict image work/receipt and publication contracts compose the existing actual
image decoder, bounded service exchange and fenced SQL. The catalog now classifies
84 tables and 902 columns; four added operational columns are excluded from recovery
content. All 104 pure files retain four-metric 100% in 673 unit cases. Scoped
integration, database and browser checks pass, with actual isolated free managed
publication and independently verified cleanup. See
[publication evidence](../plans/migration/evidence/05.4-hosted-publication.md).

## Bounded catalog workers in 05.4

Strict source-byte/receipt policy, shared ciphertext inspection and a bounded service
coordinator preserve immutable encryption and unknown-outcome reconciliation. All
101 pure files retain four-metric 100% in 665 unit cases. All 341 integrations,
21 components, 41 focused SQL cases and 18 browser/database smoke cases pass.
Both generated raw catalogs remain unchanged. See
[catalog worker evidence](../plans/migration/evidence/05.4-catalog-worker.md).

## Durable private catalogs in 05.4

Private staged metadata and immutable ciphertext receipts retain owner/lease fences,
replay and exact source links. The inventory covers 82 tables and 898 columns;
all new operational columns are explicitly excluded from recovery content. All 48
focused SQL cases, 659 units, 326 integrations and 18 browser/database smoke cases
pass; all 100 pure files retain four-metric 100%. See
[durable catalog evidence](../plans/migration/evidence/05.4-durable-catalogs.md).

## Hosted catalog contracts in 05.4

Pure strict root/page metadata, verified-data projection and normalized encoding
keep live-image references distinct from portable ciphertext. Shared immutable
object validation supports catalog references without fake source rows. All 100
pure files meet four-metric 100% in 659 unit cases; 326 integrations, 21 components
and four real SQL upload-coordinator cases pass. See
[catalog evidence](../plans/migration/evidence/05.4-hosted-catalog-format.md).

## Service backup composition in 05.4

Shared strict operation schemas, one service-only SQL wrapper and bounded
own-project transport retain explicit capability boundaries and outer lease
rollback. Both privilege inventories and generated hosted types agree. All 99 pure
files meet four-metric 100% in 652 unit cases; all 325 integration, 21 component,
1,102 SQL and 18 browser/database smoke cases pass. See
[RPC evidence](../plans/migration/evidence/05.4-backup-rpc.md).

## Bounded upload coordination in 05.4

The pure captured-context and receipt contracts validate totals, offsets, source
continuation, encrypted-key digests and actual object-inspection evidence. The
platform composes small explicit SQL and Storage capabilities into one bounded
work unit, with interruption and exact uncertain-response reconciliation. All 97
pure files meet four-metric 100% in 647 unit cases; all 319 integration and 21
component cases pass. See [coordinator evidence](../plans/migration/evidence/05.4-upload-coordinator.md).

## Immutable backup Storage in 05.4

The shared service exchange owns credentials, bounded response bodies, deadlines,
redirect refusal and late-body cleanup. Job and delivery transport behavior is
preserved. Backup objects use opaque paths, immutable uploads and actual bounded
ciphertext readback. All 96 pure files meet four-metric 100% in 642 unit cases.
All 304 integration cases and 46 focused SQL cases pass; the private bucket blocks
client access even alongside broad permissive policies. See
[Storage evidence](../plans/migration/evidence/05.4-backup-storage.md).

## Durable upload receipts in 05.4

The pure descriptor contract binds exact preparation to an opaque object ID,
source range, byte sizes and digests. All 93 pure files meet four-metric 100% in
631 unit cases. Private SQL independently reconstructs source bytes, serializes
reservations, fences verification and preserves abandoned receipts. Both privilege
inventories and the portable inventory cover the two operational tables: 80 total
tables and 883 columns. All 1,079 SQL cases across 50 suites pass, including actual encrypted
preparation, replay, late expiry, oversized records and competing reservations.
See [upload evidence](../plans/migration/evidence/05.4-upload-receipts.md).

## Bounded encrypted preparation in 05.4

The pure assembly policy bounds bytes and read work while retaining exact source
continuation and discarding next-entity lookahead. The platform coordinates
interruptible reads, validation and actual encryption. All 92 pure files meet
four-metric 100% in 628 unit cases; 294 integration cases and the 17-case SQL
reader suite pass. D640 retains a cancellation-fixture overload failure and its
corrected complete package graph. See [preparation evidence](../plans/migration/evidence/05.4-part-preparation.md).

## Bounded snapshot reads in 05.4

The core decoder validates exact bytes, digest, captured generation and recipient,
entity offset and record cursor without requiring whole rows. All 91 pure files
meet four-metric 100% in 623 unit cases across 77 files. Classification covers 689
files. All 1,057 SQL cases across 49 suites and 18 browser/database smoke cases
pass, including actual encryption/recovery of immutable snapshot chunks. D639
preserves the initial type-only alias lint failure and final correction. See
[reader evidence](../plans/migration/evidence/05.4-snapshot-reader.md).

## Portable encrypted work units in 05.4

One additional pure core module covers byte-input contracts, exact canonical
STREAM sizing, header preflight and deterministic bounded digests. All 90 pure
files meet four-metric 100% in 616 unit cases; classification covers 683 files.
The platform isolates actual random public-key encryption and sanitizes failures.
All 285 integration and three independent CLI cases pass, including exact 4 MiB
recovery and corruption refusal. D638 preserves the initial structural-comparison
timeout and corrected exact byte assertion. See [encryption evidence](../plans/migration/evidence/05.4-portable-encryption.md).

## Private hosted snapshot and column inventory in 05.4

The source inventory now classifies 679 files. One additional pure policy module
verifies exact source tables, columns, storage types, scope and ownership/attribution
classification; all 89 pure files meet four-metric 100% in 611 unit cases. SQL uses
fixed explicit serializers, current authority and fenced transactional staging.
All 78 tables and 870 columns have explicit dispositions. Actual SQL tests bind
every retained budget column to its serializer and reject schema additions.
The complete regression's nine privilege-matrix failures are retained
as failures; all 52 final focused SQL cases pass after the inventory correction.
See [snapshot evidence](../plans/migration/evidence/05.4-hosted-snapshot.md).

## Portable format and progress in 05.2

Two new pure core modules and their unit suites bring classification to 674 files.
All 88 pure files meet per-file 100% statements, branches, functions and lines in
606 unit cases. Strict inferred schemas cover complete scoped counts, permanent
currency state, captured keys, size/hash-bound catalog links, data/image parts and
safe stored ZIP metadata. Bounded immutable progress tracks exact byte positions
and final counts; persistent global uniqueness and actual byte/row validation
remain reader/staging responsibilities. No algorithm is classified away from the
pure gate. No dependency, SQL or frontend-version change is introduced.

See [format evidence](../plans/migration/evidence/05.2-portable-format.md) and the
[portable contract](portable-backups.md). Snapshot/codec/ownership enforcement and
actual archive recovery remain pending; this format boundary is not a backup claim.

## Browser recovery setup in 05.1

Platform owns ephemeral authorized reads, Worker coordination, immutable-key
verification and exact uncertain enrollment retries. The browser owns retained
modal presentation, typed English/Spanish copy, explicit transient print DOM and
Vite Worker construction. Six added effect/component/test classifications bring
the inventory to 670 handwritten files. No pure calculation is hidden in these
effects; all 86 pure files retain four-metric 100% in 591 unit cases.

The shared modal also handles forced unmount without leaving underlying content
hidden or unlocking a second overlay. Actual browser tests exercise permission
revocation, cross-tab sign-out and overlapping modals. The expanded smoke suite
retains all nine mutation cases and adds nine recovery cases. Frontend is 0.0.74;
no dependency or SQL schema changes occur. See [setup evidence](../plans/migration/evidence/05.1-recovery-setup.md)
for actual counts, failed attempts, review and complete-backup obligations.

## Hosted recovery enrollment in 05.1

`packages/core/src/recovery-enrollment.ts` adds strict inferred read, absent-key
creation and public receipt contracts with exact response correlation. It joins
all 86 pure files at per-file four-metric 100% in 591 unit cases. Platform owns
scoped effect orchestration and fixed hosted RPC routing. The new hosted SQL
migration remains an effect with real database security, replay, atomicity and
concurrency tests; no SQL coverage percentage is claimed. Complete source
classification covers 664 handwritten files.

No dependency is added. Hosted raw types and complete access/resource inventories
include the private key table and four routines. Local raw types remain unchanged.
The identifier-only protocol adds owner-personal recovery hints and matching
cursor/Broadcast handling. See [enrollment evidence](../plans/migration/evidence/05.1-recovery-enrollment.md)
and the [recovery contract](recovery-keys.md). UI, complete archive generations and
restore remain pending consumers.

## Portable recovery keys in 05.1

Core owns strict own-format key material, ephemeral Worker protocol, bounded
untrusted-header parsing, checksum and reply correlation. It is included in the
85-file unit-only four-metric 100% gate. Platform owns random identity generation,
actual age crypto and disposable Worker/session effects; the application owns
only its Vite asset entry. Fixtures and integration/browser/CLI tests remain
separately classified. The source inventory now covers 659 handwritten files.

The existing age-encryption 0.3.1 BSD-3-Clause dependency is now also declared by
platform. Its exact locked version and transitive graph are unchanged. Reviewed
source supplies explicit X25519 generation and binary age encryption at cost 18;
synchronous derivation stays in a Worker. The existing license inventory covers
all 1,271 locked packages. Current audit findings in unrelated build/lint
transitives remain D613, rather than a clean-audit claim. See
[recovery evidence](../plans/migration/evidence/05.1-recovery-keys.md) and the
[implemented contract](recovery-keys.md) for actual scope and remaining consumers.

## Reindex database operations in 02.5

`packages/core/src/search.ts` owns strict inferred reindex request, receipt, claim
and disposition schemas, reusing the existing scope, UUID, text and safe-integer
primitives. All 51 pure files pass per-file 100% across four metrics
(1293/840/347/1180) in 436 unit cases. No dependency is added. Migration `0039`
remains an effect with actual PostgreSQL verification, not a SQL coverage claim.

Both raw catalogs and complete resource/access inventories include the private
profile and four routines. All 55 final reindex tests pass, along with the earlier
117-case search/catalog/policy run. The exact managed fixture is tested locally
and used by the opt-in hosted controller. Actual hosted and aggregate results
are recorded in [02.5 evidence](../plans/migration/evidence/02.5-search-errors.md).
The complete corrected gate passes 436 unit, 676 database, 78 integration,
13 component and 14 browser cases, plus native and every rejection/cache control.
Frontend `0.0.46` is retained. Runtime workers, feature settings consumers and
native/hosted adapter conformance retain their phase owners. The [search contract](search.md) defines this boundary.

## Translated error boundary in 02.5

`packages/core/src/errors.ts` owns the strict G2 envelope, retry eligibility and
validated catalog-key selection. `packages/platform/src/database-errors.ts` owns
exact SQLSTATE/message mapping and dispatch-aware transport failure decisions.
Both are pure and included in the per-file 100% gate: all 50 pure files pass
1284/838/344/1171 statements/branches/functions/lines. Types are inferred from
strict Zod schemas. No dependency is added. A narrow core export keeps unrelated
financial initialization out of image-service bundles.

Ten actual local PostgreSQL cases, 59 platform integration cases and 14 browser
cases pass. Complete English/Spanish catalogs and dialog cleanup are exercised.
The opt-in managed controller is an effect; its actual replay passes all twelve
RPC mappings and deployed image regression with independent cleanup. The complete
foundation gate passes 432 unit, 621 database, 78 integration, 13 component and
14 browser cases. Final catalog-only follow-up checks also pass, preserving
frontend `0.0.44`; deployed Edge bytes are unchanged. Native bridge and shared runtime consumers retain
phases 03/04. See the [error contract](errors.md) and
[02.5 evidence](../plans/migration/evidence/02.5-search-errors.md).

## Maintained search documents in 02.5

Migration `0038` maintains seven row families through private SQL helpers and
triggers. It adds no TypeScript pure source or registry dependency. The new SQL
and `hosted-search.py` fixture are classified effects/fixtures; 44 real search
cases plus 24 catalog/grant cases pass. The five helpers enter both exact raw
catalogs and privilege inventories. Stored names remain text; shared display/date
utilities retain their existing owners. Actual managed execution and the complete 611-case database aggregate pass.
Reindex operations and complete adapter acceptance remain pending in
[02.5 evidence](../plans/migration/evidence/02.5-search-errors.md).

## Personal Vault boundary in 02.4

`packages/core/src/personal-secrets.ts` owns strict provider, status, one-use
authorization and opaque-value schemas with inferred types. It is pure; all
48 pure TypeScript files meet per-file 100% across four metrics in the current
coverage run (1256/799/338/1144). SQL `0037` is an effect with real disposable
PostgreSQL coverage, including both isolation levels and hostile grant controls.
The managed-schema facade explicitly performs no encryption. The separate
`hosted-personal-secrets.py` fixture verifies actual reviewed Vault helpers,
deployed wrapper source, ciphertext/decryption at the binding step, current
ownership/session checks, rollback and observed logs on an isolated free project.

The focused secret suite has 60 passing cases. Types, lint, source/privacy and
license checks pass. Actual hosted behavior and independent cleanup pass, with
97 observed log records containing both controls and no synthetic credential
matches. Native secrets, feature-facing provider consumers and automatic rollout
integration retain their phase owners. No dependency or product UI is added.
The complete foundation gate passes 394 unit, 567 database (421.67 seconds), 77 integration, 13 component and 12 browser cases. All 48 pure TypeScript files meet per-file 100% across statements, branches, functions and lines (1256/799/338/1144); native coverage and every rejection/cache control also pass. See
[02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md).

## Hosted file services in 02.4

The [file contract](files-and-secrets.md) and [executed evidence](../plans/migration/evidence/02.4-files-secrets.md)
cover concrete HTTP/Edge transport after the shared database and service
orchestration. Core service schemas, hosted request/error policy and environment/
credential policy are pure. HTTP streams, deadlines, Auth/Storage/RPC calls,
handlers, runtime entries and build/deployment orchestration are effects.
The full gate passes 391 unit cases with all 47 pure files at per-file 100%
across four metrics, plus 77 integration cases and the complete remaining gate.
Actual built handlers also pass isolated hosted execution and cleanup.

The platform explicitly reuses pinned Zod 4.6.7; this adds no registry package.
The current license inventory has 1220 entries. Narrow public core subpaths keep
unrelated financial initialization out of service bundles; license notices stay
intact. Both Edge artifacts join frontend artifact hygiene. Seventeen hygiene/
license controls and cold/warm/source/configuration cache checks for all five
build tasks pass. Earlier foundation counts below retain their historical scope.

## Identity and bootstrap in 02.2

The [identity contract](identity-bootstrap.md) defines local implicit identity,
Auth projection, deliberate first-owner selection, session validation and active
owner protection. `packages/core/src/bootstrap.ts` is pure and covered per file at
100% across four metrics. Shared/hosted SQL, disposable test fixtures and the
explicit hosted proof controller are effects or nonproduction fixtures. Raw
callable types exclude trigger routines while the security inventory retains them.
No new dependency, UI flow or feature-facing transport is introduced.

The current database gate has 69 cases. Its synthetic Auth fixture never claims
JWT-signature or service evidence; the opt-in controller separately exercises a
new owned free-plan project and verifies cleanup. Passing full aggregate and extended
hosted control results are tracked in [02.2 evidence](../plans/migration/evidence/02.2-identity-bootstrap.md).
The table/routine inventory now has 70 tables and sixteen routines with an exact
hosted execute allowlist. Client lifecycle and invitation/reset consumers remain
phases 03/04/07; complete data disposal remains phase 12.

## Structural database baseline in 02.1

The [implemented database contract](database-foundation.md) records twelve shared
migrations, 67 application tables, two private ledger tables and four routines.
The structural baseline is complete; authorized protocols remain pending. `scripts/policy/migrations.ts`
and `database-types.ts` are pure, input-driven tooling policy with unit-only
per-file 100% across four metrics. SQL acquisition, catalog inspection and type
output remain filesystem/database effects; the generated platform contract is
type-only. SQL invariants are exercised against real PostgreSQL, separately from
TypeScript coverage. No new dependency or feature-facing transport is added.

`check:database` is an uncached root task invoked after static/integration checks
by the same local/CI aggregate. It reuses the proven disposable database owner
guard and now covers 33 meaningful scenarios. Every installed table/routine has
a reviewed scope and test owner in `supabase/resource-inventory.json`. `database:types` writes the raw
type contract only after a fresh schema/catalog read; the gate independently
compares that result. Supabase inputs participate in task invalidation. The
shared target remains PostgreSQL 17 with pg_trgm only; hosted additions retain
explicit manifest scopes and later owners.

## Repository hygiene in 01.5

The [hygiene/license contract](repository-hygiene.md) records scanner scope,
exceptions, binary receipts, license declarations and distribution limits.
Two new pure policy modules, `scripts/policy/hygiene.ts` and `licenses.ts`, have
unit-only per-file 100% coverage across all four metrics. Filesystem/Git scanning,
lockfile parsing, inventory checking/refresh and cached Cargo archive inspection
remain effect boundaries. Two test files and the sequential rejection controller
complete ten newly classified source files. No dependency is added.

The committed license inventory reconciles 786 JavaScript and 433 Rust versions
against all locks, including optional platform packages. Seven manifests retain
private project identities and declare the existing MIT project license.
`check:source` includes offline hygiene/license checks; the full gate scans both
frontend builds. Sixteen real rejection controls run after the aggregate and
before cache controls. Policy/inventory changes invalidate relevant task inputs.
Final native payload notices and historical metadata review remain release work.

## Localization and UI foundation in 01.4

The [implemented contract](localization-ui.md), [terminology](terminology.md)
and [user preferences guide](../user-documentation/preferences.md) define the
current behavior. The dependency graph remains core → platform → web → desktop.
Public `./settings-catalog` exports retain a separate lazy feature chunk.

| Owner                                                      | Implemented responsibility                                                                                                           | Classification and verification                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `packages/core/src/localization.ts`                        | Inferred preferences/scope/error schemas; scoped keys, language defaults, catalog parity, pseudo-locales, internal navigation policy | Pure; `localization.unit.test.ts`                                                              |
| `packages/core/src/catalogs.ts`, `settings-catalog.ts`     | Complete English/Spanish common/error and feature resources                                                                          | Pure; catalog keys/plurals/interpolation and domain error checks                               |
| `packages/platform/src/preferences.ts`                     | Injected storage adapter with scoped keys and validated writes                                                                       | Effect; storage boundary integration plus actual browser persistence                           |
| `apps/web/src/localization.ts`, `LocaleProvider.tsx`       | Per-session i18next lifecycle, lazy load bounds/retry, disposal, committed preferences, language/direction/theme                     | Effect/component; 13 React cases including session/storage failures                            |
| `apps/web/src/domain-labels.ts`                            | Fixed translator and explicit locale bindings for schedules and planner headers                                                      | Pure; English/Spanish unit assertions                                                          |
| `apps/web/src/StandardModalLayout.tsx`, `useNavigation.ts` | Shared modal and Ionic navigation boundary                                                                                           | Component/effect; real keyboard, focus, dirty dismissal, timeout, unmount and navigation cases |
| `scripts/policy/ui-strings.ts`, `check-localization.ts`    | AST literal-text policy and repository enforcement                                                                                   | Pure policy plus filesystem orchestration; unit and actual rejection controls                  |

The 26 pure TypeScript files pass per-file 100% statements/branches/functions/
lines: 698 statements, 451 branches, 183 functions and 633 lines. This includes
the new pure UI module outside core and the script policy, with unimported
source still covered. No thresholds or classifications were relaxed. The
platform integration task builds its dependency first and remains uncached.
Eleven foundation rejection controls now include untranslated UI props and
invalid typed translation keys. The existing root source gate owns the new
literal check in both local and CI validation.

| New actual consumer dependency  | Pinned version   | Decision                                                                      |
| ------------------------------- | ---------------- | ----------------------------------------------------------------------------- |
| i18next / react-i18next         | 26.4.7 / 17.0.21 | Approved localization stack; MIT; strict typed string keys enabled explicitly |
| Ionic React Router              | 8.8.19           | Matches Ionic UI; MIT; retained routing integration                           |
| React Router / React Router DOM | 5.3.4 / 5.3.4    | Required supported major for the Ionic integration; MIT                       |
| Router / router DOM types       | 5.1.20 / 5.3.3   | Matching development declarations; MIT                                        |
| Testing Library user-event      | 14.6.8           | Approved keyboard/interaction testing; MIT                                    |
| Vitest in platform              | 5.0.4            | Existing pinned runner, now also owns the storage boundary suite              |

Registry metadata, installed declarations/source, licensing and the current
audit were reviewed on 2026-10-17. See upstream [i18next typing](https://www.i18next.com/overview/typescript),
[React bindings](https://react.i18next.com/latest/usetranslation-hook),
[Ionic routing](https://ionicframework.com/docs/react/navigation) and
[modal behavior](https://ionicframework.com/docs/api/modal).
The audit still reports existing D098 only. D100's bundle warning remains;
the initial application chunk is about 1.53 MB uncompressed, with the settings
catalog independently loaded. No startup-performance acceptance is claimed.

Retained test dispositions explicitly distinguish current foundation evidence
from actual feature consumers. T1018's schedule/planner calendar journeys belong
to 06.3/06.4; list/section/multi-header geometry follows real consumers in 06/10/12.
Scoped navigation requests and permission/workflow dismissal follow bootstrap
and mutation consumers in 04/12. Those requirements are carried into the phase
plans, not declared passing from the shell. The stylesheet parser itself was a
reference-only test helper and is replaced by compiled-SASS browser assertions.

See [executed evidence and limits](../plans/migration/evidence/01.4-localization-ui.md).

## Implemented core utilities in 01.3

The [core contract](core-utilities.md) defines exact signatures, wire shapes,
operational bounds, intentional adaptations and remaining consumer obligations.
All exports below are available through `@essential-budget/core`. The utility
manifest now maps every 01.3 responsibility to implemented exports and tests;
T1103–T1106, T1110–T1111 and T1121 map to actual adapted scenario suites.

| Pure source under `packages/core/src` | Public responsibilities                                                                                                                                        | Unit suite under `packages/core/tests`                              |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `primitives.ts`                       | Money/count/position/version/currency/date/instant/decimal/UUID schemas and inferred types; stable domain errors; exact database integer parsing and safe sums | `money.unit.test.ts`, `dates.unit.test.ts`, `identity.unit.test.ts` |
| `money.ts`                            | `NumberUtils`, exact major/minor conversion, precision, currency validation and locale parsing/formatting                                                      | `money.unit.test.ts`                                                |
| `order.ts`                            | `generateSortValues`, `compareSortRanks` with canonical decimal strings                                                                                        | `money.unit.test.ts`                                                |
| `dates.ts`                            | `DateUtils`, calendar/range schemas, explicit-zone noon and instant conversion, calendar arithmetic, parsing and locale display/search                         | `dates.unit.test.ts`                                                |
| `schedules.ts`                        | Timing/schedule/record/change schemas; generation, cutoff, date ranges, edit impact and explicit label callbacks                                               | `schedules.unit.test.ts`                                            |
| `occurrence-amounts.ts`               | Transaction/status/input schemas; `calculateOccurrenceAmounts`, `getEffectiveAmount`, `projectedRunningAmount`                                                 | `occurrences.unit.test.ts`                                          |
| `occurrences.ts`                      | Calculation account/category/flow/change/result schemas; `calculateFlowEvents` and inferred snapshot types                                                     | `occurrences.unit.test.ts`                                          |
| `planner.ts`                          | `calculateFlowRunningTotals`, `addFlowPlannerHeaders`, grouping schema/type                                                                                    | `occurrences.unit.test.ts`                                          |
| `identity.ts`                         | `canonicalizeEntity`, `hashEntity`, `EntityHasher.hash` with explicit nested exclusions and versioned canonical bytes                                          | `identity.unit.test.ts`                                             |

The new nine files and existing `runtime.ts` are pure production source. The
public re-export barrel remains non-executable wiring. Synthetic typed fixture
builders and unit/property suites are test source. All 21 pure TypeScript files
repository-wide pass unit-only per-file 100% statements/branches/functions/lines:
610 statements, 374 branches, 159 functions and 550 lines. The existing native
pure file separately passes the Rust LLVM gate. No exclusion or threshold was
weakened. Nine foundation rejection controls now include a forbidden core
filesystem import, preserving the boundary while admitting approved libraries.

Dependencies added for actual consumers, pinned in the core manifest/root lock:

| Dependency    | Version | Decision                                                                                                       |
| ------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| date-fns      | 4.4.0   | Retained calendar operations; MIT                                                                              |
| date-fns-tz   | 3.2.0   | Retained explicit-zone conversions; compatible date-fns 3/4 peer range; MIT                                    |
| decimal.js    | 10.6.0  | Retained exact-decimal conversion/ranking, with per-call isolated precision; MIT                               |
| @date-fns/utc | 2.1.1   | New small date-fns companion for host-independent calendar operations; MIT; supplements the approved libraries |
| fast-check    | 4.10.2  | New test-only seeded property generator; supported Node engine; MIT                                            |

Registry metadata, licenses, peers, installed source/types and upstream
[UTC calendar guidance](https://www.npmjs.com/package/@date-fns/utc),
[timezone guidance](https://www.npmjs.com/package/date-fns-tz) and
[decimal API](https://www.npmjs.com/package/decimal.js) were reviewed on
2026-10-17. No new application transport, state framework or native domain
implementation was added. The full audit still fails only on existing D098;
there is no clean dependency-audit claim. Builds pass with the retained D100
bundle warning; unused core exports are removable by the frontend bundler.

The full local foundation aggregate passes, including native validation,
existing integration/component/browser checks and sequential cache controls.
See [01.3 evidence](../plans/migration/evidence/01.3-core-utilities.md).
Production SQL/adapter enforcement, localization bindings and UI consumers
remain in their owning phases. The shell is the only current application;
there are no old product consumers left to redirect within this repository.

## Retained utilities and boundaries in 01.2

The [behavior inventory](behavior-inventory.md) maps retained screens, storage, removed dependency chains and test owners. The [utility manifest](inventory/utility-dispositions.csv) enumerates 172 exported values/functions/classes/enums and public methods across 26 inspected utility/prompt modules. The [wrapper manifest](inventory/wrapper-dispositions.csv) maps 89 actual calls across 17 methods. These are observed responsibilities with assigned owners. Rows owned by 01.3 now name their implementation/tests above; other entries remain planned. The current-source tables and `source-inventory.json` distinguish implemented files from future owners.

| Responsibility / retained exports                                                                                                                  | Planned new owner and classification                                                                                                                            | Verification owner                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `NumberUtils.formatCurrency`, `currencyToMinorUnits`, `currencyToMajorUnits`, currency validation/precision/input parsing and sort-rank generation | `packages/core` money/order modules; pure with explicit locale/currency/translation inputs. Acquire locale and manage formatter caches at composition. Fix D106 | 01.3; per-file 100% unit metrics, all supported currencies, zero/two/three decimals, safe bounds, aggregate overflow and exact decimal input |
| `DateUtils` date parsing/formatting/ranges/noon conversion/day comparison/calendar arithmetic and `ScheduleFormatUtils.formatSchedulePattern`      | `packages/core` date/schedule modules; pure with explicit time, timezone and language. Device-timezone acquisition/cache reset is an effect                     | 01.3; leap/DST/end-of-month/date-only and immutability cases                                                                                 |
| `generateScheduleDueDates`, `lastPositionOnOrBefore`, schedule-change classification/position analysis/deletion warning                            | `packages/core` schedules; pure                                                                                                                                 | 01.3, 06; stable positions, changed boundaries, one-time/weekly/monthly and existing history                                                 |
| `getEffectiveAmount`, `calculateFlowEvents`, projected running amount/totals, planner headers and event date range                                 | `packages/core` budgeting calculations; pure                                                                                                                    | 01.3, 06; independent signed/partial/resolved/transfer fixtures and properties                                                               |
| Entity/transaction hashing, UUID validation and schema refinements                                                                                 | `packages/core` identity/validation; pure, with injected IDs/randomness where needed                                                                            | 01.3, 09; canonicalization, hash versions/collision checks, known identities and immutability                                                |
| `IntelligentTransactionParser.parse` and public detection/parsing responsibilities; Compare Budget summary                                         | `packages/core` imports/matching; pure, explicit locale/currency/date interpretation                                                                            | 09; G6 exact-decimal, ambiguous/duplicate/malformed input and matched occurrence tests                                                       |
| Receipt abbreviation/printed-line/product-code/GTIN/unit/basis/tax-allocation helpers and `summarizeBasket`                                        | `packages/core` receipt/shopping decisions; pure                                                                                                                | 10; provenance, normalized names, unit comparability, tax/refund totals and unpriced cases                                                   |
| Contrast/color validation, palette selection, safe font names and theme CSS properties                                                             | `packages/core` visual validation; pure. DOM/style application belongs to UI effects                                                                            | 11; valid/invalid colors, contrast, deleted selections, no unsafe injection and offline fonts                                                |
| PromptGenerationService budget creation/analysis/matching/theme responsibilities                                                                   | `packages/core` prompts and provider-domain schemas; pure                                                                                                       | 08; explicit currency/language/context, native schema conversion and strict revalidation                                                     |
| Arbitrary JSON-fragment extraction; generated SVG sanitizer/tracing path; commercial model cost calculator                                         | Replace permissive extraction with validated structured output; retain sanitization only for explicitly supported content; exclude commercial accounting        | 08, 11, 01.5; rejection cases and dependency closure                                                                                         |
| `useApiRequest`, `requestOrThrow`, `executeMutation`, optimistic registry/queue, state reconciliation and conflict errors                          | `packages/platform` effects plus extracted pure queue/reducer policies; shared UI hooks                                                                         | 04; committed RPC confirmation, cancellation/finally cleanup, races, unknown outcomes, generation scoping and both adapters                  |
| `StandardModalLayout`, `useNavigation`, startup state and observer/chart lifecycle                                                                 | `apps/web` UI/effects, pure decisions extracted to covered modules                                                                                              | 01.4, 04, 06; accessible lifecycle/component and real browser cases                                                                          |

No utility, provider, database adapter or feature source is introduced by 01.2. Actual pure TypeScript scope remains twelve files, with the previous 01.1 unit evidence unchanged; no new coverage percentage is claimed. New module paths/exports and classifications must be recorded when code arrives, including pure decisions extracted from legacy effectful services. Native code may not become a second implementation of portable business logic.

The [regression manifest](inventory/regression-dispositions.csv) has one disposition per discovered test file, including removed and mixed cases. Pure/unit, component, real SQL/adapter, browser, packaged and hosted layers remain distinct. Ported filenames do not establish coverage; each implementation slice must map these scenario IDs to its actual new tests and results. The current documentation gates and isolated schema replay are recorded in [01.2 evidence](../plans/migration/evidence/01.2-behavior-schema.md).

## Workspace foundation in 01.1

The root `source-inventory.json` is the reviewed per-file classification authority. `scripts/check-source.ts` reconciles it with actual TypeScript/JavaScript, Rust, Python, Swift, shell, PowerShell, SQL and hook source, including unimported files. Missing and stale entries fail. Generated dependency/build/report directories and the three named Tauri resource/schema directories are excluded; arbitrary folders named `resources` or `gen` are not exclusions. Classification changes require review; naming a module effectful does not exempt embedded pure domain rules.

| Owner                            | Current responsibility and contract                                                                                                                           | Verification                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/runtime.ts`   | Portable `runtimeSchema` and inferred `Runtime`; public package root exports only                                                                             | Unit validation; 100% per-file four-metric coverage                                                             |
| `packages/platform/src/index.ts` | Feature-facing boundary currently forwarding runtime contracts; no transport or data adapter yet                                                              | Declared workspace graph, public exports, strict types and dependent builds                                     |
| `apps/web`                       | Shared Ionic/React root, mount lifecycle, SASS, Vite configuration, version and PWA build artifacts                                                           | Two component cases; real Chromium built web/desktop cases; lint/styles/types/build                             |
| `apps/desktop`                   | Tauri entrypoint and shared frontend configuration; no native business logic or privileged commands                                                           | Shared browser shell; Cargo formatting, warning-denying Clippy and offline executable build                     |
| `scripts/policy`                 | Pure version advancement, local-destination decisions and dependency-graph policy                                                                             | Unit-only 100% statements/branches/functions/lines per file                                                     |
| `scripts` effect boundaries      | Source/import scanning, atomic version write, network preload, process dispatch, clean library emission, portable reports and temporary-source/cache controls | Actual gate invocation, network refusal/loopback tests, eight rejection controls, cold/warm/invalidation checks |
| `packages/feasibility/src`       | Existing eight pure guard/policy modules and disposable database effects                                                                                      | Existing unit and real PostgreSQL/process tests retained                                                        |
| `packages/native-probe`          | Existing classified native feasibility guard and OS proof fixtures                                                                                            | Separate Rust unit-only LLVM gate with four rejection controls; prior packaged evidence remains scoped          |

The graph is core → platform → web → desktop when read as dependency supply; imports go in the reverse direction. `workspace-policy.json` explicitly permits only those consumer dependencies. The two feasibility packages remain independent. Static imports, re-exports, type imports, public subpaths and literal dynamic imports are checked against manifests and export maps; nonliteral module imports are refused. Core production imports are restricted to Zod, the four portable runtime libraries listed for 01.3, and its own sources. Cycles and cross-workspace private paths fail. Compiled core/platform outputs are emitted before consumers and removed before each rebuild to avoid stale modules.

The root unit gate measures twelve pure TypeScript files from the exact inventory, including unimported source, with no coverage exclusion override. Core production files other than the re-export barrel must be pure. Component, test, fixture, configuration and effect classifications remain separate from unit coverage. New pure Rust owners require an explicit native measurement mapping; the existing Rust guard retains 100% LLVM regions/branches/functions/lines. Shell/SQL/Python/Swift currently contain nonproduction fixture or effect orchestration, not product business rules.

`vitest.unit.config.ts` owns TypeScript `coverage/`; the native runner owns private measurement directories. `scripts/report-coverage.ts` and the native runner emit only portable source names and metric counts under `.reports/` after their gates pass. CI uploads only those reports, never raw coverage paths, fixture logs or native binaries. Stateful unit-coverage, native, integration, browser and negative-control tasks execute uncached. Build output caches are local, with declared dependency edges and shared configuration inputs. Integration PostgreSQL has no container network; Node requests are loopback-only under default commands. Native compilation is offline after explicit dependency preparation. This is not a general OS sandbox for arbitrary native processes.

Knip runs full-project analysis with configuration hints treated as errors. TypeScript `outDir`/`rootDir` map public compiled exports back to their source, as documented in [Knip source mapping](https://knip.dev/features/source-mapping). The only narrow fixture exceptions are `@tauri-apps/cli`, called through a shell case arm, and the system `dpkg-deb` executable. Four unused internal feasibility schema exports were removed; their schema validation and regression coverage remain intact.

### Dependency decisions

Exact versions are pinned in manifests and the single Bun lockfile. Registry metadata, supported engines/peer ranges, licenses and current advisory results were reviewed on 2026-10-16. Node 22.22.3 satisfies the installed Vite/Vitest/jsdom toolchain. Ionic stays on approved major 8; available major 9 was not adopted. Tooling is not forced onto Bun's test runner.

| Dependencies                           | Tested versions                              | Disposition and license                                                    |
| -------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| Bun / Turborepo                        | 1.3.13 / 2.11.8                              | Retained package/script orchestration; existing baseline                   |
| TypeScript / Zod                       | 5.9.3 / 4.6.7                                | Retained strict types and inferred schemas; Apache-2.0 / MIT               |
| Vite / React plugin                    | 8.3.4 / 6.1.2                                | Shared frontend build; MIT                                                 |
| React / React DOM / Ionic React        | 19.3.1 / 19.3.1 / 8.8.19                     | Retained approved UI; MIT                                                  |
| React / DOM type definitions           | 19.3.0 / 19.3.0                              | Matching development types; MIT                                            |
| Sass                                   | 1.105.2                                      | Retained SASS implementation; MIT                                          |
| Vite PWA plugin                        | 2.0.0                                        | Retained Workbox build approach; MIT; registration/update behavior pending |
| Vitest / V8 coverage                   | 5.0.4 / 5.0.4                                | Retained matching unit/coverage pair; MIT                                  |
| Testing Library React / DOM / jest-dom | 16.3.3 / 10.4.2 / 7.0.1                      | Approved component test boundary; MIT                                      |
| jsdom                                  | 30.1.3                                       | Newly required DOM environment for component tests; MIT                    |
| Playwright                             | 1.64.1                                       | Existing browser test baseline reused; Apache-2.0                          |
| ESLint / Prettier                      | 10.12.0 / 3.9.10                             | Retained static/formatting baseline; MIT                                   |
| Stylelint / standard SCSS config       | 17.16.0 / 17.0.0                             | Required style gate; MIT; open transitive advisory D098                    |
| Knip                                   | 6.41.0                                       | Required unused-file/export/dependency gate; ISC                           |
| Tauri CLI / Rust runtime / build crate | 2.12.2 / 2.12.3 / 2.7.2                      | Approved native shell, lockfile pinned; MIT or Apache-2.0                  |
| Rust                                   | 1.91.1; nightly-2026-10-14 for LLVM coverage | Existing supported native toolchains pinned; separate language measurement |

Date-fns, date-fns-tz and decimal.js are now installed for 01.3's `DateUtils`, `NumberUtils` and exact-rank responsibilities. D3, RxJS, i18next/react-i18next, routing and user-event retain their approved responsibilities and are installed when consumers arrive. `StandardModalLayout`, mutation APIs and adapters remain pending. No new application server, state framework or commercial quota system is introduced.

All 406 registry package name/version/checksum tuples in the desktop Cargo lockfile are a subset of the previously reviewed native-proof lockfile. Existing Linux GLib/proc-macro findings D009/D010 therefore remain applicable; this is not a new clean native advisory audit. A fresh standalone Cargo advisory tool was unavailable locally.

`bun audit` currently fails on the Stylelint `braces` advisory recorded in D098; no patched registry release or passing audit is claimed. The initial Ionic entry also retains Vite's size warning under D100. The [01.1 evidence](../plans/migration/evidence/01.1-workspace-gates.md) records actual checks, earlier failures, cache receipts, scope and CI limitations. Local hooks and CI use the same implementation commands; hosted CI execution and the full supported desktop matrix remain pending.

## Dependency dispositions

Slice 00.5 adds no dependencies. Existing Zod/Vitest enforce the observation
decision; Playwright drives installed Chrome through an explicit uncached
`probe:loopback` task. Python standard-library effects reuse the hosted guard;
Swift calls the native Security framework in a disposable synthetic fixture.
No product secret-store, font, banking or inference library is selected by
these proofs. The complete G8 inventory still belongs to phase 01.

## External capability additions in 00.5

Paths below are relative to `packages/feasibility`. The eighth pure TypeScript
file is included by the existing `src/**/*.ts` coverage glob, including when
unimported; no threshold, exclusion or ignore directive was added.

| Source                                                                        | Classification and verification                                                                                                                                        |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/observation-window.ts`                                                   | Pure elapsed-window/receipt validation and decision; unit-only 100% statements, branches, functions and lines                                                          |
| `observation-guard.ts`                                                        | Stdin/stdout effect boundary used by hosted collection; rejects malformed evidence without echoing it                                                                  |
| `probes/keep-alive.py`                                                        | Opt-in test-only hosted/native process orchestration, parameterized SQL, profile via stdin, private receipts, guarded cleanup, deadline and duplicate-attempt handling |
| `probes/keep-alive.sql`, `probes/keep-alive-self.sql`                         | Disposable hosted fixture schema/RPC and self dispatcher; real local permission/expiry tests, actual hosted self-HTTP preflight; ten-day outcome pending               |
| `probes/public-capabilities.py`                                               | Explicit public-network test effects; fixed origins, redirects refused, bounded responses, public synthetic demo only                                                  |
| `probes/keychain-macos.swift`                                                 | Native test-only keychain lifecycle effects and assertions; synthetic item removed and absence checked; not product/native pure logic                                  |
| `tests/observation-window.unit.test.ts`                                       | Independent elapsed, gap, clock, contamination, state and immutability cases                                                                                           |
| `tests/keep-alive.integration.test.ts`, `tests/external-boundary-controls.py` | Real disposable SQL authorization tests, stdin opt-in refusal and ten offline effect-boundary controls                                                                 |
| `tests/network.loopback.test.ts`, `vitest.loopback.config.ts`                 | Test-only browser/socket/CDP effects and configuration; four actual Chrome cases, explicitly separate from unit coverage                                               |

The [00.5 evidence](../plans/migration/evidence/00.5-external-capabilities.md)
records failures, live start, pending scopes and the exact resumption action.
The TypeScript gate expands only for the pure observation module. Swift and
Python here are nonproduction fixture/effect code, not unmeasured product
business logic. There is no UI change or shipped frontend version in this
slice. Existing native Rust coverage remains separately enforced.

## Recovery dependencies

Slice 00.4 adds private feasibility dependencies `age-encryption` 0.3.1 (BSD-3-Clause) and `@playwright/test` 1.64.1 (Apache-2.0). The former provides the required streaming binary age/X25519 behavior; the latter implements the already approved browser test baseline. Node/browser support, source APIs, licensing, current maintenance, and available advisories were reviewed. `bun audit` passed after both additions. Their exact transitive versions are in the root lockfile. No product dependency or completed redistribution review is implied.

## Recovery proof additions in 00.4

The archive fixture additionally pins `@zip.js/zip.js` 2.23.0 (BSD-3-Clause, no runtime dependencies). Its streaming writer stores independently encrypted age entries without ZIP-level encryption or compression. Runtime compatibility, maintained APIs, licensing, and current advisory results were checked; `bun audit` remains clear. `probes/browser/archive.ts` owns effectful Worker/OPFS/download lifecycle and stale-stage cleanup; `archive.worker.ts` owns effectful encryption/ZIP/file streaming and stored-byte CRC readback before readiness. `tests/browser/archive.spec.ts` exercises actual desktop downloads, cancellation, quota rejection, reload cleanup and an actual OPFS ciphertext-corruption/refusal/retry control. All eleven desktop cases pass after readback verification is added. `tests/browser/fixture.ts` creates and removes isolated persistent browser profiles; `tests/browser/memory.ts` samples local Chromium process RSS. These are nonproduction effect/test boundaries, not pure business modules. Separate browser, Worker, and browser-test TypeScript configurations check the appropriate platform APIs without unchecked casts.

| File under `packages/feasibility`                                                                   | Classification and verification                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `probes/prepare-age.py`                                                                             | Effectful, opt-in download/checksum/allowlist extraction of pinned CLI tools into ignored local storage                                                                          |
| `tests/age-cli-pty.py`                                                                              | Test-only process/terminal boundary; synthetic passphrase over stdin and echo-disabled PTY; bounded termination                                                                  |
| `tests/age-streams.recovery.test.ts`                                                                | Nonproduction interoperability, streaming, integrity, and wrong-passphrase scenarios; 12 Vitest cases pass                                                                       |
| `probes/native-backup.py`                                                                           | Effectful disposable native database/backup/restore orchestration; full and incremental verification, corruption refusal, invalid chain, and full fallback restore pass on macOS |
| `probes/browser/main.ts`                                                                            | Nonproduction DOM/Worker lifecycle boundary, response validation, cancellation, timeout, and cleanup; built browser suite                                                        |
| `probes/browser/recovery.worker.ts`                                                                 | Nonproduction random key, crypto, allocation, and Worker messaging effects; unchanged work factor 18                                                                             |
| `tests/browser/recovery.spec.ts`                                                                    | Browser e2e scenarios and process memory sampling; five Chromium cases pass; separate physical Android cases also pass; Apple device evidence remains pending                    |
| `vitest.recovery.config.ts`, `playwright.recovery.config.ts`, browser HTML/TypeScript configuration | Declarative test/build wiring; browser build and type checks pass                                                                                                                |

There is no added pure product source. The current seven-file pure feasibility scope includes the device-target and archive-capacity guards. These fixtures do not fulfill production backup contracts, complete real-device coverage, or source-classification enforcement for phase 01. [Recovery evidence](../plans/migration/evidence/00.4-recovery-progress.md) records exact results and limitations. D057 adds `pg_waldump` to the native package inventories and preparation scripts; corrected Mac and both Linux resource/package/recovery checks pass. Windows package and native lifecycle checks pass, including the complete approved-metric repeated-recovery replay. D057, D066, D067, and D068 are resolved for their recorded fixture scopes.

## Physical Safari fixture additions in 00.4

All paths below are relative to `packages/feasibility`. These are nonproduction test/effect boundaries, not application business logic. The shared archive Worker, age library, and ZIP writer remain the single implementation under test. No new product dependency is introduced. Native effects use the selected Xcode/Foundation/UIKit/XCTest toolchain; cloud orchestration uses Python standard-library and existing Google CLI boundaries. The existing covered TypeScript cloud ownership guard also protects the integrity VM.

| Source                                                                                         | Classification and verification ownership                                                                                                                                         |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `probes/browser/diagnostics.ts`                                                                | Effectful test-only DOM counters, initial UUID correlation, accessibility diagnostics, and real OPFS/marker inspection; strict TypeScript, lint, and actual Chromium regression   |
| `probes/ios/FixtureServer.h`, `FixtureServer.m`                                                | Native test-only loopback asset transport; allowlisted paths, bounded headers/timeouts, concurrency and refusal controls                                                          |
| `probes/ios/FixturePressure.h`, `FixturePressure.m`                                            | Native test-only filesystem allocation/cancellation/owned cleanup; real small-allocation controls and separately evidenced physical-device tests                                  |
| `probes/ios/FixtureExport.h`, `FixtureExport.m`                                                | Native test-only file/network upload boundary; fixed HTTPS host, no redirects, bounded streaming, private capabilities, local refusal controls and actual iPad export             |
| `probes/ios/driver.m`                                                                          | Test-only UIKit Files picker, exact selected filename, coordinated file read, streamed platform SHA-256, receipt/export and physical-pressure UI effects                          |
| `probes/ios/SafariAccessTests.m`                                                               | Actual Safari/native UI scenarios for archive readback, generation/save-prompt cancellation, physical disk pressure, cleanup and retry                                            |
| `probes/ios/pressure-controls.m`, `export-controls.m`, `server-control.m`, `controls.py`       | Nonproduction host integration/control scenarios, with real filesystem, process, HTTP and compilation boundaries; no hosted credential use                                        |
| `probes/ios/cloud-controls.py`                                                                 | Fifteen offline process/HTTP-boundary controls covering ownership, finalization, failed listing/collection and cleanup, uncertain submissions and destination/redirect refusal    |
| `probes/ios/build.py`                                                                          | Explicit signed-build orchestration; allowlisted source copying, effective plist/profile/signature checks, selected tests, package integrity and private-path review              |
| `probes/ios/cloud.py`                                                                          | Opt-in provider process/HTTP orchestration; isolated private bucket, immutable package receipt, exact submission identity, bounded waits, actual JUnit checks and guarded cleanup |
| `probes/ios/verify-cloud-archive.py`, `verify-download-on-vm.py`, `cleanup-verified-bucket.py` | Opt-in independent artifact verification and exact-resource cleanup; archive remains on cloud host, native SHA comparison plus independent CRC/age checks                         |
| `probes/ios/FixtureInfo.plist`, `.clang-format`, Xcode project and shared scheme               | Declarative test/build/format wiring; no signing identity or user state                                                                                                           |

`probe:ios-controls` is an explicit uncached Turborepo task for a Mac with Xcode. Public helper controls pass after correcting a nullability error in the first test-control compilation; the physical iPad archive/export and independent integrity pass. The tighter iPad low-storage case and public cancellation scenarios now pass; the final Android regression passes. The large-log collector is verified. The complete tighter iPhone pressure case passes and resolves D087. Stored-byte CRC readback and its corruption control pass locally, and the final current-source Android and both Apple all-scenario regressions pass with independent saved-archive integrity and cleanup. D092 is resolved. D090 preserves earlier unexplained pressure variation; current strict refusal/cleanup/retry proofs pass on both devices. Fifteen offline controls retain evidence across listing and collection failures. Root TypeScript/Rust pure coverage remains separate; these test-only modules do not expand product pure-code coverage or satisfy phase 01 source-inventory/CI enforcement.

## Initial dependency baseline

| Dependency                                                  | Disposition and scope                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Bun 1.3.13 / Node 22.22.3                                   | Approved package manager and compatible test runtime; one root lockfile              |
| Turborepo 2.11.8                                            | Approved root task dispatch; integration deliberately uncached                       |
| TypeScript 5.9.3                                            | Strict checks; within typescript-eslint's declared supported range                   |
| Vitest / coverage-v8 5.0.4                                  | Approved matching unit/integration runner and coverage provider, executed on Node    |
| Vite 8.3.4                                                  | Vitest peer; shared frontend implementation remains pending                          |
| Zod 4.6.7                                                   | Approved runtime validation; types inferred from schemas                             |
| ESLint 10.12.0 / typescript-eslint 8.71.2 / Prettier 3.9.10 | Approved analysis and formatting; exact companion packages in lockfile               |
| Official PostgreSQL 17.11 container                         | Disposable test engine, pinned by image digest; not the native distribution artifact |

These are development/test dependencies; the private feasibility package is not shipped. Registry metadata, compatible runtime/peer ranges, existing empty implementation inventory, and `bun audit` were checked. Package licenses are permissive; complete transitive redistribution/notice review remains pending before release. React, Ionic, SASS, Playwright, Stylelint, Knip, i18next, currency/date libraries, D3, RxJS, and their retained consumers will be inventoried in phase 01, not replaced or silently dropped.

## Source classification

| File under `packages/feasibility`                  | Classification / owner                                                                | Evidence                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/disposable-target.ts`                         | Handwritten pure validation and destruction policy; phase 00                          | Explicit `src/**/*.ts` unit coverage includes unimported modules; per-file 100% all four metrics                   |
| `src/cloud-target.ts`                              | Handwritten pure cloud fixture identity and cleanup policy; phase 00                  | Included by the same pure-source coverage glob; hostile/foreign VM rejection unit cases                            |
| `src/desktop-proof.ts`                             | Pure validation of completed interactive proof and exact VM/source identity; phase 00 | Included by the same pure-source glob, all four metrics 100%; foreign, incomplete, and malformed receipt rejection |
| `desktop-proof-guard.ts`                           | Nonproduction stdin/stdout receipt boundary                                           | No credentials loaded; delegates completed-result policy to the covered guard                                      |
| `tests/desktop-proof.unit.test.ts`                 | Synthetic proof acceptance/rejection cases                                            | Interactive/session/exit-code checks, exact source and VM identity, immutability                                   |
| `cloud-guard.ts`                                   | Nonproduction stdin/stdout validation boundary for opt-in cloud checks                | Does not load cloud credentials or Git metadata; delegates policy to the covered guard                             |
| `tests/cloud-target.unit.test.ts`                  | Nonproduction cloud ownership/security scenarios using synthetic identifiers          | Exact VM identity, single disposable disk/network, absent service identity, and bounded lifetime                   |
| `src/disposable-database.ts`                       | Process/SQL/timer/randomness orchestration; phase 00                                  | Excluded from pure-unit metric by exact path; real Docker integration tests; no financial/domain calculations      |
| `tests/disposable-target.unit.test.ts`             | Nonproduction unit tests and synthetic observations                                   | Guard success, immutability, malformed and hostile target rejection                                                |
| `tests/disposable-database.integration.test.ts`    | Nonproduction integration scenarios                                                   | Actual PostgreSQL write/reset and refusal preservation                                                             |
| `vitest.config.ts`, `vitest.integration.config.ts` | Declarative configuration wiring                                                      | Executed by the test commands                                                                                      |

Root `eslint.config.mjs`, `turbo.json`, manifests, and TypeScript configuration are declarative wiring. No production core/platform/UI/native/Edge source exists in slice 00.1. Complete-source classification enforcement and its negative control are still pending in phase 01; this table alone does not satisfy R37. Coverage scope must grow with every new executable module. No shared product utility is implemented yet.

## Native proof additions in 00.2

The private `packages/native-probe` fixture pins Tauri/API 2.12.3, CLI 2.12.2, build support 2.7.2, and optional WebDriver plugin 1.5.0. They implement the approved native boundary and the documented embedded automation route. Rust 1.91.1 compiles the package; nightly 2026-10-14 measures branch coverage separately. Direct native libraries use MIT or MIT/Apache licensing; the PostgreSQL source includes its license. The [transitive review](../plans/migration/evidence/00.2-dependencies.md) identifies additional license expressions and two unresolved Linux dependency warnings. Redistribution/notice verification remains pending. No native fixture code is a second implementation of product business logic.

| File under `packages/native-probe`                                                | Classification and verification                                                                                                                          |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`                                                                     | Nonproduction UI event/IPC orchestration; real packaged native scenario                                                                                  |
| `index.html`, `src-tauri/icons/icon.png`                                          | Synthetic protocol fixture markup and plain-color test icon                                                                                              |
| `tests/packaged.native.test.ts`                                                   | Native integration scenario and effectful process/fixture cleanup                                                                                        |
| `src-tauri/src/lib.rs`                                                            | Pure disposable-marker guard; native unit tests enforce per-file 100% LLVM regions/branches/functions/lines under the approved Rust measurement decision |
| `src-tauri/src/marker.tests.rs`                                                   | Native unit tests, excluded from the source measurement                                                                                                  |
| `src-tauri/src/probe.rs`                                                          | Test-only native process/filesystem/SQL orchestration with mapping callbacks; complete pure/mixed-native coverage remains pending                        |
| `src-tauri/src/main.rs`, `src-tauri/build.rs`                                     | Runtime/build composition with explicit test feature; Clippy, builds, and driver-absence checks                                                          |
| `prepare-postgres.sh`, `verify-postgres.sh`                                       | Effectful source acquisition/build/packaging and binary inspection scripts; actual Mac runs                                                              |
| `measure-coverage.sh`, `measure-coverage.py`                                      | Effectful native unit/coverage orchestration; baseline and uncovered-branch/unimported/unclassified rejection controls pass                              |
| `native-source-inventory.json`                                                    | Reviewed Rust fixture classification; reconciled with actual source before measurement                                                                   |
| `verify-driver-absent.sh`                                                         | Release graph/binary/signature/listener inspection; actual Mac run                                                                                       |
| `build-probe.sh`                                                                  | Effectful build composition with compiler path normalization; debug and release Mac builds                                                               |
| `verify-artifact-privacy.sh`                                                      | Effectful binary/resource inspection; old bundle rejected, rebuilt resources and both bundles pass                                                       |
| `verify-network-isolation.sh`, `network-isolated.macos.sb`                        | Effectful native test runner and OS policy fixture; positive loopback and negative outbound controls, actual packaged scenario                           |
| `postgres.macos.files`                                                            | Explicit generated-resource inventory; substituted executable rejected even when file count matches                                                      |
| `vitest.config.ts`, manifests, lockfile, TypeScript/Tauri/toolchain configuration | Declarative wiring; no claim that configuration alone satisfies a gate                                                                                   |

Linux additions are also feasibility code: `linux.Dockerfile` is declarative build wiring; `linux-probe.py` orchestrates the isolated build/run and verifies cleanup ownership; `prepare-postgres-linux.sh` acquires/builds/packages native resources; `verify-postgres-linux.sh` and `verify-linux-packages.sh` inspect ELF/package contents and release behavior; `postgres.linux.files` is the explicit resource inventory. `cloud-native-probe.py` is an explicit opt-in orchestration boundary for the authorized temporary VM lifecycle; it stores provider responses only in private Git metadata and delegates VM cleanup policy to the covered TypeScript guard. Their actual verification status belongs in the [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md). The existing nonproduction scenario now selects the appropriate packaged artifact for Mac, Linux, or Windows.

The native package has no broad pure-code exclusion masquerading as coverage. Its incomplete scope is explicit in [00.2 evidence](../plans/migration/evidence/00.2-native-progress.md). Foundation must enforce complete classification and native gates before dependent implementation passes.

Windows preparation adds `prepare-postgres-windows.py` as effectful archive acquisition, integrity checking, and allowlisted extraction, with `postgres.windows.files` as its reviewed native-resource inventory. Static inspection and rejection-control results are recorded separately in [Windows preparation](../plans/migration/evidence/00.2-windows-progress.md); Windows execution results and failures are recorded there, including the passing final interactive lifecycle.

Windows builds, package inspection, and the interactive native continuation pass; the final fresh public orchestration also passes: `windows-probe.ps1` orchestrates pinned tool acquisition; `windows-environment.ps1` configures process-local fixture paths; `windows-build-and-test.ps1` performs native archive acquisition, builds, and analysis; `verify-windows-native.ps1` bounds network access during the native proof; `build-probe-windows.ps1` configures MSVC and packages MSI artifacts; `verify-windows-packages.ps1` inspects resources, dependencies, privacy, and release-driver absence; `extract-windows-package.ps1` supplies bounded, consistently quoted MSI extraction for both package checks and the native scenario. `windows-toolchains.json` pins acquisition inputs, and `src-tauri/tauri.windows.conf.json` selects the synthetic ICO for Windows packaging. The ICO is a format conversion of the existing synthetic fixture icon. The test-only Rust process fixture and shared native scenario now include Windows paths and password-authenticated loopback transport; this is not production supervisor or secret-storage implementation.

The native-test feature now directly uses the already-locked `dunce` 1.0.5 canonicalization utility (MIT/Apache-2.0). It preserves real-path resolution while avoiding unnecessary Windows verbatim prefixes rejected by PostgreSQL. The lockfile change adds the existing package as a direct optional dependency without changing its version or introducing another transitive package. This addresses D030 in the nonproduction process fixture.

Windows resource preparation now merges `postgres.windows.utf8.manifest` into each pinned PostgreSQL executable (ten in 00.2, eleven after the 00.4 `pg_waldump` correction) using the Windows SDK manifest tool. Existing manifest settings are preserved by the SDK merge, and the embedded result must match it exactly. Read-only verification independently regenerates the prepared bytes from the pinned archive, including all unchanged data/notices. `verify-windows-resource-controls.py` exercises the real preparation and rejection of a modified executable, unexpected file, and missing file using disposable copies. These are effectful, nonproduction packaging fixtures; their Windows resource execution and rejection controls pass. The completed 00.2 workflow is historical; the current 00.4 recovery status remains separate.

The Linux fixture has an opt-in older ABI environment, selected through `linux-probe.py --minimum-runtime` or the cloud runner's `--linux-minimum-runtime`. The existing Ubuntu proof remains the default. The alternate official openSUSE Leap image is digest-pinned; repository metadata confirms glibc 2.31 and updated WebKitGTK 4.1 support. This is a compatibility experiment using an older distribution, not an added supported product distribution or shipped runtime. `verify-linux-runtime.py` inspects actual app/library GLIBC references and enforces the declared floor in that mode. The x64 continuation and fresh arm64 minimum-runtime build/native replay pass; their exact scopes remain in the Linux evidence. The cloud runner also has an opt-in missing-instance cleanup control; it removes only a freshly created, positively identified disposable VM before exercising the normal remaining cleanup.

The optional probe:offline-host task invokes verify-macos-offline.py for the Mac disconnected-host check. This effectful test orchestration reads native network state before, during, and after the shared packaged scenario, rejects a connected host, and never changes connectivity. It is uncached and excluded from the default connected local gate. A connected-host rejection control passed. The disconnected-host scenario subsequently passed on 2026-10-15 with nine network observations; the current executable and scenario hashes match its retained receipt.

The Windows interactive setup/controller scripts are effectful, nonproduction VM orchestration. Setup positively identifies the bounded disposable VM, uses the hash/signature-pinned Microsoft Autologon utility for one boot, and keeps its random synthetic credential off disk logs and source. The controller disables autologon, validates actual child exit codes, requires an interactive session, and records a private identity-bound receipt. The cloud runner delegates completed-result policy to `src/desktop-proof.ts`; the final public orchestration replay passes. The tool is not bundled with the product. Official utility licensing and product redistribution requirements remain separate from this temporary test use.

## Hosted proof additions in 00.3

`packages/feasibility/src/hosted-target.ts` contains pure free-plan, disposable-project identity, complete-list absence, and service-health policies. The existing `src/**/*.ts` unit scope includes it, including unimported source. The five pure files pass 135 unit cases with all four metrics at 100%. `hosted-guard.ts` is the nonproduction stdin/stdout boundary and never loads credentials; its parsing and dispatch are exercised by process integration tests.

`probes/hosted-provisioning.py` is an opt-in, nonproduction network/process/SQL/receipt orchestrator. It accepts credentials on stdin, uses fixed HTTPS origins without redirects, delegates policy to covered guards, retains identity/source receipts privately, and performs guarded cleanup after either scenario success or failure, preserving both failure outcomes separately. `probes/authenticated-function.js` is nonproduction request/response orchestration testing the hosted JWT gateway and Auth user lookup. Its actual hosted authentication cases pass. `src/realtime-reply.ts` contains pure reply validation and authorization-result policy, included in the per-file unit coverage gate. It accepts only the expected reply reference/topic and a recognized leading operational code, separates initialization retries from authorization denials, and never returns raw service messages. `tests/realtime-reply.unit.test.ts` covers admission, denial, malformed messages, unrelated replies, initialization failures, and attempts to hide an allowed code inside unknown text. `probes/realtime.ts` is the nonproduction WebSocket effect boundary; its three minimal hosted admission/rejection scenarios now pass after a bounded initialization retry. Neither fixture contains product domain logic or counts as pure production coverage.

`tests/hosted-target.unit.test.ts` verifies the guard policies. `tests/hosted-boundary.integration.test.ts` tests the actual guard process and opt-in rejection without hosted credentials. `tests/management-substitute.integration.test.ts` implements a loopback Management API fixture backed by real disposable PostgreSQL. Its companion `tests/management-substitute.py` runs the shared management orchestration with only the network boundary substituted. The shared local scenario passes, including two inconsistent ownership observations and delayed post-deletion absence; hosted Auth, Realtime, and Edge runtime evidence is explicitly separate. These are nonproduction test fixtures, excluded from pure-source measurement.

No new dependency, product UI, frontend version, shared money/date utility, or production core/platform contract is introduced. The developer permits migration testing while prohibiting an upgrade from the free Supabase account. The runner refuses a paid or absent plan and exposes no account-upgrade operation. Full slice evidence and unresolved failures remain in the [hosted checkpoint](../plans/migration/evidence/00.3-hosted-preflight.md).

The opt-in `tests/android/fixture.ts` and `tests/android/recovery.spec.ts` are nonproduction device/browser/process effect boundaries. They select an explicitly authorized disposable cloud ADB target, attach through direct Chrome debugging, and exercise the existing built fixture without duplicating backup business logic. `playwright.android.config.ts` and `tests/android/tsconfig.json` provide uncached sequential test wiring and a fifth TypeScript check. All six physical Android cases pass, including actual filesystem-pressure refusal and retry; default local tests do not start a reservation or load cloud credentials. The standalone `probes/hosted-resource-function.ts` is a nonproduction authenticated Edge resource-measurement fixture; it bundles and passes lint/type checking, with nine hosted measurements and six authentication/input controls passing. `probes/hosted-resources.py` is the opt-in network/process/receipt orchestrator, reusing the existing free-plan and ownership policies, accepting credentials only on stdin, correlating provider CPU/memory logs, and requiring guarded project deletion. `build:hosted-resource` is deterministic bundle wiring; default tests do not contact hosted services. These effect boundaries are excluded from pure-source measurement; the six-file feasibility scope includes the device identity guard below.

The physical recovery fixture adds Windows-specific current-user ACL enforcement, random password-authenticated loopback, and file-backed process output while retaining one shared full/incremental restore scenario. The Linux container and Windows isolated verification now invoke that scenario after package/native checks. Both Linux cloud replays pass. Windows package checks and a direct recovery task pass; the integrated replay later failed an incremental-efficiency assertion under D067. `probes/run-native-backup.ts` is a bounded process boundary that selects the platform executable name and propagates its exit status; actual Windows execution and Unix launch/failure controls pass. The fixture now performs ordinary baseline maintenance before its small-change measurement and retains failure measurements. The explicit `--physical-recovery-only` cloud mode repeats three fresh-cluster scenarios without rebuilding unchanged desktop artifacts; Linux passed all three; Windows passed one then failed the second total-size assertion. The subsequent cloud diagnostic passes all three scenarios, reporting WAL/non-WAL sizes and complete correctness evidence before the unchanged size assertion. Those passes do not explain the earlier intermittent failure. The developer subsequently approved a non-WAL under-5% metric, counting all files outside `pg_wal` including metadata, retaining every required WAL file, and reporting both ratios. The fixture and three-receipt controller enforce that definition; fresh Linux repetitions and the complete Windows workflow with three recovery scenarios pass, including detailed log collection and independent cleanup. This changes feasibility measurement orchestration, not product recovery logic. Large artifacts and build intermediates stay on disposable cloud hosts under the developer's storage constraint.

`src/device-target.ts` adds pure validation of authenticated device-creation receipts and exact later session identity; it expands the measured TypeScript inventory to six files. `tests/device-target.unit.test.ts` covers foreign projects/devices, malformed receipts, mutable provider metadata, and rejection of listings as ownership evidence. `device-guard.ts` is the credential-free stdin boundary; `tests/device-boundary.integration.test.ts` verifies that boundary and opt-in rejection for the device and hosted-resource scripts. All six files currently pass per-file 100% statements/branches/functions/lines.

`probes/device-streaming.py` is an opt-in cloud-host-only process/network/receipt orchestrator. Its authenticated provider transport is acquired with a pinned SHA-256 into ignored storage, with Python dependencies pinned in `probes/device-requirements.txt`; these are test-host tools, not application dependencies or redistributed product files. `probes/prepare-android-host.sh` prepares pinned Node/Bun and isolated Python dependencies only on the disposable Linux host. The existing cloud VM controller gains an Android workload using the same covered VM ownership guard, lifetime bound, and deletion flow. It sends only a short-lived credential over encrypted stdin and collects small receipts, keeping archives/builds on the VM. Ubuntu 24.04 supplies a supported Python runtime for this workload; native compatibility builds retain their existing environments. D065 preserves the first failed cloud run. Corrected five-case and six-case cloud replays pass, with independent device and VM cleanup audits.

The current 00.4 cloud controller also preserves the observed interactive result before log collection and bounds IAP transfer retries to three attempts with 15-second delays. Four interruption/success controls and Python syntax pass. D068 preserves the historical failed transfer; the new complete cloud regression, all three recovery receipts, and independent cleanup pass. This is test orchestration, not additional pure product source.

The physical iPadOS 16.6 diagnostic exposes OPFS and Web Locks but no `StorageManager.estimate()`, then reports a TypeError before any archive bytes are written (D072). `src/archive-capacity.ts` now owns the pure estimate policy and expands the classified feasibility scope to seven files. Unit cases distinguish an unavailable advisory API from malformed or insufficient estimates, preserve the 16 MiB margin where estimates exist, and reject invalid request sizes. The Worker uses its unchanged bounded streaming, write-return/file-size checks, and quota-error handling when the estimation API is absent. No quota value is invented. The root gate passes 174 freshly executed unit cases, all seven pure files at per-file 100% across four metrics, fresh native coverage/rejection controls, and 14 fresh integration cases. Unchanged native lint/type-check tasks reuse cache. The browser build and physical iPadOS 16.6 128 MiB preparation/removal/empty-staging replay pass. The updated physical Android regression passes all six cases with independent resource cleanup. The exact-run near-1 GB iPhone download/import/cleanup and independent cloud archive integrity checks also pass. The final current-source iPad download and both Apple cancellation/storage-pressure scenarios also pass, with independently verified archive integrity and resource cleanup. This adds no product domain implementation or dependency.

### Phase 02.3 privilege and structural guards

Migrations `0015`–`0018` are effectful database boundaries with real PostgreSQL
assertions, not TypeScript coverage exclusions for portable policy. The complete
`supabase/access-matrix.json` is checked against both live catalogs. The five
policy/category/financial/transfer test and race-fixture files are nonproduction
verification code. No new pure TypeScript module or dependency is introduced;
all 31 existing pure files retain per-file 100% across all four metrics. Source
classification now covers 234 files. The hosted identity probe adds effective
grant, column-access, RLS and manifest readback on an isolated real project.
The [checkpoint evidence](../plans/migration/evidence/02.3-database-invariants.md)
records the full aggregate, failed race diagnostic, corrected proof and cleanup.

The next 02.3 increment adds effectful migrations `0019`–`0021`, two database test
files and shared nonproduction browser-server constants. Classification covers
240 files; pure TypeScript scope remains 31 files at per-file 100% across all four
metrics. Quantity/rank SQL helpers reuse the canonical decimal contract, with
real persistence tests using `generateSortValues`. Browser fixtures use dedicated
loopback ports with strict startup and no existing-server reuse. No dependency or
product UI flow is added. The latest full aggregate has 121 database cases;
[continuation evidence](../plans/migration/evidence/02.3-database-invariants.md#receipt-occurrence-and-exact-decimal-continuation)
records failed attempts, corrections and final hosted cleanup.

The complete history increment adds pure `packages/core/src/history.ts` with
strict account/category/schedule snapshot schemas, `historyEntitySchema` and
inferred types, exposed to features through `packages/platform`. Four focused
unit cases cover its refinements; the full gate has 333 unit cases and all 32
pure TypeScript files at per-file 100% statements/branches/functions/lines.
Migration `0022_history_snapshots` is the authoritative database boundary, with
eight real database cases and a shared synthetic history fixture. These effect
and fixture classifications do not claim SQL unit-coverage percentages. The
complete aggregate passes 129 database cases, and source classification covers
245 files. No dependency or UI feature is added. See the
[history evidence](../plans/migration/evidence/02.3-database-invariants.md#complete-history-snapshot-continuation).

The budget-command increment adds pure `packages/core/src/budgets.ts` with
strict normalized inputs, full budget entities and committed results. Four unit
cases cover refinements; the full gate has 337 unit cases and all 33 pure
TypeScript files at per-file 100% across all four metrics. Effectful migrations
`0023`–`0025` add statement-level lifecycle serialization and the authorized
budget boundary. Eight ordered lock cases and twenty-seven budget cases are
real database tests; the complete aggregate has 164 cases. Classification covers
252 files. The opt-in hosted probe now validates real budget RPC responses against
the shared result schema and verifies commit/replay/deletion through actual Auth.
No dependency or feature UI is added. Local financial readiness, adapters and
populated-budget disposal remain pending.

The account-command increment adds pure `accounts.ts` and shared
`entity-fields.ts`; budget name validation reuses that common boundary.
`sumMinorUnits` now validates exact final sums rather than row-order-dependent
partials. The focused unit run passes 341 cases with all 35 pure TypeScript files
at per-file 100% statements/branches/functions/lines (950/950, 569/569, 252/252,
861/861). Shared authenticated fixtures replace duplicated budget/account setup.
Migration `0026` remains effectful SQL verified by real database tests, with no
SQL percentage claim. Source classification covers 258 files. The first focused
account/budget/catalog/policy run passes 79 cases; all 35 corrected account cases pass, including ten synchronized race scenarios
and explicit platform-independent Unicode uniqueness. The complete foundation
gate passes 199 database cases. Real hosted account/budget/identity continuation and independent cleanup pass. No dependency or
product UI is added.

The category-command increment adds pure `categories.ts`, reuses shared
name/text/rank/description fields, and exposes complete flat category results.
The focused run passes 344 unit cases and all 36 pure TypeScript files at
per-file 100% statements/branches/functions/lines (958/958, 569/569, 256/256,
868/868). Twenty-five category command cases join existing tree/catalog/policy
checks in a passing 53-case run. Six synchronized command scenarios cover
creation/reparenting/revocation under both isolation levels. Migration `0027`
remains effectful SQL; no SQL percentage is claimed. Classification covers 262
files. The complete foundation gate passes 224 database cases and all other
checks. Expanded real hosted category proof and independent cleanup pass.

The flow-command increment adds pure `flows.ts` and composes the existing timing
variants for flat persisted schedule entities and nested calculator projections.
The sequential unit run passes 348 cases, all 37 pure TypeScript files at per-file
100% statements/branches/functions/lines (989/989, 579/579, 270/270, 897/897).
D144 preserves an earlier exploratory package-import/build overlap; the normal
dependency-aware gate already orders these tasks. Migration `0028` remains
effectful SQL, without a SQL percentage claim. Classification covers 266 files.
The first focused database set passes 53 cases including 30 flow cases; all 32
expanded flow cases pass after correcting the D145 synthetic namespace omission. The complete foundation aggregate passes 256 database cases and every required
local check. Expanded real hosted flow proof and independent cleanup pass. No dependency or product UI is
added.

The occurrence-date increment adds private SQL timing normalization and bounded
stable-position lookup, verified against the existing iterative projection in
more than 1,000 comparisons across 24 seeded patterns. A shared explicit
calendar formatter corrects D147 in flow, schedule-definition and history
mappers. Eleven new real database cases join the full passing 267-case suite.
The pure TypeScript scope remains 37 files/348 unit cases at per-file 100% across
all four metrics (989/989, 579/579, 270/270, 897/897). No SQL percentage is claimed.
Classification covers 268 files; all local foundation gates pass. Expanded
hosted date verification and independent cleanup pass. Financial commands and
adapters remain incomplete.

The manual-transaction increment adds pure `transactions.ts`, complete flat
entities and coherent grouped mutation-result validation. The first unit gate
passes 351 cases, all 38 pure files individually at 100% statements/branches/
functions/lines (1,012/1,012, 591/591, 280/280, 918/918). Classification covers
272 files. Catalog types are regenerated; static type/lint/source checks pass.
The first 128-case SQL run fails with two distinct naming defects, retained in
D149/D150. The corrected broader run passes 130 cases; all 53 expanded manual
transaction cases then pass. Ten synchronized financial scenarios cover both
isolation levels. D148 preserves a real category-direction/reversal failure and
its dependency-guard regression. The full foundation gate passes 320 database
cases and all remaining checks. Expanded hosted transaction proof and independent
cleanup pass. No
dependency or product UI is introduced.

## Occurrence overrides and aggregate account deltas

`packages/core/src/occurrence-changes.ts` owns pure strict command, stored entity
and committed result schemas. SQL owns current authorization, explicit field
set/inherit, stable occurrence targeting, versions, receipts and financial
reposting. It shares the stored context, grouped event and account mapping
helpers with transaction commands. `0031_occurrence_changes.sql` adds three
private helpers and one narrowly granted public routine; no dependency or
application server is added. Platform exports inferred contracts only.

All 354 unit cases pass; all 39 pure files are individually at 100% statements,
branches, functions and lines (1037/603/291/941 covered units respectively).
The corrected five-file database run passes 146 cases, including 45 occurrence
cases and eight synchronized occurrence scenarios. D151 retains the incorrect
initial rank assertion and exact correction. Catalog types, lint and type checks
pass. The complete foundation aggregate passes 365 database cases and every
remaining required check. Expanded real hosted occurrence proof and independent
cleanup pass. SQL is tested against PostgreSQL and has no asserted coverage
percentage.

## Resolution and archival continuation

Pure `packages/core/src/resolutions.ts` owns strict transition commands and
coherent committed-result validation. The SQL increment adds a private command
normalizer, stored category-snapshot mapper and public resolution boundary,
reusing existing occurrence context, calendar, balance, history/transaction/flow
mappers and grouped change helpers. No dependency, application server or product
UI is added. Platform exports inferred types; adapters remain phase 04 work.

All 360 unit cases in 31 files pass. All 40 pure files meet per-file 100%
statements/branches/functions/lines: 1070/641/305/973 covered units respectively.
Catalog types, lint and type checking pass; 280 sources are classified. The
corrected 172-case database run includes 51 transition cases and ten synchronized
scenarios. D153/D154 retain the original result-validation gap and invalid
metadata fixture. D146's actual new archival regression passes locally and against the hosted service. The
complete foundation gate passes all 416 database cases and every required
check; expanded real hosted verification and independent cleanup pass. SQL has no measured coverage percentage.

## Trusted image validation continuation

Slice 02.4 adds `packages/core/src/images.ts` for strict PNG/JPEG/WebP envelope,
metadata, digest representation and dimensions. The trusted platform server
entry performs actual pixel decoding and Web Crypto SHA-256, releasing decoder
allocations before asynchronous hashing. It returns a private byte copy with
its metadata; persistence must use that copy. The UI entry does not import the
decoder. English and Spanish validation messages ship with the boundary.

New exact dependency `@imagemagick/magick-wasm` 0.0.44 is Apache-2.0, with no
transitive npm dependencies. The installed decoder reports ImageMagick 7.1.2-32
Q8. The package includes both architectures; only its wasm32 export is used by
this proof. The [supported hosted image runtime](https://supabase.com/docs/guides/functions/examples/image-manipulation)
requires WASM rather than native Sharp. This is a concrete runtime replacement,
not another application server or a second domain implementation. The
[decoder security policy](https://imagemagick.org/security-policy/) disables
external delegates, filters, filesystem paths and all coders except PNG/JPEG/
WebP reads. Input is capped at 2 MiB; dimensions at 16,384 on each axis and
16,777,216 total pixels; pixel-cache memory at 128 MiB; disk/map caching disabled.
The single-frame and pixel-area resource comparisons are exclusive in this
version, so their native values are two and 16,777,217 respectively. Shared
policy retains the inclusive product/security bounds. No account/resource quota
is introduced. Hosted CPU/memory behavior and native delivery need actual
runtime evidence rather than inferred compatibility.

The exact registry/license check adds one locked inventory entry, bringing the
count to 1220. `bun audit --json` reports only the existing D098 advisory; no
passing overall audit is claimed. D157 separately records current security fixes
missing from the embedded engine, which npm audit does not cover. The strict
input/coder boundary is not a claim that every upstream issue is unreachable. Eight synthetic color-image fixtures have
reviewed hashes, dimensions, frame counts and container metadata, with no EXIF,
ICC profiles or personal content. These are test-only assets. Full distribution
notices and native decoder integration retain phases 03/13/14 ownership.

Initial coverage passes 365 cases and all 41 pure files at per-file 100% across
four metrics (1093/666/312/994). The first actual decoder run has six failures
and two passes; D155 preserves its strict-resource-limit cause. Corrected
integration passes eight cases in two files. Static checks, 287-source
classification, bundling and the Deno dependency graph check pass. The full
foundation gate and real hosted decoder proof were pending at that checkpoint. No storage
confirmation, service secret boundary or complete 02.4 pass is claimed yet.

The first complete foundation run passes 416 database cases in 353.08 seconds,
365 unit cases, 41 pure files at 100%, 27 integration cases, 13 component cases,
12 browser cases and all native/rejection/cache controls. It predates the D156
animated-PNG correction. Its 379-input digest is
`ea9bda04c81703ad4c08d97266217190d26f350c11b6ea1552b726d25776e089`.
The corrected chunk guard passes 366 unit cases and all 41 pure files at 100%
(1103/674/313/1003), plus eight actual platform integration cases and renewed
static checks. Subsequent D158 review requires a bounded native snapshot before
every check, avoiding caller-controlled iteration. The final full aggregate
passes 416 database, 366 unit, 28 integration, 13 component and 12 browser cases,
all 41 pure files at 100% (1103/674/313/1003), and every native/rejection/cache
control. The frozen 380-input receipt is in the [02.4 evidence](../plans/migration/evidence/02.4-files-secrets.md).
Real hosted decoder proof and independent cleanup pass for these exact inputs.
The full pixel ceiling decodes/hashes in an observed 335.72 ms; runtime memory
fields are post-operation observations, not peak/RSS claims. D155/D156/D158
are resolved, while D157 remains open. File/secret protocols remain unimplemented.

## Phase 03.1 shared data and hosted transport increment

No dependency is added. Existing core command/result/bootstrap schemas remain
the only financial data contract. Core adds strict isolation contexts and a
portable operation allowlist; the platform owns scope lifetimes, common data
orchestration and the injected hosted HTTP effect. Pure deadline, correlation,
credential, destination and response-length policies receive unit-only per-file
coverage. The existing interruptible promise and bounded response reader are
shared with image services, preserving one cleanup implementation.

A synthetic conformance scenario exercises all seven mutation families through
the public data methods and checks independent committed financial state. The
disposable SQL test uses an explicitly test-only transport; the opt-in hosted
runner invokes the concrete transport with actual user credentials supplied only
through stdin. Default tests do not load the hosted handoff. Actual execution and
remaining native/capability work are tracked in the
[03.1 evidence](../plans/migration/evidence/03.1-adapter-boundary.md).

## Phase 03.1 native boundary increment

`packages/platform/src/native-data-policy.ts` owns pure strict local wire
validation. `native-data-transport.ts` supplies the fixed IPC effect; shared
scope/data orchestration owns cancellation, admission, result validation and
request correlation. The pure data policy limits four active requests per
selected scope. Scope replacement and late cleanup cannot change new capacity.

`apps/desktop/src-tauri/native` is the isolated native policy library, with
explicit UUID, envelope, origin and admission validation. It pins existing
`serde_json` 1.0.154 and `uuid` 1.28.0; every registry version/checksum is already
in the desktop lockfile. The library has 26 registry packages; the desktop
retains 406. Their manifests declare MIT OR Apache-2.0, compatible with the
existing redistribution inventory. No new registry resolution or frontend
runtime dependency is added. The RustSec package-directory checks find no
entries for these two crates, with the known proc-macro advisory as a positive
control. A standalone Cargo advisory tool is unavailable; this is not a clean
full-graph audit and does not resolve D009/D010 or other native findings.

Native policy coverage compiles every classified pure module with its actual
locked dependencies using the pinned LLVM toolchain. Both native owners reject
uncovered branches, unimported pure functions and unclassified nested/root
sources. The shell owns atomic request admission and releases it on completion
or unwinding. Its normal gate now checks both Rust owners' formatting/Clippy,
five actual-handler IPC/concurrency tests and the offline executable build.
Tauri mock-runtime tests use the production builder and generated permissions;
they do not run a packaged WebView. Native database execution and all production
supervisor/recovery behavior remain required. See the
[native evidence](../plans/migration/evidence/03.1-native-boundary.md).

## Phase 03.1 typed capability contracts

The core modules `changes.ts`, `jobs.ts`, `job-schedules.ts`,
`platform-capabilities.ts`, `file-dialogs.ts`, `notification-capability.ts` and
`backups.ts` own strict, inferred public request/result shapes. Existing image
and personal-secret schemas remain their single owners; the latter now export
inferred request types. Shared date utilities export `timeZoneSchema` for both
bootstrap and job-schedule validation, replacing the duplicate bootstrap check.
No scheduling engine or backup cryptography is implemented by these schemas.

`packages/platform/src/capability-contracts.ts` is type-only composition wiring.
Its granular interfaces cover subscriptions, jobs, images/files, personal secrets,
scheduling, backups, dialogs, platform information and notifications alongside
the implemented data adapter. Every established-session method carries explicit
session context. Platform information is the pre-bootstrap connection-context
exception. The existing data adapter reuses the common cancellation-options type.
No interface grants resource authority or announces an implemented service.

The focused verified scope is 469 unit, 98 platform integration, 36 actual identity
database, 13 component and 14 browser cases. All 65 pure TypeScript files meet
per-file 100% statements/branches/functions/lines (1433/915/377/1311). No new
dependency, SQL migration or UI copy is added. Exact failures, limits and the
continuation are in the [capability evidence](../plans/migration/evidence/03.1-capability-contracts.md).

## Phase 03.1 native hosted HTTP continuation

`native-hosted-policy.ts` owns byte-envelope validation and correlation;
`native-hosted-transport.ts` changes the HTTP effect while reusing the existing
hosted data orchestration. Native `hosted_http.rs` in the policy library owns
fixed destination/token routing and byte/response policy. The desktop shell's
separate effect module owns TLS, deadlines and bounded response streaming.
Both commands share the existing atomic admission owner. The opt-in Rust driver
and local TLS fixture are verification sources, excluded from normal product
execution. The native coverage harness retains production module names while
compiling every classified pure file, including unimported modules.

The HTTP client adds 47 reviewed TLS lock entries without changing any prior
registry tuple. Base64 reuses an existing locked version. Focused checks pass
473 unit cases with 66 pure TypeScript files at 100% (1465/929/381/1339), 102
platform integration cases, thirteen actual native command/network cases and
untrusted-certificate refusal before HTTP. Seventeen native policy cases reach
per-file 100% across LLVM regions/branches/functions/lines; both native owners'
four rejection controls pass. The first managed proof and D209/D210 corrections
pass, including a fresh corrected-source managed data run. The complete foundation
aggregate passes 473 unit, 677 database, 121 integration, 13 component and 14
browser cases, all native checks and all rejection/cache controls. The automatic
frontend version is `0.0.49`; current classified source count is 392.
See [native HTTP evidence](../plans/migration/evidence/03.1-native-http.md)
for actual revision limits, dependency review and failures.

## Phase 03.2 database resource integrity

The native `resources.rs` policy owns pinned targets/origins, complete inventories,
bounded manifests, Unix permission rules and integrity observations. Its seven
unit cases contribute to 24 native policy tests, with per-file 100% LLVM coverage
(261 regions, 112 branches, 16 functions, 227 lines). The desktop filesystem
module owns actual enumeration, no-follow file opens and streamed hashes;
five filesystem regressions complement the thirteen command/network cases.

Build scripts own source acquisition, native binary audits, atomic publication,
package trust and private-path remapping. Test scripts cover publication, privacy,
compiled-anchor tampering and authenticated disposable database execution.
Generated desktop PostgreSQL assets have a separate artifact owner, with complete
manifest and binary checks; handwritten scripts/policies remain classified.
Existing locked sha2/libc entries are reused without changing any of the 453
desktop registry tuples or license declarations. The macOS ARM debug package and
packaged database tools pass scoped checks; other supported production targets
and durable supervision remain pending. The complete resource aggregate passes
473 unit, 677 database, 121 integration, 13 component and 14 browser cases, native
and rejection/cache checks. Final permission/fixture corrections pass targeted
verification and a second clean, byte-identical resource build. Frontend `0.0.50`
is retained; 403 source files are classified. See
[resource evidence](../plans/migration/evidence/03.2-resource-integrity.md).

The subsequent target continuation uses an explicit default `desktop-shell`
Cargo feature, required by the application and hosted probe. Resource-only
inspection disables that feature and reuses the same integrity implementation
and compiled manifest anchor. The default macOS Cargo metadata comparison,
including development edges, retains all 294 resolved dependency feature sets.
No crate, version, lock tuple, public IPC, pure runtime function or financial
behavior changes. Four resource controls pass; an isolated dependency leak fails
the graph control. The resource-only Docker stage reuses pinned Rust/ELF tools
and a maintained glibc 2.34 environment without claiming GUI compatibility.

The exact resource manifest now includes a 54,974-byte upstream component-notice
asset, classified as non-executable license material. All four source targets
pass 699-file verification and reproduce their prior 698 file hashes unchanged.
Both macOS debug/release packages pass 704-file checks, omitted-notice/tamper
controls and authenticated database-tool scenarios. Both Linux targets pass
resource/runtime checks and independent cleanup at glibc 2.34; x64 evidence uses
local emulation. D216 retains the old GUI fixture key issue; D217-D219 preserve
corrected dependency coupling, notice omission and stale test expectations.
The complete foundation aggregate passes 473 unit, 677 database, 121 integration,
13 component and 14 browser cases plus native and all rejection/cache checks.
All 66 pure TypeScript files retain per-file 100% (1465/929/381/1339); all four
pure Rust files retain per-file 100% LLVM coverage, including unimported-source
enforcement. Source classification covers 403 files; privacy covers 579 source
files and 59 build artifacts with the existing single exact exception.
Frontend `0.0.51` is retained; all four refreshed macOS packages pass.
Windows production preparation, full Linux packages and durable supervision
remain pending. See the linked resource evidence for exact revision boundaries.

## Phase 03.2 Windows resource preparation continuation, 2026-10-23

The existing effect owner `scripts/database-resources.py` now handles pinned
Windows archive extraction, SDK manifest merging/readback, LLVM PE inspection,
independent reconstruction and atomic resource staging. Its privacy scan adds
both UTF-16 encodings and alignments. The new UTF-8 manifest asset is
non-executable build input. No library dependency, source pin, platform floor,
portable domain logic or native pure-policy module changes.

`scripts/check-windows-resources.py` owns opt-in actual-Windows resource and
Unicode-initialization scenarios, dispatched by an uncached workspace task.
The existing publication tests add archive/import/privacy rejection controls;
compiled-anchor controls select the Windows vendor notice. Nine local methods,
raw 711-file Windows inspection, existing macOS resources and 21 scoped static/
coverage tasks pass. Actual Windows analysis, fifty native policy cases and
eight applicable resource methods pass, with one Unix-only skip. D278 fixes
original ZIP-name validation and its fixture. The full resource scenario remains
failed under D279, with independent cleanup confirmed for all four attempts. The source
inventory adds one test owner. D272 remains a production redistribution gap,
and D274 corrects the earlier stop before internal implementation. See the
[preparation evidence](../plans/migration/evidence/03.2-windows-resource-preparation.md).

## Phase 03.3 Unix storage boundary

The native `storage.rs` policy owns private-entry, ancestor and ACL-tag decisions.
The complete 27-case native policy suite reaches per-file 100% LLVM coverage; storage itself
measures 23 regions, 18 branches, two functions and 21 lines. Existing native pure
files retain per-file 100%, including unimported-source enforcement. The
`local_storage.rs` effect owns descriptor-relative filesystem access, native ACL
inspection, synchronization and persistent locking. The standalone runtime probe,
actual filesystem cases and four child-process scenarios are classified fixtures
and tests. Source classification increases to 409 files; no dependency or
lockfile changes. Full native checks and both glibc 2.34 Linux storage replays pass.
D220–D223 preserve their initial findings and scoped corrections. The boundary
is not yet consumed by the app; Windows ACLs and authenticated durable database
initialization remain pending. See [storage evidence](../plans/migration/evidence/03.3-storage-locks.md).

## Phase 03.3 authenticated Unix connection boundary

`native/src/local_connection.rs` owns environment-name and socket-path policy:
29 complete native cases, with the new file measured at 13/8/3/9 LLVM
regions/branches/functions/lines, all 100%. `local_environment.rs` owns process
replacement and verification; `local_libpq.rs` owns verified library loading,
required SCRAM/OS peer checks and fixed asynchronous readiness. The storage lease
now exposes an immutable path accessor and creates its persistent lock exclusively
before opening an existing entry. No dependency version or lockfile changes.
Opt-in native fixtures cover actual PostgreSQL and controlled authentication
peers; the [connection evidence](../plans/migration/evidence/03.3-authenticated-connection.md)
preserves failed attempts and outstanding integration work.

## Phase 03.3 local database credential boundary

`native/src/local_secrets.rs` owns canonical installation/purpose accounts, exact
credential representation and native error classification. All 34 native policy
cases pass; new policy is measured at 54/10/7/45 LLVM regions/branches/functions/
lines, all 100%. The measured owner also contains stored-value conversion and C-string access.
`local_secrets.rs` owns OS randomness and zeroizing scratch memory;
`local_keychain.rs` owns captured macOS file-keychain effects with atomic creation,
exact scope and non-synchronized lookup. No feature-facing secret IPC is added.

Existing security-framework 3.7.0 and core-foundation 0.10.1 become direct macOS
dependencies; zeroize 1.9.1 gains a direct standard-library consumer. All 453
registry version/checksum tuples are preserved. The maintenance/advisory review,
actual keychain and portable Linux proofs, negative control and pending OS UX
are recorded in [credential evidence](../plans/migration/evidence/03.3-local-credentials.md).

## Phase 03.3 private Unix socket boundary

`native/src/local_sockets.rs` owns canonical short names and validation;
`local_sockets.rs` owns OS entropy and the private namespace lifecycle. It reuses
the verified storage boundary, which now exposes existing-only acquisition and
shared checked descriptor traversal. Exact temporary-root permissions remain in
measured storage policy. No dependency or feature-facing contract changes.

All 36 native policy cases and eight pure Rust files pass their four-metric 100%
gates. Socket policy measures 17/2/3/16; storage policy measures 25/20/2/22.
Actual platform effects, negative-control proof, cleanup and remaining lifecycle
work are recorded in [socket evidence](../plans/migration/evidence/03.3-private-sockets.md).

## Phase 03.3 initialization records and embedded local baseline

`native/src/local_installation.rs` owns bounded canonical metadata and ordered
stage/identity policy. Its 148/22/19/140 LLVM regions/branches/functions/lines
reach per-file 100% in the 39-case native policy suite. All nine pure Rust files
retain their four-metric gate and rejection controls. `local_installation.rs`
in the desktop shell owns lease-bound filesystem reads, exclusively borrowed durable staging,
publication and exact interrupted-write reconciliation.

`scripts/build-local-baseline.ts` is effect orchestration around existing
measured migration policy. Cargo's `local-baseline` feature embeds its checked
output and is required by bundled database builds. No dependency, migration or
feature-facing command changes. Classified filesystem/process and actual
compiled-baseline database tests retain the recovery-required boundary.
See [initialization evidence](../plans/migration/evidence/03.3-initialization-state.md)
for source scope, actual results, build controls and remaining lifecycle work.

## Phase 03.3 authenticated supervisor composition

`native/src/local_supervisor.rs` owns bounded process-record policy;
`local_installation.rs` additionally validates committed database identity and
constructs physical installation identifiers from supplied entropy. Protocol
policy validates the caller and correlates bootstrap with committed scope and
mandatory recovery. The 43-case native suite and ten combined pure files meet
per-file 100% LLVM coverage. New process policy measures 29/16/2/31; installation
measures 159/22/21/154; protocol measures 175/68/21/151.

`local_libpq.rs` owns fixed compiled transaction execution and result draining.
`local_supervisor.rs` owns lease/credential/process orchestration;
`local_runtime.rs` owns bounded lazy worker admission, bootstrap delivery and
joined cancellation/shutdown. The macOS shell supplies OS paths, resource trust
and the existing keychain implementation. Runtime-only SQL binds physical
installation ownership and a restricted login; it does not replace the shared
migration or financial-policy owners. No dependency or lockfile changes.

Standalone compilation retains its Bun-independent feature selection. The
native gate also compiles the baseline-enabled supervisor. Explicit process
fixtures use isolated synthetic credentials; actual keychain access requires a
separate opt-in flag and an owned cleanup ledger. See
[supervisor evidence](../plans/migration/evidence/03.3-supervisor-lifecycle.md)
for failed attempts, actual checks and remaining platform scopes.

The [socket recovery correction](../plans/migration/evidence/03.3-socket-recovery.md)
keeps temporary-root resolution in the existing socket effect owner and composes
exclusive recreation with supervisor process observation. Existing-only reopening
and pure coverage ownership are unchanged. Actual process cases verify clean
and crashed recovery, live/reused PID refusal and damaged-namespace preservation.

The [running-worker correction](../plans/migration/evidence/03.3-worker-recovery.md)
keeps bootstrap retry and cleanup orchestration in `local_runtime.rs`. A failed
supervisor is retired before the next admitted request reloads credentials and
durable state. No pure owner, dependency or feature-facing contract changes.

## Phase 03.3 actual packaged lifecycle fixture

`src/lifecycle_fixture.rs` is nonproduction fixture wiring, compiled only by
`native-lifecycle-test`. It reuses the established pinned WebDriver dependency,
requires a synthetic compiled identifier and matching pre-reserved installation,
and preserves real OS paths, keychain, commands and exit behavior. Production
package checks reject the optional driver dependency and executable markers.
`scripts/check-packaged-local-lifecycle.py` owns opt-in process/WebView driving
and exact-scope cleanup; it does not replace application lifecycle code.

The measured storage ACL policy permits deny-only entries on the immediate
parent as well as ancestors. It still refuses grants and all ACLs on private
storage. Existing pure/effect owners and all ten Rust coverage gates remain.
The desktop lock adds 27 optional test-driver tuples while preserving all 453
previous registry tuples; the shared license catalog remains 1,267 entries.
See [actual verification and limits](../plans/migration/evidence/03.3-packaged-lifecycle.md).

## Shared presentation correction during phase 03.3

The shared client now ports the retained header, fixed-content toolbar branch,
icon/icon-button rendering, home card, inline empty/loading states, settings
card/table-of-contents layout, selection list and standard modal presentation.
`apps/web/src/components/`, `home/`, `theme/` and the adjacent page/modal SASS
hold the presentation. Full feature data, search/overflow consumers, custom
assets and notification consumers retain their phase owners. Home cards were initially exercised
in the synthetic fixture; mounted 06.5 behavior is now recorded in the Home increment above.

`LocaleProvider` and the existing locale session remain the only owners of
committed preferences. The schema adds optional bounded `fontScale` while old
records remain valid. UI language, formatting locale and appearance stay
independent and scoped. Native, hosted and financial APIs are unchanged.

The icon port makes the existing `ionicons` 8.1.0 dependency explicit and retains
`lucide-react` 1.41.0 for the original settings glyph. Named imports keep the
full dynamic icon catalog out of this foundation. The latter declares React 19
support and ISC licensing; the locked license inventory gains one entry. All
previous registry tuples are preserved, with only lockfile placement changes.
The existing development dependency advisory remains unresolved.

The reviewed logo has unchanged pixels and no text/EXIF chunks. The privacy
policy binds its source and both public build destinations to exact bytes.
`scripts/policy/hygiene.ts` remains pure and measured; its new artifact decision
rejects changed bytes and unknown destinations. Source review is not blanket
permission to publish every binary. All new components and synthetic fixtures
are included in the source inventory. See the
[shared UI evidence](../plans/migration/evidence/03.3-original-ui-foundation.md)
for measurements, corrections and remaining visual/adapter scope.

## Local bootstrap lifetime prerequisite during phase 03.3

`packages/platform/src/data-policy.ts` owns the pure operation/mode deadline
decision; only local bootstrap delegates its lifetime to the native supervisor.
`data-adapter.ts` remains the effect owner for timers, scope cancellation,
validation and cleanup. No feature-facing transport selection or new dependency
is introduced. Existing pure-file coverage applies to the new policy function.

`packages/platform/probes/local-bootstrap.ts` is a nonproduction fixture injected
only into a reserved synthetic packaged WebView. It composes the real scope,
adapter and native transport. The existing opt-in packaged controller pauses
only its identified initializer process group, holds it beyond thirty seconds,
and checks cancellable waits, retained native admission, completion and retry.
It resumes that group before every cleanup path. The fixture is absent from
application composition and ordinary production output. It does not supply
product progress UI or prove database crash-replay duration.

## Connection-scoped startup progress during phase 03.3

`packages/core/src/local-startup.ts` owns the strict stage schema, inferred type,
and typed message-key mapping. It is included in unit-only per-file coverage.
`packages/platform/src/native-startup-progress.ts` owns native invocation,
connection capture, timeout, cancellation, sanitization and single-read admission
as effect orchestration. `LocalStartupProgressCapability` exposes only the
connection-scoped read; features do not import native invocation APIs.

The pure native `local_progress.rs` owns fixed stage serialization and connection
matching. It is classified in both source inventories and measured by the
existing LLVM gate, including its unimported-source and rejection controls.
`local_runtime.rs` publishes snapshots alongside its existing supervisor effects;
the shell's explicitly permitted command reads them without startup admission.
No SQL, dependency, lockfile, or credential-storage contract changes.

`DelayedSpinner` ports the original full-page caption and content wrapper;
`HomeCard` explicitly retains inline presentation. `LocalStartupProgress` uses
that component, `EmptyListMessage`, and existing Ionic controls and SASS for
localized, accessible observation, retry and cancellation. Separate component
and browser tests cover lifecycle behavior. Mode-entry/application composition
remains 06.1. The [progress evidence](../plans/migration/evidence/03.3-startup-progress.md)
records exact coverage, original-source visual comparison, native/package
verification and remaining acceptance limits.

## Windows storage prerequisite, 2026-10-22

`apps/desktop/src-tauri/native/src/windows_storage.rs` owns pure Windows path,
metadata, ownership and ACL policy. Its six unit cases exercise explicit hostile
and boundary matrices; the file reaches 100% LLVM regions/branches/functions/lines
at 93/54/6/93. All twelve native pure files and both owners' rejection controls
pass. `apps/desktop/src-tauri/src/windows_storage.rs` owns Win32 handle, token,
security-descriptor, protected creation and process-lock effects. The existing
`LocalStorageLock` library surface selects that implementation only on Windows.
The supervisor's Windows consumer remains pending.

The Windows-specific direct dependency `windows-sys` 0.61.2 reuses the already
locked and licensed binding package. No package version/checksum changes.
The standalone storage probe and `scripts/check-windows-storage.py` own the eleven
actual Windows scenarios. `bun run verify:windows-storage` uses a separate
uncached Turbo task. Root and native source inventories classify every new file.
Both Windows targets compile with Clippy, and local native/static gates pass.
Actual Windows Server 2022 x64 execution passes fifty policy cases and all eleven
storage methods, including protected ACLs, process competition, held paths,
permission refusal and failure cleanup. The fixture disables its own privileges
and verifies effective OS denial before testing native refusal. No Windows
client, minimum-version, packaged supervisor or full platform pass is implied. See the
[scoped evidence](../plans/migration/evidence/03.3-windows-storage.md) for the
failure, security review, complete commands and required continuation.

## Phase 03.3 Windows initialization metadata, 2026-10-23

`local_installation.rs` now reuses the existing pure installation policy on Unix
and Windows. Platform-specific file effects retain checked leases, bounded
canonical reads, exclusive staging and exact interrupted-write reconciliation.
`windows_storage.rs` adds protected creation/opening of the two fixed records
and write-through publication. The native storage probe remains test-only and
accepts synthetic record operations only under its explicit runtime-probe feature.

`scripts/check-windows-installation.py` owns eight actual Windows metadata methods
and reuses the existing constrained process setup and owned cleanup. Its uncached
task runs the eleven existing storage methods first. All nineteen methods and
fifty native policy cases pass on Windows Server 2022 x64. Both compiler targets,
local native/static checks, all twelve pure native four-metric gates and both
focused Linux regressions pass. This adds one test owner and changes no pure
policy or dependency. See the [metadata evidence](../plans/migration/evidence/03.3-windows-initialization-state.md)
for source identity, cleanup and remaining platform/package requirements.

## Phase 03.3 Windows connection environment, 2026-10-23

`local_environment.rs` reuses the existing environment-name policy on Windows.
Its entry-only effect starts a clean image when PostgreSQL defaults are inherited,
then relays the child's status; Unix keeps process replacement. The runtime-only
connection probe and existing Python process fixture check both OS and native
C-runtime environment views. Six actual Windows methods, both compiler targets,
the local native/static graph and both focused Linux runs pass. No pure policy,
dependency or source owner is added. See the [environment evidence](../plans/migration/evidence/03.3-windows-environment-isolation.md)
for the negative control, source identity, cleanup and pending application/
connection/supervisor consumers.

## Phase 03.3 Windows credential entropy prerequisite

The existing native `local_secrets.rs` effect now supplies 32 bytes from Windows
`BCryptGenRandom` and preserves Unix `getentropy`, zeroizing buffers and the
measured shared credential representation. The existing `windows-sys` dependency
enables cryptography without a version or lockfile change. The runtime-only
fixture and `scripts/check-local-entropy.py` verify non-disclosing generation
and partial-buffer failure refusal. Both actual Windows methods, both compiler
targets, local native/static gates and both focused Linux regressions pass.
Pure-source scope is unchanged; all owned cloud resources and containers are
independently absent. See the
[entropy evidence](../plans/migration/evidence/03.3-windows-credential-entropy.md).

## Phase 03.3 Windows client library prerequisite

`local_libpq_library.rs` owns verified resource loading, pinned client version,
native symbol lookup and loader-reference lifetime for Unix and Windows. The
existing Unix client reuses this owner without changing SQL or authentication
policy. Windows confines dependency search and rejects bundled DLL basenames
already loaded from other file identities. Existing `windows-sys` features add
loader/process-status APIs without changing dependency versions or locks.

Eight actual Windows methods, three refusal controls and a complete restored-source
replay pass. Five macOS loader methods, thirteen existing local connection cases,
both compiler targets, both focused Linux regressions and local native/static
gates pass. Cloud/container cleanup is independently verified. Pure-source scope
is unchanged. See the
[client-library evidence](../plans/migration/evidence/03.3-windows-client-library.md).

## Phase 03.3 Windows credential persistence prerequisite

`windows_credentials.rs` implements the shared native database-secret contract
with scoped Credential Manager records and per-operation protected storage
coordination. Shared pure policy owns native target encoding, error classification
and nested storage roles. Both private application levels retain existing strict
ACLs. Explicit process-token known-folder resolution keeps the namespace stable
under profile environment overrides. Existing dependency versions are unchanged.

Runtime-only fixtures extend the shared keychain suite and verify a second actual
interactive boot with a session-only control. All seven Windows credential
methods, fourteen storage methods, eight metadata regressions and five refusal
controls pass, including restored/post-boot replays. All 31 historical synthetic
scopes and five cloud resource types are independently absent. Local/cross-target
gates pass; twelve pure Rust and 67 pure TypeScript files retain their measured
four-metric per-file 100% gates. The Windows supervisor consumer remains pending.
See the [persistence evidence](../plans/migration/evidence/03.3-windows-credential-persistence.md).

## Phase 03.3 Windows process ownership prerequisite

`windows_process.rs` owns bounded process/user/image observations and native
handle lifetime. `windows_file_identity.rs` extracts the existing loader's
file-handle identity query for shared use. The standalone process probe and two
Python fixtures are test effects. All nine actual Windows child/user methods,
pinned PostgreSQL ownership and shutdown, and refusal controls pass.
No dependency version or pure native source changes. See the
[process evidence](../plans/migration/evidence/03.3-windows-process-ownership.md).

## Windows authenticated transport continuation

`local_libpq.rs` owns one shared authentication/SQL/result lifecycle across Unix
and Windows. `local_socket_wait.rs` supplies bounded platform readiness; the
Windows-only `windows_loopback.rs` queries the already-connected socket and a
bounded native owner table while borrowing the verified process owner. The pure
`windows_tcp.rs` owns exact listener/reverse-tuple matching and is included in the
native four-metric gate. No SQL implementation or WebView command is duplicated.

The shared protocol fixture now supports Unix sockets and Windows loopback.
`check-windows-database.py` reuses twelve connection cases inside the owned pinned
PostgreSQL process fixture. Runtime-only synthetic-image selection never enters
normal app builds. Native supervisor adoption and Windows lifecycle composition
remain separate. See the [verification scope](../plans/migration/evidence/03.3-windows-authenticated-transport.md).

## Phase 03.3 Windows data-directory ownership continuation

`windows_data_directory.rs` owns protected fixed-data creation/reopening and
bounded PID-file reads beneath the existing lease. The Windows storage effect
shares its current-user descriptor and metadata observations internally. The
existing pure storage policy adds a private inherited database-file role without
relaxing directory or lock protection. The standalone data probe and twelve-method
Python suite own synthetic native effects and a disposable pinned PostgreSQL
lifecycle. Both twelve-method actual Windows replays, three native refusal controls,
the original privilege-failure control and twelve authenticated connection methods
pass. Native policy coverage remains per-file 100% across all four metrics; the
storage owner measures 112 regions, 72 branches, 7 functions and 110 lines.
The corrected fixture disables only backup/restore privileges while preserving
all other attributes. All retained database fixtures and cloud resources are
independently absent. See the
[data-directory scope](../plans/migration/evidence/03.3-windows-data-directory.md).

## Phase 03.3 restricted Windows initialization-process continuation

`windows_command_line.rs` owns bounded pure UTF-16 argument encoding, and
`windows_token.rs` owns pure restricted-token admission. Both are included in
full per-file native coverage. `windows_initialization_token.rs` owns token/ACL
native effects; `windows_initialization_process.rs` owns image, process, job and
child-environment effects. The standalone initialization fixture and eleven-method
Python suite supply owned synthetic child/cancellation observations. Both complete
actual Windows replays and six refusal controls pass. The corrected fixture checks
the exact original event, native launcher token and complete parent environment;
it does not treat a numeric handle as object identity. Production selects only
pinned version verification until the protected password/full initialization
consumer is implemented. All owned cloud resources are independently absent. See the
[initialization-process scope](../plans/migration/evidence/03.3-windows-initialization-process.md).

## Phase 03.3 Windows password and full-initialization continuation

`windows_password.rs` owns pure connection-result and exact live-client policy.
The desktop native inventory includes its unit tests; the unrelated feasibility
probe inventory does not. `windows_password_pipe.rs` owns protected one-shot pipe
creation, native client observation and secret output. It reuses the existing
current-user descriptor owner. `windows_initialization.rs` composes pinned fixed
initialization with the borrowed data directory, password lifetime and child job.
The existing launcher now builds a minimal native child environment including the
OS command processor. No new package version or frontend change is required.

The password probe and opt-in uncached task cover real native effects and full
initialization. Both actual ten-method replays, six refusal controls, three
standard-account methods and twelve authenticated transport regressions pass.
Sixteen pure Rust files meet all four coverage metrics; local and Linux regressions
pass. Native scopes and temporary account/profile resources are absent. Earlier
failures remain preserved. D286's measured path failures require the approved
owner-only ASCII fallback before supervisor/package acceptance. See the
[verification evidence](../plans/migration/evidence/03.3-windows-password-initialization.md).

## Phase 03.3 private Windows fallback storage continuation

`windows_fallback.rs` in the native policy crate validates the account namespace,
ASCII layout, legacy path headroom and exact known-folder ancestor role. Four
cases and all four coverage metrics pass; seventeen pure Rust files remain covered.
The shared native known-folder owner preserves explicit-token credential lookup.
Storage descent uses held-parent relative opens and pins each checked child. Only
the known common ancestor receives its measured attribute allowance; ordinary
policy and private ACL/owner checks remain unchanged.

Actual fallback, standard-account, four refusal controls, credential/storage
regression and pinned initialization checks pass. The corrected fourth control
observes redirected creation and the exact refusal assertion; the restored-source
eight-method suite passes again. Both compiler targets and local/Linux gates
pass; native/account/cloud resources are independently absent. Credential tests use
a fresh authenticated account because the remote network logon has no credential
set. Source and failed evidence remain preserved. Production resource staging,
installation selection and existing-data migration are separate obligations. See
the [fallback storage evidence](../plans/migration/evidence/03.3-windows-fallback-storage.md).

## Phase 03.3 Windows resource-preparation policy continuation

The native policy owner now classifies `windows_resource_layout.rs` and
`windows_resource_stage.rs` as pure, with separate unit-test files. The layout
shares the existing resource digest validator and validates every complete pinned
Windows resource path. The staging record binds a canonical resource intent to
an immutable native directory identity with one bounded canonical encoding.
Eight new cases pass; nineteen pure Rust files reach all four 100% metrics.
The all-source harness retains its unimported-source and rejection controls.
D312 records and resolves direct-module import integration. Both Windows compiler
targets and local native/static graphs pass. Native effects were still pending
at that policy boundary and are verified in the continuation below. See the
[resource-preparation evidence](../plans/migration/evidence/03.3-windows-resource-preparation.md).

## Phase 03.3 Windows resource-preparation native continuation

`windows_resource_files.rs` owns native relative opens, protected creation and
same-volume nonreplacement publication. `windows_resource_tree.rs` owns pinned
exact inventories, trusted manifest verification, bounded streaming and known
partial-resource repair. `windows_resources.rs` coordinates durable reservation
and native-identity binding, interrupted recovery, cancellation and immutable
resource generations. These three source files are classified as effects. They
reuse the existing resource policy, manifest verifier, storage metadata/ACL checks,
native identity observation and OS entropy boundary.

`WindowsPreparedResources` retains files and ancestors independently of the
installation lock. Initialization borrows its descriptor through explicit native
process destruction. `windows_resource_stage.rs` adds explicit random bytes as a
pure input, with complete four-metric unit coverage. The full native gate covers
nineteen pure files and 79 cases; source inventory includes the new runtime-only
probe and opt-in Python fixture. The fixture reuses the existing complete password,
SCRAM, checksum, authenticated-client and shutdown assertions.

`verify:windows-resource-preparation` dispatches an uncached desktop task with
explicit resource path, target and manifest inputs. Both fifteen-method Windows
replays, four exact refusal controls, ordinary-account resource/initialization
execution and the fallback/storage/password regressions pass. All owned native
and cloud resources are independently absent. Local compiler, coverage,
native/static and Linux checks pass; D313–D316 retain their original findings and
verified corrections. The shared ACL fixture persists only modified sections
through .NET, preserving ordinary-user execution and all original assertions.
See the [current evidence](../plans/migration/evidence/03.3-windows-resource-preparation.md).

## Phase 03.3 Windows installation-selection policy

`windows_location.rs` is a pure decision over independently verified installation
presence and original-path compatibility. It preserves recorded locations,
refuses two recorded installations and requires verified recovery for an
incompatible recorded original. Effects must reject invalid or denied states
before providing these inputs. No data migration or initialization authority is
returned. The four tests cover all eight combinations.

Both source inventories include the new policy and its tests. The all-source
native harness measures twenty pure files at four-metric 100%, with 83 desktop
policy cases and all rejection controls passing. Both Windows compiler targets,
production analysis and local native/static gates pass. Native selection effects,
path compatibility and persistent supervisor integration remain pending; see the
[selection evidence](../plans/migration/evidence/03.3-windows-installation-selection.md).

## Phase 03.3 Windows installation-location ownership

`windows_database_path.rs` owns pure original-path admission after shared storage
syntax validation. Its 120-byte bound preserves qualified Unicode and space
paths; excluded valid paths are distinct from invalid syntax. Fallback anchor
validation remains separate and retains its prior ASCII restrictions. Four new
cases include exact ASCII and Unicode byte boundaries. All 21 pure Rust files
reach 100% regions, branches, functions and lines; the complete policy suite has
87 cases. Both inventories classify the new policy, effects, probes and tests.

`windows_locations.rs` owns both installation leases in fallback/original order,
reuses `local_installation::inspect`, and supplies verified observations to the
existing choice policy. Pending reservations count as recorded; invalid, denied
or ambiguous state is never vacancy. Resources remain under the fallback account
parent even when original data is selected. The owner exposes borrowed selected
storage and resource storage, and never relocates or deletes an installation.

The opt-in location probe and `check-windows-locations.py` exercise twelve native
selection/ownership methods and two complete initialization scenarios by reusing
the existing storage, resource and password fixtures. All fourteen methods pass
on Windows, including Unicode original and long-path fallback data. Five private
mutations reach eleven exact refusal assertions; all their scopes are absent.
Lifetime compiler controls reject releasing locations or resource pins before
active initialization. All fourteen ordinary-account location methods and both
full initialization scenarios pass; all owned account resources are absent.
All 47 regression methods and source restoration pass. Their separate collection
failed and is unavailable after expired-host deletion. A fresh final replay,
six native absence observations and normal controller completion pass against
the same frozen runtime inputs. Both sessions have independent cloud absence.
Persistent server ownership and packaged supervisor composition remain separate
obligations.

## Phase 03.3 Windows process-record observation

`windows_postmaster.rs` owns bounded incremental-record parsing and reuses the
shared phase and storage-path contracts. Eight cases cover valid publication
prefixes, malformed completed fields, native numeric bounds, strict endpoint
fields and statuses. The complete suite has 95 cases; all 22 pure Rust files meet
the four-metric 100% gate. The new policy measures 81 regions, 34 branches, six
functions and 67 lines, all covered by unit tests. Both inventories classify it.

The parser returns no identity for incomplete data and grants no process authority.
Production consumers, actual Windows process lifetime and authenticated adoption
remain pending in the [server-ownership evidence](../plans/migration/evidence/03.3-windows-server-ownership.md).

## Phase 03.3 persistent Windows creation

`windows_child_process.rs` shares the restricted native launch mechanism without
changing initialization's at-birth kill-on-close contract. The separate
`windows_server_process.rs` owns created-server authority, requires prepared
resource pins and held protected data, and changes to persistence only after
native verification and resume. `WindowsDatabaseProcess::try_wait` observes the
held kernel object. Shutdown requires supported signaling, successful held-process
exit and record absence; forced postmaster termination is not a recovery path.

The server probe and six-method actual fixture are classified tests; all new
production owners are effects. Fixed settings queries remain opt-in fixture code.
Thirteen compile controls prove four retained lifetimes with exact rejection,
destructor-removal and restoration observations. Three native mutations produce
four expected failing outcomes and an additional chained stale-record assertion.
All six ordinary-account and final methods, 33 regressions and complete native/
cloud cleanup pass. The first fixture-owner failure remains recorded as D332.

No pure source changed: 52 coverage inputs match the preceding 22-file four-metric
100% receipt. Static coverage passes all 67 pure TypeScript files and 477 cases.
Both Windows targets, production analysis, native/static graphs and both Linux
regressions pass. No dependency, UI or schema change. Authenticated adoption and
complete packaged composition remain pending; see the
[creation evidence](../plans/migration/evidence/03.3-windows-server-creation.md).

The later D333 signal formatter adds two exact-boundary policy cases, bringing the
suite to 97. Both native consumers use the exported pure guard before persistence
and signaling; all 22 pure files retain four-metric 100%. Windows compiler targets
and local gates pass. Native creation evidence stays attached to its prior frozen
source; ordinary native replay of this narrow correction is included in the next
adoption work. See the [signal evidence](../plans/migration/evidence/03.3-windows-signal-identifiers.md).

## Phase 03.3 observed Windows paths and failure receipts

`windows_storage.rs` shares the fixed-drive, checked relative directory walk
between installation acquisition and data-path observation. Its lease retains
the OS-supplied fallback anchor. `windows_data_directory.rs` keeps the observed
ancestor chain alive through physical identity comparison. These remain native
effects using existing pure path and ACL policies, with no new dependency or
pure production module.

The adoption fixture adds same-identity junction ancestor/leaf refusals for both
selected locations. Fallback cleanup records scoped failure diagnostics, and the
server/adoption runners publish a new running receipt before tests and a final
failed receipt even when scope verification fails. The six portable controls in
`scripts/check-windows-receipt-controls.py` are classified tests and run through
`check:native`. The first missing-classification failure is preserved as D339;
the corrected static gate and native/lifetime checks pass. Focused, complete
ordinary-account and final native replays plus the weakened-walk control resolve
D336. All 47 adjacent regressions and six receipt controls pass on Windows; native
scopes are absent. A deliberately held image mapping validates failure diagnostics
without establishing D338's original cause. D338 remains open in the
[recovery continuation](../plans/migration/evidence/03.3-windows-adoption-recovery.md).

## Phase 03.3 Windows ownership compiler enforcement

`scripts/check-windows-ownership.py` replaces private-only lifetime controls with
an offline, isolated-source compiler gate over the actual production types.
Thirty controls cover created/adopted server release order, destructor removal
and restoration, and exclusive public metadata mutation. Eight portable evidence
controls reject unrelated diagnostics and missing artifacts. The Python owners
are classified tests; `scripts/run-windows-ownership.mjs` is the cross-platform
process effect boundary. No pure production scope or dependency changes.

`bun run verify:windows-ownership` is uncached, precedes native adoption validation
and is wired into the Windows CI job. Both Windows compiler targets and the
complete weakened-destructor rejection control pass locally. The default native
gate runs the portable evidence controls without requiring an installed Windows
target. Remote CI and actual native Windows behavior remain separate evidence.
See the [ownership gate scope](../plans/migration/evidence/03.3-windows-ownership-gate.md).

## Phase 03.3 Windows receipt completeness

The existing test owners `scripts/check-windows-server.py` and
`scripts/check-windows-receipt-controls.py` now reject empty, expected-failure
and incompletely executed suites before successful evidence admission. Expected
and actual counts are recorded; cleanup remains independently required. Eleven
portable methods and the native/static graphs pass. Both files remain classified
tests, with no new dependency or production pure scope. The actual Windows replay
requires cloud reauthentication; no native acceptance is inferred. See the
[receipt correction](../plans/migration/evidence/03.3-windows-receipt-completeness.md).

## Phase 03.3 Complete cloud observation boundary

`packages/feasibility/src/cloud-target.ts` retains its pure classification and
adds complete command-receipt validation before exact resource-name selection.
Eighteen new cases bring the full unit suite to 495, with all 67 pure TypeScript
files at per-file four-metric 100%. `cloud-list-guard.ts` is a nonproduction
stdin/stdout fixture; the existing native cloud controller remains a process
orchestration fixture. `scripts/check-cloud-list-controls.py` and the feasibility
integration case are tests. Six controls exercise the actual query function and
real local guard without service access; the integration/default discovery path
passes. No dependency changes. See the [actual denied-query refusal and pending
live work](../plans/migration/evidence/03.3-cloud-query-completeness.md).

## Phase 03.3 Verified unique native metadata writer

`local_installation.rs` now separates one mutable `InstallationWriter` from
shared pinned storage through an exclusive lease borrow. Public `persist` and
`finish_pending` signatures remain exclusive. Durable staging/publication reuse
the existing filesystem boundary and pure installation policy.
`windows_locations.rs` supplies a single access object retaining both roots;
its storage references retain the original locations lifetime. The only storage
implementation change is the internal publication receiver and its ownership
comment. These remain effect/capability wiring, with no new pure policy scope.

The existing metadata unit suite gains a writer/interruption case. The location
probe and test owner add three methods for stage publication, interrupted
publication and collision preservation at original/fallback locations. The
corrected actual Windows run passes all 17 location methods with all owned
scopes absent. All three ordinary-account methods and fifteen adoption methods
also pass. The compiler gate expands from thirty to 52 checks,
retaining all original destructor controls and proving writer uniqueness,
exclusive mutation, live-server composition, both root lifetimes and reacquisition.
Both compiler targets and local gates pass; the location task now depends on
the uncached ownership gate. D346 retains the original fixture findings and
failed ACL comparison, with its correction verified. Independent native/cloud
absence and final evidence review pass. D347 retains the next runner-completeness
correction. See the [writer evidence](../plans/migration/evidence/03.3-windows-metadata-writer.md).

## Phase 03.3 Shared native result accounting

`native-test-results.py` supplies the complete-result runner used by eleven
Windows fixture entry points. `check-native-test-results-controls.py` verifies
its outcomes, both runner entry forms, the actual location caller and complete
wiring. Both are nonproduction verification code; no production pure scope or
native implementation changes. The required native task gains the seven portable
methods. All 536 source files are classified. The seven controls, eleven prior
receipt methods, full native/static graphs and weakened-source refusal pass.
See the [result-boundary evidence](../plans/migration/evidence/03.3-windows-suite-completeness.md).

## Phase 03.3 verified Windows supervisor and shared worker

`windows_supervisor.rs` composes dual-root leases, the unique metadata writer,
prepared resources, native credentials, initialization, authenticated connections
and the committed baseline. Setup outlives the serving borrower; sixty compiler
controls preserve the relationship on both Windows targets. Complete native
process snapshots gate PostgreSQL-owned stale-record restart. Starting-process
handles and cached installation identity remain required through admission.
The application never deletes the startup record.

The fresh initialization owner now retains its creation-time job until schema,
application identity and durable metadata commit (D350). The shared worker uses
that setup on Windows and keeps the existing Unix constructor and serving loop.
A runtime-only fixture injects disposable root acquisition into the same worker;
production construction still uses normal native locations. Application entry-point
composition and packaged behavior remain separate pending verification.

The twelve-method Windows suite adds pre-schema crash recovery and worker queue,
relaunch, lock-retry and exact owned postmaster-crash cases. Four portable fixture
controls enforce exit observation and closed-pipe cleanup without masking failed
native assertions (D355); they join the default native gate. The supervisor task
is uncached and depends on sixty ownership controls plus the resource-only build.
The baseline generator, resource versions and native pure coverage inputs are
unchanged. The new IO control file is classified as a test.

The earlier host passes eight supervisor and fifteen adoption methods but fails
the first negative control in fixture teardown. Its failed receipt and complete
native/cloud absence evidence remain preserved. D351's earlier resource-only
failure is also retained. The integrated correction passes all twelve native
supervisor/worker methods, fifteen adoption methods, three exact negative controls,
native absence, typed completion and independent cloud cleanup. Actual macOS
regression passes all 21 methods after D354's preserved isolated-receipt failure.
Both Linux worker replays pass twenty applicable methods, exact input comparison
and independent container absence; D356 preserves the first x64 storage failure.
The integrated static graph classifies 540 source files. All 52 native coverage
inputs remain unchanged, retaining the prior 22-file four-metric measurement.
Application composition, complete slice 03.3, packaged lifecycle and product
acceptance remain pending. See the
[supervisor evidence](../plans/migration/evidence/03.3-windows-supervisor.md).

## Phase 03.3 packaged Windows composition in progress

The application entry point and instrumented identity guard compose the verified
Windows supervisor through the shared worker. These remain effectful application
boundaries. Nine new nonproduction Python files own internal MSI inspection,
exact artifact plans, native process/thread controls, real WebView sessions,
disposable storage and independent cleanup-error verification. All are explicitly
classified; the inventory covers 549 source files. Hold/resume and application
cleanup controls join the default native gate. Fourteen Windows entry points use
the shared complete-result boundary.

All four actual Windows MSI variants pass native analysis, package/resource/privacy
inspection and independent 720-file archive verification. Ordinary packages prove
test-driver absence. Typed completion, native absence and independent cloud cleanup
pass. D362/D363 preserve the two original failures and guarded corrections. The
latest six cleanup and seven runner controls pass. Updated native/static gates
pass all five and 21 uncached tasks after fixture integration, including 495 unit
cases and 67 pure TypeScript files at per-file four-metric 100%. Bundled/instrumented macOS analysis
and fourteen command/HTTP tests pass after D360's preserved capacity failure. All
52 native coverage inputs remain unchanged. Actual ordinary interactive lifecycle
and native controls remain pending, including D357–D359 and D361.
See the [packaged continuation](../plans/migration/evidence/03.3-windows-packaged-lifecycle.md).

The subsequent D365 review expands packaged cleanup controls to twelve. Four
original failures are preserved; all twelve corrected controls, five native tasks
and 21 static tasks pass against the 670-input map recorded in the packaged
evidence. Creation and liveness verification precede process cleanup admission.
The actual ordinary Windows mismatch control remains pending; no pure domain
source or measured coverage scope changes.

The D370 correction treats the existing framework-owned app parent as a validated
ancestor, retaining protected database/fallback leaves and both location leases.
It adds three Windows location methods. The complete actual twenty-method suite
now passes, including five owner transitions that preserve inherited parent ACLs,
private-leaf refusals, both leases and WebView contents. D377's original fixture
failure and verified owner correction are retained. No pure source is added.
D372 adds three portable reservation controls for absent, existing and refused
synthetic parents, bringing cleanup/reservation controls to fifteen passing cases.
No pure native source or coverage classification changes. The later exact-deadline
guard passes 62 focused controls at four-metric 100%; the integrated static gate
passes 514 unit cases and all 67 pure TypeScript files at per-file four-metric
100%. No native package or lifecycle pass is inferred from those local results.

The corrected native/build continuation now passes all twenty location methods,
five owner controls and five rebuilt internal MSI variants, each with independent
720-file archive verification. Native absence, typed completion and cloud cleanup
pass in a 60.448-minute scope. D378 corrects the private validation power admission;
observed battery operation does not interrupt the run. Product source and pure
coverage inputs remain unchanged. Actual ordinary-account lifecycle and refusal
controls are still required before the application composition is committed.

The corrected runtime reaches the actual shared UI but fails progress and fixture
cleanup (D380/D381), with a separate collection authentication failure (D379).
Three bounded diagnostic controls bring the portable cleanup/reservation suite to
18 passing cases without changing product or pure-function inputs. Five native
tasks pass uncached; the 23-task static/component/coverage graph passes with three
cached tasks, 514 unit cases, 17 component cases and both existing per-file
four-metric coverage gates. The new actual runtime remains pending. D367's shared
active-stream reader now has successful running-task observations; its original
failure remains preserved.

The subsequent transport-boundary diagnostics bring those controls to 22 passing
cases while retaining the same three effectful fixture files and unchanged pure
inputs. All five native tasks pass uncached in 25.721 seconds; source, boundary,
localization, hygiene and license checks pass. The intervening actual debug case
still fails with classified `retry_later`, while complete fixture/account/cloud
cleanup passes. Native transport settlement diagnostics and the D382 bounded
collector await the next actual run. No complete runtime acceptance is inferred.

## Phase 04.1 browser session bootstrap and web verification

Developer direction on 2026-10-31 prioritizes complete website/PWA behavior and
defers native implementation/validation. `build:web` and `check:web` resolve only
browser/shared build tasks; `verify:web` additionally retains the still-pending real
mutation smoke. The default aggregate needs local Chromium and disposable
PostgreSQL, never GCP, hosted credentials, Rust or a packaged desktop executable.
The original combined/native commands and desktop browser cases remain available
for their deferred owners. The browser-only command excludes the desktop shell
variants and native startup-progress fixture; it does not skip a browser feature.

`packages/platform/src/bootstrap-snapshot.ts` owns pure copied/frozen hydration
validation and is included in the per-file four-metric unit gate. The effectful
`session-bootstrap.ts` owns asynchronous admission, cache lifetime, EventTarget
subscriptions, caller cancellation, scope invalidation and explicit retry. It reuses
existing schemas, adapter scope, interruptible waits, errors and bounded data
operations. No dependency or duplicate domain calculation is introduced.

Synthetic fixtures, snapshot unit tests and adapter integration tests cover these
boundaries. Browser Auth and navigation composition remain required before the
whole 04.1 slice passes. Native coverage/evidence is unchanged by this portable
increment; refer to the current slice evidence for actual measured results.

## Phase 04.1 browser Auth composition

`packages/core/src/hosted-connection.ts` owns public connection, remembered-group,
password-input and fragment-link validation. `hosted-auth-policy.ts` owns pure
credential/response/destination policy. Both enter the per-file unit gate; shared
locale, context, credential and bootstrap modules retain their coverage obligations.

Platform effect owners are `hosted-auth.ts`, `browser-connections.ts` and
`browser-session.ts`. They isolate the pinned MIT `@supabase/auth-js` 2.118.0 SDK,
storage, HTTP, cancellation and listener lifecycle. React consumes those owners
through `BrowserApplication`, `BrowserSessionProvider`, `GroupPage`, `SessionHome`
and `BrowserMenuItems`; the retained login-card SASS remains shared frontend code.

The [Auth increment evidence](../plans/migration/evidence/04.1-browser-auth.md)
records 528 unit, 145 integration, 17 component and 25 browser cases, all 70 pure
TypeScript files at per-file 100%, and static/build checks. These are browser
identity results; financial mutations, complete provisioning and managed-service
acceptance remain separate requirements.

## Phase 04.2 browser mutation consumer

Core owns `budget-reconciliation.ts`, `budget-optimism.ts`, strict collection reads
and receipt binding. Platform owns mutation policy/pipeline, budget collection and
journal effects, with the session as their lifetime owner. `useApiRequest` and the
initial manual budget page consume this boundary. New pure modules are enumerated
in `source-inventory.json`; all 73 pure TypeScript files meet per-file 100% across
four metrics in 541 unit cases. There are 167 platform integration, 21 component,
25 existing browser and four additional real SQL browser smoke cases.

The smoke lives in `scripts/browser/mutations.spec.ts` with a dedicated loopback
configuration and positively identified disposable PostgreSQL. It adds the root
declaration of the already pinned Playwright dependency, without a new version or
production service. The former failing placeholder is removed; local/full/web
validation now executes real mutation round trips. Full retained grid and feature
ports, native read protocol and actual managed realtime remain pending. See the
[04.2 evidence](../plans/migration/evidence/04.2-browser-mutations.md).

## Phase 04.3 browser subscriptions and convergence

Core `reconciliation.ts` owns pure revision/gap/coalescing policy. Platform
`realtime-policy.ts` owns subscription, destination, frame and managed metadata
validation; both join the per-file 100% unit gate. `hosted-subscriptions.ts` and
`collection-convergence.ts` own socket/auth/cancellation, bounded retries and read
timers. Browser session composition owns their lifetime. The feature consumes a
platform convergence snapshot and typed English/Spanish retry copy.

The actual consumer adds pinned MIT `@supabase/realtime-js` 2.118.0 and its MIT
`@supabase/phoenix` 0.4.5 dependency. The tested runtime meets the SDK's Node 22+
requirement; browser production uses native WebSocket. Existing Auth owns credentials,
so no second authentication or application-server implementation is introduced.
The lockfile/license inventory contains 1,271 entries. The browser bundle still
reports a large application chunk; splitting remains a later retained-screen concern.

The [04.3 evidence](../plans/migration/evidence/04.3-browser-realtime.md) records 551
unit cases, all 75 pure files at 100%, 183 integration cases, 21 component cases,
25 existing browser cases, eight real-SQL browser cases and all 705 database cases.
The synthetic transport
is explicitly distinct from managed-service proof. Source classification covers
new effect, pure, fixture, test and migration owners.

The subsequent [managed proof](../plans/migration/evidence/04.3-hosted-realtime.md)
uses the actual adapter/SDK against the full managed baseline. Three additional
source entries classify the opt-in Python controller, nine subprocess controls and
TypeScript protocol fixture; total classification is 594 files. No dependency or
production pure source changes. Actual authorization, 130 ms identifier publication,
revocation, token expiry, source binding and independent cleanup pass. Private
credentials and ownership receipts are excluded from default tests and artifacts.

## Phase 04.4 initial durable SQL worker

Core `job-execution.ts` owns strict inferred internal claim/run contracts and reuses
the existing reindex result schema. It is pure; all 76 pure files pass per-file
100% across four metrics in 554 unit cases. Migration `0042` owns transactional
claims, leases, attempts and fenced settlement around the existing reindex handler.
Its effect classification is verified by real local/hosted-schema SQL, including
both isolation levels. Two narrow hosted worker grants and the private settlement
routine appear in both inventories and actual raw catalogs. Source classification
covers 598 files; no new dependency or UI copy is introduced. See
[worker evidence](../plans/migration/evidence/04.4-sql-worker.md) for executed checks
and remaining public capability/dispatcher/maintenance work. The complete aggregate
passes 750 SQL cases and eight real browser/SQL smoke cases with independent
container absence and unchanged implementation digests.

## Phase 04.4 user job capability

Migration `0043` owns status/resource authorization, versioned cancellation, public
reindex receipt wrapping and personal identifier publication. The SQL remains an
effect with actual local/hosted-schema tests. Seven routines enter the complete
resource/access inventories and both raw catalogs. Source classification is 600.
The existing pure data policy adds exact job-response identity; all 76 pure files
meet per-file 100% across four metrics in 557 unit cases. Existing adapter/transport
lifetimes expose JobCapability without another request engine. No dependency or
UI copy is added. The [capability evidence](../plans/migration/evidence/04.4-job-capability.md)
records 105 focused SQL and 188 integration cases, followed by the complete 782-case
SQL regression and eight browser/SQL smoke cases with independent cleanup.
Progress-safe continuation and hosted dispatch remain required. Native operations
remain explicitly unavailable before IPC.

## Phase 04.4 progress-safe worker continuation

`0044_job_continuation` adds a private attempt progress snapshot and a narrow
service-only yield RPC. `job-execution.ts` supplies the strict request/result
schemas. No dependency or UI change is included. Source classification grows to
602 files; both raw catalogs and exact resource/access inventories are updated.
Initial SQL, pure coverage, static/build and browser smoke checks pass, as do
all 824 SQL cases with independent cleanup. See [continuation evidence](../plans/migration/evidence/04.4-job-continuation.md)
for exact executed counts and pending scope. Hosted dispatcher/cron, outbox
maintenance and actual combined hosted verification remain required.

## Phase 04.4 bounded hosted dispatcher

The existing single-owner Edge task emits `job-dispatch.js` alongside both image
services. `supabase/config.toml` binds `eb-job-dispatch` to that artifact with strict
application service-key authorization. Shared service policy contains trusted
configuration and credential parsing; job policy, bounded transport, orchestration
and handler have separate pure/effect classifications. Browser imports stay denied.
No dependency or frontend-version change is introduced. Source classification is
612 files, including 78 pure files. All 212 platform integration and 562 unit cases
pass, with per-file 100% across all four pure metrics. See
[dispatcher evidence](../plans/migration/evidence/04.4-hosted-dispatch.md) for
builds, bounded failure cases, preserved failures and actual managed scope still
pending. Do not overlap task graphs that rebuild the same library directories.

## Phase 04.4 private hosted scheduling

Hosted migration `0045` owns private Vault configuration, safe activation, one
outstanding asynchronous request, bounded transport backoff and owned cron-history
cleanup. Five routines and one table enter the exact resource/access inventories;
raw hosted types include them. Cron/network peers are explicitly synthetic tests.
The raw catalog renderer now models no-value SQL results without accepting void
columns, arguments or arrays. Source classification covers 615 files and remains
78 pure files. All 564 unit cases pass at per-file 100% across all four metrics.
See [scheduler evidence](../plans/migration/evidence/04.4-hosted-scheduler.md) for
complete executed checks and managed activation obligations. No dependency or
frontend-version change is introduced.

## Phase 04.4 fenced change delivery

Shared migration `0046` adds leased outbox claims and fenced acknowledgements;
hosted migration `0047` reuses the minimal message builder for initial Broadcast.
The private core delivery contract and four unit cases enforce correlation,
duplication, privacy and bounds. Three routines and both raw catalogs enter the
exact resource/access inventory. Source classification covers 620 files, including
79 pure files with per-file four-metric 100% in all 568 unit cases. All 90 focused
SQL and 213 platform integration cases pass. Full regression and runtime scope
are recorded in [delivery evidence](../plans/migration/evidence/04.4-change-delivery.md).
No dependency or frontend-version change is introduced. HTTP publication,
retention, managed execution and deferred native dispatch remain required.

## Linux database credential prerequisite

The isolated Linux implementation adds three effect owners: `linux_credentials.rs`
for serialized native operations, `linux_secret_call.rs` for cancellable work and
joined thread ownership, and `linux_secret_items.rs` for owned native attributes
and values. The existing `DatabaseSecretStore`, Unix storage lease, scoped
credential representation and pure error policy are reused. `LocalRuntime` gains
a cancellation-aware store factory; existing callers retain their API.

Native fixtures cover actual Secret Service operations, an isolated C fault
service, worker shutdown, private session orchestration and portable entry
refusals/completeness. All new source files are classified; source discovery
includes C and the foundation gate rejects an unclassified C fixture.
`verify:linux-credentials` dispatches an uncached opt-in task; default checks run
portable controls without accessing a keyring.

New target-only dependencies are libsecret/libsecret-sys 0.8.0 and gio 0.21.5,
with existing glib 0.21.5 reused. Exact MIT license entries cover all 1,271 locked
versions. Native libsecret development headers are included in Linux toolchains.
Rust 1.91.1 and glibc 2.34 remain unchanged. The expanded policy passes 98 unit
tests, and all 22 pure native files retain per-file 100% across all four LLVM
metrics. Effectful operations have actual ARM64/x64 integration evidence rather
than unit-only coverage claims. See the [credential evidence](../plans/migration/evidence/03.3-linux-credentials.md)
for failure history, repeated runs, worker cancellation and cleanup. Packaged
application, minimum GUI, fallback UX and durability remain separate obligations.

## Linux packaged application composition

Linux application wiring supplies the existing `LocalRuntime` with the native
credential implementation and shared shutdown signal. The database lease owns
a private `database` child of the OS application data directory, keeping WebKit's
own entries separate; credential coordination uses a sibling owned directory.
The shared command, progress, resource validation and exit paths are reused.
This adds effectful composition, not a second business-logic implementation or
a new pure policy. The 22-file pure native coverage scope remains unchanged.

`scripts/check-linux-packaged-lifecycle.py` reuses the shared lifecycle scenario
and substitutes Linux package extraction, process identity and actual native
credential operations. Its owned session bus/keyring/display are explicit opt-in
fixtures; they never use the ordinary desktop keyring. The shared fixture now
dispatches credential effects through its existing fixture instance. The browser
probe has a scheduled initialization regression under desktop CSP. Source
classification covers both new fixture/test files.

The isolated session wrapper preserves failed package scopes pending verified
native cleanup. Its actual thirteen-method credential suite checks that retention
and successful-command removal. Container package validation requires a reaping
init; an intentionally unreaped process is preserved as failed evidence rather
than weakening immediate recovery assertions. See the
[packaged Linux evidence](../plans/migration/evidence/03.3-linux-packaged-lifecycle.md)
for exact source, executed results and remaining platform gates.

## Linux production package verification

`scripts/build-desktop-resources.py` extends the existing macOS verifier to Linux
DEB and AppImage artifacts. It reuses database manifest verification, native
resource audits, compiled trust, privacy checks and tamper controls. Production
dependency graphs and executables must exclude the test driver. Linux executable
architecture and direct glibc requirements are checked; resolved-library metadata
explicitly does not replace execution on the supported minimum GUI runtime.

`scripts/linux-appimage.py` is an effectful packaging boundary. Its pinned tool
configuration binds exact target, size, digest and bundler version before copying
tools into an owned cache. It restores only the already verified PostgreSQL tree
after dependency staging, preserves the original image, verifies every unrelated
entry, and uses the image's actual filesystem metadata for mode/hash/link checks.
Publication is atomic and refuses an existing output. The source inventory adds
one effect owner and one actual-filesystem test owner; no pure production source
or business policy is added. Three shared checksum controls cover the actual
Python 3.10 worker compatibility correction.

AppImage tools are acquired separately into ignored storage from the exact URLs
in `config/linux-appimage-tools.json`. The verifier never substitutes a newer
asset for a mismatched digest. AppImage output requires `unsquashfs` alongside
the existing distribution inspection tools. Use the existing verified database
target/manifest with `--bundle deb` or `--bundle appimage`; the latter also needs
`--appimage-tools` pointing to the reviewed inputs. Both debug and release modes
write their private verification evidence below `.local/`. Actual matrix status
and preserved failures are in the [package evidence](../plans/migration/evidence/03.3-linux-packaged-lifecycle.md).

The runtime and AppRun enter the AppImage payload; dependency deployment also
adds platform libraries. Their exact licenses, notices, corresponding-source
obligations and final redistribution review remain phases 13/14 requirements.
Build-tool acquisition and a private artifact pass do not complete that review.
