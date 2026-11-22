import { expect, it } from "vitest";
import { createProvisioningVaultCoordinator as create } from "../src/server/provisioning-vault-coordinator.js";
import {
  provisioningVaultPreflight,
  provisioningVaultApply,
  provisioningVaultCommit,
} from "../src/server/provisioning-vault-sql.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import {
  migrationBuild,
  currentProject,
  intent,
  origin,
  record,
  credential,
} from "./provisioning-migration-fixture.js";
const signal = () => new AbortController().signal;
const keys = {
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
};
function fixture(configuration: unknown = {}) {
  const owner = new AbortController(),
    calls: { url: string; init: RequestInit }[] = [],
    build = { buildId: intent.buildId, migrations: migrationBuild().manifest };
  const state = {
    preflight: [{ logging_safe: true }] as unknown,
    commit: [{ configured: true }] as unknown,
    origin: { ...origin },
    commits: 0,
    commitStatus: 201,
    onKeys: async () => {},
    onPreflight: async () => {},
    onCommit: async () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push({ url, init });
      let result: unknown, status: number;
      if (url.endsWith("/api-keys?reveal=true")) {
        await state.onKeys();
        result = [
          {
            name: "default",
            type: "publishable",
            api_key: keys.publishableKey,
          },
          { name: "default", type: "secret", api_key: keys.secretKey },
        ];
        status = 200;
      } else if (init.method === "GET") {
        result = currentProject;
        status = 200;
      } else {
        const body = JSON.parse(String(init.body)) as {
          query: string;
          parameters: string[];
          read_only: boolean;
        };
        status = 201;
        if (body.query === provisioningOriginRead)
          result = [
            {
              format: 1,
              origin_id: state.origin.originId,
              created_at: state.origin.createdAt,
              intent: state.origin.intent,
              project: state.origin.project,
            },
          ];
        else if (body.query === provisioningVaultPreflight) {
          expect(body.parameters).toEqual([]);
          expect(body.read_only).toBe(true);
          await state.onPreflight();
          result = state.preflight;
        } else {
          expect(body.query).toBe(provisioningVaultApply);
          expect(body.parameters[0]).toBe(provisioningVaultCommit);
          expect(body.read_only).toBe(false);
          expect(JSON.parse(body.parameters[1]!)).toMatchObject({
            origin,
            keys,
          });
          state.commits++;
          await state.onCommit();
          result = state.commit;
          status = state.commitStatus;
        }
      }
      const response = Response.json(result, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  return {
    owner,
    calls,
    build,
    state,
    effects,
    coordinator: create(build, configuration, effects, owner.signal),
    renew: () => create(build, configuration, effects, signal()),
  };
}
it("starts independent authority, keys and logging reads before one bound configure operation", async () => {
  const f = fixture(),
    pending = f.coordinator.configure(origin, record, credential, signal());
  expect(f.calls).toHaveLength(4);
  expect(f.state.commits).toBe(0);
  const result = await pending;
  expect(result).toEqual({
    origin,
    publishableKey: keys.publishableKey,
    configured: true,
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(JSON.stringify(result)).not.toContain(keys.secretKey);
  expect(JSON.stringify(result)).not.toContain(credential.managementToken);
  expect(f.state.commits).toBe(1);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it("captures the release, credential and effects before later caller mutation", async () => {
  const f = fixture(),
    token = { ...credential };
  f.state.onKeys = async () => {
    f.build.buildId = "c".repeat(64);
    f.build.migrations.migrations[0]!.sha256 = "c".repeat(64);
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replacement");
    };
  };
  expect(
    (await f.coordinator.configure(origin, record, token, signal())).configured,
  ).toBe(true);
  expect(
    f.calls.every(
      (call) =>
        new Headers(call.init.headers).get("Authorization") ===
        "Bearer " + credential.managementToken,
    ),
  ).toBe(true);
});
it.each([false, null, "true"])(
  "refuses logging preflight %s before sending any key as a SQL parameter",
  async (logging) => {
    const f = fixture();
    f.state.preflight = [{ logging_safe: logging }];
    await expect(
      f.coordinator.configure(origin, record, credential, signal()),
    ).rejects.toThrow("capability_unavailable");
    expect(f.state.commits).toBe(0);
    expect(
      f.calls.every((call) => !String(call.init.body).includes(keys.secretKey)),
    ).toBe(true);
  },
);
it("failed preflight retires a never-settling key sibling", async () => {
  const f = fixture();
  f.state.preflight = [];
  f.state.onKeys = () => new Promise(() => {});
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  expect(f.state.commits).toBe(0);
});
it("changed original authority cannot dispatch the Vault write", async () => {
  const f = fixture();
  f.state.origin.originId = "00000000-0000-4000-8000-000000000004";
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.commits).toBe(0);
});
it("lost commit reply can be reconciled by an explicit exact guarded replay", async () => {
  const f = fixture();
  f.state.onCommit = async () => {
    throw new Error(keys.secretKey);
  };
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow(/^retry_later$/);
  f.state.onCommit = async () => {};
  expect(
    (await f.renew().configure(origin, record, credential, signal()))
      .configured,
  ).toBe(true);
  expect(f.state.commits).toBe(2);
});
it("a transaction conflict is recovery-required and cannot return successful public state", async () => {
  const f = fixture();
  f.state.commit = [{ configured: false }];
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect(f.state.commits).toBe(1);
});
it("malformed acknowledgments never expose raw private diagnostics", async () => {
  const f = fixture();
  f.state.commit = [{ configured: true, secret: keys.secretKey }];
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow(/^capability_unavailable$/);
});
it.each([
  [401, "denied"],
  [403, "denied"],
  [429, "retry_later"],
  [500, "retry_later"],
] as const)(
  "commit HTTP status %s keeps a stable bounded error",
  async (status, error) => {
    const f = fixture();
    f.state.commitStatus = status;
    f.state.commit = { message: keys.secretKey };
    await expect(
      f.coordinator.configure(origin, record, credential, signal()),
    ).rejects.toThrow(new RegExp("^" + error + "$"));
    expect(f.state.commits).toBe(1);
  },
);
it("a stalled commit times out without publishing state or retrying", async () => {
  const f = fixture({ timeoutMs: 20 });
  f.state.onCommit = () => new Promise(() => {});
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.commits).toBe(1);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it.each(["caller", "owner"] as const)(
  "%s retirement during commit suppresses the result",
  async (which) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onCommit = async () => {
      (which === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.coordinator.configure(origin, record, credential, caller.signal),
    ).rejects.toThrow("cancelled");
  },
);
it("owner retirement after outer HTTP cleanup suppresses late readiness", async () => {
  const f = fixture();
  f.state.onCommit = async () => {
    f.calls
      .at(-1)!
      .init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
});
it("retirement before preflight completion prevents a write", async () => {
  const f = fixture();
  f.state.onPreflight = async () => {
    f.owner.abort();
  };
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.state.commits).toBe(0);
});
it("a wrong build or already retired owner starts no network request", async () => {
  const f = fixture();
  await expect(
    create(
      { ...f.build, buildId: "c".repeat(64) },
      {},
      f.effects,
      f.owner.signal,
    ).configure(origin, record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  f.owner.abort();
  await expect(
    f.coordinator.configure(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
});
