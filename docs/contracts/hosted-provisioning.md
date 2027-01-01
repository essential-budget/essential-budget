# Hosted provisioning

Status: 07.2 portable project intent, recovery and discovery verified locally.
Management reads, atomic public setup storage, creation/recovery coordination, remote origin
claims, migration reconciliation and guarded initial migration submission are verified locally.
Complete local artifacts, current function metadata reads, atomic browser staging progress,
protected remote staging SQL and its bounded coordinator are verified locally.
Staged multipart upload and receipt recovery are implemented with D2030 browser delivery acceptance
pending. Durable publication claims and complete-set observations extend the original journal;
complete-set publication transport and resumable Auth/Realtime settings are verified locally.
Privileged current-original key reads and guarded initial Vault configuration are verified locally.
Protected first-owner reservation, attempt recovery and guarded finalization are verified locally.
Privileged Auth creation/readback and explicit different-identity replacement are also verified locally.
Bounded history discovery and deliberate completion of a selected prior attempt are verified locally.
Private initialized-runtime observations and execution of all built functions are verified locally.
The complete remote runtime reader and existing-project initialization composition are verified locally.
Deliberate owner composition and public sign-in handoff are verified locally.
Ordinary browser owner sign-in with a fresh session-wide bootstrap generation is verified locally.
Guided recovery (repeated verification from the current session and recovery steps) is verified locally.
Typed remediation for refused initial migrations (a read-only diagnosis and one step) is verified locally.
A release-owned provisioning record whose build ID is derived from its content is verified locally.
Managed activation acceptance, a supported browser Management path (D600) and D2030 remain pending.
The [phase plan](../plans/migration/07-groups.md) and
[website/PWA track](../plans/migration/web-pwa-track.md) retain their acceptance scope.

## Browser owner sign-in and fresh bootstrap

`createBrowserSession(...).signInProvisionedOwner(handoff, password, options)` and
`verifyProvisionedOwner(handoff, options)` are the only browser consumers of the public handoff.
The first performs ordinary password sign-in through the selected
connection's existing Auth client, then asks the session for a new session-wide bootstrap generation
and verifies that generation's own read with `requireProvisioningOwnerAccess`. No alternate Auth
client, privileged credential, stored readiness flag or setup-complete record is introduced. The
password is passed once to the existing sign-in call and is never retained, returned or logged.

`requireProvisioningOwnerConnection` runs before sign-in. The selected connection must equal the
handoff's connection exactly (ID, name, project reference and publishable key), so an owner password
is never sent to a project other than the one the handoff names. A malformed or secret-bearing handoff
and an unusable password are refused before any request.

Freshness is structural, not inferred. A repeated `SIGNED_IN` for the same session deliberately keeps
the existing prerequisites, and a cached ready snapshot may predate a role change. After sign-in
returns, the session therefore retires its current generation and starts a new adapter scope,
data adapter and bootstrap owner from the current Auth session; the verified value is that owner's
own read, dispatched after the sign-in reply. Current membership absence or administrator loss is
`denied`; a different instance or user is `duplicate_request_mismatch`; a local bootstrap is
`capability_unavailable`. `denied` is reported only from a completed read. A read the server itself
refuses (for example a missing function grant in a project that is not fully initialized) says
nothing about membership and is `capability_unavailable`. A malformed reply is refused by the
transport as retryable `retry_later`, and a reply naming a user other than the Auth session's is
`unauthenticated`. A refused verification leaves ordinary access exactly as the server reported it:
a member stays signed in as a member.

The result is a frozen record of connection ID, project reference, instance ID, user ID and the
handoff's request ID. It is a statement about that one read, bound to the session lifetime that
produced it. It is not persisted and does not survive a reload; guided recovery repeats the
verification and never stores an outcome. It is not a lease: a result already delivered is not
recalled when the session later changes.

Stale results are rejected rather than delivered. A changed or cleared selection, sign-out, disposal,
a different sign-in that replaces the Auth session, and a caller's cancellation each end the
operation with `cancelled`, including when the late sign-in or bootstrap reply would have succeeded.
One owner operation runs at a time per selection; a second receives retryable `retry_later` without
another sign-in request. A wrong password or a failed bootstrap read changes neither the completed
owner nor the handoff, and the same call can be repeated. The existing Auth and adapter deadlines
bound each step; there is no polling or automatic retry.

This composition consumes a handoff; it does not produce one in the browser. The privileged owner
setup remains a server-only package subpath, and D600 (no direct browser path to the Management API)
is unchanged. Synthetic Auth and RPC replies do not establish managed Auth or gateway acceptance. See
the [sign-in evidence](../plans/migration/evidence/07.2-provisioning-owner-sign-in.md).

### Guided recovery

`verifyProvisionedOwner` is the reload and return path. It uses the Auth session already present,
with no password, and otherwise follows the same steps as sign-in: the connection check, a new
session-wide bootstrap generation started inside the call, and `requireProvisioningOwnerAccess` on
that generation's own read. A ready snapshot found on entry is retired, not trusted. The two methods
share one operation guard per selection.

Verification is disruptive by design: it retires the caller's current generation, for an owner and
a non-owner alike, so requests in flight on that generation end as cancelled or uncertain and its
subscriptions and workers are rebuilt. A screen calls it on entry to setup or on a deliberate
action, never from a state subscription and never during ordinary work. Nothing is retired and no
state is published when the call is refused first: a malformed handoff, a handoff naming another
project, a cancelled caller, a second concurrent operation, or no Auth session.

Without an Auth session the refusal says why. A signed-out client is `unauthenticated`: the owner
signs in. A client still restoring its stored session is retryable `retry_later`. A client that
failed reports its own error, which is `unauthenticated` when the stored session is unusable (a
password sign-in replaces it) and otherwise usually `retry_later`.

`provisioningOwnerRecoveryStep` maps a refusal to the one step a guided screen offers:

| Refusal                                   | Step             | Meaning                                                   |
| ----------------------------------------- | ---------------- | --------------------------------------------------------- |
| `unauthenticated`                         | `sign-in`        | No usable session, or the password was refused            |
| Any retryable code, or an unknown failure | `retry`          | Nothing is known about access                             |
| `duplicate_request_mismatch`              | `mismatch`       | Another group is selected, or another account or instance |
| `denied`                                  | `access-removed` | A completed read shows no membership or administration    |
| Any other code                            | `unavailable`    | The handoff or the project cannot be used as it is        |
| `cancelled`                               | none             | Superseded, or no active selection; nothing is shown      |

A retryable or unrecognized failure is never presented as removed access, and removed access is
never presented as retryable: historical completion does not restore it.

The `retry` step is the session's own `retry()` followed by the same verification. `retry()`
restarts a failed Auth client or repeats a failed read; repeating the verification alone does not
restart a failed Auth client and would be refused the same way each time. `cancelled` also covers a
session with no selected group, a sign-out in progress and a disposed session; the screen reads
those from the session state, not from this mapping. An empty or overlong password is refused as
`invalid_input` before any request and would map to `unavailable`; the sign-in form validates the
password so that this refusal means only an unusable handoff.

**Changed email.** `signInProvisionedOwner` always uses the handoff's email. An owner whose email
changed after provisioning signs in through the ordinary sign-in with the current email, and
`verifyProvisionedOwner` then completes, because access is decided by the server-reported user ID
and never by the email. The handoff is not rewritten.

**Not stored here.** No browser store keeps a handoff or a verification outcome. Nothing in the
browser produces a handoff while D600 is open, so where a handoff is kept between visits is decided
with the path that delivers it. `verifyProvisionedOwner` accepts whatever handoff the caller loads
and treats it as untrusted input. See the
[recovery evidence](../plans/migration/evidence/07.2-provisioning-owner-recovery.md).

## Deliberate owner composition and sign-in handoff

`createProvisioningOwnerSetup` accepts a deliberately selected immutable owner intent or an explicit
archived attempt. Choice/setup/project/build correlation is validated before effects. It initializes
the selected original through the existing composition, checks the actual current original, then
uses the existing owner coordinator or protected archived-selection journal. No replacement request,
archive choice or password update is inferred from a retry. Current original/key readback precedes
the public result. Independent bounded steps retain caller/store/owner cancellation, a busy guard and
post-cleanup retirement checks.

The result state is `sign-in-required`. Its strict shape contains only public connection metadata,
request ID, expected instance/user, canonical email and the shared historical password outcome.
An accepted, unchanged or uncertain outcome does not prove the submitted password currently works.
Original completion is historical: replay never restores administrator access that was later removed.
Management credentials, project secrets, passwords and Auth sessions cannot enter the handoff.

`requireProvisioningOwnerAccess` correlates that handoff with the actual selected connection and
hosted bootstrap. Instance and user must match and current administrator access must be present;
missing membership, demotion, a different restored instance/account or local/malformed bootstrap is
refused. An email change on the same user ID is allowed. This pure helper does not authenticate or
establish freshness: the browser composition above performs ordinary sign-in, obtains its actual fresh
session-wide bootstrap and retains the connection/session lifetime before reporting setup completion.
A loaded public handoff is never a mutation permit or current-access proof. See the
[owner composition evidence](../plans/migration/evidence/07.2-provisioning-owner-setup.md).

## Existing-project initialization

`createProvisioningInitializer` composes the existing original, migration, service, staging, upload,
publication, Vault, key and runtime coordinators. Construction validates and captures one release's
manifests/sources/binding and the operation/store effects. Each call captures the selected creation
record and transient credential before work. A different creation build is refused before I/O.

Original claim and migration reconciliation precede fixed Auth/Realtime configuration. Current remote
and local staging history are read before preparing anything. An existing remote original is recovered
through the established policy; an undispatched local candidate may yield, but a dispatched conflict
cannot. Surviving local history with missing remote history requires recovery. With no history,
current catalog functions must be absent: this initial path does not overwrite an unexplained set or
perform an upgrade. One fresh deployment UUID/time is used only for the new protected original.

The ten existing uploaders run in order, each requiring a receipt before advancing. Complete-set
publication precedes Vault configuration and runtime observations. A final read requires current
safe service settings and the same public key returned by Vault configuration. The result contains
public connection metadata, original/stage history and function observations. Unknown delivery never
becomes another dispatch. Only after that final read does the initializer record this build as the
group's first release (see [release ledger](#release-ledger)); a resumed setup replays the same row.
That row names a release, not readiness: no stored readiness or setup-complete flag is emitted, and
later operations still observe current state.

Each sub-operation has the configured bounded deadline, at most thirty seconds, inside one owner
including caller/store cancellation. The finite pipeline does not poll or retry. Concurrent calls
on one owner receive a retryable refusal; existing remote guards continue to protect independent
owners. Cleanup retires outstanding effects and suppresses cancelled final delivery. Separate HTTP
and SQL observations are not an atomic snapshot or future availability guarantee.

Project creation, cost approval, deliberate first-owner creation/recovery and ordinary sign-in are
separate operations. This factory is a server-only package subpath, not a new application server or
browser Management transport. Existing SQL, hosted and native durability acceptance remains separate
from composed HTTP fixtures. See the
[composition evidence](../plans/migration/evidence/07.2-provisioning-initializer.md).

## Project creation and recovery

`packages/core/src/hosted-provisioning-project.ts` defines an immutable public setup
intent: generated run UUID, selected organization slug, discovered region code,
display group name, explicit request time and build fingerprint. Internal project
names include the run UUID so a lost response can be searched without asking the
user to enter an identifier. The marker is correlation information, not authority.

The public recovery record contains the exact intent, a dispatch marker and an
optional observed project identity. No token, database password, project secret key,
credential digest or provider configuration belongs in this record. The record and
its nested values are detached and frozen. Strict shapes reject extra fields.
Project responses project only reference, organization, name, region, normalized
creation time and status; unrelated response fields never enter recovery state.

The platform coordinator atomically claims and persists dispatch before sending
project creation. A single loaded `dispatched` record permits only
original discovery or verification. Cancellation, an absent list result, timeout,
expired credentials and a lost response cannot reset that marker or authorize a
second creation request. Competing sessions must share durable claim ownership.
Public record helpers alone do not provide cross-session exclusion.

## Reviewed creation and original recovery

`createProvisioningProjectCoordinator` reads the selected organization and available
regions concurrently. Its public review captures exact intent, organization identity/name,
known or unknown plan, and selected region/provider. Creation requires explicit acceptance
of a known plan. Paid plans remain supported through that acceptance; missing plan information
never becomes free usage. The coordinator refreshes the review before preparing and claiming.
Changed plan, organization metadata, region or build requires a fresh review. This is a
current service observation, not a transactional guarantee against a later upstream billing
change. Creation never supplies a larger size, high-availability option or deprecated plan.

Only the call that receives a committed claim sends the creation POST. Its generated database
password uses the platform CSPRNG and stays transient with the scoped token. Response identity
must match the exact claimed intent. The public store retains only the original observation.
HTTP errors, cancellation, timeout, lost response, lost claim acknowledgment and failed observation
storage preserve dispatch; none authorizes another POST. The existing HTTP boundary is shared
by discovery and creation, including exact URLs, redirect refusal, bounded bodies and cleanup.

Reconciliation reads the original public record. A prepared intent remains prepared. A dispatched
intent without identity uses complete discovery and a direct project read. Missing, ambiguous or
mismatched candidates are distinct results. Known identity cannot be replaced by a new reference
or creation time. A correlated observation is saved before checking all requested health services,
so a subsequent health failure does not erase it. Each operation has one bounded lifetime and
inherits both caller and store/owner cancellation; no automatic polling or creation retry occurs.

An observed project and healthy services do not establish creation ownership, invite-only Auth,
the intended schema or completed setup. The coordinator exposes no migration, key, Auth owner or
deletion operation. The remote origin coordinator supplies the current origin/claim check. The
separate migration coordinator guards initial application migration. Complete runtime activation
and the remaining bootstrap follow. Native protected credential retention is still pending.

Merging progress preserves an observed original through stale prepared/dispatched
records. Conflicting setup intent or project identity is refused. A known project
cannot silently become another reference or creation identity. Historical progress
is not evidence of current access, project health or completed setup.

## Remote setup origin and claim

Project creation now includes a fixed 1,014-byte initializer in db_sql. It creates a new
`eb_setup.origin` table inside one transaction, with a server-generated UUID, creation
timestamp, protocol version and initially absent public intent/project claim. Existing
namespaces are refused; the initializer cannot silently replace a prior setup record.
Schema and table privileges are revoked from PUBLIC, anon, authenticated and service_role.
Protected database administration owns this operational state. No credential,
credential digest or financial content is stored there.

`createProvisioningOriginCoordinator` reads current project identity and the remote origin
concurrently, then requires exact correlation with the observed original. The Management
service and database privileges are the authority boundary; public JSON alone is not authority.
Missing or unreadable origin evidence never triggers creation of an origin table in an existing
project. The initializer runs only as part of project creation.

The claim uses bound SQL parameters, the shared migration advisory lock and a conditional
update in one statement. It binds the server's origin UUID to exact intent/build and project
identity. A competing different claim cannot replace it; exact replay preserves the original
UUID and timestamp. Replies must match the original nonce, time and complete claim. If a write
commits but its reply is lost, the next authorized read finds the claim and returns it without
sending another write. Caller/owner retirement prevents later dispatch and result publication.

This establishes local protocol evidence for the hosted setup origin. Current real-service
execution of db_sql, browser Management access and complete hosted bootstrap remain pending.
The record does not bypass migration history checks, required verified backups, complete function
activation or deliberate first-owner initialization. It is outside portable financial content;
replacement-device administration reads it through current Management authority.

## Read-only migration reconciliation

`packages/core/src/database-migrations.ts` owns the shared manifest, migration identity,
ordering and target selection used by both root migration tooling and platform reads.
The extraction preserves generated transaction text byte-for-byte for both local and
hosted manifests. Root tooling retains its existing hash verification and guarded SQL
transaction. No migration file, checksum, backup requirement or transaction guard changes.

`createProvisioningMigrationReader` reads only the selected project's application catalog
and ledger. Both requests use fixed SQL with read_only enabled and server timeout disabling
turned off. The caller cannot supply SQL or an alternate endpoint. One transient credential
and one deadline cover the complete read. Returned errors retain the shared sanitized boundary.

Both ledger tables absent yield an uninitialized observation. Partial presence, an unsupported
database major, missing/duplicate installation row, wrong mode or malformed response is refused.
An existing ledger must exactly match a contiguous prefix of the selected build: ID, ordinal,
scope and checksum. Unknown history, gaps, reordering or modified checksums cannot become a
pending migration plan. Results contain only build-owned pending entries and the observed count.

These reads do not establish empty data, creation ownership, a fresh backup or permission to
apply changes. Catalog and ledger requests are separate service observations. The eventual
write transaction must recheck authoritative history, ownership and backup requirements under
its lock. The reader does not invoke migration submission or modify database state. Current
Management database query remains a Beta contract; see the
[query reference](https://supabase.com/docs/reference/api/v1-run-a-query). Local PostgreSQL and
HTTP fixtures do not substitute for current managed-service acceptance.

## Guarded initial migration submission

`packages/core/src/database-migration-sql.ts` owns the existing checksum verification and
SQL generation shared by root tooling and platform submission. A synchronous checksum port
uses the existing Node implementation in tooling and the existing audited hashing dependency
in platform code. The complete local and hosted root transactions remain byte-identical.
No source, manifest checksum, target rule, history rule or backup requirement is weakened.

The creation initializer also installs `eb_setup.apply_migrations(text,jsonb)`, an explicitly
SECURITY INVOKER bridge with fixed search_path and standard-conforming strings. Ordinary
roles have neither schema access nor function execution. It adds no database authority.
This private helper accepts the release-owned SQL and a separate bound public origin value;
the feature-facing coordinator accepts neither SQL nor arbitrary commands. Runtime call
values remain parameters through PostgreSQL's `EXECUTE ... USING` path. The PostgreSQL
[dynamic command contract](https://www.postgresql.org/docs/17/plpgsql-statements.html#PLPGSQL-STATEMENTS-EXECUTING-DYN)
and [function security contract](https://www.postgresql.org/docs/17/sql-createfunction.html)
underlie the locally exercised invocation.

The shared transaction settings and advisory lock precede a locked origin check. It requires
the original UUID, millisecond-normalized creation time and complete non-null intent/project
claim. The coordinator requires that claim's creation build to equal its captured release
build. Existing target, contiguous history, source checksums and data/backup guards then run
in the same atomic invocation. A failed guard or migration rolls back application changes.
Existing populated data cannot be upgraded through this initial-setup path. A current exact
ledger can be replayed without applying pending DDL or changing migration timestamps.

Every coordinator attempt refreshes current Management project/origin and application history.
An already current ledger returns without another write. Otherwise it submits once, requires
one exact committed acknowledgment and reads the current application ledger before reporting
completion. A lost reply or cancellation retains uncertainty; the next attempt reads the
original before considering another submission. Concurrent submissions serialize through the
same transaction lock. No provider idempotency header is treated as execute-once protection.

The origin protocol's row shape remains version 1. An origin created without the private
bridge is not silently repaired or reinitialized; attempted submission fails. The initializer
is 1,014 ASCII bytes, below the documented 1,024-character db_sql limit. Current service
acceptance of that initializer, bound multi-statement bridge invocation and complete artifact
request size still require opt-in hosted evidence. Database-administrator authority can alter
this metadata; public JSON is not an independent grant of that authority.

Release artifact packaging, later upgrade backup/fencing, complete function-set activation and
mounted setup controls remain subsequent work. Typed remediation for refused initial migrations is
described in the next section. The creation claim remains immutable across later upgrades. See the
[submission evidence](../plans/migration/evidence/07.2-provisioning-migration-submission.md).

## Typed remediation for refused initial migrations

Every refusal of the initial migration reaches the caller as one code, usually
`capability_unavailable`, and the Management reply to a refused query is discarded unread. The
shape of that reply has not been measured, so nothing here parses it. Instead a guided screen, after
`initialize` refuses with anything other than `cancelled` or `denied`, calls
`createProvisioningInitializer(...).diagnoseMigrations(record, credential, signal)`. It takes the
same record and credential, refuses another build's record as `duplicate_request_mismatch`, and
shares the initializer's one-operation guard: while an initialization runs it is refused as
`retry_later`, and the reverse.

The diagnosis is read only. It reads the current origin with the same check `apply` makes, then
one fixed read-only probe: the catalog columns of the existing reader, whether the private bridge
`eb_setup.apply_migrations(text,jsonb)` exists, and whether any table the migration guard checks
holds a row. The guard and the probe select those tables from one shared text,
`applicationDataTables` in `packages/core/src/database-migration-sql.ts`, so seeded currencies,
extension-owned tables and other schemas are excluded by both. Only when both ledger tables exist
does it read the ledger, through the existing fixed query, observing a local or missing
installation row instead of refusing it. A malformed reply is `capability_unavailable`, as for every
other read.

The pure `provisioningMigrationRemediation` in `@essential-budget/core/hosted-provisioning-migration-remediation`
names the first cause in the order the coordinator meets it, and the one step to offer:

| Reason                    | Step                     | Meaning                                                                            |
| ------------------------- | ------------------------ | ---------------------------------------------------------------------------------- |
| `database-too-old`        | `choose-another-project` | The project's PostgreSQL major is older than this release supports                 |
| `database-too-new`        | `update-app`             | The major is newer; only a later release could support it                          |
| `incomplete-installation` | `unavailable`            | One ledger table, or a missing or duplicated installation row                      |
| `wrong-installation`      | `choose-another-project` | The database was installed for local mode                                          |
| `changed-history`         | `unavailable`            | The applied ledger is modified, reordered, gapped or foreign                       |
| `newer-history`           | `update-app`             | This build's ledger followed by later ascending entries, as a later release leaves |
| `current`                 | `continue`               | Nothing is pending; neither the bridge nor existing rows matter                    |
| `setup-bridge-missing`    | `unavailable`            | The project was claimed without the private bridge                                 |
| `existing-data`           | `choose-another-project` | Migrations are pending and an application table already holds a row                |
| `hidden-data`             | `choose-another-project` | No row is visible, but row security may hide rows from the diagnosing role         |
| `pending`                 | `retry`                  | Migrations are pending and nothing observed would refuse them                      |

`continue` says only that the migrations need nothing; a refusal from a later initialization step
(functions, settings, Vault, runtime) keeps its own code and is not explained by this diagnosis.
No step deletes, empties, repairs or reinitializes a project. `choose-another-project` means the
project is intact but cannot be set up by this path; `unavailable` means its setup state was changed
by something other than this app. A changed origin is not a reason: the diagnosis refuses it as
`duplicate_request_mismatch`, exactly as `apply` does.

**Two roles.** The service runs a `read_only` query as its managed read-only role, while the
guard runs inside the submission as the role that writes. The two may see different rows of a
table with row security. So the probe also reports `rows_hidden`: some guarded table has row
security enabled, the probing role neither bypasses it nor is a superuser, and the table is either
owned by another role or forces row security. Then no visible row is not taken to mean no data, and
the reason is `hidden-data`, not `pending`. This check reads the role's actual attributes at run
time; which attributes the managed read-only role has is not measured. A table whose rows the
probing role cannot read at all makes the probe fail, and the diagnosis is then
`capability_unavailable`.

A ledger ID is any text in the table, so a ledger entry whose ID no release uses is named
`changed-history`, not refused as a malformed reply.

`pending` also covers what leaves no trace to observe: a lock or statement timeout, a lost reply,
a concurrent submission, a refused request and a migration statement that failed and rolled back.
A release defect in a migration therefore looks like `pending`, and a screen bounds how often it
offers the retry. An unknown entry appended after this build's complete ledger is indistinguishable
from a later release and is reported as `newer-history`. Applied-ledger comparison is one function,
`compareMigrationLedger`, shared with the existing reconciliation, whose behavior is unchanged. The
guard text and the generated root transactions are byte-identical to the previous release.

Limits: current managed-service acceptance of the probe (`query_to_xml`, `to_regprocedure` and the
catalog reads under the read-only role) is unmeasured, like every other Management query here. The
probe sets no lock timeout, so a submission holding table locks from another device makes it wait
until the statement or request timeout, which ends as `retry_later`. `existing-data` is also named
for a partly applied ledger with rows; on this initial-setup path a partial ledger cannot arise,
because the origin binds one build and each submission is all or nothing, and later upgrades will
need their own backed-up remediation. See the
[remediation evidence](../plans/migration/evidence/07.2-provisioning-migration-remediation.md).

## Release ledger

Hosted migration `0203` adds `eb_private.release_ledger`, an append-only record of each release a
group runs: ordinal, build ID, hosted migration count, function runtime fingerprint and recorded
time. A guard trigger refuses updates, deletes and truncation and requires each insert to take the
next ordinal; no client role has any privilege on it.

`createProvisioningReleaseRecorder` writes the first row as the initializer's last step, through the
setup bridge under the migration lock. The fixed SQL requires the exact claimed original, that
original's creation build, the hosted installation and this build's complete migration history,
then inserts the row or accepts an exact replay. A ledger holding anything else is left unchanged
and reported as `recovery_required`; no recovery route for such a group exists until Phase 13.1.
The fingerprint is the one the runtime proof observed, not a proven deployment snapshot.

`createProvisioningReleaseReader` reads one fixed read-only statement after the catalog read and
classifies the group with `classifyHostedRelease` as `current`, `older`, `newer` or `unknown` with
a reason, or `uninitialized`. A group without the ledger table is inferred to run the creation
build its claimed origin names, marked `inferred` with no fingerprint: a release that predates the
ledger cannot migrate or stage for a group it did not create. A group with the table but no row
did not finish setup and reads as `unknown` (`incomplete-setup`); one without a claimed origin, or
whose ledger contradicts its origin or history, also reads as `unknown`. `older` and `newer` order
migration histories only and say nothing about the function set. Two builds with the same
migrations cannot be ordered without compatibility metadata, so that case is `unknown`. The
observation authorizes nothing; nothing in the product calls the reader yet. See the
[release ledger evidence](../plans/migration/evidence/07.2-release-ledger.md).

## Upgrade lease

Hosted migration `0204` adds `eb_private.upgrade_lease`, one row holding an epoch and, while a term
is held, its holder, acquisition time and expiry. A guard trigger refuses inserts, deletes and
truncation and lets the epoch advance only by one, only to a held lease and only when a term
begins. Every write locks the row before it reads the database clock, the only clock it uses, so
time spent waiting for the lock never counts against a term; no client role can read the table or
execute its routines.

`createProvisioningUpgradeLease` sends each operation as fixed SQL through the setup bridge after
the migration lock, with only a holder (a version 4 UUID the client chooses for one upgrade) and an
epoch as data:

- **acquire** starts a ten-minute term with the next epoch on a free or expired lease. The same
  holder's live term is returned unchanged (`held`), so a lost reply is resolved by asking again;
  another holder's live term is `busy`, reported with its expiry and never its holder.
- **renew** extends only the caller's live term by ten minutes from now; anything else is `lost`.
- **release** empties the caller's term, live or expired, keeping its epoch; a replay in the same
  term is `released`, and any other term is `lost`.
- **read** reports `free`, `held` or `expired` with the epoch and expiry, or `unavailable` for a
  group without the table, as one read-only statement that takes no lock. The holder is never read
  back.

Upgrade database steps call `eb_private.fn_require_upgrade_lease(holder, epoch)` after the migration
lock. It raises `EB_UPGRADE_LEASE_ORDER` unless its transaction already holds that lock, the order
every lease write takes, so a step can never hold the row while it waits for the lock. It raises
`EB_UPGRADE_LEASE_LOST` unless the caller's term is live, and keeps the row locked until the step's
transaction ends, so a takeover waits behind a step that passed it and any later step of the old
term fails. A write that waits longer than the migration lock's ten-second timeout fails as an
unavailable service rather than reporting `busy`. The lease fences only database steps that call
it: function uploads and the bulk switch go through the Management API and never see it, and a
Management token can still change the project directly. It serializes cooperating clients and is not a security boundary.
Nothing in the product acquires it yet; Phase 13.1's upgrade will. See the
[upgrade lock evidence](../plans/migration/evidence/07.2-upgrade-lock.md).

## Upgrade function staging

Hosted migration `0205` adds `eb_private.upgrade_function_stage`, one function stage record per
upgrade lease term, keyed by the term's epoch. A guard trigger refuses deletes, truncation and a
changed epoch, and allows an insert or update only while the lease is held and live at that row's
epoch. It locks the lease row `FOR SHARE` while it checks, so even a writer that skips the fence
holds any change to the lease until it commits (under repeatable read it fails instead), and a
term's record is frozen once the term ends or a later one begins. Rows are never removed, so the
table keeps one row per term with no retention; each read returns only the named term's row. The
setup origin's `stage` keeps initial setup's record unchanged, and no client role can read or write
either.

An upgrade intent (`createProvisioningFunctionUpgradeIntent`) carries everything a creation intent
does, the claimed original and its setup intent included, plus the term's epoch, the release it
replaces (the release ledger's last row) and this build's ID. Every one of the ten baselines is the
function published now, and the build must differ from the replaced release's. It never holds the
lease holder. Both kinds share one record parser and every transition, so a receipt must keep its
baseline's function and raise its version, and records of two kinds or two terms never merge.

`createProvisioningFunctionUpgradeStagePolicy(build, holder)` captures a version 4 holder and sends
it with the epoch only as bound data. Each write is fixed SQL through the setup bridge: the
migration lock, then `fn_require_upgrade_lease`, which holds the lease row until the write commits,
then checks that the record names the fenced term and keeps its intent, that the claimed original
and project match, that the migration history is this build's complete history (staging follows the
upgrade's migrations), and that the ledger's last row is the replaced release. The term's record is
then inserted or compare-and-swapped. The read is one read-only statement for one epoch; a group
without the table, a malformed reply or a record of another term reads as unavailable, and row
content travels hex-encoded so XML escaping cannot change it. A record of the other kind, from
either policy's read or prepare, is `duplicate_request_mismatch`, as a record for another group is.

The coordinator, uploader and publisher take an optional holder: without one they stage initial
setup exactly as before, with byte-identical requests, and with one they stage that holder's terms
and refuse creation intents. An upgrade's prepare first reads the function list and requires every
service published, active, at exactly its baseline ID and version. A refused write reports the
shared Management refusal; telling a lost term from a conflict is a lease read. Nothing in the
product composes the upgrade path yet: Phase 13.1 supplies the caller, a journal kept per term (the
browser staging store is keyed by origin and holds initial setup's record) and the runtime proof and
ledger row after the switch. That store refuses an upgrade record outright, so an upgrade cannot be
composed with it by mistake. Uploads and the bulk switch still never see the lease (U4). See the
[upgrade staging evidence](../plans/migration/evidence/07.2-upgrade-function-stage.md).

## Release-owned provisioning record

`createProvisioningInitializer` is constructed from one build record: a build ID, the hosted
migration manifest and sources, and the function manifest, sources and runtime binding. The
creation intent, the remote origin claim and the guarded migration all trust that build ID to name
exactly one release, and the initializer refuses a record naming another build as
`duplicate_request_mismatch`. So the ID cannot be a value a composer supplies.

`createProvisioningRelease(input, sha256)` in `@essential-budget/core/hosted-provisioning-release`
builds the record. It requires the hosted migration selection (every migration, in order), exactly
one source per manifest file and one per catalog service, every migration source matching its
manifest checksum, and every function source matching the runtime binding. It also requires the
runtime fingerprint to be the one the sources were sealed with: each source must carry the
fingerprint exactly once, and replacing it with the placeholder and sealing again through
`createHostedFunctionRuntimeBuild` must give the same fingerprint. Without that check a binding
could name a fingerprint no deployed function reports, and setup would stall after deployment.

The build ID is the SHA-256 of a domain-separated canonical text: the PostgreSQL major, each
migration's ID, scope, file and checksum in manifest order, the runtime fingerprint, and each
function's service, slug, gateway JWT setting, checksum and byte count in catalog order. Every byte
the initializer submits or uploads is bound through those checksums, and the deploy settings it
submits come from the same catalog, so two records with any differing source, manifest field,
fingerprint or deploy setting have different IDs. The record is frozen and stores its sources,
function manifest and runtime binding in manifest and catalog order, so neither the ID nor the
written bytes depend on input order. Any refusal is `invalid_input`.

`requireProvisioningRelease(input, sha256)` is the only way a stored record is used. It parses the
stored shape strictly, rebuilds the record from its own contents, and refuses it unless the build
ID and the serialized migration manifest, function manifest and runtime binding are all identical
to the rebuilt ones. A stored record therefore cannot carry a build ID, an extra field or a
manifest other than the one its sources produce. This proves consistency, not origin: a file
rebuilt as a whole loads under its own new build ID, so its authenticity has to come from how it is
delivered, and a record naming the original build is then refused.

The platform's `build:image-services` runs `scripts/build-provisioning-release.ts` after the Edge
build, which first removes its output directory. It reads the sealed function sources and
`function-runtime.json` from `packages/platform/edge/dist/` and the migrations through the same
reader as the other database inputs, writes `provisioning-release.json.pending`, reads it back,
verifies it with `requireProvisioningRelease`, and only then renames it into place. A refused
release fails the build. The artifact hygiene check scans the same directory.

Limits: a refusal reports only `invalid_input`, not which migration or function failed, so a
build failure is diagnosed by rerunning the steps by hand. A record of a future format is refused
like a corrupt one; telling them apart belongs with upgrades. Which client ships and loads the file
depends on D600, since initialization needs a Management token the browser cannot use while D600 is
open. Project creation must put this build ID into the intent, which 07.3 wires. See the
[release evidence](../plans/migration/evidence/07.2-provisioning-release-packaging.md).

## Complete local function artifacts

`packages/core/src/hosted-function-artifacts.ts` defines the complete ten-service runtime
catalog, existing endpoint slugs and deliberate JWT gateway settings. The build checks all
production Edge entry points and parsed deployment configuration against that catalog before
compiling. Missing, duplicate, unexpected or misconfigured functions cannot become a successful
complete-set build. `instance-admission` now has its previously missing deployment declaration;
its signed-out token flow reaches the existing invitation-validation handler without requiring
a gateway JWT. Protected operations retain their handler and database authorization.

The typed build script uses the pinned Bun runtime and its TOML parser, retains existing
bundling and pinned dependency substitution, and collects all compiled sources before replacing
its owned output directory. It writes a canonical `function-artifacts.json` only with the
complete set. Each entry records the service, SHA-256 and actual UTF-8 byte count. Shared
verification rejects missing, extra, changed, empty or binary sources and mismatched manifests.
Returned manifests are detached and immutable. No hosted secrets or machine paths enter them.

These hashes describe local JavaScript source bytes. The Management API's optional
`ezbr_sha256` describes its compiled bundle and is a separate value. Neither local integrity
nor remote ACTIVE metadata establishes that all deployed functions can be loaded and invoked.

The [provider announcement](https://supabase.com/changelog/33720-deploy-and-update-edge-functions-using-the-management-api) describes
staging with `bundleOnly=1`, then a bulk metadata update. The current
[deploy](https://supabase.com/docs/reference/api/v1-deploy-a-function) and
[bulk-update](https://supabase.com/docs/reference/api/v1-bulk-update-functions) contracts
retain those operations. The current [error guide](https://supabase.com/docs/guides/functions/error-codes)
also documents missing-bundle failures associated with concurrent deployments or failed bulk
updates. Complete-set staging, original reconciliation, durable fencing and runtime verification
remain required; no local test claims provider activation atomicity or current hosted acceptance.
See the [artifact evidence](../plans/migration/evidence/07.2-provisioning-function-artifacts.md).

## Current function observations

`createProvisioningFunctionReader` captures the complete local artifact manifest and reads the
fixed project's Management function list once with a transient scoped credential. Existing
transport bounds, caller cancellation, exact response URL, redirect refusal and sanitized errors
apply. A late decoded result cannot publish after cancellation. No upload, update, deletion or
arbitrary URL is exposed by this reader. The current
[list contract](https://supabase.com/docs/reference/api/v1-list-all-functions) returns one array;
no pagination parameters are documented for this endpoint.

Required ID, slug, status, positive safe version and ordered valid epoch timestamps are validated.
Duplicate IDs or slugs anywhere in the response are refused, including unrelated functions. The
projection preserves explicit false settings and maps omitted or null optional metadata to
unknown. Current official deployment-client compatibility handling supports null optionals even
though the OpenAPI properties describe them as optional. Malformed present values remain errors.
Provider display names and unrelated fields are discarded. Valid unrelated functions are left
alone; canonical output always contains the ten build-owned slots and their captured artifacts.

Returned values are detached and immutable. Missing rows are unobserved, not proof that staging
never happened. ACTIVE metadata does not prove executable blobs or complete runtime readiness.
The provider's compiled-bundle value remains opaque and is never compared with local source
SHA-256. This is a read prerequisite for later staging and reconciliation, not permission to
replace functions or recover missing upload receipts by guessing versions. See the
[reader evidence](../plans/migration/evidence/07.2-provisioning-function-reader.md).

## Original function staging progress

`hosted-provisioning-function-stage.ts` defines an initial deployment intent bound to the
claimed original origin UUID/time, exact public setup/project identity, generated deployment
UUID, requested time, complete artifact manifest and baseline function identities/versions.
It requires a claimed creation build; later upgrades use a separate verified-backup/version
protocol. Canonical manifest order prevents a harmless input reorder from changing the intent.
Every supported service has a dispatch marker and an optional immutable receipt. All ten slots
are required. Strict stored shapes exclude credentials, sources, diagnostics and reset fields.

Dispatch must advance through an atomic store. Missing receipts after dispatch mean reconcile
the original, not upload again. A receipt requires prior dispatch, the expected service/slug and
any known gateway setting; existing function identity must remain the same and its version must
advance. Duplicate identities are refused. Unknown optional metadata remains unknown. Conflicting
attempts or receipts fail; stale prepared/dispatched progress cannot erase known outcomes.
The complete receipt set is only a prerequisite for later remote verification and activation.

`openProvisioningFunctionStageStore` uses a separate IndexedDB database, keyed by original
origin UUID so a new deployment UUID cannot overwrite an uncertain original. Prepare, claim and
observe operations check and mutate in one transaction; only that call's committed claim can
reserve local dispatch. Loaded markers return no claim. Failed transactions do not publish
success, while lost commit acknowledgments recover the committed original after reopening.
The existing project store shares its bounded opening, transaction and cleanup implementation.
Both factories recheck owner cancellation after the shared open resolves. The
[transaction completion event](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event)
and explicit [strict durability hint](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction)
remain the browser boundary; a request-success event alone is insufficient.

This journal contains public recovery evidence, not Management authority or a server lock.
Browser profile eviction, a new device or an unrelated browser context cannot be treated as
permission to repeat an upload. A protected remote deployment journal and current origin/build
checks must coordinate cross-device claims before any staging transport is exposed. Missing
provider receipts remain uncertain. See the
[staging evidence](../plans/migration/evidence/07.2-provisioning-function-stage.md).

## Guarded remote function progress

New project initialization adds a nullable `stage` column to the existing private origin table.
The initializer is 1,014 ASCII bytes, below the documented 1,024-character limit; its origin read
wire shape remains version 1. Operational setup state stays outside financial content. Existing
origins without this capability are refused by staging reads/writes, not silently altered or
reinitialized. Application migration files, checksums and complete generated transactions do
not change.

`createProvisioningFunctionStagePolicy` captures the exact release build, function manifest and
complete hosted migration history. It constructs only fixed parameterized reads and monotonic
prepare/claim/receipt writes. Wrong build, changed function digest/size, malformed progress or an
unclaimed original cannot create an accepted descriptor. Values remain bound data, including
apostrophes and parameter-like strings. No feature-facing arbitrary SQL surface is added.

The write runs inside the existing private SECURITY INVOKER bridge. Shared transaction settings
and the migration advisory lock precede fresh reads. It locks and checks the original UUID/time,
complete non-null setup/project claim, hosted installation singleton and the exact complete ledger
of migration ID/order/scope/checksum. The stored stage must equal the expected prior record before
the whole next record can replace it. Competing initial intents or upload claims therefore have
one successful transition. Stale writes cannot erase another service's progress. A lost response
is reconciled from the original; a loaded dispatch marker cannot grant a new upload.

The read checks original scope and returns an explicit SQL-null flag alongside the stored value.
Only a matched original with actual SQL NULL means no stage is recorded. Missing rows, malformed
records, a stored JSON null or inconsistent flags fail distinctly. Current data from another
origin/build is refused. Strict parsing projects no credentials or provider diagnostics.
Ordinary anonymous, authenticated and service-key roles retain no access, including service_role
with BYPASSRLS. A database administrator still controls the database; public recovery JSON is not
an independent authority grant.

These SQL primitives are used by the bounded coordinator below. Actual staged upload and complete
activation/runtime proof remain subsequent work. Current hosted initializer/query support and the
provider's external bundle semantics still need service evidence.
See the [remote staging evidence](../plans/migration/evidence/07.2-provisioning-function-remote.md).

## Coordinated staging and local recovery

`createProvisioningFunctionStageCoordinator` captures the release build, migration/function
manifests and fetch effect. Each operation rechecks current project authority and the exact
protected origin before reading its stage. Writes validate the original nonce/time and complete
intent even when the remote stage is absent. The existing SQL transaction rechecks current
origin, ledger and prior progress before committing. A different remote deployment may be read
for explicit recovery; mutation methods refuse to adopt it implicitly.

Prepare and receipt replay reconcile already committed originals without another write. Only
an exact acknowledgment from the current claim call returns a fresh claim. Loaded dispatch
markers, malformed acknowledgments, lost responses and retired owners return no claim. Caller,
owner and bounded request lifetimes cover every exchange; responses and diagnostics are handled
through the shared Management boundary. There is no automatic write retry.

`recoverProvisioningFunctionStage` and the browser store's `recover` operation accept a current
protected remote observation. A fresh local store can import that original. An existing matching
intent merges progress monotonically. A different local candidate may yield only before any
local dispatch and only with the same origin, setup, project and artifact set. An uncertain
local dispatch cannot be erased. Known receipts remain immutable, including when competing tabs
recover stale snapshots. All local writes publish only after transaction completion; recovery
returns evidence, never an upload permit.

The SQL coordinator and IndexedDB recovery are verified independently and through actual local
transactions. Composition must obtain the remote observation before recovery and use a fresh
coordinated claim inside the later upload operation. A public record alone is no authority.
External uploads, provider bundle recovery and complete activation/runtime proof remain pending.
See the [coordinator evidence](../plans/migration/evidence/07.2-provisioning-function-coordinator.md).

## Staged upload and original receipts

`createProvisioningFunctionSubmission` captures the complete release-owned source set, validates
every source hash and UTF-8 byte count, and binds requests to the original creation build and
artifact manifest. Feature methods cannot supply source text, alternate destinations, names,
entry points or gateway settings. Each request targets the catalog slug on the fixed Management
[deployment endpoint](https://supabase.com/docs/reference/api/v1-deploy-a-function), uses
`bundleOnly=1`, and sends `index.js` with explicit catalog metadata. Native FormData provides the
multipart boundary; the request does not manually set its Content-Type, following the
[browser serialization contract](https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest_API/Using_FormData_Objects).

`createProvisioningFunctionUploader` owns the remote coordinator and local store methods. It
refreshes the original, merges local observations, and synchronizes an already known receipt
before considering a new claim. Only a fresh committed remote claim permits one application
fetch. The local dispatch marker must commit before that fetch. Unknown prior dispatch returns
recovery evidence rather than sending again. A valid response is parsed into the strict public
receipt, committed locally, then synchronized remotely; a failed remote receipt write can resume
from the local receipt without another application upload. Owner/caller/store lifetimes retire
requests and prevent late publication. No automatic application retry is introduced.

Upload response parsing shares required identity/version/status and optional metadata contracts
with current function observations. It validates the expected slug/name and ACTIVE response,
valid optional dates, known gateway settings, prior dispatch and immutable original identity.
Unknown settings remain null. Extra provider fields and diagnostics are discarded. The provider's
compiled-bundle value stays opaque and is never compared with the local source hash. ACTIVE
metadata is not runtime or complete-set activation evidence.

**Delivery acceptance remains pending under D2030.** An actual loopback test observes Chromium
send three POSTs after a connection closes without response headers, despite one application
fetch and one committed claim. Reload causes zero new application dispatches. The exact failing
single-delivery regression remains enabled; no expected-failure marker or weakened assertion
hides it. WebKit source bytes require actual server observation because routed request inspection
reports an empty file. Both engines send the expected bytes to the owned local server.

This fixture uses an explicit local transport mapping and synthetic response identities; it does
not establish hosted CORS, provider idempotency, bundle recovery or external stale-writer fencing.
An independent idempotent provider/transport boundary remains necessary before complete deployment
acceptance. Complete-set activation, runtime verification and later upgrade fencing remain work.
See the [upload evidence](../plans/migration/evidence/07.2-provisioning-function-upload.md).

## Complete-set metadata reconciliation

`reconcileProvisioningFunctionSet` requires the complete immutable original receipt set before
comparing a current function list. It reuses the validated list parser and canonical ten-service
catalog. A missing service is unpublished only when no baseline identity existed; a disappeared
prior identity diverges. Only the exact baseline ID/version is classified as still unpublished.
A candidate publication must match its original receipt ID/version, ACTIVE status, expected gateway
policy and all known entry-point/import-map/bundle metadata. The compiled-bundle value stays opaque.

Known contradictory metadata produces `diverged`, even when other fields are unknown. Missing
current or original entry-point/import-map/bundle information produces `unknown`. Map paths are
required and compared only when the original uses an import map. A non-null path is irrelevant
when both sides explicitly disable maps. Current gateway configuration must be known and match
the catalog. Unrelated functions are preserved outside the result; ambiguous IDs/slugs are refused.

The set result uses this precedence: any diverged service means `diverged`; otherwise any unknown
means `unknown`; all matched means `matched`; all unpublished means `unpublished`; a mixture of
matched and unpublished means `partial`. Results are canonical, detached and immutable. They are
observations, not write authority, proof of source bytes executing remotely, or runtime readiness.
The next effect boundary must fetch current metadata with captured authority and bind the exact
release and protected original before any activation. D2030 and full deployment acceptance remain
pending. See the [reconciliation evidence](../plans/migration/evidence/07.2-provisioning-function-reconciliation.md).

## Bounded current-set comparison

`createProvisioningFunctionReconciler` captures the release manifests, HTTP effect and owner
lifetime. The original setup read and function-list request start independently in parallel.
The setup read also refreshes project authority and the protected origin. The final result must
match the expected origin UUID/time, complete setup/project identity, original deployment intent
and captured function artifact set. Only the protected remote receipt set feeds the comparison;
a caller-supplied or locally recovered receipt cannot substitute for it.

A missing preparation remains `not_found`. An incomplete protected receipt set remains
`recovery_required`, distinct from malformed metadata, scope mismatch, denied authority, timeout
and cancellation. The bounded HTTP lifetime covers both reads and retires sibling work on failure.
A final owner/caller check after transport completion prevents publishing a comparison after
retirement during the outer asynchronous continuation. A negative control removing that check
proves the dedicated timing regression rejects its absence.

These are current observations across separate service reads, not an atomic provider snapshot
or activation authority. No function upload, metadata write, deletion or local progress write
occurs. Exact current SQL history and external stale-writer behavior still require the later
activation boundary. Matching metadata still requires runtime verification. D2030 and full
provisioning acceptance remain pending. See the
[reconciler evidence](../plans/migration/evidence/07.2-provisioning-function-reconciler.md).

## Durable original publication progress

The format-one staging record gains an optional `publication` object. Absence means no claim;
`dispatched: true, matched: false` preserves an uncertain original attempt; `matched: true`
records that the complete current metadata set was observed matching its original receipts.
Publication progress requires all ten valid receipts. This is an additive stored shape: records
without it remain readable and unchanged. Earlier strict readers refuse the added field instead
of loading and erasing it. Stale or concurrent merges preserve dispatch and matched history in
either order. That history never proves current runtime readiness or grants another dispatch.

`claimPublication` refreshes current project authority, original scope and remote staging. A
loaded publication marker returns no permit. Before a fresh claim, all ten receipts must exist
and a current function-list read must classify the complete set as unpublished. Partial, matched,
unknown and diverged observations refuse a fresh claim with `recovery_required`. The exact whole-
record compare-and-swap write uses the existing transaction guard: original UUID/time and claim,
installation identity and complete application ledger are checked under the migration lock.
Only that invocation's exact commit acknowledgment can return a publication permit. A lost reply
preserves uncertainty; a new owner reads the existing marker without another claim.

`observePublication` obtains its function-list response directly from the bounded Management
transport. Only a complete current match for the already claimed original can record matched
history. It rechecks metadata even when history already says matched. A lost observation reply
recovers the committed history without another write. Caller/owner retirement after transport
cleanup is checked again before returning mutation results. `recovery_required` remains distinct
from a retryable transport error and carries no upstream diagnostics.

Browser recovery stores this same strict record only after transaction completion. It does not
mint remote publication authority. Current function reads and the guarded SQL commit are separate
provider operations; the database lock does not fence unrelated external deployments. This
increment adds no bulk metadata PUT, runtime probe or upgrade activation path. D2030 remains open.
See the [publication progress evidence](../plans/migration/evidence/07.2-provisioning-function-publication.md).

## Complete-set publication transport

`createProvisioningFunctionPublisher` captures the release manifests, HTTP effect, local store and
owner lifetime. It refreshes the protected original and merges its exact remote receipt set into
local progress before deciding whether to claim. Newer local dispatch history vetoes a new attempt;
it never provides positive authority. The payload requires all ten original receipts with known
entry-point/import-map/compiled-bundle metadata, including a map path when maps are enabled.
Unknown execution metadata fails before consuming a publication claim.

The fixed `PUT /v1/projects/{ref}/functions` body contains the canonical ten entries with their
original IDs, slugs and versions, catalog gateway settings, ACTIVE status and known original
bundle metadata. Known creation timestamps use the shared instant conversion; absent timestamps
and unused map paths are omitted. The code never increments the version returned by bundle staging,
substitutes a local source checksum for the provider bundle hash, accepts a partial caller list or
deletes unrelated functions. The descriptor alone is not a permit.

The [bulk endpoint reference](https://supabase.com/docs/reference/api/v1-bulk-update-functions)
documents an idempotent metadata update with explicit versions. The
[deployment announcement](https://supabase.com/changelog/33720-deploy-and-update-edge-functions-using-the-management-api)
describes collecting bundle-only receipts before the atomic bulk metadata update. These documented
properties are not measured runtime atomicity, stale-writer fencing or upload idempotency. The
implementation currently issues one application PUT per fresh claim and does not automatically
replay a loaded marker. An unconfirmed outcome without a current complete match remains
`recovery_required`; supported replay/recovery still needs its separate proof.

The fresh claim and local marker commit precede the PUT. A valid complete reply is followed by a
fresh current-set read through the guarded coordinator before remote matched history and local
recovery are committed. Loaded claims, lost PUT replies and lost observation replies reconcile
current metadata without another PUT. Malformed/partial replies never record success. The bounded
owner/caller/store lifetime retires all work and rejects late results, including retirement during
outer HTTP cleanup. Tokens remain transient; no raw provider diagnostics enter persisted state.

Browser fixtures exercise native fetch/JSON serialization and real IndexedDB reloads against routed
synthetic service responses. They do not measure hosted CORS, provider metadata/bundle atomicity,
network-stack retransmission or runtime behavior. D2030 remains open. The following boundaries
implement service settings, privileged key reads and guarded Vault initialization. First owner,
production composition and executable runtime verification remain required. See the
[publisher evidence](../plans/migration/evidence/07.2-provisioning-function-publisher.md).

## Initialized function runtime observations

The complete-set artifact builder now computes a fingerprint from the canonical manifest of all ten
unsealed bundles. Each bundle must contain exactly one runtime placeholder. The builder embeds that
fingerprint into every bundle, then measures the final upload bytes with the unchanged artifact-manifest
format. `function-runtime.json` binds the fingerprint to that exact final manifest. A changed service
changes the complete fingerprint; source or byte-size mismatches prevent binding it to a setup original.
This preserves existing durable manifest contracts and avoids treating a self-reported version alone
as a source-integrity check.

Each entrypoint installs its private runtime handler after its existing configuration and required
initialization succeed, including image decoder initialization. A fixed GET route at the service's
`/__eb_runtime` suffix requires the current default secret key in `apikey` and a canonical UUID in
`x-eb-runtime-nonce`. The response contains only strict format/service/build/project/function/version/
nonce observations. The function/version comes from validated provider deployment context, bound to
the configured project. The route has no browser CORS permission and uses `Cache-Control: no-store`.
It accepts no query, body or alternate method, performs no business operation, and cancels unused bodies.
Normal routes receive the original request unchanged.

Unsealed source, missing or inconsistent deployment metadata, or unavailable probe credentials cannot
return a successful runtime observation. Missing probe metadata alone does not disable ordinary service
operations. In particular, owner recovery still initializes without a project secret key; only its private
probe is unavailable in that case. A service that fails its original initialization continues through its
existing unavailable handler, so it cannot claim initialized runtime identity.

The provider documents `DENO_DEPLOYMENT_ID` as project/function/version context and modern secret keys
in the `apikey` header. Its current header reference describes API-key compatibility at the gateway.
The existing per-service JWT flags remain unchanged. These references guide the implementation, not a
claim of measured managed gateway behavior. See the [environment reference](https://supabase.com/docs/guides/functions/secrets)
and [authorization reference](https://supabase.com/docs/guides/functions/auth-headers).

The new `bun run check:function-runtime` gate executes the actual built artifacts under local Deno
with synthetic configuration, isolated cache/environment, loopback-only runtime network permission and
bounded owned subprocesses. All ten initialized services, missing-deployment cases, failed initialization
cases and owner recovery without probe credentials are exercised. This verifies local initialization and
wire behavior, not managed routing/JWT enforcement, live database access, email delivery or instantaneous
complete-set activation. The bounded fresh remote reader and current sign-in/bootstrap remain next.
See the [executed evidence](../plans/migration/evidence/07.2-provisioning-function-runtime.md).

## Complete-set runtime reader

`createProvisioningRuntimeReader` is a privileged read-only boundary. Its captured release binding
must match the caller-known original artifact manifest before network access. Current project/origin,
complete staged receipts, exact published metadata and default project keys are read afresh. Stored
publication progress does not substitute for current metadata. Ten unique canonical UUID nonces bind
fixed private GETs to their individual services; the shared route helper is also used by handlers.

All ten probes start concurrently. Each request carries only the current secret apikey and its nonce,
uses no-store and no cookies/referrer, refuses redirects, and accepts at most 4 KiB of JSON within a
bounded deadline. Body, upload flags, user tokens and alternate destinations cannot enter this purpose.
Success requires exact service/build/project/function UUID/version/nonce correlation. Provider
errors remain sanitized and distinguish unsupported capability, changed evidence and retryable reads.

After every function matches, a second fresh read must still find the same original, complete matched
publication metadata and unchanged default keys. The reader returns detached public observations and
merged stage history, never keys or tokens. It performs no mutation and records no readiness flag.
Caller/owner retirement, including during final cleanup, suppresses delivery; operation cleanup retires
outstanding requests. These separate observations cannot establish a transactional deployment snapshot,
future readiness or activation atomicity. Managed gateway/runtime acceptance remains separate from
local transport fixtures and actual local Deno execution. See the
[reader evidence](../plans/migration/evidence/07.2-provisioning-runtime-reader.md).

## Resumable service configuration

`createProvisioningServiceCoordinator` binds settings to the exact protected original, claimed
project and creation build. It reads original authority and both settings concurrently. Only the
required setting is projected; unrelated Auth configuration, including provider credentials, is
never returned or stored. Missing or malformed fields are refused. Explicit null remains unknown,
and only literal true establishes the configured state.

Configuration refreshes original authority before each needed fixed PATCH: Auth receives only
`disable_signup: true`, Realtime only `private_only: true`. Already configured settings are left
alone. After all changes, both settings and the original are read again; an unconfigured setting
returns `recovery_required`. D2034's regression prevents returning a stale configured sibling.
These separate service requests establish observations, not an atomic guarantee against external
changes after a read. Runtime identity and private-channel tests remain separate acceptance gates.

The [Auth update contract](https://supabase.com/docs/reference/api/v1-update-auth-service-config)
returns 200 JSON; the [Realtime update contract](https://supabase.com/docs/reference/api/v1-update-realtime-config)
returns 204 without content. Neither acknowledgment alone establishes the final state. The shared
bounded HTTP boundary now supports PATCH and checks a 204 response with a zero-byte stream bound,
including cancellation and timeout. Native Chromium and WebKit expose an empty readable stream,
so checking that the body property is null would reject valid responses (D2035). Any delivered
content is refused without parsing or retaining it. Other JSON responses retain their existing
bounded decoding, clearing, destination checks and stable error projection.

A lost reply is recovered by reading current state on the next explicit call. Only settings still
requiring change are patched; the call performs no automatic retries. Concurrent tabs can repeat
the same fixed desired patch, and each must read current settings afterward. This does not claim
exactly-once transport or provider transactional isolation. No readiness flag or configuration
response is persisted. Owner/caller retirement and one bounded operation deadline suppress stale
results, including retirement during final HTTP cleanup.

The current provider reference allows null for the required fields returned by both GET endpoints:
[Auth configuration](https://supabase.com/docs/reference/api/v1-get-auth-service-config) and
[Realtime configuration](https://supabase.com/docs/reference/api/v1-get-realtime-config). Browser
fixtures include synthetic CORS responses and do not establish authenticated Management access.
D600, D1833 and D2030 remain open. See the
[executed evidence](../plans/migration/evidence/07.2-provisioning-service-configuration.md).

## Privileged current key discovery

`createProvisioningKeyReader` is exported only through `platform/server/provisioning-key-reader`.
Repository import boundaries prohibit ordinary browser modules from importing it. It captures the
build/effects/lifetime, validates the expected original and starts current project, protected-origin
and fixed Management key reads concurrently. Current authority must match the exact setup/project,
origin nonce/time and creation build before the result can return. These separate reads do not
constitute an atomic provider snapshot or authorize a subsequent write.

The existing scoped Management request builder supplies
`GET /v1/projects/{ref}/api-keys?reveal=true`. The
[key endpoint reference](https://supabase.com/docs/reference/api/v1-get-project-api-keys) describes
modern and legacy entries with optional nullable key material. Setup selects exactly one modern
publishable and one modern secret entry named `default`, matching the names already used by the
hosted runtime configuration. Additional named keys are permitted and ignored. Missing, renamed or
duplicate defaults require recovery; order and legacy entries cannot choose an alternative silently.
Masked, absent or malformed selected material is refused. A customized default secret JWT template
is unsupported by this initial setup boundary and is refused rather than presumed to have the
built-in service role. Actual service authorization still comes from the operation using the key.

The existing secret-key schema is shared unchanged through the portable core provider contract;
server imports remain compatible. Only the selected key pair is projected. Unrelated descriptions,
hashes, templates and key material are discarded. The pair is immutable and transient inside the
privileged setup boundary, never a public connection or setup-progress value. Every call reads keys
again, so rotation is not hidden by a cache. No key is created, renamed, rotated or persisted by this
reader, and no new hosted endpoint is introduced here.

The existing bounded HTTP layer owns destination/redirect checks, response size/UTF-8 validation,
byte-buffer clearing and stable errors. Current caller/owner retirement is checked after outer HTTP
cleanup before secret material can return. This controls result delivery and references; immutable
JavaScript strings cannot promise physical memory erasure. Privileged composition must consume the
pair only for the original-bound setup action and release it afterward. Ordinary browser storage
receives only the separately validated public connection metadata.

The [current API key guide](https://supabase.com/docs/guides/getting-started/api-keys) documents
modern publishable/secret roles and named runtime key dictionaries. The reader is a local privileged
module, not a browser workaround for D600. Guarded initial Vault configuration is implemented below.
Deliberate first-owner handling, production composition and authenticated runtime acceptance remain
required. See the
[executed evidence](../plans/migration/evidence/07.2-provisioning-key-reader.md).

## Guarded initial Vault configuration

`createProvisioningVaultCoordinator` is a privileged server module. It concurrently reads current
original/project authority and default keys through the existing key reader, plus a credential-free
SQL logging preflight. The exact positive preflight must arrive before any secret is sent as a SQL
parameter. The commit uses only fixed build-owned SQL and bound JSON values. Current original
nonce/time/setup/project, hosted installation and the entire ordered migration ledger are checked
under the shared setup transaction lock before configuration can change. Logging is checked again
inside that transaction. Credentials never enter SQL text or a public result.

The transaction takes the existing hosted-dispatch mutex. If configuration exists, project reference,
publishable key and actual decrypted Vault content must match the current pair. A match is readback
only: active flags, schedule identifiers, failure state, Vault identity and credential remain unchanged.
Any mismatch or absent decrypted content yields an explicit recovery-required result. Initial setup
does not silently rotate a key or disable an existing working instance.

For an absent configuration, the identity serialization row is locked and must have no recorded
first owner. The existing `eb_private.fn_hosted_dispatch_configure` then creates the nonsecret Vault
placeholder and updates its value inside the same transaction. Final SQL readback requires the exact
project/public key/decrypted secret and disabled initial scheduling with no cron identifier. A failed
write or false helper acknowledgment rolls back all rows. A previously provisioned instance without
configuration is a recovery case, not a fresh installation.

Only a strict committed configured result returns nonsecret original/public-key evidence. Lost
responses and owner retirement retain uncertainty; the next explicit call repeats the guarded
transaction, which observes an exact existing configuration without replacing it. There is no
automatic retry, local readiness flag, browser secret storage, new hosted endpoint or scheduler
activation. Current key reads and database commits are separate services, so a later external key
rotation still requires its explicit recovery/rotation flow and executable runtime verification.

The [Vault API](https://supabase.com/docs/guides/database/vault) supplies encrypted storage and
controlled decrypted access. Local SQL tests use the existing synthetic Vault facade to prove
transactions, permissions and control flow; they do not prove hosted encryption or provider logging.
The [executed evidence](../plans/migration/evidence/07.2-provisioning-vault.md) distinguishes those
boundaries. D600/D1833, D2030, production composition and complete setup acceptance remain pending.

## Protected first-owner reservation and attempt recovery

`createProvisioningFirstOwnerJournal` is a privileged server module. A strict intent binds a request
UUID, canonical email, original nonce/time and exact setup/project. Preparation reserves the live
instance UUID and a database-generated v4 Auth UUID, once. Passwords, credential digests, Auth responses
and elevated keys are excluded from durable records. A record also retains its server creation time,
a dispatched marker and optional historical provisioning time.

Fixed SQL runs through the existing private invoker bridge with bound values. Both preparation and
claim check the exact protected original, hosted installation and complete ordered build ledger under
the shared setup lock, then lock the identity serialization row. Preparation lazily adds one ordinary
nullable jsonb column to private setup metadata; the 1,014-byte creation initializer stays unchanged.
A fixed catalog read supports older originals without that column. SQL NULL is distinguished from
corrupt stored JSON null, and malformed or incompatible metadata is refused without replacement.

Preparation is repeatable for the same intent and reserved identity. A conflicting intent, changed
instance or unrelated existing first owner requires recovery. Previously recorded same-owner
provisioning synchronizes the historical timestamp only after dispatched history. It never re-grants
membership. Stale local or remote observations cannot erase dispatch or completion history, substitute
a reserved identity or replace a completed timestamp.

Only an exact fresh compare-and-swap commit may return a new account-creation permit. The claim
refuses an existing reserved Auth UUID or prior first owner. Competing claims produce at most one
permit. A loaded dispatched marker permits reconciliation of the original UUID only; it never permits
a second account creation. Lost replies remain uncertain and a resumed call reads the original
journal. A current read and a guarded claim are separate steps, so only the guarded result authorizes
creation. Bounded ownership checks also suppress success after final transport cleanup.

The original journal increment did not send Auth requests or finalize owner membership. Finalization
is now implemented below; privileged Auth transport remains pending. Confirmed Auth refusal and
unknown dispatch with an absent account still need an explicit supported recovery path; the journal
must not be treated as a complete user-facing retry flow. Subsequent work must verify disabled signup,
create only the intended email-confirmed identity with private correlation metadata, and check that
identity inside the same transaction as final owner provisioning. Historical completion remains
separate from current sign-in and membership. No new endpoint, application migration, public readiness
record or browser secret store is introduced. See the
[executed evidence](../plans/migration/evidence/07.2-provisioning-first-owner-journal.md).

## Protected first-owner finalization

The journal's `finalize` operation uses fixed SQL with the same original/full-ledger guards and identity
serialization lock as reservation. It requires an exact dispatched record and current instance. Before
a new grant, the reserved Auth UUID must have the intended email, confirmed email status, no deletion
or current ban, an active projected user and exact private `essential_budget_setup_owner` metadata
containing requestId, originId and instanceId. User-editable metadata cannot authorize provisioning.
Auth correlation and lifecycle changes use existing identity serialization triggers, so the check and
`fn_provision_first_owner` grant occur inside one transaction.

The transaction reads back the initial administrator role and identity history, then writes and checks
the exact completed journal. A failed write or false acknowledgment rolls back the entire initial grant.
A different historical owner, changed reservation or conflicting completed timestamp is refused.
Already recorded same-owner history returns the original receipt without re-granting membership,
even after later demotion or account deletion. Historical success does not assert current access.

The coordinator requires a nonnull committed completion receipt and binds it to the immutable reserved
identity. A stale CAS requires fresh recovery. Lost replies and retirement cannot publish unconfirmed
success; the next explicit call reads the completed record and repeats the guarded observation.
No password, Auth response or elevated key is stored or returned. This module does not create Auth
accounts, verify sign-in, activate hosted scheduling or provide a production endpoint. See the
[executed evidence](../plans/migration/evidence/07.2-provisioning-first-owner-finalization.md).

## Privileged first-owner account creation and readback

`createProvisioningFirstOwnerCoordinator` captures strict original intent, optional transient password,
build, configuration and effects. It prepares the protected journal first. Completed history returns
through guarded finalization without keys or Auth access. Otherwise current-original key discovery and
Auth signup settings are read concurrently. Public signup must be confirmed disabled before Auth work
and refreshed again immediately before a new claim. These are current provider observations, not an
atomic cross-service lock against later external setting changes.

The coordinator reads only the reserved Auth UUID. A loaded dispatch marker allows exact-ID
reconciliation and guarded finalization; an absent account remains recovery-required. An existing
account cannot be adopted through an undispatched reservation, even if its metadata appears to match.
A valid transient password is required before claiming. Only a fresh committed journal claim permits
one application POST to the fixed privileged Auth create endpoint. A null claim recovers current
progress and never substitutes a locally constructed permit.

The payload contains only reserved ID/email, the transient password, email confirmation and private
`essential_budget_setup_owner` correlation. The shared service exchange validates fixed destinations,
rejects redirects and bounds response bodies and deadlines. Modern project secret keys remain inside
the server module. Successful creation requires matching ID/email, authenticated role, confirmation
and exact private marker. An uncertain or refused POST can trigger one exact-ID read, never a second
POST. A matching account then uses the existing guarded SQL finalizer, which rechecks current Auth
identity and lifecycle inside the grant transaction. Lost final replies recover historical completion.

The nonsecret result contains the completed record and `passwordOutcome`: `accepted` only after an
exact successful create acknowledgment; `unchanged` when recovering an existing account or completed
history; `uncertain` after an unconfirmed create reply followed by exact-ID reconciliation. Recovery
never claims that a newly supplied password replaced an existing password. Ordinary sign-in and current
bootstrap access still need separate verification. Passwords are neither stored nor included in results.

Provider input refusals remain distinct from capability/rate-limit errors. Duplicate identities and
unresolved creation outcomes require recovery; no unrelated account is adopted or reset. Confirmed
refusal and unknown dispatch with an absent account still need explicit supported remediation before
complete user-facing acceptance. The module does not reset its durable marker, retry an Auth POST,
create a public endpoint or claim managed custom-ID/idempotency proof. The provider documents
[privileged account creation](https://supabase.com/docs/reference/javascript/auth-admin-createuser)
and [ID-based readback](https://supabase.com/docs/reference/javascript/auth-admin-getuserbyid).
See the [executed evidence](../plans/migration/evidence/07.2-provisioning-first-owner-auth.md).

## Explicit first-owner replacement and retired history

The protected journal now supports deliberate replacement of an uncompleted reservation. The caller
selects a different request intent bound to the same original/setup/project, optionally correcting the
intended email. The transaction reserves a new server-generated Auth UUID. It never clears the old
dispatch marker, reuses the retired identity for creation or grants an Auth dispatch permit.

The existing setup transaction verifies the exact original, full hosted ledger and current instance,
then locks identity state. Current progress must exactly match the expected original, with no completed
first owner, administrator or existing Auth row for the old reserved UUID. An existing account directs
recovery of that original; it is not silently replaced. New and old request IDs cannot already be
archived. The transaction lazily creates a private permanent history table with a strict UUID primary
key and nonnull JSON record, validates its shape, and revokes all client/service-role table access.
It archives the old record with server retirement time and writes a new unclaimed reservation. Exact
readback of both records precedes success; failed or false writes roll back both changes.

A lost response replays against the exact new intent and archived prior identity. It returns the same
new UUID, including later observed progress, without another allocation. Archive reads remain bound
to the current original/request/instance and distinguish absence from corrupt JSON null. Known newer
history cannot regress. Completion of a first owner prevents further replacement. A successful replay
of an earlier replacement can still observe the already-completed new owner without changing roles.

Identity serialization orders an in-flight Auth insert against replacement. If insertion commits first,
replacement observes that account and refuses retirement. If replacement commits first, a late old Auth
request may leave an unclaimed account, but old claims/finalization cannot act on the different current
journal. Existing accounts and passwords are never reset or deleted by this operation. The initializer,
application migrations and financial backup content stay unchanged; this is private setup metadata.

The API reads a retired attempt by known request UUID and discovers bounded pages from the current
original. Each page exposes at most thirty entries plus a nullable continuation cursor. Fixed SQL reads
at most thirty-one archive rows in descending canonical retirement time and UUID order; the extra row
only indicates another page. A continuation reads strictly older coordinates, avoiding offset shifts
when a newer attempt is archived. New entries require refreshing the first page. This is not a frozen
multi-page snapshot, and cursor data does not confer authority or select an owner.

Every returned envelope must match its actual table key, current original/setup/project and live
instance. All returned records, including the sentinel, pass strict archive parsing and ordering checks;
malformed or mismatched evidence is refused. A missing history table means an empty initial page for
older installations, but disappearance during continuation requires recovery. Reads are bounded by the
existing caller/owner lifetime and transport limits. No archive is changed by discovery. See the
[history evidence](../plans/migration/evidence/07.2-provisioning-first-owner-history.md) and
[replacement evidence](../plans/migration/evidence/07.2-provisioning-first-owner-replacement.md).

The journal also supports deliberate completion of a selected archived attempt, including a late
original account that now owns the intended email. It requires a previously dispatched archive from
the same original/setup/project/instance, a different current request and Auth ID, and an uncompleted
current reservation. The whole selected archive, including retirement time, is captured and re-read
exactly before submission. Known newer current dispatch history is retained, never cleared.

The guarded transaction rechecks the original, full hosted ledger, live instance, exact current record
and exact selected archive under the existing identity lock. A different completed first owner blocks
selection. For a new grant, the existing shared completion logic checks the selected Auth ID, email,
confirmation, private setup marker and active Auth/projected user before calling the one-time owner
function. It archives the superseded active reservation, records the selected completion and verifies
both archives plus the active record before success. Failed or false writes roll back the entire
transition. The selected archive is never overwritten and stays visible in history; completion belongs
to the active record. A current reservation with an existing account may be superseded explicitly,
without deleting or resetting either account or password.

Replay requires the same selected archive, the superseded archive matching prior progress, and the
active completed selected record matching persistent first-owner identity/time. It returns the same
receipt without another account or role grant. A matching historical owner can also be recorded after
an earlier external completion. Neither path re-promotes a later-demoted owner or recreates a deleted
account. Current sign-in and bootstrap access remain separate requirements. Results after caller/owner
retirement are suppressed, including transport cleanup. No selection authorizes an Auth retry.

This completes the protected prior-selection transition locally, not production composition or guided
recovery. See the [selection evidence](../plans/migration/evidence/07.2-provisioning-first-owner-selection.md).

## Discovery and target verification

Organization project pages validate their requested offset and limit, exact counts,
unique project references and progress through every page. The API's maximum of
100 items is a page size, not an application project quota. A changed count,
duplicate reference, incomplete page or foreign organization fails the traversal.
API offset pagination does not establish a transactional snapshot: equal-count
concurrent changes can still occur. Discovery supplies candidates only.

Only a complete collection may yield a candidate. A matching name in multiple
projects is ambiguous. A branch, removed project or wrong region is refused.
Absence means not observed; it never means the original creation did not occur.
A unique candidate still requires a direct project read and an independent check
of current Management authority and creation ownership before any privileged write.
Do not adopt an existing project or migrate its data based on a name match.

## Management read boundary

`createProvisioningManagementReader` in `packages/platform` exposes organization
listing, organization plan, available regions, complete project discovery, exact
project reads and requested-service health. It accepts a transient scoped token for
each operation. The token prefix and input shape do not establish permission; the
service must authorize every request. The reader retains no credential in its public
object or results. Public projection discards service diagnostics and unrelated data.

Requests are constructed only for fixed HTTPS Management endpoints. Callers cannot
supply arbitrary destinations, bodies, methods, size selections or project filters.
Project discovery requests every status in creation order and follows all pages.
Redirects, changed response URLs, unexpected statuses/content types, oversized bodies,
invalid UTF-8 and malformed JSON are refused. Requests suppress cache, cookies and
referrer forwarding. They use the existing interruptible request and bounded-body
helpers; response byte buffers are cleared after decoding.

One deadline covers each complete operation, including every project page. Caller
cancellation and timeout remain distinct, and cancellation is checked again before
returning a completed projection. Uncooperative fetches are interrupted; their late
responses are canceled. The reader performs no automatic retries or writes. Stable
public errors omit upstream bodies, messages and credential-bearing cause chains.

Organization plans may be unknown; a missing plan never implies free usage. Regions
come from current discovery with explicit unavailable reasons. Health requires all
five requested services (Auth, database, REST, Storage and Realtime), exactly once,
with current status fields. Deprecated healthy booleans do not override those fields.
Health does not establish invite-only configuration, ownership or completed setup.

## Atomic public setup storage

`openProvisioningProjectStore` uses a separate IndexedDB database and the existing
platform IndexedDB ports. Prepare, claim and observation use read/write transactions
on the same object store. A claim returns only after transaction completion, and only
one competing tab receives it. Request success alone never grants dispatch. Reads and
resume listing validate stored records and their keys; corrupt evidence is retained.
No operation deletes an original or resets its dispatch marker.

Preparation captures exact intent before waiting. Repeating it preserves a known
original. A claim requires an existing matching intent. Observation requires a real
project identity and a prior dispatch marker; conflicting identity or intent is refused.
Stored/public results are detached and frozen. No credential or credential digest is
accepted by the public record shape.

Owner retirement, caller cancellation, database closure and version changes invalidate
operations. Open and transaction waits are bounded. Aborted writes grant no claim; if
a commit succeeds but its acknowledgment is lost, reload retains the marker and refuses
a second claim. The store never infers rollback merely because abort was requested.
Strict durability is requested. This is a durability hint, and the browser tests do not
simulate power loss. See the [IndexedDB transaction contract](https://www.w3.org/TR/IndexedDB/#transaction-durability).

Exclusion applies to cooperating tabs using this browser profile's store. It is not a
cross-device lock, proof of remote project creation, or a substitute for the forthcoming
server version/upgrade ledger. Clearing browser data does not delete a hosted project.
Recovery on another device must inspect authorized remote state. An uncertain creation
must not be replayed solely because its public local progress is absent.

## Refreshed service contracts

The public Management OpenAPI snapshot was retrieved on 2026-11-17 UTC
(2026-11-16 local planning date), SHA-256
`a6f60730993a7b13fd65d44f3001a7781e223865a12e5bce0685454e048db577`.
It describes 116 paths. The raw snapshot and credential-free preflight observations
are local evidence in `.local/provisioning-contract/`.

The current project API uses `ref` and `organization_slug`; their deprecated ID
aliases do not substitute for those fields. Creation selects `region_selection`
using a discovered code and omits `desired_instance_size` to avoid requesting a
larger instance. Organization plan and explicit cost consent remain coordinator
preconditions; omission of instance size alone is not proof of free usage.
No project-creation idempotency key is documented. See the
[current OpenAPI contract](https://api.supabase.com/api/v1-json) and
[project creation reference](https://supabase.com/docs/reference/api/v1-create-a-project).

Migration submission's `Idempotency-Key` tracks migration history; it must not be
treated as a guarantee that SQL executes once. The earlier
[hosted preflight](../plans/migration/evidence/00.3-hosted-preflight.md) measured
repeat SQL execution with one history row. Resume must verify the application's
build-owned migration ledger and schema invariants before retrying. The
[migration reference](https://supabase.com/docs/reference/api/v1-apply-a-migration)
does not replace that observed behavior. Existing data still requires a fresh
verified backup before migration.

The first owner follows the [identity bootstrap contract](identity-bootstrap.md):
disable public signup and verify it, deliberately create the intended Auth account,
then use the protected one-time owner transaction. An observed project is not a
working group until runtime, version, ownership and ordinary sign-in checks pass.

## Outstanding runtime boundary

D600 remains open: the Management API preflight does not allow the static app's
origin. Credential-free checks were repeated during this increment, with the
Supabase website origin as a positive control. No authenticated service access or
project mutation was performed. Portable contracts and local effects can proceed;
they do not establish a deployable browser setup path. No application server,
unapproved credential proxy or desktop prerequisite is introduced.

Protected credential storage, production composition, complete function-set
activation, upgrade fencing, cancellation, first-owner setup and actual managed
acceptance remain explicit subsequent work. Native storage and desktop validation
stay deferred while the website/PWA track proceeds.
