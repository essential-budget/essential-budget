import { expect, it } from "vitest";
import { z } from "zod";
import {
  prepareProvisioningFunctionStage as prepare,
  recoverProvisioningFunctionStage as recover,
  observeProvisioningFunctionStage as observe,
  markProvisioningFunctionStageDispatched as dispatch,
  type ProvisioningFunctionStageRecord,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { createProvisioningFunctionUploader as create } from "../src/provisioning-function-uploader.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import {
  uploadBuild,
  uploadIntent,
  uploadResponse,
  origin,
  record,
  credential,
  currentProject,
  stageReceipt,
} from "./provisioning-function-upload-fixture.js";
const signal = () => new AbortController().signal;
const querySchema = z.object({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
});
const transitionSchema = z.object({ previous: z.unknown(), next: z.unknown() });
function fixture(configuration: unknown = {}) {
  const input = uploadIntent(),
    owner = new AbortController(),
    localOwner = new AbortController(),
    events: string[] = [],
    requests: { url: string; init: RequestInit }[] = [],
    build = uploadBuild();
  const state = {
    remote: prepare(input) as unknown,
    local: null as ProvisioningFunctionStageRecord | null,
    upload: uploadResponse() as unknown,
    uploadStatus: 201,
    writes: 0,
    uploads: 0,
    recovers: 0,
    onWrite: async () => {},
    onUpload: async () => {},
    onRecover: async () => {},
    onRead: async () => {},
  };
  const store = {
    signal: localOwner.signal,
    async recover(remote: unknown, s: AbortSignal) {
      s.throwIfAborted();
      state.recovers++;
      await state.onRecover();
      s.throwIfAborted();
      state.local = recover(state.local, remote);
      events.push("local-recover");
      return state.local;
    },
    async observe(_intent: unknown, receipt: unknown, s: AbortSignal) {
      s.throwIfAborted();
      state.local = observe(state.local, receipt);
      events.push("local-receipt");
      return state.local;
    },
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      requests.push({ url, init });
      let result: unknown,
        status = 201;
      if (url.includes("/functions/deploy?")) {
        state.uploads++;
        events.push("upload");
        await state.onUpload();
        result = state.upload;
        status = state.uploadStatus;
      } else if (init.method === "GET") {
        result = currentProject;
        status = 200;
        await state.onRead();
      } else {
        const body = querySchema.parse(JSON.parse(String(init.body)));
        if (body.query === provisioningOriginRead)
          result = [
            {
              format: 1,
              origin_id: origin.originId,
              created_at: origin.createdAt,
              intent: record.intent,
              project: record.project,
            },
          ];
        else if (body.read_only)
          result = [{ stage: state.remote, empty: state.remote === null }];
        else {
          const transition = transitionSchema.parse(
            JSON.parse(body.parameters[1]!),
          );
          if (
            JSON.stringify(state.remote) !== JSON.stringify(transition.previous)
          ) {
            result = { private: "stale write" };
            status = 400;
          } else {
            state.writes++;
            state.remote = transition.next;
            events.push("remote-write");
            await state.onWrite();
            result = [{ committed: true }];
          }
        }
      }
      const response = Response.json(result, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const uploader = create(build, configuration, effects, store, owner.signal);
  return {
    input,
    owner,
    localOwner,
    events,
    requests,
    build,
    state,
    store,
    effects,
    uploader,
    renew: () => create(uploadBuild(), configuration, effects, store, signal()),
  };
}
it("uploads the captured source once after the remote and local claim, then commits local and remote receipts", async () => {
  const f = fixture(),
    source = f.build.sources.images,
    token = { ...credential };
  f.state.onRead = async () => {
    f.build.sources.images = "changed";
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replaced");
    };
  };
  const saved = await f.uploader.stage(f.input, "images", token, signal());
  expect(saved.stages.images.receipt).toEqual(stageReceipt());
  expect(f.state.local).toEqual(saved);
  expect(f.state.remote).toEqual(saved);
  expect(f.events).toEqual([
    "local-recover",
    "remote-write",
    "local-recover",
    "upload",
    "local-receipt",
    "remote-write",
    "local-recover",
  ]);
  expect(f.state.uploads).toBe(1);
  expect(f.state.writes).toBe(2);
  const request = f.requests.find((entry) =>
    entry.url.includes("/functions/deploy?"),
  )!;
  expect(request.url).toBe(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/functions/deploy?slug=eb-images&bundleOnly=1",
  );
  expect(request.init.body).toBeInstanceOf(FormData);
  const body = request.init.body as InstanceType<typeof FormData>,
    file = body.get("file");
  expect(file).toBeInstanceOf(Blob);
  if (file === null || typeof file === "string")
    throw new Error("expected source file");
  expect(file.name).toBe("index.js");
  expect(await file.text()).toBe(source);
  expect(file.type).toBe("application/javascript");
  expect(JSON.parse(String(body.get("metadata")))).toEqual({
    entrypoint_path: "index.js",
    verify_jwt: true,
    name: "eb-images",
  });
  expect(new Headers(request.init.headers).has("content-type")).toBe(false);
  expect(
    f.requests.every(
      (entry) =>
        new Headers(entry.init.headers).get("authorization") ===
        "Bearer " + credential.managementToken,
    ),
  ).toBe(true);
  expect(request.init.redirect).toBe("error");
  expect(request.init.credentials).toBe("omit");
  expect(request.init.referrerPolicy).toBe("no-referrer");
  expect(f.requests.every((entry) => entry.init.signal!.aborted)).toBe(true);
  expect(
    await f.uploader.stage(f.input, "images", credential, signal()),
  ).toEqual(saved);
  expect(f.state.uploads).toBe(1);
  expect(f.state.writes).toBe(2);
});
it("a lost provider reply leaves the original uncertain on a fresh device without another upload", async () => {
  const f = fixture();
  f.state.onUpload = async () => {
    throw new Error("private lost response");
  };
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("retry_later");
  f.state.local = null;
  const recovered = await f
    .renew()
    .stage(f.input, "images", credential, signal());
  expect(recovered.stages.images).toEqual({ dispatched: true, receipt: null });
  expect(f.state.uploads).toBe(1);
  expect(f.state.writes).toBe(1);
});
it("a lost claim acknowledgment prevents external dispatch and its recovery cannot mint a permit", async () => {
  const f = fixture();
  f.state.onWrite = async () => {
    throw new Error("lost committed claim");
  };
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(
    (await f.renew().stage(f.input, "images", credential, signal())).stages
      .images,
  ).toEqual({ dispatched: true, receipt: null });
  expect(f.state.uploads).toBe(0);
  expect(f.state.writes).toBe(1);
});
it("a receipt saved locally recovers after the remote write fails before committing", async () => {
  const f = fixture(),
    fetch = f.effects.fetch.bind(f.effects);
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      if (!url.includes("functions/deploy") && init.method === "POST") {
        const body = querySchema.parse(JSON.parse(String(init.body)));
        if (!body.read_only && f.state.uploads > 0)
          throw new Error("receipt write unavailable");
      }
      return fetch(url, init);
    },
  };
  const uploader = create(uploadBuild(), {}, effects, f.store, signal());
  await expect(
    uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.local!.stages.images.receipt).toEqual(stageReceipt());
  expect(f.state.remote).toEqual(dispatch(prepare(f.input), "images"));
  expect(
    (await f.renew().stage(f.input, "images", credential, signal())).stages
      .images.receipt,
  ).toEqual(stageReceipt());
  expect(f.state.uploads).toBe(1);
  expect(f.state.writes).toBe(2);
});
it("a lost committed receipt reply reuses the exact original without another write or upload", async () => {
  const f = fixture();
  f.state.onWrite = async () => {
    if (f.state.uploads > 0) throw new Error("lost receipt reply");
  };
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(
    (await f.renew().stage(f.input, "images", credential, signal())).stages
      .images.receipt,
  ).toEqual(stageReceipt());
  expect(f.state.uploads).toBe(1);
  expect(f.state.writes).toBe(2);
});
it("competing upload owners send at most one original request", async () => {
  const f = fixture();
  await Promise.allSettled([
    f.uploader.stage(f.input, "images", credential, signal()),
    f.renew().stage(f.input, "images", credential, signal()),
  ]);
  expect(f.state.uploads).toBe(1);
  expect(f.state.local!.stages.images.receipt).toEqual(stageReceipt());
});
it.each(["caller", "owner", "store"] as const)(
  "%s retirement after provider acceptance prevents late publication and never repeats the upload",
  async (which) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onUpload = async () => {
      (which === "caller"
        ? caller
        : which === "owner"
          ? f.owner
          : f.localOwner
      ).abort();
    };
    await expect(
      f.uploader.stage(f.input, "images", credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.state.local!.stages.images.receipt).toBeNull();
    expect(f.state.uploads).toBe(1);
  },
);
it.each([401, 402, 403, 429, 500])(
  "a refused upload %s preserves its dispatch marker with no automatic repeat",
  async (status) => {
    const f = fixture();
    f.state.uploadStatus = status;
    f.state.upload = { private: "provider diagnostic" };
    await expect(
      f.uploader.stage(f.input, "images", credential, signal()),
    ).rejects.toThrow();
    expect(
      (await f.renew().stage(f.input, "images", credential, signal())).stages
        .images.receipt,
    ).toBeNull();
    expect(f.state.uploads).toBe(1);
  },
);
it("malformed provider metadata remains uncertain without persisting the private body", async () => {
  const f = fixture();
  f.state.upload = { private: "upstream-private" };
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.state.local!.stages.images.receipt).toBeNull();
  expect(JSON.stringify(f.state.local)).not.toContain("upstream-private");
  await f.renew().stage(f.input, "images", credential, signal());
  expect(f.state.uploads).toBe(1);
});
it("bounds a never-settling upload and retires its signal while retaining the original marker", async () => {
  const f = fixture({ timeoutMs: 30 });
  f.state.onUpload = () => new Promise(() => {});
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.uploads).toBe(1);
  expect(f.requests.every((entry) => entry.init.signal!.aborted)).toBe(true);
  expect(
    (await f.renew().stage(f.input, "images", credential, signal())).stages
      .images.receipt,
  ).toBeNull();
  expect(f.state.uploads).toBe(1);
});
it("missing preparation or a different release cannot upload", async () => {
  const f = fixture();
  f.state.remote = null;
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("not_found");
  const count = f.requests.length;
  await expect(
    f.uploader.stage(
      { ...f.input, setup: { ...f.input.setup, buildId: "c".repeat(64) } },
      "images",
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.requests).toHaveLength(count);
  expect(f.state.uploads).toBe(0);
  expect(f.state.writes).toBe(0);
});
it("local failure after the remote claim blocks dispatch and preserves the committed unknown original", async () => {
  const f = fixture();
  f.state.onRecover = async () => {
    if (f.state.recovers === 2) throw new Error("local failure");
  };
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(
    (await f.renew().stage(f.input, "images", credential, signal())).stages
      .images.receipt,
  ).toBeNull();
  expect(f.state.uploads).toBe(0);
  expect(f.state.writes).toBe(1);
});
it("already retired owners perform no external work", async () => {
  const f = fixture();
  f.owner.abort();
  await expect(
    f.uploader.stage(f.input, "images", credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.requests).toHaveLength(0);
});
