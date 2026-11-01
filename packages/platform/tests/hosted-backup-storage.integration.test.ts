import { encodeHostedCatalog } from "@essential-budget/core/backup-catalog";
import {
  Decrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { encryptPortableBytes } from "../src/portable-encryption.js";
import { createHostedBackupStorage } from "../src/server/hosted-backup-storage.js";
import type { SnapshotUploadDescriptor } from "@essential-budget/core/backup-upload";
const id = "00000000-0000-4000-8000-000000000001",
  generationId = "00000000-0000-4000-8000-000000000002";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
let identity: string, recipient: string;
beforeAll(async () => {
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
});
async function fixture(length = 10) {
  const plaintext = new Uint8Array(length).fill(97);
  const encrypted = await encryptPortableBytes({ recipient, plaintext });
  const descriptor: SnapshotUploadDescriptor = {
    id,
    generationId,
    entity: "account",
    offset: 0,
    rows: 0,
    start: { row: 1, byte: 0 },
    next: { row: 1, byte: length },
    plaintextBytes: encrypted.plaintextBytes,
    plaintextSha256: encrypted.plaintextSha256,
    ciphertextBytes: encrypted.ciphertextBytes,
    ciphertextSha256: encrypted.ciphertextSha256,
  };
  return { plaintext, encrypted, descriptor };
}
function responseAt(
  url: string,
  body: ConstructorParameters<typeof Response>[0],
  init: ResponseInit = {},
) {
  const response = new Response(body, init);
  Object.defineProperty(response, "url", { value: url });
  return response;
}
const json = (url: string, body: unknown, status = 200) =>
  responseAt(url, JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const binary = (url: string, bytes: Uint8Array) =>
  responseAt(url, new Uint8Array(bytes).buffer, {
    headers: { "content-type": "application/octet-stream" },
  });
function harness(timeoutMs = 1000) {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const controller = new AbortController();
  const storage = createHostedBackupStorage(
    { ...config, timeoutMs },
    { fetch, now: () => 0 },
    controller.signal,
  );
  return { fetch, controller, storage };
}
describe("bounded immutable hosted backup Storage transport", () => {
  it("stores and independently decrypts catalog ciphertext with live-image references", async () => {
    const page = {
      format: "essential-budget-hosted-page-v1",
      generationId,
      id,
      position: 1,
      nextPage: null,
      entries: [
        {
          kind: "image-reference",
          objectId: generationId,
          metadata: {
            mimeType: "image/png",
            byteSize: 100,
            sha256: "a".repeat(64),
            width: 5,
            height: 5,
          },
        },
      ],
    };
    const plaintext = encodeHostedCatalog(page);
    const encrypted = await encryptPortableBytes({ recipient, plaintext });
    const reference = {
      id,
      generationId,
      ciphertextBytes: encrypted.ciphertextBytes,
      ciphertextSha256: encrypted.ciphertextSha256,
    };
    const h = harness();
    let saved: Uint8Array | undefined;
    h.fetch.mockImplementation(async (url, init) => {
      if (init.method === "POST") {
        expect(init.body).toBeInstanceOf(ArrayBuffer);
        saved = new Uint8Array(init.body as ArrayBuffer);
        return json(url, {
          Key: `eb-backups/${generationId}/${id}.age`,
          Id: id,
        });
      }
      return binary(url, saved!);
    });
    await h.storage.upload(reference, encrypted.ciphertext);
    expect(await h.storage.inspect(reference)).toEqual({
      state: "verified",
      ciphertextBytes: reference.ciphertextBytes,
      ciphertextSha256: reference.ciphertextSha256,
    });
    const reader = new Decrypter();
    reader.addIdentity(identity);
    expect(JSON.parse(await reader.decrypt(saved!, "text"))).toEqual(page);
    saved![saved!.length - 1]! ^= 1;
    expect(await h.storage.inspect(reference)).toEqual({ state: "corrupt" });
    await expect(reader.decrypt(saved!)).rejects.toThrow();
    expect(
      h.fetch.mock.calls.filter(([, request]) => request.method === "POST"),
    ).toHaveLength(1);
  });
  it("uploads owned actual ciphertext to the exact opaque path and verifies downloaded bytes independently", async () => {
    const h = harness(),
      input = await fixture(4194304),
      original = input.encrypted.ciphertext.slice();
    let saved: Uint8Array | undefined;
    h.fetch.mockImplementation(async (url, init) => {
      if (init.method === "POST") {
        expect(init.body).toBeInstanceOf(ArrayBuffer);
        saved = new Uint8Array(init.body as ArrayBuffer);
        return json(url, {
          Key: `eb-backups/${generationId}/${id}.age`,
          Id: id,
        });
      }
      return binary(url, saved!);
    });
    const pending = h.storage.upload(
      input.descriptor,
      input.encrypted.ciphertext,
    );
    input.encrypted.ciphertext.fill(0);
    await pending;
    expect(Buffer.from(saved!).equals(Buffer.from(original))).toBe(true);
    expect(await h.storage.inspect(input.descriptor)).toEqual({
      state: "verified",
      ciphertextBytes: original.length,
      ciphertextSha256: input.descriptor.ciphertextSha256,
    });
    const decrypt = new Decrypter();
    decrypt.addIdentity(identity);
    expect(
      Buffer.from(await decrypt.decrypt(saved!)).equals(
        Buffer.from(input.plaintext),
      ),
    ).toBe(true);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    for (const [url, init] of h.fetch.mock.calls) {
      expect(
        url.startsWith(
          `https://${config.projectReference}.supabase.co/storage/v1/object/`,
        ),
      ).toBe(true);
      const headers = new Headers(init.headers);
      expect(headers.get("apikey")).toBe(config.secretKey);
      expect(headers.has("authorization")).toBe(false);
      expect(init.redirect).toBe("error");
      expect(init.signal?.aborted).toBe(true);
      if (init.method === "POST") {
        expect(headers.get("x-upsert")).toBe("false");
        expect(headers.get("content-type")).toBe("application/octet-stream");
      }
    }
    expect(h.fetch.mock.calls[0]?.[0]).toBe(
      `https://${config.projectReference}.supabase.co/storage/v1/object/eb-backups/${generationId}/${id}.age`,
    );
    expect(h.fetch.mock.calls[1]?.[0]).toBe(
      `https://${config.projectReference}.supabase.co/storage/v1/object/authenticated/eb-backups/${generationId}/${id}.age`,
    );
  });
  it("rejects malformed or changed inputs before any credential-bearing request", async () => {
    const h = harness(),
      input = await fixture();
    for (const descriptor of [
      null,
      { ...input.descriptor, id: "../outside" },
      { ...input.descriptor, extra: true },
    ]) {
      await expect(
        h.storage.upload(descriptor, input.encrypted.ciphertext),
      ).rejects.toThrow("invalid_input");
      await expect(h.storage.inspect(descriptor)).rejects.toThrow(
        "invalid_input",
      );
    }
    const altered = input.encrypted.ciphertext.slice();
    altered[altered.length - 1] = (altered[altered.length - 1] ?? 0) ^ 1;
    await expect(h.storage.upload(input.descriptor, altered)).rejects.toThrow(
      "invalid_input",
    );
    expect(h.fetch).not.toHaveBeenCalled();
    expect(() =>
      createHostedBackupStorage(
        { ...config, projectReference: "example.invalid" },
        { fetch: h.fetch, now: () => 0 },
        h.controller.signal,
      ),
    ).toThrow("invalid_input");
  });
  it("distinguishes acknowledgement from actual stored-byte verification", async () => {
    const h = harness(),
      input = await fixture();
    h.fetch.mockImplementation(async (url, init) =>
      init.method === "POST"
        ? json(url, { Key: `eb-backups/${generationId}/${id}.age` })
        : json(url, { code: "NoSuchKey" }, 404),
    );
    await h.storage.upload(input.descriptor, input.encrypted.ciphertext);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(await h.storage.inspect(input.descriptor)).toEqual({
      state: "absent",
    });
    h.fetch.mockImplementation(async (url) =>
      json(url, { Key: `eb-backups/${id}/${id}.age` }),
    );
    await expect(
      h.storage.upload(input.descriptor, input.encrypted.ciphertext),
    ).rejects.toThrow("transport_outcome_unknown");
  });
  it("reports exact corrupt bytes without claiming valid metadata proves the object", async () => {
    const input = await fixture();
    const changed = input.encrypted.ciphertext.slice();
    changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1;
    const header = input.encrypted.ciphertext.slice();
    header[0] = 0;
    for (const bytes of [
      changed,
      header,
      input.encrypted.ciphertext.subarray(1),
      new Uint8Array(),
    ]) {
      const h = harness();
      h.fetch.mockImplementation(async (url) => binary(url, bytes));
      expect(await h.storage.inspect(input.descriptor)).toEqual({
        state: "corrupt",
      });
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("accepts specific object absence and refuses ambiguous missing-bucket or authorization responses", async () => {
    const input = await fixture();
    for (const [status, body] of [
      [400, { statusCode: "404", error: "not_found" }],
      [404, { code: "NoSuchKey" }],
    ] as const) {
      const h = harness();
      h.fetch.mockImplementation(async (url) => json(url, body, status));
      expect(await h.storage.inspect(input.descriptor)).toEqual({
        state: "absent",
      });
    }
    for (const [status, body] of [
      [404, { code: "NoSuchBucket" }],
      [404, {}],
      [404, { code: "NoSuchKey", statusCode: 403 }],
      [403, { code: "NoSuchKey" }],
      [400, { message: "Not found" }],
    ] as const) {
      const h = harness();
      h.fetch.mockImplementation(async (url) => json(url, body, status));
      await expect(h.storage.inspect(input.descriptor)).rejects.toThrow(
        "transport_outcome_unknown",
      );
    }
  });
  it("never repeats an uncertain upload and can independently reconcile its stored object", async () => {
    const h = harness(),
      input = await fixture();
    let saved: Uint8Array | undefined;
    h.fetch.mockImplementation(async (url, init) => {
      if (init.method === "POST") {
        saved = new Uint8Array(init.body as ArrayBuffer);
        throw new Error("synthetic private provider failure");
      }
      return binary(url, saved!);
    });
    await expect(
      h.storage.upload(input.descriptor, input.encrypted.ciphertext),
    ).rejects.toThrow(/^transport_outcome_unknown$/);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect((await h.storage.inspect(input.descriptor)).state).toBe("verified");
    expect(h.fetch.mock.calls.map(([, init]) => init.method)).toEqual([
      "POST",
      "GET",
    ]);
  });
  it("rejects redirects, changed origins, wrong MIME and oversized body declarations with cleanup", async () => {
    const input = await fixture();
    for (const kind of [
      "redirect",
      "changed",
      "mime",
      "length",
      "overflow",
      "error",
    ]) {
      const h = harness(30),
        cancel = vi.fn();
      h.fetch.mockImplementation(async (url) =>
        responseAt(
          kind === "changed" ? "https://example.invalid/" : url,
          new ReadableStream<Uint8Array>({
            start(c) {
              if (kind === "overflow") c.enqueue(new Uint8Array(4195513));
            },
            cancel,
          }),
          {
            status: kind === "redirect" ? 302 : kind === "error" ? 503 : 200,
            headers: {
              "content-type":
                kind === "mime" ? "text/html" : "application/octet-stream",
              ...(kind === "length" ? { "content-length": "4195513" } : {}),
            },
          },
        ),
      );
      await expect(h.storage.inspect(input.descriptor)).rejects.toThrow(
        "transport_outcome_unknown",
      );
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(h.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("bounds stalled bodies and cancels late responses without replaying uploads", async () => {
    const input = await fixture(),
      waiting = harness(10),
      cancel = vi.fn();
    waiting.fetch.mockImplementation(async (url) =>
      responseAt(url, new ReadableStream<Uint8Array>({ cancel }), {
        headers: { "content-type": "application/octet-stream" },
      }),
    );
    await expect(waiting.storage.inspect(input.descriptor)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    const late = harness(10);
    let finish: (response: Response) => void = () => {};
    let target = "";
    const lateCancel = vi.fn();
    late.fetch.mockImplementation((url) => {
      target = url;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    await expect(
      late.storage.upload(input.descriptor, input.encrypted.ciphertext),
    ).rejects.toThrow("transport_outcome_unknown");
    finish(
      responseAt(
        target,
        new ReadableStream<Uint8Array>({ cancel: lateCancel }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(lateCancel).toHaveBeenCalledTimes(1);
    expect(late.fetch).toHaveBeenCalledTimes(1);
  });
  it("cancels before dispatch and during owned-byte validation without exposing raw errors", async () => {
    const input = await fixture(),
      before = harness();
    before.controller.abort();
    await expect(
      before.storage.upload(input.descriptor, input.encrypted.ciphertext),
    ).rejects.toThrow("transport_outcome_unknown");
    await expect(before.storage.inspect(input.descriptor)).rejects.toThrow(
      "transport_outcome_unknown",
    );
    expect(before.fetch).not.toHaveBeenCalled();
    const during = harness();
    const pending = during.storage.upload(
      input.descriptor,
      input.encrypted.ciphertext,
    );
    during.controller.abort();
    await expect(pending).rejects.toThrow(/^transport_outcome_unknown$/);
    expect(during.fetch).not.toHaveBeenCalled();
  });
  it("interrupts uncooperative fetch and observes eventual rejection", async () => {
    const input = await fixture(),
      h = harness();
    let reject: (error: Error) => void = () => {};
    h.fetch.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const pending = h.storage.inspect(input.descriptor);
    h.controller.abort();
    await expect(pending).rejects.toThrow("transport_outcome_unknown");
    reject(new Error("late synthetic private failure"));
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
});
