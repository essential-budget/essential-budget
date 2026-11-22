import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import {
  hostedFunctionCatalog as catalog,
  createHostedFunctionManifest as create,
  verifyHostedFunctionManifest as verify,
  requireHostedFunctionConfiguration as configure,
  requireHostedFunctionEntrypoints as entrypoints,
} from "../src/hosted-function-artifacts.js";
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const sources = () =>
  Object.fromEntries(
    catalog.map(({ service }) => [
      service,
      `// ${service}\nDeno.serve(() => new Response('synthetic'))`,
    ]),
  );
const configuration = () => ({
  project_id: "essential-budget",
  functions: Object.fromEntries(
    catalog.map(({ service, slug, verifyJwt }) => [
      slug,
      {
        verify_jwt: verifyJwt,
        entrypoint: `../packages/platform/edge/dist/${service}.js`,
      },
    ]),
  ),
});
it("requires every production entry point exactly once", () => {
  const files = catalog.map(({ service }) => `${service}.ts`);
  expect(() => entrypoints([...files].reverse())).not.toThrow();
  expect(() => entrypoints(files.slice(1))).toThrow("invalid_input");
  expect(() => entrypoints([...files, "extra.ts"])).toThrow("invalid_input");
  expect(() => entrypoints(["extra.ts", ...files.slice(1)])).toThrow(
    "invalid_input",
  );
  expect(() => entrypoints(files.map(() => files[0]))).toThrow("invalid_input");
});
it("defines all ten supported functions with deliberate gateway authentication", () => {
  expect(catalog.map(({ slug, verifyJwt }) => [slug, verifyJwt])).toEqual([
    ["eb-images", true],
    ["eb-image-cleanup", false],
    ["eb-job-dispatch", false],
    ["eb-backup-download", true],
    ["eb-restore-image", true],
    ["instance-admission", false],
    ["instance-invitation-email", true],
    ["instance-email-configuration", true],
    ["instance-member-reset", false],
    ["instance-owner-recovery", false],
  ]);
  expect(Object.isFrozen(catalog)).toBe(true);
  expect(catalog.every(Object.isFrozen)).toBe(true);
});
it("measures UTF-8 source bytes and captures a complete immutable canonical manifest", () => {
  const input = sources();
  input.images = "é";
  const manifest = create(input, sha256),
    first = manifest.functions[0]!;
  expect(first).toEqual({
    service: "images",
    byteSize: 2,
    sha256: "4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c",
  });
  expect(manifest.functions).toHaveLength(10);
  expect(Object.isFrozen(manifest)).toBe(true);
  expect(Object.isFrozen(manifest.functions)).toBe(true);
  expect(manifest.functions.every(Object.isFrozen)).toBe(true);
  const reordered = { format: 1, functions: [...manifest.functions].reverse() };
  expect(verify(reordered, input, sha256)).toEqual(manifest);
  input.images = "changed";
  expect(first.byteSize).toBe(2);
  expect(() => verify(manifest, input, sha256)).toThrow("invalid_input");
});
it.each(["missing", "unknown", "empty", "whitespace", "binary"])(
  "refuses %s source inputs",
  (mode) => {
    const input = sources();
    if (mode === "missing") delete input.images;
    if (mode === "unknown") input.unapproved = "Deno.serve(() => {})";
    if (mode === "empty") input.images = "";
    if (mode === "whitespace") input.images = " \n";
    if (mode === "binary") input.images = "source\0";
    expect(() => create(input, sha256)).toThrow();
  },
);
it("validates the supplied digest implementation and manifest shape", () => {
  const input = sources(),
    manifest = create(input, sha256);
  expect(() => create(input, () => "invalid digest")).toThrow();
  expect(() => verify({ ...manifest, private: true }, input, sha256)).toThrow();
  expect(() =>
    verify(
      { ...manifest, functions: manifest.functions.slice(1) },
      input,
      sha256,
    ),
  ).toThrow();
  expect(() =>
    verify(
      {
        ...manifest,
        functions: manifest.functions.map(() => manifest.functions[0]),
      },
      input,
      sha256,
    ),
  ).toThrow();
  expect(() =>
    verify(
      {
        ...manifest,
        functions: manifest.functions.map((entry) => ({
          ...entry,
          byteSize: entry.byteSize + 1,
        })),
      },
      input,
      sha256,
    ),
  ).toThrow("invalid_input");
});
it("accepts unrelated service configuration while enforcing exact function agreement", () => {
  const input = configuration();
  expect(() =>
    configure({ ...input, auth: { enable_signup: false } }),
  ).not.toThrow();
  expect(() => configure({ ...input, project_id: "other" })).toThrow();
  expect(() =>
    configure({
      ...input,
      functions: {
        ...input.functions,
        unapproved: { verify_jwt: true, entrypoint: "other" },
      },
    }),
  ).toThrow("invalid_input");
  const missing = configuration();
  delete missing.functions["instance-admission"];
  expect(() => configure(missing)).toThrow("invalid_input");
  missing.functions.unapproved = { verify_jwt: false, entrypoint: "other" };
  expect(() => configure(missing)).toThrow("invalid_input");
});
it.each(["gateway", "entrypoint"])(
  "refuses changed %s configuration",
  (kind) => {
    const input = configuration();
    const entry = input.functions["instance-admission"]!;
    if (kind === "gateway") entry.verify_jwt = true;
    else entry.entrypoint = "../outside.js";
    expect(() => configure(input)).toThrow("invalid_input");
  },
);
