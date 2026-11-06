# Phase 03: Native desktop runtime and platform adapters

Status: Remaining native implementation and verification explicitly deferred by
developer on 2026-10-31 until website/PWA completion. The developer-requested
[pending-work consolidation](evidence/pending-desktop-merge.md) on 2026-11-06
commits the existing Windows/Linux drafts and includes them in local `main`.
Its portable/compiler checks do not complete the actual packaged gates below.
Windows installation, persistent server, supervisor and shared worker ownership
are verified; packaged application composition remains in progress.
Windows preparation and its full actual Windows scenario pass. D279 and D281
are resolved within that scope. D272 retains the production redistribution
evidence gap and does not prevent private implementation/testing.
The current macOS packaged lifecycle matrix passes, including slow
initialization through the shared adapter and bounded native admission.
Slice 03.2 resource integrity and macOS packaging are implemented;
D157 remains a separate preproduction image blocker. No complete
native runtime or adapter conformance pass is claimed.

Decisions: L1, L3, L7, L19, L26-L28, L35, L37, L40, L45. Evidence: G8; R2, R12, R22, R26, R37-R38; X1, X8.

## Outcome

A packaged offline desktop application owns durable native database storage and exposes the same typed feature-facing API as online mode. Prove a minimal write/read/relaunch flow before porting large UI areas.

## Incremental slices

### 03.1 Adapter contracts and native boundary

The shared context/data orchestration and concrete hosted transport pass focused
checks, a committed SQL scenario, actual hosted conformance and the complete local
foundation gate. See [actual evidence and continuation](evidence/03.1-adapter-boundary.md).
The [native boundary increment](evidence/03.1-native-boundary.md) adds strict
wire validation, explicit command permissions, bounded admission and measured
Rust policies. Native database execution, concrete capability implementations
and packaged conformance remain required in the following slices and phases.

The [typed capability continuation](evidence/03.1-capability-contracts.md) defines
all ten capability families with scoped requests and strict public models. It
does not establish concrete service availability or native HTTP composition.

The [native HTTP continuation](evidence/03.1-native-http.md) adds shared hosted
composition, fixed native routing, TLS and operational bounds. Focused local
checks and the first managed proof pass; D209/D210 corrections pass local checks.
Corrected-source managed validation and the complete foundation aggregate pass.
No packaged or complete adapter conformance is claimed.

Define typed capabilities for data, subscriptions, jobs, files, secrets, scheduling, backup, dialogs, platform information, and notifications. Online desktop uses the same Supabase adapter as web. Native commands expose bounded operations, not arbitrary SQL, shell execution, or unrestricted paths.

Preserve consistent errors, cancellation, date/number mapping, and identity context. Feature code imports the interface only. Include instance/user identity in every operation context.

### 03.2 Reproducible database resources

The [Windows preparation continuation](evidence/03.2-windows-resource-preparation.md)
passes the full original Unicode binary/data scenario on Windows Server 2022 x64.
All 711 prepared files reconstruct independently; archive/overwrite refusal,
four tamper controls, compiled trust, protected staging and owned cleanup pass.
Eleven applicable methods, fifty policy cases and native analysis pass. The
strict task takes 2 minutes 56.607 seconds; the controller exits zero and all
five cloud resource types are independently absent. D279/D281 are resolved;
seven failed workflows remain preserved. D272 retains unresolved dependency
source/build materials and runtime distribution obligations. Client/minimum-version,
authenticated-server and packaged application proof remain pending. No approved
acquisition choice or support floor changes.

In progress: [resource integrity evidence](evidence/03.2-resource-integrity.md)
records complete target-bound policy, bounded filesystem verification, atomic
source-build staging and compiled package manifest trust. The macOS ARM source
build, corrected debug package, tamper controls and packaged database-tool fixture
pass. The [supported-target continuation](evidence/03.2-resource-integrity.md#supported-target-continuation-after-44a9510)
adds explicit compiler/package targets, both macOS debug/release resource packages
and passing Linux ARM/x64 resource execution in glibc 2.34. The corrected notice
inventory, package controls, focused checks and complete foundation aggregate pass.
All four final packages also pass after the frontend `0.0.51` refresh. Windows archive path conformance passes;
production Windows redistribution acceptance and complete Linux app packages remain pending.
The prior full aggregate and final
scoped permission correction pass; a second clean build reproduces the original
manifest under umask 0002. Existing feasibility results retain their historical scope.

Build macOS/Linux PostgreSQL from verified official sources with minimal required libraries and bundled timezone data. Validate macOS deployment targets and Linux glibc/library floors. Validate the Windows binary supply chain and legally distributable runtime DLLs.

Allowlist database/runtime tools, modules, `pg_trgm`, encoding conversions, and timezone assets. Exclude development tools and unrelated executables. Bundle resources atomically with the app rather than extracting unverified executables during ordinary startup.

Audit load paths and binary dependencies before and after packaging. Ad-hoc sign every required macOS binary/resource and the app consistently; do not enable a hardened runtime configuration incompatible with the chosen signatures.

### 03.3 Supervisor and durable initialization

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
compatibility with actual evidence. The same GTK distribution source now compiles with only six non-rendering
metadata attributes removed. All six icon renders are byte-identical, and
independent library privacy, export and dependency checks pass. Remaining
architecture and release results stay required. D429/D430, minimum GUI D216 and remaining Windows evidence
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

The [Windows connection-environment prerequisite](evidence/03.3-windows-environment-isolation.md)
passes all six actual Windows process methods, including the independent native
runtime negative control. Both compiler targets, the local native/static gates
and both focused Linux runs pass. D280 is resolved and cloud/container cleanup
is independently verified. Authenticated Windows connections, application entry
and full supervisor composition remain pending; no acceptance row advances.

The [Windows metadata continuation](evidence/03.3-windows-initialization-state.md)
adds protected setup records, exact interrupted-write recovery and write-through
publication under the existing lease. Actual Windows execution passes eleven
storage methods, eight metadata methods and fifty policy cases. Both Windows
compiler targets, local native/static/coverage gates and both focused Linux
regressions pass. All owned cloud resources and containers are independently
absent. Authenticated connections, credentials and complete supervisor composition
remain pending; this fixture starts no PostgreSQL process.

The [Windows storage prerequisite](evidence/03.3-windows-storage.md) implements
protected creation, handle-based ACL checks and persistent process locking.
Pure coverage, Windows MSVC/GNU compilation and macOS native regressions pass.
Eleven actual Windows Server 2022 x64 filesystem/process cases and fifty native
policy cases pass after correcting OS-installer ancestry and fixture controls.
All temporary cloud resources are independently absent. Complete the outstanding
Windows 03.2 production resource prerequisite before supervisor composition;
Windows client/minimum-version and packaged runtime proof remain pending.

The [connection-scoped progress continuation](evidence/03.3-startup-progress.md)
adds fixed native stages through an explicitly permitted snapshot command,
available while startup admission is occupied. The scoped platform reader and
retained full-page loading/error components preserve cancellation, stale-result
isolation, bounded read retry, localization and accessibility. Original spinner
comparisons, scoped gates, all four macOS lifecycles, four ordinary packages and
both Linux process suites pass. Full mode-entry/bootstrap composition stays in 06.1 and
financial entry remains recovery-required until 05.

The [bootstrap lifetime prerequisite](evidence/03.3-bootstrap-lifetime.md)
resolves D257: only local bootstrap is exempt from the ordinary request deadline.
Cancellation, stale-result isolation, mutation deadlines and native admission
remain intact. All four current packaged lifecycles and ordinary packages pass;
D258 preserves an earlier unexplained driver timeout. The scoped unit, database,
integration, component and browser gates pass. Continue sanitized progress
through the retained UI; full mode-entry/bootstrap composition stays in 06.1.

The [actual packaged lifecycle continuation](evidence/03.3-packaged-lifecycle.md)
passes macOS ARM debug/release and x64 debug WebView/keychain/exit/relaunch/
adoption/recovery scenarios. It corrects normal parent deny-only ACL handling
while retaining access-grant refusal. Its original x64 release failure is
preserved as D249. The [post-restart replay](evidence/03.3-post-restart-lifecycle.md)
now passes all four current ARM/x64 debug/release lifecycles and ordinary
production packages. The earlier full foundation and Linux regressions retain
their original scope; no complete phase acceptance is claimed.
The [original UI foundation port](evidence/03.3-original-ui-foundation.md) now
resolves D248 for the shared header/menu, cards, settings, modal and SASS. Scoped
visual comparisons and twenty browser cases pass. Continue recovery/progress
through those retained components; full feature screens retain their phases.

The [running-worker correction](evidence/03.3-worker-recovery.md) makes retry
reinitialize the authenticated lifecycle after a failed bootstrap. Both macOS
and both Linux twenty-case runs, native/static checks and four macOS packages
pass. Actual packaged WebView/exit/relaunch remains next.

The [temporary socket recovery correction](evidence/03.3-socket-recovery.md)
recreates an absent recorded namespace only after checking durable storage and
process liveness. Both macOS and both Linux process runs, native coverage,
static/build and all four macOS package checks pass. Running-worker crash
recovery and packaged event-loop lifecycle remain next.

The [authenticated supervisor continuation](evidence/03.3-supervisor-lifecycle.md)
composes durable state, scoped credentials, private sockets, committed database
initialization, authenticated adoption and supported shutdown. Both macOS
lifecycle/worker/keychain runs, both Linux process runs and native coverage pass.
All four macOS package checks and the full foundation aggregate pass. Temporary
socket-loss recovery and actual packaged event-loop lifecycle remain next;
complete 03.3 acceptance is not yet established.

The [initialization metadata and compiled baseline](evidence/03.3-initialization-state.md)
add ordered durable setup records and build-owned local SQL from the existing
checked migration generator. Scoped native checks, the complete foundation
aggregate, four macOS package checks and final review pass. Credential/database
lifecycle composition and complete phase acceptance remain pending.

The [private socket prerequisite](evidence/03.3-private-sockets.md) adds short
random namespaces, held storage locks and existing-only reopening. Native
macOS/Linux filesystem, process, coverage and database regressions pass, as do
final package/review checks. Durable lifecycle composition remains next.

The [credential prerequisite](evidence/03.3-local-credentials.md) adds scoped
macOS file-keychain operations, Unix randomness and validated owned credential
memory. Both macOS keychain replays and both Linux portable/regression checks
pass, with final native/static/package/privacy review complete. Application initialization and Linux/Windows
credential integration remain pending.

The [authenticated connection prerequisite](evidence/03.3-authenticated-connection.md)
adds early Unix environment isolation, verified bundled libpq ownership, required
SCRAM and OS peer checks, bounded fixed readiness and private failure handling.
All four native targets pass eleven actual database/controlled-peer cases; both
macOS architectures pass debug/release package checks. It does not yet provide
the application supervisor or keychain initialization.

The [Unix storage boundary](evidence/03.3-storage-locks.md) passes actual macOS
and both Linux filesystem/process checks and per-file native coverage. It verifies
private paths, ACLs, canonical ancestors and persistent cross-process locks.
The application consumer, Windows ACLs, keychain credentials and authenticated
database initialization/adoption/shutdown remain pending. No complete 03.3 pass
is claimed; financial entry remains recovery-required.

The [Linux integration preparation](evidence/03.3-linux-integration-preparation.md)
records the remaining production credential boundary and packaged application
work. Existing resource/supervisor regressions use synthetic credential stores;
they do not establish Secret Service persistence or packaged Linux lifecycle.
The Windows source freeze has ended; a fresh cloud preflight needs renewed
authentication. Independent Linux prerequisite work can continue. The maintained
Rocky package query does not supply the required WebKitGTK 4.1 interface, so D216
remains open. The fallback UX and durability requirements remain in 03.4 and 03.5
respectively.

Use OS app-data storage, checksums, safe write durability settings, bundled locale/timezone data, and authenticated local connections. Use private Unix sockets where supported and verified loopback/password configuration on Windows.

Take a cross-process lock before accessing the data directory. Handle second launches, stale PID files, crash recovery, and a surviving database safely. Show recovery progress without an unsafe short timeout. Stop through the supported database control path; updater/uninstaller hooks must not replace live Windows binaries. AppImage mount changes require special shutdown/adoption rules.

Test non-ASCII/space/long paths, port conflicts, insufficient permissions, disk-full errors, initialization failure, and recovery. Implement a verified owner-only ASCII fallback on Windows if the measured build requires it. Never initialize over existing data.

The [Linux credential prerequisite](evidence/03.3-linux-credentials.md) now has
actual ARM64/x64 Secret Service and worker-cancellation evidence at glibc 2.34.
Both final twelve-method runs per architecture pass with independent credential
and container absence. Application composition, packaged lifecycle and D216
remain pending; 03.4/03.5 and all product acceptance rows retain their dependencies.

### 03.4 Secrets and native UX

Implement OS keychain storage through maintained native APIs, plus the disclosed owner-only Linux fallback outside data/backup directories. Migrate fallback secrets when a keychain becomes available. Test permission/ACL restrictions and cleanup.

Implement update handover only where required by measured macOS behavior, with a short-lived protected file, crash cleanup, and no inclusion in backups. Treat backup identity keys separately from provider credentials. Document OS disk encryption, install location, and local data locations portably.

### 03.5 Durability and packaged smoke

Extend G8 with native source ownership, pure/effectful classification, actual utility exports, and Cargo unit/coverage commands. Apply the [engineering standards](../../architecture/STANDARDS.md) and R37-R38 to handwritten native logic; resolve the phase 00 measurement gaps before this phase passes. Shared adapter contracts must verify substitutability, error behavior, and cleanup on both implementations.

Create a synthetic budget using the shared adapter, quit, relaunch offline, and compare contents. Kill the app and database at random transaction boundaries for 100 cycles each; every acknowledged transaction survives and no transaction is partially applied. Test slow recovery, orphaned processes, repeated launches, and clean shutdown.

## Gate

Supported OS/CPU combinations have real packaged-app evidence or an explicit unresolved blocker. Native authorization/path tests, pure-function unit coverage, offline startup, secret isolation, and crash durability pass. A browser-only rendering test does not satisfy this phase.

Next: phase 04, then full recovery lifecycle in phase 05.
