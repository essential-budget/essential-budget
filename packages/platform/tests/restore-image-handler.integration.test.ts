import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  createRestoreImageHandler,
  unavailableRestoreImageHandler,
} from "../src/server/restore-image-handler.js";
import { initializeImageTestValidator } from "./image-validator-fixture.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
const origin = `https://${config.projectReference}.supabase.co`,
  token = "a.b.c";
const work = {
  state: "image-reserved",
  stageId: id(1),
  sourceObjectId: id(2),
  objectId: id(3),
  leaseExpiresAt: "2026-01-02T03:04:05.000Z",
  metadata: {
    mimeType: "image/png",
    byteSize: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    width: 3,
    height: 2,
  },
};
function reply(url: string, body: unknown, status = 200) {
  const response =
    body instanceof Uint8Array
      ? new Response(new Uint8Array(body).buffer, {
          status,
          headers: { "content-type": "image/png" },
        })
      : Response.json(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function request(
  body: Uint8Array = bytes,
  extra: Record<string, string> = {},
  signal?: AbortSignal,
) {
  return new Request(origin + "/functions/v1/eb-restore-image", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "image/png",
      "x-eb-restore-stage": id(1),
      "x-eb-source-object": id(2),
      ...extra,
    },
    body: new Uint8Array(body).buffer,
    ...(signal ? { signal } : {}),
  });
}
function harness() {
  const state: {
    stored: Uint8Array<ArrayBuffer> | null;
    confirmed: boolean;
    attested: boolean;
    lostUpload: boolean;
    deniedPrepare: boolean;
    deniedConfirm: boolean;
    now: number;
    work: unknown;
  } = {
    stored: null,
    confirmed: false,
    attested: false,
    lostUpload: false,
    deniedPrepare: false,
    deniedConfirm: false,
    now: Date.parse("2026-01-02T03:00:00.000Z"),
    work: structuredClone(work),
  };
  const fetch = vi.fn(
    async (url: string, init: RequestInit): Promise<Response> => {
      const headers = new Headers(init.headers);
      expect(init.redirect).toBe("error");
      if (
        url.endsWith("fn_restore_image_prepare") ||
        url.endsWith("fn_restore_image_confirm")
      ) {
        expect(headers.get("apikey")).toBe(config.publishableKey);
        expect(headers.get("authorization")).toBe(`Bearer ${token}`);
        if (url.endsWith("fn_restore_image_prepare"))
          return reply(
            url,
            state.deniedPrepare
              ? { code: "42501", message: "EB_DENIED" }
              : state.confirmed
                ? { ...work, state: "image-verified" }
                : state.work,
            state.deniedPrepare ? 403 : 200,
          );
        if (state.deniedConfirm)
          return reply(url, { code: "42501", message: "EB_DENIED" }, 403);
        expect(state.attested).toBe(true);
        expect(JSON.parse(String(init.body))).toEqual({
          request: {
            stageId: id(1),
            sourceObjectId: id(2),
            leaseExpiresAt: work.leaseExpiresAt,
          },
        });
        state.confirmed = true;
        return reply(url, { ...work, state: "image-verified" });
      }
      expect(headers.get("apikey")).toBe(config.secretKey);
      expect(headers.has("authorization")).toBe(false);
      if (url.endsWith("fn_restore_image_attest")) {
        expect(state.stored).toEqual(bytes);
        expect(JSON.parse(String(init.body))).toEqual({
          request: { objectId: id(3), metadata: work.metadata },
        });
        state.attested = true;
        return reply(url, true);
      }
      if (init.method === "GET")
        return state.stored
          ? reply(url, state.stored)
          : reply(url, { code: "NoSuchKey" }, 404);
      expect(url).toBe(`${origin}/storage/v1/object/eb-images/${id(3)}`);
      expect(headers.get("x-upsert")).toBe("false");
      state.stored = new Uint8Array(init.body as ArrayBuffer).slice();
      if (state.lostUpload) throw new Error("Synthetic lost upload response");
      return reply(url, { Key: `eb-images/${id(3)}` });
    },
  );
  return {
    state,
    fetch,
    handler: createRestoreImageHandler(config, { fetch, now: () => state.now }),
  };
}
beforeAll(initializeImageTestValidator);
afterEach(() => vi.useRealTimers());
describe("bounded restore image endpoint", () => {
  it("authorizes, uploads immutable bytes, decodes readback, attests and confirms in order", async () => {
    const h = harness(),
      response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ...work, state: "image-verified" });
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/rest/v1/rpc/fn_restore_image_prepare`,
      `${origin}/storage/v1/object/authenticated/eb-images/${id(3)}`,
      `${origin}/storage/v1/object/eb-images/${id(3)}`,
      `${origin}/storage/v1/object/authenticated/eb-images/${id(3)}`,
      `${origin}/rest/v1/rpc/fn_restore_image_attest`,
      `${origin}/rest/v1/rpc/fn_restore_image_confirm`,
    ]);
    expect(h.fetch.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(
      true,
    );
  });
  it("does no private IO when user preparation is denied", async () => {
    const h = harness();
    h.state.deniedPrepare = true;
    const response = await h.handler(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "denied" });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("does not report success if the final current-user confirmation is denied", async () => {
    const h = harness();
    h.state.deniedConfirm = true;
    const response = await h.handler(request());
    expect(response.status).toBe(403);
    expect(h.state.attested).toBe(true);
    expect(h.state.confirmed).toBe(false);
  });
  it("recovers an ambiguous upload through actual readback and retries verification idempotently", async () => {
    const h = harness();
    h.state.lostUpload = true;
    expect((await h.handler(request())).status).toBe(200);
    h.fetch.mockClear();
    const retry = await h.handler(request());
    expect(retry.status).toBe(200);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.state.confirmed).toBe(true);
  });
  it("verifies an already stored object without replacing it", async () => {
    const h = harness();
    h.state.stored = bytes.slice();
    expect((await h.handler(request())).status).toBe(200);
    expect(
      h.fetch.mock.calls.some(
        ([url, init]) => url.includes("/storage/") && init.method === "POST",
      ),
    ).toBe(false);
  });
  it("refuses corrupt stored bytes before attestation or confirmation", async () => {
    const h = harness();
    h.state.stored = bytes.slice();
    h.state.stored[0] = 0;
    const response = await h.handler(request());
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "invalid_image" });
    expect(h.state.attested).toBe(false);
    expect(h.state.confirmed).toBe(false);
  });
  it("refuses a MIME mismatch before storage IO", async () => {
    const h = harness();
    const response = await h.handler(
      request(bytes, { "content-type": "image/jpeg" }),
    );
    expect(response.status).toBe(400);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects malformed identifiers, authentication and content types without dispatch", async () => {
    for (const extra of [
      { "x-eb-restore-stage": "bad" },
      { "x-eb-source-object": "bad" },
      { authorization: "wrong" },
      { "content-type": "text/plain" },
    ]) {
      const h = harness(),
        response = await h.handler(request(bytes, extra));
      expect(response.status).toBe(extra.authorization ? 401 : 400);
      expect(h.fetch).not.toHaveBeenCalled();
    }
  });
  it("bounds the incoming body and never uploads a partial or oversized image", async () => {
    for (const body of [
      new Uint8Array(),
      bytes.subarray(0, bytes.length - 1),
      new Uint8Array(2 * 1024 * 1024 + 1),
    ]) {
      const h = harness(),
        response = await h.handler(request(body));
      expect(response.status).not.toBe(200);
      expect(h.state.stored).toBeNull();
      expect(h.state.attested).toBe(false);
    }
  });
  it("returns CORS preflight and service unavailability without consuming private credentials", async () => {
    const h = harness();
    for (const handler of [h.handler, unavailableRestoreImageHandler]) {
      const preflight = await handler(
        new Request(origin, { method: "OPTIONS" }),
      );
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-headers")).toContain(
        "x-eb-restore-stage",
      );
    }
    expect((await h.handler(new Request(origin))).status).toBe(405);
    expect((await unavailableRestoreImageHandler(request())).status).toBe(503);
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("aborts a stalled reservation and clears all request deadlines", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.fetch.mockImplementation(() => new Promise(() => {}));
    const pending = h.handler(request());
    await vi.advanceTimersByTimeAsync(1000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(vi.getTimerCount()).toBe(0);
    expect(h.fetch.mock.calls[0]![1].signal?.aborted).toBe(true);
  });
});
