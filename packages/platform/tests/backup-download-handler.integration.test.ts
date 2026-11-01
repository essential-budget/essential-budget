import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import {
  createBackupDownloadHandler,
  unavailableBackupDownloadHandler,
} from "../src/server/backup-download-handler.js";
import { createHostedServiceExchange } from "../src/server/hosted-service-exchange.js";
import { encryptPortableBytes } from "../src/portable-encryption.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10000,
};
const origin = `https://${config.projectReference}.supabase.co`,
  token = "synthetic.user.signature";
const authorizationUrl = origin + "/rest/v1/rpc/fn_backup_object_read_allowed";
const objectUrl =
  origin + `/storage/v1/object/authenticated/eb-backups/${id}/${other}.age`;
let ciphertext: Uint8Array<ArrayBuffer>,
  descriptor: {
    id: string;
    generationId: string;
    ciphertextBytes: number;
    ciphertextSha256: string;
  };
beforeAll(async () => {
  const recipient = await identityToRecipient(await generateX25519Identity());
  const encrypted = await encryptPortableBytes({
    recipient,
    plaintext: new Uint8Array(512).fill(9),
  });
  ciphertext = new Uint8Array(encrypted.ciphertext);
  descriptor = {
    id: other,
    generationId: id,
    ciphertextBytes: ciphertext.length,
    ciphertextSha256: encrypted.ciphertextSha256,
  };
});
afterEach(() => vi.useRealTimers());
function reply(url: string, body: unknown, status = 200) {
  const response =
    body instanceof Uint8Array
      ? new Response(new Uint8Array(body).buffer, {
          status,
          headers: { "Content-Type": "application/octet-stream" },
        })
      : Response.json(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function request(
  body: unknown = descriptor,
  headers: NonNullable<RequestInit["headers"]> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
) {
  return new Request(origin + "/functions/v1/eb-backup-download", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}
function setup() {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url) => reply(url, url === authorizationUrl ? true : ciphertext),
  );
  const handler = createBackupDownloadHandler(config, { fetch, now: Date.now });
  return { fetch, handler };
}
describe("noncacheable authorized backup byte endpoint", () => {
  it("verifies one ciphertext and checks current user authority before and after private Storage", async () => {
    const h = setup(),
      response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(ciphertext);
    expect(h.fetch.mock.calls.map((call) => call[0])).toEqual([
      authorizationUrl,
      objectUrl,
      authorizationUrl,
    ]);
    for (const index of [0, 2]) {
      const init = h.fetch.mock.calls[index]![1];
      expect(init.headers).toMatchObject({
        apikey: config.publishableKey,
        Authorization: `Bearer ${token}`,
      });
      expect(JSON.parse(String(init.body))).toEqual({
        object_name: `${id}/${other}.age`,
      });
      expect(JSON.stringify(init.headers)).not.toContain(config.secretKey);
    }
    expect(h.fetch.mock.calls[1]![1].headers).toEqual({
      apikey: config.secretKey,
    });
    for (const [, init] of h.fetch.mock.calls) {
      expect(init.redirect).toBe("error");
      expect(init.signal?.aborted).toBe(true);
    }
  });
  it("never touches Storage without an active personal hold and denies a formerly authorized repeated request", async () => {
    const h = setup();
    expect((await h.handler(request())).status).toBe(200);
    h.fetch.mockClear();
    h.fetch.mockResolvedValueOnce(reply(authorizationUrl, false));
    const denied = await h.handler(request());
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "denied" });
    expect(denied.headers.get("cache-control")).toBe("no-store");
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("withholds fetched bytes after revocation during IO", async () => {
    const h = setup();
    h.fetch
      .mockResolvedValueOnce(reply(authorizationUrl, true))
      .mockResolvedValueOnce(reply(objectUrl, ciphertext))
      .mockResolvedValueOnce(reply(authorizationUrl, false));
    const response = await h.handler(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "denied" });
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });
  it("keeps authentication failures distinct and refuses malformed authorization replies", async () => {
    for (const [status, body, expected] of [
      [401, {}, 401],
      [403, { code: "42501", message: "EB_UNAUTHENTICATED" }, 401],
      [403, {}, 403],
      [429, {}, 503],
      [200, { allowed: true }, 400],
    ] as const) {
      const h = setup();
      h.fetch.mockResolvedValueOnce(reply(authorizationUrl, body, status));
      const result = await h.handler(request());
      expect(result.status).toBe(expected);
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("rejects untrusted methods, identities, oversized bodies and credentials before external IO", async () => {
    const h = setup();
    for (const body of [
      null,
      { ...descriptor, path: "../outside" },
      { ...descriptor, ciphertextBytes: 4195513 },
      { ...descriptor, id: "bad" },
      { oversize: "x".repeat(2048) },
    ])
      expect((await h.handler(request(body))).status).toBe(400);
    expect(
      (
        await h.handler(
          request(descriptor, { "Content-Type": "application/json" }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await h.handler(
          request(descriptor, {
            Authorization: "Bearer bad",
            "Content-Type": "application/json",
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      await h.handler(new Request(origin, { method: "GET" })),
    ).toMatchObject({ status: 405 });
    const options = await h.handler(new Request(origin, { method: "OPTIONS" }));
    expect(options.status).toBe(204);
    expect(options.headers.get("access-control-allow-methods")).toBe(
      "POST, OPTIONS",
    );
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("rejects corrupted, truncated, mismatched MIME and redirected private bytes", async () => {
    const corrupt = ciphertext.slice();
    corrupt[corrupt.length - 1]! ^= 1;
    for (const response of [
      reply(objectUrl, corrupt),
      reply(objectUrl, ciphertext.slice(1)),
      reply(objectUrl, { bytes: "not binary" }),
      reply(origin + "/outside", ciphertext),
      reply(objectUrl, {}, 404),
    ]) {
      const h = setup();
      h.fetch
        .mockResolvedValueOnce(reply(authorizationUrl, true))
        .mockResolvedValueOnce(response);
      const result = await h.handler(request());
      expect(result.status).not.toBe(200);
      expect(result.headers.get("cache-control")).toBe("no-store");
      expect(h.fetch).toHaveBeenCalledTimes(2);
    }
  });
  it("bounds a stalled current-user request and cancels late responses", async () => {
    vi.useFakeTimers();
    const h = setup();
    let resolve!: (response: Response) => void;
    h.fetch.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const pending = h.handler(request());
    await vi.advanceTimersByTimeAsync(10001);
    const result = await pending;
    expect(result.status).toBe(503);
    expect(h.fetch.mock.calls[0]![1].signal?.aborted).toBe(true);
    const late = reply(authorizationUrl, true),
      cancel = vi.spyOn(late.body!, "cancel");
    resolve(late);
    await Promise.resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("never pairs a user authorization response mode with service credentials", async () => {
    const h = setup(),
      exchange = createHostedServiceExchange(
        config,
        { fetch: h.fetch, now: Date.now },
        new AbortController().signal,
      );
    await expect(
      exchange.send({
        url: authorizationUrl,
        method: "POST",
        response: { kind: "user-authorization" },
      }),
    ).rejects.toThrow("invalid_input");
    await expect(
      exchange.send({
        url: objectUrl,
        method: "GET",
        response: { kind: "storage-read", maximum: 4195512 },
        userToken: token,
      }),
    ).rejects.toThrow("invalid_input");
    expect(h.fetch).not.toHaveBeenCalled();
    const unavailable = await unavailableBackupDownloadHandler(request());
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("no-store");
    expect(
      (
        await unavailableBackupDownloadHandler(
          new Request(origin, { method: "OPTIONS" }),
        )
      ).status,
    ).toBe(204);
  });
});
