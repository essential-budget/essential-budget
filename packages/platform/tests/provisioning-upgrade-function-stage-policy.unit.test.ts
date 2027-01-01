import { expect, it } from "vitest";
import { z } from "zod";
import {
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observe,
  markProvisioningFunctionPublicationDispatched as publish,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import {
  createProvisioningFunctionStagePolicy,
  createProvisioningFunctionUpgradeStagePolicy as create,
  provisioningFunctionStagePolicyFor as policyFor,
} from "../src/provisioning-function-stage-policy.js";
import { provisioningFunctionStageCommit } from "../src/provisioning-function-stage-sql.js";
import {
  provisioningUpgradeFunctionStageCommit,
  provisioningUpgradeFunctionStageRead,
} from "../src/provisioning-upgrade-function-stage-sql.js";
import { provisioningMigrationApply } from "../src/provisioning-migration-sql.js";
import {
  origin,
  record,
  credential,
  stageBuild,
  stageIntent,
  upgradeBuild,
  upgradeHolder as holder,
  upgradeIntent,
  upgradeReceipt,
  completeUpgrade,
  upgradedFunctions,
} from "./provisioning-function-stage-fixture.js";

const bodySchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const body = (request: { body: string }) =>
  bodySchema.parse(JSON.parse(request.body));
const ledger = () =>
  stageBuild().migrations.migrations.map((entry, index) => ({
    id: entry.id,
    ordinal: index + 1,
    scope: entry.scope,
    checksum: entry.sha256,
  }));

it("captures one holder and sends it, the term and the whole transition only as bound data to the fenced write", () => {
  for (const value of [
    undefined,
    "not-a-uuid",
    "00000000-0000-1000-8000-0000000000a1",
  ])
    expect(() => create(upgradeBuild(), value)).toThrow("invalid_input");
  const policy = create(upgradeBuild(), holder),
    intent = upgradeIntent(),
    prepared = prepare(intent),
    claimed = dispatch(prepared, "images"),
    received = observe(claimed, upgradeReceipt("images")),
    complete = completeUpgrade(),
    publishing = publish(complete);
  for (const [request, previous, next] of [
    [policy.prepareRequest(intent, credential), null, prepared],
    [policy.claimRequest(prepared, "images", credential), prepared, claimed],
    [
      policy.observeRequest(claimed, upgradeReceipt("images"), credential),
      claimed,
      received,
    ],
    [
      policy.claimPublicationRequest(complete, credential),
      complete,
      publishing,
    ],
    [
      policy.observePublicationRequest(
        publishing,
        upgradedFunctions(),
        credential,
      ),
      publishing,
      { ...publishing, publication: { dispatched: true, matched: true } },
    ],
  ] as const) {
    expect(request.url).toBe(
      "https://api.supabase.com/v1/projects/" +
        record.project.reference +
        "/database/query",
    );
    const sent = body(request);
    expect(sent.query).toBe(provisioningMigrationApply);
    expect(sent.read_only).toBe(false);
    expect(sent.parameters[0]).toBe(provisioningUpgradeFunctionStageCommit);
    expect(JSON.parse(sent.parameters[1]!)).toEqual({
      holder,
      epoch: 1,
      previous: JSON.parse(JSON.stringify(previous)),
      next: JSON.parse(JSON.stringify(next)),
      ledger: ledger(),
    });
    expect(sent.parameters[0]).not.toContain(holder);
    expect(sent.parameters[1]).not.toContain(credential.managementToken);
  }
  // The stored record never carries the holder; only the request does.
  expect(JSON.stringify(publishing)).not.toContain(holder);
  // The term sent is the record's own, not a fixed one.
  const later = upgradeIntent(origin, 2);
  expect(
    JSON.parse(body(policy.prepareRequest(later, credential)).parameters[1]!),
  ).toMatchObject({ epoch: 2, next: { intent: { upgrade: { epoch: 2 } } } });
});

it("stages only this build's upgrade records, and initial setup only its own creation records", () => {
  const upgrade = create(upgradeBuild(), holder),
    initial = createProvisioningFunctionStagePolicy(stageBuild());
  expect(() => upgrade.prepareRequest(stageIntent(), credential)).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() => initial.prepareRequest(upgradeIntent(), credential)).toThrow(
    "duplicate_request_mismatch",
  );
  // Another target build, or changed function bytes, are refused before any write.
  expect(() =>
    create(stageBuild(), holder).prepareRequest(upgradeIntent(), credential),
  ).toThrow("duplicate_request_mismatch");
  const changed = upgradeBuild();
  changed.functions.functions[3]!.byteSize = 2;
  expect(() =>
    create(changed, holder).prepareRequest(upgradeIntent(), credential),
  ).toThrow("duplicate_request_mismatch");
  // An upgrade's original need not name this build; it must be claimed and be this group's.
  expect(
    upgrade.requireOriginal(origin, record, prepare(upgradeIntent())),
  ).toEqual(prepare(upgradeIntent()));
  expect(() =>
    upgrade.requireOriginal(
      { ...origin, intent: null, project: null },
      record,
      prepare(upgradeIntent()),
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    upgrade.requireOriginal(
      { ...origin, originId: "00000000-0000-4000-8000-0000000000ff" },
      record,
      prepare(upgradeIntent()),
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    initial.requireOriginal(origin, record, prepare(upgradeIntent())),
  ).toThrow("duplicate_request_mismatch");
  // Choosing by holder: none is initial setup, one is that holder's upgrade terms.
  expect(
    body(policyFor(stageBuild()).prepareRequest(stageIntent(), credential))
      .parameters[0],
  ).toBe(provisioningFunctionStageCommit);
  expect(
    body(
      policyFor(upgradeBuild(), holder).prepareRequest(
        upgradeIntent(),
        credential,
      ),
    ).parameters[0],
  ).toBe(provisioningUpgradeFunctionStageCommit);
});

it("leaves initial setup's requests byte for byte as they were, and refuses a term there", () => {
  const initial = createProvisioningFunctionStagePolicy(stageBuild()),
    intent = stageIntent();
  expect(initial.prepareRequest(intent, credential).body).toBe(
    JSON.stringify({
      query: provisioningMigrationApply,
      parameters: [
        provisioningFunctionStageCommit,
        JSON.stringify({
          previous: null,
          next: prepare(intent),
          ledger: ledger(),
        }),
      ],
      read_only: false,
      disable_statement_timeout: false,
    }),
  );
  expect(() => initial.readRequest(origin, record, credential, 1)).toThrow(
    "invalid_input",
  );
  expect(() =>
    initial.readResult(origin, record, [{ stage: null, empty: true }], 1),
  ).toThrow("invalid_input");
  expect(
    initial.readResult(origin, record, [{ stage: null, empty: true }]),
  ).toBe(null);
});

it("reads one term's record through one fixed read-only statement and refuses any other", () => {
  const policy = create(upgradeBuild(), holder),
    stored = prepare(upgradeIntent()),
    request = policy.readRequest(origin, record, credential, 1);
  expect(body(request)).toEqual({
    query: provisioningUpgradeFunctionStageRead,
    parameters: ["1"],
    read_only: true,
    disable_statement_timeout: false,
  });
  expect(request.body).not.toContain(holder);
  for (const term of [undefined, 0, 1.5, 2 ** 53])
    expect(() => policy.readRequest(origin, record, credential, term)).toThrow(
      "invalid_input",
    );
  expect(() =>
    policy.readRequest(
      { ...origin, intent: null, project: null },
      record,
      credential,
      1,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(
    policy.readResult(origin, record, [{ present: true, stage: null }], 1),
  ).toBe(null);
  expect(
    policy.readResult(origin, record, [{ present: true, stage: stored }], 1),
  ).toEqual(stored);
  for (const response of [
    [{ present: false, stage: null }],
    [],
    [
      { present: true, stage: null },
      { present: true, stage: null },
    ],
    [{ present: true, stage: null, extra: true }],
    [{ present: true, stage: { format: 2 } }],
    // A record filed under another term.
    [{ present: true, stage: prepare(upgradeIntent(origin, 2)) }],
  ])
    expect(() => policy.readResult(origin, record, response, 1)).toThrow(
      "capability_unavailable",
    );
  expect(() =>
    policy.readResult(origin, record, [{ present: true, stage: stored }]),
  ).toThrow("invalid_input");
  expect(() =>
    policy.readResult(
      origin,
      record,
      [{ present: true, stage: prepare(stageIntent()) }],
      1,
    ),
  ).toThrow("duplicate_request_mismatch");
});
