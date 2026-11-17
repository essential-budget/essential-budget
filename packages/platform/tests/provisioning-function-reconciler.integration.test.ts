import { expect, it } from "vitest";
import { z } from "zod";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import {
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observe,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { createProvisioningFunctionReconciler as create } from "../src/provisioning-function-reconciler.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import { provisioningFunctionStageRead } from "../src/provisioning-function-stage-sql.js";
import {
  stageBuild,
  stageIntent,
  stageReceipt,
  origin,
  record,
  credential,
} from "./provisioning-function-stage-fixture.js";
import { currentProject } from "./provisioning-migration-fixture.js";
const signal = () => new AbortController().signal;
function complete() {
  let value = prepare(stageIntent());
  for (const { service } of hostedFunctionCatalog)
    value = observe(dispatch(value, service), stageReceipt(service));
  return value;
}
function rows() {
  return hostedFunctionCatalog.map(({ service, slug, verifyJwt }) => ({
    id: stageReceipt(service).id,
    slug,
    name: "discarded label",
    status: "ACTIVE",
    version: 1,
    created_at: 0,
    updated_at: 1000,
    verify_jwt: verifyJwt,
    entrypoint_path: "index.js",
    import_map: false,
    import_map_path: null,
    ezbr_sha256: stageReceipt(service).bundleSha256,
  }));
}
const querySchema = z.object({
  query: z.string(),
  read_only: z.literal(true),
  parameters: z.array(z.string()),
});
function fixture(configuration: unknown = {}) {
  const owner = new AbortController(),
    build = stageBuild(),
    calls: { url: string; init: RequestInit }[] = [];
  const state = {
    stage: complete() as unknown,
    origin: [
      {
        format: 1,
        origin_id: origin.originId,
        created_at: origin.createdAt,
        intent: record.intent,
        project: record.project,
      },
    ] as unknown,
    functions: rows() as unknown,
    projectStatus: 200,
    onFunctions: async () => {},
    onProject: async () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push({ url, init });
      let result: unknown,
        status = 200;
      if (url.endsWith("/functions")) {
        await state.onFunctions();
        result = state.functions;
      } else if (init.method === "GET") {
        await state.onProject();
        result = currentProject;
        status = state.projectStatus;
      } else {
        const body = querySchema.parse(JSON.parse(String(init.body)));
        status = 201;
        if (body.query === provisioningOriginRead) result = state.origin;
        else {
          expect(body.query).toBe(provisioningFunctionStageRead);
          result = [{ stage: state.stage, empty: state.stage === null }];
        }
      }
      const response = Response.json(result, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  return {
    owner,
    build,
    calls,
    state,
    effects,
    reader: create(build, configuration, effects, owner.signal),
  };
}
it("starts independent original and function reads concurrently and returns a complete immutable comparison without writing", async () => {
  const f = fixture(),
    pending = f.reader.read(stageIntent(), credential, signal());
  expect(f.calls).toHaveLength(3);
  const result = await pending;
  expect(f.calls).toHaveLength(4);
  expect(result.origin).toEqual(origin);
  expect(result.stage).toEqual(complete());
  expect(result.comparison.status).toBe("matched");
  expect(result.comparison.functions).toHaveLength(10);
  expect(Object.isFrozen(result)).toBe(true);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  expect(
    f.calls
      .filter((call) => call.init.method === "GET")
      .map((call) => call.url),
  ).toContain(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/functions",
  );
});
it("captures release/effects/credentials before external work can change caller objects", async () => {
  const f = fixture(),
    token = { ...credential };
  f.build.functions.functions[0]!.sha256 = "c".repeat(64);
  f.state.onProject = async () => {
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replaced");
    };
  };
  expect(
    (await f.reader.read(stageIntent(), token, signal())).comparison.status,
  ).toBe("matched");
  expect(
    f.calls.every(
      (call) =>
        new Headers(call.init.headers).get("authorization") ===
        "Bearer " + credential.managementToken,
    ),
  ).toBe(true);
});
it.each(["unpublished", "partial", "unknown", "diverged"] as const)(
  "preserves %s comparison as observations rather than declaring readiness",
  async (status) => {
    const f = fixture(),
      current = rows();
    f.state.functions =
      status === "unpublished"
        ? []
        : status === "partial"
          ? current.slice(0, 1)
          : [
              {
                ...current[0]!,
                ...(status === "unknown"
                  ? { verify_jwt: null }
                  : { version: 2 }),
              },
              ...current.slice(1),
            ];
    expect(
      (await f.reader.read(stageIntent(), credential, signal())).comparison
        .status,
    ).toBe(status);
  },
);
it("distinguishes absent preparation from an incomplete original receipt set", async () => {
  const f = fixture();
  f.state.stage = null;
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("not_found");
  f.state.stage = prepare(stageIntent());
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("recovery_required");
});
it("rejects another origin, deployment or artifact set before publishing a comparison", async () => {
  const f = fixture();
  await expect(
    f.reader.read(
      { ...stageIntent(), originId: "00000000-0000-4000-8000-000000000004" },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  await expect(
    f.reader.read(
      {
        ...stageIntent(),
        deploymentId: "00000000-0000-4000-8000-000000000004",
      },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  const changed = complete();
  f.state.stage = {
    ...changed,
    intent: {
      ...changed.intent,
      manifest: {
        ...changed.intent.manifest,
        functions: changed.intent.manifest.functions.map((entry) => ({
          ...entry,
          byteSize: 2,
        })),
      },
    },
  };
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
});
it("refuses malformed provider metadata without exposing its extra fields", async () => {
  const f = fixture();
  f.state.functions = { private: "provider-private" };
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.calls).toHaveLength(4);
});
it.each(["caller", "owner"] as const)(
  "%s retirement prevents a late complete comparison",
  async (which) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onFunctions = async () => {
      (which === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.reader.read(stageIntent(), credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  },
);
it("bounds a never-settling function read and retires all parallel work", async () => {
  const f = fixture({ timeoutMs: 10 });
  f.state.onFunctions = () => new Promise(() => {});
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("a current authority refusal retires an unfinished parallel metadata read", async () => {
  const f = fixture();
  f.state.projectStatus = 403;
  f.state.onFunctions = () => new Promise(() => {});
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("denied");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("already retired owners issue no network requests", async () => {
  const f = fixture();
  f.owner.abort();
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
});

it("owner retirement between transport completion and publication is rechecked", async () => {
  const f = fixture();
  f.state.onFunctions = async () => {
    const request = f.calls.find((call) => call.url.endsWith("/functions"))!;
    request.init.signal!.addEventListener(
      "abort",
      () => {
        queueMicrotask(() => f.owner.abort());
      },
      { once: true },
    );
  };
  await expect(
    f.reader.read(stageIntent(), credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.owner.signal.aborted).toBe(true);
});
