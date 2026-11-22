import { expect, it } from "vitest";
import { createProvisioningKeyReader as create } from "../src/server/provisioning-key-reader.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import {
  currentProject,
  origin,
  record,
  credential,
  intent,
} from "./provisioning-migration-fixture.js";
const signal = () => new AbortController().signal;
const publishableKey = "sb_publishable_" + "p".repeat(32),
  secretKey = "sb_secret_" + "s".repeat(32);
function fixture(configuration: unknown = {}) {
  const owner = new AbortController(),
    calls: { url: string; init: RequestInit }[] = [];
  const state = {
    keys: [
      { name: "default", type: "publishable", api_key: publishableKey },
      { name: "default", type: "secret", api_key: secretKey },
      { name: "other", type: "secret", api_key: "unrelated-private-key" },
    ] as unknown,
    origin: { ...origin },
    project: { ...currentProject },
    keyStatus: 200,
    projectStatus: 200,
    onKeys: async () => {},
    onOriginal: async () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push({ url, init });
      let result: unknown, status: number;
      if (url.endsWith("/api-keys?reveal=true")) {
        await state.onKeys();
        result = state.keys;
        status = state.keyStatus;
      } else if (init.method === "POST") {
        await state.onOriginal();
        const body = JSON.parse(String(init.body)) as {
          query: unknown;
          read_only: unknown;
        };
        expect(body.query).toBe(provisioningOriginRead);
        expect(body.read_only).toBe(true);
        result = [
          {
            format: 1,
            origin_id: state.origin.originId,
            created_at: state.origin.createdAt,
            intent: state.origin.intent,
            project: state.origin.project,
          },
        ];
        status = 201;
      } else {
        result = state.project;
        status = state.projectStatus;
      }
      const response = Response.json(result, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  return {
    owner,
    calls,
    state,
    effects,
    reader: create(intent.buildId, configuration, effects, owner.signal),
    renew: () => create(intent.buildId, configuration, effects, owner.signal),
  };
}
it("reads current project, protected original and default key material concurrently without writes", async () => {
  const f = fixture(),
    pending = f.reader.read(origin, record, credential, signal());
  expect(f.calls).toHaveLength(3);
  const result = await pending;
  expect(result).toEqual({ origin, keys: { publishableKey, secretKey } });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.keys)).toBe(true);
  expect(JSON.stringify(result)).not.toContain("unrelated-private-key");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  expect(
    f.calls.every(
      (call) =>
        call.init.method === "GET" || call.url.endsWith("/database/query"),
    ),
  ).toBe(true);
  const request = f.calls.find((call) =>
    call.url.endsWith("/api-keys?reveal=true"),
  )!;
  expect(request.url).toBe(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/api-keys?reveal=true",
  );
  expect(request.init).toMatchObject({
    method: "GET",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
});
it("captures credentials, original inputs and fetch before asynchronous work", async () => {
  const f = fixture(),
    target = structuredClone(record),
    expected = structuredClone(origin),
    token = { ...credential };
  f.state.onKeys = async () => {
    target.project.reference = "bcdefghijklmnopqrstu";
    expected.originId = "00000000-0000-4000-8000-000000000004";
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replacement");
    };
  };
  expect((await f.reader.read(expected, target, token, signal())).keys).toEqual(
    { publishableKey, secretKey },
  );
  expect(
    f.calls.every(
      (call) =>
        new Headers(call.init.headers).get("Authorization") ===
        "Bearer " + credential.managementToken,
    ),
  ).toBe(true);
});
it("reacquires rotated material on every read without a key cache", async () => {
  const f = fixture();
  await f.reader.read(origin, record, credential, signal());
  const replacement = "sb_secret_" + "r".repeat(32);
  f.state.keys = [
    { name: "default", type: "publishable", api_key: publishableKey },
    { name: "default", type: "secret", api_key: replacement },
  ];
  expect(
    (await f.reader.read(origin, record, credential, signal())).keys.secretKey,
  ).toBe(replacement);
  expect(f.calls).toHaveLength(6);
});
it.each(["origin-id", "origin-time", "project", "build"] as const)(
  "refuses changed %s before returning any material",
  async (kind) => {
    const f = fixture();
    if (kind === "origin-id")
      f.state.origin.originId = "00000000-0000-4000-8000-000000000004";
    if (kind === "origin-time")
      f.state.origin.createdAt = "2026-11-17T12:00:00.000Z";
    if (kind === "project") f.state.project.name = "different";
    const reader =
      kind === "build"
        ? create("c".repeat(64), {}, f.effects, f.owner.signal)
        : f.reader;
    await expect(
      reader.read(origin, record, credential, signal()),
    ).rejects.toThrow(
      kind === "project" ? "invalid_input" : "duplicate_request_mismatch",
    );
    if (kind === "build") expect(f.calls).toHaveLength(0);
  },
);
it.each([
  [401, "denied"],
  [403, "denied"],
  [429, "retry_later"],
  [500, "retry_later"],
  [404, "not_found"],
] as const)(
  "projects key endpoint status %s without response details",
  async (status, expected) => {
    const f = fixture();
    f.state.keyStatus = status;
    f.state.keys = {
      message: secretKey,
      management: credential.managementToken,
    };
    await expect(
      f.reader.read(origin, record, credential, signal()),
    ).rejects.toThrow(new RegExp("^" + expected + "$"));
    expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  },
);
it("refuses denied project authority even if the key read succeeds", async () => {
  const f = fixture();
  f.state.projectStatus = 403;
  await expect(
    f.reader.read(origin, record, credential, signal()),
  ).rejects.toThrow("denied");
});
it("bounds a stalled key read and retires its completed authority siblings", async () => {
  const f = fixture({ timeoutMs: 20 });
  f.state.onKeys = () => new Promise(() => {});
  await expect(
    f.reader.read(origin, record, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("retiring original authority stops a pending key read", async () => {
  const f = fixture();
  f.state.onKeys = () => new Promise(() => {});
  f.state.onOriginal = async () => {
    f.owner.abort();
  };
  await expect(
    f.reader.read(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it.each(["caller", "owner"] as const)(
  "%s retirement after key delivery prevents a late result",
  async (which) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onKeys = async () => {
      (which === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.reader.read(origin, record, credential, caller.signal),
    ).rejects.toThrow("cancelled");
  },
);
it("checks owner retirement after outer HTTP cleanup before returning secrets", async () => {
  const f = fixture();
  f.state.onKeys = async () => {
    f.calls
      .at(-1)!
      .init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(
    f.reader.read(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
});
it("never returns raw malformed or ambiguous key responses", async () => {
  const f = fixture();
  f.state.keys = { value: secretKey };
  await expect(
    f.reader.read(origin, record, credential, signal()),
  ).rejects.toThrow(/^capability_unavailable$/);
  f.state.keys = [];
  await expect(
    f.reader.read(origin, record, credential, signal()),
  ).rejects.toThrow(/^recovery_required$/);
});
it("already retired owners and unclaimed targets perform no requests", async () => {
  const f = fixture();
  await expect(
    f.reader.read(
      { ...origin, intent: null, project: null },
      record,
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  f.owner.abort();
  await expect(
    f.reader.read(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
});
it("refuses redirected key responses even when their body contains valid keys", async () => {
  const f = fixture(),
    fetch = f.effects.fetch;
  f.effects.fetch = async (url, init) => {
    const response = await fetch(url, init);
    if (url.includes("api-keys"))
      Object.defineProperty(response, "redirected", { value: true });
    return response;
  };
  await expect(
    f.renew().read(origin, record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
});
