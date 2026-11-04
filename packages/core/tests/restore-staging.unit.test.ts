import { describe, expect, it } from "vitest";
import {
  restoreStageRequestSchema,
  restoreStageResultSchema,
  requireRestoreStageResult,
} from "../src/restore-staging.js";
import { budgetPortableKinds } from "../src/portable-manifest.js";
import { id } from "./fixtures.js";
const stageId = id(1),
  other = id(2),
  hash = "a".repeat(64);
const manifest = {
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(3),
  sourceId: id(4),
  createdAt: "2026-01-02T03:04:05.000Z",
  scope: "budget",
  currencyLocked: false,
  key: {
    keyId: id(5),
    recipient: "age1" + "q".repeat(58),
    identitySha256: hash,
  },
  firstPage: { id: id(6), ciphertextBytes: 200, ciphertextSha256: hash },
  pageCount: 1,
  partCount: 2,
  imageCount: 0,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
  },
};
const begin = { operation: "begin", requestId: id(7), manifest };
const append = {
  operation: "append",
  stageId,
  entity: "budget",
  offset: 0,
  payload: "eA==",
};
const appended = {
  operation: "append",
  stageId,
  entity: "budget",
  nextOffset: 1,
  rows: 0,
  pendingBytes: 1,
};
const status = {
  operation: "status",
  stageId,
  state: "rows-ready",
  sourceId: id(4),
  generationId: id(3),
  scope: "budget",
  expiresAt: "2026-01-02T04:04:05.000Z",
  selectedStageIds: [stageId],
  projectionOffset: 0,
  streams: [{ entity: "budget", nextOffset: 1, rows: 1, pendingBytes: 0 }],
};
const selected = {
  operation: "select",
  stageId,
  selectedStages: 1,
  rows: 2,
  allocated: 1,
};
const projected = {
  operation: "project",
  stageId,
  offset: 0,
  nextOffset: 2,
  processed: 2,
  rows: 2,
  state: "projected",
};
const review = {
  operation: "review",
  stageId,
  state: "reviewed",
  validation: {
    stageId,
    state: "native-validated",
    selectedStages: 1,
    sourceRows: 2,
    trialRows: 2,
    budgets: 1,
  },
  images: { stageId, state: "images-verified", selectedStages: 1, images: 0 },
  preferences: {
    stageId,
    personalStageId: null,
    sha256: hash,
    settingsVersion: "1",
    notificationsVersion: null,
    notificationKindCount: 0,
  },
};
const pairs = [
  [begin, { operation: "begin", stageId, requestId: id(7) }],
  [append, appended],
  [
    { operation: "finish", stageId },
    { operation: "finish", stageId, state: "rows-ready" },
  ],
  [{ operation: "select", stageId, selectedStageIds: [stageId] }, selected],
  [{ operation: "project", stageId, offset: 0 }, projected],
  [{ operation: "review", stageId }, review],
  [{ operation: "status", stageId }, status],
  [
    { operation: "renew", stageId },
    { ...status, operation: "renew" },
  ],
  [
    { operation: "discard", stageId },
    { operation: "discard", stageId, state: "absent", removed: 0 },
  ],
] as const;

describe("portable restore staging contract", () => {
  it("validates and correlates every public operation without mutating input", () => {
    for (const [request, reply] of pairs) {
      const original = JSON.stringify([request, reply]);
      expect(requireRestoreStageResult(request, reply)).toEqual(reply);
      expect(JSON.stringify([request, reply])).toBe(original);
    }
    expect(
      requireRestoreStageResult(
        { operation: "status", stageId },
        { ...status, selectedStageIds: null, streams: [] },
      ),
    ).toMatchObject({ selectedStageIds: null });
    expect(
      requireRestoreStageResult(
        { operation: "project", stageId, offset: 0 },
        { ...projected, rows: 3, state: "projecting" },
      ),
    ).toMatchObject({ state: "projecting" });
  });
  it("validates canonical bounded base64 and exact byte offsets at all padding lengths", () => {
    for (const size of [1, 2, 3, 65536]) {
      const request = { ...append, payload: btoa("x".repeat(size)), offset: 2 };
      expect(
        requireRestoreStageResult(request, {
          ...appended,
          nextOffset: size + 2,
        }),
      ).toMatchObject({ nextOffset: size + 2 });
    }
    for (const payload of [
      "",
      "eA==\n",
      "eB==",
      "eHl=",
      "!!!!",
      "é===",
      "x",
      btoa("x".repeat(65537)),
      "A".repeat(87388),
    ])
      expect(
        restoreStageRequestSchema.safeParse({ ...append, payload }).success,
      ).toBe(false);
    expect(
      restoreStageRequestSchema.safeParse({
        ...append,
        offset: Number.MAX_SAFE_INTEGER,
      }).success,
    ).toBe(false);
  });
  it("rejects malformed inputs, authority fields, unknown operations and empty selections", () => {
    for (const request of [
      null,
      {},
      { ...begin, actorId: other },
      { ...begin, passphrase: "Synthetic" },
      { operation: "publish", stageId },
      { operation: "image-verify", stageId },
      { operation: "select", stageId, selectedStageIds: [] },
      { operation: "select", stageId, selectedStageIds: [stageId, stageId] },
      { operation: "select", stageId, selectedStageIds: [other] },
      { operation: "project", stageId, offset: -1 },
      { operation: "discard", stageId, expiredOnly: true },
    ])
      expect(() => requireRestoreStageResult(request, status)).toThrow(
        "invalid_input",
      );
    expect(() => requireRestoreStageResult(begin, {})).toThrow("invalid_input");
  });
  it("refuses mismatched operations, request identifiers and stages", () => {
    expect(() => requireRestoreStageResult(begin, status)).toThrow(
      "invalid_input",
    );
    expect(() =>
      requireRestoreStageResult(begin, {
        operation: "begin",
        stageId,
        requestId: other,
      }),
    ).toThrow("invalid_input");
    expect(() =>
      requireRestoreStageResult(append, { ...appended, stageId: other }),
    ).toThrow("invalid_input");
    expect(() =>
      requireRestoreStageResult(
        { operation: "status", stageId },
        { ...status, selectedStageIds: [other] },
      ),
    ).toThrow("invalid_input");
  });
  it("rejects wrong chunk entity, offset and impossible stream counts", () => {
    for (const patch of [
      { entity: "account" },
      { nextOffset: 2 },
      { rows: 2 },
      { pendingBytes: 2 },
    ])
      expect(() =>
        requireRestoreStageResult(append, { ...appended, ...patch }),
      ).toThrow("invalid_input");
    expect(
      restoreStageResultSchema.safeParse({
        ...status,
        streams: [...status.streams, ...status.streams],
      }).success,
    ).toBe(false);
  });
  it("rejects mismatched selected counts and impossible allocation or projection progress", () => {
    const request = {
      operation: "select",
      stageId,
      selectedStageIds: [stageId],
    };
    for (const patch of [{ selectedStages: 2 }, { allocated: 3 }])
      expect(() =>
        requireRestoreStageResult(request, { ...selected, ...patch }),
      ).toThrow("invalid_input");
    for (const patch of [
      { offset: 1 },
      { nextOffset: 1 },
      { rows: 1 },
      { state: "projecting" },
      { rows: 3 },
      { processed: 65 },
    ])
      expect(() =>
        requireRestoreStageResult(
          { operation: "project", stageId, offset: 0 },
          { ...projected, ...patch },
        ),
      ).toThrow("invalid_input");
  });
  it("keeps native, image and preference review evidence in one stage and selection", () => {
    for (const patch of [
      { validation: { ...review.validation, stageId: other } },
      { images: { ...review.images, stageId: other } },
      { preferences: { ...review.preferences, stageId: other } },
      { images: { ...review.images, selectedStages: 2 } },
      { validation: { ...review.validation, budgets: 2 } },
    ])
      expect(() =>
        requireRestoreStageResult(
          { operation: "review", stageId },
          { ...review, ...patch },
        ),
      ).toThrow("invalid_input");
  });
  it("preserves exact int8 preference versions and refuses out-of-range or lossy versions", () => {
    for (const settingsVersion of [
      null,
      "1",
      "9007199254740992",
      "9223372036854775807",
    ])
      expect(
        requireRestoreStageResult(
          { operation: "review", stageId },
          {
            ...review,
            preferences: { ...review.preferences, settingsVersion },
          },
        ),
      ).toMatchObject({ preferences: { settingsVersion } });
    for (const settingsVersion of [0, "0", "01", "bad", "9223372036854775808"])
      expect(
        restoreStageResultSchema.safeParse({
          ...review,
          preferences: { ...review.preferences, settingsVersion },
        }).success,
      ).toBe(false);
    expect(
      restoreStageResultSchema.safeParse({
        operation: "discard",
        stageId,
        state: "discarding",
        removed: 257,
      }).success,
    ).toBe(false);
  });
});
