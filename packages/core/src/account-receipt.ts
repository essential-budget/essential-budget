import {
  accountCommandSchema,
  accountMutationResultSchema,
} from "./accounts.js";

/** Bind committed account data to its action, scope, target and requested fields. */
export function matchesAccountReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = accountCommandSchema.safeParse(commandInput);
  const result = accountMutationResultSchema.safeParse(resultInput);
  if (
    !command.success ||
    !result.success ||
    command.data.requestId !== result.data.requestId
  )
    return false;
  const requested = command.data;
  if (requested.command === "account.delete") {
    const removed = result.data.deleted[0];
    return (
      removed !== undefined &&
      requested.expectedVersion < Number.MAX_SAFE_INTEGER &&
      requested.expectedScopeRevision < Number.MAX_SAFE_INTEGER &&
      removed.budgetId === requested.budgetId &&
      removed.id === requested.accountId &&
      removed.version === requested.expectedVersion + 1 &&
      result.data.scopeRevision === requested.expectedScopeRevision + 1 &&
      result.data.entities.every(
        ({ entity }) =>
          requested.replacement !== null &&
          requested.replacement.expectedVersion < Number.MAX_SAFE_INTEGER &&
          entity.id === requested.replacement.accountId &&
          entity.version === requested.replacement.expectedVersion + 1,
      )
    );
  }
  if (result.data.deleted.length !== 0) return false;
  if (requested.command === "account.reorder") {
    return (
      result.data.entities.length === requested.order.length &&
      result.data.entities.every(({ entity }, index) => {
        const expected = requested.order[index]!;
        return (
          entity.budgetId === requested.budgetId &&
          expected.expectedVersion < Number.MAX_SAFE_INTEGER &&
          entity.id === expected.accountId &&
          entity.version === expected.expectedVersion + 1 &&
          entity.sortOrder === String(index + 1)
        );
      })
    );
  }
  if (result.data.entities.length !== 1) return false;
  const entity = result.data.entities[0]!.entity;
  if (entity.budgetId !== requested.budgetId) return false;
  if (requested.command === "account.create") {
    return (
      entity.version === 1 &&
      entity.bankAccountId === null &&
      Object.entries(requested.input).every(
        ([key, value]) =>
          value === undefined ||
          entity[key as keyof typeof requested.input] === value,
      )
    );
  }
  if (
    requested.expectedVersion === Number.MAX_SAFE_INTEGER ||
    entity.id !== requested.accountId ||
    entity.version !== requested.expectedVersion + 1
  )
    return false;
  if (requested.command === "account.adjustBalance")
    return entity.balance === requested.input.balance;
  const fields =
    requested.command === "account.edit" ? requested.input : requested.patch;
  return Object.entries(fields).every(
    ([key, value]) =>
      value === undefined || entity[key as keyof typeof fields] === value,
  );
}
