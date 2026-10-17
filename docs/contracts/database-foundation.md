# Database foundation and migration boundary

Status: phase 02.1 in progress. The extended verified checkpoint contains seven
shared migrations, 34 application tables, two private migration tables and three
SQL routines. It is not the complete retained baseline or an authorized
application mutation API.

## Selection and application

`supabase/migrations.json` pins PostgreSQL 17 and every migration's ID, scope,
relative file and SHA-256. `scripts/database-inputs.ts` rejects unlisted/missing
files and checksum drift. The pure migration policy validates order and identity,
selects shared files locally and shared plus hosted files online. There are no
hosted-only files yet; Auth, Vault, cron, network, Storage and Realtime additions
must enter this manifest explicitly in their owning slices.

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
No-argument routines use `Record<string, never>`. These are internal raw SQL
types, not a promise that a driver automatically returns the application JSON
shape. Both adapters still require validated mapping through shared money/date
utilities and G2 schemas before returning data to features.

## Remaining work in 02.1 and later slices

Complete retained receipt/product evidence, shopping/recipes, notifications
and durable job/revision families. Reconcile
every source-object disposition against actual target relations and implemented
replacement routines. Add relevant constraints, generated types and meaningful
database tests as each family enters the baseline.

02.2/02.3 still own identity provisioning/bootstrap, atomic owner rules, explicit
resource policies, controlled RPCs, version/idempotency protocols and hostile
authorized-client invariants. Category cycles/depth, transfer semantics, immutable
currency after financial entry, exact fractional-input rejection, history/balance
coherence and complete snapshot validation are not proved by these structural
tables. 02.4/02.5 own file/secret boundaries and complete translated search/error
behavior. The financial mutation smoke remains pending until real commands and
adapters exist. No schema or security phase gate is passed yet.
