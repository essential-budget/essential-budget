import { z } from "zod";
import {
  subscriptionRequestSchema,
  categoryCommandSchema,
  flowCommandSchema,
  hostedPreferenceScope,
} from "@essential-budget/core";
import { createBrowserFlowJournal } from "../src/flow-journal.js";
import { createBrowserCategoryJournal } from "../src/category-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
import { readFileSync } from "node:fs";
import { personalPortableKinds } from "@essential-budget/core/portable-manifest";
import { personalExportRequestSchema } from "@essential-budget/core/personal-export";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserSession,
  type BrowserSession,
} from "../src/browser-session.js";
import { createHostedAuth } from "../src/hosted-auth.js";
import { platformError } from "@essential-budget/core/errors";
import type { PortableRecoveryWorkerPort } from "../src/browser-portable-recovery-worker.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";
import {
  authResponse,
  authSession,
  browserConnection,
  browserOrigin,
  deferredAuth,
  memoryBrowserStorage,
} from "./browser-auth-fixture.js";
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
  vi.useRealTimers();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
const password = {
  email: "member@example.invalid",
  password: "synthetic-password",
};
const key = `essential-budget:auth:${browserConnection.projectReference}`;

it("keeps timezone ownership across bootstrap refresh and exact journal recovery across sign-out", async () => {
  const mutationStorage = memoryStorage();
  const requestId = "00000000-0000-4000-8000-000000000095";
  const command = {
    command: "timezone.set",
    requestId,
    expectedVersion: 1,
    timezone: "America/New_York",
  };
  let version = 1,
    timezone = "UTC",
    writes = 0;
  const { controller } = fixture(
    (url, init) => {
      if (url.includes("/token?")) return authResponse(url, authSession());
      if (url.includes("/logout?")) return authResponse(url, null, 204);
      if (url.endsWith("/fn_timezone_mutate")) {
        expect(JSON.parse(String(init.body))).toEqual({ request: command });
        version = 2;
        timezone = "America/New_York";
        writes++;
        if (writes === 1) throw new Error("synthetic lost response");
        return authResponse(url, {
          requestId,
          userId: sessionUser,
          timezone,
          settingsVersion: version,
          scopeRevision: 5,
        });
      }
      return authResponse(url, {
        ...readyBootstrap(),
        timezone,
        settingsVersion: version,
        scopeRevision: version + 3,
      });
    },
    { mutationStorage },
  );
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const first = controller.ready().timezone;
  await expect(first.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  await controller.refresh();
  expect(controller.ready().timezone).toBe(first);
  expect(first.getSnapshot()).toMatchObject({
    timezone: "America/New_York",
    pending: [{ command, status: "uncertain" }],
  });
  await controller.signOut();
  expect(first.getSnapshot()).toMatchObject({
    closed: true,
    timezone: null,
    pending: [],
  });
  expect(mutationStorage.length).toBe(1);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const second = controller.ready().timezone;
  expect(second).not.toBe(first);
  await second.retry(requestId);
  expect(second.getSnapshot()).toMatchObject({
    timezone: "America/New_York",
    settingsVersion: 2,
    pending: [],
  });
  expect(writes).toBe(2);
  expect(mutationStorage.length).toBe(0);
});

it("preserves a confirmed timezone receipt when post-commit bootstrap failure retires its owner", async () => {
  const mutationStorage = memoryStorage();
  const requestId = "00000000-0000-4000-8000-000000000096";
  let committed = false;
  const { controller } = fixture(
    (url) => {
      if (url.includes("/token?")) return authResponse(url, authSession());
      if (url.endsWith("/fn_timezone_mutate")) {
        committed = true;
        return authResponse(url, {
          requestId,
          userId: sessionUser,
          timezone: "Asia/Tokyo",
          settingsVersion: 2,
          scopeRevision: 5,
        });
      }
      if (committed) throw new Error("synthetic read unavailable");
      return authResponse(url, { ...readyBootstrap(), settingsVersion: 1 });
    },
    { mutationStorage },
  );
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const owner = controller.ready().timezone;
  await expect(
    owner.mutate({
      command: "timezone.set",
      requestId,
      expectedVersion: 1,
      timezone: "Asia/Tokyo",
    }),
  ).resolves.toMatchObject({ requestId, timezone: "Asia/Tokyo" });
  expect(controller.getSnapshot().status).toBe("error");
  expect(owner.getSnapshot().closed).toBe(true);
  expect(mutationStorage.length).toBe(0);
});
async function signedOut(controller: BrowserSession) {
  await expect.poll(() => controller.getSnapshot().status).toBe("signed-out");
}
function fixture(
  responder?: (url: string, init: RequestInit) => Response | Promise<Response>,
  effects: Pick<
    Parameters<typeof createBrowserSession>[0],
    "createPortableRecoveryWorker" | "realtime" | "mutationStorage"
  > = {},
) {
  const storage = memoryBrowserStorage();
  const fetch = vi.fn(async (url: string, init: RequestInit) =>
    responder
      ? responder(url, init)
      : authResponse(
          url,
          url.includes("/token?")
            ? authSession()
            : url.includes("/logout?")
              ? null
              : readyBootstrap(),
          url.includes("/logout?") ? 204 : 200,
        ),
  );
  const controller = createBrowserSession({ storage, fetch, ...effects });
  cleanups.push(controller.dispose);
  return { controller, storage, fetch };
}
describe("real Auth client and browser session composition", () => {
  it("owns portable recovery within the selected authenticated session", async () => {
    let observer:
      Parameters<PortableRecoveryWorkerPort["listen"]>[0] | undefined;
    const terminate = vi.fn(),
      createWorker = vi.fn((): PortableRecoveryWorkerPort => ({
        listen(next) {
          observer = next;
          return () => {
            observer = undefined;
          };
        },
        post(command, _file, ports) {
          for (const port of ports) port.close();
          observer?.message(
            {
              jobId: command.job.id,
              state: "failed",
              error: platformError("recovery_invalid"),
            },
            [],
          );
        },
        terminate,
      }));
    const { controller } = fixture(undefined, {
      createPortableRecoveryWorker: createWorker,
    });
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const current = controller.ready(),
      input = {
        files: [new File(["synthetic"], "synthetic.zip")],
        passphrase: "synthetic maple river lantern compass",
      },
      choose = vi.fn();
    expect(current.portableRestore).toBeDefined();
    await expect(
      current.portableRestore!.run(current.context, input, choose),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
    expect(createWorker).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
    expect(choose).not.toHaveBeenCalled();
    await controller.signOut();
    await expect(
      current.portableRestore!.run(current.context, input, choose),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(createWorker).toHaveBeenCalledOnce();
  });
  it("composes personal image signing with current Auth and cancels retained reads on sign-out", async () => {
    const objectId = "00000000-0000-4000-8000-000000000035";
    const bytes = new Uint8Array(
      readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
    );
    const expected = {
      objectId,
      metadata: {
        mimeType: "image/png",
        byteSize: bytes.length,
        sha256:
          "c3d0dfce5462e113b7caef52a39edfd53de96910ceb76c8a02c43081fbb06036",
        width: 3,
        height: 2,
      },
    };
    let blocked = false,
      imageReads = 0;
    const { controller } = fixture((url, init) => {
      if (url.endsWith("/eb-images")) {
        expect(new Headers(init.headers).get("authorization")).toBe(
          `Bearer ${authSession().access_token}`,
        );
        const now = Date.now(),
          exp = Math.floor(now / 1000) + 60;
        const capability = `a.${btoa(
          JSON.stringify({ url: "eb-images/" + objectId, exp }),
        )
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .replaceAll("=", "")}.c`;
        const response = authResponse(url, {
          image: {
            ...expected,
            scope: { kind: "personal" },
            confirmedAt: new Date(now).toISOString(),
          },
          url:
            browserOrigin +
            "/storage/v1/object/sign/eb-images/" +
            objectId +
            "?token=" +
            capability,
          expiresAt: new Date(exp * 1000).toISOString(),
        });
        response.headers.set("cache-control", "no-store");
        return response;
      }
      if (url.includes("/storage/v1/object/sign/")) {
        expect(new Headers(init.headers).get("authorization")).toBeNull();
        expect(new Headers(init.headers).get("apikey")).toBeNull();
        imageReads++;
        if (blocked) return new Promise(() => {});
        const response = new Response(bytes.slice().buffer, {
          headers: { "content-type": "image/png" },
        });
        Object.defineProperty(response, "url", { value: url });
        return response;
      }
      return authResponse(
        url,
        url.includes("/token?")
          ? authSession()
          : url.includes("/logout?")
            ? null
            : readyBootstrap(),
        url.includes("/logout?") ? 204 : 200,
      );
    });
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const current = controller.ready();
    expect(
      await current.personalImages.read(current.context, expected),
    ).toEqual(bytes);
    blocked = true;
    const checked = expect(
      current.personalImages.read(current.context, expected),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect.poll(() => imageReads).toBe(2);
    await controller.signOut();
    await checked;
    await expect(
      current.personalImages.read(current.context, expected),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(imageReads).toBe(2);
  });

  it("supplies current credentials to personal capture and stops a retained export on sign-out", async () => {
    const exportId = "00000000-0000-4000-8000-000000000031",
      requestId = "00000000-0000-4000-8000-000000000032";
    const operations: string[] = [];
    const { controller } = fixture((url, init) => {
      if (url.endsWith("/fn_personal_export")) {
        expect(new Headers(init.headers).get("authorization")).toBe(
          `Bearer ${authSession().access_token}`,
        );
        const request = personalExportRequestSchema.parse(
          JSON.parse(String(init.body)).request,
        );
        operations.push(request.operation);
        return authResponse(
          url,
          request.operation === "begin"
            ? { operation: "begin", requestId, exportId }
            : {
                operation: "renew",
                exportId,
                sourceId: sessionUser,
                scope: "personal-assets",
                capturedAt: "2026-11-04T00:00:00.000Z",
                expiresAt: "2026-11-04T01:00:00.000Z",
                rowCount: 1,
                byteCount: 2,
                imageCount: 0,
                contents: Object.fromEntries(
                  personalPortableKinds.map((kind) => [
                    kind,
                    kind === "user-settings" ? 1 : 0,
                  ]),
                ),
              },
        );
      }
      return authResponse(
        url,
        url.includes("/token?")
          ? authSession()
          : url.includes("/logout?")
            ? null
            : readyBootstrap(),
        url.includes("/logout?") ? 204 : 200,
      );
    });
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const current = controller.ready(),
      work = vi.fn(() => new Promise<never>(() => {}));
    const request = { operation: "begin", requestId, devicePreferences: null };
    const checked = expect(
      current.personalExport.run(current.context, request, work),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect.poll(() => work.mock.calls.length).toBe(1);
    expect(operations).toEqual(["begin", "renew"]);
    await controller.signOut();
    await checked;
    expect(operations).toEqual(["begin", "renew"]);
    await expect(
      current.personalExport.run(current.context, request, work),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("supplies current Auth credentials to restored images and invalidates an in-flight upload on sign-out", async () => {
    let uploadSignal: AbortSignal | null | undefined;
    const { controller, fetch } = fixture((url, init) => {
      if (url.endsWith("/eb-restore-image")) {
        expect(new Headers(init.headers).get("authorization")).toBe(
          `Bearer ${authSession().access_token}`,
        );
        uploadSignal = init.signal;
        return new Promise(() => {});
      }
      return authResponse(
        url,
        url.includes("/token?")
          ? authSession()
          : url.includes("/logout?")
            ? null
            : readyBootstrap(),
        url.includes("/logout?") ? 204 : 200,
      );
    });
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const current = controller.ready();
    const restoreFactory = current.restoreStage;
    expect(restoreFactory()).toHaveProperty("run");
    const pending = current.restoreImages.upload(
      current.context,
      { stageId: sessionUser, sourceObjectId: sessionUser },
      {
        bytes: new Uint8Array(
          readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
        ),
        mimeType: "image/png",
      },
    );
    const checked = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect
      .poll(() =>
        fetch.mock.calls.some(([url]) => url.endsWith("/eb-restore-image")),
      )
      .toBe(true);
    await controller.signOut();
    expect(() => restoreFactory()).toThrow();
    await checked;
    expect(uploadSignal?.aborted).toBe(true);
    expect(() => controller.ready()).toThrow();
  });
  it("starts without a request, signs in, hydrates once, and never exposes credentials", async () => {
    const { controller, fetch, storage } = fixture();
    expect(controller.getSnapshot().status).toBe("unselected");
    controller.select(browserConnection);
    await signedOut(controller);
    expect(fetch).not.toHaveBeenCalled();
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      browserOrigin + "/auth/v1/token?grant_type=password",
      browserOrigin + "/rest/v1/rpc/fn_session_bootstrap",
    ]);
    expect(JSON.stringify(controller.getSnapshot())).not.toContain(
      "synthetic-refresh-token",
    );
    expect(JSON.stringify(controller.getSnapshot())).not.toContain(
      "access_token",
    );
    expect(controller.ready().context.userId).toBe(sessionUser);
    expect(storage.getItem(key)).toContain("synthetic-refresh-token");
    for (const [, init] of fetch.mock.calls)
      expect(init).toMatchObject({
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
      });
  });
  it("restores a remembered Auth session without password submission or duplicate bootstrap", async () => {
    const { controller, storage, fetch } = fixture();
    storage.setItem(key, JSON.stringify(authSession()));
    controller.select(browserConnection);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    expect(fetch).toHaveBeenCalledTimes(1);
    await controller.retry();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("clears financial state immediately and stored credentials before a slow logout settles", async () => {
    const logout = deferredAuth<Response>();
    const { controller, storage, fetch } = fixture((url) =>
      url.includes("/logout?")
        ? logout.promise
        : authResponse(
            url,
            url.includes("/token?") ? authSession() : readyBootstrap(),
          ),
    );
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const operation = controller.signOut();
    expect(controller.signOut()).toBe(operation);
    expect(controller.getSnapshot().status).toBe("signed-out");
    expect(() => controller.ready()).toThrow();
    await expect.poll(() => fetch.mock.calls.length).toBe(3);
    expect(storage.getItem(key)).toBeNull();
    logout.resolve(
      authResponse(browserOrigin + "/auth/v1/logout?scope=local", null, 204),
    );
    await operation;
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  });
  it("rejects late old-group bootstrap and keeps the next group's identity", async () => {
    const delayed = deferredAuth<Response>();
    const next = {
      ...browserConnection,
      id: "00000000-0000-4000-8000-000000000011",
      projectReference: "b".repeat(20),
    };
    const { controller, storage, fetch } = fixture((url) =>
      url.startsWith(browserOrigin)
        ? delayed.promise
        : authResponse(url, {
            ...readyBootstrap(),
            instanceId: next.id,
            budgets: [],
            selectedBudgetId: null,
          }),
    );
    storage.setItem(key, JSON.stringify(authSession()));
    storage.setItem(
      `essential-budget:auth:${next.projectReference}`,
      JSON.stringify(authSession(next.projectReference)),
    );
    controller.select(browserConnection);
    await expect.poll(() => fetch.mock.calls.length).toBe(1);
    const signal = fetch.mock.calls[0]?.[1].signal;
    controller.select(next);
    expect(signal?.aborted).toBe(true);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    delayed.resolve(
      authResponse(
        browserOrigin + "/rest/v1/rpc/fn_session_bootstrap",
        readyBootstrap(),
      ),
    );
    await Promise.resolve();
    expect(controller.ready().context.instanceId).toBe(next.id);
    expect(controller.ready().bootstrap.budgets).toEqual([]);
  });
  it("does not persist a late password response after disconnect or publish to old subscribers", async () => {
    const delayed = deferredAuth<Response>();
    const { controller, storage, fetch } = fixture(() => delayed.promise);
    const changed = vi.fn();
    const unsubscribe = controller.subscribe(changed);
    controller.select(browserConnection);
    await signedOut(controller);
    const operation = controller.signIn(password);
    const rejection = expect(operation).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect.poll(() => fetch.mock.calls.length).toBe(1);
    controller.disconnect();
    unsubscribe();
    const calls = changed.mock.calls.length;
    delayed.resolve(
      authResponse(
        browserOrigin + "/auth/v1/token?grant_type=password",
        authSession(),
      ),
    );
    await rejection;
    expect(controller.getSnapshot().status).toBe("unselected");
    expect(storage.getItem(key)).toBeNull();
    expect(changed).toHaveBeenCalledTimes(calls);
  });
  it("keeps membership-required distinct from authentication and transport failures", async () => {
    const { controller, storage } = fixture((url) =>
      authResponse(url, {
        state: "membership-required",
        mode: "hosted",
        instanceId: browserConnection.id,
        userId: sessionUser,
      }),
    );
    storage.setItem(key, JSON.stringify(authSession()));
    controller.select(browserConnection);
    await expect.poll(() => controller.getSnapshot().status).toBe("required");
    expect(() => controller.ready()).toThrow();
  });
  it("sanitizes a failed password and allows a deliberate retry", async () => {
    let success = false;
    const { controller, fetch } = fixture((url) =>
      url.includes("/token?")
        ? authResponse(
            url,
            success
              ? authSession()
              : { code: "invalid_credentials", msg: "private detail" },
            success ? 200 : 400,
          )
        : authResponse(url, readyBootstrap()),
    );
    controller.select(browserConnection);
    await signedOut(controller);
    await expect(
      controller.signIn({ ...password, email: "invalid" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(fetch).not.toHaveBeenCalled();
    await expect(controller.signIn(password)).rejects.toEqual({
      code: "unauthenticated",
      parameters: {},
      retryable: false,
    });
    await signedOut(controller);
    success = true;
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  });
  it("refuses stored sessions from another project before any data request", async () => {
    const { controller, storage, fetch } = fixture();
    storage.setItem(
      key,
      JSON.stringify({ ...authSession("b".repeat(20)), expires_at: 1 }),
    );
    controller.select(browserConnection);
    await expect.poll(() => controller.getSnapshot().status).toBe("auth-error");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("refreshes expired sessions through the pinned project before bootstrap", async () => {
    const { controller, storage, fetch } = fixture();
    storage.setItem(key, JSON.stringify({ ...authSession(), expires_at: 1 }));
    controller.select(browserConnection);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      browserOrigin + "/auth/v1/token?grant_type=refresh_token",
      browserOrigin + "/rest/v1/rpc/fn_session_bootstrap",
    ]);
  });
  it("times out password transport and prevents a late successful response from logging in", async () => {
    const delayed = deferredAuth<Response>();
    const storage = memoryBrowserStorage();
    const fetch = vi.fn(() => delayed.promise);
    const auth = createHostedAuth(browserConnection, { storage, fetch });
    cleanups.push(auth.dispose);
    await expect.poll(() => auth.getSnapshot().status).toBe("signed-out");
    vi.useFakeTimers();
    const operation = auth.signIn(password);
    const rejection = expect(operation).rejects.toMatchObject({
      code: "retry_later",
    });
    await vi.advanceTimersByTimeAsync(10_001);
    await rejection;
    delayed.resolve(
      authResponse(
        browserOrigin + "/auth/v1/token?grant_type=password",
        authSession(),
      ),
    );
    await vi.advanceTimersByTimeAsync(1);
    expect(auth.getSnapshot().status).toBe("signed-out");
    expect(storage.getItem(key)).toBeNull();
  });
});

it("cancels pending password work when another tab removes the selected session", async () => {
  const storage = memoryBrowserStorage();
  const delayed = deferredAuth<Response>();
  const fetch = vi.fn(() => delayed.promise);
  let notify: (key: string | null) => void = () => {};
  const stop = vi.fn();
  const controller = createBrowserSession({
    storage,
    fetch,
    storageChanges: (listener) => {
      notify = listener;
      return stop;
    },
  });
  cleanups.push(controller.dispose);
  controller.select(browserConnection);
  await signedOut(controller);
  const pending = controller.signIn(password);
  const rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  await expect.poll(() => fetch.mock.calls.length).toBe(1);
  notify(key);
  await rejected;
  delayed.resolve(
    authResponse(
      browserOrigin + "/auth/v1/token?grant_type=password",
      authSession(),
    ),
  );
  await signedOut(controller);
  expect(storage.getItem(key)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  controller.dispose();
  expect(stop).toHaveBeenCalledTimes(1);
});

it("closes before notifying disposal observers so they cannot reopen the lifetime", async () => {
  const storage = memoryBrowserStorage();
  const fetch = vi.fn();
  const controller = createBrowserSession({ storage, fetch });
  cleanups.push(controller.dispose);
  controller.select(browserConnection);
  await signedOut(controller);
  const changed = vi.fn(() => {
    expect(() => controller.select(browserConnection)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
  });
  controller.subscribe(changed);
  controller.dispose();
  expect(changed).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().status).toBe("unselected");
  expect(fetch).not.toHaveBeenCalled();
});

it("returns rejected promises for inactive sign-in/sign-out and sanitizes invalid selection", async () => {
  const { controller, fetch } = fixture();
  await expect(controller.signIn(password)).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect(controller.signOut()).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(() =>
    controller.select({ secret: "synthetic-private-value" }),
  ).toThrow(expect.objectContaining({ code: "invalid_input" }));
  expect(fetch).not.toHaveBeenCalled();
});

it("binds retained recovery factories and controllers to their original selected session", async () => {
  const storage = memoryBrowserStorage();
  storage.setItem(key, JSON.stringify(authSession()));
  const controller = createBrowserSession({
    storage,
    fetch: async (url) => authResponse(url, readyBootstrap()),
    createRecoveryWorker: () => ({
      post() {},
      listen() {
        return () => {};
      },
      terminate() {},
    }),
  });
  cleanups.push(controller.dispose);
  controller.select(browserConnection);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const factory = controller.ready().recoverySetup;
  if (!factory) throw new Error("Expected scoped recovery capability");
  const setup = factory(sessionUser);
  controller.select({
    ...browserConnection,
    id: "00000000-0000-4000-8000-000000000011",
  });
  expect(setup.getSnapshot().phase).toBe("closed");
  expect(() => factory(sessionUser)).toThrow(
    expect.objectContaining({ code: "cancelled" }),
  );
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  expect(controller.ready().recoverySetup).not.toBe(factory);
  const next = controller.ready().recoverySetup?.(sessionUser);
  expect(next?.getSnapshot().phase).toBe("loading");
  controller.disconnect();
  expect(next?.getSnapshot().phase).toBe("closed");
});

describe("authoritative welcome prerequisite refresh", () => {
  it("preserves the current collection while refreshing and discards a late result after sign-out", async () => {
    let response: Promise<Response> | undefined;
    const { controller } = fixture((url) =>
      response && url.includes("fn_session_bootstrap")
        ? response
        : Promise.resolve(
            authResponse(
              url,
              url.includes("/token?")
                ? authSession()
                : url.includes("/logout?")
                  ? null
                  : readyBootstrap(),
              url.includes("/logout?") ? 204 : 200,
            ),
          ),
    );
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const original = controller.ready(),
      snapshot = controller.getSnapshot();
    const deferred = deferredAuth<Response>();
    response = deferred.promise;
    const first = controller.refresh(),
      second = controller.refresh();
    expect(controller.getSnapshot()).toBe(snapshot);
    expect(controller.ready().budgets).toBe(original.budgets);
    deferred.resolve(
      authResponse(browserOrigin + "/rest/v1/rpc/fn_session_bootstrap", {
        ...readyBootstrap(),
        welcomeComplete: true,
      }),
    );
    await Promise.all([first, second]);
    expect(controller.ready().bootstrap.welcomeComplete).toBe(true);
    expect(controller.ready().budgets).toBe(original.budgets);
    expect(controller.ready().context).toEqual(original.context);
    const late = deferredAuth<Response>();
    response = late.promise;
    const outcome = expect(controller.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    await controller.signOut();
    await outcome;
    late.resolve(
      authResponse(
        browserOrigin + "/rest/v1/rpc/fn_session_bootstrap",
        readyBootstrap(),
      ),
    );
    await signedOut(controller);
    expect(() => controller.ready()).toThrow();
    await expect(controller.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it("clears financial capabilities when refreshed membership is required and permits explicit reselection", async () => {
    let revoked = false;
    const { controller } = fixture((url) =>
      authResponse(
        url,
        url.includes("/token?")
          ? authSession()
          : revoked
            ? {
                state: "membership-required",
                mode: "hosted",
                instanceId: readyBootstrap().instanceId,
                userId: sessionUser,
              }
            : readyBootstrap(),
      ),
    );
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const original = controller.ready();
    revoked = true;
    await expect(controller.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(controller.getSnapshot()).toMatchObject({
      status: "required",
      bootstrap: { state: "membership-required" },
    });
    expect(() => controller.ready()).toThrow();
    await expect(
      original.data.listBudgets(original.context),
    ).rejects.toMatchObject({ code: "cancelled" });
    revoked = false;
    await controller.retry();
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    expect(controller.ready().budgets).not.toBe(original.budgets);
  });
});

it("loads navigation only on demand, preserves it across prerequisite refresh and invalidates late reads on sign-out", async () => {
  const navigation = {
    selectedBudgetId: null,
    orderedBudgetIds: [],
    version: 1,
    scopeRevision: 0,
  };
  const deferred = deferredAuth<Response>();
  let held = false;
  const { controller, fetch } = fixture((url) => {
    if (url.includes("fn_budget_navigation_read"))
      return held ? deferred.promise : authResponse(url, navigation);
    return authResponse(
      url,
      url.includes("/token?")
        ? authSession()
        : url.includes("/logout?")
          ? null
          : readyBootstrap(),
      url.includes("/logout?") ? 204 : 200,
    );
  });
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const current = controller.ready().budgetNavigation;
  expect(
    fetch.mock.calls.some(([url]) => url.includes("fn_budget_navigation_read")),
  ).toBe(false);
  await current.refresh();
  expect(current.getSnapshot().confirmed).toEqual(navigation);
  await controller.refresh();
  expect(controller.ready().budgetNavigation).toBe(current);
  held = true;
  const late = expect(current.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect
    .poll(
      () =>
        fetch.mock.calls.filter(([url]) =>
          url.includes("fn_budget_navigation_read"),
        ).length,
    )
    .toBe(2);
  await controller.signOut();
  await late;
  deferred.resolve(
    authResponse(
      browserOrigin + "/rest/v1/rpc/fn_budget_navigation_read",
      navigation,
    ),
  );
  expect(current.getSnapshot()).toMatchObject({
    closed: true,
    navigation: null,
  });
  await expect(current.refresh()).rejects.toMatchObject({ code: "cancelled" });
  expect(controller.getSnapshot().status).toBe("signed-out");
});

it("refreshes changed prerequisites before concurrently reconciling navigation and budget rows", async () => {
  const baseline = readyBootstrap();
  if (baseline.state !== "ready")
    throw new Error("Expected ready synthetic bootstrap");
  const initial = {
    selectedBudgetId: baseline.selectedBudgetId,
    orderedBudgetIds: baseline.budgets.map((budget) => budget.id),
    version: 1,
    scopeRevision: 4,
  };
  const updated = {
    ...initial,
    selectedBudgetId: null,
    version: 2,
    scopeRevision: 5,
  };
  const rows = baseline.budgets.map((budget) => ({
    ...budget,
    receiptsFirst: false,
    shareDetailsVisibleToAll: false,
    sharingMode: "personal",
    isAiGenerated: false,
    themeId: null,
    iconSetId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  const waits = new Map(
    [
      "fn_session_bootstrap",
      "fn_budgets_read",
      "fn_budget_navigation_read",
    ].map((name) => [name, deferredAuth<Response>()]),
  );
  const financial = new Map(
    ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].map((name) => [
      name,
      deferredAuth<Response>(),
    ]),
  );
  const financialStarted = new Set<string>();
  const started = new Set<string>();
  let hold = false;
  const hint = {
    entityKind: "settings",
    entityId: sessionUser,
    entityVersion: 2,
    operation: "invalidate",
    scopeRevision: 5,
    requestId: null,
  };
  const { controller } = fixture(
    (url, init) => {
      const name = new URL(url).pathname.split("/").at(-1) ?? "";
      const blockedFinancial = financial.get(name);
      if (hold && blockedFinancial) {
        financialStarted.add(name);
        return blockedFinancial.promise;
      }
      const wait = waits.get(name);
      if (hold && wait) {
        started.add(name);
        return wait.promise;
      }
      if (name === "fn_changes_read") {
        const { request } = z
          .object({ request: subscriptionRequestSchema })
          .parse(
            JSON.parse(typeof init.body === "string" ? init.body : "null"),
          );
        return authResponse(url, {
          ...request,
          state: "changes",
          scopeRevision: hold ? 5 : 4,
          minimumRetainedRevision: 0,
          changes: hold ? [hint] : [],
        });
      }
      return authResponse(
        url,
        name === "fn_budgets_read"
          ? { scopeRevision: 4, budgets: rows }
          : name === "fn_budget_navigation_read"
            ? initial
            : url.includes("/token?")
              ? authSession()
              : baseline,
      );
    },
    { realtime: { transport: SyntheticSocket } },
  );
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const ready = controller.ready();
  await expect.poll(() => ready.budgets.getSnapshot().readGeneration).toBe(1);
  await expect.poll(() => ready.budgets.getSnapshot().refreshing).toBe(false);
  expect(ready.budgetNavigation.getSnapshot().confirmed).toBeNull();
  await ready.budgetNavigation.refresh();
  hold = true;
  const target = { budgetId: baseline.budgets[0]!.id };
  const held = Promise.allSettled([
    ready.data.listAccounts(ready.context, target),
    ready.data.listCategories(ready.context, target),
    ready.data.listFlows(ready.context, target),
  ]);
  await expect
    .poll(() => [...financialStarted].sort())
    .toEqual([...financial.keys()].sort());
  const socket = SyntheticSocket.sockets[0];
  if (!socket) throw new Error("Expected synthetic subscription peer");
  socket.receive({
    topic: `realtime:eb:v1:personal:${sessionUser}`,
    event: "broadcast",
    ref: null,
    join_ref: null,
    payload: {
      event: "change",
      payload: {
        id: sessionUser,
        protocolVersion: 1,
        scope: { kind: "personal", id: sessionUser },
        changes: [hint],
      },
    },
  });
  await expect.poll(() => [...started]).toEqual(["fn_session_bootstrap"]);
  expect(controller.getSnapshot().status).toBe("ready");
  for (const [name, wait] of financial)
    wait.resolve(
      authResponse(browserOrigin + "/rest/v1/rpc/" + name, {
        ...target,
        permission: "owner",
        scopeRevision: 4,
        items: [],
      }),
    );
  expect((await held).map((result) => result.status)).toEqual([
    "fulfilled",
    "fulfilled",
    "fulfilled",
  ]);
  waits.get("fn_session_bootstrap")!.resolve(
    authResponse(browserOrigin + "/rest/v1/rpc/fn_session_bootstrap", {
      ...baseline,
      selectedBudgetId: null,
      scopeRevision: 5,
    }),
  );
  await expect
    .poll(() => [...started].sort())
    .toEqual([...waits.keys()].sort());
  for (const [name, wait] of waits)
    wait.resolve(
      authResponse(
        browserOrigin + "/rest/v1/rpc/" + name,
        name === "fn_session_bootstrap"
          ? { ...baseline, selectedBudgetId: null, scopeRevision: 5 }
          : name === "fn_budgets_read"
            ? { scopeRevision: 5, budgets: rows }
            : updated,
      ),
    );
  await expect
    .poll(() => ready.budgetNavigation.getSnapshot().confirmed)
    .toEqual(updated);
  await expect
    .poll(() => controller.ready().bootstrap.selectedBudgetId)
    .toBeNull();
  await expect.poll(() => ready.budgets.getSnapshot().scopeRevision).toBe(5);
  expect(controller.ready().budgetNavigation).toBe(ready.budgetNavigation);
});

it("refreshes prerequisites for a settings change committed between the cursor and budget reads", async () => {
  const baseline = readyBootstrap();
  if (baseline.state !== "ready")
    throw new Error("Expected ready synthetic bootstrap");
  const rows = baseline.budgets.map((budget) => ({
    ...budget,
    receiptsFirst: false,
    shareDetailsVisibleToAll: false,
    sharingMode: "personal",
    isAiGenerated: false,
    themeId: null,
    iconSetId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  let revision = 4;
  let bootstraps = 0;
  const cursors: number[] = [];
  const { controller } = fixture(
    (url, init) => {
      const name = new URL(url).pathname.split("/").at(-1) ?? "";
      if (name === "fn_changes_read") {
        const { request } = z
          .object({ request: subscriptionRequestSchema })
          .parse(
            JSON.parse(typeof init.body === "string" ? init.body : "null"),
          );
        cursors.push(request.afterRevision);
        const current = revision;
        // Another device commits after this cursor read and before the budget read.
        revision = 5;
        return authResponse(url, {
          ...request,
          state: "changes",
          scopeRevision: current,
          minimumRetainedRevision: 0,
          changes:
            request.afterRevision < current
              ? [
                  {
                    entityKind: "settings",
                    entityId: sessionUser,
                    entityVersion: 2,
                    operation: "invalidate",
                    scopeRevision: 5,
                    requestId: null,
                  },
                ]
              : [],
        });
      }
      if (name === "fn_session_bootstrap") bootstraps += 1;
      return authResponse(
        url,
        name === "fn_budgets_read"
          ? { scopeRevision: revision, budgets: rows }
          : url.includes("/token?")
            ? authSession()
            : { ...baseline, scopeRevision: revision },
      );
    },
    { realtime: { transport: SyntheticSocket } },
  );
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const ready = controller.ready();
  await expect.poll(() => ready.budgets.getSnapshot().scopeRevision).toBe(5);
  const before = bootstraps;
  const socket = SyntheticSocket.sockets[0];
  if (!socket) throw new Error("Expected synthetic subscription peer");
  socket.receive({
    topic: `realtime:eb:v1:personal:${sessionUser}`,
    event: "broadcast",
    ref: null,
    join_ref: null,
    payload: {
      event: "reconcile",
      payload: {
        protocolVersion: 1,
        scope: { kind: "personal", id: sessionUser },
        reason: "queue-overflow",
      },
    },
  });
  await expect.poll(() => cursors.length).toBeGreaterThan(1);
  await expect.poll(() => bootstraps).toBe(before + 1);
  expect(cursors.slice(0, 2)).toEqual([4, 4]);
});

it("owns concurrent financial entry and clears retained snapshots and reads on sign-out", async () => {
  const budgetId = sessionUser;
  let blocked = false;
  const hold = deferredAuth<void>(),
    requests: string[] = [];
  const { controller } = fixture(async (url, init) => {
    if (
      ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some((name) =>
        url.endsWith(name),
      )
    ) {
      expect(JSON.parse(String(init.body))).toEqual({ request: { budgetId } });
      requests.push(url);
      if (blocked) await hold.promise;
      return authResponse(url, {
        budgetId,
        permission: "view",
        scopeRevision: 0,
        items: [],
      });
    }
    return authResponse(
      url,
      url.includes("/token?")
        ? authSession()
        : url.includes("/logout?")
          ? null
          : readyBootstrap(),
      url.includes("/logout?") ? 204 : 200,
    );
  });
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const entry = controller.ready().budgetEntry;
  const accounts = controller.ready().budgetAccounts;
  const categories = controller.ready().budgetCategories;
  const flows = controller.ready().budgetFlows;
  expect(flows.getSnapshot().collection).toBeNull();
  expect(categories.getSnapshot().collection).toBeNull();
  expect(accounts.getSnapshot().collection).toBeNull();
  await expect(entry.open(budgetId)).resolves.toMatchObject({
    budgetId,
    destination: "accounts",
  });
  expect(requests).toHaveLength(3);
  const collection = accounts.getSnapshot().collection!;
  const categoryCollection = categories.getSnapshot().collection!;
  const flowCollection = flows.getSnapshot().collection!;
  expect(flowCollection.getSnapshot()).toMatchObject({
    budgetId,
    permission: "view",
    closed: false,
  });
  expect(categoryCollection.getSnapshot()).toMatchObject({
    budgetId,
    permission: "view",
    closed: false,
  });
  expect(collection.getSnapshot()).toMatchObject({
    budgetId,
    permission: "view",
    closed: false,
  });
  blocked = true;
  const pending = expect(entry.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect.poll(() => requests.length).toBe(6);
  await controller.signOut();
  await pending;
  expect(entry.getSnapshot()).toMatchObject({
    status: "closed",
    budgetId: null,
    entry: null,
  });
  expect(accounts.getSnapshot()).toMatchObject({
    closed: true,
    collection: null,
  });
  expect(collection.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  expect(categories.getSnapshot()).toMatchObject({
    closed: true,
    collection: null,
  });
  expect(categoryCollection.getSnapshot()).toMatchObject({
    closed: true,
    rows: [],
  });
  expect(flows.getSnapshot()).toMatchObject({ closed: true, collection: null });
  expect(flowCollection.getSnapshot()).toMatchObject({
    closed: true,
    rows: [],
  });
  hold.resolve(undefined);
  await Promise.resolve();
  expect(entry.getSnapshot().entry).toBeNull();
  blocked = false;
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  expect(controller.ready().budgetCategories).not.toBe(categories);
  expect(
    controller.ready().budgetCategories.getSnapshot().collection,
  ).toBeNull();
  expect(controller.ready().budgetAccounts).not.toBe(accounts);
  expect(controller.ready().budgetAccounts.getSnapshot().collection).toBeNull();
  expect(controller.ready().budgetFlows).not.toBe(flows);
  expect(controller.ready().budgetFlows.getSnapshot().collection).toBeNull();
  expect(controller.ready().budgetEntry).not.toBe(entry);
  expect(controller.ready().budgetEntry.getSnapshot().status).toBe("idle");
});

it.each(["EB_MEMBERSHIP_REQUIRED", "EB_UNAUTHENTICATED"] as const)(
  "clears all ready capabilities when an active budget reports %s",
  async (message) => {
    const budgetId = sessionUser;
    const { controller } = fixture((url) => {
      if (url.endsWith("fn_changes_read"))
        return authResponse(url, { code: "42501", message }, 403);
      if (
        ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some(
          (name) => url.endsWith(name),
        )
      )
        return authResponse(url, {
          budgetId,
          permission: "owner",
          scopeRevision: 0,
          items: [],
        });
      return authResponse(
        url,
        url.includes("/token?") ? authSession() : readyBootstrap(),
      );
    });
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const ready = controller.ready();
    await ready.budgetEntry.open(budgetId);
    const accountCollection = ready.budgetAccounts.getSnapshot().collection!;
    const categoryCollection = ready.budgetCategories.getSnapshot().collection!;
    const flowCollection = ready.budgetFlows.getSnapshot().collection!;
    await expect.poll(() => controller.getSnapshot().status).toBe("auth-error");
    expect(controller.getSnapshot()).toMatchObject({
      status: "auth-error",
      error: {
        code:
          message === "EB_MEMBERSHIP_REQUIRED"
            ? "membership_required"
            : "unauthenticated",
      },
    });
    expect(accountCollection.getSnapshot()).toMatchObject({
      closed: true,
      rows: [],
    });
    expect(categoryCollection.getSnapshot()).toMatchObject({
      closed: true,
      rows: [],
    });
    expect(flowCollection.getSnapshot()).toMatchObject({
      closed: true,
      rows: [],
    });
    expect(ready.budgetEntry.getSnapshot().status).toBe("closed");
    expect(ready.budgets.getSnapshot().rows).toEqual([]);
    expect(() => controller.ready()).toThrow();
  },
);

it("keeps the authenticated session usable after budget-specific access denial", async () => {
  const budgetId = sessionUser;
  const { controller } = fixture((url) => {
    if (url.endsWith("fn_changes_read"))
      return authResponse(url, { code: "42501", message: "EB_DENIED" }, 403);
    if (
      ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some((name) =>
        url.endsWith(name),
      )
    )
      return authResponse(url, {
        budgetId,
        permission: "owner",
        scopeRevision: 0,
        items: [],
      });
    return authResponse(
      url,
      url.includes("/token?") ? authSession() : readyBootstrap(),
    );
  });
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const ready = controller.ready();
  await ready.budgetEntry.open(budgetId);
  await expect
    .poll(() => ready.budgetEntry.getSnapshot().status)
    .toBe("denied");
  expect(controller.getSnapshot().status).toBe("ready");
  expect(controller.ready().budgetAccounts.getSnapshot().collection).toBeNull();
  expect(
    controller.ready().budgetCategories.getSnapshot().collection,
  ).toBeNull();
  expect(controller.ready().budgetFlows.getSnapshot().collection).toBeNull();
  expect(controller.ready().budgetEntry).toBe(ready.budgetEntry);
});

it("binds category recovery to the hosted person and instance across sign-out and fresh sign-in", async () => {
  const budgetId = sessionUser;
  const requestId = "00000000-0000-4000-8000-000000000081";
  const categoryId = "00000000-0000-4000-8000-000000000082";
  const command = categoryCommandSchema.parse({
    command: "category.create",
    requestId,
    budgetId,
    input: { name: "Synthetic recovered category", type: "expense" },
  });
  const saved = {
    id: categoryId,
    budgetId,
    name: "Synthetic recovered category",
    type: "expense",
    parentId: null,
    description: null,
    iconName: null,
    sortOrder: "1",
    version: 1,
    createdAt: "2026-11-05T00:00:00.000Z",
    updatedAt: "2026-11-05T00:00:00.000Z",
  };
  const mutationStorage = memoryStorage();
  const requests: unknown[] = [];
  let committed = false;
  const { controller } = fixture(
    (url, init) => {
      if (url.endsWith("fn_category_mutate")) {
        expect(new Headers(init.headers).get("authorization")).toBe(
          `Bearer ${authSession().access_token}`,
        );
        requests.push(
          categoryCommandSchema.parse(JSON.parse(String(init.body)).request),
        );
        committed = true;
        if (requests.length === 1) throw new Error("Synthetic lost response");
        return authResponse(url, {
          requestId,
          entities: [{ kind: "category", entity: saved }],
          deleted: [],
          scopeRevision: 1,
        });
      }
      if (
        ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some(
          (name) => url.endsWith(name),
        )
      )
        return authResponse(url, {
          budgetId,
          permission: "owner",
          scopeRevision: committed ? 1 : 0,
          items: committed && url.endsWith("fn_categories_read") ? [saved] : [],
        });
      if (url.endsWith("fn_changes_read")) {
        const request = subscriptionRequestSchema.parse(
          JSON.parse(String(init.body)).request,
        );
        return authResponse(url, {
          ...request,
          state: "changes",
          scopeRevision: committed ? 1 : 0,
          minimumRetainedRevision: 0,
          changes:
            committed && request.afterRevision === 0
              ? [
                  {
                    entityKind: "category",
                    entityId: categoryId,
                    entityVersion: 1,
                    scopeRevision: 1,
                    operation: "upsert",
                    requestId,
                  },
                ]
              : [],
        });
      }
      return authResponse(
        url,
        url.includes("/token?")
          ? authSession()
          : url.includes("/logout?")
            ? null
            : readyBootstrap(),
        url.includes("/logout?") ? 204 : 200,
      );
    },
    { mutationStorage },
  );
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const ready = controller.ready();
  await ready.budgetEntry.open(budgetId);
  const collection = ready.budgetCategories.getSnapshot().collection!;
  await expect(collection.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  const journal = createBrowserCategoryJournal(
    mutationStorage,
    hostedPreferenceScope(browserConnection.projectReference, ready.context),
    budgetId,
  );
  expect(journal.read()).toEqual([command]);
  expect(
    createBrowserCategoryJournal(
      mutationStorage,
      { instance: categoryId, user: ready.context.userId },
      budgetId,
    ).read(),
  ).toEqual([]);
  await controller.signOut();
  expect(collection.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  await controller.ready().budgetEntry.open(budgetId);
  const recovered = controller
    .ready()
    .budgetCategories.getSnapshot().collection!;
  expect(recovered.getSnapshot()).toMatchObject({
    confirmed: [saved],
    pending: [{ requestId, status: "uncertain" }],
  });
  expect(recovered.getSnapshot().rows[0]?.pending).toBeNull();
  await recovered.retry(requestId);
  expect(requests).toEqual([command, command]);
  expect(journal.read()).toEqual([]);
  expect(recovered.getSnapshot().confirmed).toEqual([saved]);
});

it("binds flow recovery to the hosted person and instance across sign-out and fresh sign-in", async () => {
  const budgetId = sessionUser;
  const requestId = "00000000-0000-4000-8000-000000000081";
  const flowId = "00000000-0000-4000-8000-000000000082";
  const command = flowCommandSchema.parse({
    command: "flow.create",
    requestId,
    budgetId,
    input: {
      name: "Synthetic recovered flow",
      accountId: budgetId,
      categoryId: budgetId,
      schedules: [],
    },
  });
  const saved = {
    id: flowId,
    budgetId,
    name: "Synthetic recovered flow",
    accountId: budgetId,
    categoryId: budgetId,
    transferToAccountId: null,
    autoPay: false,
    showProgress: false,
    spansPeriod: false,
    bankDescription: null,
    schedules: [],
    description: null,
    sortOrder: "1",
    version: 1,
    createdAt: "2026-11-05T00:00:00.000Z",
    updatedAt: "2026-11-05T00:00:00.000Z",
  };
  const mutationStorage = memoryStorage();
  const requests: unknown[] = [];
  let committed = false;
  const { controller } = fixture(
    (url, init) => {
      if (url.endsWith("fn_flow_mutate")) {
        expect(new Headers(init.headers).get("authorization")).toBe(
          `Bearer ${authSession().access_token}`,
        );
        requests.push(
          flowCommandSchema.parse(JSON.parse(String(init.body)).request),
        );
        committed = true;
        if (requests.length === 1) throw new Error("Synthetic lost response");
        return authResponse(url, {
          requestId,
          entities: [{ kind: "flow", entity: saved }],
          deleted: [],
          scopeRevision: 1,
        });
      }
      if (
        ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some(
          (name) => url.endsWith(name),
        )
      )
        return authResponse(url, {
          budgetId,
          permission: "owner",
          scopeRevision: committed ? 1 : 0,
          items: committed && url.endsWith("fn_flows_read") ? [saved] : [],
        });
      if (url.endsWith("fn_changes_read")) {
        const request = subscriptionRequestSchema.parse(
          JSON.parse(String(init.body)).request,
        );
        return authResponse(url, {
          ...request,
          state: "changes",
          scopeRevision: committed ? 1 : 0,
          minimumRetainedRevision: 0,
          changes:
            committed && request.afterRevision === 0
              ? [
                  {
                    entityKind: "flow",
                    entityId: flowId,
                    entityVersion: 1,
                    scopeRevision: 1,
                    operation: "upsert",
                    requestId,
                  },
                ]
              : [],
        });
      }
      return authResponse(
        url,
        url.includes("/token?")
          ? authSession()
          : url.includes("/logout?")
            ? null
            : readyBootstrap(),
        url.includes("/logout?") ? 204 : 200,
      );
    },
    { mutationStorage },
  );
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const ready = controller.ready();
  await ready.budgetEntry.open(budgetId);
  const collection = ready.budgetFlows.getSnapshot().collection!;
  await expect(collection.mutate(command)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  const journal = createBrowserFlowJournal(
    mutationStorage,
    hostedPreferenceScope(browserConnection.projectReference, ready.context),
    budgetId,
  );
  expect(journal.read()).toEqual([command]);
  expect(
    createBrowserFlowJournal(
      mutationStorage,
      { instance: flowId, user: ready.context.userId },
      budgetId,
    ).read(),
  ).toEqual([]);
  expect(
    createBrowserFlowJournal(
      mutationStorage,
      {
        instance: hostedPreferenceScope(
          browserConnection.projectReference,
          ready.context,
        ).instance,
        user: flowId,
      },
      budgetId,
    ).read(),
  ).toEqual([]);
  expect(
    ready.budgetAccounts.getSnapshot().collection?.getSnapshot().pending,
  ).toEqual([]);
  expect(
    ready.budgetCategories.getSnapshot().collection?.getSnapshot().pending,
  ).toEqual([]);
  await controller.signOut();
  expect(collection.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  await controller.ready().budgetEntry.open(budgetId);
  const recovered = controller.ready().budgetFlows.getSnapshot().collection!;
  expect(recovered.getSnapshot()).toMatchObject({
    confirmed: [saved],
    pending: [{ requestId, status: "uncertain" }],
  });
  expect(recovered.getSnapshot().rows[0]?.pending).toBeNull();
  await recovered.retry(requestId);
  expect(requests).toEqual([command, command]);
  expect(journal.read()).toEqual([]);
  expect(recovered.getSnapshot().confirmed).toEqual([saved]);
});

it.each(["EB_MEMBERSHIP_REQUIRED", "EB_UNAUTHENTICATED"] as const)(
  "retires the authenticated financial lifetime when the flow read returns %s",
  async (message) => {
    let denied = false;
    const budgetId = sessionUser;
    const { controller } = fixture((url) => {
      if (denied && url.endsWith("fn_flows_read"))
        return authResponse(url, { code: "42501", message }, 403);
      if (
        ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some(
          (name) => url.endsWith(name),
        )
      )
        return authResponse(url, {
          budgetId,
          permission: "owner",
          scopeRevision: 0,
          items: [],
        });
      return authResponse(
        url,
        url.includes("/token?") ? authSession() : readyBootstrap(),
      );
    });
    controller.select(browserConnection);
    await signedOut(controller);
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    const ready = controller.ready();
    await ready.budgetEntry.open(budgetId);
    const collections = [
      ready.budgetAccounts,
      ready.budgetCategories,
      ready.budgetFlows,
    ].map((owner) => owner.getSnapshot().collection!);
    denied = true;
    const code =
      message === "EB_MEMBERSHIP_REQUIRED"
        ? "membership_required"
        : "unauthenticated";
    await expect(
      ready.budgetFlows.getSnapshot().collection!.refresh(),
    ).rejects.toMatchObject({ code });
    expect(controller.getSnapshot()).toMatchObject({
      status: "auth-error",
      error: { code },
    });
    for (const collection of collections)
      expect(collection.getSnapshot()).toMatchObject({
        closed: true,
        rows: [],
      });
    expect(ready.budgetEntry.getSnapshot().status).toBe("closed");
    expect(ready.budgets.getSnapshot().rows).toEqual([]);
    expect(() => controller.ready()).toThrow();
  },
);

it("constructs Home without another prerequisite read and retires all data after Home membership refusal", async () => {
  const summary = {
    recentReceipts: [],
    recentShoppingLists: [],
    recentRecipes: [],
    themes: [],
    iconSets: [],
  };
  let denied = false;
  const { controller, fetch } = fixture((url) =>
    authResponse(
      url,
      url.includes("/token?")
        ? authSession()
        : url.endsWith("/fn_home_dashboard_read")
          ? denied
            ? { code: "42501", message: "EB_MEMBERSHIP_REQUIRED" }
            : summary
          : readyBootstrap(),
      url.endsWith("/fn_home_dashboard_read") && denied ? 403 : 200,
    ),
  );
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const ready = controller.ready();
  expect(ready.home.getSnapshot().status).toBe("idle");
  expect(
    fetch.mock.calls.filter(([url]) => url.endsWith("/fn_home_dashboard_read")),
  ).toHaveLength(0);
  await ready.home.refresh();
  expect(ready.home.getSnapshot().summary).toEqual(summary);
  denied = true;
  await expect(ready.home.refresh()).rejects.toMatchObject({
    code: "membership_required",
  });
  expect(controller.getSnapshot()).toMatchObject({
    status: "auth-error",
    error: { code: "membership_required" },
  });
  expect(ready.home.getSnapshot()).toEqual({
    status: "closed",
    summary: null,
    error: null,
  });
  expect(ready.budgets.getSnapshot().rows).toEqual([]);
  expect(() => controller.ready()).toThrow(
    expect.objectContaining({ code: "unauthenticated" }),
  );
  expect(
    fetch.mock.calls.filter(([url]) => url.endsWith("/fn_home_dashboard_read")),
  ).toHaveLength(2);
});
it("fences a held Home response after switching away from its browser session", async () => {
  const held = deferredAuth<Response>();
  let requested = false,
    homeUrl = "";
  const { controller } = fixture((url) => {
    if (url.endsWith("/fn_home_dashboard_read")) {
      requested = true;
      homeUrl = url;
      return held.promise;
    }
    return authResponse(
      url,
      url.includes("/token?") ? authSession() : readyBootstrap(),
    );
  });
  controller.select(browserConnection);
  await signedOut(controller);
  await controller.signIn(password);
  await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  const home = controller.ready().home;
  const outcome = expect(home.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  await expect.poll(() => requested).toBe(true);
  controller.disconnect();
  await outcome;
  held.resolve(
    authResponse(homeUrl, {
      recentReceipts: [],
      recentShoppingLists: [],
      recentRecipes: [],
      themes: [{ id: sessionUser, name: "Synthetic late" }],
      iconSets: [],
    }),
  );
  await Promise.resolve();
  expect(home.getSnapshot()).toEqual({
    status: "closed",
    summary: null,
    error: null,
  });
  expect(controller.getSnapshot().status).toBe("unselected");
});
