import { describe, expect, it } from "vitest";
import {
  restoreSelectionSummary,
  requireRestoreSelectionReview,
  restoreSelectionCommit,
  requireRestoreSelectionCommitReceipt,
  requireRestoreSelectionDevice,
  restoreSelectionSubmission,
} from "../src/restore-selection.js";
import {
  budgetPortableKinds,
  personalPortableKinds,
} from "../src/portable-manifest.js";
import { id } from "./fixtures.js";

const root = {
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(1),
  sourceId: id(2),
  createdAt: "2026-11-04T00:00:00.000Z",
  key: {
    keyId: id(3),
    recipient: "age1" + "q".repeat(58),
    identitySha256: "a".repeat(64),
  },
  firstPage: {
    id: id(4),
    ciphertextBytes: 200,
    ciphertextSha256: "b".repeat(64),
  },
  pageCount: 1,
};
const budget = {
  ...root,
  scope: "budget",
  currencyLocked: false,
  partCount: 4,
  imageCount: 1,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
    "file-object": 1,
  },
};
const personal = {
  ...root,
  generationId: id(5),
  scope: "personal-assets",
  partCount: 1,
  imageCount: 0,
  contents: {
    ...Object.fromEntries(personalPortableKinds.map((kind) => [kind, 0])),
    "user-settings": 1,
  },
};
const selected = [
  { stageId: id(10), manifest: budget },
  { stageId: id(11), manifest: personal },
];
const review = {
  operation: "review",
  stageId: id(10),
  state: "reviewed",
  validation: {
    stageId: id(10),
    state: "native-validated",
    selectedStages: 2,
    sourceRows: 4,
    trialRows: 8,
    budgets: 1,
  },
  images: {
    stageId: id(10),
    state: "images-verified",
    selectedStages: 2,
    images: 1,
  },
  preferences: {
    stageId: id(10),
    personalStageId: id(11),
    sha256: "c".repeat(64),
    settingsVersion: null,
    notificationsVersion: null,
    notificationKindCount: 0,
  },
};
const keep = { settings: "keep-current", notifications: "keep-current" };
const budgetReview = {
  ...review,
  validation: { ...review.validation, selectedStages: 1, sourceRows: 3 },
  images: { ...review.images, selectedStages: 1 },
  preferences: { ...review.preferences, personalStageId: null },
};

describe("authenticated restore selection", () => {
  it("preserves order, source namespaces and safe totals without mutating input", () => {
    const before = structuredClone(selected);
    expect(restoreSelectionSummary(selected)).toEqual({
      stageIds: [id(10), id(11)],
      sourceRows: 4,
      images: 1,
      budgets: 1,
      personalStageId: id(11),
    });
    expect(
      restoreSelectionSummary([selected[1], selected[0]]).stageIds,
    ).toEqual([id(11), id(10)]);
    expect(restoreSelectionSummary([selected[1]])).toEqual({
      stageIds: [id(11)],
      sourceRows: 1,
      images: 0,
      budgets: 0,
      personalStageId: id(11),
    });
    expect(selected).toEqual(before);
  });
  it("refuses duplicate stages, duplicate source generations and multiple personal origins", () => {
    for (const other of [
      selected[0],
      { stageId: id(12), manifest: { ...budget, generationId: id(99) } },
    ])
      expect(() => restoreSelectionSummary([selected[0], other])).toThrow(
        "recovery_invalid",
      );
    expect(() =>
      restoreSelectionSummary([
        selected[1],
        { stageId: id(12), manifest: { ...personal, sourceId: id(99) } },
      ]),
    ).toThrow("recovery_invalid");
    for (const value of [
      [],
      {},
      [{ ...selected[0], unexpected: true }],
      [{ stageId: id(10), manifest: {} }],
    ])
      expect(() => restoreSelectionSummary(value)).toThrow();
  });
  it("refuses a group total that overflows despite valid individual manifests", () => {
    const huge = {
      ...budget,
      imageCount: 0,
      partCount: 3,
      contents: {
        ...budget.contents,
        "file-object": 0,
        account: Number.MAX_SAFE_INTEGER - 2,
      },
    };
    expect(
      restoreSelectionSummary([{ stageId: id(10), manifest: huge }]).sourceRows,
    ).toBe(Number.MAX_SAFE_INTEGER);
    expect(() =>
      restoreSelectionSummary([
        { stageId: id(10), manifest: huge },
        selected[1],
      ]),
    ).toThrow();
  });
  it("binds the whole review while allowing native trial rows to include generated records", () => {
    const result = requireRestoreSelectionReview(selected, review);
    expect(result.review).toEqual(review);
    expect(result.summary.sourceRows).toBe(4);
    expect(result.review.validation.trialRows).toBe(8);
    for (const change of [
      { operation: "finish", stageId: id(10), state: "rows-ready" },
      { ...review, stageId: id(98) },
      ...[{ selectedStages: 1 }, { sourceRows: 5 }, { budgets: 0 }].map(
        (patch) => ({
          ...review,
          validation: { ...review.validation, ...patch },
        }),
      ),
      { ...review, images: { ...review.images, images: 0 } },
      {
        ...review,
        preferences: { ...review.preferences, personalStageId: null },
      },
      { ...review, validation: { ...review.validation, stageId: id(98) } },
      { ...review, images: { ...review.images, selectedStages: 3 } },
    ])
      expect(() => requireRestoreSelectionReview(selected, change)).toThrow();
  });
  it("requires explicit choices and carries the reviewed destination fingerprint into submission", () => {
    for (const settings of ["keep-current", "use-backup"])
      for (const notifications of ["keep-current", "use-backup"])
        expect(
          restoreSelectionCommit(selected, review, id(20), {
            settings,
            notifications,
          }),
        ).toEqual({
          requestId: id(20),
          stageId: id(10),
          preferences: {
            settings,
            notifications,
            expectedSha256: "c".repeat(64),
          },
        });
    for (const choices of [
      null,
      {},
      { ...keep, expectedSha256: "d".repeat(64) },
      { settings: "merge", notifications: "keep-current" },
    ])
      expect(() =>
        restoreSelectionCommit(selected, review, id(20), choices),
      ).toThrow();
    expect(
      restoreSelectionCommit([selected[0]], budgetReview, id(20), keep)
        .preferences,
    ).toMatchObject(keep);
    for (const choices of [
      { settings: "use-backup", notifications: "keep-current" },
      { settings: "keep-current", notifications: "use-backup" },
    ])
      expect(() =>
        restoreSelectionCommit([selected[0]], budgetReview, id(20), choices),
      ).toThrow("recovery_invalid");
  });
  it("accepts only the receipt for the exact durable submission", () => {
    const request = restoreSelectionCommit(selected, review, id(20), keep),
      receipt = { requestId: id(20), jobId: id(21) };
    expect(requireRestoreSelectionCommitReceipt(request, receipt)).toEqual(
      receipt,
    );
    expect(() =>
      requireRestoreSelectionCommitReceipt(request, {
        ...receipt,
        requestId: id(22),
      }),
    ).toThrow("recovery_invalid");
    expect(() =>
      requireRestoreSelectionCommitReceipt(request, {
        ...receipt,
        success: true,
      }),
    ).toThrow();
    expect(() => requireRestoreSelectionCommitReceipt({}, receipt)).toThrow();
  });
  it("binds device candidates to the group and requires an independent explicit adoption choice", () => {
    const preferences = {
      language: "es",
      formatLocale: "es-MX",
      theme: "dark",
      fontScale: 1.125,
    };
    const device = {
      operation: "device-preferences",
      stageId: id(10),
      personalStageId: id(11),
      preferences,
    };
    expect(requireRestoreSelectionDevice(selected, device)).toEqual(device);
    for (const bad of [
      review,
      { ...device, stageId: id(99) },
      { ...device, personalStageId: id(99) },
    ])
      expect(() => requireRestoreSelectionDevice(selected, bad)).toThrow(
        "recovery_invalid",
      );
    expect(
      restoreSelectionSubmission(selected, review, device, id(20), {
        ...keep,
        device: "use-backup",
      }).devicePreferences,
    ).toEqual(preferences);
    expect(
      restoreSelectionSubmission(selected, review, device, id(20), {
        settings: "use-backup",
        notifications: "use-backup",
        device: "keep-current",
      }).devicePreferences,
    ).toBeNull();
    expect(() =>
      restoreSelectionSubmission(selected, review, device, id(20), keep),
    ).toThrow();
    const empty = { ...device, personalStageId: null, preferences: null };
    expect(
      restoreSelectionSubmission([selected[0]], budgetReview, empty, id(20), {
        ...keep,
        device: "keep-current",
      }).devicePreferences,
    ).toBeNull();
    expect(() =>
      restoreSelectionSubmission([selected[0]], budgetReview, empty, id(20), {
        ...keep,
        device: "use-backup",
      }),
    ).toThrow("recovery_invalid");
  });
});
