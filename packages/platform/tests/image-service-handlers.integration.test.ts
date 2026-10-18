import { describe, expect, it, vi } from "vitest";
import {
  createImageUserHandler,
  createImageCleanupHandler,
  unavailableImageHandler,
} from "../src/server/image-service-handlers.js";
const id = "00000000-0000-4000-8000-000000000001";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
};
const now = Date.parse("2026-10-18T00:00:00.000Z");
const image = {
  objectId: id,
  scope: { kind: "personal" },
  metadata: {
    mimeType: "image/png",
    byteSize: 77,
    sha256: "a".repeat(64),
    width: 3,
    height: 2,
  },
  confirmedAt: new Date(now).toISOString(),
};
const pin = {
  image,
  pinId: id,
  pinExpiresAt: new Date(now + 120000).toISOString(),
};
const signed = {
  signedURL: `/object/sign/eb-images/${id}?token=a.${btoa(JSON.stringify({ url: `eb-images/${id}`, exp: now / 1000 + 60 })).replaceAll("=", "")}.c`,
};
function request(
  body: unknown,
  headers: Record<string, string> = { authorization: "Bearer a.b.c" },
) {
  return new Request("https://example.invalid/functions/v1/eb-images", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
function effects(...values: unknown[]) {
  const fetch = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockImplementation(async (url) => {
      if (!values.length) throw new Error("No synthetic reply");
      const response = Response.json(values.shift());
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
  return { fetch, now: () => now };
}
describe("separate user and service image HTTP handlers", () => {
  it("supports public preflight and rejects wrong methods while canceling unused bodies", async () => {
    for (const method of ["OPTIONS", "PUT"]) {
      const cancel = vi.fn();
      const input = new Request("https://example.invalid/", {
        method,
        body: new ReadableStream<Uint8Array>({ cancel }),
        duplex: "half",
      });
      const io = effects();
      const response = await createImageUserHandler(config, io)(input);
      expect(response.status).toBe(method === "OPTIONS" ? 204 : 405);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(io.fetch).not.toHaveBeenCalled();
    }
  });
  it("rejects absent or server credentials and forged commands before downstream requests", async () => {
    const io = effects();
    const handler = createImageUserHandler(config, io);
    for (const headers of [
      {},
      { authorization: `Bearer ${config.secretKey}` },
    ]) {
      const response = await handler(
        request({ operation: "read", objectId: id }, headers),
      );
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        code: "unauthenticated",
        parameters: {},
        retryable: false,
      });
    }
    const forged = await handler(
      request({ operation: "cleanup", objectId: id }),
    );
    expect(forged.status).toBe(400);
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("rejects bad content types, malformed JSON and oversized input before Auth", async () => {
    const io = effects();
    const handler = createImageUserHandler(config, io);
    for (const input of [
      request(
        { operation: "read", objectId: id },
        { authorization: "Bearer a.b.c", "content-type": "text/html" },
      ),
      new Request("https://example.invalid/", {
        method: "POST",
        headers: {
          authorization: "Bearer a.b.c",
          "content-type": "application/json",
        },
        body: "private invalid JSON",
      }),
      request({ padding: "x".repeat(2049) }),
    ]) {
      const response = await handler(input);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        code: "invalid_input",
        parameters: {},
        retryable: false,
      });
    }
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("bounds stalled input and cancels its stream", async () => {
    const cancel = vi.fn();
    const io = effects();
    const input = new Request("https://example.invalid/", {
      method: "POST",
      headers: {
        authorization: "Bearer a.b.c",
        "content-type": "application/json",
      },
      body: new ReadableStream<Uint8Array>({ cancel }),
      duplex: "half",
    });
    const response = await createImageUserHandler(
      { ...config, timeoutMs: 10 },
      io,
    )(input);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: "retry_later",
      parameters: {},
      retryable: true,
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("returns only committed authorized confirmation results", async () => {
    const io = effects({ id, role: "authenticated" }, false, image);
    const response = await createImageUserHandler(
      config,
      io,
    )(request({ operation: "confirm", objectId: id }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(image);
    expect(io.fetch).toHaveBeenCalledTimes(3);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("never marks a dispatched confirmation with a lost reply as retryable", async () => {
    const io = effects({ id, role: "authenticated" }, false);
    const response = await createImageUserHandler(
      config,
      io,
    )(request({ operation: "confirm", objectId: id }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: "transport_outcome_unknown",
      parameters: {},
      retryable: false,
    });
    expect(io.fetch).toHaveBeenCalledTimes(3);
    expect(io.fetch.mock.calls[2]?.[0]).toMatch(/\/rpc\/fn_image_confirm$/);
  });
  it("delivers a pinned signed read through the actual HTTP adapter", async () => {
    const io = effects({ id, role: "authenticated" }, pin, signed, image);
    const response = await createImageUserHandler(
      config,
      io,
    )(request({ operation: "read", objectId: id }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      image,
      url: `https://${config.projectReference}.supabase.co/storage/v1${signed.signedURL}`,
      expiresAt: "2026-10-18T00:01:00.000Z",
    });
    expect(io.fetch).toHaveBeenCalledTimes(4);
  });
  it("sanitizes unexpected downstream failures and signed capabilities", async () => {
    const io = effects();
    io.fetch.mockRejectedValue(new Error("private credential or signed URL"));
    const response = await createImageUserHandler(
      config,
      io,
    )(request({ operation: "read", objectId: id }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: "retry_later",
      parameters: {},
      retryable: true,
    });
  });
  it("never treats a user bearer or publishable key as cleanup authority", async () => {
    const io = effects();
    const handler = createImageCleanupHandler(config, io);
    for (const headers of [
      { authorization: "Bearer a.b.c" },
      { apikey: config.publishableKey },
      {},
    ]) {
      const response = await handler(request({}, headers));
      expect(response.status).toBe(401);
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
    }
    const response = await handler(
      request({ objectId: id }, { apikey: config.secretKey }),
    );
    expect(response.status).toBe(400);
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("uses the private service endpoint only for bounded claimed cleanup", async () => {
    const io = effects(0, []);
    const response = await createImageCleanupHandler(
      config,
      io,
    )(request({}, { apikey: config.secretKey }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 0,
      removed: 0,
      retrying: 0,
    });
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(io.fetch).toHaveBeenCalledTimes(2);
  });
  it("rejects cleanup preflight and cancels its unused request body", async () => {
    const cancel = vi.fn();
    const io = effects();
    const input = new Request("https://example.invalid/", {
      method: "OPTIONS",
      body: new ReadableStream<Uint8Array>({ cancel }),
      duplex: "half",
    });
    const response = await createImageCleanupHandler(config, io)(input);
    expect(response.status).toBe(405);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(io.fetch).not.toHaveBeenCalled();
  });
  it("preserves safe CORS and body cleanup when runtime setup is unavailable", async () => {
    const cancel = vi.fn();
    const preflight = new Request("https://example.invalid/", {
      method: "OPTIONS",
      body: new ReadableStream<Uint8Array>({ cancel }),
      duplex: "half",
    });
    expect((await unavailableImageHandler(preflight, "user")).status).toBe(204);
    expect(cancel).toHaveBeenCalledTimes(1);
    for (const caller of ["user", "service"] as const) {
      const response = await unavailableImageHandler(request({}), caller);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        code: "capability_unavailable",
        parameters: {},
        retryable: false,
      });
      expect(response.headers.has("access-control-allow-origin")).toBe(
        caller === "user",
      );
    }
  });
  it("returns sign-in-required for current and legacy Auth session failures before any resource call", async () => {
    for (const body of [
      { code: "session_not_found", message: "private session diagnostic" },
      {
        code: 403,
        error_code: "session_not_found",
        msg: "private session diagnostic",
      },
    ]) {
      const io = effects();
      io.fetch.mockImplementation(async (url) => {
        expect(url.endsWith("/auth/v1/user")).toBe(true);
        const response = Response.json(body, { status: 403 });
        Object.defineProperty(response, "url", { value: url });
        return response;
      });
      const response = await createImageUserHandler(
        config,
        io,
      )(request({ operation: "read", objectId: id }));
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        code: "unauthenticated",
        parameters: {},
        retryable: false,
      });
      expect(io.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("returns sign-in-required when the live session disappears after Auth validation", async () => {
    const io = effects();
    io.fetch.mockImplementation(async (url) => {
      const auth = url.endsWith("/auth/v1/user");
      const response = Response.json(
        auth
          ? { id, role: "authenticated" }
          : {
              code: "42501",
              message: "EB_UNAUTHENTICATED",
              details: "private",
            },
        { status: auth ? 200 : 403 },
      );
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    const response = await createImageUserHandler(
      config,
      io,
    )(request({ operation: "read", objectId: id }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: "unauthenticated",
      parameters: {},
      retryable: false,
    });
    expect(io.fetch).toHaveBeenCalledTimes(2);
  });
});
