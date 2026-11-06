import { z } from "zod";
import {
  databaseTextSchema,
  entityDescriptionSchema,
  entityNameSchema,
  sortRankSchema,
  storedEntityNameSchema,
} from "./entity-fields.js";
import {
  countSchema,
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { categorySnapshotSchema } from "./history.js";

const writable = {
  name: entityNameSchema,
  description: entityDescriptionSchema,
  iconName: databaseTextSchema.nullable(),
  sortOrder: sortRankSchema,
  type: categorySnapshotSchema.shape.type,
  parentId: uuidSchema.nullable(),
};
export const categoryEditorInputSchema = z
  .strictObject(writable)
  .omit({ sortOrder: true });
export type CategoryEditorInput = z.infer<typeof categoryEditorInputSchema>;
export const categoryEntitySchema = z
  .strictObject({
    id: uuidSchema,
    budgetId: uuidSchema,
    ...writable,
    name: storedEntityNameSchema,
    createdAt: instantSchema,
    updatedAt: instantSchema,
    version: versionSchema,
  })
  .refine((value) => value.parentId !== value.id);
export const categoryOrderSchema = z
  .array(
    z.strictObject({
      categoryId: uuidSchema,
      expectedVersion: versionSchema,
      parentId: uuidSchema.nullable(),
    }),
  )
  .min(1)
  .refine((order) => {
    const parents = new Map(
      order.map((entry) => [entry.categoryId, entry.parentId]),
    );
    return (
      parents.size === order.length &&
      order.every(
        (entry) =>
          entry.parentId === null || parents.get(entry.parentId) === null,
      )
    );
  });
export type CategoryOrder = z.infer<typeof categoryOrderSchema>;
export const categoryCommandSchema = z.discriminatedUnion("command", [
  z
    .strictObject({
      command: z.literal("category.delete"),
      requestId: uuidSchema,
      budgetId: uuidSchema,
      categoryId: uuidSchema,
      expectedVersion: versionSchema,
      expectedScopeRevision: countSchema,
      replacement: z
        .strictObject({
          categoryId: uuidSchema,
          expectedVersion: versionSchema,
        })
        .nullable(),
    })
    .refine((value) => value.replacement?.categoryId !== value.categoryId),
  z
    .strictObject({
      command: z.literal("category.reorder"),
      requestId: uuidSchema,
      budgetId: uuidSchema,
      categoryId: uuidSchema,
      type: writable.type,
      order: categoryOrderSchema,
    })
    .refine((value) =>
      value.order.some((entry) => entry.categoryId === value.categoryId),
    ),
  z
    .strictObject({
      command: z.literal("category.edit"),
      requestId: uuidSchema,
      budgetId: uuidSchema,
      categoryId: uuidSchema,
      expectedVersion: versionSchema,
      input: categoryEditorInputSchema,
      children: z.array(
        z.strictObject({
          categoryId: uuidSchema,
          expectedVersion: versionSchema,
        }),
      ),
    })
    .refine(
      (value) =>
        value.input.parentId !== value.categoryId &&
        value.children.every(
          (child) => child.categoryId !== value.categoryId,
        ) &&
        new Set(value.children.map((child) => child.categoryId)).size ===
          value.children.length,
    ),
  z.strictObject({
    command: z.literal("category.create"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    input: z.strictObject({
      ...writable,
      description: writable.description.default(null),
      iconName: writable.iconName.default(null),
      parentId: writable.parentId.default(null),
      sortOrder: sortRankSchema.optional(),
    }),
  }),
  z
    .strictObject({
      command: z.literal("category.update"),
      requestId: uuidSchema,
      budgetId: uuidSchema,
      categoryId: uuidSchema,
      expectedVersion: versionSchema,
      patch: z
        .strictObject(writable)
        .partial()
        .refine((value) =>
          Object.values(value).some((field) => field !== undefined),
        ),
    })
    .refine((value) => value.patch.parentId !== value.categoryId),
]);
export const categoryMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    entities: z.array(
      z.strictObject({
        kind: z.literal("category"),
        entity: categoryEntitySchema,
      }),
    ),
    deleted: z
      .array(
        z.strictObject({
          kind: z.literal("category"),
          id: uuidSchema,
          budgetId: uuidSchema,
          version: versionSchema,
        }),
      )
      .max(1),
    scopeRevision: positionSchema,
  })
  .refine(
    (value) =>
      (value.deleted.length === 1
        ? value.entities.length === 0
        : value.entities.length > 0) &&
      new Set(value.entities.map(({ entity }) => entity.id)).size ===
        value.entities.length &&
      value.entities.every(
        ({ entity }) => entity.budgetId === value.entities[0]!.entity.budgetId,
      ),
  );
export type CategoryEntity = z.infer<typeof categoryEntitySchema>;
export type CategoryCommand = z.infer<typeof categoryCommandSchema>;
export type CategoryMutationResult = z.infer<
  typeof categoryMutationResultSchema
>;
