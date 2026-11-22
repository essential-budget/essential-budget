# Member reset Auth transaction boundary

Status: the released Auth source and a digest-bound local Auth runtime have been
inspected and exercised. This is a prerequisite for Phase 07.1, not a deployed
member-reset implementation. Managed validation remains explicitly deferred.
The [member recovery contract](instance-member-recovery.md) owns product authority.

## Recorded concurrency follow-up

D1906-D1909 remain open under the developer-requested
[return checkpoint](../plans/migration/evidence/07.1-instance-member-reset-concurrency.md).
Actual stable-runtime controls reproduce a late working session, a delayed self-update overwriting
reset, credential re-encryption restoring the old password, and a refresh/reset deadlock with reset
rollback. These results supersede any inference of concurrent safety from the sequential checks below.

The pinned v2.198.0-rc.42 now passes the
[full-schema local concurrency matrix](../plans/migration/evidence/07.1-instance-member-reset-product-races.md)
for delayed sign-in, both self-update orders, conditional credential maintenance and both refusal orders
with auditing on and off. The application fence uses credential/session statement observations, not
audit rows. Refresh still records a deadlock and reset rollback; explicit original refusal fences
late writes afterward. That control does not claim the deadlock disappeared.

The [protected handler](../plans/migration/evidence/07.1-instance-member-reset-handler.md) checks this
exact version before reservation, sends Auth once and derives completion only from the SQL original.
Service-only finalization continues after client cancellation; recovery stays read-only. Supported
managed-runtime validation and operational settlement of interrupted processes remain pending.
No failing control is counted as a safety pass and no existing product requirement is dropped.

## Bound source and runtime

Inspected 2026-11-15: Supabase Auth release `v2.197.0`, source revision
`4eee58f296d9698a1c2c0ae14d7a0b379c7622d3`. The local ARM64 runtime reports that
version and uses image digest
`sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b`.
The image and source are separately bound; a matching version is not a reproducible
build attestation or evidence of the version in a managed project.

The documented [administrative update API](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid)
requires server authority. It does not expose an application membership check,
expected credential version, or application request receipt. A preflight SQL check
followed by this API alone cannot provide the required atomic reset authorization.

In the bound [administrative handler](https://github.com/supabase/auth/blob/4eee58f296d9698a1c2c0ae14d7a0b379c7622d3/internal/api/admin.go),
password preparation occurs before the transaction. The transaction stores the
password, then updates protected application metadata. The
[password model](https://github.com/supabase/auth/blob/4eee58f296d9698a1c2c0ae14d7a0b379c7622d3/internal/models/user.go)
clears pending confirmation/recovery/change tokens and calls session logout in
that transaction. Administrative updates pass no retained session; a
[self update](https://github.com/supabase/auth/blob/4eee58f296d9698a1c2c0ae14d7a0b379c7622d3/internal/api/user.go)
passes the current session and rejects ordinary users setting protected metadata.
[Logout](https://github.com/supabase/auth/blob/4eee58f296d9698a1c2c0ae14d7a0b379c7622d3/internal/models/sessions.go)
deletes session rows, either all or all except the current session.

The bound [password-grant handler](https://github.com/supabase/auth/blob/4eee58f296d9698a1c2c0ae14d7a0b379c7622d3/internal/api/token.go)
verifies the password before its session transaction. The
[token service](https://github.com/supabase/auth/blob/4eee58f296d9698a1c2c0ae14d7a0b379c7622d3/internal/tokens/service.go)
then creates the session and token. Controlled runtime races must establish the consequences of that
boundary before the final reset fence relies on session retirement. This source observation alone
is not a reproduced runtime failure or proof of a safe concurrent reset.

Deleted sessions do not make already issued JWTs cryptographically expire.
Application access must continue checking live session identity at every protected
boundary, as required by the [session guidance](https://supabase.com/docs/guides/auth/sessions)
and [identity contract](identity-bootstrap.md#one-session-response). These observations
do not prove revocation of already delivered data, existing signed downloads, or
every possible sign-in/update race.

## Repeatable local proof

Run `bun run probe:auth-reset` after making the digest-pinned Auth image and the
existing PostgreSQL fixture image available locally. The task uses `--pull=never`,
has no hosted credential lookup and is uncached. It creates its own synthetic
database, Auth service and dedicated Docker network, exposes only Auth on loopback,
and refuses redirects and environment HTTP proxies. The PostgreSQL data is tmpfs.
All destructive cleanup checks exact container ID, run label, image, network,
mounts and port policy before removal. It accepts no existing database or resource.
The runner currently requires the local Unix Docker socket.

The fixture is [auth-reset.py](../../packages/feasibility/probes/auth-reset.py).
Its 17 checks cover real account creation and sign-in, self-update session
preservation, protected-metadata refusal, administrative session deletion,
old refresh/password refusal, replacement sign-in, transaction rollback,
original-attempt consumption, replay rejection, later self-change protection and
verified resource cleanup. Safe results are written under
`.local/instance-member-reset-auth-runtime/`; passwords, tokens, hashes, request
bodies and raw runtime logs are not written by this runner.

The prototype uses a deferred constraint trigger to inspect final protected
metadata after the password update. A rejected marker rolls back both the password
and session deletion. An accepted marker consumes the private original and removes
the marker in the same transaction. Replaying that original fails; an original
whose captured credential changed also fails. This establishes the transaction seam
with actual local Auth, not full product authorization or managed compatibility.

## Private credential lifecycle generations

Hosted migration `0195` adds `eb_private.instance_credential_generations`, containing only an Auth
UUID and a positive safe-integer generation. Creation, deletion and changes to the stored credential
bytes advance the generation transactionally. Same-value writes and unrelated metadata, membership
or session changes do not. Re-encryption advances it conservatively. No credential bytes, password
hash, capability, role or reset permission are copied into this table.

The row survives identity deletion without a foreign key so an eventual recreation of that UUID
cannot reuse an earlier generation. Existing personal revision history independently blocks direct
UUID recreation; the dedicated test preserves that rejection before explicitly preparing a synthetic
projection for the successful recreation control. This does not add a product recreation workflow.

Auth INSERT, password UPDATE and DELETE acquire the existing identity serialization lock in a
BEFORE statement trigger, before tuple locks. Row observers advance the generation in the same
transaction as the Auth change. Failure, rollback or safe-integer overflow leaves both unchanged.
The initial migration holds a table lock while seeding existing identities and installing observers.
Clients and service-role SQL callers have no direct table or observer execution privilege. Local
database migrations do not install this hosted-only state; portable backup content remains unchanged.

This counter provides one future reset-fence input. It neither authorizes a reset nor consumes a grant,
retires sessions, revokes a JWT or implements the final deferred Auth fence. The protected protocol
below remains required. Populated production upgrades still require the verified-backup workflow;
an isolated migration-body test does not satisfy that requirement or managed-runtime acceptance.

Hosted migration `0196` implements [protected grant issuance and retirement](instance-member-recovery.md#protected-grant-issuance).
It binds digest-only originals to current administrator/member identity, versions and credential
generations, permanently retires changed authority, and returns historical receipts without renewing
grants. Credential retirement is deferred and uses the final generation. The future Auth fence must
consume its matching original atomically before retiring other grants; these observers do not yet
authorize or execute any password change.

## Required production protocol

1. A current administrator explicitly issues an expiring temporary recovery
   credential for a current active ordinary instance member. Self and administrator
   targets use the separate recovery path. Capture the exact target ID, canonical
   email, user/membership versions and current credential generation atomically.
   A budget owner has no implicit authority. New issuance supersedes older grants.
2. Treat the temporary credential as a single-use recovery capability, not a new
   ordinary Auth password. Its portable contract fixes the lifetime at 30 minutes from server issuance.
   It permits the named member to choose a replacement password through the protected
   reset endpoint, grants no session or financial access, and is stored only as a
   digest. The chosen password and raw capability remain transient. Copy delivery
   works without email; expiry is checked at final commit as well as admission.
3. Reserve exactly one attempt for the original grant and request. No public caller
   supplies actor identity, authorization, credential generation, expiry or Auth
   metadata. A new attempt is never silently created after an uncertain response.
   Original-result recovery only reads the durable original; it never calls Auth
   again. Explicitly replacing a grant fences its old attempt before new dispatch.
4. Extend the existing identity statement lock to credential changes. Before any
   credential row mutation, acquire the shared serialization boundary used by
   membership and lifecycle changes. At the deferred commit boundary, recheck the
   current issuer identity/administration, target identity/ordinary membership,
   versions, active lifecycle, unexpired grant, original attempt and credential
   generation. Commit the receipt and consumption in the same transaction as the
   password and session changes. Failure rolls back all of them. Bind markers to
   exactly one password mutation in that transaction; reject metadata-only, duplicate,
   malformed and terminal markers. Remove the marker before commit.
5. A normal subsequent password change or credential re-encryption invalidates
   earlier pending reset intent. A consumed, superseded, expired or revoked attempt
   cannot become current again, even after a timeout, lost reply, lease expiry or
   worker restart. Neither API success alone nor a historical receipt establishes
   current sign-in or membership. Require fresh sign-in/bootstrap after completion.

Credential generations, grant issuance/retirement and private one-attempt reservation are implemented.
The reservation helpers remain ungranted until protected orchestration and the final credential-commit
fence exist. Complete runtime-race requirements remain pending. The prototype stores a
synthetic credential snapshot only to test the seam; production must use private
generation/fencing state and must not copy password hashes into reset receipts or
backups. Reuse the existing protected server transport, shared mutation/recovery
owners, lookup boundary and typed English/Spanish UI. Admission remains incapable
of updating an existing password.

Before mounting controls, cover actual SQL actor/target revocation, expiry during
dispatch, simultaneous grants, delayed old Auth writes, arbitrary caller metadata,
rollback and lost replies through the real handler. Test concurrent self updates,
sign-in, refresh and credential re-encryption explicitly; do not infer their safety
from sequential checks. The integration depends on Auth transaction internals that
can change, so bound runtime compatibility and managed acceptance remain release
gates. Keep management-authority owner recovery independent of email, the original
browser session and the original computer.
