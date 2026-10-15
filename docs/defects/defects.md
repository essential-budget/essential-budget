# Open defects

## D009: Linux webview dependency includes an unsound iterator

Found 2026-10-14 during the 00.2 native dependency review. The pinned Linux dependency graph includes `glib` 0.18.5 through GTK/WebKitGTK. [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html) identifies unsound `VariantStrIter` operations in this version; the advisory lists 0.20.0 or later as patched. Application reachability and a compatible dependency resolution remain unverified. No warning suppression or platform change was applied.

## D010: Linux macro dependency is unmaintained

Found 2026-10-14 during the 00.2 native dependency review. The GTK/GLib macro chain includes `proc-macro-error` 1.0.4, covered by [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370.html). This is an unmaintained-package warning, not a reported vulnerability. A maintained compatible resolution remains pending; no warning suppression was added.

Unavailable devices and service access are tracked separately in migration evidence. Permanent resolved IDs and their original findings are preserved in [resolved defects](defects-resolved.md). The next ID is D057.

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
