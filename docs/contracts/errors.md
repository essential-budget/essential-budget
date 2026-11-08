# Portable errors and translated messages

Status: phase 02.5 implementation in progress. Core envelopes, exact database
mapping, complete English/Spanish messages and dialog consumption are implemented.
Focused unit, PostgreSQL, HTTP-handler and actual managed checks pass, including
independent cleanup. The complete aggregate and final catalog-only follow-up
checks pass; all 50 pure files meet per-file 100%. Native bridge and shared mutation runtime
acceptance retain phases 03/04.

## Public envelope

`packages/core/src/errors.ts` owns `platformErrorSchema`, its inferred
`PlatformError` type, `platformError`, `errorRetryable` and `errorTranslationKey`.
The wire value is `{ code, parameters, retryable, requestId? }`. Codes come from
the shared domain enum. Parameters are currently an exact empty object: no
implemented operation needs interpolation. Future parameter additions require a
code-specific validated schema and matching translated variables.

The optional request ID is the canonical UUID from the validated initiating
request. An adapter never accepts correlation from database diagnostics. Missing
correlation is omitted; null and malformed IDs are rejected. Unknown keys,
diagnostic messages, details, hints and arbitrary entity/conflict payloads are
not part of this envelope. A future authorized conflict entity needs its own
explicit schema and current resource permission check.

`retryable` must agree with the code. Only `retry_later`, `image_unverified` and
`file_in_use` are eligible for a bounded retry. The flag does not schedule a
retry or prove that an external effect is idempotent. An uncertain write has
`transport_outcome_unknown` and `retryable: false`; reconcile the original request
before deciding whether to repeat it. No automatic request replay is introduced.

## Database and transport boundary

`packages/platform/src/database-errors.ts` consumes the trusted adapter's
SQLSTATE/message pair. PostgREST already exposes this as `code`/`message`; the
native bridge must preserve those fields in its private error response. Both
use the same mapping. This input is never an application response or log record.

Reviewed application errors require exact SQLSTATE/message pairs. Stable standard
SQLSTATEs classify dates, input constraints, dependencies, duplicates and known
transaction aborts independently of localized database prose. Unknown errors
become a sanitized unavailable result. Constraint names, DETAIL, HINT and raw
responses are discarded, including attacker-supplied correlation fields.

Resource denial remains denial without identifying whether a foreign resource
exists. Authorized version conflict and duplicate-request mismatch have distinct
codes. Membership, recovery enrollment and a personal provider credential remain
required states with distinct messages; bootstrap retains its separate typed
state union. A service database credential/access failure cannot claim that the
person signed out. Auth endpoint codes keep their separate current/legacy mapping.

A missing/malformed mutation response, connection exception or explicit unknown
completion state remains uncertain. Definite serialization/deadlock aborts are
eligible for bounded retry of the complete operation under runtime policy.
`transportFailure` also accepts explicit dispatch/cancellation state: cancellation
after a write was dispatched cannot establish rollback. Canceling a read or an
undispatched operation can return `cancelled`. Database timeout/cancellation by
itself does not establish a user cancellation.

Image HTTP services reuse the core envelope and exact shared application mapping.
The existing service-key versus user-session distinction remains. Their
immutable-file error uses its actual `23514` state; mismatched application pairs
do not masquerade as that domain failure. D190/D191 record the reviewed corrections; D192 records the final glossary correction.

## Translation and execution owners

Both catalogs cover every code with typed matching keys. `errorTranslationKey`
accepts validated local errors or the complete strict envelope and selects a
catalog key. Arbitrary thrown messages and malformed envelopes use the generic
translated failure. `StandardModalLayout` uses this shared selection, preserves
loading cleanup and renders the current language's message without diagnostics.

The modal's existing timeout is a UI deadline, not evidence of rollback. Phase 04
must connect request correlation, uncertain-outcome reconciliation, optimistic
state and retry decisions before financial feature flows can pass acceptance.
These schema/mapping tests do not substitute for native bridge, packaged desktop
or hosted adapter lifecycle evidence.

The mapping follows PostgreSQL's [stable error codes](https://www.postgresql.org/docs/17/errcodes-appendix.html),
[transaction retry requirements](https://www.postgresql.org/docs/17/mvcc-serialization-failure-handling.html)
and PostgREST's [database error fields](https://docs.postgrest.org/en/stable/references/errors.html).
