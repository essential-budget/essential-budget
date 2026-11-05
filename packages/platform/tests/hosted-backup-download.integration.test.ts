import { readFileSync } from "node:fs";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createHostedBackupDownload } from "../src/hosted-backup-download.js";
import { encryptPortableBytes } from "../src/portable-encryption.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const configuration = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id,
};
const origin = `https://${configuration.projectReference}.supabase.co`;
const token =
  "e30." +
  Buffer.from(
    JSON.stringify({
      sub: id,
      session_id: other,
      role: "authenticated",
      iss: origin + "/auth/v1",
      aud: "authenticated",
    }),
  ).toString("base64url") +
  ".synthetic";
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
    plaintext: new Uint8Array(512).fill(7),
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
function response(
  url: string,
  bytes = ciphertext,
  status = 200,
  type = "application/octet-stream",
) {
  const reply = new Response(new Uint8Array(bytes).buffer, {
    status,
    headers: { "content-type": type, "cache-control": "no-store" },
  });
  Object.defineProperty(reply, "url", { value: url });
  return reply;
}
function setup(mode: "hosted" | "local" = "hosted") {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id, mode }),
    session = scope.bind(connection, {
      state: "ready",
      mode,
      instanceId: id,
      user: { id, email: null },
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
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async (url) => response(url),
    ),
    credentials = vi.fn(async () => ({ userId: id, accessToken: token }));
  const reader = createHostedBackupDownload({
    connection,
    scope,
    configuration,
    fetch,
    credentials,
  });
  return { scope, connection, session, fetch, credentials, reader };
}
describe("scoped authenticated backup ciphertext reads", () => {
  it("fetches one fixed object with transient user credentials and verifies actual bounded ciphertext", async () => {
    const h = setup();
    const result = await h.reader.read(h.session, descriptor);
    expect(result).toEqual(ciphertext);
    expect(result).not.toBe(ciphertext);
    const [url, init] = h.fetch.mock.calls[0]!;
    expect(url).toBe(`${origin}/functions/v1/eb-backup-download`);
    expect(init).toMatchObject({
      method: "POST",
      body: JSON.stringify(descriptor),
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      headers: {
        apikey: configuration.publishableKey,
        Authorization: `Bearer ${token}`,
      },
    });
    expect(init.signal?.aborted).toBe(true);
  });
  it("rejects malformed descriptors, native mode and wrong credential subjects before network reads", async () => {
    const h = setup();
    for (const input of [
      null,
      { ...descriptor, path: "../outside" },
      { ...descriptor, ciphertextBytes: 4195513 },
      { ...descriptor, id: "bad" },
    ])
      await expect(h.reader.read(h.session, input)).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(h.credentials).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    const local = setup("local");
    await expect(
      local.reader.read(local.session, descriptor),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.fetch).not.toHaveBeenCalled();
    h.credentials.mockResolvedValue({ userId: other, accessToken: token });
    await expect(h.reader.read(h.session, descriptor)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("distinguishes current authority failures and throttling from unavailable bytes", async () => {
    const h = setup();
    for (const [status, code] of [
      [401, "unauthenticated"],
      [403, "denied"],
      [429, "retry_later"],
      [503, "retry_later"],
      [400, "file_unavailable"],
      [404, "file_unavailable"],
      [500, "file_unavailable"],
    ] as const) {
      h.fetch.mockImplementation(async (url) =>
        response(url, ciphertext, status),
      );
      await expect(h.reader.read(h.session, descriptor)).rejects.toMatchObject({
        code,
      });
    }
  });
  it("refuses redirected, wrong-type, oversized, truncated and corrupted objects", async () => {
    const h = setup(),
      corrupt = ciphertext.slice();
    corrupt[corrupt.length - 1]! ^= 1;
    const replies = [
      () => {
        const r = response(`${origin}/functions/v1/eb-backup-download`);
        r.headers.delete("cache-control");
        return r;
      },
      () => response("https://example.invalid/object"),
      () => {
        const r = response(`${origin}/functions/v1/eb-backup-download`);
        Object.defineProperty(r, "redirected", { value: true });
        return r;
      },
      () =>
        response(
          `${origin}/functions/v1/eb-backup-download`,
          ciphertext,
          200,
          "text/plain",
        ),
    ];
    for (const build of replies) {
      h.fetch.mockImplementation(async () => build());
      await expect(h.reader.read(h.session, descriptor)).rejects.toMatchObject({
        code: "file_unavailable",
      });
    }
    for (const bytes of [
      ciphertext.slice(1),
      new Uint8Array(ciphertext.length + 1),
      corrupt,
    ]) {
      h.fetch.mockImplementation(async (url) => response(url, bytes));
      await expect(h.reader.read(h.session, descriptor)).rejects.toMatchObject({
        code: "file_unavailable",
      });
    }
    h.fetch.mockImplementation(async (url) => {
      const r = response(url);
      r.headers.set("content-length", String(ciphertext.length + 1));
      return r;
    });
    await expect(h.reader.read(h.session, descriptor)).rejects.toMatchObject({
      code: "file_unavailable",
    });
  });
  it("invalidates a late response after sign-out and cancels its stream", async () => {
    const h = setup();
    let finish: (r: Response) => void = () => {};
    h.fetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = h.reader.read(h.session, descriptor),
      check = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalled());
    h.scope.clear();
    await check;
    const late = response(h.fetch.mock.calls[0]![0]),
      cancel = vi.spyOn(late.body!, "cancel");
    finish(late);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });
  it("bounds stalled reads and releases the shared request capacity after timeout", async () => {
    vi.useFakeTimers();
    const h = setup();
    h.fetch.mockImplementation(() => new Promise(() => {}));
    const checks = Array.from({ length: 4 }, () =>
      expect(h.reader.read(h.session, descriptor)).rejects.toMatchObject({
        code: "retry_later",
      }),
    );
    await expect(h.reader.read(h.session, descriptor)).rejects.toMatchObject({
      code: "retry_later",
    });
    await vi.advanceTimersByTimeAsync(10000);
    await Promise.all(checks);
    expect(vi.getTimerCount()).toBe(0);
    h.fetch.mockImplementation(async (url) => response(url));
    expect(await h.reader.read(h.session, descriptor)).toEqual(ciphertext);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("honors caller cancellation before credentials and during a stalled body", async () => {
    const h = setup(),
      controller = new AbortController();
    controller.abort();
    await expect(
      h.reader.read(h.session, descriptor, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.credentials).not.toHaveBeenCalled();
    const cancel = vi.fn(),
      active = new AbortController();
    h.fetch.mockImplementation(async (url) => {
      const r = new Response(new ReadableStream<Uint8Array>({ cancel }), {
        headers: {
          "content-type": "application/octet-stream",
          "cache-control": "no-store",
        },
      });
      Object.defineProperty(r, "url", { value: url });
      return r;
    });
    const pending = h.reader.read(h.session, descriptor, {
        signal: active.signal,
      }),
      check = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalled());
    active.abort();
    await check;
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });
});

const capturedImage = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const capturedReference = {
  operation: "image",
  generationId: id,
  objectId: other,
  metadata: {
    mimeType: "image/png",
    byteSize: 77,
    sha256: "c3d0dfce5462e113b7caef52a39edfd53de96910ceb76c8a02c43081fbb06036",
    width: 3,
    height: 2,
  },
};

describe("scoped captured image download copies", () => {
  it("verifies an owned exact image copy through the same noncacheable scoped endpoint", async () => {
    const h = setup();
    h.fetch.mockImplementation(async (url) => response(url, capturedImage));
    const actual = await h.reader.read(h.session, capturedReference);
    expect(actual).toEqual(capturedImage);
    expect(actual).not.toBe(capturedImage);
    expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual(
      capturedReference,
    );
    expect(h.fetch.mock.calls[0]![1]).toMatchObject({
      cache: "no-store",
      method: "POST",
      credentials: "omit",
      redirect: "error",
    });
  });
  it("rejects corrupt bytes, changed size and missing noncacheable response metadata", async () => {
    const h = setup();
    for (const bytes of [
      new Uint8Array(77),
      capturedImage.subarray(1),
      new Uint8Array(78),
    ]) {
      h.fetch.mockImplementation(async (url) => response(url, bytes));
      await expect(
        h.reader.read(h.session, capturedReference),
      ).rejects.toMatchObject({ code: "file_unavailable" });
    }
    h.fetch.mockImplementation(async (url) => {
      const reply = response(url, capturedImage);
      reply.headers.delete("cache-control");
      return reply;
    });
    await expect(
      h.reader.read(h.session, capturedReference),
    ).rejects.toMatchObject({ code: "file_unavailable" });
  });
  it("refuses unsafe image metadata and paths before asking for credentials", async () => {
    const h = setup();
    for (const reference of [
      { ...capturedReference, path: "arbitrary" },
      {
        ...capturedReference,
        metadata: { ...capturedReference.metadata, byteSize: 2097153 },
      },
      {
        ...capturedReference,
        metadata: {
          ...capturedReference.metadata,
          width: 16384,
          height: 16384,
        },
      },
    ])
      await expect(h.reader.read(h.session, reference)).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.credentials).not.toHaveBeenCalled();
  });
});
