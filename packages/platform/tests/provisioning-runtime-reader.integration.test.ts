import { expect, it } from "vitest";
import { z } from "zod";
import type { HostedFunctionRuntimeObservation } from "@essential-budget/core/hosted-function-runtime";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import { createProvisioningRuntimeReader as create } from "../src/server/provisioning-runtime-reader.js";
import { createHostedServiceExchange } from "../src/server/hosted-service-exchange.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import { provisioningFunctionStageRead } from "../src/provisioning-function-stage-sql.js";
import {
  stageBuild,
  completeStage,
  publishedFunctions,
  origin,
  record,
  credential,
} from "./provisioning-function-stage-fixture.js";
import { currentProject } from "./provisioning-migration-fixture.js";
const signal = () => new AbortController().signal;
const publishableKey = "sb_publishable_" + "p".repeat(32),
  secretKey = "sb_secret_" + "s".repeat(32),
  fingerprint = "c".repeat(64);
const uuid = (index: number) =>
  "00000000-0000-4000-8000-" + String(index).padStart(12, "0");
function original() {
  const value = completeStage();
  return {
    ...value,
    stages: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }, index) => [
        service,
        {
          ...value.stages[service],
          receipt: { ...value.stages[service].receipt!, id: uuid(index + 100) },
        },
      ]),
    ),
  };
}
const querySchema = z.object({
  query: z.string(),
  read_only: z.literal(true),
  parameters: z.array(z.string()),
});
function fixture(configuration: unknown = {}) {
  const owner = new AbortController(),
    base = stageBuild(),
    build = {
      ...base,
      runtime: { format: 1, fingerprint, manifest: base.functions },
    },
    calls: { url: string; init: RequestInit }[] = [];
  const onOriginal: (init: RequestInit) => Promise<void> = async () => {},
    onProbe: (
      service: string,
      init: RequestInit,
    ) => Promise<void> = async () => {};
  const state = {
    stage: original() as unknown,
    origin: { ...origin },
    functions: publishedFunctions().map((value, index) => ({
      ...value,
      id: uuid(index + 100),
    })) as unknown,
    keys: [
      { name: "default", type: "publishable", api_key: publishableKey },
      { name: "default", type: "secret", api_key: secretKey },
    ],
    functionsReads: 0,
    keyReads: 0,
    probes: 0,
    nonces: 0,
    nonceMode: "fresh",
    functionStatus: 200,
    keyStatus: 200,
    runtimeStatus: 200,
    reply: undefined as unknown,
    transform: (value: HostedFunctionRuntimeObservation): unknown => value,
    raw: undefined as string | undefined,
    redirected: false,
    wrongUrl: false,
    onFunctions: async () => {},
    onKeys: async () => {},
    onOriginal,
    onProbe,
  };
  const effects = {
    randomUUID() {
      state.nonces++;
      return state.nonceMode === "bad"
        ? "bad"
        : uuid(state.nonceMode === "repeat" ? 200 : state.nonces + 200);
    },
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push({ url, init });
      let value: unknown,
        status = 200;
      if (url.includes(".supabase.co/functions/v1/")) {
        const entry = hostedFunctionCatalog.find(({ slug }) =>
          url.endsWith("/" + slug + "/__eb_runtime"),
        )!;
        expect(entry).toBeDefined();
        state.probes++;
        await state.onProbe(entry.service, init);
        value =
          state.reply === undefined
            ? state.transform({
                format: 1,
                service: entry.service,
                fingerprint,
                projectReference: record.project.reference,
                functionId: uuid(hostedFunctionCatalog.indexOf(entry) + 100),
                version: 1,
                nonce: new Headers(init.headers).get("x-eb-runtime-nonce")!,
              })
            : state.reply;
        const response =
          state.raw === undefined
            ? Response.json(value, { status: state.runtimeStatus })
            : new Response(state.raw, {
                status: state.runtimeStatus,
                headers: { "content-type": "application/json" },
              });
        Object.defineProperty(response, "url", {
          value: state.wrongUrl ? "https://example.invalid" : url,
        });
        if (state.redirected)
          Object.defineProperty(response, "redirected", { value: true });
        return response;
      }
      if (url.endsWith("/functions")) {
        state.functionsReads++;
        await state.onFunctions();
        value = state.functions;
        status = state.functionStatus;
      } else if (url.endsWith("/api-keys?reveal=true")) {
        state.keyReads++;
        await state.onKeys();
        value = state.keys;
        status = state.keyStatus;
      } else if (init.method === "GET") value = currentProject;
      else {
        const query = querySchema.parse(JSON.parse(String(init.body)));
        status = 201;
        if (query.query === provisioningOriginRead) {
          await state.onOriginal(init);
          value = [
            {
              format: 1,
              origin_id: state.origin.originId,
              created_at: state.origin.createdAt,
              intent: state.origin.intent,
              project: state.origin.project,
            },
          ];
        } else {
          expect(query.query).toBe(provisioningFunctionStageRead);
          value = [{ stage: state.stage, empty: state.stage === null }];
        }
      }
      const response = Response.json(value, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const reader = create(build, configuration, effects, owner.signal);
  return {
    owner,
    build,
    state,
    calls,
    effects,
    reader,
    read: (caller = signal()) => reader.read(original(), credential, caller),
  };
}
it("reads current original/keys/metadata around all ten private probes without writes or secret-bearing results", async () => {
  const f = fixture(),
    result = await f.read();
  expect(result.origin).toEqual(origin);
  expect(result.stage).toEqual(original());
  expect(result.functions).toHaveLength(10);
  expect(f.state.probes).toBe(10);
  expect(f.state.functionsReads).toBe(2);
  expect(f.state.keyReads).toBe(2);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.functions)).toBe(true);
  expect(new Set(result.functions.map((value) => value.nonce)).size).toBe(10);
  for (const secret of [secretKey, publishableKey, credential.managementToken])
    expect(JSON.stringify(result)).not.toContain(secret);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  const probes = f.calls.filter((call) => call.url.includes(".supabase.co/"));
  for (const call of probes) {
    expect(call.init).toMatchObject({
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
    });
    expect(new Headers(call.init.headers).get("apikey")).toBe(secretKey);
    expect(new Headers(call.init.headers).get("authorization")).toBeNull();
    expect(call.init.body).toBeUndefined();
  }
});
it("starts independent probes concurrently before requesting the final metadata snapshot", async () => {
  const f = fixture();
  let release!: () => void, started!: () => void;
  const gate = new Promise<void>((resolve) => {
      release = resolve;
    }),
    allStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
  f.state.onProbe = async () => {
    if (f.state.probes === 10) started();
    await gate;
  };
  const pending = f.read();
  await allStarted;
  expect(f.state.functionsReads).toBe(1);
  expect(f.state.keyReads).toBe(1);
  release();
  expect((await pending).functions).toHaveLength(10);
});
it("captures build, effects and credentials before external mutation", async () => {
  const f = fixture(),
    token = { ...credential };
  f.build.runtime.fingerprint = "d".repeat(64);
  f.build.functions.functions[0]!.sha256 = "d".repeat(64);
  f.state.onKeys = async () => {
    token.managementToken = "changed";
    f.effects.randomUUID = () => "bad";
    f.effects.fetch = async () => {
      throw new Error("replaced");
    };
  };
  expect(
    (await f.reader.read(original(), token, signal())).functions[0]!
      .fingerprint,
  ).toBe(fingerprint);
  expect(
    f.calls
      .filter((call) => call.url.startsWith("https://api.supabase.com/"))
      .every(
        (call) =>
          new Headers(call.init.headers).get("authorization") ===
          "Bearer " + credential.managementToken,
      ),
  ).toBe(true);
});
it("requires this build's exact runtime/artifact binding before I/O", async () => {
  const f = fixture(),
    stage = original();
  await expect(
    f.reader.read(
      {
        ...stage,
        intent: {
          ...stage.intent,
          manifest: {
            ...stage.intent.manifest,
            functions: stage.intent.manifest.functions.map((value) => ({
              ...value,
              byteSize: value.byteSize + 1,
            })),
          },
        },
      },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(0);
  expect(() =>
    create(
      {
        ...f.build,
        runtime: {
          ...f.build.runtime,
          manifest: { ...f.build.functions, functions: [] },
        },
      },
      {},
      f.effects,
      signal(),
    ),
  ).toThrow();
});
it.each([
  "missing stage",
  "missing function",
  "unknown metadata",
  "diverged metadata",
] as const)("%s cannot start runtime probes", async (kind) => {
  const f = fixture();
  if (kind === "missing stage") f.state.stage = null;
  else if (kind === "missing function") f.state.functions = [];
  else
    f.state.functions = publishedFunctions().map((value, index) => ({
      ...value,
      id: uuid(index + 100),
      ...(kind === "unknown metadata" ? { verify_jwt: null } : { version: 2 }),
    }));
  await expect(f.read()).rejects.toThrow(
    kind === "missing stage" ? "not_found" : "recovery_required",
  );
  expect(f.state.probes).toBe(0);
});
it.each(["bad", "repeat"] as const)(
  "%s generated nonces cannot start runtime probes",
  async (kind) => {
    const f = fixture();
    f.state.nonceMode = kind;
    await expect(f.read()).rejects.toThrow("invalid_input");
    expect(f.state.probes).toBe(0);
  },
);
it.each(["origin", "metadata", "secret", "publishable"] as const)(
  "a changed final %s prevents successful observation delivery",
  async (kind) => {
    const f = fixture();
    f.state.onFunctions = async () => {
      if (f.state.functionsReads !== 2) return;
      if (kind === "origin") f.state.origin.originId = uuid(999);
      else if (kind === "metadata") f.state.functions = [];
      else
        f.state.keys = f.state.keys.map((value) =>
          value.type === (kind === "secret" ? "secret" : "publishable")
            ? { ...value, api_key: "sb_" + value.type + "_" + "r".repeat(32) }
            : value,
        );
    };
    await expect(f.read()).rejects.toThrow(
      kind === "origin" ? "duplicate_request_mismatch" : "recovery_required",
    );
    expect(f.state.probes).toBe(10);
  },
);
it("keeps transformed observations private to their own concurrent requests", async () => {
  const f = fixture(),
    observed: HostedFunctionRuntimeObservation[] = [];
  f.state.transform = (value) => {
    observed.push(value);
    return { ...value };
  };
  const result = await f.read();
  expect(observed).toHaveLength(10);
  expect(new Set(observed.map((value) => value.service)).size).toBe(10);
  expect(result.functions).toEqual(observed);
});
it.each([
  "fingerprint",
  "nonce",
  "version",
  "service",
  "project",
  "function",
] as const)("mismatched runtime %s cannot be accepted", async (kind) => {
  const f = fixture();
  f.state.transform = (value) => {
    if (value.service !== "images") return value;
    return {
      ...value,
      ...(kind === "service" ? { service: "image-cleanup" } : {}),
      ...(kind === "fingerprint" ? { fingerprint: "d".repeat(64) } : {}),
      ...(kind === "project" ? { projectReference: "b".repeat(20) } : {}),
      ...(kind === "function" ? { functionId: uuid(999) } : {}),
      ...(kind === "version" ? { version: 2 } : {}),
      ...(kind === "nonce" ? { nonce: uuid(999) } : {}),
    };
  };
  await expect(f.read()).rejects.toThrow("recovery_required");
  expect(f.state.functionsReads).toBe(1);
});
it.each([
  "redirected",
  "wrong URL",
  "malformed JSON",
  "oversized",
  "malformed shape",
] as const)("%s runtime replies remain bounded failures", async (kind) => {
  const f = fixture();
  if (kind === "redirected") f.state.redirected = true;
  if (kind === "wrong URL") f.state.wrongUrl = true;
  if (kind === "malformed JSON") f.state.raw = "{";
  if (kind === "oversized") f.state.raw = JSON.stringify("x".repeat(4097));
  if (kind === "malformed shape") f.state.reply = {};
  await expect(f.read()).rejects.toThrow(
    kind === "malformed shape" ? "capability_unavailable" : "retry_later",
  );
});
it.each([
  [401, "capability_unavailable"],
  [403, "capability_unavailable"],
  [404, "capability_unavailable"],
  [405, "capability_unavailable"],
  [409, "recovery_required"],
  [429, "retry_later"],
  [500, "retry_later"],
  [503, "capability_unavailable"],
] as const)(
  "runtime status %s returns only its stable failure",
  async (status, code) => {
    const f = fixture();
    f.state.runtimeStatus = status;
    f.state.reply = { message: secretKey, token: credential.managementToken };
    await expect(f.read()).rejects.toThrow(new RegExp("^" + code + "$"));
  },
);
it("a stalled runtime response expires without a final metadata read", async () => {
  const f = fixture({ timeoutMs: 20 });
  f.state.onProbe = () => new Promise<void>(() => {});
  await expect(f.read()).rejects.toThrow("retry_later");
  expect(f.state.functionsReads).toBe(1);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it.each(["caller", "owner"] as const)(
  "%s retirement suppresses in-flight runtime results",
  async (kind) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onProbe = async () => {
      (kind === "caller" ? caller : f.owner).abort();
    };
    await expect(f.read(caller.signal)).rejects.toThrow("cancelled");
    expect(f.state.functionsReads).toBe(1);
  },
);
it("retirement during final transport cleanup suppresses the complete result", async () => {
  const f = fixture();
  f.state.onOriginal = async (init) => {
    if (f.state.probes === 10)
      init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(f.read()).rejects.toThrow("cancelled");
});
it("another read uses fresh nonces and fresh metadata rather than cached readiness", async () => {
  const f = fixture(),
    first = await f.read(),
    second = await f.read();
  expect(
    new Set(
      [...first.functions, ...second.functions].map((value) => value.nonce),
    ).size,
  ).toBe(20);
  expect(f.state.functionsReads).toBe(4);
  expect(f.state.keyReads).toBe(4);
});
it("runtime exchange refuses methods, bodies, upload flags and user-token substitution before fetch", async () => {
  let calls = 0;
  const exchange = createHostedServiceExchange(
    { projectReference: record.project.reference, publishableKey, secretKey },
    {
      fetch: async () => {
        calls++;
        return Response.json({});
      },
      now: Date.now,
    },
    signal(),
  );
  const request = {
    url: `https://${record.project.reference}.supabase.co/functions/v1/eb-images/__eb_runtime`,
    method: "GET" as const,
    response: {
      kind: "function-runtime" as const,
      service: "images" as const,
      nonce: uuid(200),
    },
  };
  for (const change of [
    { method: "POST" as const },
    { body: "{}" },
    { contentType: "application/json" as const },
    { immutableUpload: true as const },
    { userToken: "synthetic.token.value" },
    { url: request.url.replace("eb-images", "instance-admission") },
  ])
    await expect(exchange.send({ ...request, ...change })).rejects.toThrow(
      "invalid_input",
    );
  expect(calls).toBe(0);
});
