import { expect, it } from "vitest";
import { createProvisioningMigrationCoordinator as create } from "../src/provisioning-migration-coordinator.js";
import { provisioningMigrationApply } from "../src/provisioning-migration-sql.js";
import {
  migrationBuild,
  origin,
  record,
  credential,
  currentProject,
} from "./provisioning-migration-fixture.js";
const signal = () => new AbortController().signal;
function fixture() {
  const build = migrationBuild(),
    lifetime = new AbortController();
  const calls: { url: string; init: RequestInit; write: boolean }[] = [];
  const state = {
    origin: structuredClone(origin) as unknown,
    project: structuredClone(currentProject),
    initialized: false,
    applied: 0,
    checksum: undefined as string | undefined,
    writeStatus: 201,
    acknowledgment: [{ committed: true }] as unknown,
    loseReply: false,
    commit: true,
    onRead: () => {},
    onWrite: () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      const body = JSON.parse(String(init.body ?? "null"));
      const write = body?.query === provisioningMigrationApply;
      calls.push({ url, init, write });
      let data: unknown;
      if (write) {
        state.onWrite();
        if (state.writeStatus === 201 && state.commit) {
          state.initialized = true;
          state.applied = 2;
        }
        if (state.loseReply) throw new Error("private upstream body");
        data = state.acknowledgment;
      } else if (init.method === "GET") data = state.project;
      else if (body.query.includes("FROM eb_setup.origin")) {
        const value = state.origin as typeof origin;
        data = [
          {
            format: value.format,
            origin_id: value.originId,
            created_at: value.createdAt,
            intent: value.intent,
            project: value.project,
          },
        ];
      } else if (body.query.includes("installation_exists")) {
        data = [
          {
            postgres_major: 17,
            installation_exists: state.initialized,
            ledger_exists: state.initialized,
          },
        ];
      } else {
        data = [
          {
            ledger: {
              postgresMajor: 17,
              installation: [{ singleton: true, mode: "hosted" }],
              migrations: build.manifest.migrations
                .slice(0, state.applied)
                .map((m, index) => ({
                  id: m.id,
                  ordinal: index + 1,
                  scope: m.scope,
                  checksum: state.checksum ?? m.sha256,
                })),
            },
          },
        ];
      }
      if (!write) state.onRead();
      const response = Response.json(data, {
        status: write ? state.writeStatus : init.method === "GET" ? 200 : 201,
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const coordinator = create(build, {}, effects, lifetime.signal);
  return {
    build,
    lifetime,
    calls,
    state,
    effects,
    coordinator,
    writes: () => calls.filter((c) => c.write),
  };
}
it("submits once after independent current reads and confirms from committed application history", async () => {
  const f = fixture(),
    token = { ...credential },
    input = structuredClone(record);
  const operation = f.coordinator.apply(input, token, signal());
  expect(f.calls).toHaveLength(3);
  expect(f.writes()).toHaveLength(0);
  input.intent.groupName = "Changed after dispatch";
  token.managementToken = "Changed";
  f.effects.fetch = async () => {
    throw new Error("replaced effect");
  };
  expect(await operation).toEqual({
    status: "current",
    appliedCount: 2,
    pending: [],
  });
  expect(f.writes()).toHaveLength(1);
  const body = JSON.parse(String(f.writes()[0]!.init.body));
  expect(JSON.parse(body.parameters[1])).toEqual(origin);
  for (const call of f.calls) {
    expect(call.init.headers).toMatchObject({
      Authorization: "Bearer " + credential.managementToken,
    });
    expect(call.init.signal!.aborted).toBe(true);
    expect(call.init.redirect).toBe("error");
  }
});
it("resumes an exact committed prefix and skips writes when already current", async () => {
  const f = fixture();
  f.state.initialized = true;
  f.state.applied = 1;
  expect(await f.coordinator.apply(record, credential, signal())).toMatchObject(
    { status: "current" },
  );
  expect(f.writes()).toHaveLength(1);
  expect(await f.coordinator.apply(record, credential, signal())).toMatchObject(
    { status: "current" },
  );
  expect(f.writes()).toHaveLength(1);
});
it("recovers a lost committed reply by observing the original without repeating SQL", async () => {
  const f = fixture();
  f.state.loseReply = true;
  await expect(
    f.coordinator.apply(record, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.writes()).toHaveLength(1);
  f.state.loseReply = false;
  expect(await f.coordinator.apply(record, credential, signal())).toMatchObject(
    { status: "current" },
  );
  expect(f.writes()).toHaveLength(1);
});
it("requires exact fresh ownership even when the ledger is already current", async () => {
  const f = fixture();
  f.state.initialized = true;
  f.state.applied = 2;
  f.state.origin = { ...origin, intent: null, project: null };
  await expect(
    f.coordinator.apply(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  f.state.origin = origin;
  f.state.project.region = "us-west-1";
  await expect(
    f.coordinator.apply(record, credential, signal()),
  ).rejects.toThrow();
  expect(f.writes()).toHaveLength(0);
});
it("refuses another release build and changed committed history before writing", async () => {
  const f = fixture();
  const other = create(
    { ...f.build, buildId: "b".repeat(64) },
    {},
    f.effects,
    f.lifetime.signal,
  );
  await expect(other.apply(record, credential, signal())).rejects.toThrow(
    "duplicate_request_mismatch",
  );
  f.state.initialized = true;
  f.state.applied = 1;
  f.state.checksum = "b".repeat(64);
  await expect(
    f.coordinator.apply(record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.writes()).toHaveLength(0);
});
it.each([
  [401, "denied"],
  [403, "denied"],
  [404, "not_found"],
  [429, "retry_later"],
  [500, "retry_later"],
] as const)(
  "retains HTTP %s refusal without automatically replaying SQL",
  async (status, code) => {
    const f = fixture();
    f.state.writeStatus = status;
    await expect(
      f.coordinator.apply(record, credential, signal()),
    ).rejects.toThrow(code);
    expect(f.writes()).toHaveLength(1);
    expect(f.state.applied).toBe(0);
  },
);
it("does not report completion from an acknowledgment without matching committed history", async () => {
  const f = fixture();
  f.state.commit = false;
  await expect(
    f.coordinator.apply(record, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.writes()).toHaveLength(1);
});
it("rejects a malformed acknowledgment and reconciles its possible commit on retry", async () => {
  const f = fixture();
  f.state.acknowledgment = [];
  await expect(
    f.coordinator.apply(record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(await f.coordinator.apply(record, credential, signal())).toMatchObject(
    { status: "current" },
  );
  expect(f.writes()).toHaveLength(1);
});
it.each(["caller", "lifetime"] as const)(
  "retires %s cancellation before submission",
  async (scope) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onRead = () => (scope === "caller" ? caller : f.lifetime).abort();
    await expect(
      f.coordinator.apply(record, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.writes()).toHaveLength(0);
  },
);
it("treats cancellation during dispatch as uncertain and recovers a committed original", async () => {
  const f = fixture(),
    caller = new AbortController();
  f.state.onWrite = () => caller.abort();
  await expect(
    f.coordinator.apply(record, credential, caller.signal),
  ).rejects.toThrow("cancelled");
  expect(await f.coordinator.apply(record, credential, signal())).toMatchObject(
    { status: "current" },
  );
  expect(f.writes()).toHaveLength(1);
});
