# Identity, ownership and bootstrap

The [member reset contract](instance-member-recovery.md) now covers protected grant issuance,
private attempts, atomic credential/session fencing, a version-gated handler, durable original recovery
and selected-connection/account browser composition. Translated mounted controls now implement
administrator issuance and member original recovery, with local verification complete. D1906-D1909 retain
original stable-runtime findings and supported-deployment follow-up; they do not erase the later
[full-schema candidate controls](../plans/migration/evidence/07.1-instance-member-reset-product-races.md).
A historical outcome never establishes current access or permission to repeat a reset.

## Bound member reset Auth prerequisite in 07.1

The [Auth transaction contract](instance-member-reset-auth.md) binds the tested source/runtime,
authority, expiry, generations, credential/session changes and original-only recovery. The handler
refuses unsupported Auth versions before reserving an attempt. Actual local candidate concurrency
controls establish transaction behavior; a health version string does not attest a managed deployment.
Managed validation and operational settlement for interrupted attempts remain pending. Browser
composition and UI implementation continue under these explicit runtime limits.

## Scoped member recovery selection in 07.1

Authenticated DataAdapter lookup and `createInstanceMemberLookupSession` now bind selection to one
account/instance lifetime and normalized address. Captured ports, explicit reads, immutable snapshots,
replacement/retirement and epoch-fenced callbacks suppress stale private selections. Missing/ambiguous
matches stay distinct from denied and retryable failures. Protected credential changes and reset
authorization follow the current member reset contract. See the [platform contract](instance-member-recovery.md#authenticated-platform-and-scoped-selection)
and [executed evidence](../plans/migration/evidence/07.1-instance-member-lookup-platform.md).

## Member recovery target selection in 07.1

A strict administrator-only lookup now returns one current instance member by canonical email, or a
missing/ambiguous result without a guessed identity. It exposes no credentials or nonmember account
and grants no reset permit. Current role, active status and safe user/membership versions are display
evidence only. Hosted schema 0194 owns lookup authority and a coherent statement snapshot; later
migrations add the separate protected reset protocol. See the
[member recovery contract](instance-member-recovery.md) and
[executed evidence](../plans/migration/evidence/07.1-instance-member-lookup.md).

## Fresh browser admission handoff in 07.1

The selected browser project now owns a lazy admission coordinator for the current Auth user/session.
Signed-out creation and authenticated existing-account joins use separate durable namespaces. Auth,
selection or session replacement retires the old transient owner, while durable originals survive.
Sign-out retires admission immediately before waiting for remote logout.

Before each new bootstrap owner's initial read, composition captures saved receipts for the current
actor from anonymous creation and that user's existing-account journals. Only that owner's actual ready
context can clear unchanged captured receipts matching project, connection, instance and actor. A
receipt saved after capture waits for a later generation. Unknown originals and other actors' receipts
remain retained. Storage failure cannot invalidate otherwise valid ready membership.

Existing-account acceptance uses `reconnectAfterAdmission(requestId)` to validate a saved receipt and
start a fresh same-group generation. New-account sign-in creates that generation naturally. Cached
bootstrap retry and already pending refreshes do not establish post-admission access. See
[the admission contract](instance-invitations.md#browser-auth-and-fresh-bootstrap-composition).

## Admission receipt handoff in 07.1

The scoped admission owner retains historical receipts until the caller supplies its actual current
bootstrap context. It requires matching project, selected connection, hosted mode, instance and actor
before removing that recovery record. A lost membership, different account/project or intent-only
record cannot pass that check. Browser composition still must obtain the fresh proof and fence its
lifetime; this dependency does not perform bootstrap or expose group access itself. Durable receipts
allow the new-account Auth handoff to retire the old owner without losing a confirmed result. Unknown
originals remain available for deliberate replay. See
[durable admission recovery](instance-invitations.md#scoped-admission-state-and-durable-receipts).

## Browser admission boundary in 07.1

The pre-membership transport binds a public connection and optional current Auth user/session before
work begins. New-account joins send no user credential; existing-account joins acquire a current token
and reject a different subject, project or session before dispatch. Credentials remain transient and
the gateway/SQL establish authenticity. Request and receipt identities are strictly correlated.
A receipt describes a historical committed admission, not current membership: fresh Auth/bootstrap
must establish current access before the client exposes it. Scoped join ownership, bootstrap handoff
and mounted UI remain the next dependency. See [admission recovery](instance-invitations.md#browser-transport-and-original-recovery).

## Instance admission in 07.1

Protected admission now has locally verified enrollment, exact-ID Auth orchestration and atomic
membership finalization. Account creation grants only default personal rows; current SQL authority
controls membership. Existing identities require current session proof and are never reset by link
possession. Historical receipts do not restore removed membership. Managed execution remains pending
because its initial authorized Management API read returns 401 before resource creation; the stored
credential needs a secure refresh. Browser joins and the remaining reset/recovery lifecycle are still
pending. See the [admission contract](instance-invitations.md#protected-single-use-admission) and
[executed evidence](../plans/migration/evidence/07.1-instance-admission.md).

Status: phase 02.2 database and hosted identity boundary complete. The shared identity
migration and hosted Auth migration are separate manifest entries. The
[executed evidence](../plans/migration/evidence/02.2-identity-bootstrap.md)
separates database, hosted-service and pending runtime acceptance.

## Identity and deliberate provisioning

Local initialization creates exactly one fixed user, administrator membership,
settings, notification preferences and scope revisions in one transaction.
Concurrent initialization returns the same ID. Local identity ignores request
claims and needs no sign-in. A fresh installation refuses to adopt an existing
`eb_local_app` cluster role, whose ownership or grants could be unsafe. The new
role has no login, role-management, database-creation or RLS-bypass powers. It
receives only public-schema usage and the initialize/bootstrap routines. Native
login-role wiring and supervised database access remain phase 03 work.

Hosted application user IDs reference the managed Auth primary key. A hardened
Auth trigger creates only the user, default settings and personal revision.
Editable account metadata never grants instance membership, budget access or
administrator status. Email changes update the projection only when its value
changes. Soft deletion clears its projected email and makes the account inactive;
complete content disposal remains an explicit phase 12 operation. This follows
[the supported Auth user relationship](https://supabase.com/docs/guides/auth/managing-user-data).

A trusted setup coordinator must disable public signup and read that setting
back before creating the intended Auth account. It creates an email-confirmed
password account through the privileged Auth API, then calls
`fn_provision_first_owner` with that exact ID. Confirmation does not require SMTP.
The target ID identifies the account being provisioned; function execution rights
establish the caller's authority. Only the hosted `service_role` receives this
routine. Neither an early signup nor role metadata can claim the instance.
[Administrative account creation](https://supabase.com/docs/reference/javascript/auth-admin-createuser)
is a privileged operation; its key never belongs in a browser.

First-owner selection locks and updates a private serialization row, records one
owner and rejects competing targets atomically. Repeating the recorded target
returns its identity without promoting it again after a later demotion. The
historical provisioning receipt is not current membership authority. A fresh
hosted baseline refuses pre-existing Auth users until a separate reconciliation
and recovery protocol exists. Replaying an already installed manifest remains
safe after accounts are created.

## Separate ownership and lifecycle rules

Personal ownership, budget membership and instance administration are distinct.
An instance administrator sees only budgets with explicit membership. A budget
owner has no authority over unrelated instance users. Removing a co-owner or
deleting their Auth account preserves the budget and its other memberships.
Removing, demoting, disabling, banning or deleting the final active budget owner
or instance administrator fails. Auth soft deletion observes the same protection.
Explicit parent-budget deletion may cascade access; removing membership never
implicitly deletes a budget.

Membership and lifecycle guards serialize through a real row update. It also
causes stale Repeatable Read attempts to fail rather than relying on a lock with
an old snapshot. The
[PostgreSQL isolation contract](https://www.postgresql.org/docs/17/transaction-iso.html)
explains the difference. Active hosted identities exclude application-disabled,
Auth-banned and Auth-soft-deleted users. An expired temporary ban ceases to
exclude its user. Local identity deletion requires the later complete erase and
recovery flow.

These are database protections, not a complete account-deletion API. Personal
files, retained recovery pins, bank credentials, job ownership, audit receipts and
provider cleanup must satisfy their additional protocols before phase 12 exposes
such an action. Future membership commands must combine authorization, the
mutation, versions and emitted changes in one transaction.

Email delivery remains optional. Phase 07 implements expiring single-use copied
invitations and owner-assisted member password resets with protected temporary
credentials. Reset authority must cover that instance member, not merely an
unrelated budget. The instance owner's recovery uses proven management authority;
it does not depend on a browser session, email service or original computer.
Local recovery uses the complete backup set and its passphrase under phase 05.
The member workflow now has translated mounted controls. Management-authority owner recovery remains
the next implementation dependency; local backup recovery retains its own evidence.

## One session response

`fn_session_bootstrap()` returns the strict `bootstrapSchema` exported through
core and platform. It distinguishes local `setup-required`, hosted
`membership-required` and `ready` without treating database errors as access
states. A ready response contains instance/user identity, instance role,
language/format-locale/appearance, timezone, selected budget, personal revision,
local recovery requirement and a small list of authorized budget summaries.
Selection is membership-bound and clears when that membership disappears.
No credential, provider key or feature payload enters this response.

Hosted calls use the gateway-authenticated subject plus the live session ID,
active user and session expiration boundary. Missing or malformed claims fail
closed. Sign-out removes its session, so an old signed token loses application
access immediately; this additional check follows the
[documented session contract](https://supabase.com/docs/guides/auth/sessions).
Signature and token-expiry validation remain the gateway's responsibility.
Paid Auth inactivity/timebox settings are neither enabled nor reimplemented.

Only `authenticated` receives hosted bootstrap execution. Every application
table still denies direct client DML and reads; private helpers have no client
execute grants. The catalog gate compares the exact routine grant allowlist,
including inherited global and schema defaults. SQL trigger functions remain
in the inventory but are excluded from generated callable routine types.

Local bootstrap currently always requires recovery setup. Phase 05 supplies the
verified state transition before financial entry. Session generation, sign-out
and group-switch invalidation, adapter mapping, retries and UI hydration remain
phases 03/04; a database bootstrap response does not prove those client lifecycles.

## Copied invitation link boundary in 07.1

The [portable copied-link contract](instance-invitations.md) now validates transient fragment data
using current public connection metadata and origin rules. Generic failures omit raw capability
material; connection-only storage rejects invitation fields. This performs no account creation,
membership grant or redemption. The [instance command transaction](instance-invitations.md#transactional-issuance-and-revocation)
now enforces current administration for issuance and revocation, including retries. The hosted
platform transport, digest-only original-intent journal and transient CSPRNG/digest boundary are
verified. The [current administrator reader](instance-invitations.md#current-administrator-lifecycle-reader)
now returns safe lifecycle pages through the hosted adapter and immutable scoped state. Scoped command
ownership preserves exact recovery and transient material. Browser composition now follows current
administration and authenticated lifetimes. Exact single-use admission, protected Auth password setup and
reset/recovery remain required.
See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-link.md).
