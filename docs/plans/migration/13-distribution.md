# Phase 13: Upgrades, packaging, and hosted web distribution

Status: Planned. Requires phase 00 proofs and phases 03, 05, 07. Final gate uses all shipped features.

Decisions: L1, L23, L27, L30, L35, L43, L47-L48. Evidence: R1-R2, R25-R27, R33-R35; X1, X6, X8, X15.

## Outcome

Prove installation and future updates preserve data across actual supported platforms and mixed client versions. Writing a release workflow is not evidence that it works.

## Incremental slices

### 13.1 Version and migration compatibility

Define supported client/schema/function combinations and machine-readable compatibility metadata. Require N/N, N/N-1, and N-1/N tests, including pre-release fixtures so the first release cannot pass through an empty historical matrix.

Use expand/contract migrations with an explicit compatibility window. Serialize concurrent owner upgrades, back up before existing-data changes, and resume safely after failure between database and function updates. A bulk function switch alone does not make the entire schema/function rollout atomic.

Test a client requiring a newer database, the waiting screen, owner upgrade progress, and recovery without forcing an unrelated page reload. Validate every supported historical schema upgrade and portable format.

### 13.2 Native installers and updater

Build macOS arm64/x64, Windows x64, and Linux x64/arm64 artifacts under measured platform floors. Windows on Arm remains best-effort until its required emulation proof passes. Keep unsupported coverage explicit.

No paid signing/notarization. Verify ad-hoc macOS signatures/resource seals and the actual downloaded DMG path, Open Anyway flow, Applications location/translocation detection, second-user-account behavior, keychain handover, and in-app update. Test Intel/minimum macOS where required for supported claims.

On clean Windows test runtime DLLs, accented profile paths, nonadministrator install, running-database shutdown before update, SmartScreen, Smart App Control messaging, and default data-preserving uninstall. Do not silently alter OS security or antivirus settings. Release submission to the false-positive portal remains a developer-controlled action.

On Linux test AppImage relocation/mount lifecycle, final packaged dependency/load-path checks, `.deb`/`.rpm` installation, deep-link registration, keychain fallback, and update-notification behavior for non-AppImage packages.

### 13.3 Update signing and release integrity

Generate/store the updater signing key under developer custody, with secure recovery and rotation procedures. Never commit signing secrets. Test valid/invalid signatures, corrupt downloads, interrupted installation, downgrade compatibility, and rollback/recovery. Publish checksums and build attestations from the real release pipeline when publication is authorized.

Pin workflow actions and build inputs appropriately, minimize permissions, separate untrusted pull-request checks from secret-bearing release jobs, and preserve required dependency notices. Inspect final packaged resources, not just intermediate build directories.

### 13.4 Static hosting and historical versions

Build Cloudflare Workers static assets with actual security headers and an explicit CSP. Permit necessary Supabase HTTP/WebSocket, approved font, and supported local-provider origins without accidentally weakening framing or content rules. Exercise headers on normal, error, and historical-version routes.

Implement `/v/{major}.{minor}/` asset-first handling and navigation fallback without redirecting JavaScript to HTML. Keep historical builds for the declared 12-month window, with a 15,000-file safety threshold. Do not remove a supported version merely to pass a size gate without an explicit retention decision.

Separate service-worker scopes and caches; root navigation/precache must exclude historical builds. Test installed PWA transitions on Chrome, Edge, macOS Safari, iOS home screen, and Android, including offline/error states, stale caches, and version selection after sign-in.

### 13.5 Real distribution rehearsal

Use isolated hosted validation before public launch. After the developer authorizes repository publication, run the actual workflows and verify produced artifacts, attestations, checksums, download/install, and update from a previous test release. Never label the result stable solely because local packaging passed.

Test uninstall/reinstall on each OS with retained budgets/backups and verify no hosted project mutation. Verify alternate web-host instructions and equivalent response headers using the same static release files.

## Gate

Required real-device/OS and hosted evidence exists for every supported claim. Compatibility, update recovery, distribution authenticity, PWA routing, and uninstall safety pass. Publication-dependent checks remain explicitly pending until run.
