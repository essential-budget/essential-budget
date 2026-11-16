# Database and platform data boundary

## Scoped administrator member selection in 07.1

`lookupInstanceMember` validates canonical input, uses the existing bounded authenticated hosted RPC,
and correlates exact actor/instance/email output. `createInstanceMemberLookupSession` owns immutable
transient selection and captured effect methods. Replacement, invalid input, cancellation and authority/
identity retirement clear previous selection; reentrant callbacks cannot restore older state. There
is no automatic retry or credential write. Local/deferred native paths refuse before credentials/IPC.
See the [contract](instance-member-recovery.md#authenticated-platform-and-scoped-selection) and
[executed evidence](../plans/migration/evidence/07.1-instance-member-lookup-platform.md).

## Administrator member lookup in 07.1

`fn_instance_member_lookup` requires a current Auth session, instance membership and administrator
role before selection or validation details. Budget ownership is insufficient. Strict portable
requests/results bind canonical email, actor and instance. A stable statement snapshot returns one
member's safe identity/version/role/active facts or a missing/ambiguous outcome. It exposes no nonmember
account or credentials and grants no mutation authority. Hosted schema 0194; local 0188. DataAdapter
transport and scoped state remain next. See the [contract](instance-member-recovery.md) and
[executed evidence](../plans/migration/evidence/07.1-instance-member-lookup.md).

## Browser admission composition in 07.1

`BrowserSession.admission()` provides the selected-project admission owner even before membership
exists, using only the corresponding live Auth mode. Auth effect methods are captured; identity/session
changes retire transient state while preserving original durable recovery. `reconnectAfterAdmission`
requires a saved receipt for the current actor before selecting a fresh same-group generation. Actual
bootstrap completion is separate from admission success. Only receipts saved before the new read and
unchanged at cleanup can be retired; later receipts and unknown originals remain retained. Journal
read/removal failure is available through `admissionRecoveryError()` without removing ordinary ready
capabilities. See [the contract](instance-invitations.md#browser-auth-and-fresh-bootstrap-composition)
and [executed evidence](../plans/migration/evidence/07.1-instance-admission-composition.md).

## Scoped admission state in 07.1

`createInstanceAdmissionSession` captures its journal, transport and selected account lifetime. It
writes original intent before entering the shared mutation pipeline, validates committed receipts and
keeps permission changes out of optimistic state. Recovery reads perform no HTTP requests. Explicit
retries preserve original identity; known receipts retry local persistence without another mutation.
Already-cancelled actions perform no recovery effects, and cancellation fences late operation replies
while the owner remains active. Retirement drops transient state but preserves durable recovery.
Same-invitation recovery blocks a fresh replacement; separate supplied invitations retain old entries.
Current membership confirmation validates the caller's actual bootstrap context before local cleanup.
Browser composition remains pending. See [the contract](instance-invitations.md#scoped-admission-state-and-durable-receipts)
and [executed evidence](../plans/migration/evidence/07.1-instance-admission-state.md).

## Browser admission transport and original recovery in 07.1

Feature consumers receive a pre-membership platform capability; they do not make their own Auth or
Edge requests. The selected project determines one fixed HTTPS admission destination. Requests omit
cookies and referrers, reject redirects and disable caching; responses require the exact destination,
JSON/no-store headers, a 16 KiB limit and strict receipt correlation. A ten-second total deadline and
captured lifetime/caller cancellation govern credential lookup and response consumption. No automatic
replay occurs. Lost or cancelled replies after dispatch report uncertainty, and portable endpoint errors never
expose provider diagnostics. Raw token/password input is transient; owned response buffers are cleared
without claiming JavaScript strings can be securely erased. The digest-only recovery journal uses
separate request keys and never overwrites a different original intent. See
[the contract](instance-invitations.md#browser-transport-and-original-recovery) and
[executed evidence](../plans/migration/evidence/07.1-instance-admission-browser.md).

## Protected instance admission in 07.1

A service-only enrollment/finalization boundary complements an authenticated self-identity read that
works before instance membership. Public input cannot supply actor, instance, role or proof. Atomic
finalization rechecks either exact enrolled Auth correlation or a live authenticated session together
with current invitation/issuer authority. Direct DML remains closed. The bounded Edge orchestration
reserves before Auth creation and reconciles by one exact ID without credential updates or replacement
accounts. Local SQL and handler coverage passes; actual managed acceptance remains pending after a
credential rejection before resource creation. See the
[admission contract](instance-invitations.md#protected-single-use-admission).

## Instance invitation browser ownership in 07.1

The authenticated browser composes invitation administration only for current administrators with
durable storage. Role loss withdraws administration separately from ordinary membership; session or
context retirement drops all private capability state. Observed current history joins independent
personal convergence after its cursor slot drains. Explicit recovery also enables current observation,
without regenerating tokens or retrying commands automatically. See
[the browser contract](instance-invitations.md#authenticated-browser-administration) and
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-browser-session.md).

## Scoped instance invitation commands in 07.1

The hosted issue/revoke owner persists exact digest or ID/version intent before dispatch and keeps
raw token material in private lifetime state. Strict receipt correlation, current paginated lifecycle,
monotonic revision floors and explicit recovery distinguish historical success from current copy
eligibility. Retirement suppresses late success and drops raw material while durable unknown outcomes
survive. Browser composition remains next. See
[the owner contract](instance-invitations.md#scoped-issue-and-revoke-ownership) and
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-state.md).

## Current invitation transport/state in 07.1

The hosted `instance-invitations.read` operation validates and correlates current lifecycle through
DataAdapter. Its scoped owner captures context/ports, assembles immutable explicit pages and keeps
a monotonic personal revision floor. Authority errors, context retirement and invalid continuation
withdraw private history. Local/deferred native paths refuse before credentials/IPC. Command ownership
and browser composition remain next; no UI or grant is added. See
[the state contract](instance-invitations.md#hosted-read-transport-and-scoped-current-state) and
[executed evidence](../plans/migration/evidence/07.1-instance-invitations-platform.md).

## Current instance invitation reads in 07.1

`fn_instance_invitations_read` requires current instance administration and exposes only bounded
stored lifecycle. Strict portable pages bind actor/instance, cursor and personal revision; exact
progress detects incomplete traversal. Tokens/digests stay private, and lifecycle never establishes
current admission authority. One statement snapshot supplies permission, revision and rows. Hosted
schema is 0190, local 0188; platform transport/state remains next. See
[the reader contract](instance-invitations.md#current-administrator-lifecycle-reader) and
[executed evidence](../plans/migration/evidence/07.1-instance-invitations-read.md).

## Transient invitation token boundary in 07.1

Strict copied-link validation reuses the canonical token schema. The shared digest is standard
SHA-256 of canonical token text's UTF-8 bytes; the browser generator captures its CSPRNG and returns
transient token/digest strings from 32 random bytes. Owned byte buffers are cleared, while immutable
string lifetime remains the caller's responsibility. Existing SQL/receipt/journal boundaries receive
only the digest command. No account or redemption effect is added. See
[the token contract](instance-invitations.md#token-generation-and-digest-protocol) and
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-token.md).

## Instance invitation platform in 07.1

The hosted `instance-invitation.mutate` operation uses the existing authenticated transport and strict
DataAdapter admission, correlation and cleanup. Both actor and instance must match a committed reply;
after-dispatch mismatches remain uncertain. The scoped browser journal retains only original digest
or revoke ID/version intent across reloads. Current database authority still precedes receipt replay.
Local and deferred native-hosted transports refuse before credentials/IPC. See
[the platform contract](instance-invitations.md#platform-transport-and-original-intent) and
[executed evidence](../plans/migration/evidence/07.1-instance-invitation-platform.md).

## Instance invitation commands in 07.1

Hosted `fn_instance_invitation_mutate` serializes live session/administrator authorization, exact
request receipts, digest-only issuance, pending-version revocation, audit, notice retirement and
personal invalidation. A historical result never bypasses current authority or refreshes expiry.
Co-administrators and affected notice owners receive deduplicated personal hints. Raw tokens and
privileged Auth effects are absent from this transaction. Hosted schema advances to 0189; local
remains 0188. See [the command contract](instance-invitations.md#transactional-issuance-and-revocation)
and [executed evidence](../plans/migration/evidence/07.1-instance-invitation-commands.md).

## Copied invitation link validation in 07.1

The [transient link contract](instance-invitations.md) is exposed through core and platform without a
new data operation. It validates public connection metadata plus an invitation capability, supplies
no role or lifecycle authority, and performs no network/storage effect. The future hosted issuance and
redemption boundaries must independently enforce current instance administration, scope, expiry,
revocation and single use. See [executed evidence](../plans/migration/evidence/07.1-instance-invitation-link.md).

## Mounted notification boundary in 07.1

The [mounted presentation](notification-inbox.md#mounted-browser-presentation) uses only the existing
browser notification, invitation, budget and page-wide PWA owners. Historical content never authorizes
invitation responses or financial access. Captured original reads, uncertain retry, current authority
loss and scope retirement retain their platform contracts. No schema, provider or backup format changes.
See [executed evidence](../plans/migration/evidence/07.1-notification-ui.md).

## Browser notification ownership in 07.1

The [browser ownership contract](notification-inbox.md#browser-notification-ownership) composes the
existing read owner and personal recovery journal into an optional authenticated browser capability.
Lazy observation adds no bootstrap request. Personal convergence schedules observed notifications and
sharing independently after its cursor slot drains. Current authority refusal retires private state;
normal failures remain retryable. Original uncertainty survives replacement without replay. Existing
invitation consent and budget navigation remain independent. See [executed evidence](../plans/migration/evidence/07.1-notification-browser-session.md).

## Captured notification read batches in 07.1

The [captured batch contract](notification-inbox.md#captured-read-batches) validates a complete original
selection and reserves its exact request IDs/targets before sequential atomic dispatch. Pagination
restarts do not change original intent; each SQL call still checks current authority and versions.
Ordered partial results preserve uncertainty and explicit recovery without acknowledging later
arrivals. Closing and retiring the authenticated lifetime have distinct effects. See
[executed evidence](../plans/migration/evidence/07.1-notification-read-bulk.md).

## Scoped notification read actions in 07.1

The [scoped action contract](notification-inbox.md#scoped-read-actions) composes captured data/journal
ports with the existing mutation pipeline and paginated reader. New commands require current observed
versions; historical receipts reconcile through fresh reads at a monotonic revision. Unknown outcomes
remain durable. Close/disposal, callback reentrancy and queued writes preserve private state without
fabricating committed timestamps or current access. See [executed evidence](../plans/migration/evidence/07.1-notification-read-state.md).

## Notification read-command platform in 07.1

The [transport/journal contract](notification-inbox.md#read-command-transport-and-recovery-journal)
binds authenticated mutation receipts to original personal selections and preserves exact durable
intent for explicit recovery. Malformed dispatched replies remain uncertain; current authority
refusals remain typed. Native transports refuse before effects. The separate project/instance/user
journal contains IDs and versions only. Actual SQL replacement/replay leaves later content and new
arrivals intact. See [executed evidence](../plans/migration/evidence/07.1-notification-read-platform.md).

## Personal notification read-state SQL in 07.1

The [exact command contract](notification-inbox.md#exact-personal-read-state-commands) adds a shared
transactional RPC with current identity/membership, owned targets, exact observed versions and
idempotent historical receipts. Ordered target locking and pre-write validation preserve atomicity;
notification metadata and financial access remain separate. The existing private invalidation helper
is installed unchanged on both targets. Local recovery policy remains enforced. Platform mutation,
journal and UI integration are next. See [executed evidence](../plans/migration/evidence/07.1-notification-read-commands.md).

## Scoped notification history in 07.1

The scoped owner composes immutable pages at one personal revision.
See the [history owner contract](notification-inbox.md#scoped-private-history) and
[executed SQL/lifecycle evidence](../plans/migration/evidence/07.1-notification-inbox-state.md).
The captured owner adds no transport or current-resource authority.

## Notification platform read boundary in 07.1

The [personal history contract](notification-inbox.md#platform-read-boundary) now has a named
DataAdapter read and browser hosted RPC. Request and reply validation bind the original actor,
cursor and personal revision without exposing recipient selection. Scope retirement invalidates
pending work, typed failures remain distinct from an empty page, and native protocols refuse
before effects. Nine new actual SQL boundary cases plus the existing adapter conformance test
pass with the 34 reader cases. See [executed evidence](../plans/migration/evidence/07.1-notification-inbox-platform.md).

## Notification history reader in 07.1

The [notification inbox contract](notification-inbox.md) adds a strict personal history/page schema
and shared authenticated SQL reader. Actor/cursor/revision binding rejects cross-account or mixed
pages; validated historical snapshots never authorize current resource navigation or invitations.
DataAdapter and the scoped inbox owner now expose this reader; read-state actions and retained UI
remain pending. All 167 SQL regression cases now pass with D1777 resolved; see
[actual evidence](../plans/migration/evidence/07.1-notification-inbox-read.md).

## Mounted budget sharing and recovery in 07.1

Sharing routes use the optional durable browser capability through platform exports. Independent
current snapshots provide member, invitation and visibility controls; immutable original commands
provide retry. Read-only discovery captures storage/context and validates existing journal key,
command and scope contracts before exposing per-budget counts, including lost access. Corruption
and storage failures stay distinct from an empty list. Discovery never exposes raw commands or
private roster names and never sends a write. Its five member/invitation journals are separate
from generic budget-setting recovery. Current authority and exact consent are rechecked before
UI saves; transaction authorization remains in SQL. See the
[UI contract](budget-invitations.md#budget-sharing-controls-and-recovery) and
[executed evidence](../plans/migration/evidence/07.1-budget-sharing-ui.md).

## Browser-owned budget sharing in 07.1

The optional durable `budgetSharing` capability exposes stable per-budget owners without
changing financial navigation. Fixed ports, context and journal namespaces isolate current
reads and original recovery. Reading a private pending list also checks current parent
permission, version and visibility before publishing. A pending self change hides related
private details. Current authority, original receipts and journal cleanup remain separate.
Lazy budget subscriptions and personal access convergence refresh observed sharing through
bounded batches with distinct revision clocks. See the
[composition contract](budget-invitations.md#browser-owned-budget-sharing) and
[evidence](../plans/migration/evidence/07.1-budget-sharing-session.md). Retained UI and recovery
entry are now provided by the mounted controls described above.

## Mounted personal invitation controls in 07.1

The invitation page and privacy settings use only the optional durable personal-sharing
capability. They subscribe to immutable snapshots, capture displayed consent and retry original
uncertainty through existing request handling. Local forms/results are keyed to connection,
generation, instance and user. Navigation does not dispose the session-owned capability. Current
read/cleanup errors do not replace committed acknowledgements. Offline cached navigation does
not expose private rows without authenticated bootstrap. See the
[recipient UI contract](budget-invitations.md#recipient-controls-and-private-settings) and
[evidence](../plans/migration/evidence/07.1-invitation-recipient-ui.md).

## Browser-owned personal sharing in 07.1

`createPersonalSharingSession` composes the verified personal owners, captured ports and
isolated durable journals. Browser ready state exposes it only with durable mutation storage;
construction adds no prerequisite reads. Personal convergence refreshes observed features
after the existing read-batch slot drains. Independent private reads start together, and
related writes propagate known personal revision floors. Access refresh, current policy,
historical acknowledgement and durable uncertainty remain distinct. Global authority loss
and account/project retirement close every affected owner; transient optional errors do not
retire the browser. See the [contract](budget-invitations.md#browser-owned-personal-sharing)
and [evidence](../plans/migration/evidence/07.1-personal-sharing-session.md). Recipient UI and
budget-scoped sharing composition remain next.

## Partial bulk recipient outcomes in 07.1

The response owner's `respondMany` uses individual authenticated transactions through the
same scalar mutation path. All original consent is validated and frozen before effects;
blocking, duplicate requests/targets and mixed actions refuse. Bounded groups reconcile
before admitting later offers. Ordered results bind exact receipts and distinguish known
success, confirmed refusal and uncertainty. Durable unknown requests need explicit original
single-item retry. Lifetime retirement cancels queued items while preserving known commits
and dispatched uncertainty. No batch SQL, second journal or whole-batch atomicity is added.
See the [contract](budget-invitations.md#partial-bulk-recipient-responses) and
[evidence](../plans/migration/evidence/07.1-invitation-response-bulk.md).
Actual application lifetime/invalidation and retained translated UI remain pending.

## Scoped recipient response state in 07.1

`createBudgetInvitationResponseSession` captures personal context, lifetime and effect ports;
composes the existing reader/pipeline/journal; and publishes detached immutable state. Exact
optimism only hides a matching current offer. Personal revision floors and fresh reads govern
current authority independently of historical receipts. New writes persist before dispatch;
unknown recovery stays explicit; known commits survive cleanup or read failure. Retired
owners clear private memory and retain durable intent. Real SQL replaces owners around lost
replies and later access/block/offer changes without restoring obsolete authority. See the
[contract](budget-invitations.md#scoped-recipient-response-state) and
[evidence](../plans/migration/evidence/07.1-invitation-response-state.md). Bulk outcomes,
actual application wiring and retained UI remain pending.

## Recipient response transport and durable intent in 07.1

`respondBudgetInvitation` uses the shared mutation path and
`budget-invitation-response.mutate` hosted mapping. Strict schemas and exact actor/consent/
version acknowledgement prevent applying another action's receipt. Dispatched uncertainty
survives timeouts, malformed replies and session retirement. A separate personal journal
captures minimal intent before dispatch, preserves corrupt bytes and isolates cleanup by
project/instance/user and command kind. Its receipt revision is personal, not a budget
revision. Actual SQL replay preserves later access removal, unblock and replacement offers.
See the [contract](budget-invitations.md#recipient-response-transport-and-durable-intent)
and [evidence](../plans/migration/evidence/07.1-invitation-response-platform.md).
Scoped response ownership, bulk partial handling and actual UI remain pending.

## Recipient response transaction in 07.1

`fn_budget_invitation_respond` requires the current active session, current instance
membership and explicitly bound pending recipient. Exact version and offered-role consent
precede atomic acceptance/decline, private notice and optional block effects. Acceptance
derives its grant from stored intent and never overwrites existing accepted membership.
Historical replay is personal to the current actor and cannot repeat a grant or block.
Owner-visible decline audit and budget hints contain no private block distinction. The
private block helper remains closed to application/service roles. See the
[contract](budget-invitations.md#recipient-response-transactions) and
[evidence](../plans/migration/evidence/07.1-invitation-response.md). Recipient command
transport, durable personal write ownership, partial bulk outcomes and retained UI remain
pending; current personal reads alone cannot confer response or budget authority.

## Binding transport and scoped ownership in 07.1

`budget-invitation-bind.mutate` maps only to `fn_budget_invitation_bind` through the shared
DataAdapter. Strict schemas and exact actor/request/budget/invitation/version matching
preserve dispatched uncertainty; native/local calls refuse before credentials or IPC.
A separate captured-scope journal stores minimal original intent. The common invitation
write owner coordinates all three kinds, protects overlaps and recovered request identity,
and derives current state from fresh authorized reads. Binding never predicts a recipient.
Cleanup stays within the confirmed command kind. See the
[contract](budget-invitations.md#binding-transport-and-scoped-ownership) and
[evidence](../plans/migration/evidence/07.1-invitation-bind-platform.md). Actual application
lifetime/invalidation wiring and retained translated UI remain required.

## Explicit unbound invitation binding in 07.1

`fn_budget_invitation_bind` resolves the retained email only during a current owner's
explicit versioned action. Strict input excludes recipient/actor/email/role selectors;
current authority precedes historical replay. The identity lock protects the bounded
indexed lookup, budget/intent checks and all audit/notice/invalidation/receipt writes.
Missing, ambiguous, self, already accepted and overlapping named identities are refused.
An existing recipient can never be reassigned. Auth creation, instance admission and
accepted access remain separate. See the
[contract](budget-invitations.md#explicit-unbound-recipient-binding) and
[evidence](../plans/migration/evidence/07.1-invitation-bind.md). The binding operation's
platform routing, durable journal, scoped owner and retained UI remain pending.

## Scoped named invitation writes in 07.1

One scoped owner now composes current sharing reads, exact issuance/role journals and
the common mutation pipeline. New intent persists before dispatch; retries retain
original uncertainty and historical success never replaces a newer read. Revision
floors, earlier-read drain, reentrant publication checks and supplied lifetime retirement
preserve current authority. Optimism changes only a matching pending role; issuance
invents no identity. Cleanup stays within the confirmed command's journal. Actual
account/group wiring, invalidation and retained UI remain required. See the
[contract](budget-invitations.md#scoped-issuance-and-pending-role-state) and
[evidence](../plans/migration/evidence/07.1-invitation-write-state.md).

## Named issuance and pending-role transport in 07.1

`budget-invitation-issue.mutate` and `budget-invitation-role.mutate` now use the shared
DataAdapter and exact hosted RPC mapping. Core command validation, actor-bound receipt
matching and the existing mutation pipeline preserve uncertain writes, deadlines and
retirement. Native/local capability refusal occurs before credentials or IPC. Separate
minimal journals capture origin/instance/user/budget and operation kind; reload preserves
original intent and corrupt storage remains visible. Historical success does not replace
current sharing reads. Scoped mutation ownership is described above; actual
UI/invalidation composition remains required. See [contract](budget-invitations.md#named-issuance-and-pending-role-platform-boundary)
and [evidence](../plans/migration/evidence/07.1-invitation-write-platform.md).

## Named invitation identity in 07.1

`fn_budget_invitation_issue` creates pending intent only. Current owner authorization,
explicit unique recipient lookup, private notice suppression, audit, invalidation and
receipt commit together. Indexed lookup reads at most two matching identities;
ambiguity never chooses an account. Public/Auth email writes take the shared identity
lock before row locks. Same-role duplicate intent preserves its original binding;
changed roles require a versioned edit. Unknown identities remain explicitly unbound
and do not authorize signup, instance membership or accepted access. Named expiry is
nullable; token joins retain required expiry. Portable recovery excludes both kinds
and preserves existing destination invitation identity. See
[contract](budget-invitations.md#named-invitation-issuance) and
[evidence](../plans/migration/evidence/07.1-invitation-issue.md).

## Pending invitation role commands in 07.1

`fn_budget_invitation_role_set` updates pending intent independently of accepted
membership. Current active identity, instance membership and budget ownership are
required even for exact historical replay. Expected invitation version prevents a
concurrent owner or cancellation from being overwritten. Invitation, audit, matching
notice metadata, private delivery suppression, hints and receipt commit atomically.
No accepted access-change notification or new delivery is created. Strict core
matching confirms only the requested role and exact next version; current reads
remain authoritative after a historical receipt. Transport is connected as described
above, and scoped state is now implemented; retained UI composition remains pending. See [contract](budget-invitations.md#pending-invitation-role-intent)
and [executed evidence](../plans/migration/evidence/07.1-invitation-role.md).

## Scoped private invitation policy in 07.1

Private block reads now capture actual instance/user lifetime and monotonic personal
revision, deduplicate bounded requests and refuse reentrant stale publication. The
mutation owner composes strict durable intent, shared mutation pipeline and fresh
reads after earlier work drains. Historical receipts confirm intent while current
reads establish the list. Conflicts and unresolved denied retries preserve original
commands; cleanup/read failures do not replace known commits. Exact optimistic
removals cannot hide later re-blocks, and pending adds invent no server row. Actual
caller lifetime/realtime wiring and retained UI remain required. See the
[contract](budget-invitations.md#scoped-private-block-state) and
[evidence](../plans/migration/evidence/07.1-invitation-block-state.md).

## Private invitation policy transport in 07.1

`invitation-blocks.read` and `invitation-block.mutate` use the existing DataAdapter
and authenticated hosted mapping. Strict actor matching and exact receipt checks
retain read refusals and uncertain-write semantics. Local/native calls stop before
admission, credentials or IPC. The personal browser journal stores minimal exact
commands by hosted origin, instance and user, preserving intent across reloads and
generation changes while surfacing corruption and storage errors. Actual SQL replay
after lost replies, session expiry and a later re-block confirms only historical
intent. Scoped state, personal invalidation and retained UI remain required. See the
[contract](budget-invitations.md#private-block-platform-boundary) and
[evidence](../plans/migration/evidence/07.1-invitation-block-platform.md).

## Sharing invitation reads and cancellation in 07.1

The DataAdapter dispatches budget-scoped pending sharing lists and cancellation
through the existing authenticated hosted transport. Strict actor/budget matching
and exact committed receipts preserve read refusal and uncertain-write semantics.
Both native paths and the local adapter reject the deferred capabilities before
credentials, IPC or admission. A minimal cancellation journal isolates origin,
instance, user, budget and request while retaining exact intent through reloads.
Scoped owners now preserve revision floors, exact intent and unresolved retries.
Fresh authorized reads supply current sharing authority after historical receipts;
actual lifetime/realtime and mounted UI composition remain required. See the [contract](budget-invitations.md) and
[executed evidence](../plans/migration/evidence/07.1-invitation-state.md).

## Scoped recipient invitations in 07.1

The existing DataAdapter and hosted RPC policy now dispatch the strict recipient
inbox read, with authenticated actor binding and early deferred native/local refusal.
A personal owner captures instance/user lifetime, deduplicates bounded reads, clears
private state on failure/retirement and rejects stale acknowledgements, including
revision changes during publication. Empty inboxes remain successful authorized
reads. Actual UI/realtime wiring and remaining invitation lifecycle commands are pending. See the
[contract](budget-invitations.md) and [evidence](../plans/migration/evidence/07.1-invitations-owner.md).

## Durable accepted-member state in 07.1

A scoped mutation owner now composes existing commands, durable journal, parent
budget collection and roster read. Exact committed receipts confirm past intent;
current authorized reads determine permission and membership. Observed/confirmed
budget revision floors prevent older receipts from overwriting rejoined grants.
Denied uncertain replays stay uncertain, hidden non-owner leave remains independent,
and known conflicts preserve draft versions. Parent permission/visibility changes
clear private rows; post-write refresh crosses older reads. Storage cleanup/read
failures remain visible without replacing a confirmed receipt. Mounted realtime/UI
composition remains required. See the [contract](budget-member-lifecycle.md) and
[executed evidence](../plans/migration/evidence/07.1-member-state.md).

## Member command transport and current revision in 07.1

The existing DataAdapter dispatches the strict accepted-member command and binds
committed replies to the authenticated actor and exact intent. A scoped browser
journal retains minimal commands across reloads while isolating hosted origins,
instances, users and budgets. Hosted 0174 adds the existing budget revision to the
stable authorized roster read so older receipts cannot be mistaken for current
grants. Raw function signatures, catalogs and privileges stay unchanged. State
ownership and retained UI remain next; see the [contract](budget-member-lifecycle.md)
and [executed evidence](../plans/migration/evidence/07.1-member-client-boundary.md).

## Transactional accepted-member commands in 07.1

Hosted 0173 adds a current-authority role/removal/leave command using existing
identity serialization, receipts, access audit and scope invalidation. Owners
cannot alter another owner; self-demotion/removal requires another active owner
with current instance membership. View/edit leave works without a hidden roster
read. Minimal self-action receipts remain confirmable after access loss without
restoring access; other-member replay requires current owner authority. Settings
cleanup and all invalidations share the transaction. See the
[contract](budget-member-lifecycle.md) and
[executed evidence](../plans/migration/evidence/07.1-member-commands.md).

## Scoped accepted-member ownership in 07.1

The existing DataAdapter now dispatches `budget-members.read` to the authorized
hosted read and binds replies to the current actor and chosen budget. A dedicated
immutable owner captures the caller-supplied instance/user/budget lifetime,
deduplicates refreshes, clears old rows before reads and refuses stale publication.
Close, invalidation and disposal cancel work and remove private state; explicit
retry uses the existing bounded admission and deadline. Deferred native paths
refuse before credentials or IPC. The future mounted caller must retire the
supplied lifetime on scope loss and wire current access invalidation. Real SQL
checks prove hidden-details, budget/instance removal and retired sessions clear
previous data. See the [contract](budget-members.md) and
[executed evidence](../plans/migration/evidence/07.1-members-owner.md).

## Authorized accepted-member read in 07.1

Hosted 0172 adds `fn_budget_members_read` with current session/instance/budget
checks and the retained owner-or-visible-details rule. Strict core schemas bind
server-derived actor and budget, preserve nullable emails/inactive grants, validate
safe versions and publish immutable snapshots. No invitation tokens, public
profiles, unrelated users or financial data enter the result. Local catalog and
live tables are unchanged. Scoped adapter/owner composition is now verified above; member mutations remain
next; see the [contract](budget-members.md) and
[executed evidence](../plans/migration/evidence/07.1-members-read.md).

## Authoritative account balance receipts

Shared 0169 adds optional `balanceBefore` to account mutation entries, sourced
from locked pre-write rows. Committed entities provide after-balances and versions.
Exact replay preserves the receipt; account storage, authorization, totals and
identifier-only Broadcast remain unchanged. Old receipts omit the metadata.
Notification ownership and presentation remain next. See
[executed receipt evidence](../plans/migration/evidence/06.5-balance-receipts.md).

## Mounted Home and destination preferences

BrowserSession owns Home creation/teardown and retires ready capabilities after
Home session refusal. The page uses cached confirmed budgets and one scoped
aggregate per published budget snapshot, with explicit error/retry and stale-response
cleanup. Personal/instance preference storage owns immediate destination choices;
core validates their routes and preserves unsupported archived values with an
explained Planner fallback. Hosted 0168 extends private encrypted device capture
and explicit post-recovery adoption, retaining old omission semantics and refusing
untrusted extra fields. No live settings change during export/review. See
[executed UI/recovery evidence](../plans/migration/evidence/06.5-home-ui.md).

## Scoped Home read ownership

`readHomeDashboard` dispatches `home-dashboard.read` through the existing
DataAdapter to `public.fn_home_dashboard_read`. It validates strict input/output
and the requested recent window, captures the current instance/user generation,
and applies existing abort, timeout and admission cleanup. Invalid input is refused
before transport; invalid replies remain retryable failures, never empty successes.
Deferred native local/hosted paths refuse before credentials or IPC.

`createHomeDashboardSession` captures one session and recent window, deduplicates
in-flight refreshes and publishes detached, frozen collections. Loading, ready,
denied, retryable error and closed states are distinct. Refresh removes old data
before reading; explicit retry makes one bounded attempt. Close/invalidation/
disposal abort work and clear private data immediately. Reopening waits for canceled
transport cleanup, and late replies cannot replace a newer or retired lifetime.
Existing read-batch admission can coordinate this owner with other scoped reads;
queue saturation remains an explicit retryable state. Mounted browser composition,
Home layout and destination settings are now verified in the UI increment above. See
[executed evidence](../plans/migration/evidence/06.5-home-ownership.md).

## Authorized Home aggregate read

Shared migration `0167_home_dashboard` adds `public.fn_home_dashboard_read` with
strict `{ recentLimit }` input (integer 1 through 50). Current session and instance
membership precede input handling. One stable SQL snapshot selects three recent
collections across current budget access and two personally owned asset collections.
Instance administration grants no extra budget access. View permission permits
recent reads; revoked access disappears on the next call. Held receipts and archived
lists/recipes are filtered before each independent recent window. Results sort by
update time, then ID descending. Themes/icon sets include only owned IDs/names,
without a commercial record quota or public gallery.

Core validates exact result keys, unique identities, labels and requested window
sizes. Receipt labels retain a nonblank merchant name or return null for translated
presentation. The strict public boundary rejects invalid limits instead of applying
the reference repository's internal clamping. No monetary totals, asset contents or
file credentials are exposed. Raw catalogs and privilege/resource inventories include
the function. No tables, backup fields or content version change. Platform dispatch,
scoped read ownership and mounted Home presentation now have separate verified
increments; the original SQL/core evidence remains limited to its dependency scope. See
[executed evidence](../plans/migration/evidence/06.5-home-read.md).

## Durable grouped planning boundary

`mutateOccurrenceBatch` dispatches `occurrence-batch.mutate` to
`public.fn_occurrence_batch`. The adapter validates the strict command and correlated
receipt; the existing occurrence owner additionally verifies pinned originals,
stable IDs/timestamps and every untouched field before accepting a whole group.
Malformed or partial dispatched replies remain uncertain. Recovery reuses the
unchanged original command, even when the current complete read is newer.

The existing version-1 occurrence journal stores the complete original intent before
dispatch, scoped to instance/user/budget. Same-budget complete-revision writes
serialize. Draft amount/rank/date overrides affect calculation inputs only and
retain actual payments; changed originals suppress the whole draft. Committed
receipts remain separate from complete read snapshots until an authoritative
refresh. Older replay cannot replace a newer read. Definitive permission loss
retires presentation and recovery state. Native local/hosted transport support is
deferred and refused before credentials or IPC. See
[executed evidence](../plans/migration/evidence/06.4-occurrence-batch-ownership.md).

## Atomic grouped planning RPC

`public.fn_occurrence_batch` consumes the strict `occurrence.batchUpdate` envelope
and returns its correlated flow/change receipt. Set/inherit actions affect only
amount, rank, pay-on date and paid date. Omitted overrides retain their stored
values; actual payments, account balances and History are unchanged. Current edit
or owner authority, exact scope/parent/change versions and open target membership
are checked within the transaction. Each affected parent advances once; all changes,
events, revision and receipt commit or roll back together. Current permission is
required even for exact replay. Input/result transport bounds remain 8 MiB.

Planner move keeps its original strict same-day validator and normalized fingerprint,
while both commands share one private write engine. Existing receipts replay after
the wrapper change. Batch transport/collection ownership remains pending. See
[executed evidence](../plans/migration/evidence/06.4-occurrence-batch-sql.md).

## Pinned grouped occurrence originals

`occurrenceBatchIntent` validates a complete current edit/owner read, rejects
archived or closed targets and pins exact scope, parent and customization versions.
Only affected originals enter its strict local baseline; command extraction removes
that baseline before transport. The original matcher suppresses the entire draft
when authority, scope or any affected original differs. Receipt matching requires
stable existing IDs, original creation timestamps, one commit timestamp, unchanged
parent definitions and preservation of every omitted override. Explicit null and
inheritance remain distinct. Planner move intents share these checks without
changing their public shape or same-day rules. SQL and durable batch dispatch are
still pending. See [executed evidence](../plans/migration/evidence/06.4-occurrence-batch-intent.md).

## Grouped occurrence planning contract

Core defines `occurrence.batchUpdate` with one budget, original scope revision,
request ID and nonempty changes keyed by flow, schedule and position. Each target
pins its original flow/change versions and supplies at least one explicit
set/inherit action for `amount`, `sortOrder`, `payOnDate` or `paidDate`. Omitted
fields retain their prior override; null paid date differs from inheritance.
Amounts use safe integer minor units, ranks use the shared decimal contract, and
dates use the shared date-only schema. Duplicate targets and inconsistent parent
versions are refused. Different target dates are allowed; existing Planner move
semantics remain unchanged.

The strict result contains one updated parent per affected flow, one change per
target, the next scope revision and no deletions. Receipt correlation verifies
requested fields and exact version advances. Full preservation of original IDs,
timestamps and omitted fields belongs to the pending original-intent layer.
This dependency exposes no SQL endpoint or platform mutation yet. See
[executed evidence](../plans/migration/evidence/06.4-occurrence-batch-contract.md).

## Complete report forecast ownership

Platform exposes `prepareReportForecast` and its inferred result type from core.
The existing coherent occurrence view remains the only read/receipt/draft owner.
Forecast preparation retains all History while selecting finite open events;
complete date facts precede visibility filters. Neither immutable display rows
nor prepared balances grant mutation authority. See
[forecast evidence](../plans/migration/evidence/06.4-report-forecast.md).

## Prepared report balance projection

Platform exposes `prepareReportBalances`, `reportBalancePeriod` and inferred
result types from core. The caller supplies the coherent complete open forecast;
preparation does not create another read, cache or storage authority. Visibility
never changes the shared transfer calculation, and historical preferences cannot
become active current-account filters. See
[balance evidence](../plans/migration/evidence/06.4-report-balances.md).

## Shared report display composition

Platform exposes `createReportView` and its inferred row/view types from core.
The helper consumes the existing coherent occurrence view; it does not create
another authoritative read, collection, cache or transport. Original occurrence
and History identities remain distinct. Recorded metadata cannot authorize a
current edit, and historical inspection still pins its complete read and actual
archive. See [display evidence](../plans/migration/evidence/06.4-report-view.md).

## Data-aware report navigation

`reportNavigation` reuses strict shared report events and period calculation.
Previous follows actual retained data or an explicit stop-at-current chart mode.
Next checks any future candidate or only the next inclusive interval, with explicit
all/expense/unresolved filters. Paid open occurrences stay reachable; resolved/
deleted archives do not count as unresolved. Optional strict full-budget date
facts preserve anchors when candidates are filtered. Current input errors propagate;
only supported adjacent-bound failures disable a direction. The old five-year
retention cutoff is replaced under T0106/B11/B12. See
[navigation evidence](../plans/migration/evidence/06.4-report-navigation.md).

## Integer report aggregation

`reportDateFacts`, `reportPeriodData` and `upcomingReportExpenses` validate shared
projection input, preserve schedule/ordinal identity and retain original open or
frozen archive sources. Facts precede report filters. Payment dates determine
membership; safe integer effective open/actual archived amounts determine totals.
Transfers/deleted rows contribute no income or expense. Calendar bins include zero
periods; pay periods use occupied days or weeks and clamp the final extent.
Unresolved expense urgency uses explicit current date and includes supplied overdue
open bills only for offset zero. These pure helpers remain unmounted. See
[aggregation evidence](../plans/migration/evidence/06.4-report-aggregates.md).

## Shared report presentation

`presentBudgetReportOccurrences` reuses the same private read/receipt/draft assembly
as Planner. Complete payment-date selection sees calculation-only pending updates,
resets and grouped moves; original payment context remains intact. Strict committed
versions and tombstones, newer-read suppression and current authority retain their
existing owner. The output separates `readRevision` from `latestRevision`, preserves
actual entity values and frozen History, and contains no fabricated complete read
or persisted draft identity. `projectReportOccurrences` validates strict calculation
input before discarding only known window fields for exact ordinal projection.
The complete-read wrapper and Planner API preserve their contracts. See
[presentation evidence](../plans/migration/evidence/06.4-report-presentation.md).

Status: G2 established in slice 01.2. Slice 01.3 implements the [core primitives and calculation contracts](core-utilities.md), including inferred Zod shapes, money/date conversion, schedules and occurrence projections. The aggregate shapes below remain normative feature requirements, not claims of complete persisted-entity schemas. Phase 02.1 now generates catalog-checked raw database types; 02.2 implements a [strict session bootstrap](identity-bootstrap.md) and checks real SQL and hosted responses against it. Budget/account/category/flow/manual transaction/occurrence override/resolution command RPCs exist for their scoped contracts below; the new phase 03.1 shared adapter scenario exercises all seven mutation families against committed SQL with independent financial readback. Complete feature, native and packaged adapter conformance remains pending.

## Report occurrence presentation

The platform exports `projectBudgetReportOccurrences` and its inferred result type
from the shared core. Input is the complete validated budget occurrence read;
output is an inclusive payment-date slice with budget ID and scope revision.
Moved-in and archived rows are included exactly once; frozen history identity is
preserved. This result cannot replace the authoritative complete read or authorize
writes. Shared projection and mutation ownership remain separate; no report writer
or financial calculation is added. See
[report evidence](../plans/migration/evidence/06.4-report-occurrences.md).

## Atomic Planner move protocol

`occurrenceMoveCommandSchema` declares `occurrence.move`, a request/budget ID,
`expectedScopeRevision` and nonempty `moves`. Each move pins flow/schedule/position,
original flow version, nullable original customization version, target payment
date and exact decimal rank. Every target is unique, all moves share one target
day, and repeated parent references use the same original version. Financial
amounts, posting accounts, actor identity and unrelated fields are not writable
through this command.

`fn_occurrence_move` returns actual committed flow and occurrence-change entities
with a request ID, one scope revision and an empty deletion list. Each affected
flow advances once even when several schedules or positions change. Existing
customization IDs/fields survive; new IDs come from SQL. Replay returns the stored
receipt after checking current authority. Reusing a request ID with different
normalized input is rejected. The strict result schema checks unique entities,
complete parent membership, common budget/day and required date/rank fields.
`matchesOccurrenceMoveReceipt` additionally checks the exact requested identities,
next scope/row versions, open positions and date/rank values. The shared adapter
exposes `mutateOccurrenceMove`; `occurrence-move.mutate` maps to one
`fn_occurrence_move` RPC. Mismatches remain uncertain and request slots are released
for unchanged retry. Retired sessions cannot publish held replies. Both deferred
native transports refuse before credentials or IPC.

`occurrenceMoveIntent` validates the batch against a complete authorized original
read and stores only its original scope and affected full parents/customizations.
`occurrenceMoveIntentCommand` strips baseline context before RPC dispatch.
`matchesOccurrenceMoveIntent` additionally checks unchanged parent/schedule content,
stable existing IDs, every unrelated override, original creation times and one
commit timestamp. Serialized original context preserves those checks.

`preparePlannerMove` binds the semantic dragged event/day/anchor to complete
target-day peers from one original read, using exact schedule-position lookup.
Customizations moved in from other due dates participate; moved-out and archived
rows do not. Optional strict `planner` context stores only original display
identity, labels, dates and open status. It survives peer-only repairs while public
command extraction strips it together with the baseline. Existing intents without
that context remain valid.

The shared occurrence write union, owner, journal and active-budget session accept
grouped moves. Durable intent is written before dispatch. Since a move pins budget
revision, it overlaps every pending occurrence write in the same budget; ordinary
writes retain same-parent overlap. `matchesOccurrenceMoveOriginal` checks complete
affected originals before the whole optimistic batch becomes visible. All patches
preserve payment context and authoritative reads. Strict original receipt matching
precedes one complete publication; malformed or partial replies stay uncertain.
Exact replay after newer reads cannot replace current complete data. Version-one
journals and the 8 MiB bound stay unchanged.

Mounted grid, calendar and Move Event controls use that same owner. Gestures pin
their complete original read, survive background reads and recheck current
permission/lifetime before dispatch. `plannerMoveOccurrences` supplies complete
peer options independently of display filters. `getPendingIntent` returns a
validated defensive copy for unchanged recovery and explicit conflict review.
An older successful replay selects the event at its current authoritative date
when that read covers the receipt. Acknowledgment errors cannot reverse confirmed
writes. See [mounted evidence](../plans/migration/evidence/06.4-planner-move-ui.md).

## Indexed History read

`readHistorySearch` validates a strict query/status request and returns actual
frozen History entities only after complete chronological traversal. Each bounded
`history-search.read` call maps to `fn_history_search_read`; query, cursor, budget
revision and reindex generation/progress/completion must match. Changed permission,
counts, scope or tokens discard the entire result without automatic rebasing.
Caller cancellation, session retirement and transport deadlines reuse the existing
adapter lifetime. Native IPC reports this capability unavailable until its deferred
protocol is implemented. Local SQL uses its initialized identity and does not
remove the financial-entry recovery gate.

Migration 0150 is exercised through owner/editor/viewer reads, actual reindex
batches and committed SQL traversal through the shared adapter. See the
[search contract](search.md) and [execution evidence](../plans/migration/evidence/06.4-history-search.md).
Mounted History and hosted latency remain subsequent evidence.

## One mapping

SQL uses snake_case; platform results use descriptive camelCase. Compact reference aliases such as budget `nm`/`cur`, entity `bgt`/`upd`/`ver`, and flow `act`/`cat`/`sch` are replaced by `name`/`currency`, `budgetId`/`updatedAt`/`version`, and `accountId`/`categoryId`/`schedules`. The fresh-data contract requires no historical alias parser. Both adapters return identical validated JSON values, never driver-specific dates, numeric strings where a number is promised, or ORM objects.

| Primitive              | Database / API contract                                       | Defaults and rejection                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ID                     | UUID / canonical UUID string                                  | Server-generated on create; returned from committed mutation. Client-selected IDs only in explicitly validated import/restore protocols                                                         |
| Money                  | Integer minor units / safe integer number                     | Range ±9,007,199,254,740,991, with narrower nonnegative rules where required; reject fraction, nonfinite, overflow and precision loss. Parse database integers exactly before Number conversion |
| Currency               | Supported uppercase currency code / string                    | Explicit budget choice, immutable after financial data exists; no USD-only default or silent conversion. Every import/receipt must agree with the budget                                        |
| DateOnly               | SQL `date` / strictly valid `YYYY-MM-DD`                      | No implicit UTC parsing or timestamp truncation. Date-object display/compatibility conversion uses noon in an explicit user timezone; a legacy noon-UTC boundary is a distinct named conversion |
| Instant                | `timestamptz` / ISO 8601 UTC string with milliseconds and `Z` | Server clock for commit timestamps; no local timestamp without offset                                                                                                                           |
| Version/count/position | Integer / safe integer                                        | Version positive; count nonnegative; occurrence positions begin at 1; overflow is an error                                                                                                      |
| Sort rank              | Exact numeric / canonical decimal string                      | Ordered with decimal comparison, not lexical ordering or lossy floats; stable ID tie-break                                                                                                      |
| Quantity/rate          | Bounded exact numeric / canonical decimal string              | Quantity positive where applicable; preserve declared scale. Rates/ratios are not monetary totals; round a calculated money result once under the shared rule                                   |
| Nullable field         | SQL NULL / JSON `null`                                        | Read shapes include nullable keys. `undefined` is not a wire value                                                                                                                              |
| Patch field            | Absent key / no change; explicit null / clear nullable field  | Reject null on nonnullable fields; do not fill patch defaults that overwrite existing values                                                                                                    |
| Enum                   | Named domain value / descriptive literal                      | Reject unknown values. Convert observed compact codes at the inspection boundary only                                                                                                           |
| Structured field       | Validated JSON / inferred Zod shape                           | No `any` or unconstrained client financial JSON; reject unexpected mutation keys                                                                                                                |
| Object reference       | Immutable object ID plus validated metadata                   | Raw storage paths, signed URLs, credentials and embedded image bytes are not durable entity fields                                                                                              |

The effective-schema [object manifest](inventory/schema-objects.csv) owns every source relation/routine/trigger disposition. The following aggregate shapes specify the retained API fields and intentionally replace obsolete columns. A listed field is required in a read shape unless followed by `?`, which means present and nullable. Mutation envelopes below determine writeability. All monetary fields use Money, including sums and reports.

## Aggregate shapes

Mutable root entities share `id`, `createdAt`, `updatedAt`, `version`. Budget children include `budgetId`; personal entities include `ownerUserId`. A child returned inside an aggregate may use the aggregate version instead of exposing a separate independent write version; this must be explicit in its implemented schema.

| Shape                            | Retained fields beyond the common envelope                                                                                                                                                                                                                                                                                                                 | Read-only / defaults                                                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| User                             | `email?`, `locale`, `disabledAt?`                                                                                                                                                                                                                                                                                                                          | Auth-matching identity online; local identity has no required email; no public handle/staff/commercial columns                                        |
| Settings                         | `lastSelectedBudgetId?`, `language`, `numberLocale`, `timezone`, `dateFormat`, `fontSize`, planner/header/period/chart preferences, `singleTapEdit`, personal theme/icon selection, provider/model preferences, welcome state                                                                                                                              | Validated typed subobjects, bootstrap-hydrated. Provider credentials never appear here                                                                |
| Budget                           | `name`, `currency`, `receiptsFirst`, `themeId?`, `iconSetId?`, `permission`, `shareDetailsVisibleToAll`, `isAiGenerated`                                                                                                                                                                                                                                   | Server computes permission; default empty budget, receipts-first false; bundled asset selection is capability-aware                                   |
| Account                          | `name`, `description?`, `balance`, `iconName?`, `sortOrder`, `type`, `bankAccountId?`, `lastModifiedBy?`                                                                                                                                                                                                                                                   | `type` checking/savings; balance may be explicitly adjusted through a dedicated command; actor derived server-side                                    |
| Category                         | `name`, `description?`, `type`, `parentId?`, `iconName?`, `sortOrder`                                                                                                                                                                                                                                                                                      | `type` income/expense/transfer; children are derived; no client-supplied recursive ownership                                                          |
| Flow                             | `name`, `description?`, `accountId`, `categoryId`, `transferToAccountId?`, `autoPay`, `sortOrder`, `bankDescription?`, `showProgress`, `spansPeriod`, `schedules`                                                                                                                                                                                          | Booleans default false; bank stream hints are source-neutral and cannot authorize a match                                                             |
| Schedule                         | `id`, `flowId`, `amount`, `kind`, `intervalEvery`, `oneTimeDate?`, `startDate?`, `endDate?`, `weekdays`, `monthDays`, `startingPosition`, `resolvedPositions`, `deletedPositions`                                                                                                                                                                          | Kind one-time/weekly/monthly; unique sorted selections; month day 32 means last day. Resolution positions are read-only summaries                     |
| Occurrence                       | `flowId`, `scheduleId`, `position`, `name`, `description?`, `accountId`, `categoryId`, `transferToAccountId?`, `dueDate`, `payOnDate`, `paidDate?`, `status`, `plannedAmount`, `effectiveAmount`, `remainingAmount`, `balanceAmount`, `transactionTotal`, `transactions`, `sortOrder`                                                                      | Derived projection. `status` scheduled/pending/resolved/deleted. Five amount meanings below must not be collapsed                                     |
| OccurrenceChange                 | `flowId`, `scheduleId`, `position`, optional override fields corresponding to occurrence name/description/accounts/category/sort/amount/status/pay/paid dates                                                                                                                                                                                              | No override is distinct from a nullable override. Use a discriminated patch, not ambiguous null coalescing                                            |
| Transaction                      | `flowId`, `scheduleId`, `position`, `date`, `amount`, `description?`, `source`, `sourceIdentity?`, `receiptId?`, `historyId?`, `balanceState`                                                                                                                                                                                                              | Source manual/bank-reconciled/receipt; posting state derived. Receipt-linked rows cannot be directly edited as ordinary manual rows                   |
| History                          | `flowId?`, `scheduleId?`, `position`, `status`, `dueDate`, `payOnDate`, `paidDate?`, `name`, `description?`, `amount`, `budgetedAmount?`, account/category/transfer snapshot objects, `transactionIds`, `changeId?`, `trackActuals`                                                                                                                        | Status resolved/deleted; snapshots include original labels/icons/category ancestry and stable identities. No client-authored derived balance delta    |
| Access                           | `budgetId`, `memberUserId`, `email?`, `permission`, `acceptedAt?`, `invitedBy?`                                                                                                                                                                                                                                                                            | Invitation is separate from accepted access; view/edit/owner only                                                                                     |
| Invitation                       | `id`, `scope`, `permission`, `expiresAt`, `state`                                                                                                                                                                                                                                                                                                          | State pending/accepted/revoked/expired; token only in one-time issue response, never ordinary list/read                                               |
| Receipt                          | `date?`, merchant raw/normalized/address/country fields, `currency`, `subtotal?`, `tax?`, `tip?`, `total?`, `parseStatus`, `parseErrorCode?`, `reviewed`, `corrected`, `imageIds`, `thumbnailId?`, `sourceDocumentId?`, `source`, `batchId?`, `duplicateOfId?`, `adjustsReceiptId?`, `association?`, `lines`, `lineCount`, `providerModel?`, `confidence?` | Pending/complete/failed/held states remain distinct. Parse before review does not silently post finances; totals/associations checked on confirmation |
| ReceiptLine                      | `id`, `receiptId`, `lineNumber`, `rawText`, `name?`, `brand?`, `productKey?`, `taxonomyVersion`, `printedProductCode?`, `quantity?`, `unit?`, `unitPrice?`, `totalPrice`, `discount`, `taxable?`, `taxDeductible`, `categoryHint?`, `sizeProvenance`                                                                                                       | Preserve raw evidence and corrections; do not turn a printed product code into decoder-verified GTIN                                                  |
| ProductRecord                    | discriminated personal/budget owner, `gtin`, `gtinProvenance`, `name?`, `nameProvenance?`, `sizeQuantity?`, `sizeUnit?`, `packCount?`, `sizeProvenance?`, `photoId?`, `photoProvenance?`                                                                                                                                                                   | Field/provenance pairs coherent; canonical 14-digit GTIN plus appropriate checksum validation                                                         |
| ProductPairing / remembered name | owner scope, merchant key, printed abbreviation or GTIN, name/record reference, evidence provenance                                                                                                                                                                                                                                                        | Unique owner/key, never globally pooled. Deleted owners do not leave shareable ownerless records                                                      |
| PackageRead                      | actor, budget, photo hash, name/size/unit/pack count candidates, model, creation time                                                                                                                                                                                                                                                                      | Validated untrusted observation; needs user confirmation before replacing authoritative facts                                                         |
| ReceiptPosting                   | receipt, flow/schedule/position, amount, typed line composition, posting state                                                                                                                                                                                                                                                                             | Server computed; coherent with transactions, history and balance effects                                                                              |
| Mapping / SyncRule               | product/taxonomy or merchant key, `flowId?`, `source`, `createdBy?`, version                                                                                                                                                                                                                                                                               | Product exclusion and merchant routing are distinct kinds; source manual/suggested, no foreign-flow output accepted                                   |
| ShoppingList                     | `name`, `archived`, `sortOrder`, `createdBy?`, `itemCount`                                                                                                                                                                                                                                                                                                 | Empty list, archived false; item count derived                                                                                                        |
| ShoppingItem                     | `listId`, shared item entry, `checked`, `checkedBy?`, `checkedAt?`, `addedBy?`, `assignedTo?`, `manualUnitPrice?`, `sortOrder`, `closeout?`                                                                                                                                                                                                                | Shared entry: name, raw input, product/taxonomy, brand, quantity, unit, category hint, note. Closeout freezes planned/actual facts                    |
| Recipe                           | `title`, `instructions?`, `servings?`, `prepMinutes?`, `cookMinutes?`, `sourceUrl?`, `createdBy?`, `archived`, `sortOrder`, `ingredients`, `images`                                                                                                                                                                                                        | Ingredients use shared item entries. No public snapshot ID; prices/cost-to-make are derived in the reader's authorized budget                         |
| RecipeImage                      | `recipeId`, `objectId`, `sortOrder`, `primary`, `width`, `height`, `bytes`, `sha256`                                                                                                                                                                                                                                                                       | Positive validated dimensions, size cap, immutable object; no moderation dependency                                                                   |
| Theme                            | `name`, `description?`, `colors`, `fontFamily`, validated style settings, generation preferences                                                                                                                                                                                                                                                           | Personal ownership; typed light/dark palettes and accessible previews, no arbitrary executable CSS                                                    |
| IconSet / Icon                   | set name/description/style/default choice; icon key/name/description/category/tags, PNG object, generation state; personal overrides/hidden state                                                                                                                                                                                                          | Read-only bundled defaults; no public/revoked/like/moderation fields or generated SVG                                                                 |
| Notification                     | `kind`, typed authorized resource references/parameters, `readAt?`, `actionedAt?`, `response?`                                                                                                                                                                                                                                                             | Recipient-bound; translated at display/delivery; no arbitrary HTML                                                                                    |
| NotificationPreferences          | push opt-in, typed kind toggles, delivery hour, timezone, daily/weekly cadence, weekday, include past due                                                                                                                                                                                                                                                  | Separate permission/capability from user preference                                                                                                   |
| Job                              | `kind`, `scope`, `state`, `progress`, `errorCode?`, `retryAt?`, cancellation state, created/updated times                                                                                                                                                                                                                                                  | No secret values or raw provider prompts. Leases/fences/attempt receipts remain internal                                                              |

The reference `ddt` alias maps to deletion time in legacy field mappers, not a budget deadline, and has no column in the effective budget table. Replace that stale alias with the explicit mutation tombstone/revision contract; do not invent a deadline feature. Derived report shapes include typed filters, period, currency, totals, priced/unpriced/approximate counts, series and stable drilldown identifiers. History/search responses use `items` plus an opaque cursor with a stable timestamp/ID tie-break. The cursor binds scope, filter and sort; it cannot authorize access.

## Occurrence arithmetic

The implemented calculation contract uses a strict nested `Schedule.timing`
discriminated union in place of the flat schedule fields listed above. Its
one-time, weekly and monthly variants require their relevant dates/selections,
with explicit `startingPosition` and nullable `endDate`. Core calculation
snapshots omit persisted root metadata; later entity schemas compose these
primitives rather than treating the projection input as a write command.
The [core contract](core-utilities.md#schedules-and-occurrence-projections)
defines the exact exports, sign convention, override semantics and fixtures.

Use explicit signed income/expense/transfer semantics from the category and account context. For an unresolved tracked occurrence, `transactionTotal` is the sum of transaction magnitudes, `effectiveAmount` is the greater magnitude of planned amount and transaction total with the occurrence sign, and `remainingAmount` is the nonnegative difference with that sign. `balanceAmount` uses the remaining amount for unresolved projection. For resolved history, effective/balance amounts use authoritative actuals and remaining amount is zero. Deleted/skipped positions do not create a financial effect. The retained pure calculator fixtures decide all untracked, transfer, zero and partial-payment cases; this description does not license deriving a write from a client projection.

## Implemented history read contract

`packages/core/src/history.ts` exports `historyEntitySchema`,
`accountSnapshotSchema`, `categorySnapshotSchema`, `scheduleSnapshotSchema` and
their inferred types. The full entity includes root identity, budget, version and
UTC millisecond timestamps; stable non-null original `scheduleId`; nullable live
`flowId`, account/category/destination/change IDs; occurrence position/status and
dates; signed actual and nullable budgeted money; name/description; all four
snapshots; `trackActuals`; and unique `transactionIds`. Nullable fields are explicit.
This fresh contract supersedes the historical optional schedule alias in the
inventory table. No legacy alias is accepted.

The private SQL mapper and snapshot constraints are implemented in migration
`0022_history_snapshots`, with actual SQL-to-schema checks in
`scripts/tests/history-snapshots.database.test.ts`. Snapshots preserve original
labels, icons, category direction/ancestry/palette and the complete schedule timing.
Transfer snapshots must identify a distinct original account. The
[invariant contract](database-invariants.md#complete-retained-history-snapshots)
describes retention and canonical selection storage. This is a read entity, not
a client command accepting authoritative snapshots or computed balance effects.
Authorized feature reads and both adapters remain pending.

## Commands, results and errors

Platform reads receive scope plus validated filters. Mutations receive a stable `requestId`, explicit target IDs, `expectedVersion` for update/delete, and a schema-specific input. Actor, instance authorization, current balances, history snapshots, version increments and commit timestamp come from the trusted boundary. Authorization and mutation occur in one transaction. Batch commands identify each item and define all-or-nothing or durable resumable semantics explicitly.

Successful mutations return `{ requestId, entities, deleted, scopeRevision }` after commit. `entities` is a typed discriminated list of committed entity shapes; `deleted` contains kind/ID/version tombstones. A replay of an identical request returns its committed receipt; reuse with different input is rejected. Unknown network outcome remains reconcilable by request ID. No Broadcast receipt is needed to settle the initiating mutation.

Errors have `{ code, parameters, retryable, requestId? }`, with sanitized typed parameters. Required categories: invalid input, unsupported currency, amount overflow, unauthenticated, denied, not found, version conflict, duplicate request mismatch, dependency conflict, cancelled, capability unavailable, retry later and transport outcome unknown. A conflict may include the current authorized version/entity; it must not disclose a foreign resource. UI distinguishes required setup, denied permission and actual failure, and always releases loading/optimistic bookkeeping.

The [portable error contract](errors.md) now implements the strict G2 envelope,
shared exact SQLSTATE mapping, dispatch/cancellation policy and translated dialog
selection. Focused PostgreSQL/HTTP/browser checks pass; complete native/hosted
adapter lifecycle and mutation reconciliation remain required in phases 03/04.

## Implemented budget command contract

`packages/core/src/budgets.ts` exports `budgetCommandSchema`,
`budgetEntitySchema`, `budgetMutationResultSchema`, `budgetNameSchema`,
`budgetPermissionSchema` and inferred command/entity/result types. Platform
consumers use its public re-exports. The SQL entry point is
`public.fn_budget_mutate(request jsonb)`.

| Command         | Required envelope and input                                                                           | Current boundary                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `budget.create` | `requestId`, `input` with name/currency and optional `receiptsFirst`/`shareDetailsVisibleToAll` flags | Approved member creates an empty budget and owner together; flags default false      |
| `budget.update` | `requestId`, `budgetId`, `expectedVersion`, nonempty `patch` of those four fields                     | Current owner; omission preserves, null rejects; currency lock remains authoritative |
| `budget.delete` | `requestId`, `budgetId`, `expectedVersion`                                                            | Current owner; only empty budgets until the full disposal protocol exists            |

The complete read entity includes all G2 budget fields, permission, root version
and UTC millisecond timestamps. Exactly one `{ kind: "budget", entity }` entry
or one `{ kind: "budget", id, version }` tombstone accompanies `requestId` and
the committed budget `scopeRevision`. Tests parse actual SQL responses, reject
forged/read-only fields, compare normalized request replay, exercise both
isolation levels and verify rollback of coupled ownership/receipt/event writes.
Current local execution returns recovery-required until phase 05 enrollment.
The [invariant contract](database-invariants.md#authorized-budget-metadata-commands)
defines replay authorization, lock order, content refusal and pending adapters.

## Implemented account command contract

`packages/core/src/accounts.ts` exports the strict `accountCommandSchema`,
`accountEntitySchema`, `accountMutationResultSchema`, `accountTotalsSchema`,
inferred types and pure `calculateAccountTotals`. Platform consumers use its
schema/type re-exports. The SQL entry point is `public.fn_account_mutate(request)`.
The existing minimal account calculation projection remains a separate shape.

| Command                 | Required envelope and input                                                                       | Boundary                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `account.create`        | `requestId`, `budgetId`, `input` with name/balance and optional type/description/icon/rank        | Current editor/owner; checking and nullable defaults; omitted rank appends under lock           |
| `account.update`        | `requestId`, `budgetId`, `accountId`, `expectedVersion`, nonempty metadata `patch`                | Name, type, description, icon and exact rank only; omission preserves, explicit nullable clears |
| `account.edit`          | Same target/version plus complete `input` with name, description, icon, type and absolute balance | One atomic editor save; nullable fields required; rank and bank link remain unchanged           |
| `account.adjustBalance` | Same target/version plus `input: { balance }`                                                     | Explicit absolute safe integer balance; no client-computed delta                                |

Each result contains exactly one committed `{ kind: "account", entity }`, empty
`deleted`, the request ID and positive budget scope revision. The full account
entity includes every G2 account field, root/budget IDs, actor, version, UTC
millisecond timestamps, exact rank text and explicit nullable fields. Integer
money never passes through numeric-string coercion. All three final account
totals must be safe; actual SQL mappings and rollback are tested against these
schemas. [Database invariants](database-invariants.md#authorized-account-commands-and-aggregate-safety)
record authorization, replay, bank-link preservation and pending deletion/reads.

## Implemented category command contract

`packages/core/src/categories.ts` exports strict category command/entity/result
schemas and inferred types through the platform boundary. `category.create`
requires `requestId`, `budgetId` and input with name/type; nullable description,
icon and parent default to null, and an omitted rank appends within its group.
`category.update` requires the same scope/request plus `categoryId`,
`expectedVersion` and a nonempty patch of those six metadata fields. Recursive
children, palette values, actor and server metadata are never inputs.

A committed result contains one `{ kind: "category", entity }`, empty `deleted`,
request ID and positive budget scope revision. The entity has all G2 category
fields, root/budget IDs, explicit nulls, exact rank text, UTC millisecond times
and version. Self-parent read shapes and update input are rejected. Database
checks enforce the remaining same-budget/type/depth/cycle requirements.
[Category invariants](database-invariants.md#authorized-category-metadata-and-tree-commands)
record dependent-retyping/deletion restrictions and current authorization.

## Implemented flow aggregate command contract

`packages/core/src/flows.ts` exports strict flow command/entity/result schemas,
`scheduleEntitySchema`, inferred types and `scheduleEntityToProjection` through
the platform boundary. The SQL entry point is `public.fn_flow_mutate(request)`.
Creation requires name, account and category plus optional descriptions, transfer
destination, flags, rank and schedules. Nullable values default to null, flags to
false and schedules to an empty array. Update requires `flowId`, `expectedVersion`
and a nonempty patch. Both commands require `requestId` and `budgetId`.

Writable schedules use `{ amount, timing }`, composing the existing strict
one-time/weekly/monthly timing union, including explicit positive starting
position and nullable end date. An existing update child also supplies its `id`;
new children omit it. Repeated child IDs, root/child server metadata, resolution
arrays, bank matching identities and client-derived category direction are
rejected. Omitting schedules preserves the collection; supplying schedules
replaces it atomically, subject to the dependency rules below. Selections are
unique and sorted; duplicate selections remain errors.

Results contain exactly one `{ kind: "flow", entity }`, empty `deleted`, request
ID and positive scope revision. The complete flow contains full flat schedule
entities ordered by ID, each with root/budget/flow IDs, UTC millisecond times,
version, amount, relevant timing fields, explicit nulls/empty irrelevant fields,
and server-derived resolution summaries. `scheduleEntityToProjection` validates
and maps these entities into the existing nested calculation input without a
second recurrence implementation. Child scope/flow IDs and uniqueness are
validated against the aggregate.

The root expected version protects the complete schedule collection. Every
successful command advances the root once; changed children advance their own
versions, new children start at one, and unchanged children preserve metadata.
Removed unused children disappear from the complete returned collection rather
than becoming independent root tombstones. One flow change record identifies the
whole aggregate. [Flow invariants](database-invariants.md#authorized-flow-aggregates-and-stable-schedules)
define transactional authorization, financial dependency refusal and pending
explicit reversal/reposting, deletion, feature reads and adapters.

Migration `0029` uses one private date-only formatter for complete flow schedules,
canonical schedule definitions and history fields. It avoids an implicit
instant conversion, preserving valid ISO dates even when the session zone
skipped that calendar date. Native date equality, nullable fields and unchanged
used-schedule updates are verified under Pacific/Apia; UTC timestamps remain
separate from these calendar values.

## Implemented manual transaction command contract

`packages/core/src/transactions.ts` exports strict inferred manual command,
complete stored entity and committed-result schemas through the platform
boundary. `public.fn_transaction_mutate(request)` accepts create/update/delete.
Every command requires request ID, budget, flow, schedule, stable position and
`expectedFlowVersion`. Create takes an explicit date, nonnegative safe amount
and optional nullable description. Update/delete also require transaction ID
and `expectedVersion`; update accepts a nonempty amount/date/description patch.
Origins, posting state, receipt/import/history links, actor, derived amounts and
balance deltas are server-owned. Omission preserves metadata; null clears a
nullable description. Empty text remains distinct from null.

The full transaction has IDs, nullable live flow ID, stable schedule/position,
date, nonnegative amount, description, source, nullable source identity/receipt/
history IDs, posting state, UTC millisecond times and version. Its date uses the
explicit calendar formatter. A result includes one complete flow, one complete
transaction or one versioned transaction tombstone, and up to two changed
accounts. Unchanged accounts are omitted. Returned identities are unique and
share the flow budget; an upserted transaction belongs to a returned schedule.
One positive scope revision and request ID identify the whole committed result.

The [manual financial invariant contract](database-invariants.md#authorized-manual-transactions)
defines current permission, authoritative context, exact deltas and totals,
protected rows, replay and rollback. This scoped API handles open occurrences. Scheduled manual History creation uses
`occurrence.resolve`/`occurrence.skip` through the existing resolution boundary;
[A116](../plans/migration/evidence/06.4-history-creation-audit.md) establishes that
operation. Receipt/import-specific editing and matching retain phases 08/09.
Later sections record implemented combined Save, grouped writes, adapters and reads.

## Mapper and consumer verification

01.3 implements pure primitive/money/date/schedule/projection fixtures; 02 owns real SQL-to-JSON mappings and permission checks; 04 owns shared mutation semantics and both adapters. Each aggregate above still needs equivalent local/hosted reads and writes, null/omitted patch tests, invalid enum/ID/date tests, safe-limit and aggregate-overflow cases, timezone/DST cases, committed version/timestamp checks and cross-scope denial. Native/hosted execution is separate from pure schema coverage.

The [operation manifest](inventory/api-dispositions.csv) enumerates the inspected route surface and assigns every operation a feature/phase disposition. It preserves user operations, not the old HTTP transport. [AI](ai-features.md), [bank imports](bank-imports.md), [events](change-events.md), [schema invariants](schema-inventory.md) and [behavior/test dispositions](behavior-inventory.md) refine these shapes. Every implemented mapper must add its exact exported Zod schema and fixtures to G8. Core schemas, the private history mapper and budget/account/category/flow/transaction/occurrence command/result schemas are listed there; authorized feature reads and adapter mappings remain pending.

## Implemented occurrence override commands

`occurrenceCommandSchema` accepts `occurrence.update` and `occurrence.reset`.
Both require request/budget/flow/schedule IDs, one-based position and expected
flow version. Update requires `expectedVersion: null` when creating an override,
or the existing positive version when changing one. Reset requires its positive
version. Each update field explicitly chooses `{ operation: "set", value }`
or `{ operation: "inherit" }`; omission preserves the existing override.
Explicit null clears only nullable description, destination and paid date.
Allowed fields are name, description, account/category/destination, planned
amount, exact rank, scheduled/pending status and pay/paid dates. Resolution and
derived financial values are not ordinary override input.

`occurrenceChangeEntitySchema` returns the complete flat entity with optional
override fields and server identity, timestamps and version. Missing and null
fields remain distinct. `occurrenceMutationResultSchema` requires one complete
flow, one occurrence change or versioned tombstone, and zero to four changed
accounts. Its refinements enforce unique same-budget entities and flow/schedule
membership. The flow version advances once per new command; transaction IDs
and versions remain unchanged by reassignment. One scope revision covers all
committed changes. Both adapters still need their feature-facing consumers.

## Implemented occurrence resolution commands

`resolutionCommandSchema` accepts `occurrence.resolve`, `occurrence.skip` and
`occurrence.unresolve`, each with request/budget/flow/schedule IDs, position and
expected flow version. Resolve requires an explicit nullable `paidDate` user
choice. Skip adds no input fields. Unresolve requires history ID, expected
history version and explicit boolean `reverseBalance`; the choice only affects
reversal of a no-transaction resolution. No command accepts a client amount,
actual, account context, snapshot, actor or balance delta.

`resolutionMutationResultSchema` returns one complete flow plus one history
entity or history tombstone, all archived/restored transaction entities and up
to two affected accounts. Same-budget entities are unique; history must match
its schedule's resolved/deleted position, and every history transaction ID must
match a returned archived payment. Restored payments have null history links,
share one occurrence and require an open returned schedule position. No record
count quota is introduced for the attached transactions.

History uses stored name/description overrides, original schedule amount as
`budgetedAmount`, signed actual transaction magnitudes when payments exist,
and effective planned magnitude otherwise. Full original account/category/
transfer/schedule snapshots preserve labels, icons, category ancestry and
palette rank. Explicit null description remains cleared. Due/pay dates use the
calendar boundary; paid date is the explicit choice, nullable for skipped
history. The retired tracking flag remains `false` for newly created history.
It is not derived from independent progress or period preferences.

## Personal secret wire boundary

`packages/core/src/personal-secrets.ts` defines a provider request, consistent
status (`provider`, `configured`, nullable millisecond `updatedAt`), authorization
request (`provider`, `operation`) and authorization receipt (`authorizationId`,
`provider`, `operation`, millisecond `expiresAt`). Store consumes only an
`authorizationId` and an exact printable ASCII value of 1–8192 bytes. Use/remove
consume only the authorization ID. Unknown keys, actor/session selectors and raw
Vault references are rejected. Types are inferred from these strict schemas.

Status never returns a key or Vault reference. Decrypted lookup is service-only;
it is not a browser response contract or a client persistence interface. A
successful transaction consumes the short-lived authorization once; an uncertain
transport outcome must not automatically mint a replacement authorization or
repeat a write. Provider consumers and translated feature errors retain their
phase 08/02.5 owners. The [file and secret contract](files-and-secrets.md) records
the trusted-service model, logging prerequisite, one-transaction identity checks
and exact limits of the executed local/hosted evidence.

## Private search maintenance contracts

`packages/core/src/search.ts` validates private reindex requests and receipts,
worker claims and committed dispositions. Requests contain a UUID, an existing
personal/budget scope, an allowlisted resource and bounded language text. Personal
ownership is derived from the current actor. Receipts contain the request/job
UUIDs, safe positive generation, resource and canonical language. Claims stay
private; results distinguish progress/completion, lost leases, cancellation,
denied authority and supersession without returning a token or raw error text.

The original `0039` increment supplied the private database operation. Migration
`0043` now wraps it in the authorized feature-facing command described under
[user job capability](#user-job-capability), preserving canonicalization, generation
and committed progress. Both adapters must preserve the validated results and the
[search contract](search.md); native execution remains deferred.

## Shared data adapter increment

The [03.1 evidence](../plans/migration/evidence/03.1-adapter-boundary.md) records
strict connection/session contexts, scope-owned cancellation, validated commands
and committed receipts, and exact request correlation. Context identifiers isolate
work and never authorize a database actor. Bootstrap establishes instance/user
identity before mutation dispatch. Timeout and caller cancellation differ;
a dispatched write with an uncertain outcome never retries automatically.

Local bootstrap has no ordinary request deadline: the native supervisor owns
initialization/recovery until completion, failure or application shutdown. The
caller can stop waiting or change connections at any time; late results are
discarded and UI admission is released. Stopping a waiter does not stop the
native lifecycle or claim rollback. The native command retains its own admission
until it settles, so repeated cancelled waits cannot create an unbounded queue.
Hosted bootstrap and all mutations keep their validated ordinary deadline
(ten seconds by default, at most thirty seconds). This exception is selected by
the captured connection mode and operation, never a feature-supplied opt-out.

The hosted transport uses fixed canonical RPC destinations, a publishable key
and the selected user's access token. It refuses redirects and bounds JSON to
8 MiB in both directions. Decoded routing claims detect mismatches while the
hosted gateway and SQL remain the authentication authority. New bootstrap attempts
fence older asynchronous work. HTTP effects are supplied at composition; desktop
composition must use the required native network path. Features consume the
shared interface without choosing their own transport. The native implementation
and other capability families remain required by phase 03.

## Local startup progress

`LocalStartupProgressCapability.read(connection, options)` returns the strict
`localStartupProgressSchema`: one `stage` from `waiting`, `preparing`,
`credentials`, `initializing`, `recovering`, `schema`, `recovery-required`, or
`failed`. It contains no paths, credentials, process output, counts, percentages,
or financial data. This is an informational hint; only validated bootstrap can
establish identity, and phase 05 recovery enrollment still gates financial entry.

The native `local_startup_progress` command uses the existing version-one
bootstrap request envelope and reply correlation. It accepts only the bundled
main WebView under an explicit capability permission. It reads a small snapshot
with a nonblocking lock, bypassing the startup worker queue and data-command
slots. It does not initialize, retry, cancel, or mutate the database. The native
snapshot belongs to the bootstrap's connection ID, generation, and mode; a
nonmatching connection sees `waiting` without another connection's stage.

The platform reader captures the selected connection and invalidates results on
caller cancellation or scope change. Each reader admits one native read until
its underlying invocation settles, even if its caller stops waiting. Progress
reads retain an ordinary bounded deadline; local bootstrap remains exempt.
Malformed, extra-field, uncorrelated, and raw native failures become sanitized
platform failures. Progress cannot bind a session or grant access.

The retained `LocalStartupProgress` component mounts while its owner's bootstrap
wait is pending. It polls serially every half second after settlement, stops
after three consecutive read failures, and offers an explicit progress-read
retry. Stopping the wait cancels observation and notifies the bootstrap owner;
it does not claim to stop initialization. Unmount and generation changes discard
late results and release timers/listeners. Progress announcing
`recovery-required` is displayed as finishing startup until the owner's validated
bootstrap resolves. Full mode-entry/bootstrap composition remains phase 06.1.

## Session-owned browser bootstrap

`packages/platform/src/session-bootstrap.ts` provides `createSessionBootstrap` for
one selected adapter connection. Composition owns this instance; feature consumers
share `ensure`, `getSnapshot` and `subscribe`. The state distinguishes unknown,
checking, ready, required, error and signed-out. A ready snapshot includes the
validated instance/user context and bootstrap prerequisites. Required membership
or local setup is not an error or authorization grant.

Concurrent callers share one bootstrap request. A cancelled caller stops only its
own wait; bootstrap belongs to the session. Hosted deadlines remain owned by the
data adapter. Errors are retained without automatic retries; `retry` starts another
request only for a retryable failure. Clearing or changing the adapter scope, or
disposing this owner, clears retained data, aborts pending work, releases listeners
and rejects late results. Authentication loss clears the selected scope. A new
connection needs a new owner even when restored instance/entity identifiers repeat.

`hydrate` accepts prerequisites already obtained through the same selected data
adapter before feature mounts. It is not a persistence, authentication or permission
shortcut. It accepts only unknown state, copies and validates the result, and
freezes retained nested objects. It cannot replace an in-flight or established
session. Later feature reads, mutation reconciliation and invalidation of loaded
collections remain phase 04.2/04.3 responsibilities. Browser Auth composition and
navigation consumers must use this owner before 04.1 is complete.

## Same-session prerequisite refresh in 06.2

The hosted `refreshBootstrap` method requires the current session and maps
`bootstrap.refresh` to the existing no-argument bootstrap RPC. It preserves an
established transport binding while independent authorized reads and writes run.
It cannot establish an unbound session. Invalid, revoked or failed refreshes fence
in-flight results and future requests; dispatched writes retain unknown-outcome
semantics. Identity changes fail closed, and a superseded refresh cannot invalidate
a newer binding. Initial bootstrap retains its original replacement semantics.
The owner coalesces refresh calls, preserves the mounted ready state while waiting,
and removes ready capabilities on failure or revoked prerequisites. The deferred
native mapping explicitly rejects this hosted operation; local refresh retains its
existing initial-bootstrap route. See [navigation controller evidence](../plans/migration/evidence/06.2-budget-navigation-session.md).

## Browser identity composition within 04.1

`createBrowserSession` owns the selected project, Auth client, adapter scope and
shared bootstrap owner. Only public connection metadata and nonsecret identity
snapshots reach feature consumers. Auth tokens remain behind `packages/platform`;
persisted credentials are checked against the selected project before refresh.
Gateway and database verification establish authorization, not client JWT decoding.

Sign-out clears scoped data immediately, removes persisted credentials before
remote logout settles and invalidates other tabs through both Auth events and
storage changes. Group selection and disposal cancel old adapter work. Preferences
include canonical project origin alongside instance/user IDs to isolate restored
clones. See [actual browser evidence](../plans/migration/evidence/04.1-browser-auth.md).
Financial collections and mutation reconciliation remain phase 04.2 work.

## Browser budget collections and mutation recovery

Migration `0040` exposes `fn_budgets_read({})` through `DataAdapter.listBudgets`.
The strict result contains full authorized budget entities and a personal
`scopeRevision`; an empty list is a valid authorized result. No client actor or
budget filter is accepted. Missing session/membership remains an explicit error.
This is distinct from a budget mutation receipt's budget-scope revision.

`BudgetCollection` hydrates bootstrap summaries, owns coalesced reads and layers
pending presentation over immutable confirmed records. Committed receipts must
match request ID, action, target and expected next version. Tombstones, local
mutation epochs and personal revision ordering reject stale effects. Session
invalidation clears every live row, queue and subscription callback.

The browser journal persists each command before dispatch in a canonical
project/instance/user namespace. Unknown outcomes require explicit same-command,
same-request-ID retry, including after reload. Stored commands are validated;
damaged storage is preserved and blocks new writes until recovery. The shared
`request`/`requestOrThrow` UI API keeps modal failures and settled cleanup while
committed RPC responses replace transport event confirmation. See the
[mutation evidence](../plans/migration/evidence/04.2-browser-mutations.md) for
actual checks and remaining feature/native/managed-service obligations.

## Retained manual budget consumers

The browser collection exposes full immutable confirmed details separately from
its summary and optimistic rows. Bootstrap summaries leave details absent;
authorized reads and correlated committed receipts populate them. Deletion,
revocation and session disposal remove them. Editing uses the original confirmed
version and patches only edited fields, preserving unrelated budget settings.

Manual creation validates name and currency through shared contracts. Its dirty
state includes currency-only changes. A conflict preserves the draft and loads
current authorized data for explicit server acceptance or a new version-bound
retry. A newer competing version requires another decision. Unknown write outcomes
retain the original UUID/payload for exact replay. Read failures expose a retry;
revoked access closes the edit/conflict consumers. See the
[manual-form evidence](../plans/migration/evidence/06.2-budget-forms.md) for actual
scope and remaining grid, appearance, sharing and co-owner deletion obligations.

## Budget deletion ownership snapshots

`budgetOwnershipRequestSchema` accepts only a budget ID. `budgetOwnershipSchema`
requires that same target, a positive safe budget version and a positive safe owner
count. `DataAdapter.readBudgetOwnership` owns validated scoped IO and request/result
correlation. The read is current-owner-only and exposes no identities. Native UI
mapping remains explicitly unavailable. A count snapshot is not deletion authority:
row version does not change for every membership transition.

The retained delete consumer loads the count before confirmation, displays a
translated multi-owner warning, and exposes a retry for failed reads. SQL rechecks
owners under the identity serialization row before deletion. A co-owner added after
the read causes an atomic refusal and refreshed warning. A lost delete response
retains the original request and uses exact replay without rereading its deleted
target. Recovery keys survive a refusal and cascade only with a permitted deletion.
See [ownership evidence](../plans/migration/evidence/06.2-budget-ownership.md).

## User job capability

`DataAdapter.jobs` implements the existing `JobCapability` read/cancel contract;
`requestReindex` exposes the validated reindex request/receipt. Hosted operations
map to `fn_job_read`, `fn_job_cancel` and `fn_search_reindex`. The first is a read;
the latter two use the shared committed-request correlation and uncertain-outcome
boundary. Worker claim/run capabilities remain service-only and separate.

The current requesting actor owns visibility, with personal ownership, current
budget access or actual instance administration as appropriate. Status excludes
worker credentials, parameters and diagnostics. Cancel is versioned and uses common
receipt replay after current authorization; wrong-job replies and stale scopes
cannot confirm it. Reindex still delegates canonicalization/generation to the
existing private command and retains local recovery gating. See
[executed capability evidence](../plans/migration/evidence/04.4-job-capability.md).

## Progress-safe job continuation

The internal service-only `fn_job_yield` accepts only the current job ID, claim
token and fence. The transaction holds the established identity/job lock order,
rechecks current resource authority, cancellation and reindex generation, and
requires a live lease and authoritative progress beyond the attempt's starting
snapshot. It cannot dispatch another kind or trust caller-reported progress.

A successful yield closes the worker attempt as `succeeded`, retains the committed
cursor, clears the lease and queues the job for continuation. It increments the
current total-attempt ceiling (`maxAttempts`) by exactly one. This field includes
successful continuations; it is not a fixed data-size quota. Attempts/fences remain
monotonic and real failures retain their original bounded allowance. A lost or
duplicate yield reply cannot grant an additional continuation. Zero-progress,
stale and expired claims cannot extend the ceiling. Revocation, cancellation and
supersession settle the job instead. Safe integer overflow fails atomically.

Existing live attempts initialize their starting snapshot to current progress and
must make new progress before yielding. Attempt snapshots stay private. The job
version, personal identifier and pending delivery row commit with the yield;
heartbeat-only and rejected yield calls produce no version event. Actual local
and hosted SQL schema checks do not establish hosted dispatcher acceptance.

## Hosted worker invocation

The `eb-job-dispatch` service accepts an empty JSON request and authenticates the
trusted default service key before any SQL work. It calls only `fn_job_claim`,
`fn_job_run` and `fn_job_yield` on the configured canonical project origin. These
privileges never enter browser capabilities. A claim selects work in SQL; the
caller cannot provide a kind, actor, job, SQL name or batch size.

Each invocation claims at most one job, executes at most eight 200-row pages and
uses progress-safe yield. Request-body time shares the 60-second absolute deadline
and the 40-second work threshold that reserves time for yield. Each HTTP call is
bounded to ten seconds with a 16 KiB response limit, and redirects are refused.
Unknown replies stop the invocation without replay; durable SQL leases/cursors
control later recovery. Responses contain disposition and bounded counts only.
The endpoint has no browser CORS policy and never returns claims, inputs or private
diagnostics. Actual hosted scheduling, delivery and budget proof remain required.

The version-4 response also carries independent change, backup and restore
maintenance summaries. After delivery, those three sequential maintenance paths
run concurrently with any remaining job work, bounded to four simultaneous
outbound calls. Elapsed budgets and the absolute invocation deadline remain in
force; restore-image leases use a separate UTC clock. Service-only restore
housekeeping selects expired/cancelled staging in SQL and never accepts caller
identity. See [portable maintenance](portable-backups.md#scheduled-restore-maintenance).

## Private hosted scheduling

Hosted-only `0045_hosted_dispatch` introduces owner-only operational controls and
no initial configuration. Safe logging is checked before credentials are accepted.
The caller must preflight before parameter transport. Vault creation uses a
nonsecret placeholder, followed by the encrypted update helper. Rotation retains
the same binding and disables the owned schedule. No application role receives
configuration access or scheduler execution privileges.

The owned cron entry contains only the fixed tick command. Existing job identity,
execution user/database, command and interval must match before modification.
One asynchronous request is tracked until an observed response or 75-second expiry;
its HTTP timeout is 65 seconds. Failures back off up to five minutes. Stored status
contains only bounded counters, a recognized outcome and an HTTP status. An HTTP
200 is invocation acceptance, not financial completion or change-delivery receipt.
Only the owned queue request and at most 100 old owned history records are cleaned.

Scheduled calls use a public API key and the service secret in standard
Authorization; direct secret-API-key callers remain supported. The actual managed
network extension must pass synthetic cross-origin credential controls before
activation. Source review and SQL queue peers do not establish redirect safety.
D585 retains this pending transport obligation. Acknowledged outbox publication,
retention and combined hosted runtime proof remain required.

## Fenced change-delivery protocol

Shared `fn_change_delivery_claim` selects at most four due, unacknowledged revisions
and assigns each a token, monotonic fence and 60-second lease. Hosted services
receive only minimal private messages and claim references. The local application
and all user roles remain denied. Initial hosted Broadcast uses the same message
builder and does not mark delivery acknowledged.

`fn_change_delivery_finish` requires exact live scope/revision/token/fence values.
An explicit acceptance marks delivery; retry leaves it pending with bounded
backoff. A stale or duplicate finish cannot settle a replacement claim. Batch
references are canonicalized and sorted before writes, and a persistence failure
rolls back every acknowledgement. Unknown claim/finish responses recover through
durable state without replaying a financial mutation.

Strict core schemas correlate topics, scopes and revisions, bound messages and
reject duplicate references or additional fields. The SQL protocol alone does not
establish external receipt. The HTTP publisher must validate the exact Realtime
acknowledgement before requesting accepted settlement; managed publication,
retention and cursor/full-resync composition remain required.
