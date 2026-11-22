import { expect, it } from "vitest";
import { createProvisioningOriginCoordinator as create } from "../src/provisioning-origin-coordinator.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: intent.organizationSlug,
  name: "essential-budget-" + intent.runId,
  region: intent.region,
  createdAt: intent.requestedAt,
};
const record = { format: 1, intent, dispatched: true, project };
const wire = {
  format: 1,
  origin_id: "00000000-0000-4000-8000-000000000002",
  created_at: intent.requestedAt,
  intent: null,
  project: null,
};
const current = {
  ref: project.reference,
  organization_slug: project.organizationSlug,
  name: project.name,
  region: project.region,
  created_at: project.createdAt,
  status: "ACTIVE_HEALTHY",
};
const credential = { managementToken: "sbp_fc_synthetic_only" };
const signal = () => new AbortController().signal;
function fixture() {
  const lifetime = new AbortController(),
    calls: { url: string; init: RequestInit; write: boolean }[] = [];
  const state = {
    project: structuredClone(current),
    origin: [wire] as unknown,
    claimed: [{ ...wire, intent, project }] as unknown,
    readStatus: 201,
    projectStatus: 200,
    onRead: () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      const readOnly =
        init.method === "POST" &&
        String(init.body).includes('"read_only":true');
      const write = init.method === "POST" && !readOnly;
      calls.push({ url, init, write });
      if (readOnly) state.onRead();
      const response = Response.json(
        init.method === "GET"
          ? state.project
          : readOnly
            ? state.origin
            : state.claimed,
        {
          status:
            init.method === "GET"
              ? state.projectStatus
              : readOnly
                ? state.readStatus
                : 201,
        },
      );
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const coordinator = create({}, effects, lifetime.signal);
  return {
    lifetime,
    calls,
    state,
    effects,
    coordinator,
    writes: () => calls.filter((call) => call.write),
  };
}

it("starts independent target/origin reads together and claims only their exact result", async () => {
  const f = fixture();
  const result = f.coordinator.claim(record, credential, signal());
  expect(f.calls).toHaveLength(2);
  expect(f.writes()).toHaveLength(0);
  expect(await result).toMatchObject({
    originId: wire.origin_id,
    intent,
    project,
  });
  expect(f.writes()).toHaveLength(1);
  const request = f.writes()[0]!;
  expect(request.url).toBe(
    "https://api.supabase.com/v1/projects/" +
      project.reference +
      "/database/query",
  );
  expect(JSON.parse(String(request.init.body))).toMatchObject({
    parameters: [
      wire.origin_id,
      JSON.stringify(intent),
      JSON.stringify(project),
    ],
    read_only: false,
    disable_statement_timeout: false,
  });
  expect(f.calls.every((call) => call.init.signal?.aborted)).toBe(true);
});
it("reads an unclaimed origin without writing and recovers an existing exact claim without replay", async () => {
  const f = fixture();
  expect(await f.coordinator.read(record, credential, signal())).toMatchObject({
    intent: null,
    project: null,
  });
  f.state.origin = f.state.claimed;
  expect(await f.coordinator.claim(record, credential, signal())).toMatchObject(
    { intent, project },
  );
  expect(f.writes()).toHaveLength(0);
});
it.each([401, 403, 404])(
  "refuses failed current Management authority (%s) before ownership writes",
  async (status) => {
    const f = fixture();
    f.state.projectStatus = status;
    await expect(
      f.coordinator.claim(record, credential, signal()),
    ).rejects.toThrow(status === 404 ? "not_found" : "denied");
    expect(f.writes()).toHaveLength(0);
  },
);
it("does not create an origin table when the remote initializer cannot be read", async () => {
  const f = fixture();
  f.state.readStatus = 500;
  await expect(
    f.coordinator.claim(record, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.writes()).toHaveLength(0);
  expect(f.calls).toHaveLength(2);
});
it("refuses a changed direct project identity before writing", async () => {
  const f = fixture();
  f.state.project.name = "unrelated-project";
  await expect(
    f.coordinator.claim(record, credential, signal()),
  ).rejects.toThrow("invalid_input");
  expect(f.writes()).toHaveLength(0);
});
it("preserves a remote claim owned by another build", async () => {
  const f = fixture();
  f.state.origin = [
    { ...wire, intent: { ...intent, buildId: "b".repeat(64) }, project },
  ];
  await expect(
    f.coordinator.claim(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.writes()).toHaveLength(0);
});
it("reports a competing claim conflict without retrying its write", async () => {
  const f = fixture();
  f.state.claimed = [];
  await expect(
    f.coordinator.claim(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.writes()).toHaveLength(1);
});
it("refuses a changed origin acknowledgment without returning success", async () => {
  const f = fixture();
  f.state.claimed = [
    {
      ...wire,
      origin_id: "00000000-0000-4000-8000-000000000003",
      intent,
      project,
    },
  ];
  await expect(
    f.coordinator.claim(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.writes()).toHaveLength(1);
});
it("retires the owner between current reads and the claim", async () => {
  const f = fixture();
  f.state.onRead = () => f.lifetime.abort();
  await expect(
    f.coordinator.claim(record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.writes()).toHaveLength(0);
});
it("refuses a retired caller and owner before network effects", async () => {
  for (const who of ["caller", "owner"]) {
    const f = fixture(),
      caller = new AbortController();
    (who === "caller" ? caller : f.lifetime).abort();
    await expect(
      f.coordinator.claim(record, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.calls).toHaveLength(0);
  }
});
it("captures public intent and transient token before awaiting remote observations", async () => {
  const f = fixture(),
    input = structuredClone(record),
    token = { ...credential };
  const result = f.coordinator.claim(input, token, signal());
  input.intent.groupName = "Changed";
  token.managementToken = "changed";
  f.effects.fetch = async () => {
    throw new Error("replaced");
  };
  expect((await result).intent).toEqual(intent);
  expect(f.writes()[0]!.init.headers).toMatchObject({
    Authorization: "Bearer " + credential.managementToken,
  });
});
