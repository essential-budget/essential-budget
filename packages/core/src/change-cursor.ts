import { z } from "zod";
import { countSchema } from "./primitives.js";
import {
  changeHintSchema,
  resourceScopeSchema,
  subscriptionRequestSchema,
} from "./changes.js";

export const changeReadRequestSchema = subscriptionRequestSchema;
const position = {
  scope: resourceScopeSchema,
  afterRevision: countSchema,
  scopeRevision: countSchema,
  minimumRetainedRevision: countSchema,
};
export const changeReadResultSchema = z
  .discriminatedUnion("state", [
    z.strictObject({
      ...position,
      state: z.literal("changes"),
      changes: z.array(changeHintSchema).max(200),
    }),
    z.strictObject({
      ...position,
      state: z.literal("resync"),
      reason: z.enum([
        "history-pruned",
        "revision-ahead",
        "queue-overflow",
        "unknown-protocol",
        "revision-gap",
      ]),
    }),
  ])
  .refine((value) => {
    const {
      afterRevision: after,
      scopeRevision: current,
      minimumRetainedRevision: floor,
    } = value;
    if (floor > current) return false;
    if (value.state === "resync") {
      if (value.reason === "history-pruned") return after < floor;
      if (value.reason === "revision-ahead") return after > current;
      return after >= floor && after < current;
    }
    if (after < floor || after > current) return false;
    let previous = after;
    const identities = new Set<string>();
    for (const hint of value.changes) {
      if (
        hint.scopeRevision <= after ||
        hint.scopeRevision < previous ||
        hint.scopeRevision > current
      )
        return false;
      previous = hint.scopeRevision;
      identities.add(
        `${hint.scopeRevision}/${hint.entityKind}/${hint.entityId}`,
      );
    }
    return (
      identities.size === value.changes.length &&
      new Set(value.changes.map((hint) => hint.scopeRevision)).size ===
        current - after
    );
  });
export type ChangeReadResult = z.infer<typeof changeReadResultSchema>;
export const changePruneRequestSchema = z.strictObject({});
export const changePruneResultSchema = z.strictObject({
  revisions: z.number().int().min(0).max(100),
  changes: z.number().int().min(0).max(1000),
});
