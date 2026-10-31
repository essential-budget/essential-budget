import { describe, expect, it } from "vitest";
import {
  hostedConnectionSchema,
  passwordSignInSchema,
  rememberedConnectionsSchema,
  parseConnectionLink,
  connectionLink,
} from "../src/hosted-connection.js";
const connection = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
describe("browser group connection metadata", () => {
  it("accepts public project keys and rejects private or malformed configuration", () => {
    expect(
      hostedConnectionSchema.parse({ ...connection, name: " Group " }).name,
    ).toBe("Group");
    for (const patch of [
      { id: "invalid" },
      { name: " " },
      { name: "x".repeat(121) },
      { projectReference: "https://example.invalid" },
      { publishableKey: "sb_secret_" + "s".repeat(32) },
      { password: "synthetic" },
    ])
      expect(
        hostedConnectionSchema.safeParse({ ...connection, ...patch }).success,
      ).toBe(false);
    expect(
      passwordSignInSchema.parse({
        email: " member@example.invalid ",
        password: " password with spaces ",
      }),
    ).toEqual({
      email: "member@example.invalid",
      password: " password with spaces ",
    });
    for (const input of [
      { email: "bad", password: "x" },
      { email: "member@example.invalid", password: "" },
      { email: "member@example.invalid", password: "x".repeat(1025) },
    ])
      expect(passwordSignInSchema.safeParse(input).success).toBe(false);
  });
  it("validates remembered selection and unique project identities", () => {
    expect(
      rememberedConnectionsSchema.parse({ selectedId: null, connections: [] })
        .connections,
    ).toEqual([]);
    expect(
      rememberedConnectionsSchema.parse({
        selectedId: connection.id,
        connections: [connection],
      }).selectedId,
    ).toBe(connection.id);
    const another = {
      ...connection,
      id: "00000000-0000-4000-8000-000000000002",
      projectReference: "b".repeat(20),
    };
    expect(
      rememberedConnectionsSchema.parse({
        selectedId: another.id,
        connections: [connection, another],
      }).connections,
    ).toHaveLength(2);
    for (const value of [
      { selectedId: another.id, connections: [connection] },
      { selectedId: null, connections: [connection, connection] },
      {
        selectedId: null,
        connections: [
          connection,
          { ...another, projectReference: connection.projectReference },
        ],
      },
    ])
      expect(rememberedConnectionsSchema.safeParse(value).success).toBe(false);
  });
  it("round trips fragment-only links and rejects credentials, queries and oversized material", () => {
    const link = connectionLink(connection, "https://budget.example.invalid");
    expect(new URL(link).search).toBe("");
    expect(parseConnectionLink(link)).toEqual(connection);
    for (const value of [
      "invalid",
      link.replace("https:", "http:"),
      link.replace("budget.", "user@budget."),
      link.replace("budget.", ":pass@budget."),
      link.replace("/#", "/?credential=forbidden#"),
      "https://budget.example.invalid/#other=1",
      "https://budget.example.invalid/#connect=" + "x".repeat(4097),
      "https://budget.example.invalid/#connect=%",
      "https://budget.example.invalid/#connect=%7B%7D",
    ])
      expect(() => parseConnectionLink(value)).toThrow();
    for (const origin of [
      "http://budget.example.invalid",
      "https://user@budget.example.invalid",
      "https://:pass@budget.example.invalid",
      "https://budget.example.invalid/?x=1",
      "https://budget.example.invalid/#bad",
      "https://budget.example.invalid/path",
    ])
      expect(() => connectionLink(connection, origin)).toThrow();
  });
});

it("supports secure-context loopback connection links without allowing public HTTP", () => {
  for (const origin of [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://[::1]:5173",
  ])
    expect(parseConnectionLink(connectionLink(connection, origin))).toEqual(
      connection,
    );
  expect(() =>
    connectionLink(connection, "ftp://budget.example.invalid"),
  ).toThrow();
});
