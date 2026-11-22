import { expect, it } from "vitest";
import { createProvisioningServiceCoordinator as create } from "../src/provisioning-service-coordinator.js";
import {
  currentProject,
  origin,
  record,
  credential,
  intent,
} from "./provisioning-migration-fixture.js";
const signal = () => new AbortController().signal;
function fixture(configuration: unknown = {}) {
  const owner = new AbortController(),
    calls: { url: string; init: RequestInit }[] = [];
  const state = {
    values: {
      auth: false as boolean | null,
      realtime: false as boolean | null,
    },
    origin: { ...origin },
    originReads: 0,
    projectStatus: 200,
    patches: { auth: 0, realtime: 0 },
    patchStatus: { auth: 200, realtime: 204 },
    apply: { auth: true, realtime: true },
    malformedEmpty: false,
    readReplies: { auth: undefined as unknown, realtime: undefined as unknown },
    patchReply: undefined as unknown,
    onRead: async (service: "auth" | "realtime") => {
      void service;
    },
    onPatch: async (service: "auth" | "realtime") => {
      void service;
    },
    onOriginRead: async () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push({ url, init });
      let result: unknown,
        status = 200;
      if (url.endsWith("/config/auth") || url.endsWith("/config/realtime")) {
        const service = url.endsWith("/auth") ? "auth" : "realtime",
          key = service === "auth" ? "disable_signup" : "private_only";
        if (init.method === "PATCH") {
          state.patches[service]++;
          expect(JSON.parse(String(init.body))).toEqual({ [key]: true });
          status = state.patchStatus[service];
          if (status < 300 && state.apply[service])
            state.values[service] = true;
          await state.onPatch(service);
          result =
            state.patchReply === undefined
              ? { [key]: state.values[service], smtp_pass: "private-setting" }
              : state.patchReply;
        } else {
          await state.onRead(service);
          result =
            state.readReplies[service] === undefined
              ? {
                  [key]: state.values[service],
                  smtp_pass: "private-setting",
                  unrelated: "private-setting",
                }
              : state.readReplies[service];
        }
      } else if (init.method === "POST") {
        state.originReads++;
        await state.onOriginRead();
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
        result = currentProject;
        status = state.projectStatus;
      }
      const response =
        status === 204
          ? state.malformedEmpty
            ? new Response("private-setting", { status: 200 })
            : new Response(null, { status: 204 })
          : Response.json(result, { status });
      if (status === 204 && state.malformedEmpty)
        Object.defineProperty(response, "status", { value: 204 });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const coordinator = create(
    intent.buildId,
    configuration,
    effects,
    owner.signal,
  );
  return {
    owner,
    calls,
    state,
    effects,
    coordinator,
    renew: () => create(intent.buildId, configuration, effects, signal()),
  };
}
it("starts independent current-original and both service reads together and projects no provider secrets", async () => {
  const f = fixture();
  f.state.values.realtime = null;
  const pending = f.coordinator.read(origin, record, credential, signal());
  expect(f.calls).toHaveLength(4);
  const observed = await pending;
  expect(observed).toEqual({
    origin,
    auth: { service: "auth", value: false, configured: false },
    realtime: { service: "realtime", value: null, configured: false },
  });
  expect(Object.isFrozen(observed)).toBe(true);
  expect(Object.isFrozen(observed.auth)).toBe(true);
  expect(JSON.stringify(observed)).not.toContain("private-setting");
  expect(f.state.patches).toEqual({ auth: 0, realtime: 0 });
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("captures credentials and effects, refreshes the original before each patch and requires current readback", async () => {
  const f = fixture(),
    token = { ...credential };
  f.state.onRead = async () => {
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replaced");
    };
  };
  const observed = await f.coordinator.configure(
    origin,
    record,
    token,
    signal(),
  );
  expect(observed.auth.configured).toBe(true);
  expect(observed.realtime.configured).toBe(true);
  expect(f.state.originReads).toBe(4);
  expect(f.state.patches).toEqual({ auth: 1, realtime: 1 });
  for (const service of ["auth", "realtime"])
    expect(
      f.calls.filter(
        (call) =>
          call.url.endsWith("/config/" + service) && call.init.method === "GET",
      ),
    ).toHaveLength(2);
  expect(
    f.calls.every(
      (call) =>
        new Headers(call.init.headers).get("authorization") ===
        "Bearer " + credential.managementToken,
    ),
  ).toBe(true);
  expect(
    f.calls.every(
      (call) =>
        call.init.redirect === "error" &&
        call.init.credentials === "omit" &&
        call.init.referrerPolicy === "no-referrer",
    ),
  ).toBe(true);
  expect(JSON.stringify(observed)).not.toContain("private-setting");
  expect(
    await f.coordinator.configure(origin, record, credential, signal()),
  ).toEqual(observed);
  expect(f.state.patches).toEqual({ auth: 1, realtime: 1 });
});
it.each(["auth", "realtime"] as const)(
  "reconciles a lost %s patch reply without repeating its already committed setting",
  async (service) => {
    const f = fixture(),
      other = service === "auth" ? "realtime" : "auth";
    f.state.values[other] = true;
    f.state.onPatch = async () => {
      throw new Error("lost patch response with private-setting");
    };
    await expect(
      f.coordinator.configure(origin, record, credential, signal()),
    ).rejects.toThrow("retry_later");
    const observed = await f
      .renew()
      .configure(origin, record, credential, signal());
    expect(observed.auth.configured && observed.realtime.configured).toBe(true);
    expect(f.state.patches[service]).toBe(1);
    expect(f.state.patches[other]).toBe(0);
  },
);
it("repairs explicit unknown settings with fixed desired values without treating null as success", async () => {
  const f = fixture();
  f.state.values = { auth: null, realtime: null };
  const before = await f.coordinator.read(origin, record, credential, signal());
  expect(before.auth.value).toBeNull();
  expect(before.realtime.value).toBeNull();
  expect(before.auth.configured || before.realtime.configured).toBe(false);
  const after = await f.coordinator.configure(
    origin,
    record,
    credential,
    signal(),
  );
  expect(after.auth.configured && after.realtime.configured).toBe(true);
  expect(f.state.patches).toEqual({ auth: 1, realtime: 1 });
});
it.each(["auth", "realtime"] as const)(
  "a successful %s acknowledgment is insufficient when current readback still disagrees",
  async (service) => {
    const f = fixture();
    f.state.values[service === "auth" ? "realtime" : "auth"] = true;
    f.state.apply[service] = false;
    f.state.patchReply = { disable_signup: true };
    await expect(
      f.coordinator.configure(origin, record, credential, signal()),
    ).rejects.toThrow("recovery_required");
    expect(f.state.patches[service]).toBe(1);
  },
);
it("current readback can confirm Auth after a valid but stale patch reply", async () => {
  const f = fixture();
  f.state.values.realtime = true;
  f.state.patchReply = { disable_signup: false };
  expect(
    (await f.coordinator.configure(origin, record, credential, signal())).auth
      .configured,
  ).toBe(true);
  expect(f.state.patches.auth).toBe(1);
});
it("malformed Auth write metadata preserves uncertainty until fresh readback on resume", async () => {
  const f = fixture();
  f.state.values.realtime = true;
  f.state.patchReply = { private: "private-setting" };
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(
    (await f.renew().configure(origin, record, credential, signal())).auth
      .configured,
  ).toBe(true);
  expect(f.state.patches.auth).toBe(1);
});
it.each(["empty-stream", "stalled-stream", "nonzero-length"] as const)(
  "checks a native-style 204 %s within the response deadline",
  async (mode) => {
    const f = fixture({ timeoutMs: 100 });
    f.state.values.auth = true;
    const fetch = f.effects.fetch;
    f.effects.fetch = async (url, init) => {
      const response = await fetch(url, init);
      if (response.status !== 204) return response;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          if (mode !== "stalled-stream") controller.close();
        },
      });
      const native = new Response(stream, {
        headers: mode === "nonzero-length" ? { "content-length": "1" } : {},
      });
      Object.defineProperties(native, {
        status: { value: 204 },
        url: { value: url },
      });
      return native;
    };
    const pending = f.renew().configure(origin, record, credential, signal());
    if (mode === "empty-stream")
      expect((await pending).realtime.configured).toBe(true);
    else
      await expect(pending).rejects.toThrow(
        mode === "stalled-stream" ? "retry_later" : "capability_unavailable",
      );
    expect(f.state.patches.realtime).toBe(1);
    expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  },
);
it("rejects a nonempty 204 boundary without trying to parse or publish the private response", async () => {
  const f = fixture();
  f.state.values.auth = true;
  f.state.malformedEmpty = true;
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(
    (await f.renew().configure(origin, record, credential, signal())).realtime
      .configured,
  ).toBe(true);
  expect(f.state.patches.realtime).toBe(1);
});
it("refuses malformed reads before any patches and retires pending siblings", async () => {
  const f = fixture();
  f.state.readReplies.auth = { unrelated: "private-setting" };
  f.state.onRead = (service) =>
    service === "realtime" ? new Promise(() => {}) : Promise.resolve();
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.state.patches).toEqual({ auth: 0, realtime: 0 });
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it.each(["initial", "before-patch"] as const)(
  "a replaced original at %s cannot change service settings",
  async (when) => {
    const f = fixture();
    f.state.onOriginRead = async () => {
      if (when === "initial" || f.state.originReads > 1)
        f.state.origin.originId = "00000000-0000-4000-8000-000000000004";
    };
    await expect(
      f.coordinator.configure(origin, record, credential, signal()),
    ).rejects.toThrow("duplicate_request_mismatch");
    expect(f.state.patches).toEqual({ auth: 0, realtime: 0 });
  },
);
it("a different creation build or unclaimed origin is refused before I/O", async () => {
  const f = fixture(),
    wrong = create("c".repeat(64), {}, f.effects, signal());
  await expect(
    wrong.configure(origin, record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  await expect(
    f.coordinator.configure(
      { ...origin, intent: null, project: null },
      record,
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(0);
});
it.each([401, 403, 429, 500])(
  "refused Auth PATCH %s can resume by changing only the still-required setting",
  async (status) => {
    const f = fixture();
    f.state.values.realtime = true;
    f.state.patchStatus.auth = status;
    await expect(
      f.coordinator.configure(origin, record, credential, signal()),
    ).rejects.toThrow();
    expect(f.state.values.auth).toBe(false);
    f.state.patchStatus.auth = 200;
    const result = await f
      .renew()
      .configure(origin, record, credential, signal());
    expect(result.auth.configured && result.realtime.configured).toBe(true);
    expect(f.state.patches).toEqual({ auth: 2, realtime: 0 });
  },
);
it.each(["caller", "owner"] as const)(
  "%s retirement after a patch prevents late readback publication",
  async (which) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.values.realtime = true;
    f.state.onPatch = async () => {
      (which === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.coordinator.configure(origin, record, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
    expect(f.state.patches.auth).toBe(1);
    expect(
      (await f.renew().configure(origin, record, credential, signal())).auth
        .configured,
    ).toBe(true);
    expect(f.state.patches.auth).toBe(1);
  },
);
it("bounds a stalled read and retires independent current-original requests", async () => {
  const f = fixture({ timeoutMs: 20 });
  f.state.onRead = () => new Promise(() => {});
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.patches).toEqual({ auth: 0, realtime: 0 });
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("denied current project authority cannot publish configuration observations", async () => {
  const f = fixture();
  f.state.projectStatus = 403;
  await expect(
    f.coordinator.read(origin, record, credential, signal()),
  ).rejects.toThrow("denied");
  expect(f.state.patches).toEqual({ auth: 0, realtime: 0 });
});
it("late owner retirement during outer cleanup prevents a successful read result", async () => {
  const f = fixture();
  f.state.onRead = async (service) => {
    if (service === "realtime")
      f.calls
        .at(-1)!
        .init.signal!.addEventListener(
          "abort",
          () => queueMicrotask(() => f.owner.abort()),
          { once: true },
        );
  };
  await expect(
    f.coordinator.read(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
});
it("already retired owners perform no requests", async () => {
  const f = fixture();
  f.owner.abort();
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
});

it("rechecks a previously configured service after changing its sibling before returning readiness", async () => {
  const f = fixture();
  f.state.values.auth = true;
  f.state.onPatch = async (service) => {
    if (service === "realtime") f.state.values.auth = false;
  };
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.state.patches).toEqual({ auth: 0, realtime: 1 });
});

it("rechecks original authority after successful service patches before returning readiness", async () => {
  const f = fixture();
  f.state.values.auth = true;
  f.state.onPatch = async () => {
    f.state.origin.originId = "00000000-0000-4000-8000-000000000004";
  };
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.patches).toEqual({ auth: 0, realtime: 1 });
});
