import { expect, it } from "vitest";
import { z } from "zod";
import {
  prepareProvisioningFunctionStage as prepare,
  markProvisioningFunctionStageDispatched as dispatch,
  observeProvisioningFunctionStage as observe,
  markProvisioningFunctionPublicationDispatched as publish,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { createProvisioningFunctionStageCoordinator as create } from "../src/provisioning-function-stage-coordinator.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import { provisioningFunctionStageRead } from "../src/provisioning-function-stage-sql.js";
import {
  record,
  origin,
  credential,
  stageBuild,
  stageIntent,
  stageReceipt,
  completeStage,
  publishedFunctions,
} from "./provisioning-function-stage-fixture.js";
import { currentProject } from "./provisioning-migration-fixture.js";
const signal = () => new AbortController().signal;
const bodySchema = z.strictObject({
  query: z.string(),
  parameters: z.array(z.string()).optional(),
  read_only: z.boolean(),
  disable_statement_timeout: z.literal(false),
});
const payloadSchema = z.object({ previous: z.unknown(), next: z.unknown() });
function fixture(configuration: unknown = {}) {
  const owner = new AbortController(),
    calls: { url: string; init: RequestInit; write: boolean }[] = [];
  const build = stageBuild(),
    state = {
      stage: null as unknown,
      functions: [] as unknown,
      origin: [
        {
          format: 1,
          origin_id: origin.originId,
          created_at: origin.createdAt,
          intent: record.intent,
          project: record.project,
        },
      ] as unknown,
      project: { ...currentProject },
      projectStatus: 200,
      writeStatus: 201,
      acknowledgment: [{ committed: true }] as unknown,
      stageReply: undefined as unknown,
      onWrite: async () => {},
      onStageRead: async () => {},
      onFunctionRead: async () => {},
    };
  function reply(url: string, body: unknown, status: number) {
    const response = Response.json(body, { status });
    Object.defineProperty(response, "url", { value: url });
    return response;
  }
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      if (init.method === "GET") {
        calls.push({ url, init, write: false });
        if (url.endsWith("/functions")) {
          await state.onFunctionRead();
          return reply(url, state.functions, 200);
        }
        return reply(url, state.project, state.projectStatus);
      }
      const body = bodySchema.parse(JSON.parse(String(init.body)));
      calls.push({ url, init, write: !body.read_only });
      if (body.read_only) {
        if (body.query === provisioningOriginRead)
          return reply(url, state.origin, 201);
        expect(body.query).toBe(provisioningFunctionStageRead);
        await state.onStageRead();
        return reply(
          url,
          state.stageReply === undefined
            ? [{ stage: state.stage, empty: state.stage === null }]
            : state.stageReply,
          201,
        );
      }
      if (state.writeStatus !== 201)
        return reply(
          url,
          { private: "provider diagnostics" },
          state.writeStatus,
        );
      const payload = payloadSchema.parse(JSON.parse(body.parameters![1]!));
      if (JSON.stringify(payload.previous) !== JSON.stringify(state.stage))
        return reply(url, { private: "stale transition" }, 400);
      state.stage = payload.next;
      await state.onWrite();
      return reply(url, state.acknowledgment, 201);
    },
  };
  const coordinator = create(build, configuration, effects, owner.signal);
  return {
    owner,
    calls,
    state,
    effects,
    build,
    coordinator,
    writes: () => calls.filter((call) => call.write),
  };
}
it("refreshes project/origin concurrently and distinguishes a current unstaged original without writing", async () => {
  const f = fixture(),
    pending = f.coordinator.read(record, credential, signal());
  expect(f.calls).toHaveLength(2);
  expect(f.writes()).toHaveLength(0);
  expect(await pending).toEqual({ origin, stage: null });
  expect(f.calls).toHaveLength(3);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("captures release/effects/credentials and recovers prepared progress without another write", async () => {
  const f = fixture(),
    input = stageIntent(),
    token = { ...credential };
  f.build.functions.functions[0]!.sha256 = "c".repeat(64);
  f.state.onStageRead = async () => {
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replaced");
    };
  };
  expect(await f.coordinator.prepare(input, token, signal())).toEqual(
    prepare(input),
  );
  expect(await f.coordinator.prepare(input, credential, signal())).toEqual(
    prepare(input),
  );
  expect(f.writes()).toHaveLength(1);
  expect(
    f.calls.every(
      (call) =>
        new Headers(call.init.headers).get("authorization") ===
        "Bearer " + credential.managementToken,
    ),
  ).toBe(true);
});
it("returns a new claim only after that call commits and never from its loaded marker", async () => {
  const f = fixture(),
    input = stageIntent(),
    before = prepare(input);
  f.state.stage = before;
  expect(
    await f.coordinator.claim(input, "images", credential, signal()),
  ).toEqual(dispatch(before, "images"));
  expect(
    await f.coordinator.claim(input, "images", credential, signal()),
  ).toBeNull();
  expect(f.writes()).toHaveLength(1);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("commits an exact receipt once and rejects replacing its original", async () => {
  const f = fixture(),
    input = stageIntent(),
    claimed = dispatch(prepare(input), "images"),
    receipt = stageReceipt();
  f.state.stage = claimed;
  const known = observe(claimed, receipt);
  expect(
    await f.coordinator.observe(input, receipt, credential, signal()),
  ).toEqual(known);
  expect(
    await f.coordinator.observe(input, receipt, credential, signal()),
  ).toEqual(known);
  await expect(
    f.coordinator.observe(
      input,
      { ...receipt, version: 2 },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.writes()).toHaveLength(1);
  expect(f.state.stage).toEqual(known);
});
it("recovers a lost committed preparation acknowledgment from the original", async () => {
  const f = fixture(),
    input = stageIntent();
  f.state.onWrite = async () => {
    throw new Error("private upstream diagnostics");
  };
  await expect(
    f.coordinator.prepare(input, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(await f.coordinator.prepare(input, credential, signal())).toEqual(
    prepare(input),
  );
  expect(f.writes()).toHaveLength(1);
});
it("a lost committed claim acknowledgment never turns a recovered marker into another permit", async () => {
  const f = fixture(),
    input = stageIntent();
  f.state.stage = prepare(input);
  f.state.onWrite = async () => {
    throw new Error("private upstream diagnostics");
  };
  await expect(
    f.coordinator.claim(input, "images", credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(
    await f.coordinator.claim(input, "images", credential, signal()),
  ).toBeNull();
  expect(f.writes()).toHaveLength(1);
});
it("recovers a lost receipt reply without resubmitting the original observation", async () => {
  const f = fixture(),
    input = stageIntent(),
    receipt = stageReceipt();
  f.state.stage = dispatch(prepare(input), "images");
  f.state.onWrite = async () => {
    throw new Error("lost response");
  };
  await expect(
    f.coordinator.observe(input, receipt, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(
    (await f.coordinator.observe(input, receipt, credential, signal())).stages
      .images.receipt,
  ).toEqual(receipt);
  expect(f.writes()).toHaveLength(1);
});
it("competing coordinated owners cannot both receive one committed claim", async () => {
  const f = fixture(),
    input = stageIntent();
  f.state.stage = prepare(input);
  const other = create(stageBuild(), {}, f.effects, signal());
  const results = await Promise.allSettled([
    f.coordinator.claim(input, "images", credential, signal()),
    other.claim(input, "images", credential, signal()),
  ]);
  expect(
    results.filter(
      (result) => result.status === "fulfilled" && result.value !== null,
    ),
  ).toHaveLength(1);
  expect(
    await f.coordinator.claim(input, "images", credential, signal()),
  ).toBeNull();
});
it.each(["caller", "owner"] as const)(
  "%s retirement after commit prevents a late claim from escaping",
  async (which) => {
    const f = fixture(),
      caller = new AbortController(),
      input = stageIntent();
    f.state.stage = prepare(input);
    f.state.onWrite = async () => {
      (which === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.coordinator.claim(input, "images", credential, caller.signal),
    ).rejects.toThrow("cancelled");
    const renewed = create(stageBuild(), {}, f.effects, signal());
    expect(
      await renewed.claim(input, "images", credential, signal()),
    ).toBeNull();
    expect(f.writes()).toHaveLength(1);
  },
);
it("requires an exact commit acknowledgment even when the server saved progress", async () => {
  const f = fixture(),
    input = stageIntent();
  f.state.stage = prepare(input);
  f.state.acknowledgment = [{ committed: false }];
  await expect(
    f.coordinator.claim(input, "images", credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(
    await f.coordinator.claim(input, "images", credential, signal()),
  ).toBeNull();
  expect(f.writes()).toHaveLength(1);
});
it.each([401, 403, 404, 429, 500])(
  "rejects current authority/service failure %s before any staging write",
  async (status) => {
    const f = fixture();
    f.state.projectStatus = status;
    await expect(
      f.coordinator.prepare(stageIntent(), credential, signal()),
    ).rejects.toThrow();
    expect(f.writes()).toHaveLength(0);
  },
);
it("rejects a changed remote nonce and exposes the winner without adopting a different deployment implicitly", async () => {
  const f = fixture(),
    input = stageIntent();
  f.state.origin = [
    {
      format: 1,
      origin_id: "00000000-0000-4000-8000-000000000004",
      created_at: origin.createdAt,
      intent: record.intent,
      project: record.project,
    },
  ];
  await expect(
    f.coordinator.prepare(input, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  f.state.origin = [
    {
      format: 1,
      origin_id: origin.originId,
      created_at: origin.createdAt,
      intent: record.intent,
      project: record.project,
    },
  ];
  const winner = prepare({
    ...input,
    deploymentId: "00000000-0000-4000-8000-000000000004",
  });
  f.state.stage = winner;
  expect(
    (await f.coordinator.read(record, credential, signal())).stage,
  ).toEqual(winner);
  await expect(
    f.coordinator.prepare(input, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.writes()).toHaveLength(0);
});
it("does not invent missing preparation or accept a receipt before dispatch", async () => {
  const f = fixture(),
    input = stageIntent();
  await expect(
    f.coordinator.claim(input, "images", credential, signal()),
  ).rejects.toThrow("not_found");
  await expect(
    f.coordinator.observe(input, stageReceipt(), credential, signal()),
  ).rejects.toThrow("not_found");
  f.state.stage = prepare(input);
  await expect(
    f.coordinator.observe(input, stageReceipt(), credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.writes()).toHaveLength(0);
});
it("rejects malformed reads and invalid inputs without granting a claim", async () => {
  const f = fixture();
  await expect(
    f.coordinator.claim(stageIntent(), "unrelated", credential, signal()),
  ).rejects.toThrow("invalid_input");
  await expect(
    f.coordinator.observe(stageIntent(), null, credential, signal()),
  ).rejects.toThrow("invalid_input");
  expect(f.calls).toHaveLength(0);
  f.state.stageReply = [{ stage: null, empty: false }];
  await expect(
    f.coordinator.prepare(stageIntent(), credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.writes()).toHaveLength(0);
});
it("bounds a never-settling stage read and retires all request signals", async () => {
  const f = fixture({ timeoutMs: 10 });
  f.state.onStageRead = () => new Promise(() => {});
  await expect(
    f.coordinator.read(record, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  expect(f.writes()).toHaveLength(0);
});
it("already retired owners perform no external work", async () => {
  const f = fixture();
  f.owner.abort();
  await expect(
    f.coordinator.read(record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
});
it("a refused write does not create progress or trigger an automatic SQL retry", async () => {
  const f = fixture();
  f.state.writeStatus = 500;
  await expect(
    f.coordinator.prepare(stageIntent(), credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.stage).toBeNull();
  expect(f.writes()).toHaveLength(1);
});

it("claims publication once only after complete receipts and a fresh unpublished set observation", async () => {
  const f = fixture(),
    before = completeStage();
  f.state.stage = before;
  const claimed = await f.coordinator.claimPublication(
    before.intent,
    credential,
    signal(),
  );
  expect(claimed).toEqual(publish(before));
  expect(
    f.calls.map((call) =>
      call.url.endsWith("/functions")
        ? "functions"
        : call.write
          ? "write"
          : "read",
    ),
  ).toEqual(["read", "read", "read", "functions", "write"]);
  expect(
    await f.coordinator.claimPublication(before.intent, credential, signal()),
  ).toBeNull();
  expect(f.writes()).toHaveLength(1);
  expect(
    f.calls.filter((call) => call.url.endsWith("/functions")),
  ).toHaveLength(1);
});
it("refuses absent staging and incomplete receipts before publication I/O", async () => {
  const f = fixture(),
    input = stageIntent();
  await expect(
    f.coordinator.claimPublication(input, credential, signal()),
  ).rejects.toThrow("not_found");
  await expect(
    f.coordinator.observePublication(input, credential, signal()),
  ).rejects.toThrow("not_found");
  f.state.stage = prepare(input);
  await expect(
    f.coordinator.claimPublication(input, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.writes()).toHaveLength(0);
  expect(
    f.calls.filter((call) => call.url.endsWith("/functions")),
  ).toHaveLength(0);
});
it.each(["matched", "partial", "unknown", "diverged"])(
  "refuses a fresh publication claim over a %s current set",
  async (status) => {
    const f = fixture(),
      before = completeStage(),
      rows = publishedFunctions();
    f.state.stage = before;
    f.state.functions =
      status === "matched"
        ? rows
        : status === "partial"
          ? rows.slice(0, 1)
          : [
              {
                ...rows[0]!,
                ...(status === "unknown"
                  ? { entrypoint_path: null }
                  : { version: 2 }),
              },
              ...rows.slice(1),
            ];
    await expect(
      f.coordinator.claimPublication(before.intent, credential, signal()),
    ).rejects.toThrow("recovery_required");
    expect(f.writes()).toHaveLength(0);
    expect(f.state.stage).toEqual(before);
  },
);
it("recovers a lost publication claim acknowledgment without another permit or write", async () => {
  const f = fixture(),
    before = completeStage();
  f.state.stage = before;
  f.state.onWrite = async () => {
    throw new Error("lost commit reply");
  };
  await expect(
    f.coordinator.claimPublication(before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  const renewed = create(stageBuild(), {}, f.effects, signal());
  expect(
    await renewed.claimPublication(before.intent, credential, signal()),
  ).toBeNull();
  expect(f.state.stage).toEqual(publish(before));
  expect(f.writes()).toHaveLength(1);
});
it("competing publication owners receive at most one fresh committed claim", async () => {
  const f = fixture(),
    before = completeStage();
  f.state.stage = before;
  const other = create(stageBuild(), {}, f.effects, signal());
  const outcomes = await Promise.allSettled([
    f.coordinator.claimPublication(before.intent, credential, signal()),
    other.claimPublication(before.intent, credential, signal()),
  ]);
  expect(
    outcomes.filter(
      (result) => result.status === "fulfilled" && result.value !== null,
    ),
  ).toHaveLength(1);
  expect(f.state.stage).toEqual(publish(before));
});
it("records current publication metadata once and reconciles a lost observation acknowledgment", async () => {
  const f = fixture(),
    claimed = publish(completeStage());
  f.state.stage = claimed;
  f.state.functions = publishedFunctions();
  f.state.onWrite = async () => {
    throw new Error("lost observation reply");
  };
  await expect(
    f.coordinator.observePublication(claimed.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  const matched = await f.coordinator.observePublication(
    claimed.intent,
    credential,
    signal(),
  );
  expect(matched.publication).toEqual({ dispatched: true, matched: true });
  expect(f.writes()).toHaveLength(1);
  expect(
    f.calls.filter((call) => call.url.endsWith("/functions")),
  ).toHaveLength(2);
  f.state.functions = [];
  await expect(
    f.coordinator.observePublication(claimed.intent, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.writes()).toHaveLength(1);
});
it("does not record unclaimed publication or accept malformed current metadata", async () => {
  const f = fixture(),
    before = completeStage();
  f.state.stage = before;
  f.state.functions = publishedFunctions();
  await expect(
    f.coordinator.observePublication(before.intent, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  f.state.stage = publish(before);
  f.state.functions = { private: "unexpected upstream diagnostics" };
  await expect(
    f.coordinator.observePublication(before.intent, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.writes()).toHaveLength(0);
});
it.each(["claim", "observe"] as const)(
  "retirement during %s function read prevents any publication write",
  async (action) => {
    const f = fixture(),
      before = completeStage();
    f.state.stage = action === "claim" ? before : publish(before);
    f.state.functions = action === "claim" ? [] : publishedFunctions();
    f.state.onFunctionRead = async () => {
      f.owner.abort();
    };
    const run =
      action === "claim"
        ? f.coordinator.claimPublication
        : f.coordinator.observePublication;
    await expect(run(before.intent, credential, signal())).rejects.toThrow(
      "cancelled",
    );
    expect(f.writes()).toHaveLength(0);
  },
);
it("does not publish a committed publication permit after its owner retires during transport cleanup", async () => {
  const f = fixture(),
    before = completeStage();
  f.state.stage = before;
  f.state.onWrite = async () => {
    f.calls
      .at(-1)!
      .init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(
    f.coordinator.claimPublication(before.intent, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.state.stage).toEqual(publish(before));
  expect(
    await create(stageBuild(), {}, f.effects, signal()).claimPublication(
      before.intent,
      credential,
      signal(),
    ),
  ).toBeNull();
});
it("bounds an unresponsive publication metadata read and retires its request", async () => {
  const f = fixture({ timeoutMs: 20 }),
    before = completeStage();
  f.state.stage = before;
  f.state.onFunctionRead = () => new Promise(() => {});
  await expect(
    f.coordinator.claimPublication(before.intent, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  expect(f.writes()).toHaveLength(0);
});
