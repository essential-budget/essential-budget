# Budget financial collection reads

The platform exposes `listAccounts`, `listCategories` and `listFlows` for the
current authenticated hosted session. Each accepts only `{ budgetId }` and returns
that budget identifier, the current budget permission, its nonnegative scope
revision and a complete `items` collection. The existing account, category and
flow schemas validate every entity. Item identifiers are unique and every item
must belong to the returned budget; the adapter also correlates that budget with
the request. Unknown fields, unsafe financial values and malformed responses are
rejected before publication.

Shared migration `0123` adds `fn_accounts_read`, `fn_categories_read` and
`fn_flows_read`. Each hardened definer routine calls the private
`fn_budget_contents_context` validator. The current actor must be authenticated,
have active instance membership and have access to the target budget. View, Edit
and Owner can read; instance administration does not confer budget access. Missing
and inaccessible targets share the denied result. The request cannot supply an
actor, permission or revision. Anonymous and service-role execution is revoked;
client roles cannot call the private helper.

Authorization, budget revision, rows and schedule children use the calling
statement's snapshot through stable functions. Collections sort by numeric rank
then identifier. Existing SQL serializers preserve integer minor units, date-only
schedule fields, UTC instants and entity versions. The reads add no stored field,
mutation, event or backup format; existing financial entity inventories continue
to apply.

The adapter starts independent requests without a shared serial queue. Each uses
the existing instance/person lease, bounded deadline, cancellation and guaranteed
slot cleanup. Wrong-scope or malformed replies become retryable read errors.
Changing the session invalidates late replies. Deferred native reads return
capability unavailable before dispatch; this is a website/PWA implementation
boundary and requires no GCP.

These reads are prerequisites for financial entry and account/category screens.
They do not make grid selection a financial navigation action or declare an
unimplemented destination complete. The next entry controller must start required
reads concurrently, discard stale budget work and distinguish setup requirements
from denied and retryable error states.

## Budget-entry lifetime

`BrowserSession.ready().budgetEntry` owns a single active financial opening for
that instance and person. `open` starts account/category/flow reads concurrently;
repeating the same pending opening coalesces. A coherent snapshot requires equal
budget identifiers, permissions and revisions. One complete reread can reconcile
an ordinary concurrent change; a second mismatch exposes a bounded retryable
error. Required setup chooses the first empty Accounts, Categories or Flows
segment, otherwise Planner.

A budget switch clears the old snapshot and cancels its work immediately. New
reads wait for the canceled opening to settle so it releases shared adapter slots.
Close followed immediately by reopen follows the same rule. Errors abort unfinished
siblings, clear financial data and preserve denied/authentication/membership states
separately from retryable errors. Explicit retry cannot reuse a failed promise.
Late responses and reentrant selection/disposal cannot publish into a newer
opening. Sign-out, group changes and session teardown dispose the controller;
a fresh sign-in receives a new idle controller.

The entry result is parsed into detached data with a readonly root and readonly
collection arrays. It does not persist budget selection, mutate financial records,
or subscribe financial routes to live updates. Those consumers must use the
existing navigation mutation, financial mutation pipeline and convergence boundary
as their retained screens are implemented. No route placeholder is treated as a
completed destination.
