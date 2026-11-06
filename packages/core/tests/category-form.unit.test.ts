import { expect, it } from "vitest";
import { categoryEntitySchema } from "../src/categories.js";
import {
  categoryFormReview,
  initialCategoryForm,
  categoryFormInput,
  categoryFormDirty,
  categoryFormParents,
  categoryFormParent,
  categoryFormType,
  categoryFormCommand,
} from "../src/category-form.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const root = categoryEntitySchema.parse({
  id: id(1),
  budgetId: id(1),
  name: "Housing",
  description: null,
  iconName: "Home",
  parentId: null,
  type: "expense",
  sortOrder: "1",
  version: 3,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
});
const child = {
  ...root,
  id: id(2),
  parentId: root.id,
  name: "Rent",
  version: 2,
};
const income = { ...root, id: id(3), name: "Income", type: "income" as const };
const rows = [root, child, income];

it("pins a detached root and complete same-budget child review without accepting older live versions", () => {
  const live = { ...root, version: 4, name: "Current housing" };
  const review = categoryFormReview(root, [
    live,
    child,
    income,
    { ...child, id: id(4), budgetId: id(8) },
  ]);
  expect(review.category).toEqual(live);
  expect(review.children).toEqual([child]);
  expect(review.category).not.toBe(live);
  expect(review.children[0]).not.toBe(child);
  expect(Object.isFrozen(review)).toBe(true);
  expect(Object.isFrozen(review.category)).toBe(true);
  expect(Object.isFrozen(review.children)).toBe(true);
  expect(Object.isFrozen(review.children[0])).toBe(true);
  live.name = "Later update";
  expect(review.category.name).toBe("Current housing");
  expect(categoryFormReview(root, [{ ...root, version: 2 }]).category).toEqual(
    root,
  );
  expect(
    categoryFormReview(root, [{ ...root, budgetId: id(9) }]).category,
  ).toEqual(root);
  expect(categoryFormReview(root, rows).category).toEqual(root);
});

it("uses retained root defaults, inherits a selected root and flattens a selected child to two levels", () => {
  expect(initialCategoryForm(null, null, rows)).toEqual({
    name: "",
    description: null,
    iconName: "FolderKanban",
    type: "expense",
    parentId: null,
  });
  expect(initialCategoryForm(null, income, rows)).toMatchObject({
    type: "income",
    parentId: income.id,
  });
  expect(initialCategoryForm(null, child, rows)).toMatchObject({
    type: "expense",
    parentId: root.id,
  });
  expect(initialCategoryForm(null, child, [child])).toMatchObject({
    type: "expense",
    parentId: null,
  });
  expect(
    initialCategoryForm(null, root, [{ ...root, budgetId: id(9) }]),
  ).toMatchObject({ parentId: null });
  expect(
    initialCategoryForm(null, root, [{ ...root, parentId: income.id }]),
  ).toMatchObject({ parentId: null });
  expect(initialCategoryForm(child, null, rows)).toEqual({
    name: "Rent",
    description: null,
    iconName: "Home",
    type: "expense",
    parentId: root.id,
  });
  expect(
    initialCategoryForm(
      { ...income, description: "Pay", iconName: null },
      child,
      rows,
    ),
  ).toMatchObject({
    description: "Pay",
    iconName: null,
    type: "income",
    parentId: null,
  });
});

it("normalizes editor fields and reports meaningful dirtiness without mutating the opening draft", () => {
  const draft = initialCategoryForm(root, null, rows);
  expect(categoryFormInput({ ...draft, name: " Housing " })).toEqual(draft);
  expect(categoryFormInput({ ...draft, name: " " })).toBeNull();
  expect(
    categoryFormInput({ ...draft, description: "x".repeat(1001) }),
  ).toBeNull();
  expect(categoryFormDirty(draft, { ...draft })).toBe(false);
  for (const patch of [
    { name: "Rent" },
    { description: "Details" },
    { iconName: "Wallet" },
    { type: "income" as const },
    { parentId: income.id },
  ])
    expect(categoryFormDirty(draft, { ...draft, ...patch })).toBe(true);
  expect(draft).toEqual(initialCategoryForm(root, null, rows));
});

it("offers only same-type top-level parents, with deterministic name and identity ordering", () => {
  const alpha = { ...root, id: id(4), name: "Alpha" };
  const alpha2 = { ...alpha, id: id(5) };
  const mixed = [
    root,
    child,
    income,
    alpha2,
    alpha,
    { ...root, id: id(8), budgetId: id(9) },
  ];
  expect(
    categoryFormParents(
      root.budgetId,
      initialCategoryForm(root, null, rows),
      root.id,
      mixed,
      "en",
    ),
  ).toEqual([alpha, alpha2]);
  expect(
    categoryFormParents(
      root.budgetId,
      initialCategoryForm(income, null, rows),
      null,
      mixed,
      "es",
    ),
  ).toEqual([income]);
  expect(mixed[0]).toBe(root);
});

it("inherits selected parent type, preserves detached type and removes incompatible or missing parents", () => {
  const draft = initialCategoryForm(root, null, rows);
  const nested = categoryFormParent(draft, income.id, rows);
  expect(nested).toMatchObject({ parentId: income.id, type: "income" });
  expect(categoryFormParent(nested, null, rows)).toMatchObject({
    parentId: null,
    type: "income",
  });
  expect(() => categoryFormParent(draft, id(9), rows)).toThrow();
  expect(() => categoryFormParent(draft, child.id, rows)).toThrow();
  expect(categoryFormType(nested, "income", rows)).toEqual(nested);
  expect(categoryFormType(nested, "expense", rows)).toMatchObject({
    parentId: null,
    type: "expense",
  });
  expect(categoryFormType(nested, "income", [])).toMatchObject({
    parentId: null,
    type: "income",
  });
  expect(categoryFormType(draft, "transfer", rows)).toMatchObject({
    parentId: null,
    type: "transfer",
  });
});

it("submits every pinned child version only for retyping and preserves review across later mutations", () => {
  const review = categoryFormReview(root, rows);
  const draft = initialCategoryForm(root, null, rows);
  expect(categoryFormCommand(id(8), root.budgetId, null, draft)).toMatchObject({
    command: "category.create",
    input: draft,
  });
  expect(
    categoryFormCommand(id(8), root.budgetId, review, draft),
  ).toMatchObject({
    command: "category.edit",
    expectedVersion: 3,
    children: [],
  });
  expect(
    categoryFormCommand(id(8), root.budgetId, review, {
      ...draft,
      type: "income",
    }),
  ).toMatchObject({
    command: "category.edit",
    expectedVersion: 3,
    children: [{ categoryId: child.id, expectedVersion: 2 }],
  });
  expect(() => categoryFormCommand(id(8), id(9), review, draft)).toThrow();
  expect(() =>
    categoryFormCommand(id(8), root.budgetId, review, { ...draft, name: "" }),
  ).toThrow();
});
