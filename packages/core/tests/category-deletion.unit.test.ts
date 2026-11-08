import { expect, it } from "vitest";
import {
  categoryDeletionRequestSchema,
  categoryDeletionImpactSchema,
  matchesCategoryDeletionImpact,
} from "../src/category-deletion.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const category = {
  id: id(2),
  budgetId: id(1),
  name: "Synthetic category",
  type: "expense",
  parentId: null,
  description: null,
  iconName: null,
  sortOrder: "1",
  version: 2,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
};
const request = { budgetId: id(1), categoryId: id(2) };
const replacement = { ...category, id: id(3) };
const result = {
  budgetId: id(1),
  permission: "owner",
  scopeRevision: 0,
  category,
  affected: { subcategories: 0, flows: 2, occurrenceChanges: 1, history: 3 },
  replacements: [replacement],
};
it("validates complete current category impact and unique eligible replacements", () => {
  expect(categoryDeletionRequestSchema.parse(request)).toEqual(request);
  expect(categoryDeletionImpactSchema.parse(result)).toEqual(result);
  expect(
    categoryDeletionImpactSchema.parse({
      ...result,
      permission: "edit",
      replacements: [],
    }),
  ).toMatchObject({ replacements: [] });
  expect(
    categoryDeletionImpactSchema.parse({
      ...result,
      replacements: [{ ...replacement, parentId: id(4) }],
    }).replacements,
  ).toHaveLength(1);
  for (const invalid of [
    null,
    {},
    { ...request, categoryId: "invalid" },
    { ...request, actorId: id(4) },
  ])
    expect(categoryDeletionRequestSchema.safeParse(invalid).success).toBe(
      false,
    );
  for (const invalid of [
    null,
    { ...result, permission: "view" },
    { ...result, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...result, category: { ...category, budgetId: id(4) } },
    { ...result, affected: { ...result.affected, subcategories: -1 } },
    { ...result, affected: { ...result.affected, flows: 1.5 } },
    {
      ...result,
      affected: { ...result.affected, history: Number.MAX_SAFE_INTEGER + 1 },
    },
    { ...result, affected: { flows: 0 } },
    { ...result, replacements: [{ ...replacement, budgetId: id(4) }] },
    { ...result, replacements: [category] },
    { ...result, replacements: [{ ...replacement, parentId: category.id }] },
    { ...result, replacements: [{ ...replacement, type: "income" }] },
    { ...result, replacements: [replacement, replacement] },
    { ...result, allowedToDelete: true },
  ])
    expect(categoryDeletionImpactSchema.safeParse(invalid).success).toBe(false);
});
it("correlates the exact category and budget without accepting malformed snapshots", () => {
  expect(matchesCategoryDeletionImpact(request, result)).toBe(true);
  expect(matchesCategoryDeletionImpact(null, result)).toBe(false);
  expect(matchesCategoryDeletionImpact(request, null)).toBe(false);
  expect(
    matchesCategoryDeletionImpact({ ...request, budgetId: id(4) }, result),
  ).toBe(false);
  expect(
    matchesCategoryDeletionImpact({ ...request, categoryId: id(4) }, result),
  ).toBe(false);
});
