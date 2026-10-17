# Phase 12: Notifications, settings, and account lifecycle

Status: Planned. Requires phases 04, 06, 07, and 10.

Decisions: L13-L14, L33-L34, L39, L46-L47. Evidence: R12, R16, R20, R32, R34.

## Outcome

Complete user communication, maintenance, and destructive lifecycle operations with the same authorization and recovery standards as ordinary budgeting.

## Incremental slices

### 12.1 Notifications and preferences

Implement in-app notifications, budget invitations, bill-due digests, receipt price-watch behavior, and annual receipt recap. Translate in the recipient's saved language. Define timezone/scheduling rules, deduplication, read state, and stale-notification cleanup.

Test a deleted/revoked budget between job scheduling and delivery. Do not emit new notifications containing unavailable or unauthorized data. Keep user preferences personal and bootstrap-hydrated.

### 12.2 Web push and optional email

Implement opt-in web push with protected VAPID keys, subscription lifecycle, revocation, invalid endpoint cleanup, and minimized lock-screen disclosure. Desktop uses OS notification capabilities with clear permission states.

Email remains optional. Detect configured SMTP/Resend capability honestly and expose email-only flows only when configured. Without email, copy invitations, owner-assisted reset, in-app status, and push still work. Test provider failures, duplicate job delivery, unsubscribing, and Spanish rendering with local stubs; perform available live acceptance separately.

### 12.3 Retained settings and local diagnostics

Complete provider, banking, language, backup, email status, group, and update settings. About shows version, license, source location, and precise data-location/privacy descriptions. A local error log must redact credentials, invitations, sensitive financial content, and management responses.

Report Error opens a user-reviewed issue draft with minimal redacted diagnostics; never automatically transmit raw financial data or secrets to a public tracker. No remote error collection is introduced implicitly.

### 12.4 Account and data deletion

Implement local Erase all data and online account deletion with explicit scope and confirmation. Preserve or explicitly resolve last-owner/group-administration cases. Queue every relevant storage asset, including recipe photos and generated icons, with backup/download retention honored.

Group-project deletion is a separate authorized owner action requiring typed group name and a backup opportunity. It must be the sole project-delete action in production feature code. Disconnecting a computer and uninstalling never call it.

### 12.5 Maintenance jobs

Implement bounded receipt maintenance, staging cleanup, orphan-file reconciliation, storage-deletion work, notification cleanup, and retained annual tasks using the already-proven runner. Pause/resume and missed-local-schedule behavior must be explicit. Avoid unbounded table scans or jobs that repeatedly exceed runtime limits.

Retained UI follow-up from 01.4: T0545 requires scoped notification navigation and unsubscribe behavior after session disposal; T0634 retains entity-list surface and separator checks. Use shared navigation, localization and theme boundaries rather than reintroducing global request emitters.

## Gate

Translated notification tests, current-access checks, email-disabled flows, secret redaction, owner/account deletion races, storage lifecycle, and local erase/uninstall distinctions pass. Run end-to-end user-facing scenarios with synthetic data and verify docs match exact labels.
