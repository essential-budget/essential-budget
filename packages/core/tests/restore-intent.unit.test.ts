import { expect, it } from "vitest";
import {
  createRestoreIntent,
  restoreIntentSchema,
  restoreJournalRecordSchema,
  requireRestoreIntentResult,
  requireRestoreAdmission,
} from "../src/restore-intent.js";
import {
  restoreIntentFixture,
  restoreIntentId as id,
} from "./restore-intent-fixture.js";

it("binds prepared, absent and submitted admission resolutions to the complete request identity", () => {
  const f = restoreIntentFixture(),
    target = { requestId: f.request.requestId, stageId: f.request.stageId };
  for (const value of [
    { ...target, state: "prepared" },
    { ...target, state: "absent" },
    { ...target, state: "submitted", receipt: f.receipt },
  ])
    expect(requireRestoreAdmission(f.request, value)).toEqual(value);
  for (const value of [
    null,
    { ...target, state: "absent", receipt: f.receipt },
    { ...target, state: "prepared", requestId: id(9) },
    { ...target, state: "absent", stageId: id(9) },
    {
      ...target,
      state: "submitted",
      receipt: { ...f.receipt, requestId: id(9) },
    },
  ])
    expect(() => requireRestoreAdmission(f.request, value)).toThrow();
  expect(() =>
    requireRestoreAdmission({}, { ...target, state: "absent" }),
  ).toThrow();
});

it("retains only the exact reviewed submission needed for durable reconciliation", () => {
  const f = restoreIntentFixture();
  expect(createRestoreIntent(f.submission)).toEqual(f.intent);
  expect(
    restoreJournalRecordSchema.parse({ intent: f.intent, receipt: null }),
  ).toEqual({ intent: f.intent, receipt: null });
  expect(restoreJournalRecordSchema.parse(f.record)).toEqual(f.record);
  expect(
    restoreJournalRecordSchema.safeParse({
      ...f.record,
      receipt: { ...f.receipt, requestId: id(9) },
    }).success,
  ).toBe(false);
  for (const field of ["passphrase", "files", "rows", "key", "identity"])
    expect(
      restoreIntentSchema.safeParse({
        ...f.intent,
        [field]: "synthetic excluded value",
      }).success,
    ).toBe(false);
});
it("refuses ambiguous stages and impossible or substituted review summaries", () => {
  const f = restoreIntentFixture();
  for (const summary of [
    { ...f.summary, stageIds: [] },
    { ...f.summary, stageIds: [id(2), id(2)] },
    { ...f.summary, stageIds: [id(3), id(2)] },
    { ...f.summary, personalStageId: id(9) },
    { ...f.summary, budgets: 2 },
    { ...f.summary, sourceRows: Number.MAX_SAFE_INTEGER + 1 },
  ])
    expect(() => createRestoreIntent({ ...f.submission, summary })).toThrow();
});
it("permits budget-only keep choices and refuses personal adoption without a personal source", () => {
  const f = restoreIntentFixture(),
    value = {
      request: {
        ...f.request,
        preferences: {
          ...f.request.preferences,
          notifications: "keep-current",
        },
      },
      summary: { ...f.summary, stageIds: [id(2)], personalStageId: null },
      devicePreferences: null,
    };
  const intent = createRestoreIntent(value);
  expect(intent.expected).toMatchObject({
    stages: 1,
    budgets: 1,
    personal: false,
  });
  for (const changed of [
    { ...value, devicePreferences: f.devicePreferences },
    {
      ...value,
      request: {
        ...value.request,
        preferences: { ...value.request.preferences, settings: "use-backup" },
      },
    },
    { ...value, request: f.request },
  ])
    expect(() => createRestoreIntent(changed)).toThrow();
});
it("distinguishes queued admission from exactly correlated durable publication", () => {
  const f = restoreIntentFixture();
  expect(requireRestoreIntentResult(f.record, f.pending, f.userId)).toEqual(
    f.pending,
  );
  expect(requireRestoreIntentResult(f.record, f.complete, f.userId)).toEqual(
    f.complete,
  );
  expect(() =>
    requireRestoreIntentResult(
      { intent: f.intent, receipt: null },
      f.pending,
      f.userId,
    ),
  ).toThrow();
  for (const pending of [
    { ...f.pending, requestId: id(9) },
    { ...f.pending, stageId: id(9) },
    { ...f.pending, job: { ...f.pending.job, id: id(9) } },
    {
      ...f.pending,
      job: { ...f.pending.job, scope: { kind: "personal", id: id(9) } },
    },
  ])
    expect(() =>
      requireRestoreIntentResult(f.record, pending, f.userId),
    ).toThrow();
});
it("rejects publication with changed counts or preference decisions", () => {
  const f = restoreIntentFixture(),
    p = f.complete.publication;
  for (const publication of [
    { ...p, selectedStages: 1 },
    { ...p, sourceRows: 8 },
    { ...p, budgets: [] },
    { ...p, images: 0 },
    { ...p, preferences: { ...p.preferences, settings: "use-backup" } },
    { ...p, preferences: { ...p.preferences, notifications: "keep-current" } },
  ])
    expect(() =>
      requireRestoreIntentResult(
        f.record,
        { ...f.complete, publication },
        f.userId,
      ),
    ).toThrow();
});
