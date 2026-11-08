import { z } from "zod";

const name = z.string().regex(/^[a-z][a-z0-9_]*$/);
const scalar = z.enum([
  "bool",
  "int2",
  "int4",
  "int8",
  "numeric",
  "text",
  "varchar",
  "bpchar",
  "uuid",
  "date",
  "timestamptz",
  "jsonb",
  "tsvector",
]);
const type = z.strictObject({ scalar, array: z.boolean() });
const resultType = z.union([
  type,
  z.strictObject({ scalar: z.literal("void"), array: z.literal(false) }),
]);
const column = type.extend({
  name,
  nullable: z.boolean(),
  hasDefault: z.boolean(),
});
export const databaseCatalogSchema = z.strictObject({
  tables: z.array(
    z.strictObject({
      schema: z.enum(["public", "eb_private"]),
      name,
      columns: z.array(column).min(1),
    }),
  ),
  functions: z.array(
    z.strictObject({
      schema: z.enum(["public", "eb_private"]),
      name,
      args: z.array(type.extend({ name })),
      returns: resultType,
      returnsSet: z.boolean(),
    }),
  ),
});

function scalarType(input: z.infer<typeof resultType>): string {
  const values: Record<z.infer<typeof resultType>["scalar"], string> = {
    bool: "boolean",
    int2: "number",
    int4: "number",
    int8: "string",
    numeric: "string",
    text: "string",
    varchar: "string",
    bpchar: "string",
    uuid: "string",
    date: "string",
    timestamptz: "string",
    jsonb: "DatabaseJson",
    tsvector: "string",
    void: "undefined",
  };
  return input.array
    ? `(${values[input.scalar]} | null)[]`
    : values[input.scalar];
}

function objectType(fields: string): string {
  return fields ? `{\n${fields}\n}` : "Record<string, never>";
}

/** Raw SQL values are distinct from the validated JSON API; wide numbers stay exact text. */
export function renderDatabaseTypes(input: unknown): string {
  const catalog = databaseCatalogSchema.parse(input);
  const seen = new Set<string>();
  for (const item of [...catalog.tables, ...catalog.functions]) {
    const key = `${item.schema}.${item.name}`;
    if (seen.has(key)) throw new Error("Duplicate database object identity");
    seen.add(key);
    const fields = "columns" in item ? item.columns : item.args;
    if (new Set(fields.map((field) => field.name)).size !== fields.length)
      throw new Error("Duplicate database field identity");
  }
  const schemas = ["eb_private", "public"].map((schema) => {
    const tables = catalog.tables
      .filter((table) => table.schema === schema)
      .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
    const functions = catalog.functions
      .filter((fn) => fn.schema === schema)
      .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
    const tableTypes = tables
      .map((table) => {
        const fields = table.columns
          .map(
            (column) =>
              `${column.name}: ${scalarType(column)}${column.nullable ? " | null" : ""};`,
          )
          .join("\n");
        return `${table.name}: {\n${fields}\n};`;
      })
      .join("\n");
    const functionTypes = functions
      .map(
        (fn) =>
          `${fn.name}: {\nArgs: ${objectType(fn.args.map((arg) => `${arg.name}: ${scalarType(arg)} | null;`).join("\n"))};\nReturns: ${fn.returnsSet ? `(${scalarType(fn.returns)} | null)[]` : `${scalarType(fn.returns)} | null`};\n};`,
      )
      .join("\n");
    return `${schema}: {\nTables: ${objectType(tableTypes)};\nFunctions: ${objectType(functionTypes)};\n};`;
  });
  return `// Catalog-derived raw SQL contract. Validate and map before exposing application values.\n// bigint/numeric are exact text at this boundary; date-only values remain ISO dates.\ntype DatabaseJson = null | boolean | number | string | DatabaseJson[] | { [key: string]: DatabaseJson };\nexport type Database = {\n${schemas.join("\n")}\n};\n`;
}
