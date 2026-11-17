import { expect, it } from "vitest";
import { markProvisioningFirstOwnerDispatched as dispatch } from "@essential-budget/core/hosted-provisioning-first-owner";
import { createProvisioningFirstOwnerPolicy as create } from "../src/server/provisioning-first-owner-policy.js";
import {
  provisioningFirstOwnerCatalog,
  provisioningFirstOwnerRead,
  provisioningFirstOwnerApply,
  provisioningFirstOwnerPrepare,
  provisioningFirstOwnerClaim,
  provisioningFirstOwnerFinalize,
  provisioningFirstOwnerHistoryCatalog,
  provisioningFirstOwnerHistoryRead,
  provisioningFirstOwnerHistoryList,
  provisioningFirstOwnerReplacementApply,
  provisioningFirstOwnerReplace,
  provisioningFirstOwnerSelectionApply,
  provisioningFirstOwnerSelect,
} from "../src/server/provisioning-first-owner-sql.js";
import {
  firstOwnerBuild,
  firstOwnerIntent,
  firstOwnerRecord,
  firstOwnerReplacementIntent,
  firstOwnerRetiredRecord,
  firstOwnerReplacementRecord,
  origin,
  record,
  credential,
  instanceId,
} from "./provisioning-first-owner-fixture.js";
it("uses fixed catalog and original-bound owner reads with no arbitrary SQL", () => {
  const p = create(firstOwnerBuild()),
    catalog = p.catalogRequest(origin, record, credential),
    read = p.readRequest(origin, record, credential);
  expect(catalog.url).toBe(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/database/query",
  );
  expect(catalog.method).toBe("POST");
  expect(Object.isFrozen(catalog)).toBe(true);
  expect(Object.isFrozen(catalog.headers)).toBe(true);
  expect(catalog.headers.Authorization).toBe(
    "Bearer " + credential.managementToken,
  );
  expect(JSON.parse(catalog.body)).toEqual({
    query: provisioningFirstOwnerCatalog,
    parameters: [],
    read_only: true,
    disable_statement_timeout: false,
  });
  expect(JSON.parse(read.body)).toEqual({
    query: provisioningFirstOwnerRead,
    parameters: [
      origin.originId,
      origin.createdAt,
      JSON.stringify(record.intent),
      JSON.stringify(record.project),
    ],
    read_only: true,
    disable_statement_timeout: false,
  });
});
it("distinguishes an older origin without a column from a supported column and malformed schema", () => {
  const p = create(firstOwnerBuild());
  expect(p.catalogResult([])).toBe(false);
  expect(p.catalogResult([{ supported: true }])).toBe(true);
  for (const input of [
    null,
    {},
    [{}],
    [{ supported: false }],
    [{ supported: true }, { supported: true }],
    [{ supported: true, diagnostic: "private" }],
  ])
    expect(() => p.catalogResult(input)).toThrow("capability_unavailable");
});
it("distinguishes SQL-null progress from corrupt JSON null and absent original", () => {
  const p = create(firstOwnerBuild());
  expect(
    p.readResult(origin, record, [
      { owner: null, empty: true, instance_id: instanceId },
    ]),
  ).toBeNull();
  expect(() => p.readResult(origin, record, [])).toThrow(
    "duplicate_request_mismatch",
  );
  for (const input of [
    null,
    [{}],
    [{ owner: null, empty: false, instance_id: instanceId }],
    [{ owner: firstOwnerRecord(), empty: true, instance_id: instanceId }],
    [{ owner: firstOwnerRecord(), empty: false, instance_id: "bad" }],
  ])
    expect(() => p.readResult(origin, record, input)).toThrow(
      "capability_unavailable",
    );
});
it("validates stored owner intent against the original and live database instance", () => {
  const p = create(firstOwnerBuild()),
    saved = firstOwnerRecord();
  expect(
    p.readResult(origin, record, [
      { owner: saved, empty: false, instance_id: instanceId },
    ]),
  ).toEqual(saved);
  expect(() =>
    p.readResult(origin, record, [
      {
        owner: saved,
        empty: false,
        instance_id: "00000000-0000-4000-8000-000000000009",
      },
    ]),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.readResult(origin, record, [
      {
        owner: {
          ...saved,
          intent: {
            ...saved.intent,
            originId: "00000000-0000-4000-8000-000000000009",
          },
        },
        empty: false,
        instance_id: instanceId,
      },
    ]),
  ).toThrow("duplicate_request_mismatch");
});
it("captures the full build ledger and binds preparation data separately from fixed SQL", () => {
  const build = firstOwnerBuild(),
    p = create(build),
    entries = structuredClone(build.migrations.migrations);
  build.buildId = "c".repeat(64);
  build.migrations.migrations[0]!.sha256 = "c".repeat(64);
  const body = JSON.parse(
    p.prepareRequest(origin, record, firstOwnerIntent(), credential).body,
  ) as { query: string; parameters: string[]; read_only: boolean };
  expect(body.query).toBe(provisioningFirstOwnerApply);
  expect(body.parameters[0]).toBe(provisioningFirstOwnerPrepare);
  expect(body.read_only).toBe(false);
  expect(body.parameters[0]).not.toContain(firstOwnerIntent().email);
  expect(JSON.parse(body.parameters[1]!)).toEqual({
    origin,
    ledger: entries.map((entry, index) => ({
      id: entry.id,
      ordinal: index + 1,
      scope: entry.scope,
      checksum: entry.sha256,
    })),
    intent: firstOwnerIntent(),
  });
  expect(p.requireOriginal(origin, record, firstOwnerIntent())).toEqual(
    firstOwnerIntent(),
  );
});
it("accepts only the intended complete reservation and refuses conflict or malformed acknowledgments", () => {
  const p = create(firstOwnerBuild()),
    saved = firstOwnerRecord();
  expect(
    p.prepareResult(origin, record, firstOwnerIntent(), [{ owner: saved }]),
  ).toEqual(saved);
  expect(() =>
    p.prepareResult(origin, record, firstOwnerIntent(), [{ owner: null }]),
  ).toThrow("recovery_required");
  for (const input of [
    null,
    [],
    [{}],
    [{ owner: {} }],
    [{ owner: saved, diagnostic: "private" }],
  ])
    expect(() =>
      p.prepareResult(origin, record, firstOwnerIntent(), input),
    ).toThrow("capability_unavailable");
  expect(() =>
    p.prepareResult(
      origin,
      record,
      { ...firstOwnerIntent(), email: "different@example.invalid" },
      [{ owner: saved }],
    ),
  ).toThrow("duplicate_request_mismatch");
});
it("claims only one exact undispatched reservation and carries both prior and next records as values", () => {
  const p = create(firstOwnerBuild()),
    saved = firstOwnerRecord(),
    body = JSON.parse(
      p.claimRequest(origin, record, saved, credential).body,
    ) as { query: string; parameters: string[]; read_only: boolean };
  expect(body.query).toBe(provisioningFirstOwnerApply);
  expect(body.parameters[0]).toBe(provisioningFirstOwnerClaim);
  expect(body.read_only).toBe(false);
  expect(JSON.parse(body.parameters[1]!)).toMatchObject({
    origin,
    previous: saved,
    next: dispatch(saved),
  });
  expect(() =>
    p.claimRequest(origin, record, dispatch(saved), credential),
  ).toThrow("duplicate_request_mismatch");
});
it("a claim permits only an exact committed dispatched result; null grants nothing", () => {
  const p = create(firstOwnerBuild()),
    saved = firstOwnerRecord();
  expect(p.claimResult(saved, [{ owner: dispatch(saved) }])).toEqual(
    dispatch(saved),
  );
  expect(p.claimResult(saved, [{ owner: null }])).toBeNull();
  for (const changed of [
    saved,
    { ...dispatch(saved), userId: "00000000-0000-4000-8000-000000000009" },
  ])
    expect(() => p.claimResult(saved, [{ owner: changed }])).toThrow(
      "duplicate_request_mismatch",
    );
});
it("refuses changed build, unclaimed origin or invalid credential before descriptors can escape", () => {
  const p = create({ ...firstOwnerBuild(), buildId: "c".repeat(64) });
  expect(() => p.catalogRequest(origin, record, credential)).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    create(firstOwnerBuild()).prepareRequest(
      { ...origin, intent: null, project: null },
      record,
      firstOwnerIntent(),
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    create(firstOwnerBuild()).readRequest(origin, record, {
      managementToken: "invalid",
    }),
  ).toThrow("invalid_input");
});
it("binds finalization to the same dispatched identity and captured build ledger", () => {
  const p = create(firstOwnerBuild()),
    previous = dispatch(firstOwnerRecord()),
    request = p.finalizeRequest(origin, record, previous, credential),
    body = JSON.parse(request.body);
  expect(body.query).toBe(provisioningFirstOwnerApply);
  expect(body.read_only).toBe(false);
  expect(body.parameters[0]).toBe(provisioningFirstOwnerFinalize);
  expect(JSON.parse(body.parameters[1])).toMatchObject({
    origin,
    previous,
    ledger: [
      {
        id: "0001_probe",
        ordinal: 1,
        scope: "shared",
        checksum:
          "99d744849abafa0a12ad87bdafe6426a38d3189d0175605e175b7f09950228b4",
      },
      {
        id: "0002_probe",
        ordinal: 2,
        scope: "hosted",
        checksum:
          "9f7a850bc403423b94134eadbb86e515bda0a5d61bf14d112d3f327f9624b7fa",
      },
    ],
  });
  expect(() =>
    p.finalizeRequest(origin, record, firstOwnerRecord(), credential),
  ).toThrow("invalid_input");
  expect(() =>
    p.finalizeRequest(
      origin,
      record,
      {
        ...previous,
        intent: {
          ...previous.intent,
          originId: "00000000-0000-4000-8000-000000000099",
        },
      },
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
});
it("requires a committed completion receipt without replacing immutable or prior completed history", () => {
  const p = create(firstOwnerBuild()),
    previous = dispatch(firstOwnerRecord()),
    complete = { ...previous, provisionedAt: "2026-11-17T12:00:02.000Z" };
  expect(p.finalizeResult(previous, [{ owner: complete }])).toEqual(complete);
  expect(() => p.finalizeResult(previous, [{ owner: null }])).toThrow(
    "recovery_required",
  );
  expect(() => p.finalizeResult(complete, [{ owner: previous }])).toThrow(
    "capability_unavailable",
  );
  expect(() =>
    p.finalizeResult(previous, [
      {
        owner: { ...complete, userId: "00000000-0000-4000-8000-000000000099" },
      },
    ]),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.finalizeResult(complete, [
      { owner: { ...complete, provisionedAt: "2026-11-17T12:00:03.000Z" } },
    ]),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.finalizeResult(previous, [
      { owner: { ...complete, password: "private" } },
    ]),
  ).toThrow("capability_unavailable");
});
it("reads only an exact retired request under the original and current instance", () => {
  const p = create(firstOwnerBuild()),
    owner = dispatch(firstOwnerRecord()),
    catalog = p.historyCatalogRequest(origin, record, credential),
    request = p.historyRequest(
      origin,
      record,
      owner.intent.requestId,
      credential,
    );
  expect(JSON.parse(catalog.body)).toMatchObject({
    query: provisioningFirstOwnerHistoryCatalog,
    parameters: [],
    read_only: true,
  });
  expect(JSON.parse(request.body)).toMatchObject({
    query: provisioningFirstOwnerHistoryRead,
    parameters: [
      origin.originId,
      origin.createdAt,
      JSON.stringify(record.intent),
      JSON.stringify(record.project),
      owner.intent.requestId,
    ],
    read_only: true,
  });
  expect(
    p.historyResult(origin, record, owner.intent.requestId, [
      {
        retired: firstOwnerRetiredRecord(),
        empty: false,
        instance_id: instanceId,
      },
    ]),
  ).toEqual(firstOwnerRetiredRecord());
  expect(() => p.historyRequest(origin, record, "bad", credential)).toThrow(
    "invalid_input",
  );
  expect(() => p.historyResult(origin, record, "bad", [])).toThrow(
    "invalid_input",
  );
});
it("distinguishes absent retirement from corrupt null, changed original and malformed history rows", () => {
  const p = create(firstOwnerBuild()),
    id = firstOwnerIntent().requestId;
  expect(
    p.historyResult(origin, record, id, [
      { retired: null, empty: true, instance_id: instanceId },
    ]),
  ).toBeNull();
  expect(() => p.historyResult(origin, record, id, [])).toThrow(
    "duplicate_request_mismatch",
  );
  for (const input of [
    null,
    [{}],
    [{ retired: null, empty: false, instance_id: instanceId }],
    [
      {
        retired: firstOwnerRetiredRecord(),
        empty: true,
        instance_id: instanceId,
      },
    ],
    [
      {
        retired: { private: "invalid" },
        empty: false,
        instance_id: instanceId,
      },
    ],
  ])
    expect(() => p.historyResult(origin, record, id, input)).toThrow(
      "capability_unavailable",
    );
});
it("refuses foreign retirement request and live instance bindings", () => {
  const p = create(firstOwnerBuild()),
    id = firstOwnerIntent().requestId,
    row = {
      retired: firstOwnerRetiredRecord(),
      empty: false,
      instance_id: instanceId,
    };
  expect(() =>
    p.historyResult(origin, record, "00000000-0000-4000-8000-000000000099", [
      row,
    ]),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.historyResult(origin, record, id, [
      { ...row, instance_id: "00000000-0000-4000-8000-000000000099" },
    ]),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.historyResult(
      { ...origin, originId: "00000000-0000-4000-8000-000000000099" },
      record,
      id,
      [row],
    ),
  ).toThrow("duplicate_request_mismatch");
});
it("binds explicit replacement to fixed SQL and only a different original-bound intent", () => {
  const p = create(firstOwnerBuild()),
    previous = dispatch(firstOwnerRecord()),
    intent = firstOwnerReplacementIntent(),
    request = p.replacementRequest(
      origin,
      record,
      previous,
      intent,
      credential,
    ),
    body = JSON.parse(request.body);
  expect(body.query).toBe(provisioningFirstOwnerReplacementApply);
  expect(body.read_only).toBe(false);
  expect(body.parameters[0]).toBe(provisioningFirstOwnerReplace);
  expect(JSON.parse(body.parameters[1])).toMatchObject({
    origin,
    previous,
    intent,
  });
  expect(() =>
    p.replacementRequest(origin, record, previous, previous.intent, credential),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.replacementRequest(
      origin,
      record,
      { ...previous, provisionedAt: "2026-11-17T12:00:02.000Z" },
      intent,
      credential,
    ),
  ).toThrow("recovery_required");
});
it("requires strict committed archive and different-ID replacement evidence", () => {
  const p = create(firstOwnerBuild()),
    previous = dispatch(firstOwnerRecord()),
    intent = firstOwnerReplacementIntent(),
    value = {
      retired: firstOwnerRetiredRecord(),
      current: firstOwnerReplacementRecord(),
    };
  expect(
    p.replacementResult(previous, intent, [{ replacement: value }]),
  ).toEqual(value);
  expect(() =>
    p.replacementResult(previous, intent, [{ replacement: null }]),
  ).toThrow("recovery_required");
  for (const response of [
    null,
    [],
    [{}],
    [{ replacement: { ...value, private: "unexpected" } }],
    [{ replacement: { ...value, retired: null } }],
    [{ replacement: { ...value, current: { private: "invalid" } } }],
  ])
    expect(() => p.replacementResult(previous, intent, response)).toThrow(
      "capability_unavailable",
    );
  expect(() =>
    p.replacementResult(previous, intent, [
      {
        replacement: {
          ...value,
          current: { ...value.current, userId: previous.userId },
        },
      },
    ]),
  ).toThrow("duplicate_request_mismatch");
});
it("binds bounded history pages to the original and a validated continuation cursor", () => {
  const p = create(firstOwnerBuild()),
    cursor = {
      retiredAt: firstOwnerRetiredRecord().retiredAt,
      requestId: firstOwnerIntent().requestId,
    };
  for (const selected of [null, cursor]) {
    const body = JSON.parse(
      p.historyPageRequest(origin, record, selected, credential).body,
    );
    expect(body.query).toBe(provisioningFirstOwnerHistoryList);
    expect(body.read_only).toBe(true);
    expect(body.parameters).toEqual([
      origin.originId,
      origin.createdAt,
      JSON.stringify(record.intent),
      JSON.stringify(record.project),
      JSON.stringify(selected),
    ]);
    expect(body.query).toContain("LIMIT 31");
  }
  expect(() => p.historyPageRequest(origin, record, {}, credential)).toThrow(
    "invalid_input",
  );
  expect(() => p.historyPageResult(origin, record, {}, [])).toThrow(
    "invalid_input",
  );
});
it("validates every archive envelope against its table key, original and live instance", () => {
  const p = create(firstOwnerBuild()),
    retired = firstOwnerRetiredRecord(),
    row = { requestId: retired.owner.intent.requestId, retired },
    body = [{ instance_id: instanceId, entries: [row] }];
  expect(p.historyPageResult(origin, record, null, body)).toEqual({
    entries: [retired],
    nextCursor: null,
  });
  expect(
    p.historyPageResult(origin, record, null, [
      { instance_id: instanceId, entries: [] },
    ]),
  ).toEqual({ entries: [], nextCursor: null });
  expect(() =>
    p.historyPageResult(origin, record, null, [
      { instance_id: "00000000-0000-4000-8000-000000000099", entries: [row] },
    ]),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.historyPageResult(origin, record, null, [
      {
        instance_id: instanceId,
        entries: [
          { ...row, requestId: "00000000-0000-4000-8000-000000000099" },
        ],
      },
    ]),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.historyPageResult(
      { ...origin, originId: "00000000-0000-4000-8000-000000000099" },
      record,
      null,
      body,
    ),
  ).toThrow("duplicate_request_mismatch");
});
it("history page responses cannot hide changed originals, malformed rows or cursor violations", () => {
  const p = create(firstOwnerBuild()),
    retired = firstOwnerRetiredRecord(),
    row = { requestId: retired.owner.intent.requestId, retired };
  expect(() => p.historyPageResult(origin, record, null, [])).toThrow(
    "duplicate_request_mismatch",
  );
  for (const input of [
    null,
    [{}],
    [{ instance_id: instanceId, entries: null }],
    [{ instance_id: instanceId, entries: [{ ...row, private: "bad" }] }],
    [{ instance_id: instanceId, entries: [{ ...row, retired: null }] }],
    [
      {
        instance_id: instanceId,
        entries: Array.from({ length: 32 }, () => row),
      },
    ],
  ])
    expect(() => p.historyPageResult(origin, record, null, input)).toThrow(
      "capability_unavailable",
    );
  expect(() =>
    p.historyPageResult(
      origin,
      record,
      { retiredAt: retired.retiredAt, requestId: row.requestId },
      [{ instance_id: instanceId, entries: [row] }],
    ),
  ).toThrow("capability_unavailable");
});
it("binds explicit prior completion to fixed guarded SQL, the full ledger and both captured identities", () => {
  const p = create(firstOwnerBuild()),
    previous = firstOwnerReplacementRecord(),
    selected = firstOwnerRetiredRecord(),
    body = JSON.parse(
      p.selectionRequest(origin, record, previous, selected, credential).body,
    );
  expect(body.query).toBe(provisioningFirstOwnerSelectionApply);
  expect(body.read_only).toBe(false);
  expect(body.parameters[0]).toBe(provisioningFirstOwnerSelect);
  const request = JSON.parse(body.parameters[1]);
  expect(request.previous).toEqual(previous);
  expect(request.selected).toEqual(selected);
  expect(request.origin).toEqual(origin);
  expect(request.ledger).toHaveLength(
    firstOwnerBuild().migrations.migrations.length,
  );
  expect(() =>
    p.selectionRequest(
      { ...origin, originId: "00000000-0000-4000-8000-000000000099" },
      record,
      previous,
      selected,
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    p.selectionRequest(
      origin,
      record,
      previous,
      firstOwnerRetiredRecord(firstOwnerRecord()),
      credential,
    ),
  ).toThrow("recovery_required");
});
it("requires an actual completed selection response and exact unchanged selected archive", () => {
  const p = create(firstOwnerBuild()),
    previous = firstOwnerReplacementRecord(),
    selected = firstOwnerRetiredRecord(),
    value = {
      retired: firstOwnerRetiredRecord(previous),
      selected,
      current: { ...selected.owner, provisionedAt: "2026-11-17T12:00:03.000Z" },
    };
  expect(p.selectionResult(previous, selected, [{ selection: value }])).toEqual(
    value,
  );
  for (const input of [
    null,
    [],
    [{}],
    [{ selection: {} }],
    [{ selection: { ...value, retired: null } }],
    [{ selection: { ...value, selected: null } }],
    [{ selection: { ...value, current: null } }],
  ])
    expect(() => p.selectionResult(previous, selected, input)).toThrow(
      "capability_unavailable",
    );
  expect(() =>
    p.selectionResult(previous, selected, [{ selection: null }]),
  ).toThrow("recovery_required");
  expect(() =>
    p.selectionResult(previous, selected, [
      { selection: { ...value, current: selected.owner } },
    ]),
  ).toThrow("recovery_required");
  expect(() =>
    p.selectionResult(previous, selected, [
      {
        selection: {
          ...value,
          selected: { ...selected, retiredAt: "2026-11-17T12:00:04.000Z" },
        },
      },
    ]),
  ).toThrow("duplicate_request_mismatch");
});
