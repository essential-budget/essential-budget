# Phase 14: Documentation and public release readiness

Status: Planned. Requires all preceding phases and their evidence.

Decisions: L7, L21-L24, L29-L30, L35, L43-L48. Evidence: R1-R38 complete; G1-G8 and X1-X15 reviewed.

## Outcome

Prepare a public repository that strangers can build, understand, evaluate, and safely use, with production claims supported by actual evidence.

## Incremental slices

### 14.1 Documentation built from working behavior

Complete architecture, platform API, database security, realtime/jobs, recovery, provider setup, SimpleFIN/import, desktop setup, online setup, optional email, optional self-hosting, and every retained feature page. Keep developer deployment instructions separate from nontechnical user setup.

Execute written setup steps on clean machines/accounts and revise against actual screens. Document supported platforms, regional bank coverage, browser-local provider limits, free-tier limits/pause behavior, OS disk encryption, same-drive backup risk, and unsigned-install behavior accurately.

Explain recovery in plain language: a complete backup stored independently plus the remembered/retrievable passphrase, including the encrypted identity and chain dependencies. Demonstrate recovery on a rebuilt computer without an old keychain/session. Explain old downloaded copies after passphrase changes and re-entering provider/bank secrets.

Screenshots and fixtures use synthetic identities and finances. English is American English; user-documentation contains no em dashes. Spanish coverage must be complete and receive the planned native-speaker review before stable release. Test accessibility, keyboard/focus, contrast, screen-reader labels, responsive layout, pseudo-locales, and RTL where promised.

### 14.2 Setup-video preparation

Add optional language-specific video settings with a hidden link when unset; no embed or broken placeholder. Create `docs/setup/setup-video-script.md` with Mac/Windows install sequences, owner setup, and member join using exact current labels. Check quoted labels against English catalogs and fit setup screens at 1280x720.

Mask tokens after paste, keep generated passwords under Advanced, and never display project secret keys. Include a recording checklist that protects passwords, backup recovery sheets, and dashboard tokens. Recording and publishing remain later developer work; written docs stand alone.

### 14.3 Repository and distribution review

Create concise README build/setup paths, contribution instructions, private security-reporting guidance, support boundaries, license/notices, dependency inventory, supported-version policy, and release/recovery procedures. Do not invent a contact account or domain; obtain the developer-controlled contact details before publication.

Inspect all reachable local history, not only the working tree, plus release binaries/archives, logs, screenshots, generated fixtures, and docs for credentials, personal/customer data, machine-local paths, retired identifiers, and prohibited development provenance. Use narrow explicit exceptions for necessary supported-product protocol names and required legal notices.

Review redistribution rights/notices for fonts, icons, database binaries, native runtime libraries, and JavaScript/Rust dependencies. Review dependency vulnerabilities and document disposition. Validate license coverage of copied/adapted assets independently of adding a root MIT license.

### 14.4 Independent clean-environment rehearsal

Clone into a clean environment and follow docs using only published prerequisites. Run the full default gate uncached with hosted credentials absent and outbound calls restricted after dependency acquisition. Verify required toolchains/download sources are documented; Docker images, compiler/system packages, browser test binaries, and source archives must be provisioned explicitly rather than silently assumed.

Audit the [engineering standards](../../architecture/STANDARDS.md) against every shipped workspace and runtime. Verify the Turborepo/Bun/Vite/Vitest baseline, dependency/utility inventory, SOLID/pure-function review evidence, complete source classification, and unit-only per-file 100% pure coverage. Re-run coverage negative controls and inspect exclusions, ignored branches, test assertions, and native measurement gaps. Confirm CI and local gates use the same implementations. R36-R38 cannot pass through documentation alone or cached stateful checks.

Run local policy/invariant tests, mutation smoke, security e2e, two-adapter feature coverage, crash stress, backup round trips, replacement-machine recovery, large-data performance, and supported browser/native scenarios. Compare contract inventories against actual schema/routes/features/tests so missing coverage cannot disappear unnoticed.

### 14.5 Hosted and release-candidate acceptance

The developer deferred both ten-day keep-alive observations on 2026-10-16 to
preserve hosted capacity during migration. Run them here only after migration
implementation is complete, using fresh isolated projects and the implemented
cadence. The interrupted 00.5 run supplies no elapsed outcome; do not reuse its
deleted project or count its preflight as completed observation evidence.

Re-run actual owner setup, web/desktop invitations, personal secret isolation, private channels, optional integrations, pause/resume, and the keep-alive observations. Run authorized live provider checks and record the models/capabilities tested. A successful fixture replay does not replace these checks.

Verify the real release workflow and final artifacts after publication is directed. Review update paths from a prior test version, compatibility fallbacks, signed updater verification, platform installation, and required Spanish/device evidence. Treat unavailable checks as blockers, not implicit waivers.

### 14.6 Final decision packet

Produce a concise readiness record with requirement-to-code/test links, actual commands/results, platform/browser/provider matrix, remaining defects, known limitations, and the exact source revision/artifact hashes. Review the complete diff and release materials for security, regressions, privacy, and accuracy.

Separate implementation complete, source safe to publish, and production release approved as defined in the execution guide. All required checks must pass or receive an explicit product-scope decision. The developer controls public publication and stable-release approval. Do not create a remote, push, or publish merely because this document exists.

## Gate

Every mandatory acceptance row, including R36-R38, has reviewed evidence. The shared engineering standards are satisfied across all shipped code. No required test is skipped or stub-only, no unresolved release-blocking defect remains, and no unsupported platform/security/data-recovery claim appears in the docs. Hand over the concrete reviewable repository and release artifacts for the final developer action.
