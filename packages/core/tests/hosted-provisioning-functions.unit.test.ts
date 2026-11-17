import {
  provisioningFunctionRuntimeResponse as runtimeResponse,
  provisioningFunctionRuntimeExpectations as runtimeExpectations,
} from "../src/hosted-provisioning-runtime.js";
import {
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observeStage,
  markProvisioningFunctionPublicationDispatched as publish,
} from "../src/hosted-provisioning-function-stage.js";
import { expect, it } from "vitest";
import { hostedFunctionCatalog } from "../src/hosted-function-artifacts.js";
import {
  observeProvisioningFunctions as observe,
  provisioningFunctionUploadReceipt as uploadReceipt,
  reconcileProvisioningFunctionSet as reconcile,
  observeProvisioningFunctionPublication as observePublication,
  provisioningFunctionPublicationMetadata as publicationMetadata,
  provisioningFunctionPublicationResponse as publicationResponse,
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

function completeRecord(
  baselineImages: { id: string; version: number } | null = null,
) {
  const original = claimed().intent;
  let record = prepare({
    ...original,
    baseline: { ...original.baseline, images: baselineImages },
  });
  for (const { service, slug, verifyJwt } of hostedFunctionCatalog)
    record = observeStage(dispatch(record, service), {
      service,
      id: "synthetic-" + service,
      slug,
      version: 2,
      createdAt: null,
      verifyJwt,
      entrypointPath: "index.js",
      importMap: false,
      importMapPath: null,
      bundleSha256: "opaque-" + service,
    });
  return record;
}
function publishedRows() {
  return hostedFunctionCatalog.map(({ service, slug, verifyJwt }) => ({
    id: "synthetic-" + service,
    slug,
    name: "discarded label",
    status: "ACTIVE",
    version: 2,
    created_at: 0,
    updated_at: 1000,
    verify_jwt: verifyJwt,
    entrypoint_path: "index.js",
    import_map: false,
    import_map_path: null as string | null,
    ezbr_sha256: "opaque-" + service,
  }));
}
it("compares all ten original receipts with current metadata without claiming runtime readiness", () => {
  const record = completeRecord(),
    rows = publishedRows(),
    result = reconcile(record, rows);
  expect(result.status).toBe("matched");
  expect(result.functions.map((entry) => entry.service)).toEqual(
    hostedFunctionCatalog.map((entry) => entry.service),
  );
  expect(result.functions.every((entry) => entry.status === "matched")).toBe(
    true,
  );
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.functions)).toBe(true);
  expect(result.functions.every(Object.isFrozen)).toBe(true);
  rows[0]!.version = 3;
  expect(result.functions[0]!.observed!.version).toBe(2);
  expect(
    reconcile(record, [
      ...publishedRows(),
      { ...row(), id: "unrelated", slug: "unrelated" },
    ]).status,
  ).toBe("matched");
});
it("distinguishes an unpublished set from partial publication and requires every original receipt", () => {
  const record = completeRecord();
  expect(reconcile(record, []).status).toBe("unpublished");
  const partial = reconcile(record, publishedRows().slice(0, 1));
  expect(partial.status).toBe("partial");
  expect(partial.functions[0]!.status).toBe("matched");
  expect(partial.functions[1]!.status).toBe("unpublished");
  expect(() => reconcile(claimed(), publishedRows())).toThrow(
    "recovery_required",
  );
});
it("recognizes only the exact baseline identity/version as still unpublished", () => {
  const record = completeRecord({ id: "synthetic-images", version: 1 }),
    rows = publishedRows();
  rows[0]!.version = 1;
  expect(reconcile(record, rows).status).toBe("partial");
  expect(reconcile(record, rows).functions[0]!.status).toBe("unpublished");
  expect(reconcile(record, []).status).toBe("diverged");
  expect(
    reconcile(record, [{ ...rows[0]!, id: "different" }, ...rows.slice(1)])
      .status,
  ).toBe("diverged");
  expect(reconcile(record, publishedRows()).status).toBe("matched");
});
it.each([
  { id: "different" },
  { version: 3 },
  { status: "REMOVED" },
  { status: "THROTTLED" },
  { verify_jwt: false },
  { entrypoint_path: "other.js" },
  { import_map: true },
  { ezbr_sha256: "different" },
])(
  "refuses conflicting published metadata without downgrading it to an absent function %#",
  (change) => {
    const rows = publishedRows();
    const result = reconcile(completeRecord(), [
      { ...rows[0]!, ...change },
      ...rows.slice(1),
    ]);
    expect(result.status).toBe("diverged");
    expect(result.functions[0]!.status).toBe("diverged");
  },
);
it.each(["verify_jwt", "entrypoint_path", "import_map", "ezbr_sha256"])(
  "missing current %s remains unknown",
  (key) => {
    const rows = publishedRows();
    expect(
      reconcile(completeRecord(), [
        { ...rows[0]!, [key]: null },
        ...rows.slice(1),
      ]).status,
    ).toBe("unknown");
  },
);
it.each(["entrypointPath", "importMap", "bundleSha256"])(
  "missing original %s cannot be inferred from newer metadata",
  (key) => {
    const record = completeRecord(),
      receipt = record.stages.images.receipt!;
    const incomplete = {
      ...record,
      stages: {
        ...record.stages,
        images: { dispatched: true, receipt: { ...receipt, [key]: null } },
      },
    };
    expect(reconcile(incomplete, publishedRows()).status).toBe("unknown");
  },
);
it("requires matching known import-map paths only when that original uses a map", () => {
  const record = completeRecord(),
    receipt = {
      ...record.stages.images.receipt!,
      importMap: true,
      importMapPath: "imports.json",
    },
    withMap = {
      ...record,
      stages: { ...record.stages, images: { dispatched: true, receipt } },
    };
  const rows = publishedRows(),
    mapped = [
      { ...rows[0]!, import_map: true, import_map_path: "imports.json" },
      ...rows.slice(1),
    ];
  expect(reconcile(withMap, mapped).status).toBe("matched");
  expect(
    reconcile(withMap, [
      { ...mapped[0]!, import_map_path: "different.json" },
      ...mapped.slice(1),
    ]).status,
  ).toBe("diverged");
  expect(
    reconcile(withMap, [
      { ...mapped[0]!, import_map_path: null },
      ...mapped.slice(1),
    ]).status,
  ).toBe("unknown");
  expect(
    reconcile(
      {
        ...withMap,
        stages: {
          ...withMap.stages,
          images: {
            dispatched: true,
            receipt: { ...receipt, importMapPath: null },
          },
        },
      },
      mapped,
    ).status,
  ).toBe("unknown");
  rows[0]!.import_map_path = "unused.json";
  expect(reconcile(record, rows).status).toBe("matched");
});
it("gives known conflicts priority over unknown and partially published entries", () => {
  const rows = publishedRows();
  expect(
    reconcile(completeRecord(), [
      { ...rows[0]!, verify_jwt: null },
      { ...rows[1]!, version: 3 },
    ]).status,
  ).toBe("diverged");
  expect(
    reconcile(completeRecord(), [{ ...rows[0]!, verify_jwt: null }]).status,
  ).toBe("unknown");
  expect(() => reconcile(completeRecord(), [rows[0], rows[0]])).toThrow(
    "capability_unavailable",
  );
});

it("records only a complete current metadata match for the claimed original publication", () => {
  const before = completeRecord(),
    claimed = publish(before),
    rows = publishedRows();
  expect(() => observePublication(before, rows)).toThrow(
    "duplicate_request_mismatch",
  );
  const matched = observePublication(claimed, rows);
  expect(matched.publication).toEqual({ dispatched: true, matched: true });
  expect(Object.isFrozen(matched.publication)).toBe(true);
  expect(claimed.publication!.matched).toBe(false);
  expect(observePublication(matched, rows)).toEqual(matched);
  rows[0]!.version = 3;
  expect(matched.stages.images.receipt!.version).toBe(2);
  expect(() => observePublication(matched, rows)).toThrow("recovery_required");
  for (const incomplete of [
    [],
    publishedRows().slice(0, 1),
    [
      { ...publishedRows()[0]!, entrypoint_path: null },
      ...publishedRows().slice(1),
    ],
  ])
    expect(() => observePublication(claimed, incomplete)).toThrow(
      "recovery_required",
    );
  expect(() => observePublication(claimed, null)).toThrow(
    "capability_unavailable",
  );
});

it("constructs exactly ten immutable bulk metadata entries with the original versions and known fields", () => {
  const record = completeRecord(),
    entries = publicationMetadata(record);
  expect(entries).toEqual(
    hostedFunctionCatalog.map(({ service, slug, verifyJwt }) => ({
      id: "synthetic-" + service,
      slug,
      name: slug,
      status: "ACTIVE",
      version: 2,
      verify_jwt: verifyJwt,
      entrypoint_path: "index.js",
      import_map: false,
      ezbr_sha256: "opaque-" + service,
    })),
  );
  expect(Object.isFrozen(entries)).toBe(true);
  expect(entries.every(Object.isFrozen)).toBe(true);
  expect(record).not.toHaveProperty("publication");
  const withMap = {
    ...record,
    stages: {
      ...record.stages,
      images: {
        dispatched: true,
        receipt: {
          ...record.stages.images.receipt!,
          createdAt: "2026-11-17T12:00:00.000Z",
          importMap: true,
          importMapPath: "imports.json",
          verifyJwt: null,
        },
      },
    },
  };
  const mapped = publicationMetadata(withMap);
  expect(mapped[0]).toEqual({
    ...entries[0],
    created_at: 1794916800000,
    import_map: true,
    import_map_path: "imports.json",
  });
  withMap.stages.images.receipt.version = 3;
  expect(mapped[0]!.version).toBe(2);
  expect(() => publicationMetadata(claimed())).toThrow("recovery_required");
});
it.each([
  { entrypointPath: null },
  { importMap: null },
  { bundleSha256: null },
  { importMap: true, importMapPath: null },
])(
  "requires known original execution metadata before constructing any publication body %#",
  (change) => {
    const record = completeRecord();
    expect(() =>
      publicationMetadata({
        ...record,
        stages: {
          ...record.stages,
          images: {
            dispatched: true,
            receipt: { ...record.stages.images.receipt!, ...change },
          },
        },
      }),
    ).toThrow("recovery_required");
  },
);
it("validates the complete original publication reply without treating malformed or incomplete metadata as success", () => {
  const record = publish(completeRecord());
  expect(
    publicationResponse(record, {
      functions: publishedRows(),
      private: "discarded diagnostics",
    }),
  ).toEqual(observePublication(record, publishedRows()));
  for (const response of [null, [], { functions: null }, { functions: [null] }])
    expect(() => publicationResponse(record, response)).toThrow(
      "capability_unavailable",
    );
  expect(() =>
    publicationResponse(record, { functions: publishedRows().slice(0, 1) }),
  ).toThrow("recovery_required");
  expect(() =>
    publicationResponse(record, {
      functions: publishedRows().map((entry) => ({ ...entry, version: 3 })),
    }),
  ).toThrow("recovery_required");
  expect(() =>
    publicationResponse(completeRecord(), { functions: publishedRows() }),
  ).toThrow("duplicate_request_mismatch");
});

function runtimeRecord() {
  const value = completeRecord();
  return {
    ...value,
    stages: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }, index) => [
        service,
        {
          ...value.stages[service],
          receipt: {
            ...value.stages[service].receipt!,
            id:
              "00000000-0000-4000-8000-" + String(index + 10).padStart(12, "0"),
          },
        },
      ]),
    ),
  };
}
const runtimeNonces = () =>
  hostedFunctionCatalog.map(
    (_, index) =>
      "00000000-0000-4000-8000-" + String(index + 30).padStart(12, "0"),
  );
it("binds ten runtime expectations to the exact complete original, release fingerprint and independent nonces", () => {
  const record = runtimeRecord(),
    binding = {
      format: 1,
      fingerprint: "c".repeat(64),
      manifest: record.intent.manifest,
    },
    nonces = runtimeNonces(),
    values = runtimeExpectations(record, binding, nonces);
  expect(values).toHaveLength(10);
  expect(Object.isFrozen(values)).toBe(true);
  for (const [index, { service }] of hostedFunctionCatalog.entries())
    expect(values[index]).toEqual({
      format: 1,
      service,
      fingerprint: binding.fingerprint,
      projectReference: record.intent.project.reference,
      functionId: record.stages[service]!.receipt.id,
      version: 2,
      nonce: nonces[index],
    });
  nonces[0] = "changed";
  expect(values[0]!.nonce).toBe(runtimeNonces()[0]);
});
it("runtime expectations refuse missing receipts, a different artifact set and unsupported deployment identities", () => {
  const record = runtimeRecord(),
    binding = {
      format: 1,
      fingerprint: "c".repeat(64),
      manifest: record.intent.manifest,
    };
  expect(() =>
    runtimeExpectations(prepare(record.intent), binding, runtimeNonces()),
  ).toThrow("recovery_required");
  expect(() =>
    runtimeExpectations(
      record,
      {
        ...binding,
        manifest: {
          ...binding.manifest,
          functions: binding.manifest.functions.map((value) => ({
            ...value,
            byteSize: value.byteSize + 1,
          })),
        },
      },
      runtimeNonces(),
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    runtimeExpectations(completeRecord(), binding, runtimeNonces()),
  ).toThrow("capability_unavailable");
});
it("runtime expectations reject malformed, repeated or incomplete request nonces", () => {
  const record = runtimeRecord(),
    binding = {
      format: 1,
      fingerprint: "c".repeat(64),
      manifest: record.intent.manifest,
    };
  for (const nonces of [
    null,
    [],
    runtimeNonces().slice(1),
    [...runtimeNonces(), runtimeNonces()[0]],
    Array(10).fill(runtimeNonces()[0]),
    ["bad", ...runtimeNonces().slice(1)],
  ])
    expect(() => runtimeExpectations(record, binding, nonces)).toThrow(
      "invalid_input",
    );
});

it("runtime replies require exact current observations and never expose provider diagnostics", () => {
  const record = runtimeRecord(),
    binding = {
      format: 1,
      fingerprint: "c".repeat(64),
      manifest: record.intent.manifest,
    },
    expected = runtimeExpectations(record, binding, runtimeNonces())[0]!;
  expect(runtimeResponse(expected, 200, expected)).toEqual(expected);
  expect(() =>
    runtimeResponse(expected, 200, { ...expected, version: 3 }),
  ).toThrow("recovery_required");
  expect(() => runtimeResponse(expected, 200, {})).toThrow(
    "capability_unavailable",
  );
  for (const status of [400, 401, 403, 404, 405, 503])
    expect(() =>
      runtimeResponse(expected, status, { message: "private diagnostic" }),
    ).toThrow(/^capability_unavailable$/);
  expect(() => runtimeResponse(expected, 409, {})).toThrow(
    /^recovery_required$/,
  );
  for (const status of [429, 500, 502, 504])
    expect(() => runtimeResponse(expected, status, {})).toThrow(
      /^retry_later$/,
    );
});
