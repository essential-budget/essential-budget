# Instance member recovery

Status: the current-administrator target lookup is locally verified. Transport, scoped ownership,
protected temporary credentials, reset execution/recovery and mounted controls remain pending.
The [identity contract](identity-bootstrap.md#separate-ownership-and-lifecycle-rules) keeps member
reset separate from management-authority recovery of the instance owner. Email is optional.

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

Expose lookup through the platform's authenticated DataAdapter and scoped immutable owner. Bind the
actual context, requested address and current lifetime, withdraw prior selection on replacement or
retirement, and distinguish missing/ambiguous results from denied and retryable errors. Local/deferred
native paths must refuse before credentials or IPC. No mounted reset UI exists in this dependency.

The subsequent reset must atomically establish current actor and target authority, versions and
lifecycle at credential-change authorization. Define temporary credential lifetime, session retirement,
competing requests, original-result recovery and lost replies before exposing an action. A delayed or
replayed old reset must not overwrite a newer password. Never repeat an uncertain credential write
silently. Keep admission incapable of updating credentials. Bound Auth source/runtime evidence is
required before relying on transaction or session invalidation behavior; current upstream source is
not proof of a managed deployment. Management-authority owner recovery stays separate.

See [executed lookup evidence](../plans/migration/evidence/07.1-instance-member-lookup.md).
