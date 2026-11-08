import { describe, expect, it } from "vitest";
import { advanceVersion } from "../policy/version.js";
import { isLocalHost, isLocalUrl } from "../policy/network.js";
import { dependencyIssues } from "../policy/dependencies.js";

describe("release version", () => {
  it("increments one patch without changing the release line", () => {
    expect(advanceVersion("0.0.0")).toBe("0.0.1");
    expect(advanceVersion("1.12.99")).toBe("1.12.100");
  });
  it("rejects malformed and unsafe versions including increment overflow", () => {
    for (const value of [
      null,
      {},
      4,
      "1.2",
      "01.2.3",
      "1.2.3-alpha",
      "1.2.-1",
      "9007199254740992.0.0",
      "0.0.9007199254740991",
    ])
      expect(() => advanceVersion(value)).toThrow();
  });
});
describe("local network policy", () => {
  it("allows explicit loopback and rejects aliases", () => {
    expect(isLocalHost("::1")).toBe(true);
    expect(isLocalHost("127.0.0.2")).toBe(false);
    for (const url of [
      "http://127.0.0.1:1234",
      "https://localhost/",
      "ws://[::1]:8080",
      "wss://localhost",
    ])
      expect(isLocalUrl(url)).toBe(true);
    for (const url of [
      "bad",
      "file:///tmp/fixture",
      "http://user@localhost",
      "http://:secret@localhost",
      "https://example.com",
      "http://localhost.attacker.invalid",
    ])
      expect(isLocalUrl(url)).toBe(false);
  });
});
describe("workspace graph", () => {
  it("accepts an acyclic diamond without mutating inputs", () => {
    const graph = [
      { name: "core", dependencies: [], allowed: [] },
      { name: "platform", dependencies: ["core"], allowed: ["core"] },
      {
        name: "web",
        dependencies: ["platform", "core"],
        allowed: ["platform", "core"],
      },
    ];
    const original = structuredClone(graph);
    expect(dependencyIssues(graph)).toEqual([]);
    expect(graph).toEqual(original);
  });
  it("rejects malformed, duplicate, missing and forbidden nodes", () => {
    expect(() => dependencyIssues({})).toThrow();
    expect(
      dependencyIssues([
        { name: "x", dependencies: [], allowed: [] },
        { name: "x", dependencies: ["missing"], allowed: [] },
      ]),
    ).toEqual([
      "Duplicate workspace name",
      "Unknown workspace: missing",
      "Forbidden dependency: x -> missing",
    ]);
  });
  it("rejects direct and transitive cycles", () => {
    expect(
      dependencyIssues([{ name: "a", dependencies: ["a"], allowed: ["a"] }]),
    ).toEqual(["Dependency cycle: a"]);
    expect(
      dependencyIssues([
        { name: "a", dependencies: ["b"], allowed: ["b"] },
        { name: "b", dependencies: ["a"], allowed: ["a"] },
      ]),
    ).toEqual(["Dependency cycle: a", "Dependency cycle: b"]);
  });
});
