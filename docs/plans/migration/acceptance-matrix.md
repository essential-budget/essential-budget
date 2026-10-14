# Acceptance and evidence matrix

Status values: Planned, In progress, Passed, Blocked, or Explicitly deferred by developer. Every row starts Planned. A mandatory release row cannot become Passed through a mock, skipped test, unavailable device, or merely the presence of a file. Record actual evidence and the tested revision when it exists.

## Product acceptance

| ID  | Observable acceptance                                                                                                                                                                                      | Primary plan   | Status  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- |
| R1  | A new online owner completes the guided five-step setup; real hosted runs validate permissions, deployment, and security headers against stub contracts.                                                   | 00, 07, 14     | Planned |
| R2  | Every supported packaged desktop target starts offline, reaches onboarding, configures recovery, saves a budget, and retains it after relaunch.                                                            | 03, 13         | Planned |
| R3  | All application tables have the correct policies/grants; unauthenticated and nonmember callers cannot access protected data; each resource's full role matrix passes.                                      | 02             | Planned |
| R4  | Every mutation enforces authorization atomically, including revocation races and direct-call attempts to bypass RPC invariants.                                                                            | 02, 04         | Planned |
| R5  | Money columns and schemas use safe integer minor units; shared conversion boundaries and currency-specific fixtures pass.                                                                                  | 01, 02, 09     | Planned |
| R6  | Two-session stale edits produce typed conflicts with current data, never silent overwrites.                                                                                                                | 04             | Planned |
| R7  | Every retained event type updates another authorized session within the normal three-second delivery target; missed events converge within a documented recovery bound.                                    | 04             | Planned |
| R8  | Forged/private/public topic access, removed membership, token expiry, and payload-field checks enforce the realtime policy on local and hosted systems.                                                    | 02, 04, 07     | Planned |
| R9  | Own writes apply once despite early, late, duplicate, or reordered events and responses.                                                                                                                   | 04             | Planned |
| R10 | Provider-by-feature contract fixtures and authorized live checks cover all supported structured-data and image capabilities.                                                                               | 08             | Planned |
| R11 | Invalid, refused, truncated, or schema-incompatible provider output yields a typed error and no persisted result.                                                                                          | 08             | Planned |
| R12 | Keys are absent from browser responses/storage, event payloads, databases, logs, and backups; personal secret access and local fallback protections pass.                                                  | 03, 08         | Planned |
| R13 | Shared-budget actions use only the acting person's provider key; an owner key never supplies missing member credentials.                                                                                   | 08             | Planned |
| R14 | CSV/OFX/QFX import handles at least three formats per type, mapping, duplicate re-imports, legitimate identical transactions, and currency rejection.                                                      | 09             | Planned |
| R15 | SimpleFIN claim/link/sync, schedules, limits, error handling, secret isolation, matching, and Resolve pass fixtures and available live verification.                                                       | 09             | Planned |
| R16 | Every retained feature has behavioral coverage on each applicable adapter, documented test disposition, and no silent loss of capabilities.                                                                | 01, 06-12      | Planned |
| R17 | All retained features are available without commercial gates or usage-credit state.                                                                                                                        | 01, 06-12, 14  | Planned |
| R18 | Skipping the optional sample leaves zero budgets; selecting it creates one localized sample after local recovery setup.                                                                                    | 06             | Planned |
| R19 | Reviewed repository-wide checks find no retired branding, obsolete product machinery, private identifiers, or development provenance; necessary third-party identifiers have narrow documented exceptions. | 01, 14         | Planned |
| R20 | Architecture, platform/security/realtime contracts, provider/bank setup, platform setup, and every retained feature are documented and exercised.                                                          | All, 14        | Planned |
| R21 | Every AI entry point uses the shared disabled-state UI, shows the actual reason, opens settings, and re-enables without reload.                                                                            | 08, 10, 11     | Planned |
| R22 | Random database/app termination cannot lose acknowledged writes or leave partial transactions; run the specified 100-cycle stress tests.                                                                   | 03, 04         | Planned |
| R23 | Physical restore points and portable round trips reproduce logical data and image bytes, with explicit identity mapping, immutable images, and table coverage.                                             | 05             | Planned |
| R24 | Backups start automatically after mandatory key setup, follow retention/catch-up, handle failure visibly, and preserve the last complete hosted generation.                                                | 05             | Planned |
| R25 | Upgrades of existing data require a fresh verified backup; failure leaves data intact; test every released schema and seeded pre-release compatibility fixtures.                                           | 05, 13         | Planned |
| R26 | Default build/unit/integration/e2e gates require no hosted account or provider credentials and cannot quietly call live services.                                                                          | 00, 01, 14     | Planned |
| R27 | Both targets use the same backup UI and shared behavior scenarios, exercised through supported browser and native test transports.                                                                         | 05, 13         | Planned |
| R28 | All supported currency codes round-trip safely; JPY, USD/EUR, KWD/BHD, comma decimals, locale display, and money-related prompts are verified.                                                             | 01, 06, 08, 09 | Planned |
| R29 | Icons normalize to validated PNGs with explicit size/transparency behavior; no vector tracing; byte equality applies only when no transform is required.                                                   | 08, 11         | Planned |
| R30 | Web catalog fonts work and every bundled desktop/fallback font renders offline; unavailable theme fonts have a clear notice.                                                                               | 11             | Planned |
| R31 | Complete recovery sets remain encrypted, interoperate with age, and restore on a replacement machine with only the set and independently retrieved passphrase.                                             | 05             | Planned |
| R32 | Complete en/es keys, variables/plurals, live language switch, pseudo-locales, RTL, translated server text, offline glyphs, search, and prompts pass.                                                       | 01, 06-12, 14  | Planned |
| R33 | Single-use invites work on web and installed desktop, with pasted/deep links, expired-link errors, correct group display, and tested member removal.                                                       | 07             | Planned |
| R34 | Default uninstall preserves local data/backups and never deletes a hosted project; explicit group deletion requires the documented confirmation.                                                           | 07, 12, 13     | Planned |
| R35 | N/N, N/N-1, and N-1/N client/schema/function combinations work within the declared support window; waiting/fallback screens and owner upgrades are tested.                                                 | 07, 13         | Planned |

## Contracts required before dependent implementation

| ID  | Artifact under docs/contracts | Required content                                                                                                             | Owner  |
| --- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| G1  | schema-inventory.md           | Effective retained schema, constraints, triggers, ownership, dependencies, platform split, exclusions, and invariant matrix. | 01, 02 |
| G2  | data-boundary.md              | API fields, nullability, safe numbers, dates, timestamps, defaults, errors, and mapper fixtures.                             | 01, 02 |
| G3  | ai-features.md                | Feature inputs, prompt semantics, output schemas, capability needs, and expected invalid-output behavior.                    | 01, 08 |
| G4  | provider-wire-formats.md      | Dated official request/response contracts, schema subset, limits, capabilities, refusal and truncation handling.             | 00, 08 |
| G5  | simplefin.md                  | Token claim, access URL restrictions, protocol/version, account identity, windows, limits, and errors.                       | 00, 09 |
| G6  | bank-imports.md               | CSV/OFX/QFX field definitions, sanitized fixtures, decimal parsing, stable identity, and duplicates.                         | 01, 09 |
| G7  | change-events.md              | All retained entities, scopes, payloads, invalidation effects, tombstones/revisions, and affected views.                     | 01, 04 |

Do not commit raw private schemas, database contents, credentials, or reference-repository paths. Build a normalized public contract describing only the new product. Coverage inventories must enumerate individual features/tables/functions; placeholders are not complete evidence.

## Research and measurement ownership

| ID  | Required proof                                                                                                                                 | Owner          | Status  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- |
| X1  | Native database builds, dependencies, locales/paths, installs, supervisor, updates, keychain handover, and supported OS/CPU measurements.      | 00, 03, 13     | Planned |
| X2  | Common hosted/local PostgreSQL major, extensions, UUID behavior, generated types, and upgrade constraints.                                     | 00, 02         | Planned |
| X3  | Private Broadcast authorization, replay, revocation, loss recovery, limits, and hosted public-channel rejection.                               | 00, 04         | Planned |
| X4  | Actual Edge CPU/memory/time budgets with image encoding and backup chunk encryption; direct RPC latency on large data.                         | 00, 04, 05, 08 | Planned |
| X5  | Vault ownership and execute grants locally and hosted; no personal key cross-use.                                                              | 02, 08         | Planned |
| X6  | Owner setup and developer deployment path against actual services, not only local substitutes.                                                 | 00, 07         | Planned |
| X7  | Personal receipt-report classification with no pooled-data dependencies.                                                                       | 01, 10         | Planned |
| X8  | Native plugin/API capabilities, permissions, keychain availability, HTTP, notifications, dialogs, and updater behavior.                        | 00, 03, 13     | Planned |
| X9  | Storage policies, immutable names, signatures/MIME, limits, signed URL lifetime, and garbage collection.                                       | 02, 05, 10, 11 | Planned |
| X10 | Ten-year backup/restore time and streamed large downloads on actual iPhone, iPad, and Android.                                                 | 00, 05         | Planned |
| X11 | Streaming encryption, independent CLI recovery, passphrase memory cost, key/identity lifecycle, and fresh-machine recovery.                    | 00, 05         | Planned |
| X12 | Language search configurations, trigram fallback, reindex jobs, and upgrade-safe stored types.                                                 | 02, 06         | Planned |
| X13 | Browser-specific loopback permission/CORS behavior and honest disabled states; native Ollama transport.                                        | 00, 08         | Planned |
| X14 | Current key formats, JWT/function authentication, signup disabled, admin invitation and reset contracts.                                       | 00, 02, 07     | Planned |
| X15 | Scoped Management API endpoints/permissions, idempotent deployment, token usability, deep links, version routing, and keep-alive observations. | 00, 07, 13     | Planned |

## Evidence rules

Each completed row links actual test/measurement evidence, identifies the applicable platform and versions, and states any unsupported cases. Device gaps and paid-service checks remain pending until run or explicitly excluded by a developer decision. Do not claim current service limits from old research without rechecking them.

For each L1-L48 decision, the phase that owns its implementation must record where it is enforced and which R/G/X evidence demonstrates it. The final release review performs both directions: every requirement has implementation/evidence, and every shipped feature belongs to an approved requirement.
