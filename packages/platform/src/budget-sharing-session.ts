import { createBrowserBudgetSharingRecovery } from "./budget-sharing-recovery.js";
import {
  sessionContextSchema,
  uuidSchema,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { BudgetCollection } from "./budget-collection.js";
import type { SubscriptionCapability } from "./capability-contracts.js";
import type { ReadBatches } from "./read-batches.js";
import {
  createCollectionConvergence,
  type CollectionConvergence,
} from "./collection-convergence.js";
import {
  createBudgetSharingOwner,
  type BudgetSharingData,
  type BudgetSharingOwner,
} from "./budget-sharing-owner.js";

/** Lazy per-budget owners share the authenticated lifetime, not financial navigation. */
export function createBudgetSharingSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  projectReference: string;
  storage: Storage;
  data: BudgetSharingData;
  budgets: Pick<BudgetCollection, "getSnapshot" | "subscribe" | "refresh">;
  readBatches: ReadBatches;
  subscriptions?: SubscriptionCapability;
  foreground?(listener: () => void): () => void;
  invalidated(error: PlatformError): void;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parentLifetime = input.lifetime,
    lifetime = new AbortController(),
    projectReference = input.projectReference,
    invalidated = input.invalidated.bind(input),
    foreground = input.foreground?.bind(input),
    schedule = input.readBatches.run.bind(input.readBatches),
    readBatches = Object.freeze({ run: schedule }),
    subscriptions = input.subscriptions
      ? Object.freeze({
          subscribe: input.subscriptions.subscribe.bind(input.subscriptions),
        })
      : undefined,
    budgets = Object.freeze({
      getSnapshot: input.budgets.getSnapshot.bind(input.budgets),
      subscribe: input.budgets.subscribe.bind(input.budgets),
      refresh: input.budgets.refresh.bind(input.budgets),
    }),
    data = Object.freeze({
      readBudgetMembers: input.data.readBudgetMembers.bind(input.data),
      setBudgetSharingMode: input.data.setBudgetSharingMode.bind(input.data),
      mutateBudgetMember: input.data.mutateBudgetMember.bind(input.data),
      readBudgetSharingInvitations:
        input.data.readBudgetSharingInvitations.bind(input.data),
      issueBudgetInvitation: input.data.issueBudgetInvitation.bind(input.data),
      setBudgetInvitationRole: input.data.setBudgetInvitationRole.bind(
        input.data,
      ),
      bindBudgetInvitation: input.data.bindBudgetInvitation.bind(input.data),
      cancelBudgetInvitation: input.data.cancelBudgetInvitation.bind(
        input.data,
      ),
      readChanges: input.data.readChanges.bind(input.data),
    });
  const source = input.storage,
    storage = Object.freeze({
      get length() {
        return source.length;
      },
      key: source.key.bind(source),
      getItem: source.getItem.bind(source),
      setItem: source.setItem.bind(source),
      removeItem: source.removeItem.bind(source),
      clear: source.clear.bind(source),
    });
  const recovery = createBrowserBudgetSharingRecovery(
    storage,
    projectReference,
    context,
  );
  const owners = new Map<
    string,
    {
      owner: BudgetSharingOwner;
      observed: boolean;
      convergence?: CollectionConvergence;
    }
  >();
  let closed = false;
  function authorityFailure(error: PlatformError) {
    if (closed) return;
    dispose();
    invalidated(error);
  }
  function observe(
    budgetId: string,
    entry: {
      owner: BudgetSharingOwner;
      observed: boolean;
      convergence?: CollectionConvergence;
    },
  ) {
    if (
      !subscriptions ||
      closed ||
      !entry.observed ||
      entry.convergence ||
      !budgets.getSnapshot().rows.some((row) => row.id === budgetId)
    )
      return;
    let cursorRevision = entry.owner.revision();
    entry.convergence = createCollectionConvergence({
      context,
      lifetime: lifetime.signal,
      scope: { kind: "budget", id: budgetId },
      revision: cursorRevision,
      subscriptions,
      async refresh(signal) {
        const cursor = await schedule(
          () =>
            data.readChanges(
              context,
              {
                scope: { kind: "budget", id: budgetId },
                afterRevision: cursorRevision,
              },
              { signal },
            ),
          signal,
        );
        if (closed) throw platformError("cancelled");
        if (cursor.state === "resync" && cursor.reason === "revision-ahead") {
          entry.owner.invalidate(platformError("retry_later"));
          throw platformError("retry_later");
        }
        // Release the cursor's batch before scheduling dependent sharing reads.
        await entry.owner.refreshObserved(cursor.scopeRevision);
        cursorRevision = Math.max(cursorRevision, cursor.scopeRevision);
        return cursorRevision;
      },
      invalidated(error) {
        delete entry.convergence;
        if (error.code === "denied") entry.owner.invalidate(error);
        else authorityFailure(error);
      },
      ...(foreground ? { foreground } : {}),
    });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    parentLifetime.removeEventListener("abort", dispose);
    for (const entry of owners.values()) {
      entry.convergence?.dispose();
      entry.owner.dispose();
    }
    owners.clear();
    lifetime.abort();
  }
  parentLifetime.addEventListener("abort", dispose, { once: true });
  if (parentLifetime.aborted) dispose();
  return Object.freeze({
    readRecovery() {
      if (closed) throw platformError("cancelled");
      return recovery.read();
    },
    forBudget(raw: string) {
      if (closed) throw platformError("cancelled");
      const budgetId = uuidSchema.parse(raw);
      let entry = owners.get(budgetId);
      if (!entry) {
        entry = {
          observed: false,
          owner: createBudgetSharingOwner(
            Object.freeze({
              context,
              lifetime: lifetime.signal,
              projectReference,
              storage,
              data,
              budgets,
              readBatches,
              budgetId,
              invalidated: authorityFailure,
              observed() {
                const current = owners.get(budgetId);
                if (current) {
                  current.observed = true;
                  observe(budgetId, current);
                }
              },
            }),
          ),
        };
        owners.set(budgetId, entry);
      }
      return entry.owner;
    },
    async refreshObserved() {
      if (closed) throw platformError("cancelled");
      // Personal and budget revisions are different clocks. Each owner retains
      // only its budget floor; an access refresh must never pass the personal one.
      for (const [budgetId, entry] of owners) {
        try {
          await entry.owner.refreshObserved();
        } catch (failure: unknown) {
          const parsed = platformErrorSchema.safeParse(failure);
          if (
            parsed.success &&
            ["unauthenticated", "membership_required"].includes(
              parsed.data.code,
            )
          ) {
            authorityFailure(parsed.data);
            throw parsed.data;
          }
          // Optional sharing failures stay visible on their owner, without
          // invalidating unrelated budgets or the personal convergence clock.
        }
        if (closed) throw platformError("cancelled");
        observe(budgetId, entry);
      }
    },
    dispose,
  });
}
export type BudgetSharingSession = ReturnType<
  typeof createBudgetSharingSession
>;
