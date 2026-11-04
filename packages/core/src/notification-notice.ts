import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import { retainedLabelSchema } from "./entity-fields.js";
import {
  countSchema,
  currencySchema,
  DomainError,
  nonnegativeMinorUnitsSchema,
  uuidSchema,
} from "./primitives.js";

/** An original actor snapshot never grants current membership or resource access. */
export const notificationActorSnapshotSchema = z.strictObject({
  kind: z.literal("historical-user"),
  id: uuidSchema.nullable(),
  label: retainedLabelSchema,
});
export type NotificationActorSnapshot = z.infer<
  typeof notificationActorSnapshotSchema
>;
const version = z.literal(1);
const actor = notificationActorSnapshotSchema;
const budgetEvent = z.strictObject({
  version,
  budgetName: retainedLabelSchema,
  actor,
});
const bankConnection = z.strictObject({
  kind: z.enum(["bank-connection", "historical-bank-connection"]),
  id: uuidSchema,
  institutionName: retainedLabelSchema,
});
const bankEvent = z.strictObject({ version, connection: bankConnection });
/** The envelope kind selects a versioned payload; system links and digests have separate contracts. */
export const notificationNoticeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("budget-invite"),
    parameters: budgetEvent.extend({ permission: budgetPermissionSchema }),
  }),
  z.strictObject({
    kind: z.literal("instance-invite"),
    parameters: z.strictObject({
      version,
      instanceName: retainedLabelSchema,
      actor,
      role: z.enum(["member", "administrator"]),
    }),
  }),
  z.strictObject({
    kind: z.literal("budget-updated"),
    parameters: budgetEvent,
  }),
  z.strictObject({
    kind: z.literal("access-changed"),
    parameters: budgetEvent.extend({
      previousPermission: budgetPermissionSchema.optional(),
      newPermission: budgetPermissionSchema,
    }),
  }),
  z.strictObject({
    kind: z.literal("access-revoked"),
    parameters: budgetEvent,
  }),
  z.strictObject({
    kind: z.literal("budget-deleted"),
    parameters: budgetEvent,
  }),
  z.strictObject({ kind: z.literal("user-left"), parameters: budgetEvent }),
  z.strictObject({
    kind: z.literal("owner-demoted"),
    parameters: z.strictObject({
      version,
      budgetName: retainedLabelSchema,
      actor: actor.optional(),
      newPermission: budgetPermissionSchema.exclude(["owner"]),
    }),
  }),
  z.strictObject({
    kind: z.literal("bank-reauth-required"),
    parameters: bankEvent.extend({
      reason: z.enum([
        "login-required",
        "permission-revoked",
        "connection-ended",
      ]),
    }),
  }),
  z.strictObject({
    kind: z.literal("bank-connection-restored"),
    parameters: bankEvent,
  }),
  z.strictObject({
    kind: z.literal("receipt-price-low"),
    parameters: z.strictObject({
      version,
      budgetName: retainedLabelSchema.optional(),
      productKey: retainedLabelSchema,
      productName: retainedLabelSchema,
      amount: nonnegativeMinorUnitsSchema,
      currency: currencySchema,
      store: retainedLabelSchema.optional(),
    }),
  }),
  z.strictObject({
    kind: z.literal("receipt-recap-annual"),
    parameters: z.strictObject({
      version,
      budgetName: retainedLabelSchema.optional(),
      year: countSchema.min(1).max(9999),
      receiptsScanned: countSchema.optional(),
    }),
  }),
  z.strictObject({
    kind: z.literal("account-removal-notice"),
    parameters: z.strictObject({ version, graceDays: countSchema.positive() }),
  }),
]);
export type NotificationNotice = z.infer<typeof notificationNoticeSchema>;
export function requireNotificationNotice(
  kind: unknown,
  parameters: unknown,
): NotificationNotice {
  const parsed = notificationNoticeSchema.safeParse({ kind, parameters });
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
