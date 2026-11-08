import { z } from "zod";
import {
  countSchema,
  dateOnlySchema,
  DomainError,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  uuidSchema,
} from "./primitives.js";
import { retainedLabelSchema } from "./entity-fields.js";
const cadenceSchema = z.enum(["weekly", "monthly", "quarterly", "yearly"]);
const basisSchema = z.strictObject({
  receipts: countSchema,
  firstDate: dateOnlySchema.nullable(),
  lastDate: dateOnlySchema.nullable(),
  coveredPeriods: countSchema.max(3),
  periodTotals: z.array(nonnegativeMinorUnitsSchema).max(3),
  observedTotal: nonnegativeMinorUnitsSchema,
});
const categorySchema = z.strictObject({
  ref: positionSchema,
  name: retainedLabelSchema,
  parentCategoryId: uuidSchema.nullable(),
  parentRef: positionSchema.nullable(),
});
const flowSchema = z.strictObject({
  ref: positionSchema,
  name: retainedLabelSchema,
  categoryId: uuidSchema.nullable(),
  newCategoryRef: positionSchema.nullable(),
  cadence: cadenceSchema,
  amountBasis: z.enum(["fixed", "variable"]),
  amount: nonnegativeMinorUnitsSchema,
  basis: basisSchema,
  history: z.strictObject({
    backdatedEvents: countSchema.max(3),
    resolvedPeriods: countSchema.max(3),
  }),
});
const ruleSchema = z.strictObject({
  kind: z.enum(["merchant", "product"]),
  key: retainedLabelSchema,
  name: retainedLabelSchema,
  existingFlowId: uuidSchema.nullable(),
  newFlowRef: positionSchema.nullable(),
});
const existingFlowSchema = z.strictObject({
  flowId: uuidSchema,
  flowName: retainedLabelSchema,
  categoryId: uuidSchema,
  categoryName: retainedLabelSchema,
  scheduleId: uuidSchema,
  cadence: cadenceSchema,
  currentAmount: nonnegativeMinorUnitsSchema,
});
/** Currency, input digest, provider and taxonomy metadata belong to the containing record. */
export const receiptProposalSchema = z.strictObject({
  newCategories: z.array(categorySchema),
  flows: z.array(flowSchema),
  rules: z.array(ruleSchema),
  update: z.strictObject({
    amountRevisions: z.array(
      existingFlowSchema.extend({
        proposedAmount: nonnegativeMinorUnitsSchema,
        basis: basisSchema,
      }),
    ),
    obsoleteFlows: z.array(
      existingFlowSchema.extend({
        lastReceiptDate: dateOnlySchema,
        quietPeriods: countSchema,
      }),
    ),
  }),
});
export type ReceiptProposal = z.infer<typeof receiptProposalSchema>;
function requireBasis(value: z.infer<typeof basisSchema>): void {
  const dates =
    value.receipts === 0
      ? value.firstDate === null && value.lastDate === null
      : value.firstDate !== null &&
        value.lastDate !== null &&
        value.firstDate <= value.lastDate;
  const total = value.periodTotals.reduce(
    (sum, amount) => sum + BigInt(amount),
    0n,
  );
  if (!dates || total > BigInt(Number.MAX_SAFE_INTEGER))
    throw new DomainError("invalid_input");
}
/** Validates references within the proposal; resource IDs remain scoped historical facts. */
export function requireReceiptProposal(
  schemaVersion: unknown,
  input: unknown,
): ReceiptProposal {
  const parsed = receiptProposalSchema.safeParse(input);
  if (schemaVersion !== 1 || !parsed.success)
    throw new DomainError("invalid_input");
  const value = parsed.data;
  const categories = new Map(
    value.newCategories.map((category) => [category.ref, category]),
  );
  const flows = new Set(value.flows.map((flow) => flow.ref));
  if (
    categories.size !== value.newCategories.length ||
    flows.size !== value.flows.length
  )
    throw new DomainError("invalid_input");
  for (const category of value.newCategories) {
    if (category.parentCategoryId !== null && category.parentRef !== null)
      throw new DomainError("invalid_input");
    if (category.parentRef !== null) {
      const parent = categories.get(category.parentRef);
      if (
        !parent ||
        parent.parentCategoryId !== null ||
        parent.parentRef !== null
      )
        throw new DomainError("invalid_input");
    }
  }
  for (const flow of value.flows) {
    if (
      (flow.categoryId === null) === (flow.newCategoryRef === null) ||
      (flow.newCategoryRef !== null && !categories.has(flow.newCategoryRef))
    )
      throw new DomainError("invalid_input");
    requireBasis(flow.basis);
  }
  const rules = new Set<string>();
  for (const rule of value.rules) {
    const key = JSON.stringify([rule.kind, rule.key]);
    if (
      rules.has(key) ||
      (rule.existingFlowId !== null && rule.newFlowRef !== null) ||
      (rule.newFlowRef !== null && !flows.has(rule.newFlowRef))
    )
      throw new DomainError("invalid_input");
    rules.add(key);
  }
  const revisions = new Set<string>();
  for (const revision of value.update.amountRevisions) {
    const key = `${revision.flowId}:${revision.scheduleId}`;
    if (revisions.has(key)) throw new DomainError("invalid_input");
    revisions.add(key);
    requireBasis(revision.basis);
  }
  const obsolete = new Set<string>();
  for (const removal of value.update.obsoleteFlows) {
    const key = `${removal.flowId}:${removal.scheduleId}`;
    if (obsolete.has(key) || revisions.has(key))
      throw new DomainError("invalid_input");
    obsolete.add(key);
  }
  return value;
}
