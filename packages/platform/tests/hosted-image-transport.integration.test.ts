import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createHostedImageTransport } from "../src/server/hosted-image-transport.js";
import {
  confirmStoredImage,
  readSignedImage,
  cleanImages,
} from "../src/server/image-operations.js";
import { initializeImageValidator } from "../src/server/image-validation.js";
const require = createRequire(import.meta.url);
const objectId = "00000000-0000-4000-8000-000000000001";
const claimId = "00000000-0000-4000-8000-000000000002";
const reference = "a".repeat(20);
const origin = `https://${reference}.supabase.co`;
const token = "synthetic.user.token";
const config = {
  projectReference: reference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
};
const now = Date.parse("2026-10-18T00:00:00.000Z");
const bytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const metadata = {
  mimeType: "image/png",
  byteSize: 77,
  sha256: "c3d0dfce5462e113b7caef52a39edfd53de96910ceb76c8a02c43081fbb06036",
  width: 3,
  height: 2,
};
const image = {
  objectId,
  scope: { kind: "personal" },
  metadata,
  confirmedAt: new Date(now).toISOString(),
};
const pin = {
  image,
  pinId: claimId,
  pinExpiresAt: new Date(now + 120000).toISOString(),
};
const signed = {
  signedURL: `/object/sign/eb-images/${objectId}?token=a.${btoa(JSON.stringify({ url: `eb-images/${objectId}`, exp: now / 1000 + 60 })).replaceAll("=", "")}.c`,
};
const absent = {
  statusCode: "404",
  error: "not_found",
  code: "NoSuchKey",
  message: "Object not found",
};
type Responder = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;
function json(value: unknown, status = 200): Responder {
  return (url) => {
    const response = new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
}
const user = () => json({ id: objectId, role: "authenticated" });
function harness(...replies: Responder[]) {
  const fetch = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockImplementation(async (url, init) => {
      const reply = replies.shift();
      if (!reply) throw new Error("Unexpected synthetic request");
      return reply(url, init);
    });
  const clock = vi.fn().mockReturnValue(now);
  return {
    fetch,
    clock,
    transport: createHostedImageTransport(config, { fetch, now: clock }),
  };
}
function responseAt(
  url: string,
  body: ConstructorParameters<typeof Response>[0],
  init: ResponseInit = {},
): Response {
  const response = new Response(body, init);
  Object.defineProperty(response, "url", { value: url });
  return response;
}
beforeAll(async () =>
  initializeImageValidator(
    readFileSync(require.resolve("@imagemagick/magick-wasm/magick.wasm")),
  ),
);
describe("bounded hosted image HTTP transport", () => {
  it("rejects invalid configuration and non-user credentials before any request", async () => {
    const state = harness();
    expect(() =>
      createHostedImageTransport(
        { ...config, projectReference: "https://example.invalid" },
        { fetch: state.fetch, now: state.clock },
      ),
    ).toThrow("invalid_input");
    await expect(state.transport.forUser(config.secretKey)).rejects.toThrow(
      "unauthenticated",
    );
    expect(state.fetch).not.toHaveBeenCalled();
  });
  it("verifies the actual Auth user before exposing session-bound operations", async () => {
    const state = harness(user());
    const ports = await state.transport.forUser(token);
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(state.fetch.mock.calls[0]?.[0]).toBe(origin + "/auth/v1/user");
    expect(state.fetch.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${token}`,
      },
      redirect: "error",
    });
    expect(state.fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(JSON.stringify(ports)).not.toContain(config.secretKey);
    for (const reply of [
      json({ id: objectId, role: "service_role" }),
      json({ message: "private details" }, 401),
    ]) {
      const denied = harness(reply);
      await expect(denied.transport.forUser(token)).rejects.toThrow(
        "unauthenticated",
      );
      expect(denied.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("confirms actual stored bytes with separate current-user and trusted requests", async () => {
    const state = harness(
      user(),
      json(true),
      (url) =>
        responseAt(url, bytes, { headers: { "content-type": "image/png" } }),
      json(true),
      json(image),
    );
    const ports = await state.transport.forUser(token);
    await expect(
      confirmStoredImage({ objectId }, ports.confirmation),
    ).resolves.toEqual(image);
    expect(
      state.fetch.mock.calls.map((call) => new URL(call[0]).pathname),
    ).toEqual([
      "/auth/v1/user",
      "/rest/v1/rpc/fn_image_upload_allowed",
      `/storage/v1/object/authenticated/eb-images/${objectId}`,
      "/rest/v1/rpc/fn_image_verify",
      "/rest/v1/rpc/fn_image_confirm",
    ]);
    expect(state.fetch.mock.calls[1]?.[1].body).toBe(
      JSON.stringify({ object_name: objectId }),
    );
    expect(state.fetch.mock.calls[3]?.[1].body).toBe(
      JSON.stringify({ request: { objectId, metadata } }),
    );
    for (const index of [0, 1, 4])
      expect(state.fetch.mock.calls[index]?.[1].headers).toMatchObject({
        apikey: config.publishableKey,
        Authorization: `Bearer ${token}`,
      });
    for (const index of [2, 3])
      expect(state.fetch.mock.calls[index]?.[1].headers).toMatchObject({
        apikey: config.secretKey,
        Authorization: `Bearer ${config.secretKey}`,
      });
  });
  it("pins, signs the fixed object for sixty seconds and rechecks current access", async () => {
    const state = harness(user(), json(pin), json(signed), json(image));
    const ports = await state.transport.forUser(token);
    await expect(readSignedImage({ objectId }, ports.reading)).resolves.toEqual(
      {
        image,
        url: origin + "/storage/v1" + signed.signedURL,
        expiresAt: "2026-10-18T00:01:00.000Z",
      },
    );
    expect(state.fetch.mock.calls[1]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_image_pin",
    );
    expect(state.fetch.mock.calls[2]?.[0]).toBe(
      origin + `/storage/v1/object/sign/eb-images/${objectId}`,
    );
    expect(state.fetch.mock.calls[2]?.[1].body).toBe('{"expiresIn":60}');
    expect(state.fetch.mock.calls[3]?.[0]).toBe(
      origin + "/rest/v1/rpc/fn_image_read",
    );
    expect(state.fetch.mock.calls[3]?.[1].headers).toMatchObject({
      Authorization: `Bearer ${token}`,
    });
  });
  it("denies signing after a rejected pin and withholds delivery after read revocation", async () => {
    const before = harness(user(), json({ message: "private" }, 403));
    const first = await before.transport.forUser(token);
    await expect(readSignedImage({ objectId }, first.reading)).rejects.toThrow(
      /^denied$/,
    );
    expect(before.fetch).toHaveBeenCalledTimes(2);
    const after = harness(
      user(),
      json(pin),
      json(signed),
      json({ message: "private" }, 403),
    );
    const second = await after.transport.forUser(token);
    await expect(readSignedImage({ objectId }, second.reading)).rejects.toThrow(
      /^denied$/,
    );
    expect(after.fetch).toHaveBeenCalledTimes(4);
  });
  it("refuses forged object fields and alternate TTLs before network use", async () => {
    const state = harness(user());
    const ports = await state.transport.forUser(token);
    expect(() => ports.reading.sign(objectId, 61)).toThrow("invalid_input");
    expect(() =>
      ports.confirmation.currentUser.uploadAllowed("../foreign"),
    ).toThrow("invalid_input");
    await expect(
      readSignedImage({ objectId, actorId: claimId }, ports.reading),
    ).rejects.toThrow("invalid_input");
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });
  it.each(["status", "followed", "foreign"])(
    "rejects a %s redirect without a second request",
    async (kind) => {
      const state = harness((url) => {
        const response = responseAt(
          kind === "foreign" ? "https://example.invalid/" : url,
          "{}",
          {
            status: kind === "status" ? 302 : 200,
            headers: { location: "https://example.invalid/" },
          },
        );
        if (kind === "followed")
          Object.defineProperty(response, "redirected", { value: true });
        return response;
      });
      await expect(state.transport.forUser(token)).rejects.toThrow(
        /^retry_later$/,
      );
      expect(state.fetch).toHaveBeenCalledTimes(1);
      expect(state.fetch.mock.calls[0]?.[1].redirect).toBe("error");
    },
  );
  it.each(["declared", "chunk", "utf8", "json", "empty"])(
    "bounds and sanitizes %s response failure",
    async (kind) => {
      const cancel = vi.fn();
      const state = harness((url) => {
        if (kind === "empty") return responseAt(url, null);
        if (kind === "utf8") return responseAt(url, new Uint8Array([0xff]));
        if (kind === "json") return responseAt(url, "private diagnostic");
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(kind === "chunk" ? 65537 : 1));
          },
          cancel,
        });
        return responseAt(url, stream, {
          headers: kind === "declared" ? { "content-length": "65537" } : {},
        });
      });
      await expect(state.transport.forUser(token)).rejects.toThrow(
        /^retry_later$/,
      );
      expect(state.fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
      if (kind === "declared" || kind === "chunk")
        expect(cancel).toHaveBeenCalledTimes(1);
    },
  );
  it("bounds unresponsive fetch and body reads, preserving uncertain mutation outcomes", async () => {
    const forever = new Promise<Response>(() => {});
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockReturnValue(forever);
    const transport = createHostedImageTransport(
      { ...config, timeoutMs: 10 },
      { fetch, now: () => now },
    );
    await expect(transport.forUser(token)).rejects.toThrow(/^retry_later$/);
    await expect(transport.cleanup.claim()).rejects.toThrow(
      /^transport_outcome_unknown$/,
    );
    for (const call of fetch.mock.calls)
      expect(call[1].signal?.aborted).toBe(true);
    const cancel = vi.fn();
    const stalled = harness((url) =>
      responseAt(url, new ReadableStream<Uint8Array>({ cancel })),
    );
    const bounded = createHostedImageTransport(
      { ...config, timeoutMs: 10 },
      { fetch: stalled.fetch, now: stalled.clock },
    );
    await expect(bounded.cleanup.claim()).rejects.toThrow(
      /^transport_outcome_unknown$/,
    );
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("cancels a response that arrives after timeout without waiting on its producer", async () => {
    let resolve: (response: Response) => void = () => {};
    const pending = new Promise<Response>((accept) => {
      resolve = accept;
    });
    const fetch = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockReturnValue(pending);
    const transport = createHostedImageTransport(
      { ...config, timeoutMs: 10 },
      { fetch, now: () => now },
    );
    await expect(transport.forUser(token)).rejects.toThrow(/^retry_later$/);
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    resolve(
      responseAt(
        origin + "/auth/v1/user",
        new ReadableStream<Uint8Array>({ cancel }),
      ),
    );
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("requests body cancellation on redirect rejection", async () => {
    const cancel = vi.fn();
    const state = harness((url) =>
      responseAt(url, new ReadableStream<Uint8Array>({ cancel }), {
        status: 302,
      }),
    );
    await expect(state.transport.forUser(token)).rejects.toThrow(
      /^retry_later$/,
    );
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("distinguishes server credential failure from current-user denial", async () => {
    const state = harness(
      json({ message: "private credential diagnostics" }, 403),
    );
    await expect(state.transport.cleanup.claim()).rejects.toThrow(
      /^capability_unavailable$/,
    );
  });
  it("deletes only the claimed immutable object and verifies exact absence before acknowledgement", async () => {
    const state = harness(
      json(1),
      json([{ objectId, claimId }]),
      json([{ name: objectId, bucket_id: "eb-images" }]),
      json(absent, 400),
      json(true),
    );
    await expect(cleanImages(state.transport.cleanup)).resolves.toEqual({
      claimed: 1,
      removed: 1,
      retrying: 0,
    });
    expect(state.fetch.mock.calls[2]?.[0]).toBe(
      origin + "/storage/v1/object/eb-images",
    );
    expect(state.fetch.mock.calls[2]?.[1]).toMatchObject({
      method: "DELETE",
      body: JSON.stringify({ prefixes: [objectId] }),
    });
    expect(state.fetch.mock.calls[3]?.[0]).toBe(
      origin + `/storage/v1/object/authenticated/eb-images/${objectId}`,
    );
    expect(state.fetch.mock.calls[4]?.[1].body).toBe(
      JSON.stringify({ request: { objectId, claimId, result: "deleted" } }),
    );
  });
  it.each([
    json({ statusCode: "400", error: "InvalidJWT" }, 400),
    json({ ...absent, code: "NoSuchBucket" }, 404),
    json({ present: true }),
    json(null),
    json(absent, 403),
  ])(
    "never acknowledges deletion from ambiguous readback %s",
    async (reply) => {
      const state = harness(
        json(0),
        json([{ objectId, claimId }]),
        json([]),
        reply,
        json(true),
      );
      await expect(cleanImages(state.transport.cleanup)).resolves.toEqual({
        claimed: 1,
        removed: 0,
        retrying: 1,
      });
      expect(state.fetch.mock.calls[4]?.[1].body).toBe(
        JSON.stringify({ request: { objectId, claimId, result: "retry" } }),
      );
    },
  );
  it("acknowledges an already absent object and refuses malformed deletion identities", async () => {
    const absentState = harness(json([]), json(absent, 404));
    await expect(
      absentState.transport.cleanup.remove(objectId),
    ).resolves.toBeUndefined();
    const foreign = harness(json([{ name: claimId }]));
    await expect(foreign.transport.cleanup.remove(objectId)).rejects.toThrow(
      /^file_unavailable$/,
    );
    expect(foreign.fetch).toHaveBeenCalledTimes(1);
  });
});
