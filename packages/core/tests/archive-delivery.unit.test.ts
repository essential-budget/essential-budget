import { describe, expect, it } from "vitest";
import {
  requireArchiveDeliveryWorker,
  archiveDeliveryClientSchema,
  archiveDeliveryPathPrefix,
  archiveDeliveryRegistrationSchema,
  requireArchiveDeliveryRegistration,
  matchesArchiveDeliveryClient,
  archiveDeliveryChunkBytes,
  archiveDeliveryFilename,
  archiveDeliveryAttachmentName,
  archiveDeliveryOfferSchema,
  archiveDeliveryRequestSchema,
  archiveDeliveryReplySchema,
  nextArchiveDeliveryRange,
  requireArchiveDeliveryRequest,
  captureArchiveDeliveryReply,
  archiveDeliveryUrl,
  archiveDeliveryId,
} from "../src/archive-delivery.js";
import { platformError } from "../src/errors.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const offer = { id, bytes: 65539 };
describe("bounded one-use archive delivery protocol", () => {
  it("allows only fixed protected ZIP profiles while preserving legacy backup offers", () => {
    expect(archiveDeliveryAttachmentName(offer)).toBe(
      "essential-budget-backup.zip",
    );
    expect(archiveDeliveryAttachmentName({ ...offer, kind: "backup" })).toBe(
      "essential-budget-backup.zip",
    );
    const report = { ...offer, kind: "report" };
    expect(archiveDeliveryAttachmentName(report)).toBe(
      "essential-budget-report.zip",
    );
    expect(archiveDeliveryOfferSchema.parse(report)).toEqual(report);
    expect(
      archiveDeliveryRegistrationSchema.parse({
        ...report,
        operation: "archive-download",
      }),
    ).toEqual({ ...report, operation: "archive-download" });
    for (const patch of [
      { kind: "csv" },
      { kind: "../private.zip" },
      { kind: null },
      { filename: "private.csv" },
      { mediaType: "text/html" },
      { kind: "report", filename: "private.zip\r\nContent-Type: text/html" },
    ])
      expect(() =>
        archiveDeliveryAttachmentName({ ...offer, ...patch }),
      ).toThrow();
    expect(nextArchiveDeliveryRange(report, 65536)).toEqual({
      offset: 65536,
      length: 3,
    });
    expect(
      requireArchiveDeliveryRequest(
        { id, operation: "complete" },
        report,
        65539,
      ).operation,
    ).toBe("complete");
  });
  it("plans only safe contiguous bounded reads and exact completion", () => {
    expect(archiveDeliveryChunkBytes).toBe(65536);
    expect(archiveDeliveryFilename).toBe("essential-budget-backup.zip");
    expect(nextArchiveDeliveryRange(offer, 0)).toEqual({
      offset: 0,
      length: 65536,
    });
    expect(nextArchiveDeliveryRange(offer, 65536)).toEqual({
      offset: 65536,
      length: 3,
    });
    expect(nextArchiveDeliveryRange(offer, 65539)).toBeNull();
    expect(
      nextArchiveDeliveryRange(
        { id, bytes: Number.MAX_SAFE_INTEGER },
        Number.MAX_SAFE_INTEGER - 1,
      ),
    ).toEqual({ offset: Number.MAX_SAFE_INTEGER - 1, length: 1 });
    for (const offset of [
      -1,
      0.5,
      Infinity,
      Number.MAX_SAFE_INTEGER + 1,
      65540,
    ])
      expect(() => nextArchiveDeliveryRange(offer, offset)).toThrow();
    for (const value of [
      null,
      { id, bytes: 0 },
      { ...offer, path: "private" },
      { ...offer, id: "foreign" },
      { id, bytes: Number.MAX_SAFE_INTEGER + 1 },
    ])
      expect(archiveDeliveryOfferSchema.safeParse(value).success).toBe(false);
  });
  it("binds requests to the offer, next offset and actual end", () => {
    const read = { id, operation: "read", offset: 0 };
    expect(requireArchiveDeliveryRequest(read, offer, 0)).toEqual(read);
    expect(
      requireArchiveDeliveryRequest(
        { id, operation: "complete" },
        offer,
        offer.bytes,
      ).operation,
    ).toBe("complete");
    for (const offset of [0, offer.bytes])
      expect(
        requireArchiveDeliveryRequest(
          { id, operation: "cancel" },
          offer,
          offset,
        ).operation,
      ).toBe("cancel");
    for (const value of [
      { ...read, id: other },
      { ...read, offset: 1 },
      { ...read, length: 1 },
      { id, operation: "complete" },
      { id, operation: "read" },
      { id, operation: "erase" },
    ])
      expect(() => requireArchiveDeliveryRequest(value, offer, 0)).toThrow();
    expect(() =>
      requireArchiveDeliveryRequest(
        { ...read, offset: offer.bytes },
        offer,
        offer.bytes,
      ),
    ).toThrow();
    expect(
      archiveDeliveryRequestSchema.safeParse({
        id,
        operation: "cancel",
        offset: 0,
      }).success,
    ).toBe(false);
  });
  it("captures a private exact-range chunk and preserves only strict correlated errors", () => {
    const view = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
    const chunk = { id, state: "chunk", offset: 65536, bytes: view };
    const result = captureArchiveDeliveryReply(chunk, offer, 65536);
    expect(result.state).toBe("chunk");
    if (result.state !== "chunk") throw new Error("Expected chunk");
    view.fill(0);
    expect(result.bytes).toEqual(new Uint8Array([1, 2, 3]));
    const failed = {
      id,
      state: "failed",
      error: platformError("recovery_storage"),
    };
    expect(captureArchiveDeliveryReply(failed, offer, 0)).toEqual(failed);
    for (const value of [
      { ...chunk, id: other },
      { ...chunk, offset: 0 },
      { ...chunk, bytes: new Uint8Array(2) },
      { ...chunk, bytes: new Uint8Array(65537) },
      { ...chunk, bytes: new Uint8Array() },
      { ...chunk, bytes: new Uint8Array(new SharedArrayBuffer(3)) },
      { ...chunk, bytes: [1, 2, 3] },
      { ...failed, id: other },
      { ...failed, error: { ...failed.error, private: "details" } },
    ])
      expect(() => captureArchiveDeliveryReply(value, offer, 65536)).toThrow();
    expect(() =>
      captureArchiveDeliveryReply(failed, offer, offer.bytes),
    ).toThrow();
    expect(
      archiveDeliveryReplySchema.safeParse({ ...failed, secret: "forbidden" })
        .success,
    ).toBe(false);
  });
  it("creates exact scoped routes for secure origins and loopback development", () => {
    for (const scope of [
      "https://example.test/",
      "https://example.test/budget/",
      "http://localhost:8080/",
      "http://127.0.0.1:8080/",
      "http://[::1]:8080/",
    ]) {
      const url = archiveDeliveryUrl(scope, id);
      expect(url).toBe(scope + "__eb_archive__/" + id);
      expect(archiveDeliveryId(scope, url)).toBe(id);
    }
    for (const scope of [
      "invalid",
      "https://example.test",
      "https://user@example.test/",
      "https://:secret@example.test/",
      "https://example.test/?q=1",
      "https://example.test/#x",
      "https://example.test/app",
      "http://example.test/",
      "file:///",
      " https://example.test/",
      "https://example.test/a/../",
    ])
      expect(() => archiveDeliveryUrl(scope, id)).toThrow();
    expect(() =>
      archiveDeliveryUrl("https://example.test/", "../foreign"),
    ).toThrow();
    expect(() => archiveDeliveryId("bad", "bad")).toThrow();
  });
  it("refuses unrelated, malformed, noncanonical and cross-origin routes", () => {
    const scope = "https://example.test/budget/",
      url = archiveDeliveryUrl(scope, id);
    for (const input of [
      "invalid",
      url.replace("example.test", "other.test"),
      url.replace("https:", "http:"),
      url.replace("https://", "https://user@"),
      url.replace("https://", "https://:secret@"),
      url + "?secret=x",
      url + "#x",
      url + "/other",
      url.replace(id, "foreign"),
      url.replace("/budget/", "/"),
      " " + url,
      url.replace(id, "%30" + id.slice(1)),
    ])
      expect(archiveDeliveryId(scope, input)).toBeNull();
  });
  it("binds registration acknowledgments and window clients to the worker scope", () => {
    const scope = "https://example.test/budget/";
    expect(archiveDeliveryPathPrefix(scope)).toBe("/budget/__eb_archive__/");
    expect(
      archiveDeliveryClientSchema.parse({
        id: "opaque-client",
        url: scope,
        type: "window",
        frameType: "top-level",
      }),
    ).toEqual({ id: "opaque-client", url: scope, type: "window" });
    expect(
      archiveDeliveryClientSchema.safeParse({
        id: "",
        url: scope,
        type: "worker",
      }).success,
    ).toBe(false);
    const ready = {
      id,
      state: "registered",
      url: archiveDeliveryUrl(scope, id),
    };
    expect(
      archiveDeliveryRegistrationSchema.parse({
        ...offer,
        operation: "archive-download",
      }),
    ).toEqual({ ...offer, operation: "archive-download" });
    expect(requireArchiveDeliveryRegistration(ready, offer, scope)).toEqual(
      ready,
    );
    const failed = { id, state: "failed", error: platformError("retry_later") };
    expect(requireArchiveDeliveryRegistration(failed, offer, scope)).toEqual(
      failed,
    );
    for (const reply of [
      { ...ready, id: other },
      { ...ready, url: archiveDeliveryUrl(scope, other) },
      { ...failed, id: other },
      { ...ready, private: "forbidden" },
    ])
      expect(() =>
        requireArchiveDeliveryRegistration(reply, offer, scope),
      ).toThrow();
    for (const url of [scope, scope + "home?budget=1#view"])
      expect(matchesArchiveDeliveryClient(scope, url)).toBe(true);
    for (const url of [
      "invalid",
      " " + scope,
      scope.replace("example.test", "other.test"),
      scope.replace("https://", "https://user@"),
      scope.replace("https://", "https://:secret@"),
      "https://example.test/other/",
    ])
      expect(matchesArchiveDeliveryClient(scope, url)).toBe(false);
  });
});

it("binds download registration to the activated app worker and exact base", () => {
  const base = "https://example.test/budget/";
  const worker = { scope: base, scriptURL: base + "sw.js", state: "activated" };
  expect(requireArchiveDeliveryWorker(base, worker)).toBeUndefined();
  for (const value of [
    { ...worker, scope: "https://example.test/" },
    { ...worker, scriptURL: base + "other.js" },
    { ...worker, scriptURL: base + "sw.js?token=private" },
    { ...worker, state: "installing" },
    { ...worker, state: "redundant" },
    { ...worker, secret: "forbidden" },
  ])
    expect(() => requireArchiveDeliveryWorker(base, value)).toThrow();
  expect(() =>
    requireArchiveDeliveryWorker("http://example.test/", worker),
  ).toThrow();
});
