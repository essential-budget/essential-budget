import { z } from "zod";
import { countSchema, uuidSchema } from "./primitives.js";
import { platformError, platformErrorSchema } from "./errors.js";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  matchesBudgetInvitationResponseReceipt,
} from "./budget-invitation-response.js";

/** A bulk choice preserves each offered role and never includes private blocking. */
export const budgetInvitationResponseBatchSchema = z
  .array(budgetInvitationResponseCommandSchema.readonly())
  .refine((commands) => commands.every((command) => !command.blockInviter))
  .refine(
    (commands) => new Set(commands.map((command) => command.action)).size <= 1,
  )
  .refine(
    (commands) =>
      new Set(commands.map((command) => command.requestId)).size ===
      commands.length,
  )
  .refine(
    (commands) =>
      new Set(commands.map((command) => command.invitationId)).size ===
      commands.length,
  )
  .readonly();
export type BudgetInvitationResponseBatch = z.infer<
  typeof budgetInvitationResponseBatchSchema
>;

const identity = { command: budgetInvitationResponseCommandSchema.readonly() };
const outcomeSchema = z
  .discriminatedUnion("status", [
    z.strictObject({
      ...identity,
      status: z.literal("committed"),
      receipt: budgetInvitationResponseReceiptSchema.readonly(),
    }),
    z.strictObject({
      ...identity,
      status: z.literal("failed"),
      error: platformErrorSchema.readonly(),
    }),
    z.strictObject({
      ...identity,
      status: z.literal("uncertain"),
      error: platformErrorSchema.readonly(),
    }),
  ])
  .readonly();
const resultSchema = z
  .strictObject({
    items: z.array(outcomeSchema).readonly(),
    succeeded: countSchema,
    failed: countSchema,
    uncertain: countSchema,
  })
  .readonly();
export type BudgetInvitationResponseBatchResult = z.infer<typeof resultSchema>;
const settlementsSchema = z.array(
  z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("fulfilled"), value: z.unknown() }),
    z.strictObject({ status: z.literal("rejected"), reason: z.unknown() }),
  ]),
);

/** Each exact acknowledgement stands alone; uncertainty cannot become a failed item. */
export function budgetInvitationResponseBatchResult(
  commandsInput: unknown,
  settlementsInput: unknown,
  actorInput: unknown,
): BudgetInvitationResponseBatchResult {
  const commands = budgetInvitationResponseBatchSchema.parse(commandsInput),
    settlements = settlementsSchema.parse(settlementsInput),
    actorId = uuidSchema.parse(actorInput);
  if (commands.length > settlements.length)
    throw platformError("invalid_input");
  let succeeded = 0,
    failed = 0,
    uncertain = 0;
  const items = settlements.map((settlement, index) => {
    const command = commands[index];
    if (!command) throw platformError("invalid_input");
    if (
      settlement.status === "fulfilled" &&
      matchesBudgetInvitationResponseReceipt(command, settlement.value, actorId)
    ) {
      succeeded += 1;
      return {
        command,
        status: "committed" as const,
        receipt: budgetInvitationResponseReceiptSchema.parse(settlement.value),
      };
    }
    const parsed = platformErrorSchema.safeParse(
      settlement.status === "rejected" ? settlement.reason : null,
    );
    const error = platformError(
      parsed.success ? parsed.data.code : "transport_outcome_unknown",
      command.requestId,
    );
    if (error.code === "transport_outcome_unknown") {
      uncertain += 1;
      return { command, status: "uncertain" as const, error };
    }
    failed += 1;
    return { command, status: "failed" as const, error };
  });
  const result = resultSchema.parse({ items, succeeded, failed, uncertain });
  for (const item of result.items)
    if (item.status !== "committed") Object.freeze(item.error.parameters);
  return result;
}
