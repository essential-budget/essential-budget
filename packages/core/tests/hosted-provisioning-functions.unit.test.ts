import {
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observeStage,
} from "../src/hosted-provisioning-function-stage.js";
import { expect, it } from "vitest";
import { hostedFunctionCatalog } from "../src/hosted-function-artifacts.js";
import {
  observeProvisioningFunctions as observe,
  provisioningFunctionUploadReceipt as uploadReceipt,
} from "../src/hosted-provisioning-functions.js";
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

const setup = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-17T12:00:00.000Z",
  buildId: "a".repeat(64),
};
function claimed() {
  return dispatch(
    prepare({
      deploymentId: "00000000-0000-4000-8000-000000000003",
      requestedAt: setup.requestedAt,
      originId: "00000000-0000-4000-8000-000000000002",
      originCreatedAt: setup.requestedAt,
      setup,
      project: {
        reference,
        organizationSlug: setup.organizationSlug,
        name: "essential-budget-" + setup.runId,
        region: setup.region,
        createdAt: setup.requestedAt,
      },
      manifest: manifest(),
      baseline: Object.fromEntries(
        hostedFunctionCatalog.map(({ service }) => [service, null]),
      ),
    }),
    "images",
  );
}
const uploadRow = () => ({ ...row(), name: "eb-images" });
it("projects a committed original upload receipt without retaining provider extras or proving activation", () => {
  const receipt = uploadReceipt(claimed(), "images", {
    ...uploadRow(),
    verify_jwt: true,
    entrypoint_path: "index.js",
    import_map: false,
    import_map_path: "imports.json",
    ezbr_sha256: "opaque-provider-value",
    privateCredential: "discarded",
  });
  expect(receipt).toEqual({
    service: "images",
    id: "synthetic-function",
    slug: "eb-images",
    version: 2,
    createdAt: "1970-01-01T00:00:00.000Z",
    verifyJwt: true,
    entrypointPath: "index.js",
    importMap: false,
    importMapPath: "imports.json",
    bundleSha256: "opaque-provider-value",
  });
  expect(Object.isFrozen(receipt)).toBe(true);
  expect(JSON.stringify(receipt)).not.toContain("discarded");
});
it("preserves omitted and null upload metadata as unknown", () => {
  const required: Partial<ReturnType<typeof uploadRow>> = uploadRow();
  delete required.created_at;
  delete required.updated_at;
  const result = uploadReceipt(claimed(), "images", required);
  expect(result).toMatchObject({
    createdAt: null,
    verifyJwt: null,
    entrypointPath: null,
    importMap: null,
    importMapPath: null,
    bundleSha256: null,
  });
  expect(
    uploadReceipt(claimed(), "images", {
      ...required,
      created_at: null,
      updated_at: null,
      verify_jwt: null,
      entrypoint_path: null,
      import_map: null,
      import_map_path: null,
      ezbr_sha256: null,
    }),
  ).toEqual(result);
  expect(
    uploadReceipt(claimed(), "images", { ...required, created_at: 0 }),
  ).toMatchObject({ createdAt: "1970-01-01T00:00:00.000Z" });
});
it.each([
  { id: "" },
  { slug: "eb-other" },
  { name: "other" },
  { status: "REMOVED" },
  { status: "THROTTLED" },
  { version: 0 },
  { created_at: 2000, updated_at: 1000 },
  { created_at: Number.MAX_SAFE_INTEGER, updated_at: null },
  { updated_at: Number.MAX_SAFE_INTEGER },
  { verify_jwt: false },
  { entrypoint_path: "" },
  { import_map: "false" },
  { ezbr_sha256: "" },
])(
  "refuses malformed, mismatched or unusable original upload receipts %#",
  (change) => {
    expect(() =>
      uploadReceipt(claimed(), "images", { ...uploadRow(), ...change }),
    ).toThrow("capability_unavailable");
  },
);
it("requires prior dispatch and refuses replacing an existing original receipt", () => {
  const record = claimed(),
    before = prepare(record.intent);
  expect(() => uploadReceipt(before, "images", uploadRow())).toThrow(
    "capability_unavailable",
  );
  const receipt = uploadReceipt(record, "images", uploadRow()),
    known = observeStage(record, receipt);
  expect(uploadReceipt(known, "images", uploadRow())).toEqual(receipt);
  expect(() =>
    uploadReceipt(known, "images", { ...uploadRow(), version: 3 }),
  ).toThrow("capability_unavailable");
});
