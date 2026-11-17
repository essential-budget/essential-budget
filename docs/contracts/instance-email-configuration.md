# Guided optional email configuration

Status: portable contracts, protected SQL/handlers, authenticated transport/public journal, scoped
administrator ownership and retained bilingual controls are implemented locally. The
[controls evidence](../plans/migration/evidence/07.1-instance-email-configuration-controls.md) records
current verification. Managed delivery and deployment remain outside this local evidence.

## Existing provider behavior

`email-provider-configuration.ts` shares the existing SMTP/Resend rules between portable validation
and the protected server policy. SMTP retains its canonical DNS host, encrypted TLS/STARTTLS choice,
supported port exclusions, exact username/password and bounded timeout. Resend retains its fixed
provider and key format. The server wrapper still maps invalid deployment configuration to a sanitized
capability refusal. Existing provider transports retain their destination, certificate, DNS, redirect,
response and uncertainty checks. No provider request is made by these pure helpers.

Public provider settings contain the provider, sender, timeout and, for SMTP, host/port/security.
They omit API key, SMTP username, password, credential hash and Vault identity. Full configuration is
transient protected input. Parsing failures expose a stable error without credential-bearing schema
diagnostics. Explicit projections construct public values rather than deleting a few secret fields
from an otherwise arbitrary object. Parsed values and public intent are detached from caller input;
configuration and provider objects are frozen.

## Reviewed administration settings

A configuration includes a connection UUID, displayed group name, canonical HTTPS application origin
and provider configuration. The group name is bounded and excludes control/direction characters.
The origin excludes credentials, paths, query strings and fragments, and must equal its canonical
origin. The shared connection-origin validator also retains existing loopback behavior for ordinary
connection links; email configuration separately requires HTTPS.

These are explicit instance-administrator settings, not fields on an invitation-send request. The
server derives the actual project reference and publishable key from its trusted runtime. Guided
controls can prefill the current connection/name/application origin for review without asking an
administrator to construct deployment JSON. Saving message context does not grant membership,
budget access or permission to use another project's credentials. The protected implementation must
recheck a live identity, session, current instance and administrator role in the mutation transaction.
Budget ownership alone never permits email configuration.

`instance-email.configure` takes a request UUID, expected version and transient full configuration.
`instance-email.disable` takes only request UUID and expected version. The caller cannot supply
actor, instance authority, resulting version, Vault identity or completion time. Expected versions
are safe nonnegative integers, with zero representing no saved instance override.

## Public state and original recovery

`instanceEmailConfigurationIntent` preserves the original command, request UUID, expected version
and public reviewed settings. It contains no raw credentials or credential digest. A browser can
save this exact public intent before sending transient credential material. The journal rejects
private-field-expanded or conflicting records and scopes originals to the current project, instance
and actor. Separate immutable intent/receipt keys preserve observations across older views. Strict
public parsers freeze detached nested settings and reject private response fields. A reload can inspect original results without retaining or reconstructing secrets.

A committed receipt binds command, request, actor, instance, expected version, resulting version,
public settings and commit time. Configure has public settings; disable has null settings. Every new
committed command increments the version exactly once, including an explicit repeated disable.
Safe difference checks enforce that relationship without overflowing arithmetic. Receipt correlation
requires exact normalized intent and public settings. Malformed, foreign or credential-bearing replies
cannot confirm an original. A matching receipt is historical evidence, not current configuration.

Current status is separate. Version zero has no update timestamp and distinguishes no configuration
from protected deployment configuration. A saved instance override has a positive version and update
time; its settings may be null after explicit disable. This retained version makes disable different
from deleting a row and silently reactivating deployment fallback. A later configuration or disable
must never be undone by replaying an old receipt.

Original-result recovery must read the saved request, never automatically resend missing secrets or
substitute new credentials into an uncertain original. An absent original means no committed receipt
was observed, not proof that earlier in-flight work can no longer commit. Re-entering lost credentials
requires a fresh explicit decision against the current reviewed version. The protected transaction
must serialize that choice against late originals and reject conflicting intent under the same ID.
A server-private input fingerprint can bind credential material without exposing it to public state.

## Protected storage and runtime continuation

Migration `0202` implements separate instance-admin bindings using the existing Vault and logging
readiness contract in [File and secret boundaries](files-and-secrets.md). Service-only set/use calls
recheck actual readiness; the protected handler preflights before sending credentials. Configuration
writes serialize current authority, live session, expected version and exact original intent in one
transaction. A deferred Vault reference validates the final replacement/disable; instance settings
survive the configuring administrator's removal. Strict public status/original reads expose no
credentials or fingerprint. The provider-use reader additionally requires the original current
invitation dispatch reservation and grants no new send permit.

Initial Vault creation receives only a nonsecret placeholder before protected update. Public metadata,
private fingerprints and receipts stay separate; no raw secret enters ordinary receipts, audit,
notices, logs, browser storage or application backups. The complete portable inventory explicitly
excludes settings and configuration receipts. Supabase Vault documents encrypted storage and a
separately permissioned decrypted view; that view is not a browser API. The disposable fixture checks
calls and invariants, with actual managed encryption outside this increment's evidence. See
[Vault](https://supabase.com/docs/guides/database/vault).

The existing protected `EB_INVITATION_EMAIL` deployment setting remains an initial configuration
source. Its runtime availability does not provide application version-conflict or original-recovery
guarantees. The invitation handler reads saved settings after the original reservation. A positive-version
override, including explicit disable, wins over deployment settings. Only version zero can fall back.
Service environment alone starts both handlers without requiring manual email JSON. Configuration writes do not send a
test message. Each actual email still needs the current invitation reservation and bounded provider
path described in [Optional invitation email](instance-invitation-email.md).

Supabase Auth SMTP is a separate project-management setting. Its documented example changes several
Auth options, which this feature must not copy or mutate implicitly. Invitations use the existing
application delivery path; optional Auth mail, magic links and later digests retain their own
implementation/acceptance scope. See
[Auth SMTP configuration](https://supabase.com/docs/guides/auth/auth-smtp).

The disposable SQL controls verify transaction authorization, current-role/session loss, concurrent
administrators, version overflow rollback, identical and conflicting requests, safe logging refusal,
rotation/disable, original receipt recovery and public projections. Handler composition additionally
verifies saved-provider selection, service-only setup, explicit disable, lost write responses and
role loss before protected consumption. Configuration input/protected replies allow bounded 32 KiB
for valid Unicode credential maxima; public replies remain credential-free. Owned decoded buffers
are cleared after parsing, without claiming secure erasure of immutable JavaScript strings.
The authenticated transport captures selected connection/user/session ownership, detaches transient
input before credential acquisition, and validates no-store responses at the selected endpoint. Writes
are bounded at 32 KiB and public replies at 16 KiB. Interrupted dispatched writes remain unknown;
status and original reads never dispatch replacements. The public journal preserves an original
after a failed receipt save. Scoped ownership persists intent before dispatch and requires a fresh
UUID and current reviewed version for every new credential decision, because public intent cannot
prove credential equality. Known IDs permit original reads only. The view retains its highest observed
version and rejects stale current replies, while older historical receipts preserve newer settings.
Failed receipt persistence can be retried locally without dispatch. Current-read failures clear stale
settings. Configuration shares the selected administrator lifetime, stays lazy at bootstrap, and
retires with role/session loss, sign-out or group changes. Closing retains only public recovery.
The retained English/Spanish settings dialog lazily recovers public history and current status.
It requires a fresh reviewed version for configure/disable, leaves replacement credentials blank,
uses exact provider validation and clears private fields after a settled attempt or close. Public
current settings, historical saves, current-read errors, unknown/absent originals and storage repair
remain distinct. The shared semantic form uses existing mutation/modal cleanup and native Ionic
validation. Independent invitation refresh preserves the staged settings form; role/session loss
still retires shared administration. D1989's earlier email reopen candidate remains unconfirmed and
documented. Copied invitations and no-email member recovery remain independently available.
