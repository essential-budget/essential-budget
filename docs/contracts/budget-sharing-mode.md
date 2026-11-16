# Explicit Personal/Shared transitions

Status: command/receipt contracts, hosted SQL, platform dispatch, coherent current review and
durable intent storage and mutation ownership are verified. Sharing/recovery composition and retained
English/Spanish controls are locally verified. Managed deployment remains separately pending.

The saved mode is an explicit budget setting. It is not inferred from member counts, invitation
issuance or acceptance. A Shared budget may have one owner. The existing `budget.update` contract
continues to reject a `sharingMode` patch. Sharing-list visibility is a separate setting.

`budget-sharing-mode.set` takes a request UUID, budget UUID, `personal` or `shared` target,
expected budget version and expected budget scope revision. The revision binds the reviewed
membership/invitation state, including changes that leave the budget entity version unchanged.
There is no caller identity, permission, trusted affected count or list of arbitrary users to remove.
All fields are strict, identifiers are validated and integers stay within safe bounds.

The owner-authorized Personal transition removes accepted View/Edit grants and cancels
pending View/Edit invitations together. Accepted co-owners and pending Owner offers remain.
Shared changes the saved grouping without granting access. This retains the approved reference's
explicit choices and co-owner protection while moving its sequential cleanup into one transaction.
Public access and commercial restrictions remain excluded. An unchanged mode is not a basis for
silently removing access: any Personal cleanup must be an explicit reviewed request.

The committed receipt binds command, request, budget, actor and target mode to the previous mode,
resulting budget version, removed-member count, canceled-invitation count, commit instant and budget
scope revision. A Shared receipt cannot claim any removed members or canceled invitations. Counts
are nonnegative safe integers; versions and committed revisions are positive safe integers.

`matchesBudgetSharingModeReceipt` requires the exact authenticated actor, request, budget and mode.
Every committed command advances the reviewed scope revision once, including an unchanged result.
The budget version advances once when mode changes or Personal cleanup changes accepted/pending
access; otherwise it stays unchanged. Matching uses differences so upper-bound checks do not add
beyond safe integer bounds. Malformed, private-field-expanded, foreign or impossible receipts fail.
A receipt acknowledges a historical command only; it does not establish current mode or access.

The SQL implementation derives identity and verifies current active session, instance membership
and budget ownership in the mutation transaction, including before exact receipt replay. Another
administrator has no budget-owner bypass. A changed review conflicts before cleanup. Reusing a
request UUID with another normalized payload is refused. A replay returns the original receipt
without restoring later-changed mode or access.

Personal cleanup uses the existing member-removal, pending-cancellation, selection cleanup,
audit, notification/delivery and personal/budget invalidation contracts atomically. Financial rows,
backup history, co-owners, instance memberships and unrelated personal ordering remain intact.
Version/revision overflow must roll back every effect and the receipt. Concurrent acceptance,
promotion, owner loss, changed review, lost reply and exact recovery require actual SQL evidence
before this operation is dispatched. Current read coherence and translated confirmation bind the
mounted controls to the same reviewed command.

Portable contracts alone supply neither authority nor hosted/native implementation evidence.

See the [executed portable contract evidence](../plans/migration/evidence/07.1-budget-sharing-mode-contract.md).

See the [executed transaction evidence](../plans/migration/evidence/07.1-budget-sharing-mode-sql.md).

The named `budget-sharing-mode.mutate` operation is exposed through `DataAdapter.setBudgetSharingMode`.
The existing hosted transport dispatches its exact body and confirms only correlated receipts.
Known refusals remain distinct from an unknown dispatched outcome. Late replies after cancellation
or session retirement cannot confirm state. Local and deferred native paths reject the operation
before credentials or IPC. See the
[executed platform evidence](../plans/migration/evidence/07.1-budget-sharing-mode-platform.md).

`reviewBudgetSharingMode` derives affected and protected counts only from matching current budget,
member and invitation snapshots with exact actor, budget version, visibility and budget revision.
It distinguishes changed reads from current nonownership, preserves explicit grouping with a sole
owner, includes expired/unbound ordinary offers and returns detached frozen results. The scoped
`createBrowserBudgetSharingModeJournal` stores only exact command intent; corrupt or conflicting
records remain visible. See the
[review/journal evidence](../plans/migration/evidence/07.1-budget-sharing-mode-review-journal.md).

`createBudgetSharingModeSession` binds coherent current reads to exact durable intent, dispatches
through the shared mutation pipeline, retains uncertainty across reload, and confirms only correlated
receipts. Explicit retry preserves the original command. Current reads establish mode after outcomes;
old receipts cannot restore historical grouping. Storage-only recovery repairs missing records and
failed cleanup without replay. See the [mode owner evidence](../plans/migration/evidence/07.1-budget-sharing-mode-session.md).

## Composed owner and retained controls

The sharing owner captures the mode adapter and scoped journal with the existing member/invitation
children. One parent batch coordinates independent reads and monotonic budget revision floors; the
mode child never nests that batch. Member and invitation consumers share an in-flight resource read
inside this fixed session/budget. Each consumer keeps its cancellation boundary, and the final
consumer's cancellation aborts the transport. A retired read cannot replace newer work. The existing
adapter admission bound stays unchanged.

Mode outcomes refresh observed sibling lists. Member/invitation outcomes refresh an observed mode
review. Parent authority errors, unresolved self-membership recovery, session invalidation and disposal
retire or invalidate mode with the other sharing children. Personal revision clocks remain separate.
Recovery discovery includes the mode journal, including pending originals for budgets no longer owned.

The retained sharing page offers explicit Personal and Shared review in English and Spanish. A
Personal confirmation names affected View/Edit members and pending offers, including expired offers,
and protected accepted/pending owners. Shared explains that grouping grants no access and permits a
sole owner. Choosing Personal again can explicitly review remaining ordinary-access cleanup.

The confirmation retains its original counts and exact command. Changed version/revision disables
confirmation and requires a new review. Counts never become trusted write fields. The shared modal
focuses its Close action when presented. Saving is provisional; uncertain results require explicit
original retry. Reload does not replay remote writes. Storage-only repair, current-read errors and
retry errors remain distinct, including after current ownership loss. A historical receipt cannot
rewind newer grouping or grants. User instructions describe both languages in
[Budget sharing](../user-documentation/budget-sharing.md).

See the [executed composition/control evidence](../plans/migration/evidence/07.1-budget-sharing-mode-controls.md).
