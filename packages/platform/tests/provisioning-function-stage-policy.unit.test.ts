import { expect, it } from "vitest";
import { z } from "zod";
import {
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observe,
  markProvisioningFunctionPublicationDispatched as publish,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { createProvisioningFunctionStagePolicy as create } from "../src/provisioning-function-stage-policy.js";
import {
  provisioningFunctionStageRead,
  provisioningFunctionStageCommit,
} from "../src/provisioning-function-stage-sql.js";
import { provisioningMigrationApply } from "../src/provisioning-migration-sql.js";
import {
  origin,
  record,
  credential,
  stageBuild,
  stageIntent,
  stageReceipt,
  completeStage,
  publishedFunctions,
} from "./provisioning-function-stage-fixture.js";
const bodySchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});

it("binds complete publication claims and observations to the same guarded compare-and-swap write", () => {
  const policy = create(stageBuild()),
    before = completeStage(),
    claimed = publish(before);
  const claim = bodySchema.parse(
    JSON.parse(policy.claimPublicationRequest(before, credential).body),
  );
  expect(claim.query).toBe(provisioningMigrationApply);
  expect(claim.parameters[0]).toBe(provisioningFunctionStageCommit);
  expect(JSON.parse(claim.parameters[1]!)).toMatchObject({
    previous: before,
    next: claimed,
  });
  const match = bodySchema.parse(
    JSON.parse(
      policy.observePublicationRequest(
        claimed,
        publishedFunctions(),
        credential,
      ).body,
    ),
  );
  expect(match.query).toBe(provisioningMigrationApply);
  expect(match.parameters[0]).toBe(provisioningFunctionStageCommit);
  expect(JSON.parse(match.parameters[1]!)).toMatchObject({
    previous: claimed,
    next: { ...claimed, publication: { dispatched: true, matched: true } },
  });
  expect(match.parameters[1]).not.toContain(credential.managementToken);
  expect(() =>
    policy.claimPublicationRequest(prepare(stageIntent()), credential),
  ).toThrow("recovery_required");
  expect(() => policy.claimPublicationRequest(claimed, credential)).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    policy.observePublicationRequest(claimed, [], credential),
  ).toThrow("recovery_required");
  expect(() =>
    policy.observePublicationRequest(before, publishedFunctions(), credential),
  ).toThrow("duplicate_request_mismatch");
});
it("captures exact release manifests and binds all values to one fixed scoped read", () => {
  const build = stageBuild(),
    policy = create(build),
    target = stageIntent();
  build.buildId = "c".repeat(64);
  build.functions.functions[0]!.sha256 = "c".repeat(64);
  build.migrations.migrations[0]!.sha256 = "c".repeat(64);
  const request = policy.readRequest(origin, record, credential),
    body = bodySchema.parse(JSON.parse(request.body));
  expect(request.url).toBe(
    "https://api.supabase.com/v1/projects/" +
      record.project.reference +
      "/database/query",
  );
  expect(request.method).toBe("POST");
  expect(request.headers.Authorization).toBe(
    "Bearer " + credential.managementToken,
  );
  expect(body).toEqual({
    query: provisioningFunctionStageRead,
    parameters: [
      origin.originId,
      origin.createdAt,
      JSON.stringify(record.intent),
      JSON.stringify(record.project),
    ],
    read_only: true,
    disable_statement_timeout: false,
  });
  expect(Object.isFrozen(request)).toBe(true);
  expect(Object.isFrozen(request.headers)).toBe(true);
  const write = bodySchema.parse(
    JSON.parse(policy.prepareRequest(target, credential).body),
  );
  expect(write.query).toBe(provisioningMigrationApply);
  expect(write.read_only).toBe(false);
  expect(write.parameters[0]).toBe(provisioningFunctionStageCommit);
  expect(JSON.parse(write.parameters[1]!)).toMatchObject({
    previous: null,
    next: prepare(target),
    ledger: [
      { checksum: stageBuild().migrations.migrations[0]!.sha256 },
      { checksum: stageBuild().migrations.migrations[1]!.sha256 },
    ],
  });
  expect(write.parameters[0]).not.toContain(record.intent.groupName);
  expect(write.parameters[1]).not.toContain(credential.managementToken);
});
it("constructs compare-and-swap transitions with exact before and monotonic after records", () => {
  const policy = create(stageBuild()),
    before = prepare(stageIntent()),
    claimed = dispatch(before, "images");
  const claim = bodySchema.parse(
    JSON.parse(policy.claimRequest(before, "images", credential).body),
  );
  expect(JSON.parse(claim.parameters[1]!)).toMatchObject({
    previous: before,
    next: claimed,
  });
  const receipt = stageReceipt(),
    known = observe(claimed, receipt),
    save = bodySchema.parse(
      JSON.parse(policy.observeRequest(claimed, receipt, credential).body),
    );
  expect(JSON.parse(save.parameters[1]!)).toMatchObject({
    previous: claimed,
    next: known,
  });
  expect(() => policy.claimRequest(claimed, "images", credential)).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() => policy.observeRequest(before, receipt, credential)).toThrow(
    "duplicate_request_mismatch",
  );
});
it.each([
  {
    label: "different release",
    change: (value: ReturnType<typeof stageIntent>) => ({
      ...value,
      setup: { ...value.setup, buildId: "c".repeat(64) },
    }),
  },
  {
    label: "changed digest",
    change: (value: ReturnType<typeof stageIntent>) => ({
      ...value,
      manifest: {
        ...value.manifest,
        functions: value.manifest.functions.map((entry) => ({
          ...entry,
          sha256: "c".repeat(64),
        })),
      },
    }),
  },
  {
    label: "changed size",
    change: (value: ReturnType<typeof stageIntent>) => ({
      ...value,
      manifest: {
        ...value.manifest,
        functions: value.manifest.functions.map((entry) => ({
          ...entry,
          byteSize: 2,
        })),
      },
    }),
  },
])("refuses $label before creating a write descriptor", ({ change }) => {
  expect(() =>
    create(stageBuild()).prepareRequest(change(stageIntent()), credential),
  ).toThrow("duplicate_request_mismatch");
});
it("accepts canonical artifact identity independently of manifest input order", () => {
  const build = stageBuild();
  build.functions.functions.reverse();
  expect(create(build).prepareRequest(stageIntent(), credential).url).toContain(
    record.project.reference,
  );
});
it("distinguishes a matched original without staging from absent or invalid remote evidence", () => {
  const policy = create(stageBuild());
  expect(
    policy.readResult(origin, record, [{ stage: null, empty: true }]),
  ).toBeNull();
  const prepared = prepare(stageIntent());
  expect(
    policy.readResult(origin, record, [{ stage: prepared, empty: false }]),
  ).toEqual(prepared);
  expect(() => policy.readResult(origin, record, [])).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() => policy.readResult(origin, record, { stage: null })).toThrow(
    "capability_unavailable",
  );
  expect(() =>
    policy.readResult(origin, record, [
      { stage: { ...prepared, managementToken: "private" }, empty: false },
    ]),
  ).toThrow("capability_unavailable");
});
it.each([
  { originId: "00000000-0000-4000-8000-000000000004" },
  { originCreatedAt: "2026-11-16T12:00:01.000Z" },
  { setup: { ...record.intent, groupName: "Changed group" } },
  { project: { ...record.project, reference: "bcdefghijklmnopqrstu" } },
])("rejects a staged record from a different original %#", (change) => {
  const prepared = prepare({ ...stageIntent(), ...change });
  expect(() =>
    create(stageBuild()).readResult(origin, record, [
      { stage: prepared, empty: false },
    ]),
  ).toThrow("duplicate_request_mismatch");
});
it("requires complete build inputs, claimed original scope and transient credentials", () => {
  const build = stageBuild(),
    policy = create(build);
  expect(() =>
    create({ ...build, functions: { format: 1, functions: [] } }),
  ).toThrow();
  expect(() => create({ ...build, migrations: null })).toThrow();
  expect(() =>
    policy.readRequest(
      { ...origin, intent: null, project: null },
      record,
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    policy.readRequest(origin, { ...record, project: null }, credential),
  ).toThrow("invalid_input");
  expect(() =>
    policy.prepareRequest(stageIntent(), { managementToken: "" }),
  ).toThrow("invalid_input");
  expect(() =>
    create({ ...build, buildId: "c".repeat(64) }).readRequest(
      origin,
      record,
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
});

it("refuses stored JSON null and inconsistent SQL-null observations", () => {
  const policy = create(stageBuild()),
    prepared = prepare(stageIntent());
  expect(() =>
    policy.readResult(origin, record, [{ stage: null, empty: false }]),
  ).toThrow("capability_unavailable");
  expect(() =>
    policy.readResult(origin, record, [{ stage: prepared, empty: true }]),
  ).toThrow("capability_unavailable");
  expect(() => policy.readResult(origin, record, [{ stage: null }])).toThrow(
    "capability_unavailable",
  );
});

it("binds a local record to the freshly read original before a coordinated mutation", () => {
  const policy = create(stageBuild()),
    prepared = prepare(stageIntent());
  expect(policy.requireOriginal(origin, record, prepared)).toEqual(prepared);
  expect(() =>
    policy.requireOriginal(
      { ...origin, originId: "00000000-0000-4000-8000-000000000004" },
      record,
      prepared,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() => policy.requireOriginal(origin, record, null)).toThrow(
    "invalid_input",
  );
});
