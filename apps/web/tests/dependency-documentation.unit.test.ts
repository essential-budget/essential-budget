import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  dependencyDocumentationSchema,
  prepareDependencyDocumentation,
} from "../build/dependency-documentation.js";
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const url = ["https:", "", "github.com", "synthetic-upstream", "package"].join(
  "/",
);
const target = "https://www.npmjs.com/package/synthetic-package";
const source = `/*! Copyright Synthetic contributors; MIT License. ${url} */\nexport const help = "${url}"; export const answer = 42;`;
const expected = source.replaceAll(url, target);
const review = {
  module: "synthetic-package/browser.js",
  sourceSha256: digest(source),
  outputSha256: digest(expected),
  links: [{ sha256: digest(url), count: 2, target }],
};
const id = "/synthetic-node-modules/" + review.module;

it("replaces only exact reviewed links while retaining executable bytes and full notices", () => {
  const parsed = dependencyDocumentationSchema.parse([review]);
  expect(prepareDependencyDocumentation(id, source, parsed)).toBe(expected);
  expect(
    prepareDependencyDocumentation(id + ".other", source, parsed),
  ).toBeNull();
  expect(
    prepareDependencyDocumentation("/unrelated/browser.js", source, parsed),
  ).toBeNull();
  expect(prepareDependencyDocumentation(id, source, [])).toBeNull();
  expect(parsed).toEqual([review]);
  expect(
    prepareDependencyDocumentation(id, source, parsed)?.replaceAll(target, url),
  ).toBe(source);
});
it("fails closed for changed source, unknown links, changed output or stale occurrence counts", () => {
  expect(() =>
    prepareDependencyDocumentation(id, source + " ", [review]),
  ).toThrow("source changed");
  expect(() =>
    prepareDependencyDocumentation(id, source, [{ ...review, links: [] }]),
  ).toThrow("Unreviewed");
  expect(() =>
    prepareDependencyDocumentation(id, source, [
      { ...review, outputSha256: "0".repeat(64) },
    ]),
  ).toThrow("output changed");
  expect(() =>
    prepareDependencyDocumentation(id, source, [
      { ...review, links: [{ ...review.links[0]!, count: 1 }] },
    ]),
  ).toThrow("output changed");
});
it("validates portable module paths, exact hashes, positive counts and independent package targets", () => {
  const parsed = dependencyDocumentationSchema.parse(
    JSON.parse(readFileSync("config/dependency-documentation.json", "utf8")),
  );
  expect(parsed).toHaveLength(3);
  for (const patch of [
    { module: "../outside.js" },
    { module: "/absolute/source.js" },
    { sourceSha256: "missing" },
    { outputSha256: "missing" },
    { links: [] },
    { links: [{ ...review.links[0]!, count: 0 }] },
    { links: [{ ...review.links[0]!, target: "https://example.test" }] },
  ])
    expect(
      dependencyDocumentationSchema.safeParse([{ ...review, ...patch }])
        .success,
    ).toBe(false);
});
it("matches all installed pinned inputs and reverses every replacement without changing any other byte", () => {
  const parsed = dependencyDocumentationSchema.parse(
    JSON.parse(readFileSync("config/dependency-documentation.json", "utf8")),
  );
  for (const entry of parsed) {
    const workspace = entry.module.startsWith("decimal.js/")
      ? "core"
      : "platform";
    const file = `packages/${workspace}/node_modules/${entry.module}`;
    const original = readFileSync(file, "utf8");
    const result = prepareDependencyDocumentation("/" + file, original, parsed);
    expect(result).not.toBeNull();
    // Verify unchanged bytes around every independently located upstream link.
    const pieces = original.split(
      /https?:\/\/(?:www\.)?github\.com\/[^\s"'`<>*)\\]+/g,
    );
    const targets = result!.split(
      /https:\/\/(?:www\.npmjs\.com\/package\/[a-z0-9.-]+|cdn\.jsdelivr\.net\/npm\/[a-z0-9.-]+@[0-9.]+\/LICENSE)/g,
    );
    expect(targets).toEqual(pieces);
    expect(digest(result!)).toBe(entry.outputSha256);
  }
});
