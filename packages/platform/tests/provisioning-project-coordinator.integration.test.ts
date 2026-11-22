/// <reference lib="es2024.promise" />
import { afterEach, expect, it, vi } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import {
  parseProvisioningProjectRecord,
  mergeProvisioningProjectRecords,
  markProvisioningProjectDispatched,
  observeProvisioningProject,
  type ProvisioningProjectRecord,
} from "@essential-budget/core/hosted-provisioning-recovery";
import { createProvisioningProjectCoordinator as create } from "../src/provisioning-project-coordinator.js";
import { createProvisioningProjectCreation } from "../src/provisioning-project-creation.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const credential = { managementToken: "sbp_fc_synthetic_only" };
const wire = {
  ref: "abcdefghijklmnopqrst",
  organization_slug: intent.organizationSlug,
  name: "essential-budget-" + intent.runId,
  region: intent.region,
  created_at: intent.requestedAt,
  status: "COMING_UP",
};
const signal = () => new AbortController().signal;
function response(url: string, input: unknown, status = 200) {
  const value = Response.json(input, { status });
  Object.defineProperty(value, "url", { value: url });
  return value;
}
function fixture() {
  const lifetime = new AbortController(),
    storeLifetime = new AbortController();
  let record: ProvisioningProjectRecord | null = null;
  const store = {
    signal: storeLifetime.signal,
    prepare: vi.fn(async (input: unknown, signal: AbortSignal) => {
      signal.throwIfAborted();
      const prepared = parseProvisioningProjectRecord({
        format: 1,
        intent: input,
        dispatched: false,
        project: null,
      });
      record =
        record === null
          ? prepared
          : mergeProvisioningProjectRecords(record, prepared);
      return record;
    }),
    read: vi.fn(async (id: string, signal: AbortSignal) => {
      signal.throwIfAborted();
      expect(id).toBe(intent.runId);
      return record;
    }),
    claim: vi.fn(async (input: unknown, signal: AbortSignal) => {
      signal.throwIfAborted();
      expect(input).toEqual(intent);
      if (record === null) throw new DomainError("not_found");
      if (record.dispatched) return null;
      record = markProvisioningProjectDispatched(record);
      return record;
    }),
    observe: vi.fn(
      async (input: unknown, project: unknown, signal: AbortSignal) => {
        signal.throwIfAborted();
        expect(input).toEqual(intent);
        record = observeProvisioningProject(record, project);
        return record;
      },
    ),
  };
  const state: {
    plan: string | undefined;
    unavailable: string | undefined;
    projects: (typeof wire)[];
    health: string;
  } = {
    plan: "free",
    unavailable: undefined,
    projects: [],
    health: "COMING_UP",
  };
  const requests: { url: string; init: RequestInit & { cache: "no-store" } }[] =
    [];
  const fetch = vi.fn(
    async (url: string, init: RequestInit & { cache: "no-store" }) => {
      requests.push({ url, init });
      if (init.method === "POST") {
        expect(record?.dispatched).toBe(true);
        state.projects = [wire];
        return response(url, wire, 201);
      }
      if (url.endsWith("/organizations/" + intent.organizationSlug))
        return response(url, {
          id: "synthetic-id",
          name: "Synthetic organization",
          plan: state.plan,
        });
      if (url.includes("available-regions"))
        return response(url, {
          all: {
            specific: [
              {
                code: intent.region,
                name: "East US",
                type: "specific",
                provider: "AWS",
                status: state.unavailable,
              },
            ],
          },
        });
      if (url.includes("/projects?"))
        return response(url, {
          projects: state.projects.map((project) => ({
            ...project,
            is_branch: false,
          })),
          pagination: { offset: 0, limit: 100, count: state.projects.length },
        });
      if (url.includes("/health?"))
        return response(
          url,
          ["auth", "db", "rest", "storage", "realtime"].map((name) => ({
            name,
            status: state.health,
          })),
        );
      return response(
        url,
        state.projects.find((project) => url.endsWith(project.ref)) ?? wire,
      );
    },
  );
  const random = {
    getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto),
  };
  const effects = { store, fetch, random };
  const coordinator = create({}, effects, lifetime.signal);
  return {
    coordinator,
    effects,
    store,
    state,
    lifetime,
    storeLifetime,
    requests,
    get record() {
      return record;
    },
    posts: () => requests.filter((value) => value.init.method === "POST"),
    async approval() {
      return {
        review: await coordinator.review(intent, credential, signal()),
        acceptOrganizationPlan: true,
      };
    },
  };
}
afterEach(() => vi.restoreAllMocks());

it("does not expose an exception that impersonates a DomainError with an arbitrary code", async () => {
  const f = fixture(),
    approval = await f.approval();
  f.store.prepare.mockRejectedValueOnce(
    Object.assign(new DomainError("denied"), {
      code: "synthetic-private-diagnostic",
    }),
  );
  await expect(
    f.coordinator.create(approval, credential, signal()),
  ).rejects.toMatchObject({ code: "retry_later", message: "retry_later" });
  expect(f.posts()).toHaveLength(0);
});

it("refreshes review, commits before POST, persists the original and reads all readiness services", async () => {
  const f = fixture(),
    approval = await f.approval();
  const created = await f.coordinator.create(approval, credential, signal());
  expect(created.project?.reference).toBe(wire.ref);
  expect(f.posts()).toHaveLength(1);
  const post = f.posts()[0]!;
  expect(post.init).toMatchObject({
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  const body: unknown = JSON.parse(String(post.init.body));
  expect(body).toMatchObject({
    db_pass: expect.stringMatching(/^[a-f0-9]{64}$/),
    organization_slug: intent.organizationSlug,
    region_selection: { type: "specific", code: intent.region },
  });
  expect(Object.keys(body as object).sort()).toEqual([
    "db_pass",
    "db_sql",
    "name",
    "organization_slug",
    "region_selection",
  ]);
  expect(JSON.stringify(created)).not.toMatch(/sbp_|db_pass|managementToken/);
  const pending = await f.coordinator.reconcile(intent, credential, signal());
  expect(pending).toMatchObject({
    status: "observed",
    health: { ready: false },
    record: created,
  });
  f.state.health = "ACTIVE_HEALTHY";
  expect(
    await f.coordinator.reconcile(intent, credential, signal()),
  ).toMatchObject({ status: "observed", health: { ready: true } });
  await expect(
    f.coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.posts()).toHaveLength(1);
  expect(f.requests.every((request) => request.init.signal?.aborted)).toBe(
    true,
  );
});

it("starts independent organization and region reads concurrently", async () => {
  const f = fixture(),
    wait = Promise.withResolvers<void>(),
    seen: string[] = [];
  const fetch = async (
    url: string,
    init: RequestInit & { cache: "no-store" },
  ) => {
    seen.push(url);
    await wait.promise;
    return f.effects.fetch(url, init);
  };
  const coordinator = create({}, { ...f.effects, fetch }, signal());
  const review = coordinator.review(intent, credential, signal());
  expect(seen).toHaveLength(2);
  wait.resolve();
  await review;
});

it.each(["pro", undefined])(
  "requires another review when the current plan changes to %s",
  async (plan) => {
    const f = fixture(),
      approval = await f.approval();
    f.state.plan = plan;
    await expect(
      f.coordinator.create(approval, credential, signal()),
    ).rejects.toThrow("duplicate_request_mismatch");
    expect(f.store.claim).not.toHaveBeenCalled();
    expect(f.posts()).toHaveLength(0);
  },
);
it("accepts a freshly reviewed paid plan only with explicit consent", async () => {
  const f = fixture();
  f.state.plan = "pro";
  const approval = await f.approval();
  expect(() =>
    f.coordinator.create(
      { ...approval, acceptOrganizationPlan: false },
      credential,
      signal(),
    ),
  ).toThrow("invalid_input");
  await f.coordinator.create(approval, credential, signal());
  expect(f.posts()).toHaveLength(1);
});
it.each(["capacity", "other"])(
  "does not claim when the refreshed region becomes %s",
  async (reason) => {
    const f = fixture(),
      approval = await f.approval();
    f.state.unavailable = reason;
    await expect(
      f.coordinator.create(approval, credential, signal()),
    ).rejects.toThrow("capability_unavailable");
    expect(f.store.claim).not.toHaveBeenCalled();
    expect(f.posts()).toHaveLength(0);
  },
);
it("allows only one competing coordinator to create from the same committed intent", async () => {
  const f = fixture(),
    approval = await f.approval(),
    second = create({}, f.effects, signal());
  const results = await Promise.allSettled([
    f.coordinator.create(approval, credential, signal()),
    second.create(approval, credential, signal()),
  ]);
  expect(
    results.filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  expect(f.posts()).toHaveLength(1);
});
it("does not send before claim commit acknowledgment or after its cancellation", async () => {
  const f = fixture(),
    approval = await f.approval(),
    gate = Promise.withResolvers<void>();
  const original = f.store.claim.getMockImplementation()!;
  f.store.claim.mockImplementation(async (...args) => {
    const record = await original(...args);
    await gate.promise;
    return record;
  });
  const caller = new AbortController();
  const result = f.coordinator.create(approval, credential, caller.signal);
  await vi.waitFor(() => expect(f.record?.dispatched).toBe(true));
  expect(f.posts()).toHaveLength(0);
  caller.abort();
  await expect(result).rejects.toThrow("cancelled");
  gate.resolve();
  await Promise.resolve();
  expect(f.posts()).toHaveLength(0);
  expect(
    await f.coordinator.reconcile(intent, credential, signal()),
  ).toMatchObject({
    status: "not-observed",
    record: { dispatched: true, project: null },
  });
});
it("retains original uncertainty when commit acknowledgment is lost", async () => {
  const f = fixture(),
    approval = await f.approval(),
    original = f.store.claim.getMockImplementation()!;
  f.store.claim.mockImplementationOnce(async (...args) => {
    await original(...args);
    throw new Error("private-transaction-diagnostic");
  });
  await expect(
    f.coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("retry_later");
  await expect(
    f.coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.posts()).toHaveLength(0);
  expect(f.record?.dispatched).toBe(true);
});
it("discovers a committed project after the creation response is lost without repeating POST", async () => {
  const f = fixture(),
    approval = await f.approval();
  const fetch = async (
    url: string,
    init: RequestInit & { cache: "no-store" },
  ) => {
    const value = await f.effects.fetch(url, init);
    if (init.method === "POST") throw new Error("private-upstream-message");
    return value;
  };
  const coordinator = create({}, { ...f.effects, fetch }, signal());
  await expect(
    coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.record?.project).toBeNull();
  const recovered = await coordinator.reconcile(intent, credential, signal());
  expect(recovered).toMatchObject({
    status: "observed",
    record: { project: { reference: wire.ref } },
  });
  await expect(
    coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.posts()).toHaveLength(1);
});
it("recovers observation storage failure from the original project", async () => {
  const f = fixture(),
    approval = await f.approval();
  f.store.observe.mockRejectedValueOnce(new DomainError("retry_later"));
  await expect(
    f.coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.record?.project).toBeNull();
  expect(
    await f.coordinator.reconcile(intent, credential, signal()),
  ).toMatchObject({
    status: "observed",
    record: { project: { reference: wire.ref } },
  });
  expect(f.posts()).toHaveLength(1);
});
it.each([
  [401, "denied"],
  [403, "denied"],
  [429, "retry_later"],
  [500, "retry_later"],
  [200, "capability_unavailable"],
  [302, "capability_unavailable"],
] as const)("never retries creation after HTTP %s", async (status, code) => {
  const f = fixture(),
    approval = await f.approval();
  let posts = 0;
  const fetch = (url: string, init: RequestInit & { cache: "no-store" }) => {
    if (init.method === "POST") {
      posts++;
      return Promise.resolve(
        response(url, { private: "upstream-diagnostic" }, status),
      );
    }
    return f.effects.fetch(url, init);
  };
  const coordinator = create({}, { ...f.effects, fetch }, signal());
  await expect(
    coordinator.create(approval, credential, signal()),
  ).rejects.toThrow(code);
  await expect(
    coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(posts).toBe(1);
  expect(f.record?.dispatched).toBe(true);
});
it("retains absence and refuses ambiguous discovery without direct mutation", async () => {
  const f = fixture();
  await f.store.prepare(intent, signal());
  await f.store.claim(intent, signal());
  expect(
    await f.coordinator.reconcile(intent, credential, signal()),
  ).toMatchObject({ status: "not-observed" });
  f.state.projects = [wire, { ...wire, ref: "bcdefghijklmnopqrstu" }];
  expect(
    await f.coordinator.reconcile(intent, credential, signal()),
  ).toMatchObject({ status: "ambiguous" });
  f.state.projects = [{ ...wire, region: "us-west-1" }];
  expect(
    await f.coordinator.reconcile(intent, credential, signal()),
  ).toMatchObject({ status: "mismatch" });
  expect(f.store.observe).not.toHaveBeenCalled();
  expect(f.posts()).toHaveLength(0);
});
it("refuses an existing same-name candidate whose direct identity is unrelated", async () => {
  const f = fixture();
  await f.store.prepare(intent, signal());
  await f.store.claim(intent, signal());
  f.state.projects = [wire];
  const fetch = (url: string, init: RequestInit & { cache: "no-store" }) =>
    url.endsWith(wire.ref)
      ? Promise.resolve(response(url, { ...wire, organization_slug: "other" }))
      : f.effects.fetch(url, init);
  await expect(
    create({}, { ...f.effects, fetch }, signal()).reconcile(
      intent,
      credential,
      signal(),
    ),
  ).rejects.toThrow("invalid_input");
  expect(f.store.observe).not.toHaveBeenCalled();
  expect(f.posts()).toHaveLength(0);
});
it("retains known identity and refuses a conflicting direct creation time", async () => {
  const f = fixture();
  await f.coordinator.create(await f.approval(), credential, signal());
  f.state.projects = [{ ...wire, created_at: "2026-11-16T13:00:00.000Z" }];
  await expect(
    f.coordinator.reconcile(intent, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.record?.project?.createdAt).toBe(intent.requestedAt);
});
it("distinguishes missing and prepared originals and rejects substituted intent", async () => {
  const f = fixture();
  await expect(
    f.coordinator.reconcile(intent, credential, signal()),
  ).rejects.toThrow("not_found");
  await f.store.prepare(intent, signal());
  expect(
    await f.coordinator.reconcile(intent, credential, signal()),
  ).toMatchObject({ status: "prepared" });
  await expect(
    f.coordinator.reconcile(
      { ...intent, buildId: "b".repeat(64) },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.requests).toHaveLength(0);
});
it.each(["caller", "owner", "store"] as const)(
  "retires %s before any creation effect",
  async (kind) => {
    const f = fixture(),
      approval = await f.approval(),
      caller = new AbortController();
    ({ caller, owner: f.lifetime, store: f.storeLifetime })[kind].abort();
    await expect(
      f.coordinator.create(approval, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.store.prepare).not.toHaveBeenCalled();
    expect(f.posts()).toHaveLength(0);
  },
);
it("bounds an uncooperative request and never publishes its late creation response", async () => {
  const f = fixture(),
    approval = await f.approval(),
    pending = Promise.withResolvers<Response>();
  let posted: string | undefined;
  const fetch = (url: string, init: RequestInit & { cache: "no-store" }) => {
    if (init.method === "POST") {
      posted = url;
      return pending.promise;
    }
    return f.effects.fetch(url, init);
  };
  const coordinator = create(
    { timeoutMs: 100 },
    { ...f.effects, fetch },
    signal(),
  );
  await expect(
    coordinator.create(approval, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(posted).toBe("https://api.supabase.com/v1/projects");
  const late = response(posted!, wire, 201),
    cancel = vi.spyOn(late.body!, "cancel");
  pending.resolve(late);
  await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  expect(f.store.observe).not.toHaveBeenCalled();
  expect(f.record?.dispatched).toBe(true);
});
it("captures caller inputs and effects before awaiting network work", async () => {
  const f = fixture(),
    approval = await f.approval(),
    input = {
      ...approval,
      review: { ...approval.review, intent: { ...approval.review.intent } },
    },
    token = { ...credential };
  const result = f.coordinator.create(input, token, signal());
  input.review.intent.groupName = "Changed";
  token.managementToken = "changed";
  f.effects.fetch = vi.fn(async () => {
    throw new Error("replaced");
  });
  expect((await result).intent.groupName).toBe(intent.groupName);
  expect(f.posts()[0]!.init.headers).toMatchObject({
    Authorization: "Bearer " + credential.managementToken,
  });
});
it("clears generated password bytes on success and random-source failure", async () => {
  const f = fixture(),
    approval = await f.approval(),
    random = {
      getRandomValues: globalThis.crypto.getRandomValues.bind(
        globalThis.crypto,
      ),
    };
  const buffers: Uint8Array[] = [];
  vi.spyOn(random, "getRandomValues").mockImplementation(
    <T extends ArrayBufferView | null>(array: T): T => {
      if (!(array instanceof Uint8Array))
        throw new Error("unexpected random buffer");
      buffers.push(array);
      array.fill(1);
      return array;
    },
  );
  await create({}, { ...f.effects, random }, signal()).create(
    approval,
    credential,
    signal(),
  );
  expect(buffers[0]).toEqual(new Uint8Array(32));
  const broken = fixture();
  vi.spyOn(random, "getRandomValues").mockImplementation(
    <T extends ArrayBufferView | null>(array: T): T => {
      if (array instanceof Uint8Array) {
        buffers.push(array);
        array.fill(2);
      }
      throw new Error("private-entropy-message");
    },
  );
  await expect(
    create({}, { ...broken.effects, random }, signal()).create(
      await broken.approval(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("retry_later");
  expect(buffers[1]).toEqual(new Uint8Array(32));
  expect(broken.posts()).toHaveLength(0);
});
it("refuses unavailable entropy at construction and pre-cancelled transport without sending", async () => {
  const f = fixture(),
    random = Object.create(null) as Pick<
      typeof globalThis.crypto,
      "getRandomValues"
    >;
  expect(() => create({}, { ...f.effects, random }, signal())).toThrow(
    "capability_unavailable",
  );
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(
    createProvisioningProjectCreation({}, f.effects).create(
      null,
      credential,
      cancelled.signal,
    ),
  ).rejects.toThrow("cancelled");
  expect(f.posts()).toHaveLength(0);
});
