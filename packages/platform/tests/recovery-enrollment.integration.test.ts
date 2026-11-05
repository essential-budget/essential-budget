import { afterEach, describe, expect, it, vi } from "vitest";
import {
  recoveryKeyEnrollmentSchema,
  recoveryKeyEnrollmentReceiptSchema,
} from "@essential-budget/core/recovery-enrollment";
import {
  recoveryKeyRotationSchema,
  recoveryKeyRotationReceiptSchema,
} from "@essential-budget/core/recovery-rotation";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const header = `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`;
const material = {
  format: "essential-budget-recovery-key-v1",
  keyId: id,
  recipient: "age1" + "q".repeat(58),
  encryptedIdentity: btoa(header + "x".repeat(107)),
  identitySha256: "a".repeat(64),
};
const command = recoveryKeyEnrollmentSchema.parse({
  command: "recovery.enroll",
  requestId: id,
  budgetId: id,
  expectedVersion: 0,
  material,
});
const key = {
  ...material,
  budgetId: id,
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
};
const receipt = recoveryKeyEnrollmentReceiptSchema.parse({
  command: "recovery.enroll",
  requestId: id,
  key: {
    format: material.format,
    keyId: id,
    recipient: material.recipient,
    identitySha256: material.identitySha256,
    budgetId: id,
    version: 1,
    createdAt: key.createdAt,
  },
  scopeRevision: 1,
});
const rotation = recoveryKeyRotationSchema.parse({
  ...command,
  command: "recovery.rotate",
  expectedVersion: 1,
});
const rotated = recoveryKeyRotationReceiptSchema.parse({
  ...receipt,
  command: "recovery.rotate",
  key: { ...receipt.key, version: 2 },
});
const ready = {
  state: "ready",
  mode: "hosted",
  instanceId: id,
  user: { id, email: null },
  instanceRole: "member",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
function setup(
  execute: DataTransport["execute"] = async (call) => {
    call.dispatched();
    return call.operation === "recovery-key.read"
      ? { state: "ready", key }
      : receipt;
  },
  mode: "hosted" | "local" = "hosted",
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id, mode });
  const session = scope.bind(connection, { ...ready, mode });
  const transport = { execute: vi.fn(execute) };
  const adapter = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 100,
  });
  return { scope, connection, session, transport, adapter };
}
afterEach(() => vi.useRealTimers());
describe("recovery enrollment capability", () => {
  it("returns only validated correlated reads and committed enrollment receipts", async () => {
    const state = setup();
    await expect(
      state.adapter.recoveryKeys.read(state.session, { budgetId: id }),
    ).resolves.toEqual({ state: "ready", key });
    await expect(
      state.adapter.recoveryKeys.enroll(state.session, command),
    ).resolves.toEqual(receipt);
    state.transport.execute.mockResolvedValue({
      state: "missing",
      budgetId: id,
    });
    await expect(
      state.adapter.recoveryKeys.read(state.session, { budgetId: id }),
    ).resolves.toEqual({ state: "missing", budgetId: id });
    expect(
      state.transport.execute.mock.calls.map(([call]) => call.operation),
    ).toEqual([
      "recovery-key.read",
      "recovery-key.mutate",
      "recovery-key.read",
    ]);
    expect(
      state.transport.execute.mock.calls.every(([call]) => call.signal.aborted),
    ).toBe(true);
  });
  it("rejects invalid requests, cancelled sessions and unavailable local operations before transport", async () => {
    const state = setup();
    for (const request of [
      { budgetId: "invalid" },
      { budgetId: id, passphrase: "private" },
    ])
      await expect(
        state.adapter.recoveryKeys.read(state.session, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    const forged = { ...command, passphrase: "private" };
    await expect(
      state.adapter.recoveryKeys.enroll(state.session, forged),
    ).rejects.toMatchObject({ code: "invalid_input" });
    state.scope.clear();
    await expect(
      state.adapter.recoveryKeys.enroll(state.session, command),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    const local = setup(undefined, "local");
    await expect(
      local.adapter.recoveryKeys.read(local.session, { budgetId: id }),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    await expect(
      local.adapter.recoveryKeys.enroll(local.session, command),
    ).rejects.toMatchObject({ code: "capability_unavailable", requestId: id });
    expect(local.transport.execute).not.toHaveBeenCalled();
  });
  it("rejects malformed or mismatched reads and treats wrong committed material as an unknown outcome", async () => {
    const state = setup();
    for (const value of [
      { state: "missing", budgetId: other },
      { state: "ready", key: { ...key, budgetId: other } },
      { state: "ready", key: { ...key, passphrase: "private" } },
      {},
    ]) {
      state.transport.execute.mockResolvedValue(value);
      await expect(
        state.adapter.recoveryKeys.read(state.session, { budgetId: id }),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    for (const value of [
      { ...receipt, requestId: other },
      { ...receipt, key: { ...receipt.key, keyId: other } },
      { ...receipt, key: { ...receipt.key, budgetId: other } },
      {
        ...receipt,
        key: { ...receipt.key, recipient: "age1" + "p".repeat(58) },
      },
      { ...receipt, key: { ...receipt.key, identitySha256: "b".repeat(64) } },
      {
        ...receipt,
        key: { ...receipt.key, encryptedIdentity: material.encryptedIdentity },
      },
      {},
    ]) {
      state.transport.execute.mockImplementation(async (call) => {
        call.dispatched();
        return value;
      });
      await expect(
        state.adapter.recoveryKeys.enroll(state.session, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
  });
  it("does not claim cancellation after dispatch and releases all capacity before an exact retry", async () => {
    vi.useFakeTimers();
    const state = setup(async (call) => {
      call.dispatched();
      return new Promise(() => {});
    });
    const read = state.adapter.recoveryKeys.read(state.session, {
      budgetId: id,
    });
    const write = state.adapter.recoveryKeys.enroll(state.session, command);
    const readFailure = expect(read).rejects.toMatchObject({
      code: "retry_later",
    });
    const writeFailure = expect(write).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([readFailure, writeFailure]);
    state.transport.execute.mockResolvedValue(receipt);
    await expect(
      state.adapter.recoveryKeys.enroll(state.session, command),
    ).resolves.toEqual(receipt);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects late replies after scope changes without contaminating the next session", async () => {
    let settle: (value: unknown) => void = () => {};
    const state = setup(async (call) => {
      call.dispatched();
      return new Promise((resolve) => {
        settle = resolve;
      });
    });
    const pending = state.adapter.recoveryKeys.enroll(state.session, command);
    const failure = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    state.scope.select({ connectionId: other, mode: "hosted" });
    await failure;
    settle(receipt);
    await Promise.resolve();
    await expect(
      state.adapter.recoveryKeys.read(state.session, { budgetId: id }),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("uses pinned hosted RPC routes with encrypted-only requests and no-store responses", async () => {
    const state = setup();
    const reference = "a".repeat(20),
      origin = `https://${reference}.supabase.co`;
    const accessToken =
      "e30." +
      Buffer.from(
        JSON.stringify({
          sub: id,
          session_id: other,
          role: "authenticated",
          iss: origin + "/auth/v1",
          aud: "authenticated",
        }),
      ).toString("base64url") +
      ".synthetic";
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init).toMatchObject({
        method: "POST",
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
      });
      const response = new Response(
        JSON.stringify(
          url.endsWith("_bootstrap")
            ? ready
            : url.endsWith("_read")
              ? { state: "ready", key }
              : url.endsWith("_rotate")
                ? rotated
                : receipt,
        ),
        { headers: { "content-type": "application/json" } },
      );
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    const adapter = createDataAdapter({
      connection: state.connection,
      scope: state.scope,
      transport: createHostedDataTransport(
        {
          projectReference: reference,
          publishableKey: "sb_publishable_" + "p".repeat(32),
          userId: id,
        },
        { fetch, credentials: async () => ({ userId: id, accessToken }) },
      ),
    });
    const session = state.scope.bind(
      state.connection,
      await adapter.bootstrap(state.connection),
    );
    await adapter.recoveryKeys.read(session, { budgetId: id });
    await adapter.recoveryKeys.enroll(session, command);
    await adapter.recoveryKeys.rotate(session, rotation);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      origin + "/rest/v1/rpc/fn_session_bootstrap",
      origin + "/rest/v1/rpc/fn_recovery_key_read",
      origin + "/rest/v1/rpc/fn_recovery_key_enroll",
      origin + "/rest/v1/rpc/fn_recovery_key_rotate",
    ]);
    expect(fetch.mock.calls.map(([, init]) => init.body)).toEqual([
      "{}",
      JSON.stringify({ request: { budgetId: id } }),
      JSON.stringify({ request: command }),
      JSON.stringify({ request: rotation }),
    ]);
  });
});

describe("rotation capability", () => {
  it("requires a correlated next-version receipt and rejects every other committed result as uncertain", async () => {
    const state = setup(async (call) => {
      call.dispatched();
      return rotated;
    });
    await expect(
      state.adapter.recoveryKeys.rotate(state.session, rotation),
    ).resolves.toEqual(rotated);
    expect(state.transport.execute.mock.calls[0]?.[0].operation).toBe(
      "recovery-key.rotate.mutate",
    );
    for (const value of [
      receipt,
      { ...rotated, requestId: other },
      ...[
        { budgetId: other },
        { keyId: other },
        { recipient: "age1" + "p".repeat(58) },
        { identitySha256: "b".repeat(64) },
        { version: 1 },
        { version: 3 },
        { encryptedIdentity: material.encryptedIdentity },
      ].map((patch) => ({ ...rotated, key: { ...rotated.key, ...patch } })),
    ]) {
      state.transport.execute.mockImplementation(async (call) => {
        call.dispatched();
        return value;
      });
      await expect(
        state.adapter.recoveryKeys.rotate(state.session, rotation),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
  });
  it("refuses secrets, absent versions, local transport and stale sessions before dispatch", async () => {
    const state = setup();
    for (const request of [
      { ...rotation, passphrase: "private" },
      { ...rotation, expectedVersion: 0 },
      { ...rotation, expectedVersion: Number.MAX_SAFE_INTEGER },
    ])
      await expect(
        state.adapter.recoveryKeys.rotate(state.session, request),
      ).rejects.toMatchObject({ code: "invalid_input" });
    state.scope.clear();
    await expect(
      state.adapter.recoveryKeys.rotate(state.session, rotation),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(state.transport.execute).not.toHaveBeenCalled();
    const local = setup(undefined, "local");
    await expect(
      local.adapter.recoveryKeys.rotate(local.session, rotation),
    ).rejects.toMatchObject({ code: "capability_unavailable", requestId: id });
    expect(local.transport.execute).not.toHaveBeenCalled();
  });
  it("releases a timed-out rotation and retries the same request without claiming cancellation", async () => {
    vi.useFakeTimers();
    const state = setup(async (call) => {
      call.dispatched();
      return new Promise(() => {});
    });
    const pending = state.adapter.recoveryKeys.rotate(state.session, rotation);
    const failure = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
    await vi.advanceTimersByTimeAsync(100);
    await failure;
    state.transport.execute.mockResolvedValue(rotated);
    await expect(
      state.adapter.recoveryKeys.rotate(state.session, rotation),
    ).resolves.toEqual(rotated);
    expect(state.transport.execute.mock.calls[0]?.[0].request).toEqual(
      state.transport.execute.mock.calls[1]?.[0].request,
    );
    expect(
      state.transport.execute.mock.calls.every(([call]) => call.signal.aborted),
    ).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
