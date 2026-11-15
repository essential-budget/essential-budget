import { z } from "zod";
import { parseFrozenOccurrenceValue } from "./budget-occurrence-state.js";
import { DomainError, uuidSchema } from "./primitives.js";
import {
  advanceInstanceInvitationsPage,
  instanceInvitationsPageSchema,
  type InstanceInvitationItem,
  type InstanceInvitationsRequest,
} from "./instance-invitations.js";
import type { ReadPageProgress } from "./read-page-progress.js";

const pagesSchema = z.array(instanceInvitationsPageSchema).min(1);

/** Immutable lifecycle pages preserve one authenticated actor, instance and revision. */
export function assembleInstanceInvitationsPages(
  input: unknown,
  actorInput: unknown,
  instanceInput: unknown,
) {
  const actor = uuidSchema.parse(actorInput);
  const instance = uuidSchema.parse(instanceInput);
  const pages = parseFrozenOccurrenceValue(pagesSchema, input);
  const first = pages[0]!;
  const seen = new Set<string>();
  const items: InstanceInvitationItem[] = [];
  let request: InstanceInvitationsRequest | null = {
    after: null,
    expectedScopeRevision: null,
  };
  let progress: ReadPageProgress = { received: 0, totalCount: null };
  for (const page of pages) {
    if (request === null) throw new DomainError("invalid_input");
    const next = advanceInstanceInvitationsPage(
      request,
      page,
      actor,
      instance,
      progress,
    );
    for (const row of page.items) {
      if (seen.has(row.id)) throw new DomainError("invalid_input");
      seen.add(row.id);
      items.push(row);
    }
    request = next.next;
    progress = next.progress;
  }
  return Object.freeze({
    actorId: first.actorId,
    instanceId: first.instanceId,
    scopeRevision: first.scopeRevision,
    totalCount: first.totalCount,
    items: Object.freeze(items),
    nextAfter: pages.at(-1)!.nextAfter,
  });
}
export type InstanceInvitationsSnapshot = ReturnType<
  typeof assembleInstanceInvitationsPages
>;
