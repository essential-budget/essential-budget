import type { Database } from "../../packages/platform/src/database.types.js";
import type { Database as HostedDatabase } from "../../packages/platform/src/hosted-database.types.js";
import { describe, expect, expectTypeOf, it } from "vitest";
import { renderDatabaseTypes } from "../policy/database-types.js";

describe("raw database type contract", () => {
  it("publishes exact raw monetary and no-argument routine contracts", () => {
    expectTypeOf<
      Database["public"]["Tables"]["accounts"]["balance"]
    >().toEqualTypeOf<string>();
    expectTypeOf<
      Database["public"]["Functions"]["fn_uuid_v7"]["Args"]
    >().toEqualTypeOf<Record<string, never>>();
    expectTypeOf<
      HostedDatabase["public"]["Tables"]["accounts"]["balance"]
    >().toEqualTypeOf<string>();
    expectTypeOf<
      HostedDatabase["public"]["Functions"]["fn_image_cleanup_reconcile"]["Args"]
    >().toEqualTypeOf<Record<string, never>>();
    expectTypeOf<
      HostedDatabase["public"]["Functions"]["fn_image_cleanup_reconcile"]["Returns"]
    >().toEqualTypeOf<number | null>();
    expectTypeOf<
      Extract<
        "fn_image_cleanup_reconcile",
        keyof Database["public"]["Functions"]
      >
    >().toEqualTypeOf<never>();
  });
  const column = {
    name: "amount",
    scalar: "int8",
    array: false,
    nullable: false,
    hasDefault: false,
  };
  const table = { schema: "public", name: "accounts", columns: [column] };
  it("keeps exact numeric/date and JSON types separate from application values", () => {
    const types = [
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
    ];
    const result = renderDatabaseTypes({
      tables: [
        {
          ...table,
          columns: types.map((scalar, index) => ({
            ...column,
            name: "field_" + index,
            scalar,
            nullable: index === 0,
            array: index === 1,
          })),
        },
        { schema: "eb_private", name: "ledger", columns: [column] },
      ],
      functions: [],
    });
    expect(result).toContain("field_0: boolean | null;");
    expect(result).toContain("field_1: (number | null)[];");
    expect(result).toContain("field_2: number;");
    expect(result).toContain("field_3: string;");
    expect(result).toContain("field_4: string;");
    expect(result).toContain("field_9: string;");
    expect(result).toContain("field_11: DatabaseJson;");
    expect(result).toContain("ledger:");
  });
  it("sorts stable object names and represents routine arguments and set results", () => {
    const first = {
      schema: "public",
      name: "fn_a",
      args: [{ name: "amount", scalar: "numeric", array: false }],
      returns: { scalar: "jsonb", array: false },
      returnsSet: false,
    };
    const second = { ...first, name: "fn_z", args: [], returnsSet: true };
    const left = {
      tables: [table, { ...table, name: "budgets" }],
      functions: [first, second],
    };
    const right = {
      tables: [...left.tables].reverse(),
      functions: [...left.functions].reverse(),
    };
    expect(renderDatabaseTypes(left)).toBe(renderDatabaseTypes(right));
    expect(renderDatabaseTypes(left)).toContain("amount: string | null;");
    expect(renderDatabaseTypes(left)).toContain(
      "Returns: (DatabaseJson | null)[];",
    );
    expect(renderDatabaseTypes(left)).toContain(
      "Returns: DatabaseJson | null;",
    );
  });
  it("rejects unknown SQL types, duplicate names and malformed identifiers", () => {
    expect(() =>
      renderDatabaseTypes({ tables: [table, table], functions: [] }),
    ).toThrow("Duplicate database object");
    expect(() =>
      renderDatabaseTypes({
        tables: [{ ...table, columns: [column, column] }],
        functions: [],
      }),
    ).toThrow("Duplicate database field");
    expect(() =>
      renderDatabaseTypes({
        tables: [{ ...table, name: "unsafe-name" }],
        functions: [],
      }),
    ).toThrow();
    expect(() =>
      renderDatabaseTypes({
        tables: [{ ...table, columns: [{ ...column, scalar: "money" }] }],
        functions: [],
      }),
    ).toThrow();
  });
  it("represents no-value routine results without allowing void columns, arguments or arrays", () => {
    const routine = {
      schema: "eb_private",
      name: "fn_configure",
      args: [],
      returns: { scalar: "void", array: false },
      returnsSet: false,
    };
    expect(renderDatabaseTypes({ tables: [], functions: [routine] })).toContain(
      "Returns: undefined | null;",
    );
    for (const catalog of [
      {
        tables: [{ ...table, columns: [{ ...column, scalar: "void" }] }],
        functions: [],
      },
      {
        tables: [],
        functions: [
          {
            ...routine,
            args: [{ name: "value", scalar: "void", array: false }],
          },
        ],
      },
      {
        tables: [],
        functions: [{ ...routine, returns: { scalar: "void", array: true } }],
      },
    ])
      expect(() => renderDatabaseTypes(catalog)).toThrow();
  });
});
