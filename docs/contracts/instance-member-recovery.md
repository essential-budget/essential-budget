# Instance member recovery

Status: the current-administrator target lookup, authenticated transport and scoped ownership are
locally verified. Protected temporary credentials, reset execution/recovery and mounted controls remain pending.
The [identity contract](identity-bootstrap.md#separate-ownership-and-lifecycle-rules) keeps member
reset separate from management-authority recovery of the instance owner. Email is optional.

The [bound Auth transaction contract](instance-member-reset-auth.md) now records released source,
an actual local Auth runtime and a repeatable 17-check transaction probe. It establishes a deferred
commit seam for password/session rollback and stale-original rejection. The production authority,
expiry, generation and recovery protocol still must be implemented before any reset control is mounted.
This local proof does not establish managed compatibility; hosted validation remains deferred.

## Current administrator target lookup

Hosted migration 0194 adds `fn_instance_member_lookup(jsonb)`, executable only by `authenticated`.
The hardened stable definer uses `search_path=pg_catalog`. A current active Auth session, current
instance membership and administrator role are required before request validation or enumeration.
A budget owner without instance administration has no lookup authority. Anonymous and service roles
receive no execution grant; no direct table privilege is added.

The strict portable request accepts only `email`. Parsing trims and lowercases one syntactically valid
address, preserving the 254-character limit without truncation. SQL accepts only that canonical form.
The response binds exact canonical email, actor ID and instance ID. Its status is `found`, `not-found`
or `ambiguous`. A found target contains only user ID, safe positive user/membership versions, canonical
email, instance role and active status. Parsed requests, results and targets are detached and immutable.
Strict schemas reject extra fields, malformed values and mismatched target addresses. Sanitized parser
errors retain no input, private fields or underlying cause.

Selection joins application users to current instance membership through the existing canonical-email
index. A missing or nonmember account returns `not-found` without identity details. Two matching member
identities return `ambiguous` without selecting either; inactive matches still count toward ambiguity.
Stored email casing is normalized. Soft-deleted Auth users lose their projected email; removed members
and changed addresses disappear from the original selection. Disabled or banned matching members can
be identified with `active=false`; an expired ban does not permanently disable them. An administrator
can inspect an administrator target, but that fact grants no reset permission.

Authorization and returned facts share one database statement snapshot. Concurrent changes may leave
an authorized response describing the previous state; a later request must recheck current authority.
A repeatable-read transaction retains its established snapshot. Lookup cannot revoke data already
returned, and it is never evidence that a later credential mutation is authorized. No passwords,
Auth metadata, financial data, invitation tokens or reset capabilities are read or changed.

## Required continuation

Lookup now uses the authenticated DataAdapter and scoped immutable owner described below. No mounted
lookup or reset UI exists in this dependency. Credential changes still require their own protected protocol.

The subsequent reset must atomically establish current actor and target authority, versions and
lifecycle at credential-change authorization. Define temporary credential lifetime, session retirement,
competing requests, original-result recovery and lost replies before exposing an action. A delayed or
replayed old reset must not overwrite a newer password. Never repeat an uncertain credential write
silently. Keep admission incapable of updating credentials. Bound Auth source/runtime evidence is
required before relying on transaction or session invalidation behavior; current upstream source is
not proof of a managed deployment. Management-authority owner recovery stays separate.

See [executed lookup evidence](../plans/migration/evidence/07.1-instance-member-lookup.md).

## Authenticated platform and scoped selection

The `instance-member.lookup` operation uses `lookupInstanceMember` and the existing authenticated
hosted RPC transport. A successful transport bootstrap establishes the account/instance context before
lookup; an adapter scope alone cannot bypass that requirement. Strict schemas normalize the requested
address and reject malformed/private output. Exact actor, instance and email correlation rejects a
well-shaped reply for another request. The established total deadline, session lease, cancellation,
no-store HTTP, redirect refusal and sanitized error policy apply. Local and deferred native transports
refuse before credentials, IPC, dispatch or call-ID allocation. No automatic retry is introduced.

`createInstanceMemberLookupSession` captures detached context, lifetime, read method and optional batch
scheduler. It coalesces only a currently active lookup for the same normalized address. Every fresh
explicit lookup after settlement reads current SQL again. Beginning a different request or supplying
invalid input withdraws previous selection immediately. A result can be found, missing or ambiguous;
all are authorized ready states, while denied/session/membership failures remain distinct from retryable
errors. Request, result, target, state and sanitized error fields are immutable. No raw credentials,
Auth metadata or financial data enter the owner, and no selection is persisted.

Replacement interrupts the prior read and observes its eventual settlement. Epoch checks fence
synchronous abort and publication callbacks, so a callback that closes, invalidates, disposes or starts
new work wins over the retired operation. A ready publication cannot subsequently return a retired
selection. Close clears transient state while allowing deliberate reopening; disposal permanently
removes parent/listener ownership. Authority invalidation clears selection, and explicit retry must
pass current SQL authorization again. Batch admission is bounded by the shared scheduler; cancellation
removes queued reads before dispatch. Late or uncooperative replies cannot repopulate a retired view.

Eight new disposable SQL controls exercise the actual adapter and owner with normalized selection,
missing/nonmember accounts, new duplicate ambiguity, changed target versions/active status, actor role/
membership/session loss and foreign-instance relabeling with explicit retry. These use synthetic
transactional fixtures and do not establish hosted gateway or managed Auth acceptance. See
[platform evidence](../plans/migration/evidence/07.1-instance-member-lookup-platform.md).
