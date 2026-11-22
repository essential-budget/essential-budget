import { expect, it } from "vitest";
import { z } from "zod";
import {
  recoverProvisioningFunctionStage as recover,
  markProvisioningFunctionPublicationDispatched as claimPublication,
  type ProvisioningFunctionStageRecord,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { createProvisioningFunctionPublisher as create } from "../src/provisioning-function-publisher.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import { currentProject } from "./provisioning-migration-fixture.js";
import {
  origin,
  record,
  credential,
  stageBuild,
  completeStage,
  publishedFunctions,
} from "./provisioning-function-stage-fixture.js";
const signal = () => new AbortController().signal;
const querySchema = z.object({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
});
const transitionSchema = z.object({ previous: z.unknown(), next: z.unknown() });
function fixture(configuration: unknown = {}) {
  const before = completeStage(),
    owner = new AbortController(),
    localOwner = new AbortController(),
    events: string[] = [],
    requests: { url: string; init: RequestInit }[] = [],
    build = stageBuild();
  const state = {
    remote: before as unknown,
    local: null as ProvisioningFunctionStageRecord | null,
    functions: [] as unknown,
    publicationResponse: undefined as unknown,
    publicationStatus: 200,
    applyPublication: true,
    writes: 0,
    publications: 0,
    recovers: 0,
    recoverySignals: [] as AbortSignal[],
    onWrite: async () => {},
    onPublication: async () => {},
    onRecover: async () => {},
    onRead: async () => {},
    onFunctionRead: async () => {},
  };
  const store = {
    signal: localOwner.signal,
    async recover(remote: unknown, s: AbortSignal) {
      s.throwIfAborted();
      state.recovers++;
      state.recoverySignals.push(s);
      await state.onRecover();
      s.throwIfAborted();
      state.local = recover(state.local, remote);
      events.push("local-recover");
      return state.local;
    },
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      requests.push({ url, init });
      let result: unknown,
        status = 201;
      if (init.method === "PUT") {
        state.publications++;
        events.push("publication");
        if (state.applyPublication && state.publicationStatus === 200)
          state.functions = publishedFunctions();
        await state.onPublication();
        result =
          state.publicationResponse === undefined
            ? { functions: state.functions }
            : state.publicationResponse;
        status = state.publicationStatus;
      } else if (init.method === "GET") {
        status = 200;
        if (url.endsWith("/functions")) {
          events.push("functions-read");
          await state.onFunctionRead();
          result = state.functions;
        } else {
          result = currentProject;
          await state.onRead();
        }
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
  const publisher = create(build, configuration, effects, store, owner.signal);
  return {
    before,
    owner,
    localOwner,
    events,
    requests,
    build,
    state,
    store,
    effects,
    publisher,
    renew: () => create(stageBuild(), configuration, effects, store, signal()),
  };
}
it("publishes the captured complete original once after remote/local claims, then verifies current metadata before progress", async () => {
  const f = fixture(),
    token = { ...credential };
  f.state.onRead = async () => {
    f.build.buildId = "c".repeat(64);
    f.build.functions.functions[0]!.sha256 = "c".repeat(64);
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replaced");
    };
  };
  const saved = await f.publisher.publish(f.before.intent, token, signal());
  expect(saved.publication).toEqual({ dispatched: true, matched: true });
  expect(f.state.local).toEqual(saved);
  expect(f.state.remote).toEqual(saved);
  expect(f.events).toEqual([
    "local-recover",
    "functions-read",
    "remote-write",
    "local-recover",
    "publication",
    "functions-read",
    "remote-write",
    "local-recover",
  ]);
  const request = f.requests.find((entry) => entry.init.method === "PUT")!;
  expect(request.url).toBe(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/functions",
  );
  const payload = JSON.parse(String(request.init.body)) as unknown[];
  expect(payload).toHaveLength(10);
  expect(payload[0]).toEqual({
    id: "synthetic-images",
    slug: "eb-images",
    name: "eb-images",
    status: "ACTIVE",
    version: 1,
    verify_jwt: true,
    entrypoint_path: "index.js",
    import_map: false,
    ezbr_sha256: "opaque-images",
  });
  expect(new Headers(request.init.headers).get("content-type")).toBe(
    "application/json",
  );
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
    await f.publisher.publish(f.before.intent, credential, signal()),
  ).toEqual(saved);
  expect(f.state.publications).toBe(1);
  expect(f.state.writes).toBe(2);
});
it("recovers a lost publication reply on a fresh device using current metadata without repeating the PUT", async () => {
  const f = fixture();
  f.state.onPublication = async () => {
    throw new Error("lost publication response");
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.local!.publication).toEqual({
    dispatched: true,
    matched: false,
  });
  f.state.local = null;
  const saved = await f.renew().publish(f.before.intent, credential, signal());
  expect(saved.publication!.matched).toBe(true);
  expect(f.state.publications).toBe(1);
  expect(f.state.writes).toBe(2);
});
it("an unconfirmed publication without current matching metadata remains recovery-required without another dispatch", async () => {
  const f = fixture();
  f.state.applyPublication = false;
  f.state.onPublication = async () => {
    throw new Error("unknown delivery");
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  await expect(
    f.renew().publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.state.publications).toBe(1);
  expect(f.state.writes).toBe(1);
});
it("a lost claim acknowledgment prevents publication and never becomes a loaded dispatch permit", async () => {
  const f = fixture();
  f.state.onWrite = async () => {
    throw new Error("lost claim response");
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  await expect(
    f.renew().publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.state.publications).toBe(0);
  expect(f.state.writes).toBe(1);
});
it("a lost matched-progress reply recovers without another write or publication", async () => {
  const f = fixture();
  f.state.onWrite = async () => {
    if (f.state.writes === 2) throw new Error("lost observation response");
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(
    (await f.renew().publish(f.before.intent, credential, signal()))
      .publication!.matched,
  ).toBe(true);
  expect(f.state.publications).toBe(1);
  expect(f.state.writes).toBe(2);
});
it("a successful PUT response cannot replace the subsequent current-set check", async () => {
  const f = fixture();
  f.state.onFunctionRead = async () => {
    if (f.state.publications) f.state.functions = [];
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.state.local!.publication!.matched).toBe(false);
  expect(f.state.publications).toBe(1);
  expect(f.state.writes).toBe(1);
});
it("malformed publication replies do not persist private diagnostics and can be reconciled from current metadata", async () => {
  const f = fixture();
  f.state.publicationResponse = { private: "upstream-private" };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(JSON.stringify(f.state.local)).not.toContain("upstream-private");
  expect(f.state.local!.publication!.matched).toBe(false);
  expect(
    (await f.renew().publish(f.before.intent, credential, signal()))
      .publication!.matched,
  ).toBe(true);
  expect(f.state.publications).toBe(1);
});
it("unknown original bundle metadata is refused before consuming a publication claim", async () => {
  const f = fixture();
  f.state.remote = {
    ...f.before,
    stages: {
      ...f.before.stages,
      images: {
        dispatched: true,
        receipt: { ...f.before.stages.images.receipt!, bundleSha256: null },
      },
    },
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.state.publications).toBe(0);
  expect(f.state.writes).toBe(0);
});
it("missing preparation, changed release and changed original cannot publish", async () => {
  const f = fixture();
  f.state.remote = null;
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("not_found");
  f.state.remote = f.before;
  await expect(
    f.publisher.publish(
      {
        ...f.before.intent,
        setup: { ...f.before.intent.setup, buildId: "c".repeat(64) },
      },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  await expect(
    f.publisher.publish(
      { ...f.before.intent, originId: "00000000-0000-4000-8000-000000000004" },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.publications).toBe(0);
  expect(f.state.writes).toBe(0);
});
it("competing owners publish at most one application request for the original", async () => {
  const f = fixture();
  const results = await Promise.allSettled([
    f.publisher.publish(f.before.intent, credential, signal()),
    f.renew().publish(f.before.intent, credential, signal()),
  ]);
  expect(results.some((result) => result.status === "fulfilled")).toBe(true);
  expect(f.state.publications).toBe(1);
  expect(f.state.local!.publication!.matched).toBe(true);
});
it.each(["caller", "owner", "store"] as const)(
  "%s retirement after PUT prevents late matched progress",
  async (which) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onPublication = async () => {
      (which === "caller"
        ? caller
        : which === "owner"
          ? f.owner
          : f.localOwner
      ).abort();
    };
    await expect(
      f.publisher.publish(f.before.intent, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.state.local!.publication!.matched).toBe(false);
    expect(f.state.publications).toBe(1);
    expect(f.state.writes).toBe(1);
  },
);
it.each([401, 402, 403, 429, 500])(
  "a refused PUT %s retains its marker without automatic resubmission",
  async (status) => {
    const f = fixture();
    f.state.publicationStatus = status;
    f.state.publicationResponse = { private: "provider diagnostics" };
    await expect(
      f.publisher.publish(f.before.intent, credential, signal()),
    ).rejects.toThrow();
    await expect(
      f.renew().publish(f.before.intent, credential, signal()),
    ).rejects.toThrow("recovery_required");
    expect(f.state.publications).toBe(1);
    expect(f.state.writes).toBe(1);
    expect(JSON.stringify(f.state.local)).not.toContain("provider diagnostics");
  },
);
it("local recovery failure after the remote claim prevents dispatch", async () => {
  const f = fixture();
  f.state.onRecover = async () => {
    if (f.state.recovers === 2) throw new Error("local failure");
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  await expect(
    f.renew().publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.state.publications).toBe(0);
  expect(f.state.writes).toBe(1);
});
it("bounds a never-settling PUT and retires all request signals", async () => {
  const f = fixture({ timeoutMs: 30 });
  f.state.onPublication = () => new Promise(() => {});
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.publications).toBe(1);
  expect(f.requests.every((entry) => entry.init.signal!.aborted)).toBe(true);
  expect(
    (await f.renew().publish(f.before.intent, credential, signal()))
      .publication!.matched,
  ).toBe(true);
  expect(f.state.publications).toBe(1);
});
it("checks owner retirement after outer transport cleanup before returning matched progress", async () => {
  const f = fixture();
  f.state.onRecover = async () => {
    if (f.state.recovers === 3)
      f.state.recoverySignals
        .at(-1)!
        .addEventListener(
          "abort",
          () => queueMicrotask(() => f.owner.abort()),
          { once: true },
        );
  };
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.state.local!.publication!.matched).toBe(true);
  expect(f.state.publications).toBe(1);
});
it("already retired owners perform no I/O", async () => {
  const f = fixture();
  f.owner.abort();
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.requests).toHaveLength(0);
});

it("a stale remote record cannot override known local publication and grant another PUT", async () => {
  const f = fixture();
  f.state.local = claimPublication(f.before);
  await expect(
    f.publisher.publish(f.before.intent, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.publications).toBe(0);
  expect(f.state.writes).toBe(0);
  expect(f.state.local.publication).toEqual({
    dispatched: true,
    matched: false,
  });
});
