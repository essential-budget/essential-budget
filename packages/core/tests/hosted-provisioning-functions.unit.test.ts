import { expect, it } from "vitest";
import { hostedFunctionCatalog } from "../src/hosted-function-artifacts.js";
import { observeProvisioningFunctions as observe } from "../src/hosted-provisioning-functions.js";
const reference = "abcdefghijklmnopqrst";
const manifest = () => ({
  format: 1,
  functions: hostedFunctionCatalog.map(({ service }) => ({
    service,
    sha256: "a".repeat(64),
    byteSize: 1,
  })),
});
const row = () => ({
  id: "synthetic-function",
  slug: "eb-images",
  name: "Private display label",
  status: "ACTIVE",
  version: 2,
  created_at: 0,
  updated_at: 1000,
});
it("captures complete canonical artifact slots while keeping absent remote metadata unobserved", () => {
  const result = observe(reference, manifest(), []);
  expect(result.projectReference).toBe(reference);
  expect(result.functions).toHaveLength(10);
  expect(result.functions.every((item) => item.observed === null)).toBe(true);
  expect(result.functions.map((item) => item.service)).toEqual(
    hostedFunctionCatalog.map((item) => item.service),
  );
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.functions)).toBe(true);
  expect(
    result.functions.every(
      (item) => Object.isFrozen(item) && Object.isFrozen(item.artifact),
    ),
  ).toBe(true);
});
it("projects exact remote metadata, preserving unknown optionals and discarding unrelated private fields", () => {
  const input = { ...row(), privateCredential: "discarded" },
    build = manifest();
  const result = observe(reference, build, [input]);
  expect(result.functions[0]!.observed).toEqual({
    id: input.id,
    slug: "eb-images",
    status: "ACTIVE",
    version: 2,
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:01.000Z",
    verifyJwt: null,
    entrypointPath: null,
    importMap: null,
    importMapPath: null,
    bundleSha256: null,
  });
  input.version = 99;
  build.functions[0]!.sha256 = "b".repeat(64);
  expect(result.functions[0]!.observed!.version).toBe(2);
  expect(result.functions[0]!.artifact.sha256).toBe("a".repeat(64));
  expect(Object.isFrozen(result.functions[0]!.observed)).toBe(true);
  expect(JSON.stringify(result)).not.toContain("Private display");
  expect(JSON.stringify(result)).not.toContain("discarded");
});
it.each(["ACTIVE", "REMOVED", "THROTTLED"])(
  "retains %s metadata without promoting it to runtime readiness",
  (status) => {
    const result = observe(reference, manifest(), [
      {
        ...row(),
        status,
        verify_jwt: false,
        entrypoint_path: "index.js",
        import_map: false,
        import_map_path: "imports.json",
        ezbr_sha256: "provider-opaque-bundle-value",
      },
      { ...row(), id: "unrelated", slug: "unrelated-user-function" },
    ]);
    expect(result.functions[0]!.observed).toMatchObject({
      status,
      verifyJwt: false,
      entrypointPath: "index.js",
      importMap: false,
      importMapPath: "imports.json",
      bundleSha256: "provider-opaque-bundle-value",
    });
    expect(result.functions[0]!.verifyJwt).toBe(true);
    expect(result.functions).toHaveLength(10);
    expect(result.functions[1]!.observed).toBeNull();
    expect(JSON.stringify(result)).not.toContain("unrelated-user-function");
  },
);
it("keeps explicit null optional metadata unknown without inventing deployment settings", () => {
  const result = observe(reference, manifest(), [
    {
      ...row(),
      verify_jwt: null,
      entrypoint_path: null,
      import_map: null,
      import_map_path: null,
      ezbr_sha256: null,
    },
  ]);
  expect(result.functions[0]!.observed).toMatchObject({
    verifyJwt: null,
    entrypointPath: null,
    importMap: null,
    importMapPath: null,
    bundleSha256: null,
  });
  expect(result.functions[0]!.verifyJwt).toBe(true);
});
it.each([
  { id: "" },
  { slug: "../other" },
  { status: "UNKNOWN" },
  { version: 0 },
  { version: 1.5 },
  { created_at: -1 },
  { updated_at: -1 },
  { created_at: 2000 },
  { updated_at: Number.MAX_SAFE_INTEGER },
  { verify_jwt: "false" },
  { entrypoint_path: "" },
  { import_map: "false" },
  { ezbr_sha256: "" },
])("refuses malformed or impossible metadata %#", (change) => {
  expect(() =>
    observe(reference, manifest(), [{ ...row(), ...change }]),
  ).toThrow("capability_unavailable");
});
it.each([
  { rows: [row(), { ...row(), slug: "eb-image-cleanup" }] },
  { rows: [row(), { ...row(), id: "second" }] },
  {
    rows: [
      { ...row(), slug: "unrelated" },
      { ...row(), id: "second", slug: "unrelated" },
    ],
  },
])(
  "refuses ambiguous IDs or slugs anywhere in the complete response %#",
  ({ rows }) => {
    expect(() =>
      observe(reference, manifest(), rows.slice(0, 1)),
    ).not.toThrow();
    expect(() => observe(reference, manifest(), rows)).toThrow(
      "capability_unavailable",
    );
  },
);
it("refuses malformed envelopes, invalid project scope and incomplete local manifests", () => {
  expect(() => observe(reference, manifest(), { functions: [] })).toThrow(
    "capability_unavailable",
  );
  expect(() => observe("../outside", manifest(), [])).toThrow("invalid_input");
  expect(() => observe(reference, { format: 1, functions: [] }, [])).toThrow();
});
