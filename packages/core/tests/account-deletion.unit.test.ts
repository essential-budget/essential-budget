import { expect, it } from "vitest";
import {
  accountDeletionRequestSchema,
  accountDeletionImpactSchema,
  matchesAccountDeletionImpact,
} from "../src/account-deletion.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const account = {
  id: id(2),
  budgetId: id(1),
  name: "Synthetic checking",
  type: "checking",
  description: null,
  iconName: null,
  bankAccountId: null,
  lastModifiedBy: null,
  sortOrder: "1",
  balance: -125,
  version: 2,
  createdAt: "2026-10-18T00:00:00.000Z",
  updatedAt: "2026-10-18T00:00:00.000Z",
};
const request = { budgetId: id(1), accountId: id(2) };
const replacement = {
  account: { ...account, id: id(3) },
  blockedByTransfer: false,
};
const result = {
  budgetId: id(1),
  permission: "owner",
  scopeRevision: 0,
  account,
  affected: {
    flows: 0,
    schedules: 0,
    occurrenceChanges: 0,
    transactions: 0,
    history: 0,
  },
  replacements: [replacement],
};

it("validates complete safe impact counts and unique same-budget replacement snapshots", () => {
  expect(accountDeletionRequestSchema.parse(request)).toEqual(request);
  expect(accountDeletionImpactSchema.parse(result)).toEqual(result);
  expect(
    accountDeletionImpactSchema.parse({
      ...result,
      replacements: [],
      permission: "edit",
    }),
  ).toMatchObject({ replacements: [] });
  for (const invalid of [
    null,
    {},
    { ...request, accountId: "bad" },
    { ...request, actorId: id(4) },
  ])
    expect(accountDeletionRequestSchema.safeParse(invalid).success).toBe(false);
  for (const invalid of [
    null,
    { ...result, permission: "view" },
    { ...result, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...result, account: { ...account, budgetId: id(4) } },
    { ...result, affected: { ...result.affected, flows: -1 } },
    { ...result, affected: { ...result.affected, transactions: 1.5 } },
    { ...result, affected: { flows: 0 } },
    {
      ...result,
      replacements: [
        {
          ...replacement,
          account: { ...replacement.account, budgetId: id(4) },
        },
      ],
    },
    { ...result, replacements: [{ ...replacement, account }] },
    { ...result, replacements: [replacement, replacement] },
    { ...result, replacements: [{ account: replacement.account }] },
    { ...result, allowedToDelete: true },
  ])
    expect(accountDeletionImpactSchema.safeParse(invalid).success).toBe(false);
});

it("correlates the account and budget independently without accepting invalid snapshots", () => {
  expect(matchesAccountDeletionImpact(request, result)).toBe(true);
  expect(matchesAccountDeletionImpact(null, result)).toBe(false);
  expect(matchesAccountDeletionImpact(request, null)).toBe(false);
  expect(
    matchesAccountDeletionImpact({ ...request, budgetId: id(4) }, result),
  ).toBe(false);
  expect(
    matchesAccountDeletionImpact({ ...request, accountId: id(4) }, result),
  ).toBe(false);
});
