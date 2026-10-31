import { describe, expect, it } from "vitest";
import { createBrowserConnections } from "../src/browser-connections.js";
import {
  browserConnection,
  memoryBrowserStorage,
} from "./browser-auth-fixture.js";
describe("browser connection persistence", () => {
  it("remembers public metadata, replaces renamed groups and retains other groups", () => {
    const storage = memoryBrowserStorage();
    const store = createBrowserConnections(storage);
    expect(store.read()).toEqual({ selectedId: null, connections: [] });
    store.remember(browserConnection);
    const next = {
      ...browserConnection,
      id: "00000000-0000-4000-8000-000000000011",
      projectReference: "b".repeat(20),
    };
    store.remember(next);
    store.remember({ ...browserConnection, name: "Renamed" });
    expect(store.read()).toEqual({
      selectedId: browserConnection.id,
      connections: [next, { ...browserConnection, name: "Renamed" }],
    });
    store.clearSelection();
    expect(store.read().selectedId).toBeNull();
    expect(store.read().connections).toHaveLength(2);
    expect([...storage.values.values()].join()).not.toContain("password");
  });
  it("reports damaged or unavailable storage without overwriting it", () => {
    const storage = memoryBrowserStorage();
    const store = createBrowserConnections(storage);
    for (const value of ["invalid", "{}", "x".repeat(1024 * 1024 + 1)]) {
      storage.setItem("essential-budget:connections:v1", value);
      expect(() => store.read()).toThrow();
      expect(() => store.remember(browserConnection)).toThrow();
      expect(storage.getItem("essential-budget:connections:v1")).toBe(value);
    }
    const failed = createBrowserConnections({
      ...storage,
      getItem: () => {
        throw new Error("storage unavailable");
      },
    });
    expect(() => failed.read()).toThrow();
  });
});
