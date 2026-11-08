import { describe, expect, it } from "vitest";
import {
  searchResourceSchema,
  searchReindexRequestSchema,
  searchReindexReceiptSchema,
  searchReindexBatchSchema,
  searchReindexResultSchema,
} from "../src/search.js";
const id = "00000000-0000-4000-8000-000000000001";
const request = {
  requestId: id,
  scope: { kind: "personal" },
  resource: "user_themes",
  language: " ES-MX ",
};

describe("private bounded search reindex contracts", () => {
  it("allows only the matching personal or budget resource family", () => {
    for (const resource of searchResourceSchema.options) {
      const personal = ["user_themes", "icon_sets"].includes(resource);
      for (const scope of [
        { kind: "personal" },
        { kind: "budget", budgetId: id },
      ]) {
        const value = { ...request, scope, resource };
        expect(searchReindexRequestSchema.safeParse(value).success).toBe(
          personal === (scope.kind === "personal"),
        );
      }
    }
    expect(searchReindexRequestSchema.parse(request)).toEqual(request);
    for (const language of ["simple", "中文", "x".repeat(64), "😀".repeat(64)])
      expect(
        searchReindexRequestSchema.parse({ ...request, language }).language,
      ).toBe(language);
    for (const patch of [
      { language: "" },
      { language: "x".repeat(65) },
      { language: "😀".repeat(65) },
      { language: "\0" },
      { language: "\ud800" },
      { language: null },
      { resource: "users" },
      { resource: "recipes; SELECT 1" },
      { requestId: "invalid" },
      { actorId: id },
      { scope: { kind: "personal", ownerUserId: id } },
      { scope: { kind: "instance" } },
    ])
      expect(
        searchReindexRequestSchema.safeParse({ ...request, ...patch }).success,
      ).toBe(false);
  });
  it("returns canonical language and a safe positive generation without claim secrets", () => {
    const receipt = {
      requestId: id,
      jobId: id,
      generation: 1,
      resource: "recipes",
      language: "spanish",
    };
    expect(searchReindexReceiptSchema.parse(receipt)).toEqual(receipt);
    for (const patch of [
      { language: "es" },
      { generation: 0 },
      { generation: Number.MAX_SAFE_INTEGER + 1 },
      { claimToken: id },
    ])
      expect(
        searchReindexReceiptSchema.safeParse({ ...receipt, ...patch }).success,
      ).toBe(false);
  });
  it("bounds worker claims and rejects caller-selected progress or identity", () => {
    const claim = { jobId: id, claimToken: id, claimFence: 1, batchSize: 200 };
    expect(searchReindexBatchSchema.parse(claim)).toEqual(claim);
    for (const patch of [
      { batchSize: 0 },
      { batchSize: 201 },
      { batchSize: 1.5 },
      { claimFence: 0 },
      { claimFence: Number.MAX_SAFE_INTEGER + 1 },
      { claimToken: null },
      { afterId: id },
      { actorId: id },
    ])
      expect(
        searchReindexBatchSchema.safeParse({ ...claim, ...patch }).success,
      ).toBe(false);
  });
  it("distinguishes fenced or stopped work from committed bounded progress", () => {
    for (const state of ["lease-lost", "cancelled", "denied", "superseded"])
      expect(searchReindexResultSchema.parse({ state })).toEqual({ state });
    for (const value of [
      { state: "progress", processed: 200, done: 400 },
      { state: "complete", processed: 0, done: 0 },
      { state: "complete", processed: 1, done: 2 },
    ])
      expect(searchReindexResultSchema.parse(value)).toEqual(value);
    for (const value of [
      { state: "lease-lost", done: 0 },
      { state: "progress", processed: 0, done: 0 },
      { state: "progress", processed: 201, done: 201 },
      { state: "complete", processed: 2, done: 1 },
      { state: "complete", processed: 0, done: Number.MAX_SAFE_INTEGER + 1 },
      { state: "queued" },
      { state: "complete", processed: -1, done: 0 },
    ])
      expect(searchReindexResultSchema.safeParse(value).success).toBe(false);
  });
});
