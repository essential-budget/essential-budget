import { z } from "zod";
import { DomainError, instantSchema, uuidSchema } from "./primitives.js";
import {
  parseRetiredProvisioningFirstOwner,
  type RetiredProvisioningFirstOwner,
} from "./hosted-provisioning-first-owner-recovery.js";

export const provisioningFirstOwnerHistoryPageSize = 30;
const cursorSchema = z
  .strictObject({ retiredAt: instantSchema, requestId: uuidSchema })
  .readonly()
  .nullable();
export type ProvisioningFirstOwnerHistoryCursor = z.infer<typeof cursorSchema>;
export function parseProvisioningFirstOwnerHistoryCursor(
  input: unknown,
): ProvisioningFirstOwnerHistoryCursor {
  const parsed = cursorSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
function coordinate(entry: RetiredProvisioningFirstOwner) {
  return Object.freeze({
    retiredAt: entry.retiredAt,
    requestId: entry.owner.intent.requestId,
  });
}
function precedes(
  left: NonNullable<ProvisioningFirstOwnerHistoryCursor>,
  right: NonNullable<ProvisioningFirstOwnerHistoryCursor>,
) {
  return (
    left.retiredAt < right.retiredAt ||
    (left.retiredAt === right.retiredAt && left.requestId < right.requestId)
  );
}
const wirePageSchema = z
  .array(z.unknown())
  .max(provisioningFirstOwnerHistoryPageSize + 1);
/** Validates a bounded descending keyset page; cursor data never confers setup authority. */
export function provisioningFirstOwnerHistoryPage(
  input: unknown,
  cursorInput: unknown,
) {
  const cursor = parseProvisioningFirstOwnerHistoryCursor(cursorInput),
    parsed = wirePageSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const seen = new Set<string>(),
    entries: RetiredProvisioningFirstOwner[] = [];
  let previous = cursor;
  for (const value of parsed.data) {
    let entry: RetiredProvisioningFirstOwner;
    try {
      entry = parseRetiredProvisioningFirstOwner(value);
    } catch {
      throw new DomainError("capability_unavailable");
    }
    const current = coordinate(entry);
    if (
      seen.has(current.requestId) ||
      (previous !== null && !precedes(current, previous))
    )
      throw new DomainError("capability_unavailable");
    seen.add(current.requestId);
    entries.push(entry);
    previous = current;
  }
  const visible = Object.freeze(
    entries.slice(0, provisioningFirstOwnerHistoryPageSize),
  );
  return Object.freeze({
    entries: visible,
    nextCursor:
      entries.length > provisioningFirstOwnerHistoryPageSize
        ? coordinate(visible[visible.length - 1]!)
        : null,
  });
}
export type ProvisioningFirstOwnerHistoryPage = ReturnType<
  typeof provisioningFirstOwnerHistoryPage
>;
