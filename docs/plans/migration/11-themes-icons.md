# Phase 11: Personal themes, icon sets, and fonts

Status: Planned. Requires phases 05-06 and 08.

Decisions: L10, L18, L25, L28, L34, L46. Evidence: R16, R21, R23, R29-R30, R32.

## Outcome

Users can create, edit, exchange, and generate personal visual assets without a public publishing system or a network dependency in local mode.

## Incremental slices

### 11.1 Personal theme and icon-set editing

Implement ownership, CRUD, selection, bundled defaults, preview, and validation. Preserve the shared modal/mutation conventions. Personal assets use personal ownership checks, not an invented budget dependency.

Test selection changes across views, missing/deleted assets, malformed data, duplicate names where applicable, version conflicts, and group/account switches. Verify theme changes do not make dialogs, charts, or focus states inaccessible.

### 11.2 Versioned file exchange

Define JSON/zip schemas, compatibility versions, manifest fields, image formats, and safe filename rules. Validate untrusted archives for traversal, symlinks where relevant, expansion limits, duplicate entries, scripts, HTML, and unsupported content. Do not import arbitrary markup into the app.

Apply the L44 encryption contract to asset downloads. A shared theme/icon file uses the versioned format inside an encrypted container; the sender provides its passphrase separately. Import decrypts before validation. Document that an asset exchange file is not a complete backup, and never include unrelated personal data or provider credentials.

### 11.3 Generation and image normalization

Integrate theme-color and icon-metadata structured generation. Image generation uses supported capabilities and durable jobs. Validate actual response formats and normalize to PNG with documented size, dimensions, and transparency rules. Downscaling or background processing intentionally changes bytes; test semantic output and expected transforms rather than impossible byte equality.

Store a validated pending image, then confirm it when saving; do not trust the client to replace it with arbitrary bytes. Define where normalization is trusted and revalidate final uploads. No vector tracing pipeline. Cleanup abandoned generation objects safely without deleting backup-pinned assets.

### 11.4 Fonts and global script coverage

Implement the full supported web font catalog through a verified access method, including any required credential/rate-limit constraints. Bundle a curated offline set and fallback scripts on desktop, with preserved distribution notices.

Themes referencing an unavailable local font fall back predictably and show a notice. Test Arabic, Hebrew, Cyrillic, Greek, Devanagari, Thai, and CJK glyph coverage offline, plus RTL layouts and longer translations. Do not download fonts on first local launch.

## Gate

Personal authorization, file import/export round trips, malformed archive cases, generated-image normalization, disabled capabilities, font offline tests, backup inclusion, and documentation pass. Privacy/security reporting uses no user-created assets without explicit consent.
