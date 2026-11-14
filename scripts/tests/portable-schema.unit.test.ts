import { describe, expect, it } from "vitest";
import {
  verifyPortableSchemaInventory,
  portableSchemaInventorySchema,
} from "../policy/portable-schema.js";
const table = {
  schema: "public",
  name: "accounts",
  columns: [
    {
      name: "id",
      scalar: "uuid",
      array: false,
      nullable: false,
      hasDefault: true,
    },
    {
      name: "last_modified_by",
      scalar: "uuid",
      array: false,
      nullable: true,
      hasDefault: false,
    },
    {
      name: "tags",
      scalar: "text",
      array: true,
      nullable: false,
      hasDefault: false,
    },
    {
      name: "balance",
      scalar: "int8",
      array: false,
      nullable: false,
      hasDefault: false,
    },
    {
      name: "search_vector",
      scalar: "tsvector",
      array: false,
      nullable: true,
      hasDefault: false,
    },
  ],
};
const catalog = { tables: [table], functions: [] };
const row = {
  schema: "public",
  table: "accounts",
  scope: "budget",
  entity: "account",
  key: ["id"],
  ownership: [],
  attribution: ["last_modified_by"],
  omit: { search_vector: "derived-search" },
  columns: {
    id: "uuid",
    last_modified_by: "uuid?",
    tags: "text[]",
    balance: "int8",
    search_vector: "tsvector?",
  },
};
const inventory = { format: 1, contentVersion: 3, tables: [row] };
describe("portable SQL column inventory", () => {
  it("classifies live identity policy explicitly while preserving exact column validation", () => {
    const excluded = {
      schema: "public",
      table: "accounts",
      scope: "excluded",
      reason: "identity-policy",
      columns: row.columns,
    };
    expect(
      verifyPortableSchemaInventory(
        { ...inventory, tables: [excluded] },
        catalog,
      ).tables[0],
    ).toEqual(excluded);
    expect(() =>
      verifyPortableSchemaInventory(
        { ...inventory, tables: [{ ...excluded, columns: { id: "uuid" } }] },
        catalog,
      ),
    ).toThrow("Portable column inventory mismatch");
  });

  it("reconciles exact storage types, array/nullability and disposition without mutating input", () => {
    const before = structuredClone(inventory);
    expect(verifyPortableSchemaInventory(inventory, catalog)).toEqual(
      inventory,
    );
    expect(inventory).toEqual(before);
    const excluded = {
      schema: "public",
      table: "accounts",
      scope: "excluded",
      reason: "operational-state",
      columns: row.columns,
    };
    expect(
      verifyPortableSchemaInventory(
        { ...inventory, tables: [excluded] },
        catalog,
      ).tables[0]?.scope,
    ).toBe("excluded");
  });
  it("rejects missing, duplicate or unknown tables and changed/missing/extra columns", () => {
    for (const tables of [[row, row], [{ ...row, table: "unknown" }]])
      expect(() =>
        verifyPortableSchemaInventory({ ...inventory, tables }, catalog),
      ).toThrow("Portable table inventory mismatch");
    expect(() =>
      verifyPortableSchemaInventory(inventory, {
        ...catalog,
        tables: [table, { ...table, name: "other" }],
      }),
    ).toThrow("Unclassified portable table");
    for (const columns of [
      { id: "uuid" },
      { ...row.columns, balance: "numeric" },
      { ...row.columns, extra: "text" },
      { ...row.columns, last_modified_by: "uuid" },
      { ...row.columns, tags: "text" },
    ])
      expect(() =>
        verifyPortableSchemaInventory(
          { ...inventory, tables: [{ ...row, columns }] },
          catalog,
        ),
      ).toThrow("Portable column inventory mismatch");
  });
  it("rejects wrong entity scope and duplicate output families", () => {
    for (const patch of [
      { scope: "personal" },
      { scope: "dual" },
      { entity: "user-settings" },
    ])
      expect(() =>
        verifyPortableSchemaInventory(
          { ...inventory, tables: [{ ...row, ...patch }] },
          catalog,
        ),
      ).toThrow("Portable entity scope mismatch");
    expect(() =>
      verifyPortableSchemaInventory(
        { ...inventory, tables: [row, { ...row, table: "other" }] },
        { ...catalog, tables: [table, { ...table, name: "other" }] },
      ),
    ).toThrow("Portable entity scope mismatch");
    for (const patch of [
      { scope: "personal", entity: "user-settings" },
      { scope: "dual", entity: "product-record" },
    ])
      expect(
        verifyPortableSchemaInventory(
          { ...inventory, tables: [{ ...row, ...patch }] },
          catalog,
        ).tables,
      ).toHaveLength(1);
  });
  it("requires distinct known UUID ownership/attribution fields and retained primary keys", () => {
    for (const patch of [
      { ownership: ["last_modified_by"] },
      { attribution: ["missing"] },
      { key: ["id", "id"] },
      { key: ["search_vector"] },
      { ownership: ["balance"] },
      { attribution: ["balance"] },
      { omit: {} },
    ])
      expect(() =>
        verifyPortableSchemaInventory(
          { ...inventory, tables: [{ ...row, ...patch }] },
          catalog,
        ),
      ).toThrow("Portable field disposition mismatch");
    expect(
      verifyPortableSchemaInventory(
        { ...inventory, tables: [{ ...row, ownership: ["id"] }] },
        catalog,
      ).tables,
    ).toHaveLength(1);
    expect(
      portableSchemaInventorySchema.safeParse({
        ...inventory,
        tables: [{ ...row, columns: { id: "unsafe-type" } }],
      }).success,
    ).toBe(false);
  });
  it("rejects array identities and duplicate catalog table identities", () => {
    expect(() =>
      verifyPortableSchemaInventory(inventory, {
        ...catalog,
        tables: [
          {
            ...table,
            columns: table.columns.map((column) =>
              column.name === "balance" ? table.columns[0]! : column,
            ),
          },
        ],
      }),
    ).toThrow("Portable column inventory mismatch");
    expect(() =>
      verifyPortableSchemaInventory(inventory, {
        ...catalog,
        tables: [table, table],
      }),
    ).toThrow("Duplicate portable catalog table");
    const arrayCatalog = {
      ...catalog,
      tables: [
        {
          ...table,
          columns: table.columns.map((column) =>
            column.name === "last_modified_by"
              ? { ...column, array: true }
              : column,
          ),
        },
      ],
    };
    const arrayRow = {
      ...row,
      columns: { ...row.columns, last_modified_by: "uuid[]?" },
    };
    expect(() =>
      verifyPortableSchemaInventory(
        { ...inventory, tables: [arrayRow] },
        arrayCatalog,
      ),
    ).toThrow("Portable field disposition mismatch");
    expect(() =>
      verifyPortableSchemaInventory(
        {
          ...inventory,
          tables: [
            { ...arrayRow, attribution: [], ownership: ["last_modified_by"] },
          ],
        },
        arrayCatalog,
      ),
    ).toThrow("Portable field disposition mismatch");
  });
});
