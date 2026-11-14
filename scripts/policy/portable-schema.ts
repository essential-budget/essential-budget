import { z } from "zod";
import {
  budgetPortableKinds,
  personalPortableKinds,
  portableEntityKindSchema,
  portableCurrentContentVersion,
} from "../../packages/core/src/portable-manifest.js";
import { databaseCatalogSchema } from "./database-types.js";
const name = z.string().regex(/^[a-z][a-z0-9_]*$/);
const columnType = z
  .string()
  .regex(
    /^(bool|int2|int4|int8|numeric|text|varchar|bpchar|uuid|date|timestamptz|jsonb|tsvector)(\[\])?\??$/,
  );
const identityColumnType = z.enum(["uuid", "uuid?"]);
const reason = z.enum([
  "authentication",
  "access-grants",
  "identity-policy",
  "built-in-catalog",
  "recovery-material",
  "credentials",
  "installation",
  "operational-state",
  "derived-search",
]);
const base = {
  schema: z.enum(["public", "eb_private"]),
  table: name,
  columns: z.record(name, columnType),
};
export const portableSchemaInventorySchema = z.strictObject({
  format: z.literal(1),
  contentVersion: z.literal(portableCurrentContentVersion),
  tables: z
    .array(
      z.discriminatedUnion("scope", [
        z.strictObject({ ...base, scope: z.literal("excluded"), reason }),
        z.strictObject({
          ...base,
          scope: z.enum(["budget", "personal", "dual"]),
          entity: portableEntityKindSchema,
          key: z.array(name).min(1),
          ownership: z.array(name),
          attribution: z.array(name),
          omit: z.record(name, reason),
        }),
      ]),
    )
    .min(1),
});
export type PortableSchemaInventory = z.infer<
  typeof portableSchemaInventorySchema
>;

/** Fail closed on every unclassified table, field or changed storage type. */
export function verifyPortableSchemaInventory(
  input: unknown,
  database: unknown,
): PortableSchemaInventory {
  const inventory = portableSchemaInventorySchema.parse(input);
  const catalog = databaseCatalogSchema.parse(database);
  const tables = new Map(
    catalog.tables.map((table) => [`${table.schema}.${table.name}`, table]),
  );
  if (tables.size !== catalog.tables.length)
    throw new Error("Duplicate portable catalog table");
  const seen = new Set<string>(),
    entities = new Set<string>();
  const budget = new Set<string>(budgetPortableKinds),
    personal = new Set<string>(personalPortableKinds);
  for (const table of inventory.tables) {
    const identity = `${table.schema}.${table.table}`;
    const actual = tables.get(identity);
    if (!actual || seen.has(identity))
      throw new Error("Portable table inventory mismatch");
    seen.add(identity);
    if (
      actual.columns.length !== Object.keys(table.columns).length ||
      new Set(actual.columns.map((column) => column.name)).size !==
        actual.columns.length ||
      !actual.columns.every(
        (column) =>
          table.columns[column.name] ===
          `${column.scalar}${column.array ? "[]" : ""}${column.nullable ? "?" : ""}`,
      )
    )
      throw new Error("Portable column inventory mismatch");
    if (table.scope === "excluded") continue;
    if (
      entities.has(table.entity) ||
      (table.scope !== "personal" && !budget.has(table.entity)) ||
      (table.scope !== "budget" && !personal.has(table.entity))
    )
      throw new Error("Portable entity scope mismatch");
    entities.add(table.entity);
    const classified = [
      ...table.ownership,
      ...table.attribution,
      ...Object.keys(table.omit),
    ];
    if (
      new Set(classified).size !== classified.length ||
      ![...classified, ...table.key].every((column) =>
        Object.hasOwn(table.columns, column),
      ) ||
      new Set(table.key).size !== table.key.length ||
      table.key.some((column) => Object.hasOwn(table.omit, column)) ||
      table.ownership.some(
        (column) =>
          !identityColumnType.safeParse(table.columns[column]).success,
      ) ||
      table.attribution.some(
        (column) =>
          !identityColumnType.safeParse(table.columns[column]).success,
      ) ||
      Object.entries(table.columns).some(
        ([column, type]) =>
          type.startsWith("tsvector") && !Object.hasOwn(table.omit, column),
      )
    )
      throw new Error("Portable field disposition mismatch");
  }
  if (seen.size !== tables.size) throw new Error("Unclassified portable table");
  return inventory;
}
