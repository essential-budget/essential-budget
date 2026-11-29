import { expect, it } from "vitest";
import {
  hostedFunctionCatalog,
  type HostedFunctionService,
} from "../src/hosted-function-artifacts.js";
import {
  createProvisioningFunctionStageIntent as createInitial,
  createProvisioningFunctionUpgradeIntent as create,
  parseProvisioningFunctionStageIntent as parseIntent,
  parseProvisioningFunctionStageRecord as parse,
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observe,
  mergeProvisioningFunctionStages as merge,
  completeProvisioningFunctionStageReceipts as complete,
  recoverProvisioningFunctionStage as recover,
  markProvisioningFunctionPublicationDispatched as publish,
  provisioningFunctionPublicationAction as publicationAction,
  isProvisioningFunctionUpgradeIntent as isUpgrade,
  provisioningFunctionStageBuildId as stagedBuild,
  provisioningFunctionStageTerm as termOf,
  provisioningFunctionUpgradeBaseline as baselineOf,
  requireProvisioningFunctionUpgradeBaseline as requireBaseline,
  requireProvisioningFunctionCreationStage as creationOnly,
} from "../src/hosted-provisioning-function-stage.js";

// Synthetic group: created by build "a…", now running build "c…" (ledger row 2), upgrading to "d…".
const setup = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic & <group>",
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
const from = {
  ordinal: 2,
  buildId: "c".repeat(64),
  migrationCount: 204,
  functionFingerprint: "e".repeat(64),
};
const published = (service: HostedFunctionService) => ({
  id: "synthetic-" + service,
  version: 3,
});
function upgrade() {
  return {
    deploymentId: "00000000-0000-4000-8000-000000000004",
    requestedAt: "2026-11-28T12:00:00.000Z",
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
    epoch: 7,
    from: { ...from },
    buildId: "d".repeat(64),
    manifest: {
      format: 1,
      functions: hostedFunctionCatalog.map(({ service }) => ({
        service,
        sha256: "b".repeat(64),
        byteSize: 1,
      })),
    },
    baseline: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [service, published(service)]),
    ),
  };
}
function receipt(service: HostedFunctionService = "images", version = 4) {
  const definition = hostedFunctionCatalog.find(
    (entry) => entry.service === service,
  )!;
  return {
    service,
    id: "synthetic-" + service,
    slug: definition.slug,
    version,
    createdAt: null,
    verifyJwt: definition.verifyJwt,
    entrypointPath: "index.js",
    importMap: false,
    importMapPath: null,
    bundleSha256: "opaque-" + service,
  };
}
const intent = () => create(upgrade());
function staged(input = intent()) {
  let record = prepare(input);
  for (const { service } of hostedFunctionCatalog)
    record = observe(dispatch(record, service), receipt(service));
  return record;
}
function creation() {
  const input = upgrade();
  return {
    deploymentId: input.deploymentId,
    requestedAt: input.requestedAt,
    origin: input.origin,
    record: input.record,
    manifest: input.manifest,
    baseline: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [service, null]),
    ),
  };
}
const initial = () => createInitial(creation());
function observations(
  change: (service: HostedFunctionService) => object | null = () => ({}),
) {
  return {
    functions: hostedFunctionCatalog.map(({ service }) => {
      const extra = change(service);
      return {
        service,
        observed:
          extra === null
            ? null
            : { ...published(service), status: "ACTIVE", ...extra },
      };
    }),
  };
}

it("binds an upgrade to one lease term, the release it replaces and this build, without its holder", () => {
  const input = upgrade();
  input.manifest.functions.reverse();
  const captured = create(input);
  input.record.intent.groupName = "Changed";
  input.from.ordinal = 9;
  expect(captured.setup.groupName).toBe(setup.groupName);
  expect(captured.upgrade).toEqual({
    epoch: 7,
    from,
    buildId: "d".repeat(64),
  });
  expect(captured.manifest.functions.map((entry) => entry.service)).toEqual(
    hostedFunctionCatalog.map((entry) => entry.service),
  );
  for (const value of [captured, captured.upgrade, captured.manifest])
    expect(Object.isFrozen(value)).toBe(true);
  expect(JSON.stringify(captured)).not.toContain("holder");
  expect(parseIntent(captured)).toEqual(captured);
  expect(isUpgrade(captured)).toBe(true);
  expect(stagedBuild(captured)).toBe("d".repeat(64));
  expect(termOf(captured)).toBe(7);
  // The creation intent stages its own creation build in no term.
  const first = initial();
  expect(isUpgrade(first)).toBe(false);
  expect(stagedBuild(first)).toBe(setup.buildId);
  expect(termOf(first)).toBeUndefined();
  expect("upgrade" in parseIntent(first)).toBe(false);
});

it("refuses an upgrade intent that is unclaimed, foreign, incomplete, self-replacing or carries a holder", () => {
  const cases: [string, (input: ReturnType<typeof upgrade>) => unknown][] = [
    ["invalid_input", (input) => ({ ...input, epoch: undefined })],
    ["invalid_input", (input) => ({ ...input, epoch: 0 })],
    ["invalid_input", (input) => ({ ...input, epoch: 1.5 })],
    ["invalid_input", (input) => ({ ...input, epoch: 2 ** 53 })],
    ["invalid_input", (input) => ({ ...input, from: { ...from, ordinal: 0 } })],
    [
      "invalid_input",
      (input) => ({ ...input, from: { ...from, functionFingerprint: null } }),
    ],
    ["invalid_input", (input) => ({ ...input, buildId: "D".repeat(64) })],
    // A build cannot upgrade a group to itself.
    ["invalid_input", (input) => ({ ...input, buildId: from.buildId })],
    ["invalid_input", (input) => ({ ...input, holder: input.deploymentId })],
    [
      "invalid_input",
      (input) => ({
        ...input,
        origin: { ...input.origin, intent: null, project: null },
      }),
    ],
    [
      "duplicate_request_mismatch",
      (input) => ({
        ...input,
        origin: {
          ...input.origin,
          intent: { ...setup, groupName: "Another group" },
        },
      }),
    ],
    [
      "invalid_input",
      (input) => ({
        ...input,
        baseline: { ...input.baseline, images: null },
      }),
    ],
    [
      "invalid_input",
      (input) => ({
        ...input,
        baseline: { ...input.baseline, images: published("job-dispatch") },
      }),
    ],
  ];
  for (const [code, change] of cases)
    expect(() => create(change(upgrade())), code).toThrow(
      expect.objectContaining({ code }),
    );
  // A parsed intent is strict both ways: no holder, and no upgrade on a creation intent.
  for (const value of [null, "intent", { upgrade: null }])
    expect(() => parseIntent(value)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
  expect(() => parseIntent({ ...intent(), holder: "x" })).toThrow(
    expect.objectContaining({ code: "invalid_input" }),
  );
  expect(() =>
    parseIntent({ ...initial(), upgrade: intent().upgrade }),
  ).toThrow(expect.objectContaining({ code: "invalid_input" }));
  // Initial setup refuses each upgrade-only key on its own.
  for (const extra of [{ epoch: 7 }, { from }, { buildId: "d".repeat(64) }])
    expect(() => createInitial({ ...creation(), ...extra })).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
});

it("stages an upgrade through the same transitions, replacing each baseline function with a later version", () => {
  const record = staged();
  expect(complete(record).map((entry) => entry.version)).toEqual(
    hostedFunctionCatalog.map(() => 4),
  );
  const claimed = publish(record);
  expect(publicationAction(claimed)).toBe("reconcile-publication");
  expect(parse(claimed)).toEqual(claimed);
  const dispatched = dispatch(prepare(intent()), "images");
  // A receipt must keep the baseline function and raise its version.
  for (const value of [
    receipt("images", 3),
    { ...receipt("images"), id: "synthetic-other" },
  ])
    expect(() => observe(dispatched, value)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
  // Records of two kinds, or of two terms, never merge.
  const other = create({ ...upgrade(), epoch: 8 });
  for (const right of [prepare(initial()), prepare(other)])
    expect(() => merge(prepare(intent()), right)).toThrow(
      expect.objectContaining({ code: "duplicate_request_mismatch" }),
    );
  expect(merge(prepare(intent()), dispatched).stages.images.dispatched).toBe(
    true,
  );
  // A store keyed by origin alone keeps initial setup's record and refuses an upgrade's.
  const first = prepare(initial());
  expect(creationOnly(first)).toBe(first);
  expect(() => creationOnly(prepare(intent()))).toThrow(
    expect.objectContaining({ code: "invalid_input" }),
  );
});

it("lets a local upgrade candidate yield only to the same term before it dispatched", () => {
  const local = prepare(intent()),
    remote = prepare(
      create({
        ...upgrade(),
        deploymentId: "00000000-0000-4000-8000-000000000005",
      }),
    );
  expect(recover(local, remote)).toEqual(remote);
  expect(recover(null, remote)).toEqual(remote);
  for (const [left, right] of [
    [dispatch(local, "images"), remote],
    [local, prepare(create({ ...upgrade(), epoch: 8 }))],
    [local, prepare(initial())],
    [prepare(initial()), local],
  ] as const)
    expect(() => recover(left, right)).toThrow(
      expect.objectContaining({ code: "duplicate_request_mismatch" }),
    );
});

it("takes the baseline from a complete active published set and requires it unchanged before staging", () => {
  expect(baselineOf(observations())).toEqual(intent().baseline);
  expect(Object.isFrozen(baselineOf(observations()).images)).toBe(true);
  for (const change of [
    (service: string) => (service === "images" ? null : {}),
    (service: string) => (service === "images" ? { status: "REMOVED" } : {}),
  ])
    expect(() => baselineOf(observations(change))).toThrow(
      expect.objectContaining({ code: "recovery_required" }),
    );
  expect(requireBaseline(intent(), observations())).toBeUndefined();
  for (const changed of [
    observations((service) =>
      service === "job-dispatch" ? { version: 4 } : {},
    ),
    observations((service) =>
      service === "job-dispatch" ? { id: "replaced" } : {},
    ),
    { functions: observations().functions.slice(1) },
  ])
    expect(() => requireBaseline(intent(), changed)).toThrow(
      expect.objectContaining({ code: "recovery_required" }),
    );
  expect(() => requireBaseline(initial(), observations())).toThrow(
    expect.objectContaining({ code: "invalid_input" }),
  );
});
