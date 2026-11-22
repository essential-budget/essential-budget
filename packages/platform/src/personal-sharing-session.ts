import {
  countSchema,
  sessionContextSchema,
  type SessionContext,
  type BudgetInvitationResponseReceipt,
  type BudgetInvitationResponseBatchResult,
  type InvitationBlockReceipt,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { ReadBatches } from "./read-batches.js";
import { createBudgetInvitationResponseSession } from "./budget-invitation-response-session.js";
import { createInvitationBlockMutationSession } from "./invitation-block-mutation-session.js";
import { createBrowserBudgetInvitationResponseJournal } from "./budget-invitation-response-journal.js";
import { createBrowserInvitationBlockJournal } from "./invitation-block-journal.js";

/** Personal sharing belongs to the authenticated browser lifetime, independently of a budget view. */
export function createPersonalSharingSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  projectReference: string;
  storage: Storage;
  data: Pick<
    DataAdapter,
    | "readPendingBudgetInvitations"
    | "respondBudgetInvitation"
    | "readInvitationBlocks"
    | "mutateInvitationBlock"
  >;
  readBatches: ReadBatches;
  refreshAccess(): Promise<void>;
  invalidated(error: PlatformError): void;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parentLifetime = input.lifetime,
    lifetime = new AbortController();
  const schedule = input.readBatches.run.bind(input.readBatches),
    refreshAccess = input.refreshAccess.bind(input),
    invalidated = input.invalidated.bind(input);
  const data = Object.freeze({
    readPendingBudgetInvitations: input.data.readPendingBudgetInvitations.bind(
      input.data,
    ),
    respondBudgetInvitation: input.data.respondBudgetInvitation.bind(
      input.data,
    ),
    readInvitationBlocks: input.data.readInvitationBlocks.bind(input.data),
    mutateInvitationBlock: input.data.mutateInvitationBlock.bind(input.data),
  });
  const invitations = createBudgetInvitationResponseSession(
    Object.freeze({
      context,
      lifetime: lifetime.signal,
      data,
      journal: Object.freeze(
        createBrowserBudgetInvitationResponseJournal(
          input.storage,
          input.projectReference,
          context,
        ),
      ),
    }),
  );
  const blocks = createInvitationBlockMutationSession(
    Object.freeze({
      context,
      lifetime: lifetime.signal,
      data,
      journal: Object.freeze(
        createBrowserInvitationBlockJournal(
          input.storage,
          input.projectReference,
          context,
        ),
      ),
    }),
  );
  let closed = false,
    invitationsObserved = false,
    blocksObserved = false;
  function authorityFailure(failure: unknown) {
    if (closed) return;
    const parsed = platformErrorSchema.safeParse(failure);
    if (
      parsed.success &&
      ["unauthenticated", "membership_required", "denied"].includes(
        parsed.data.code,
      )
    ) {
      dispose();
      invalidated(parsed.data);
    }
  }
  const stopInvitations = invitations.subscribe(() => {
    const state = invitations.getSnapshot();
    if (state.status === "denied") authorityFailure(state.refreshError);
  });
  const stopBlocks = blocks.subscribe(() => {
    const state = blocks.getSnapshot();
    if (state.status === "denied") authorityFailure(state.refreshError);
  });
  async function reads(
    options: { invitations: boolean; blocks: boolean; access: boolean },
    revision = 0,
  ): Promise<void> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    if (!options.invitations && !options.blocks && !options.access)
      return Promise.resolve();
    // One scheduled batch starts independent reads together. Child owners never
    // queue a second batch behind this active slot.
    await schedule(async () => {
      if (closed) throw platformError("cancelled");
      const results = await Promise.allSettled([
        ...(options.invitations ? [invitations.refresh(parsed.data)] : []),
        ...(options.blocks ? [blocks.refresh(parsed.data)] : []),
        ...(options.access
          ? [
              refreshAccess().catch((failure: unknown) => {
                authorityFailure(failure);
                throw failure;
              }),
            ]
          : []),
      ]);
      if (closed) throw platformError("cancelled");
      const failure = results.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") {
        const parsedFailure = platformErrorSchema.safeParse(failure.reason);
        throw parsedFailure.success
          ? parsedFailure.data
          : platformError("retry_later");
      }
    }, lifetime.signal).catch((failure: unknown) => {
      authorityFailure(failure);
      throw failure;
    });
  }
  function reconciler<T>(
    refresh: (result?: T) => Promise<void>,
    shouldRefresh: (result: T) => boolean = () => true,
  ) {
    const operations = new WeakMap<Promise<T>, Promise<T>>();
    return (operation: Promise<T>): Promise<T> => {
      const existing = operations.get(operation);
      if (existing) return existing;
      const result = operation.then(
        async (value) => {
          if (shouldRefresh(value)) await refresh(value).catch(() => {});
          return value;
        },
        async (failure: unknown) => {
          await refresh().catch(() => {});
          throw failure;
        },
      );
      operations.set(operation, result);
      return result;
    };
  }
  const afterResponse = reconciler<BudgetInvitationResponseReceipt>((receipt) =>
    reads(
      { invitations: false, blocks: blocksObserved, access: true },
      Math.max(
        receipt?.scopeRevision ?? 0,
        invitations.getSnapshot().inbox?.scopeRevision ?? 0,
      ),
    ),
  );
  const afterResponses = reconciler<BudgetInvitationResponseBatchResult>(
    (result) => {
      let revision = invitations.getSnapshot().inbox?.scopeRevision ?? 0;
      for (const item of result?.items ?? []) {
        if (item.status === "committed")
          revision = Math.max(revision, item.receipt.scopeRevision);
      }
      return reads(
        { invitations: false, blocks: blocksObserved, access: true },
        revision,
      );
    },
    (result) => result.items.length > 0,
  );
  const afterBlock = reconciler<InvitationBlockReceipt>((receipt) =>
    reads(
      { invitations: invitationsObserved, blocks: false, access: false },
      Math.max(
        receipt?.scopeRevision ?? 0,
        blocks.getSnapshot().listing?.scopeRevision ?? 0,
      ),
    ),
  );
  function dispose() {
    if (closed) return;
    closed = true;
    parentLifetime.removeEventListener("abort", dispose);
    stopInvitations();
    stopBlocks();
    lifetime.abort();
    invitations.dispose();
    blocks.dispose();
  }
  parentLifetime.addEventListener("abort", dispose, { once: true });
  if (parentLifetime.aborted) dispose();
  return Object.freeze({
    invitations: Object.freeze({
      getSnapshot: invitations.getSnapshot,
      subscribe: invitations.subscribe,
      recover: invitations.recover,
      dismissConflict: invitations.dismissConflict,
      refresh(revision = 0) {
        invitationsObserved = true;
        return reads(
          { invitations: true, blocks: false, access: false },
          revision,
        );
      },
      respond(raw: unknown) {
        invitationsObserved = true;
        return afterResponse(invitations.respond(raw));
      },
      respondMany(raw: unknown) {
        invitationsObserved = true;
        return afterResponses(invitations.respondMany(raw));
      },
      retry(requestId: string) {
        invitationsObserved = true;
        return afterResponse(invitations.retry(requestId));
      },
    }),
    blocks: Object.freeze({
      getSnapshot: blocks.getSnapshot,
      subscribe: blocks.subscribe,
      recover: blocks.recover,
      dismissConflict: blocks.dismissConflict,
      refresh(revision = 0) {
        blocksObserved = true;
        return reads(
          { invitations: false, blocks: true, access: false },
          revision,
        );
      },
      mutate(raw: unknown) {
        blocksObserved = true;
        return afterBlock(blocks.mutate(raw));
      },
      retry(requestId: string) {
        blocksObserved = true;
        return afterBlock(blocks.retry(requestId));
      },
    }),
    refreshObserved(revision = 0) {
      return reads(
        {
          invitations: invitationsObserved,
          blocks: blocksObserved,
          access: false,
        },
        revision,
      );
    },
    dispose,
  });
}
export type PersonalSharingSession = ReturnType<
  typeof createPersonalSharingSession
>;
