import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHostedPersonalImageDownload } from "../src/hosted-personal-image-download.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createImageUserHandler } from "../src/server/image-service-handlers.js";
import { platformError } from "@essential-budget/core/errors";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id(4),
};
const origin = `https://${config.projectReference}.supabase.co`,
  endpoint = origin + "/functions/v1/eb-images",
  now = Date.parse("2026-01-02T03:00:00.000Z");
const token =
  "e30." +
  Buffer.from(
    JSON.stringify({
      sub: id(4),
      session_id: id(7),
      role: "authenticated",
      iss: origin + "/auth/v1",
      aud: "authenticated",
    }),
  ).toString("base64url") +
  ".synthetic";
const expected = {
  objectId: id(2),
  metadata: {
    mimeType: "image/png",
    byteSize: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    width: 3,
    height: 2,
  },
};
const image = {
  ...expected,
  scope: { kind: "personal" },
  confirmedAt: new Date(now).toISOString(),
};
const signedURL = `/object/sign/eb-images/${expected.objectId}?token=a.${Buffer.from(JSON.stringify({ url: `eb-images/${expected.objectId}`, exp: now / 1000 + 60 })).toString("base64url")}.c`;
const signed = {
  image,
  url: origin + "/storage/v1" + signedURL,
  expiresAt: new Date(now + 60000).toISOString(),
};
function reply(
  url: string,
  body: ConstructorParameters<typeof Response>[0],
  status = 200,
  type = "image/png",
  headers: Record<string, string> = {},
) {
  const response = new Response(body, {
    status,
    headers: { "content-type": type, "cache-control": "no-store", ...headers },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function json(value: unknown = signed, status = 200) {
  return reply(endpoint, JSON.stringify(value), status, "application/json");
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(mode: "hosted" | "local" = "hosted") {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(6), mode }),
    session = scope.bind(connection, {
      state: "ready",
      mode,
      instanceId: id(6),
      user: { id: id(4), email: null },
      instanceRole: "member",
      preferences: {
        language: "en",
        formatLocale: "en-US",
        appearance: "device",
      },
      timezone: "UTC",
      selectedBudgetId: null,
      localRecoveryRequired: false,
      welcomeComplete: false,
      scopeRevision: 0,
      budgets: [],
    });
  const fetch = vi.fn<
    Parameters<typeof createHostedPersonalImageDownload>[0]["fetch"]
  >(async (url) =>
    url === endpoint ? json() : reply(url, bytes.slice().buffer),
  );
  const credentials = vi.fn(async () => ({
    userId: id(4),
    accessToken: token,
  }));
  let clock = now;
  const reader = createHostedPersonalImageDownload({
    connection,
    scope,
    configuration: config,
    fetch,
    credentials,
    now: () => clock,
  });
  return {
    scope,
    connection,
    session,
    fetch,
    credentials,
    reader,
    setNow(value: number) {
      clock = value;
    },
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("current-session personal image signing and bounded reads", () => {
  it("uses current credentials only for signing and verifies actual image bytes from the exact capability", async () => {
    const h = setup(),
      result = await h.reader.read(h.session, expected);
    expect(result).toEqual(bytes);
    expect(result).not.toBe(bytes);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    const [url, init] = h.fetch.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(init).toMatchObject({
      method: "POST",
      body: JSON.stringify({ operation: "read", objectId: expected.objectId }),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    expect(new Headers(init.headers).get("authorization")).toBe(
      `Bearer ${token}`,
    );
    expect(new Headers(init.headers).get("apikey")).toBe(config.publishableKey);
    const [storage, get] = h.fetch.mock.calls[1]!;
    expect(storage).toBe(signed.url);
    expect(get).toMatchObject({
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    expect(new Headers(get.headers).get("authorization")).toBeNull();
    expect(new Headers(get.headers).get("apikey")).toBeNull();
    expect(get.signal?.aborted).toBe(true);
  });
  it("composes the actual image service authorization, pin, signing and recheck handlers", async () => {
    const h = setup();
    const values: unknown[] = [
      { id: config.userId, role: "authenticated" },
      {
        image,
        pinId: id(9),
        pinExpiresAt: new Date(now + 120000).toISOString(),
      },
      { signedURL },
      image,
    ];
    const upstream = vi.fn(async (url: string) => {
      expect(values.length).toBeGreaterThan(0);
      return reply(
        url,
        JSON.stringify(values.shift()),
        200,
        "application/json",
      );
    });
    const handler = createImageUserHandler(
      {
        projectReference: config.projectReference,
        publishableKey: config.publishableKey,
        secretKey: "sb_secret_" + "s".repeat(32),
      },
      { fetch: upstream, now: () => now },
    );
    h.fetch.mockImplementation(async (url, init) => {
      if (url !== endpoint) return reply(url, bytes.slice().buffer);
      const response = await handler(new Request(url, init));
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    expect(await h.reader.read(h.session, expected)).toEqual(bytes);
    expect(upstream).toHaveBeenCalledTimes(4);
    expect(values).toEqual([]);
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });
  it("snapshots expectations before asynchronous credentials and rejects invalid authority before network", async () => {
    const h = setup(),
      late = deferred<{ userId: string; accessToken: string }>(),
      descriptor = structuredClone(expected);
    h.credentials.mockReturnValueOnce(late.promise);
    const pending = h.reader.read(h.session, descriptor);
    descriptor.metadata.sha256 = "0".repeat(64);
    descriptor.objectId = id(9);
    late.resolve({ userId: config.userId, accessToken: token });
    expect(await pending).toEqual(bytes);
    for (const value of [
      null,
      { ...expected, actorId: id(9) },
      { ...expected, objectId: "../image" },
      { ...expected, metadata: { ...expected.metadata, byteSize: 2097153 } },
    ])
      await expect(h.reader.read(h.session, value)).rejects.toMatchObject({
        code: "invalid_input",
      });
    const local = setup("local");
    await expect(
      local.reader.read(local.session, expected),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.fetch).not.toHaveBeenCalled();
    h.fetch.mockClear();
    h.credentials.mockResolvedValueOnce({ userId: id(9), accessToken: token });
    await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("refuses foreign signed destinations, scope, metadata and expiry before the Storage request", async () => {
    const h = setup();
    for (const changed of [
      {
        ...signed,
        url: signed.url.replace(config.projectReference, "b".repeat(20)),
      },
      { ...signed, url: signed.url + "&redirect=x" },
      {
        ...signed,
        image: { ...image, scope: { kind: "budget", budgetId: id(9) } },
      },
      {
        ...signed,
        image: {
          ...image,
          metadata: { ...image.metadata, sha256: "0".repeat(64) },
        },
      },
      { ...signed, expiresAt: new Date(now).toISOString() },
    ]) {
      h.fetch.mockReset().mockImplementation(async () => json(changed));
      await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
        code: "file_unavailable",
      });
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("retains explicit authority and retry failures at either HTTP stage", async () => {
    for (const stage of ["service", "storage"])
      for (const [status, code] of [
        [401, "unauthenticated"],
        [403, "denied"],
        [429, "retry_later"],
        [503, "retry_later"],
        [404, "file_unavailable"],
      ] as const) {
        const h = setup();
        h.fetch.mockImplementation(async (url) =>
          url === endpoint
            ? stage === "service"
              ? json(null, status)
              : json()
            : reply(url, bytes.slice().buffer, status),
        );
        await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
          code,
        });
      }
    const h = setup();
    h.fetch.mockImplementation(async () =>
      json(platformError("file_unavailable"), 400),
    );
    await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
      code: "file_unavailable",
    });
  });
  it("refuses redirects and wrong response destinations at both stages", async () => {
    for (const stage of ["service", "storage"])
      for (const change of ["redirect", "origin"]) {
        const h = setup();
        h.fetch.mockImplementation(async (url) => {
          const response =
            url === endpoint ? json() : reply(url, bytes.slice().buffer);
          if ((url === endpoint) === (stage === "service")) {
            if (change === "redirect")
              Object.defineProperty(response, "redirected", { value: true });
            else
              return reply(
                "https://foreign.invalid/",
                url === endpoint
                  ? JSON.stringify(signed)
                  : bytes.slice().buffer,
                200,
                url === endpoint ? "application/json" : "image/png",
              );
          }
          return response;
        });
        await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
          code: "file_unavailable",
        });
        expect(h.fetch).toHaveBeenCalledTimes(stage === "service" ? 1 : 2);
      }
  });
  it("bounds JSON and image streams and refuses wrong types, truncation and changed bytes", async () => {
    for (const mode of [
      "json-large",
      "json-invalid",
      "json-type",
      "json-cache",
      "image-large",
      "image-declared",
      "image-short",
      "image-type",
      "image-corrupt",
      "image-empty",
    ]) {
      const h = setup();
      h.fetch.mockImplementation(async (url) => {
        if (url === endpoint) {
          if (mode === "json-large")
            return reply(url, "x".repeat(16385), 200, "application/json");
          if (mode === "json-invalid")
            return reply(
              url,
              new Uint8Array([255]).buffer,
              200,
              "application/json",
            );
          if (mode === "json-type")
            return reply(url, JSON.stringify(signed), 200, "text/plain");
          if (mode === "json-cache")
            return reply(url, JSON.stringify(signed), 200, "application/json", {
              "cache-control": "public",
            });
          return json();
        }
        const source =
          mode === "image-large"
            ? new Uint8Array(bytes.length + 1)
            : mode === "image-short"
              ? bytes.slice(1)
              : bytes.slice();
        if (mode === "image-corrupt") source[0] = 0;
        return reply(
          url,
          mode === "image-empty" ? null : source.buffer,
          200,
          mode === "image-type" ? "image/jpeg" : "image/png",
          mode === "image-declared" ? { "content-length": "2097153" } : {},
        );
      });
      await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
        code: "file_unavailable",
      });
    }
  });
  it("rechecks expiry after receiving bytes and never returns a stale capability", async () => {
    const h = setup();
    h.fetch.mockImplementation(async (url) => {
      if (url === endpoint) return json();
      h.setNow(now + 61000);
      return reply(url, bytes.slice().buffer);
    });
    await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
      code: "file_unavailable",
    });
  });
  it("cancels a late response body and refuses retained readers after scope changes", async () => {
    const h = setup(),
      late = deferred<Response>();
    h.fetch.mockReturnValueOnce(late.promise);
    const checked = expect(
      h.reader.read(h.session, expected),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect.poll(() => h.fetch.mock.calls.length).toBe(1);
    h.scope.clear();
    await checked;
    const cancel = vi.fn();
    late.resolve(
      reply(
        endpoint,
        new ReadableStream<Uint8Array>({ cancel }),
        200,
        "application/json",
      ),
    );
    await expect.poll(() => cancel.mock.calls.length).toBe(1);
    await expect(h.reader.read(h.session, expected)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("cancels caller-owned work before credentials or during a streamed image", async () => {
    const h = setup(),
      stopped = new AbortController();
    stopped.abort();
    await expect(
      h.reader.read(h.session, expected, { signal: stopped.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.credentials).not.toHaveBeenCalled();
    const owner = new AbortController(),
      started = deferred<void>(),
      cancel = vi.fn();
    h.fetch.mockImplementation(async (url) =>
      url === endpoint
        ? json()
        : reply(
            url,
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(bytes.slice(0, 5));
                started.resolve();
              },
              cancel,
            }),
          ),
    );
    const checked = expect(
      h.reader.read(h.session, expected, { signal: owner.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    await started.promise;
    owner.abort();
    await checked;
    await expect.poll(() => cancel.mock.calls.length).toBe(1);
  });
  it("bounds stalled credentials and bodies and releases admission slots for retry", async () => {
    for (const stage of ["credentials", "body"]) {
      const h = setup(),
        cancel = vi.fn();
      vi.useFakeTimers();
      if (stage === "credentials")
        h.credentials.mockImplementationOnce(() => new Promise(() => {}));
      else
        h.fetch.mockImplementationOnce(async () =>
          reply(
            endpoint,
            new ReadableStream<Uint8Array>({ cancel }),
            200,
            "application/json",
          ),
        );
      const checked = expect(
        h.reader.read(h.session, expected),
      ).rejects.toMatchObject({ code: "retry_later" });
      await vi.advanceTimersByTimeAsync(10000);
      await checked;
      expect(vi.getTimerCount()).toBe(0);
      if (stage === "body") expect(cancel).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
      expect(await h.reader.read(h.session, expected)).toEqual(bytes);
    }
  });
});
