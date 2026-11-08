import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHostedRestoreImages } from "../src/hosted-restore-images.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { platformError } from "@essential-budget/core/errors";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const request = { stageId: id(1), sourceObjectId: id(2) },
  image = { bytes, mimeType: "image/png" as const };
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id(4),
};
const origin = `https://${config.projectReference}.supabase.co`,
  endpoint = `${origin}/functions/v1/eb-restore-image`;
const now = Date.parse("2026-01-02T03:00:00.000Z");
const token = `${btoa(JSON.stringify({ alg: "ES256", typ: "JWT" }))}.${btoa(JSON.stringify({ role: "authenticated", sub: id(4), session_id: id(4), aud: "authenticated", iss: `${origin}/auth/v1` })).replaceAll("=", "")}.signature`;
const work = {
  ...request,
  state: "image-verified",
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
const ready = {
  state: "ready",
  mode: "hosted",
  instanceId: id(6),
  user: { id: id(4), email: null },
  instanceRole: "member",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
function reply(value: unknown = work, status = 200) {
  const response = Response.json(value, {
    status,
    headers: { "cache-control": "no-store" },
  });
  Object.defineProperty(response, "url", { value: endpoint });
  return response;
}
function setup(mode: "hosted" | "local" = "hosted") {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(6), mode }),
    session = scope.bind(connection, { ...ready, mode });
  const fetch = vi.fn<Parameters<typeof createHostedRestoreImages>[0]["fetch"]>(
    async () => reply(),
  );
  const credentials = vi.fn(async () => ({
    accessToken: token,
    userId: id(4),
  }));
  const images = createHostedRestoreImages({
    connection,
    scope,
    configuration: config,
    fetch,
    credentials,
    now: () => now,
  });
  return { scope, connection, session, fetch, credentials, images };
}
afterEach(() => vi.useRealTimers());
describe("session-scoped restored image upload", () => {
  it("sends immutable bounded bytes with authenticated identifiers and validates committed metadata", async () => {
    const h = setup(),
      source = bytes.slice(),
      pending = h.images.upload(h.session, request, {
        ...image,
        bytes: source,
      });
    source.fill(0);
    expect(await pending).toEqual(work);
    const [url, init] = h.fetch.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(new Uint8Array(init.body as ArrayBuffer)).toEqual(bytes);
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    expect(new Headers(init.headers).get("authorization")).toBe(
      `Bearer ${token}`,
    );
    expect(new Headers(init.headers).get("x-eb-restore-stage")).toBe(
      request.stageId,
    );
    expect(init.signal?.aborted).toBe(true);
  });
  it("rejects invalid identifiers, corrupt bytes, oversized images and unavailable local execution before transport", async () => {
    const h = setup();
    await expect(
      h.images.upload(h.session, { ...request, stageId: "bad" }, image),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.images.upload(h.session, request, {
        ...image,
        bytes: new Uint8Array(2 * 1024 * 1024 + 1),
      }),
    ).rejects.toMatchObject({ code: "image_size" });
    await expect(
      h.images.upload(h.session, request, {
        ...image,
        bytes: new Uint8Array(),
      }),
    ).rejects.toMatchObject({ code: "image_size" });
    const corrupt = bytes.slice();
    corrupt[0] = 0;
    await expect(
      h.images.upload(h.session, request, { ...image, bytes: corrupt }),
    ).rejects.toMatchObject({ code: "invalid_image" });
    const local = setup("local");
    await expect(
      local.images.upload(local.session, request, image),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(local.fetch).not.toHaveBeenCalled();
    expect(h.credentials).not.toHaveBeenCalled();
  });
  it("keeps mismatched, incomplete and expired replies uncertain", async () => {
    const h = setup();
    for (const value of [
      {},
      { ...work, state: "image-reserved" },
      { ...work, stageId: id(7) },
      { ...work, sourceObjectId: id(7) },
      { ...work, leaseExpiresAt: new Date(now).toISOString() },
      { ...work, metadata: { ...work.metadata, sha256: "b".repeat(64) } },
      { ...work, metadata: { ...work.metadata, byteSize: bytes.length + 1 } },
      { ...work, metadata: { ...work.metadata, mimeType: "image/jpeg" } },
    ]) {
      h.fetch.mockImplementation(async () => reply(value));
      await expect(
        h.images.upload(h.session, request, image),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    }
    h.fetch.mockImplementation(async () => reply());
    expect(await h.images.upload(h.session, request, image)).toEqual(work);
  });
  it("preserves known service refusals and treats malformed responses as uncertain", async () => {
    const h = setup();
    h.fetch.mockImplementation(async () => reply(platformError("denied"), 403));
    await expect(
      h.images.upload(h.session, request, image),
    ).rejects.toMatchObject({ code: "denied" });
    for (const response of [reply({}, 500), reply(), reply(), reply()]) {
      const index = h.fetch.mock.calls.length;
      if (index === 2) response.headers.delete("cache-control");
      if (index === 3) response.headers.set("content-type", "text/html");
      if (index === 4)
        Object.defineProperty(response, "redirected", { value: true });
      h.fetch.mockImplementation(async () => response);
      await expect(
        h.images.upload(h.session, request, image),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    }
  });
  it("cancels undispatched work and marks a dispatched upload uncertain on sign-out", async () => {
    const h = setup(),
      before = new AbortController();
    before.abort();
    await expect(
      h.images.upload(h.session, request, image, { signal: before.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.fetch).not.toHaveBeenCalled();
    h.fetch.mockImplementation(() => new Promise(() => {}));
    const pending = h.images.upload(h.session, request, image);
    const checked = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect.poll(() => h.fetch.mock.calls.length).toBe(1);
    h.scope.clear();
    await checked;
    expect(h.fetch.mock.calls[0]![1].signal?.aborted).toBe(true);
    await expect(
      h.images.upload(h.session, request, image),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("times out with exact retry input and releases its admission slot", async () => {
    const h = setup();
    h.fetch.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    const pending = h.images.upload(h.session, request, image);
    const checked = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    // Real digest completion precedes the bounded fetch; advance only after dispatch.
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(10000);
    await checked;
    h.fetch.mockImplementation(async () => reply());
    expect(await h.images.upload(h.session, request, image)).toEqual(work);
    expect(
      h.fetch.mock.calls.map(([, init]) =>
        new Headers(init.headers).get("x-eb-source-object"),
      ),
    ).toEqual([id(2), id(2)]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
