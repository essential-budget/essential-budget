import {
  categoryCommandSchema,
  categoryEditorInputSchema,
  type CategoryCommand,
  type CategoryEditorInput,
  type CategoryEntity,
} from "./categories.js";
import { DomainError } from "./primitives.js";

export interface CategoryFormReview {
  readonly category: Readonly<CategoryEntity>;
  readonly children: readonly Readonly<CategoryEntity>[];
}

/** Pin the complete reviewed tree once; live updates cannot silently advance its versions. */
export function categoryFormReview(
  category: Readonly<CategoryEntity>,
  current: readonly Readonly<CategoryEntity>[],
): CategoryFormReview {
  const live = current.find(
    (row) => row.id === category.id && row.budgetId === category.budgetId,
  );
  const root = live && live.version >= category.version ? live : category;
  return Object.freeze({
    category: Object.freeze({ ...root }),
    children: Object.freeze(
      current
        .filter(
          (row) => row.budgetId === root.budgetId && row.parentId === root.id,
        )
        .map((row) => Object.freeze({ ...row })),
    ),
  });
}

export function initialCategoryForm(
  category: Readonly<CategoryEntity> | null,
  selected: Readonly<CategoryEntity> | null,
  current: readonly Readonly<CategoryEntity>[],
): CategoryEditorInput {
  if (category)
    return {
      name: category.name,
      description: category.description,
      iconName: category.iconName,
      type: category.type,
      parentId: category.parentId,
    };
  const parent = selected
    ? current.find(
        (row) =>
          row.budgetId === selected.budgetId &&
          row.id === (selected.parentId ?? selected.id) &&
          row.parentId === null,
      )
    : undefined;
  return {
    name: "",
    description: null,
    iconName: "FolderKanban",
    type: parent?.type ?? "expense",
    parentId: parent?.id ?? null,
  };
}

export function categoryFormInput(
  draft: CategoryEditorInput,
): CategoryEditorInput | null {
  const parsed = categoryEditorInputSchema.safeParse(draft);
  return parsed.success ? parsed.data : null;
}

export function categoryFormDirty(
  initial: CategoryEditorInput,
  current: CategoryEditorInput,
): boolean {
  return Object.keys(initial).some(
    (key) =>
      initial[key as keyof CategoryEditorInput] !==
      current[key as keyof CategoryEditorInput],
  );
}

export function categoryFormParents(
  budgetId: string,
  draft: CategoryEditorInput,
  categoryId: string | null,
  rows: readonly Readonly<CategoryEntity>[],
  locale: string,
): readonly Readonly<CategoryEntity>[] {
  return rows
    .filter(
      (row) =>
        row.budgetId === budgetId &&
        row.id !== categoryId &&
        row.parentId === null &&
        row.type === draft.type,
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id),
    );
}

/** A parent selection inherits its type; detaching preserves the current type. */
export function categoryFormParent(
  draft: CategoryEditorInput,
  parentId: string | null,
  rows: readonly Readonly<CategoryEntity>[],
): CategoryEditorInput {
  if (parentId === null) return { ...draft, parentId: null };
  const parent = rows.find(
    (row) => row.id === parentId && row.parentId === null,
  );
  if (!parent) throw new DomainError("invalid_input");
  return { ...draft, parentId, type: parent.type };
}

export function categoryFormType(
  draft: CategoryEditorInput,
  type: CategoryEditorInput["type"],
  rows: readonly Readonly<CategoryEntity>[],
): CategoryEditorInput {
  const parent = rows.find(
    (row) =>
      row.id === draft.parentId && row.parentId === null && row.type === type,
  );
  return { ...draft, type, parentId: parent?.id ?? null };
}

export function categoryFormCommand(
  requestId: string,
  budgetId: string,
  review: CategoryFormReview | null,
  input: CategoryEditorInput,
): CategoryCommand {
  if (review && review.category.budgetId !== budgetId)
    throw new DomainError("invalid_input");
  return categoryCommandSchema.parse(
    review
      ? {
          command: "category.edit",
          requestId,
          budgetId,
          categoryId: review.category.id,
          expectedVersion: review.category.version,
          input,
          children:
            input.type === review.category.type
              ? []
              : review.children.map((child) => ({
                  categoryId: child.id,
                  expectedVersion: child.version,
                })),
        }
      : { command: "category.create", requestId, budgetId, input },
  );
}
