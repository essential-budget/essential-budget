import { expect, it } from "vitest";
import {
  hostedFunctionCatalog,
  type HostedFunctionService,
} from "../src/hosted-function-artifacts.js";
import {
  createProvisioningFunctionStageIntent as create,
  parseProvisioningFunctionStageIntent as parseIntent,
  parseProvisioningFunctionStageRecord as parse,
  parseProvisioningFunctionStageReceipt as parseReceipt,
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observe,
  mergeProvisioningFunctionStages as merge,
  provisioningFunctionStageAction as action,
  completeProvisioningFunctionStageReceipts as complete,
  recoverProvisioningFunctionStage as recover,
  markProvisioningFunctionPublicationDispatched as publish,
  provisioningFunctionPublicationAction as publicationAction,
} from "../src/hosted-provisioning-function-stage.js";
const setup = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-17T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: setup.organizationSlug,
  name: "essential-budget-" + setup.runId,
  region: setup.region,
  createdAt: setup.requestedAt,
};
function creation() {
  return {
    deploymentId: "00000000-0000-4000-8000-000000000003",
    requestedAt: setup.requestedAt,
    origin: {
      format: 1,
      originId: "00000000-0000-4000-8000-000000000002",
      createdAt: setup.requestedAt,
      intent: { ...setup },
      project: { ...project },
    },
    record: {
      format: 1,
      dispatched: true,
      intent: { ...setup },
      project: { ...project },
    },
    manifest: {
      format: 1,
      functions: hostedFunctionCatalog.map(({ service }) => ({
        service,
        sha256: "b".repeat(64),
        byteSize: 1,
      })),
    },
    baseline: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [service, null]),
    ),
  };
}
const intent = () => create(creation());
const prepared = () => prepare(intent());
function receipt(service: HostedFunctionService = "images") {
  const definition = hostedFunctionCatalog.find(
    (entry) => entry.service === service,
  )!;
  return {
    service,
    id: "synthetic-" + service,
    slug: definition.slug,
    version: 1,
    createdAt: setup.requestedAt,
    verifyJwt: definition.verifyJwt,
    entrypointPath: "index.js",
    importMap: false,
    importMapPath: null,
    bundleSha256: "opaque-" + service,
  };
}
it("binds a detached initial deployment to the claimed original and canonical complete artifacts", () => {
  const input = creation();
  input.manifest.functions.reverse();
  const captured = create(input);
  input.record.intent.groupName = "Changed";
  input.manifest.functions[0]!.sha256 = "c".repeat(64);
  expect(captured.setup.groupName).toBe(setup.groupName);
  expect(captured.manifest.functions.map((entry) => entry.service)).toEqual(
    hostedFunctionCatalog.map((entry) => entry.service),
  );
  expect(
    captured.manifest.functions.every(
      (entry) => entry.sha256 === "b".repeat(64),
    ),
  ).toBe(true);
  for (const value of [
    captured,
    captured.setup,
    captured.project,
    captured.manifest,
    captured.manifest.functions,
    captured.baseline,
  ])
    expect(Object.isFrozen(value)).toBe(true);
  expect(parseIntent(captured)).toEqual(captured);
  expect(
    merge(
      prepare(captured),
      prepare({
        ...captured,
        manifest: {
          ...captured.manifest,
          functions: [...captured.manifest.functions].reverse(),
        },
      }),
    ),
  ).toEqual(prepare(captured));
});

function fullyStaged() {
  let record = prepared();
  for (const { service } of hostedFunctionCatalog)
    record = observe(dispatch(record, service), receipt(service));
  return record;
}
it("requires every receipt before claiming publication and retains uncertainty without a retry permit", () => {
  const before = fullyStaged();
  expect(publicationAction(before)).toBe("claim-publication");
  const claimed = publish(before);
  expect(claimed.publication).toEqual({ dispatched: true, matched: false });
  expect(before).not.toHaveProperty("publication");
  expect(Object.isFrozen(claimed.publication)).toBe(true);
  expect(publicationAction(claimed)).toBe("reconcile-publication");
  expect(() => publish(claimed)).toThrow("duplicate_request_mismatch");
  expect(() => publish(prepared())).toThrow("recovery_required");
  expect(() => publicationAction(prepared())).toThrow("recovery_required");
});
it("preserves publication progress across stale, reversed and repeated merges", () => {
  const before = fullyStaged(),
    claimed = publish(before),
    matched = parse({
      ...claimed,
      publication: { dispatched: true, matched: true },
    });
  for (const [older, newer] of [
    [before, claimed],
    [before, matched],
    [claimed, matched],
    [claimed, claimed],
    [matched, matched],
  ] as const) {
    expect(merge(older, newer)).toEqual(newer);
    expect(merge(newer, older)).toEqual(newer);
    expect(recover(older, newer)).toEqual(newer);
    expect(recover(newer, older)).toEqual(newer);
  }
  expect(publicationAction(matched)).toBe("verify-runtime");
  expect(() => publish(matched)).toThrow("duplicate_request_mismatch");
  expect(merge(prepared(), matched)).toEqual(matched);
});
it("keeps old format-one records readable and rejects malformed or incomplete publication progress", () => {
  const old = prepared();
  expect(JSON.stringify(parse(JSON.parse(JSON.stringify(old))))).toBe(
    JSON.stringify(old),
  );
  for (const publication of [
    null,
    {},
    { dispatched: false, matched: false },
    { dispatched: true, matched: "yes" },
    { dispatched: true, matched: true, reset: true },
  ])
    expect(() => parse({ ...fullyStaged(), publication })).toThrow(
      "invalid_input",
    );
  expect(() =>
    parse({ ...old, publication: { dispatched: true, matched: false } }),
  ).toThrow("invalid_input");
  const complete = fullyStaged(),
    partial = {
      ...complete,
      stages: {
        ...complete.stages,
        images: { dispatched: true, receipt: null },
      },
    };
  expect(() =>
    parse({ ...partial, publication: { dispatched: true, matched: true } }),
  ).toThrow("invalid_input");
});
it("requires a valid creation request and already claimed original", () => {
  expect(() => create(null)).toThrow("invalid_input");
  const input = creation();
  expect(() => create({ ...input, managementToken: "private" })).toThrow(
    "invalid_input",
  );
  expect(() =>
    create({
      ...input,
      origin: { ...input.origin, intent: null, project: null },
    }),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    create({ ...input, record: { ...input.record, project: null } }),
  ).toThrow("invalid_input");
  expect(() =>
    create({
      ...input,
      origin: {
        ...input.origin,
        intent: { ...setup, buildId: "c".repeat(64) },
      },
    }),
  ).toThrow("duplicate_request_mismatch");
});
it("refuses malformed stored intents, unrelated project identity and ambiguous baseline IDs", () => {
  expect(() => parseIntent(null)).toThrow("invalid_input");
  const value = intent();
  expect(() =>
    parseIntent({ ...value, project: { ...project, name: "unrelated" } }),
  ).toThrow("invalid_input");
  expect(() =>
    parseIntent({ ...value, setup: { ...setup, managementToken: "private" } }),
  ).toThrow("invalid_input");
  expect(() =>
    parseIntent({
      ...value,
      baseline: {
        ...value.baseline,
        images: { id: "same", version: 1 },
        "image-cleanup": { id: "same", version: 2 },
      },
    }),
  ).toThrow("invalid_input");
});
it("starts all ten independent slots without permitting activation", () => {
  const record = prepared();
  expect(Object.keys(record.stages)).toEqual(
    hostedFunctionCatalog.map((entry) => entry.service),
  );
  expect(
    Object.values(record.stages).every(
      (entry) => !entry.dispatched && entry.receipt === null,
    ),
  ).toBe(true);
  for (const value of [record, record.stages, ...Object.values(record.stages)])
    expect(Object.isFrozen(value)).toBe(true);
  expect(action(record, "images")).toBe("claim-upload");
  expect(() => complete(record)).toThrow("recovery_required");
  expect(parse(record, record.intent.originId)).toEqual(record);
});
it("retains unknown dispatch across stale progress and never grants a loaded retry", () => {
  const before = prepared(),
    claimed = dispatch(before, "images");
  expect(action(claimed, "images")).toBe("reconcile-original");
  expect(action(claimed, "image-cleanup")).toBe("claim-upload");
  expect(before.stages.images.dispatched).toBe(false);
  expect(merge(before, claimed)).toEqual(claimed);
  expect(merge(claimed, before)).toEqual(claimed);
  expect(() => dispatch(claimed, "images")).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() => dispatch(before, "unrelated")).toThrow();
  expect(() => action(before, "unrelated")).toThrow();
  expect(() => complete(claimed)).toThrow("recovery_required");
});
it("retains only exact original receipts and keeps explicit unknown metadata", () => {
  const before = prepared(),
    claimed = dispatch(before, "images"),
    input = {
      ...receipt(),
      createdAt: null,
      verifyJwt: null,
      entrypointPath: null,
      importMap: null,
      importMapPath: null,
      bundleSha256: null,
    };
  expect(() => observe(before, input)).toThrow("duplicate_request_mismatch");
  const observed = observe(claimed, input);
  input.id = "changed";
  expect(observed.stages.images.receipt!.id).toBe("synthetic-images");
  expect(observed.stages.images.receipt!.verifyJwt).toBeNull();
  expect(Object.isFrozen(observed.stages.images.receipt)).toBe(true);
  expect(action(observed, "images")).toBe("verify-staged");
  expect(merge(observed, claimed)).toEqual(observed);
  expect(merge(claimed, observed)).toEqual(observed);
  expect(observe(observed, observed.stages.images.receipt)).toEqual(observed);
  expect(() =>
    observe(observed, { ...observed.stages.images.receipt, version: 2 }),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    observe(claimed, { ...receipt(), managementToken: "private" }),
  ).toThrow("invalid_input");
  expect(() => parseReceipt(null)).toThrow("invalid_input");
});
it.each([
  { label: "changed service", change: { service: "image-cleanup" } },
  { label: "changed slug", change: { slug: "eb-image-cleanup" } },
  { label: "wrong gateway", change: { verifyJwt: false } },
  { label: "zero version", change: { version: 0 } },
  { label: "unsafe version", change: { version: Number.MAX_SAFE_INTEGER + 1 } },
  { label: "empty bundle", change: { bundleSha256: "" } },
])("refuses $label in stored receipts", ({ change }) => {
  const claimed = dispatch(prepared(), "images");
  expect(() =>
    parse({
      ...claimed,
      stages: {
        ...claimed.stages,
        images: { dispatched: true, receipt: { ...receipt(), ...change } },
      },
    }),
  ).toThrow("invalid_input");
});
it("refuses malformed records, receipt without dispatch, key substitution and duplicate receipt identity", () => {
  expect(() => parse(null)).toThrow("invalid_input");
  const record = prepared();
  expect(() => parse(record, "00000000-0000-4000-8000-000000000004")).toThrow(
    "invalid_input",
  );
  expect(() =>
    parse({
      ...record,
      stages: {
        ...record.stages,
        images: { dispatched: false, receipt: receipt() },
      },
    }),
  ).toThrow("invalid_input");
  const one = observe(dispatch(record, "images"), receipt());
  expect(() =>
    observe(dispatch(one, "image-cleanup"), {
      ...receipt("image-cleanup"),
      id: receipt().id,
    }),
  ).toThrow("invalid_input");
});
it("ties replacement receipts to the exact prior identity and an advanced version", () => {
  const value = intent(),
    original = {
      ...value,
      baseline: { ...value.baseline, images: { id: "existing", version: 4 } },
    };
  const claimed = dispatch(prepare(original), "images");
  expect(Object.isFrozen(claimed.intent.baseline.images)).toBe(true);
  expect(() =>
    observe(claimed, { ...receipt(), id: "other", version: 5 }),
  ).toThrow("invalid_input");
  expect(() =>
    observe(claimed, { ...receipt(), id: "existing", version: 4 }),
  ).toThrow("invalid_input");
  expect(
    observe(claimed, { ...receipt(), id: "existing", version: 5 }).stages.images
      .receipt!.version,
  ).toBe(5);
});
it.each([
  { deploymentId: "00000000-0000-4000-8000-000000000004" },
  { originId: "00000000-0000-4000-8000-000000000004" },
  { originCreatedAt: "2026-11-17T12:00:01.000Z" },
  { requestedAt: "2026-11-17T12:00:01.000Z" },
  { setup: { ...setup, buildId: "c".repeat(64) } },
])("refuses an attempt whose original binding changed %#", (change) => {
  const record = prepared();
  expect(() => merge(record, prepare({ ...record.intent, ...change }))).toThrow(
    "duplicate_request_mismatch",
  );
});
it("requires all ten receipts and preserves their canonical immutable set without claiming activation", () => {
  let record = prepared();
  for (const { service } of [...hostedFunctionCatalog].reverse())
    record = observe(dispatch(record, service), receipt(service));
  const result = complete(record);
  expect(result.map((entry) => entry.service)).toEqual(
    hostedFunctionCatalog.map((entry) => entry.service),
  );
  expect(Object.isFrozen(result)).toBe(true);
  expect(result.every(Object.isFrozen)).toBe(true);
  expect(
    result.find((entry) => entry.service === "image-cleanup")!.verifyJwt,
  ).toBe(false);
  expect(JSON.stringify(record)).not.toContain("managementToken");
  expect(() => parse({ ...record, reset: true })).toThrow("invalid_input");
});

it("recovers protected original progress on a fresh device and preserves newer local observations", () => {
  const before = prepared(),
    known = observe(dispatch(before, "images"), receipt());
  expect(recover(null, known)).toEqual(known);
  expect(recover(before, known)).toEqual(known);
  expect(recover(known, before)).toEqual(known);
  expect(Object.isFrozen(recover(null, known))).toBe(true);
});
it("lets a never-dispatched local candidate adopt the protected remote winner", () => {
  const local = prepared(),
    winner = prepare({
      ...local.intent,
      deploymentId: "00000000-0000-4000-8000-000000000004",
    });
  const known = observe(dispatch(winner, "images"), receipt());
  expect(recover(local, known)).toEqual(known);
  expect(local.stages.images.dispatched).toBe(false);
  expect(() => recover(dispatch(local, "images"), known)).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    recover(observe(dispatch(local, "images"), receipt()), known),
  ).toThrow("duplicate_request_mismatch");
});
it.each([
  { originId: "00000000-0000-4000-8000-000000000004" },
  { originCreatedAt: "2026-11-17T12:00:01.000Z" },
  { setup: { ...setup, groupName: "Changed group" } },
  { project: { ...project, reference: "bcdefghijklmnopqrstu" } },
])("refuses remote recovery from a different original scope %#", (change) => {
  const local = prepared(),
    remote = prepare({ ...local.intent, ...change });
  expect(() => recover(local, remote)).toThrow("duplicate_request_mismatch");
});
it("refuses another artifact set or malformed progress during recovery", () => {
  const local = prepared(),
    remote = prepare({
      ...local.intent,
      manifest: {
        ...local.intent.manifest,
        functions: local.intent.manifest.functions.map((entry) => ({
          ...entry,
          byteSize: 2,
        })),
      },
    });
  expect(() => recover(local, remote)).toThrow("duplicate_request_mismatch");
  expect(() => recover(undefined, local)).toThrow("invalid_input");
  expect(() => recover(null, { ...local, managementToken: "private" })).toThrow(
    "invalid_input",
  );
});
