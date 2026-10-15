# Resolved defects

## D001: workspace test runner assumed hoisted dependencies

Found during slice 00.1 verification on 2026-10-14. Unit and integration commands tried a root-relative Vitest entry point that did not exist under Bun's installed workspace layout, so no tests ran.

Fixed by invoking the workspace-resolved Vitest executable, which retains its supported Node runtime. Frozen-lockfile install, 21 unit cases, and 4 real database integration cases subsequently passed.

## D002: tmpfs container inspection rejected the owned target

Found during slice 00.1 verification on 2026-10-14. The initial guard expected `--tmpfs` to appear as a Docker `Mounts` entry; Docker reports it under `HostConfig.Tmpfs`. Setup and cleanup refused the newly created disposable container, leaving it running. No existing application data was targeted.

Fixed by checking the exact `HostConfig.Tmpfs` configuration and an empty `Mounts` list. The failed-probe target was independently identified and removed through the corrected guard. Unit rejection cases and the real integration suite passed, and no owned test containers remained.

## D003: native database compilation lost the deployment target

Found 2026-10-14 in 00.2. Setting the macOS 13 deployment target only for configuration produced binaries with a 15.5 floor. The preparation script now exports it through compilation, with an explicit compiler flag. All 38 resulting Mach-O files pass the 13.0 load-command check. Actual macOS 13 execution remains pending.

## D004: native resource packaging assumed the wrong module layout

Found 2026-10-14 in 00.2. The first packaging script looked for `.so` files and then root-level `.dylib` modules, but the configured build placed its macOS modules in a nested library directory. The script now obtains the module directory through `pg_config`, preserves its relative layout, and patches library references. A fresh script run and the packaged native scenario passed.

## D005: native test path traversed an OS symlink alias

Found 2026-10-14 in 00.2. Launching the copied bundle through the temporary-directory alias caused Tauri resource discovery to fail with an unknown-path error. The test now canonicalizes the newly created directory. Tauri's symlink protections remain enabled; the accented/space-path native scenario passes.

A subsequently reported macOS crash alert was checked against the local diagnostics. The only two probe reports match the earlier setup aborts at 18:16 and 18:17 UTC. An uncached packaged scenario rerun at 18:42 UTC passed write, shutdown, relaunch, and persisted read in 2.97 seconds. The subsequent check found no additional crash report and no running probe process. Raw diagnostics remain outside the repository.

## D006: native harness clicked before frontend readiness

Found 2026-10-14 in 00.2. A WebDriver session could exist before the fixture DOM and event handlers were ready, causing missing-element errors or leaving the output at its initial value after a click. An implicit timeout did not reliably synchronize this. The fixture now sets a ready marker after registration and the harness explicitly polls it with a bound. The full write/shutdown/relaunch/read scenario passed after the correction.

## D007: static-check failure canceled database teardown

Found 2026-10-14 in 00.2. Running lint and integration in the same fail-fast task group allowed a native-test lint error to terminate the database worker before cleanup, leaving one tmpfs container. It was identified and removed through the guard. Verification now finishes static/unit checks before starting integration; integration uses `--continue=always`. Subsequent verification passed with no owned containers left. Abrupt host/process termination still requires guarded cleanup of positively identified test resources.

## D008: native statement coverage is not measurable with the proven tool

Found 2026-10-14 during slice 00.2. The Rust/LLVM probe reported lines, functions, branches, and regions, but no separate statement metric. The original engineering standards required statement measurement too; the original command deliberately exited 2 instead of claiming compliance.

Resolved through the developer's 2026-10-14 approval of Rust-specific LLVM regions/branches/functions/lines, each at 100% per pure source file. TypeScript retains its statement metric. The native command now enforces the approved counters and a complete inventory of this fixture's Rust source. Two guard unit tests pass with 5/5 regions, 2/2 branches, 1/1 functions, and 5/5 lines. Negative controls reject an uncovered branch, an entirely unimported pure file, and unclassified source files beneath `src` and at the crate root. Full production source classification and other R37 obligations remain pending; the approved metric and this probe's enforcement gap are resolved.

## D011: native artifacts embed private build paths

Found 2026-10-14 during the 00.2 artifact review. Eleven database resources and both native app binaries contained machine-local build paths. These were ignored local prototypes and had not been published.

Fixed by building PostgreSQL with a fixed installation prefix and staging installation through `DESTDIR`, and remapping workspace/registry paths during Rust compilation. An intermediate prefix changed PostgreSQL's module layout and failed the exact inventory check; an attempted compiler mapping also appeared in PostgreSQL's exposed configuration string. The final fixed prefix preserves the expected layout without recording that mapping. A fresh source build, both app builds, and the native scenario pass. The path-privacy check rejected the old bundle and passes across 2,097 files in the rebuilt resources and bundles. This check addresses path disclosure; full release privacy review remains required.

## D012: native shutdown assertion did not check exit status

Found 2026-10-14 during the 00.2 test review. The scenario awaited process exit without asserting code zero and no signal, and accepted any filesystem error as proof that the database PID file was absent.

Fixed by asserting exit code zero with no signal and the specific missing-file error. The rebuilt packaged write/shutdown/relaunch/read scenario passed under outbound network restriction with these stronger assertions.

## D013: task environment omitted native build and display prerequisites

Found 2026-10-14 during the first Linux 00.2 build. Turborepo's strict environment omitted the configured Cargo directory and job limit, causing the build wrapper to use a nonexistent default directory. Review also identified missing Linux display/session forwarding for the native scenario.

Fixed with explicit task-level forwarding and initialization of the Cargo directory when needed. The subsequent Linux build and packaged native scenario passed under the configured virtual display and isolated D-Bus session.

## D014: Linux fallback cleanup and inspection used the wrong resource path

Found 2026-10-14 during strict package inspection. Tauri places Linux resources under the product title; the package checker and harness fallback cleanup used the executable name. Normal app operation passed because Tauri resolved its own resources. Review also found that fallback cleanup could retain a live database without reporting its own error.

Fixed resource paths and made cleanup failures explicit, preserving both scenario and cleanup errors. The corrected package checks passed for debug and release artifacts. Two Linux scenarios passed: normal shutdown and a deliberate native-process kill followed by fallback database shutdown and fixture removal. The shared normal scenario also passed again on macOS. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md) for the distinction between the completed artifact checks and the pending fresh build replay.

## D015: Linux resource inventory omitted an encoding module

Found 2026-10-14 after correcting D014's inspection path. The expected Linux inventory omitted `utf8_and_euc_jp.so`, which was correctly present in the built package.

Fixed the explicit inventory and added an expected-count check. Both debug and release packages subsequently passed the exact 38-file inventory, architecture, dependency, search-path, and direct glibc-floor checks. The correction changed verification inputs, not the compiled resources.

## D016: native source discovery could miss crate-root modules

Found 2026-10-14 while reviewing the new native coverage gate. Its initial inventory reconciliation enumerated `src` plus `build.rs`, allowing another Rust module at the crate root to escape the unclassified-source check.

Fixed discovery to inspect Rust sources throughout the crate, excluding only the exact top-level generated `target` and PostgreSQL `resources` trees. A fourth negative control now adds an unclassified crate-root module and confirms rejection before compilation. The baseline and all four controls passed through the root verification command. Complete production inventory enforcement remains phase 01 work.

## D017: temporary VM requested an unsupported E2 maintenance policy

Found 2026-10-14 during the first authorized cloud fixture creation. The standard E2 instance request explicitly selected host-maintenance termination, which Compute Engine rejected for a non-preemptible E2 machine. No instance was created, and the owned network, subnet, and firewall were verified and deleted. The fixture now uses the machine type's default maintenance policy while retaining the two-hour deletion deadline and disabled automatic restart. A successful real VM lifecycle remains required to resolve this finding.

Resolution verified 2026-10-14: the corrected E2 request completed a full Linux x64 build/native proof. The VM passed the ownership guard before setup and deletion; its boot disk, firewall, subnet, and network were verified removed. The two-hour automatic deletion bound remained enabled.

## D018: cloud host bootstrap started before initialization completed

Found 2026-10-14 during Linux x64 VM preparation. IAP initially reported an unavailable backend while SSH was starting, then connected. The first apt update failed because the base repository InRelease file was missing while processing package lists. No build or native test ran. Early cloud-init activity is a suspected cause, not yet confirmed. The bootstrap now waits for cloud-init with a five-minute bound and preserves strict apt errors and signature checking. A fresh hosted replay and cleanup verification remain pending.

Resolution verified 2026-10-14: a fresh Linux x64 run waited for cloud-init, completed strict apt indexing and prerequisite installation, then passed the full build/native proof and guarded cleanup. The initial guest-initialization race remains an inference from the observed ordering and changed repository configuration; no failed apt result was accepted.

## D019: IAP SCP transfer did not complete within its bound

Found 2026-10-14 during the third Linux x64 fixture run. Host initialization and prerequisite installation completed over IAP SSH, but the 72 KB source archive transfer through the SCP wrapper did not finish within 120 seconds. Its log showed SSH metadata propagation and repeated tunnel starts without a transfer result. Cleanup revalidated the owned VM and began deletion. The exact SCP failure is not diagnosed. The fixture now sends the archive through the already-used SSH exec transport and verifies the remote SHA-256 before extraction; a fresh real transfer and native run remain required.

Resolution verified 2026-10-14 by retiring the failing SCP route: SSH stdin transfer returned the expected archive SHA-256, and the fresh Linux x64 build/native proof and complete cleanup passed. This does not claim the original SCP failure was diagnosed or that SCP now works.

## D020: Windows source upload supplied a memory buffer as subprocess stdin

Found 2026-10-14 during the first Windows cloud run. Guest SSH preparation succeeded, but the local upload boundary passed a BytesIO object where subprocess requires a file descriptor, raising UnsupportedOperation before the transfer command could start. Ownership-checked VM/disk/network cleanup completed. The encoded archive now uses an owner-only file handle; an actual subprocess stdin/decode round trip preserved its SHA-256. The replacement hosted upload and native run are pending.

Resolution verified 2026-10-14: the replacement Windows VM received the file-backed encoded archive and returned its exact SHA-256. It extracted the archive, installed the pinned tools, and reached native build preparation. This resolves the local stdin defect independently of later Windows build failures.

## D022: embedded Windows Python could not validate the archive TLS certificate

Found 2026-10-14 on the Windows Server fixture after successful tool installation. Python archive acquisition failed with certificate verification unable to find a local issuer, before PostgreSQL staging or native compilation. TLS verification was not disabled. Acquisition now uses the native Windows HTTPS client and certificate store, with the pinned SHA-256 checked by both PowerShell and Python before allowlisted extraction. The corrected acquisition and extraction passed on the retained VM; fresh end-to-end orchestration remains pending.

Resolution verified 2026-10-14: native Windows HTTPS acquisition and both pinned SHA-256 checks passed, followed by exact resource extraction and read-only re-verification. Both native build modes subsequently compiled. The original orchestration failure remains recorded; this resolves acquisition, not the complete native slice.

## D023: standalone Bun archive has no bunx launcher

Found 2026-10-14 when the Windows native build reached its Vite step. The pinned standalone Bun archive provides bun.exe but no bunx command on PATH. The build now uses bun x --no-install for locked local Vite and Tauri commands. The corrected real Windows build is running; verification remains pending.

Resolution verified 2026-10-14: bun x --no-install launched locked local Vite and Tauri successfully for debug and release. Both Rust build modes and MSI creation passed.

## D026: Windows MSI packaging did not select the existing ICO

Found 2026-10-14 after the first successful Windows debug compilation (7 minutes 30 seconds). Tauri acquired and verified WiX, then refused MSI creation because the bundle configuration did not select an ICO, despite the synthetic ICO being present. A Windows-only bundle configuration now explicitly selects that existing icon and is supplied to both build modes. Real packaging verification remains pending.

Resolution verified 2026-10-14: the Windows-only ICO configuration produced both debug and release MSI packages. Debug recompilation took 23.16 seconds; release compilation took 10 minutes 19 seconds. Packaging used the existing synthetic icon.

## D027: Windows native fixture MSI extraction timed out

Found 2026-10-14 in an early connected-network debug diagnostic while release compilation ran independently. The debug MSI had been created successfully, but the native scenario timed out after 60 seconds in msiexec administrative extraction, before app launch or database startup. Direct PowerShell extraction with the MSI property value explicitly quoted exited zero and produced the expected executable. The shared scenario previously allowed Node to quote the entire NAME=value argument. A shared PowerShell boundary now formats MSI arguments, retains a 60-second extraction bound, and preserves diagnostics on failure. The shared scenario rerun passed extraction and reached the native driver before a separate startup failure. This verifies the quoting correction; the initial diagnostic is neither GUI success nor offline evidence.

Resolution verified 2026-10-14: direct correctly quoted PowerShell extraction exited zero with exactly one app executable. The shared bounded helper then passed extraction inside the actual native scenario, which reached the driver before the independent database setup failure. The timeout was not bypassed or increased to treat a hung installer as passing.

## D024: vendor message catalogs contain upstream home-directory metadata

Found 2026-10-14 by scanning all staged Windows resource files. Six Turkish PostgreSQL message catalogs contain absolute home-directory paths in their translation-editor metadata. No raw path or identifying value was copied into project documentation. The Windows extractor now excludes unused server diagnostic catalogs, matching the Mac/Linux fixture builds with database NLS disabled; database encodings and shared server data remain included. Product English/Spanish UI localization is a separate retained requirement. Fresh extraction produced 939 files, all passing ASCII/UTF-16 home-path scans. Read-only archive/content verification passed and an unexpected synthetic file was rejected. Rebuilt Windows package checks remain pending.

Resolution verified 2026-10-14: both corrected Windows MSI packages passed the full 1,882-file home-path scan in ASCII and UTF-16 representations, along with the exact native resource inventories. Original license notices and required server/encoding resources remain bundled. The six affected diagnostic catalogs and the unused catalog tree are excluded consistently with the other fixture platforms.

## D031: long Windows SSH stdin payloads stalled during source correction

Found 2026-10-14 in the private retained-VM correction helper. A 159,592-byte unbroken JSON payload timed out at 180 seconds without a source receipt; a compressed 56,208-byte unbroken base64 payload also stalled and was stopped by exact process identity. No successful build was inferred from either attempt. Compressing and wrapping base64 at 76 characters produced verified remote hashes for all three corrected files, then compilation proceeded. The exact SSH/console limitation is not proven.

The public Windows archive transport now wraps base64 lines too, preserving the existing remote SHA-256 requirement. A round-trip control decoded the complete archive back to identical bytes and checked the line bound. A fresh public-runner replay remains pending; the successful correction transfer is separate evidence.

Resolution verified 2026-10-14: the fresh public Windows runner transferred the line-wrapped archive and received its exact expected SHA-256 `8fc6a2c1d8e5ab8cb61cb78aae0feef19b2df430f283c9803a242039f016d466` before starting tool installation. The reviewed source index was `9b693c05e9a13f4098cc5f6f7b2a755fd4b320ed`. Earlier failed transfers remain recorded; this resolves the transport regression only, not Windows native startup.

## D025: automatic VM deletion could prevent remaining network cleanup

Found 2026-10-14 by reviewing the bounded cloud runner. Its finally block described the VM before deletion and would stop on a missing-instance error if the two-hour deadline had already deleted it, leaving owned network resources. The runner now performs a successful authoritative instance list: one match must pass the existing identity guard, multiple matches fail, and no match proceeds only to disk-absence and independently guarded network checks. API failures still stop cleanup. Successful real provider lists for the already-cleaned Linux fixture returned zero instances and zero disks. Full orchestration of this revised cleanup path remains pending; this was a review finding, not an observed leaked-resource incident.

Resolution verified 2026-10-14: the opt-in missing-instance control created and positively identified a fresh disposable VM, removed it, then entered normal cleanup. The successful instance list returned no match; disk-absence verification and separately guarded firewall/subnet/network removal completed, and the runner exited zero. Independent final provider lists confirmed all five resource types absent. Runner SHA-256: `c1a10618f37f4d52d0d8e7eb09756dfdc7065eca93cde242720153a20e2f78ec`. The control models an already-deleted VM without waiting two hours or weakening ownership checks. It does not claim a native build.

## D021: inherited libpq hostaddr can override the native fixture socket

Found 2026-10-14 during the native boundary review. The command wrapper cleared several libpq environment variables but left PGHOSTADDR. A controlled real psql probe with an explicit nonexistent socket directory and PGHOSTADDR pointing to a freshly allocated fake loopback TCP listener reached that listener. The listener rejected the connection; no real database or external host was contacted. This establishes that the explicit socket argument alone did not ensure isolation.

The native fixture now removes every inherited PostgreSQL-prefixed environment key before adding its own Windows fixture password. The shared native scenario injects hostile synthetic hostaddr, host, service, and password values so a leak fails the lifecycle test. A rebuilt Mac debug package passed the network-restricted scenario in 5.888 seconds. An incremental Linux arm64 debug/release rebuild passed package inspection and both native scenarios in 6.328 seconds with hostile values injected. Windows verification remains pending; the earlier Linux x64 cloud archive precedes this correction and cannot prove it.

Resolution verified 2026-10-15 UTC: The current shared scenario passed with hostile synthetic libpq environment values on the interactive Windows continuation (22.968 seconds) and on the x64 minimum-runtime continuation (11.241 seconds for both native cases), in addition to the recorded Mac/arm64 regressions. The final Windows collection verified current application/scenario source hashes. No inherited connection target was used. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D028: Windows driver connection resets during native startup

Found 2026-10-14 after correcting MSI extraction. The connected-network diagnostic reached the driver status endpoint, then received a connection reset while creating a session. No complete Windows native lifecycle is claimed. Bounded app output is now retained in ignored local diagnostics on scenario failure to determine whether setup, database startup, or webview initialization caused the exit. The captured app panic identified database setup, and a direct packaged initdb invocation reproduced rejection of the OS locale name C.UTF-8. Windows setup now separates the OS locale C from PostgreSQL built-in C.UTF-8 and explicit UTF8 encoding, following the [PostgreSQL 17 initdb contract](https://www.postgresql.org/docs/17/app-initdb.html). Direct initialization now accepts the locale and starts bootstrap, but exposes a separate path-encoding failure (D029). Rebuilt native regression remains pending.

Resolution verified 2026-10-15 UTC: The interactive Windows continuation completed native initialization, SQL write, graceful exit, relaunch, and persisted read in 22.968 seconds using the separate OS/database locale arguments. This clears the packaged startup regression; the original failure remains recorded. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D029: vendor Windows PostgreSQL rejects a non-ASCII executable path with UTF-8 storage

Found 2026-10-14 after correcting the Windows initdb locale arguments. A direct packaged invocation under a space/accent path accepted built-in C.UTF-8, explicit UTF8 encoding, and checksums, then failed post-bootstrap with an invalid UTF-8 byte sequence corresponding to the accented path. The failed data directory was removed by initdb. This resembles the upstream [non-ASCII Windows executable-path report](https://www.postgresql.org/message-id/16926-e4ef345545d185ab%40postgresql.org), but the finding here is from the pinned 17.11 artifact. No ASCII-only path or weaker database encoding was substituted to pass the gate. An isolated copy with per-process UTF-8 manifests on its ten executables completed initialization under the accented path with UTF8 storage and checksums. Original staged resources and packages were not modified. The developer approved the Windows 10 version-1903 minimum on 2026-10-14; contract commit `616659b` records it. Resource preparation now applies and independently verifies the manifest merge before packaging. The isolated candidate also passed a real loopback database Unicode write, shutdown/restart, and exact persisted Unicode read, then shut down completely. Full packaged native regression remains required.

Resolution verified 2026-10-15 UTC: Both Windows MSI inspections independently reconstructed the approved prepared resources from the pinned archive. The interactive packaged lifecycle then passed in 22.968 seconds with space/accent executable and data paths, UTF8 storage, graceful exit, and persisted read. The earlier independent database control also verified accented/Japanese text across restart. Windows 10 version 1903 execution remains a separate minimum-version gate. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D030: Rust canonical Windows paths are incompatible with initdb

Found 2026-10-14 in the isolated UTF-8 native candidate. Database initialization passed with ordinary Windows paths but the packaged app still failed. A direct invocation using the verbatim path prefix produced initdb's permission-denied failure while attempting to create the prefix as a directory. This confirms a path-format boundary issue; it does not justify removing canonicalization or the accented-path test.

The fixture now uses dunce 1.0.5, already in the pinned Tauri dependency graph, to canonicalize both the data root and database executable directory into compatible Windows paths where possible. It remains an optional native-test dependency. No new transitive version was introduced. Rebuilt native regression remains pending.

Resolution verified 2026-10-15 UTC: The current Windows packaged lifecycle passed in 22.968 seconds using compatible canonical paths, retaining the space/accent path and the real-path requirement. Current source hashes were checked before final result collection. Mac and Linux shared-source regressions also pass. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D032: native startup readiness and cleanup diagnostics were incomplete

Found 2026-10-14 in the isolated Windows UTF-8 candidate after the canonical-path correction. The scenario accepted any successful driver status response, then session creation exceeded its five-second HTTP deadline. Fallback database shutdown also failed and retained the fixture. The application diagnostic was empty; the retained cluster had an initial configuration and PID file but no server log. Whether initialization was still progressing or stuck was not established before the owned VM was deleted. Neither scenario nor fixture cleanup is recorded as passed.

Source review confirmed that driver HTTP availability does not establish completed app/database setup. The harness now requires the driver's ready flag plus a fresh per-launch native setup marker. Native commands emit safe stage diagnostics without arguments, and bounded fallback shutdown output is saved after cleanup. The rebuilt Mac restricted-network regression passed in 3.827 seconds. An incremental Linux arm64 debug/release rebuild passed inspection and both native cases in 6.025 seconds with networking disabled and verified container removal. Windows runtime verification remains pending, so this is a correction with partial regression evidence, not a resolved Windows failure.

Resolution verified 2026-10-15 UTC: The interactive Windows continuation passed initial startup and relaunch using a fresh readiness marker on each launch, followed by normal database shutdown and fixture removal. Diagnostic controls separately identified the underlying pipe lifetime and noninteractive session failures instead of hiding them behind a longer driver wait. The recorded Linux forced-exit cleanup scenario passes. This does not claim production Windows crash recovery. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D034: Windows administrative-tool output is incorrectly treated as SQL data

Found 2026-10-14 during the fresh approved UTF-8 package's early native diagnostic. The packaged initdb completed successfully under the accented fixture path, then the wrapper rejected its captured status output as invalid UTF-8 before attempting pg_ctl. The diagnostic failed in 38.467 seconds; no native lifecycle success is claimed. This distinguishes the failure from the prior locale, executable-path, canonical-path, and driver-readiness findings.

The fixture now returns raw bytes from its process boundary and decodes only psql responses as UTF-8. Administrative initialization/start/stop commands still require successful exit status. It does not replace strict SQL decoding with lossy decoding. Packaged Windows regression remains pending.

Resolution verified 2026-10-15 UTC: The rebuilt Windows packaged continuation passed all initialization/start/stop commands and strict SQL-response assertions, including relaunch and persisted read (22.968 seconds). Administrative output remains raw/uncaptured as appropriate; SQL data is not decoded lossily. Current shared-source Mac and Linux regressions also pass. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D037: Windows database descendants keep captured status pipes open

Found 2026-10-15 UTC after the D034 correction reached pg_ctl. The packaged startup readiness check failed in 37.574 seconds, with diagnostics showing initialization completed and pg_ctl starting. A separate guarded real-database control established that pg_ctl exited zero and the server answered a Unicode query, but communicate remained blocked on captured pipes until the server shut down. Starting the same cluster with status output sent to null returned normally; a second Unicode query passed and the fixture was removed.

The native fixture now configures Windows administrative-command streams without capture, while retaining captured SQL output and strict UTF-8 decoding. This is a Windows-only launch correction. The rebuilt packaged regression remains pending.

Resolution verified 2026-10-15 UTC: The interactive Windows packaged continuation reached ready state, wrote/read SQL, exited with zero, removed the database PID file, and relaunched successfully (22.968 seconds). The independent real-database control had already established that null administrative streams release the inherited pipe boundary while SQL output remains captured. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D045: standalone Windows verifier omits the MSVC environment

Found 2026-10-15 UTC after the first interactive native lifecycle passed. A verifier-only continuation correctly failed because dumpbin was unavailable: its MSVC environment had previously been initialized only as a side effect of the build script. The failure happened during package inspection before a new native scenario ran.

MSVC environment initialization now lives in the existing shared Windows environment script. Both build and standalone native verification load it explicitly. The bounded interactive regression is pending. The separate child exit-code control passed for both zero and seven, preserving actual failures rather than inferring success from log text.

Resolution verified 2026-10-15 UTC: The verifier-only interactive continuation loaded the shared MSVC environment explicitly and passed both package inspections, all 1,882 file checks, release-driver absence, and the native lifecycle in 22.968 seconds. Its outer controller recorded a real zero child exit, with separate zero/seven exit-code controls passing. Fresh full public orchestration remains independently pending. See [Windows evidence](../plans/migration/evidence/00.2-windows-progress.md#confirmed-interactive-continuation).

## D033: Linux proof runtime does not establish the declared glibc floor

Found 2026-10-14 during transitive runtime inspection of the recorded Ubuntu 22.04 arm64 image. The application and bundled database tools pass the existing direct glibc-symbol check, but undefined-symbol inspection of the actual linked runtime libraries found GLIBC_2.35 requirements in libcairo, libgcc_s, JavaScriptCoreGTK 4.1, and WebKitGTK 4.1. The passing host uses glibc 2.35. Existing evidence explicitly limited its floor claim to direct binary references; this finding establishes why that result cannot prove the complete runtime on glibc 2.34.

The container was removed after inspection. A supported library combination and actual minimum-runtime proof remain pending. Do not raise the locked Linux floor or suppress the dependency requirements to close this finding. The current Windows version approval does not authorize a Linux support change.

Resolution verified 2026-10-15 UTC: The x64 minimum-runtime continuation and fresh arm64 minimum-runtime replay both passed on glibc 2.31, GTK 3.24.34, and WebKitGTK 2.46.3. Each inspected 136 application/linked-runtime files within the 2.34 symbol ceiling and completed both network-disabled native scenarios. No Linux support floor was raised. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D035: Linux fixture assumes a distribution-specific user-group default

Found 2026-10-14 during the older-runtime experiment. Package installation and pinned Rust/Node/Bun acquisition succeeded, but useradd did not create a matching private group on the openSUSE base. The following ownership assignment failed. No application build or minimum-runtime test ran. The Dockerfile now explicitly requests --user-group; a fresh full experiment remains pending.

Resolution verified 2026-10-15 UTC: The fresh arm64 minimum-runtime acquisition/build replay completed explicit private-group creation, ownership setup, both packages, and both native scenarios. The x64 corrected environment also completed this setup. No distribution-default group behavior remains assumed. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D036: cloud host setup deadline is too short for observed package downloads

Found 2026-10-15 UTC during the second minimum-runtime attempt. The Ubuntu host's 90.9 MB Docker/tool package acquisition was still progressing when the 900-second preparation deadline expired. A read-only inspection confirmed a partially downloaded buildx package. No application build or native test ran. The temporary attempt to retain this environment found cleanup already active and immediately resumed it; no extended-setup success is claimed.

The public runner now permits 1,800 seconds for Linux host preparation. Native test deadlines, ownership guards, and the two-hour VM deletion bound are unchanged. A new full experiment is required; this setup-budget correction does not weaken a runtime or compatibility gate.

Resolution verified 2026-10-15 UTC: The fresh arm64 run completed bounded host preparation and the full build/native replay, then guarded cleanup. The revised host preparation deadline remains separate from unchanged native deadlines and the two-hour automatic VM deletion. The earlier failed slow download is retained as an environmental setup failure. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D040: minimum-runtime display wrapper requires an undeclared command

Found 2026-10-15 UTC after the older-runtime x64 debug/release image built successfully. The openSUSE xvfb-run wrapper invokes which, but the minimal package list omitted it. The wrapper therefore reported xauth unavailable even though that package was installed. No runtime-floor, package-inspection, or native scenario executed in that attempt. The Dockerfile now explicitly includes which. A derived-image correction and complete runtime/native regression remain pending.

Resolution verified 2026-10-15 UTC: The fresh arm64 minimum-runtime image explicitly installed which, then executed xvfb-run, both package inspections, and both native scenarios. The corrected x64 continuation passed the same wrapper and runtime checks. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D041: Linux dependency inspection assumes newer glibc library merging

Found 2026-10-15 UTC when the corrected older-runtime image passed inspection of 136 linked app/runtime files on glibc 2.31, then failed the database resource dependency allowlist. Read-only inspection found only the expected libc, libm, libpq, zlib, plus the older system libraries libpthread.so.0, libdl.so.2, and librt.so.1. The allowlist had been based on the newer Ubuntu runtime's system-library layout. The [glibc 2.34 release notes](https://sourceware.org/pipermail/libc-announce/2021/000032.html) document the libpthread/libdl integration; the actual older build also links librt separately.

The verifier now explicitly permits those three glibc system libraries while retaining exact resource inventory, architecture, relative search paths, rejection of every unknown dependency, and the 2.34 symbol ceiling. Full package/native regression remains pending; this does not add another bundled library or raise the supported floor.

Resolution verified 2026-10-15 UTC: Both minimum-runtime architectures passed the exact 38-resource inventories with only the explicit older glibc system-library additions. Each also passed the full 136-file runtime symbol inspection, both package checks, and native scenarios. Unknown-library rejection and relative search paths remain required. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D042: older Linux toolchain contributes private build paths in database DWARF

Found 2026-10-15 UTC after the minimum-runtime dependency correction. Both packages contain home-directory paths in the database binaries' debug metadata, although application binaries pass that scan. Read-only section inspection located the matches in DWARF debug sections across all 38 database resources in each package. No matched private path was copied into documentation.

Resource preparation now removes debug sections from the freshly built database resources before assigning relative library search paths. Executable code, dynamic symbols, exact inventories, and the full artifact privacy scan remain required. A rebuilt package/native regression and fresh preparation replay remain pending.

Resolution verified 2026-10-15 UTC: The fresh arm64 preparation removed debug sections before rewriting relative paths; both rebuilt packages passed all 1,398 file privacy checks and both native scenarios. The x64 reconstructed-resource continuation passed the same inspection and lifecycle. The private original matched paths were not copied into evidence. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D043: older-runtime patchelf corrupts the native PostgreSQL executable

Found 2026-10-15 UTC after the older-runtime package/privacy checks passed. Both native scenarios failed database readiness. Retained diagnostics identified initdb failure; direct initialization found postgres terminating with SIGSEGV while reporting its version. A controlled comparison of the same built executable showed: original install passes, debug-stripped copy passes, patchelf-only copy fails, and both strip/patch orderings fail. The failing runtime tool is patchelf 0.17.2. This is distinct from the DWARF privacy finding and does not justify dropping relative library paths or suppressing the native gate.

A pinned corrected packaging-tool experiment is pending. The existing Ubuntu proofs used a different distribution tool version; they do not cover this older-runtime package.

Resolution verified 2026-10-15 UTC: Checksum-pinned patchelf 0.19.2 passed rewritten-tool version checks and the full x64 minimum-runtime continuation. Fresh arm64 acquisition, PostgreSQL resource preparation, debug/release builds, package inspection, and both native scenarios also passed. The tested order is debug stripping before RPATH rewriting. The failing 0.17.2 comparisons remain recorded. See [Linux evidence](../plans/migration/evidence/00.2-linux-progress.md#fresh-arm64-minimum-runtime-replay).

## D044: interactive Windows capture treats native stderr as a PowerShell error

Found 2026-10-15 UTC in the first interactive-desktop continuation. The console session was interactive and all resource rejection controls passed, but redirecting the entire nested PowerShell build script through its error stream caused normal Tauri status output to become a terminating NativeCommandError. No native scenario ran in that attempt.

The isolated correction starts a child PowerShell process in the same interactive session and captures its stdout/stderr separately, checking the actual process exit code. The corrected lifecycle proof remains pending. This does not suppress compiler or native-test failures.

Resolution verified 2026-10-15 UTC: The fresh public Windows workflow completed in an interactive session with child stdout/stderr captured separately. Its explicit zero/seven child controls passed before the build, and both MSI builds, two Rust unit tests, Clippy, package checks, and the native scenario passed. The controller recorded an actual zero exit code. The final byte-preserving collection and outer cloud command also exited zero. See [final Windows replay](../plans/migration/evidence/00.2-windows-progress.md#passing-complete-public-workflow).

## D046: fresh Windows source upload stalls before its checksum receipt

Found 2026-10-15 UTC in the fresh public interactive-workflow replay. The first SSH preparation attempt timed out; the bounded retry succeeded. Upload of the 92,192-byte reviewed archive then reached an authenticated SSH connection but produced no checksum before the 180-second deadline. No tool acquisition, application build, or native test ran. The controller exited nonzero and removed its VM, disk, firewall, subnet, and network; independent provider queries confirmed absence. This does not erase the earlier passing interactive native continuation.

The receiver previously waited for console EOF while the sender inherited a regular input file. The verified private correction path instead used a pipe. The public transport now supplies a pipe and a length-bounded, line-wrapped frame with an explicit end marker, preserving the complete archive SHA-256 check. The replacement fresh run returned the exact expected archive hash and reached tool acquisition. Precise root cause and full interactive runtime regression remain pending. Timeout reporting also avoids printing provider command arguments or private key paths.

Resolution verified 2026-10-15 UTC: Two subsequent fresh Windows runs transferred the framed archive with the exact expected SHA-256. The final run used archive 3baf3ce22009f55678577ef6bbc9b4fec1cdb1a132d497a4ae7f4bc9485edb7c, matched all 72 inputs to its indexed source tree, and completed the entire public build/native/collection/cleanup workflow with exit zero. The precise earlier console EOF stall mechanism remains unproven; the replaced transport is now verified in the real environment. See [final Windows replay](../plans/migration/evidence/00.2-windows-progress.md#passing-complete-public-workflow).

## D047: Windows log collection assumes UTF-8 text and exclusive file access

Found 2026-10-15 UTC while observing the fresh interactive build. A bounded read-only diagnostic received an invalid UTF-8 byte from Windows console JSON output and failed local decoding. Review found the public log collector used the same text-decoding boundary. A separate read-only file API experiment failed while the child still held its redirected log open. These are diagnostic/collection failures, not native test results; original bytes remain private.

The public collector now reads raw bytes with explicit read/write sharing and transports base64 in ASCII JSON, independently of proof-result validation. The exact public collector script passed a guarded real Windows control with bytes 0, 128, 255, 195, 161, and 10; an empty file; and an open writer. Both decoded results matched exactly. A bounded read-only final collector is watching the active test with this corrected public script. The already-running original cloud process predates this collection correction; its result and the corrected collector result must remain distinct. Full native/final-collection results remain pending.

Resolution verified 2026-10-15 UTC: The original controller subsequently reproduced the UTF-8 decoding failure after its native task passed; that original command remains failed. The corrected collector separately preserved the same native result. The final fresh public run from indexed tree a9169a27769812a98d4776f970863cb3e6da22e1 completed byte-preserving collection, strict VM/source-bound result validation, and cleanup with outer exit zero. Real Windows controls also preserve invalid UTF-8 bytes and an empty file while a writer remains open. Raw logs are private; no lossy decoding determines success. See [final Windows replay](../plans/migration/evidence/00.2-windows-progress.md#passing-complete-public-workflow).

## D048: migration idempotency key does not suppress repeated SQL execution

Found 2026-10-15 during the first live 00.3 provisioning run. A deliberately failing migration returned HTTP 400 and its table creation rolled back. A corrected migration with the same Idempotency-Key returned HTTP 200. Repeating that non-idempotent SQL with the same key returned HTTP 400, contrary to the probe's expectation of replay suppression. The documented header guarantees migration tracking only once, not exactly-once SQL execution. The initial proof failed; safe retry/reconciliation and live regression evidence remain pending.

Resolved 2026-10-15: the proof now treats the key as a migration-history deduplication key, checks the actual duplicate-object response on repeated SQL, and reconciles exactly one row and history entry. Fresh hosted attempts 2, 4, and 6 passed these assertions. The same rollback/retry scenario passed against real disposable PostgreSQL in the local Management API fixture. Production provisioning must still implement the documented safe-retry contract.

## D049: deleted project read returns forbidden instead of not found

Found 2026-10-15 during the same live run. The positively identified disposable project deletion returned HTTP 200, but the following project read returned HTTP 403 instead of the probe's expected 404. The cleanup receipt therefore remained unverified. A forbidden response alone cannot establish absence. Verify against a complete authorized organization project list and retain identity checks before deletion; authoritative absence and regression evidence remain pending.

Resolved 2026-10-15: deletion now requires a fresh disposable-identity observation, followed by an authorized complete organization listing. The covered absence guard rejects partial pagination, inconsistent counts, duplicate references, malformed responses, and a still-present target. Fresh hosted cleanup and independent listing audits passed for all six completed projects. The shared local contract also passed this cleanup path; HTTP 403 alone is never accepted as absence.

## D053: full local contract test exceeded its timeout during host sleep

Found 2026-10-15 in the root verification run. The Management API contract test timed out despite its earlier targeted pass; total integration duration was 905.77 seconds. OS power events independently record host sleep at 17:57 UTC and wake at 18:12 UTC, overlapping the stalled test. The original failed root result remains recorded. Re-run the complete affected suite while awake, without increasing or disabling deadlines; confirm fixture cleanup and retain the sleep diagnosis with the regression result.

Resolved 2026-10-15: OS sleep/wake evidence explains the elapsed timeout. With the host awake, the complete affected integration suite passed all 11 tests in 8.19 seconds with unchanged deadlines. The disposable test container was removed; the failed earlier root run remains in verification history.

## D052: service health request returns HTTP 400

Found 2026-10-15 during the fifth live 00.3 run. The new per-service health request used the documented comma-separated services and timeout_ms query parameters but repeatedly returned HTTP 400. The run was interrupted and guarded deletion plus complete-list absence verification succeeded. The runner now fails immediately on nonretryable 400/401/403 responses and records only recognized validation-field labels. The exact rejected field and a valid live request remain to be established; no service readiness result is claimed.

Resolved 2026-10-15: hosted attempt 8 isolated the optional timeout_ms field. The comma-separated services request without it returned 200; both comma-separated and repeated-service requests with timeout_ms=10000 returned 400 with a timeout_ms validation field. The probe omits that optional field, retains its own 30-second HTTP timeout and finite poll count, and validates all four service states. The observed rejection differs from the fetched OpenAPI range and remains documented as API contract drift. The local substitute preserves this observed behavior.

## D050: hosted Realtime channel proof fails after owner bootstrap

Found 2026-10-15 during the second live 00.3 run. Private-only configuration readback, owner creation/sign-in, owner RLS readback, and the Realtime authorization policy migration succeeded. The WebSocket fixture exited nonzero before reporting a passed channel, so private-owner admission, public-channel rejection, and anonymous rejection remain unverified. The project was deleted and absence independently confirmed. The original runner emitted only a generic failure; safe connection/join-stage diagnostics are being added without logging credentials or raw service messages. The overall proof must still fail until the actual channel scenarios pass.

Resolved 2026-10-15: attempt 8 observed zero service-owned message partitions and an actual MissingPartition join error. Without modifying internal tables, a five-second bounded retry passed private-owner admission, public-owner rejection with PrivateOnly, and anonymous rejection with Unauthorized. The pure reply classifier now validates the exact reply reference/topic and leading code; outages and unfamiliar errors cannot satisfy denial assertions. All five pure files pass all four coverage metrics. Fresh all-scenario completion still depends on the separate restricted credential and lifecycle evidence.

## D055: immediate post-deletion absence verification failed

Found 2026-10-15 during cleanup of hosted attempt 7. Deletion returned HTTP 200, but the subsequent authorized organization listing failed the strict absence guard. The runner correctly did not report cleanup complete. The original diagnostic recorded exit status and output hashes without a safe classification of the listing rejection. Independent absence verification is required before another project is created. Record a bounded reconciliation policy and safe structural diagnostics without treating forbidden or partial responses as absence.

Resolved 2026-10-15: attempt 8 reproduced the actual eventual-consistency boundary. After DELETE 200, two listings still contained the disposable reference with two rows but count=1. A third omitted the target but had one row and count=2; neither was accepted. The fourth listing was consistent and passed the unchanged absence guard. Bounded read-only reconciliation now handles this transition, and the local contract test proves delayed absence without reissuing deletion. Scenario and cleanup errors are recorded separately. Independent provider-list auditing remains an additional check.

## D056: signup rejection proof checked status without its semantic error code

Found 2026-10-15 during the 00.3 source review. Signup-disabled configuration readback and HTTP 422 passed, but the HTTP assertion alone could also accept unrelated validation failures. The probe now additionally requires error_code=signup_disabled as defined by the official Auth implementation. A fresh hosted replay of this stronger assertion remains pending; earlier status-only evidence is retained with its limitation.

Resolved 2026-10-15: fresh hosted attempt 10 returned HTTP 422 with error_code=signup_disabled and passed the stronger semantic assertion. Other HTTP 422 validation failures no longer satisfy this scenario.
