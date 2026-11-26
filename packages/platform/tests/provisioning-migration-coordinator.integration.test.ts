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
    bridge: true,
    data: false,
    mode: "hosted",
    probe: undefined as unknown,
    probeStatus: 201,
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
      else if (body.query.includes("bridge_exists")) {
        data = state.probe ?? [
          {
            postgres_major: 17,
            installation_exists: state.initialized,
            ledger_exists: state.initialized,
            bridge_exists: state.bridge,
            application_data: state.data,
            rows_hidden: false,
          },
        ];
      } else if (body.query.includes("FROM eb_setup.origin")) {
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
              installation: [{ singleton: true, mode: state.mode }],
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
        status: write
          ? state.writeStatus
          : init.method === "GET"
            ? 200
            : body.query.includes("bridge_exists")
              ? state.probeStatus
              : 201,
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

const kind = (call: { init: RequestInit }) => {
  if (call.init.method === "GET") return "project";
  const query = String(JSON.parse(String(call.init.body)).query);
  if (query.includes("bridge_exists")) return "probe";
  if (query.includes("FROM eb_setup.origin")) return "origin";
  return query.includes("FROM eb_private.schema_migrations")
    ? "ledger"
    : "other";
};
it("diagnoses through read-only requests, reading the ledger only after the probe finds one", async () => {
  const f = fixture(),
    token = { ...credential },
    input = structuredClone(record);
  const operation = f.coordinator.diagnose(input, token, signal());
  input.intent.groupName = "Changed after dispatch";
  token.managementToken = "Changed";
  expect(await operation).toEqual({ reason: "pending", step: "retry" });
  expect(f.calls.map(kind).sort()).toEqual(["origin", "probe", "project"]);
  f.state.initialized = true;
  f.state.applied = 1;
  expect(await f.coordinator.diagnose(record, credential, signal())).toEqual({
    reason: "pending",
    step: "retry",
  });
  expect(f.calls.slice(3).map(kind).at(-1)).toBe("ledger");
  for (const call of f.calls) {
    if (call.init.method !== "GET")
      expect(JSON.parse(String(call.init.body))).toMatchObject({
        read_only: true,
      });
    expect(call.init.headers).toMatchObject({
      Authorization: "Bearer " + credential.managementToken,
    });
    expect(call.init.signal!.aborted).toBe(true);
    expect(call.init.redirect).toBe("error");
  }
  expect(f.writes()).toHaveLength(0);
});
it("names the cause the submission would meet without submitting", async () => {
  const f = fixture();
  f.state.data = true;
  expect(await f.coordinator.diagnose(record, credential, signal())).toEqual({
    reason: "existing-data",
    step: "choose-another-project",
  });
  f.state.bridge = false;
  expect(
    (await f.coordinator.diagnose(record, credential, signal())).reason,
  ).toBe("setup-bridge-missing");
  f.state.initialized = true;
  f.state.applied = 2;
  expect(await f.coordinator.diagnose(record, credential, signal())).toEqual({
    reason: "current",
    step: "continue",
  });
  f.state.checksum = "b".repeat(64);
  expect(
    (await f.coordinator.diagnose(record, credential, signal())).reason,
  ).toBe("changed-history");
  f.state.checksum = undefined;
  f.state.mode = "local";
  expect(
    (await f.coordinator.diagnose(record, credential, signal())).reason,
  ).toBe("wrong-installation");
  expect(f.writes()).toHaveLength(0);
});
it("refuses a changed origin or another release build exactly as submission does", async () => {
  const f = fixture();
  f.state.origin = { ...origin, intent: null, project: null };
  await expect(
    f.coordinator.diagnose(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  f.state.origin = origin;
  const other = create(
    { ...f.build, buildId: "b".repeat(64) },
    {},
    f.effects,
    f.lifetime.signal,
  );
  await expect(other.diagnose(record, credential, signal())).rejects.toThrow(
    "duplicate_request_mismatch",
  );
  expect(f.calls.map(kind)).not.toContain("ledger");
});
it.each([
  [[], "capability_unavailable"],
  [
    [{ postgres_major: 17, installation_exists: false, ledger_exists: false }],
    "capability_unavailable",
  ],
] as const)(
  "refuses a malformed probe rather than guessing a cause %#",
  async (probe, code) => {
    const f = fixture();
    f.state.probe = probe;
    await expect(
      f.coordinator.diagnose(record, credential, signal()),
    ).rejects.toThrow(code);
  },
);
it("refuses a ledger reply that does not match a present ledger", async () => {
  const f = fixture();
  f.state.initialized = true;
  f.state.applied = 1;
  f.state.checksum = "not a checksum";
  await expect(
    f.coordinator.diagnose(record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
});
it.each([
  [401, "denied"],
  [404, "not_found"],
  [429, "retry_later"],
  [500, "retry_later"],
  [400, "capability_unavailable"],
] as const)("reports a refused probe (HTTP %s) as %s", async (status, code) => {
  const f = fixture();
  f.state.probeStatus = status;
  await expect(
    f.coordinator.diagnose(record, credential, signal()),
  ).rejects.toThrow(code);
});
it.each(["caller", "lifetime"] as const)(
  "retires %s cancellation during the diagnosis without reading on",
  async (scope) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.initialized = true;
    f.state.applied = 1;
    f.state.onRead = () => (scope === "caller" ? caller : f.lifetime).abort();
    await expect(
      f.coordinator.diagnose(record, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.calls.map(kind)).not.toContain("ledger");
    expect(f.writes()).toHaveLength(0);
  },
);
