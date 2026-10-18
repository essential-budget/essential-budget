# Database foundation and migration boundary

Status: phase 02.1 structural baseline and 02.2 identity/bootstrap are complete
for their recorded database/hosted scopes. The 02.3 continuation now has thirty shared
migrations and two hosted migrations containing 67 application tables, four
private tables and seventy-two routines. Authorized budget metadata, account, category, flow, manual transaction, occurrence override and resolution/restoration commands exist; the complete phase 02 security gate remains pending. Table structure does not prove feature or adapter acceptance.

## Selection and application

`supabase/migrations.json` pins PostgreSQL 17 and every migration's ID, scope,
relative file and SHA-256. `scripts/database-inputs.ts` rejects unlisted/missing
files and checksum drift. The pure migration policy validates order and identity,
selects shared files locally and shared plus hosted files online. The Auth integration has an explicit hosted-only entry. Vault, cron, network,
Storage and Realtime additions must enter this manifest explicitly in their owning
slices.

The transaction takes one advisory lock before initializing `eb_private` and its
installation/migration ledger. It rejects an unsupported database major, wrong
target, unknown history, ordinal gaps and changed checksums. Each applied record
contains ID, ordinal, scope, checksum and commit time. Repeat application skips
the original SQL and preserves its receipt. Concurrent repeats serialize; failed
DDL rolls back with its ledger changes. Nested SQL is quoted as data inside the
wrapper, including embedded dollar delimiters and quotes.

Pending migrations refuse populated application tables, except the build-owned
currency catalog. This is deliberately an initialization/replay boundary.
Upgrading existing data remains blocked until phase 05 supplies a fresh verified
backup and the approved automated upgrade protocol. There is no command here
that connects to an arbitrary or production database. Test/type commands create
their own network-isolated disposable PostgreSQL instance, verify its identity
before operations and remove it afterward.

## Current SQL scope

| Migration                | Implemented responsibility                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `0001_foundation`        | Shared extension, bounded scalar domains, UUIDv7, users, instance membership, settings and currency relation      |
| `0002_currencies`        | All 162 supported currency codes and precision counts from the pinned formatting runtime                          |
| `0003_budgets`           | Budgets, access, ordering, invitations, minimal access audit, accounts, categories, flows and schedules           |
| `0004_financial_records` | Occurrence patches, history snapshots, resolved/deleted positions, transactions and durable source identities     |
| `0005_preferences`       | Retained planner/display/reasoning preference corrections; initialization only                                    |
| `0006_files_assets`      | Object/staging/deletion metadata, recovery generations/current pointers/pins, personal themes/icons and revisions |
| `0007_banking`           | Connections, external accounts, import batches, normalized bank transactions and sync checkpoints                 |

The remaining migration responsibilities are:

| Migration               | Implemented responsibility                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `0008_product_evidence` | GTIN checksum domain, bounded exact quantities, scoped product facts/pairings/names and untrusted package observations |
| `0009_receipts`         | Receipts, batches, images, lines, posting composition, match dismissals, mappings/rules and revision-bound proposals   |
| `0010_shopping_recipes` | Lists/items, membership references, closeout facts, recipes/ingredients and primary-image uniqueness                   |
| `0011_jobs_revisions`   | Scope revisions, committed receipts, identifier-only changes/tombstones, delivery intents, jobs/attempts/schedules     |
| `0012_notifications`    | Recipient preferences/kinds, inbox, durable deduplication, opaque push-secret references and delivery outcomes         |

Migrations `0013_identity` and `0014_hosted_identity` add the private identity
control row, local initialization, deliberate hosted owner provisioning, Auth
projection/session checks, last-active-owner guards and bootstrap. The
[identity contract](identity-bootstrap.md) records exact grants and lifecycle
limits. Auth hooks are installed only by the hosted manifest selection.

Migrations `0015` through `0032` add explicit schema/object privileges, two-level
category guards, exact canonical numeric input/storage, permanent currency locking,
transfer coherence, acyclic receipt links, occurrence/source-pair membership,
complete retained history snapshots, a private typed history mapper, consistent
authorization/lifecycle lock ordering, transactional budget metadata commands and
authorized account writes with exact final aggregates, category metadata/tree
and flow aggregate/schedule commands, authoritative occurrence-date lookup and
time-zone-independent date-only mapping and atomic manual transaction/occurrence override/resolution/balance
commands with grouped change records. The [invariant contract](database-invariants.md) records
their scope, concurrency boundary and remaining command obligations.

`supabase/resource-inventory.json` lists every installed table/routine with its
scope responsibility and real test owner. The live catalog must match it exactly.
The [source-target reconciliation](inventory/schema-targets.csv) separately maps
all 355 observed objects to actual targets or explicitly pending protocols,
projections and platform replacements. It does not treat pending behavior as
implemented merely because supporting storage exists.

The only installed shared extension beyond built-in PL/pgSQL is `pg_trgm`, in
the explicit extensions schema. The UUID routine uses PostgreSQL 17's core
[random UUID support](https://www.postgresql.org/docs/17/functions-uuid.html)
as entropy and assembles the timestamp/version/variant fields specified by
[RFC 9562](https://www.rfc-editor.org/rfc/rfc9562.html#section-5.7).
The RFC example, timestamp limits, invalid variant, null behavior and 10,000
distinct generated values have real PostgreSQL evidence. This is not a promise
of strict ordering within one millisecond or across clock changes, nor a proof
that collisions are impossible. IDs are not credentials.

Money columns use bounded integer domains, dates use a supported date-only
range, and mutable roots have positive safe versions. Budget currency is explicit
with no USD default. Current account/category/schedule edges use same-budget
composite references. Schedules distinguish one-time/weekly/monthly shapes,
require recurring intervals and canonical distinct selections, and reject
invalid ranges/dates. History retains original occurrence identity and snapshot
fields when live references disappear. Ordinary history and transaction tables
have scope/date/search indexes; no partition tree is installed.

All application tables enable RLS and grant no client access. PUBLIC execution
and known hosted role defaults are restricted explicitly; per-schema defaults
cannot remove a global PUBLIC grant, as the
[PostgreSQL privilege rules](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html)
explain. Tests simulate explicit hosted table/function grants before migration
and verify their removal, plus RLS denial even after a temporary read grant.
No broad service-role bypass is introduced as an application API.

File metadata requires one owner namespace, declared image dimensions, permitted
MIME types, hashes and the 2 MB image limit. Same-owner foreign keys protect
personal images/selections. Recovery references prevent deleting pinned objects
or required bases. Historical file/recovery ownership deliberately survives live
owner deletion; confirmation and deletion protocols must still validate live
authority, actual bytes and retention. No immutable-metadata trigger, verified
archive generation or recovery pass is claimed by these tables.

Bank account IDs are connection-scoped, internal bindings are unique and
same-budget, and currency matches the budget. Source identities retain their
source-account namespace after live account deletion; legitimate identical
transactions remain distinct. A credential owner cannot disappear until the
connection is disabled and its opaque secret reference is cleared. No credential
value is stored in these relations. Import parsing, collision comparison,
pending/posted reconciliation, secret access and bank transport remain later work.

## Raw types and validation

`bun run database:types` initializes the disposable shared schema, reads
`supabase/catalog.sql` and updates `packages/platform/src/database.types.ts`.
`bun run check:database` independently reproduces that output and compares it
with the committed contract. The catalog interpreter rejects unknown scalar
types, malformed names and duplicate object/field identities.

Raw bigint/numeric values are exact text; SQL dates/instants are strings.
Routine results and array elements conservatively retain SQL nullability.
No-argument routines use `Record<string, never>`. Trigger functions stay in the
security inventory but are excluded from callable raw types. These are internal raw SQL
types, not a promise that a driver automatically returns the application JSON
shape. Both adapters still require validated mapping through shared money/date
utilities and G2 schemas before returning data to features.

## Remaining security and feature work

All structural families have targets and tests. The source-target reconciliation
retains every incomplete behavior and its owning phase. Exact payload schemas,
financial posting sums and their actor/scope/version protocols still need
commands. Budget metadata now has atomic authorization, versions and receipts. Historical actor/scope identifiers
in receipts, jobs and notices are intentional; their presence grants no access.
Job lease metadata does not implement claim fencing or provider reconciliation.
Notification rows do not prove authorized delivery. Quantity storage uses exact
`numeric(24,8)`; command boundaries must reject unsupported input precision
before assignment rather than relying on PostgreSQL rounding.

02.2 implements identity provisioning/bootstrap and atomic active-owner rules.
02.3 still owns the full resource policy matrix, controlled financial RPCs,
version/idempotency protocols and hostile authorized-client invariants. Category depth/cycles, transfer coherence, the durable currency lock and private
exact-input parsers now have scoped database implementations and tests. Complete history snapshots and the private typed history mapper are now enforced
by `0022_history_snapshots`. Financial RPC wiring and history/balance coherence
remain pending; private parsers do not establish an application input boundary alone. 02.4/02.5 own file/secret boundaries and complete translated search/error
behavior. The financial mutation smoke remains pending until real commands and
adapters exist. No schema or security phase gate is passed yet.
