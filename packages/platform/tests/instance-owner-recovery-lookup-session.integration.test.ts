import { describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  parseInstanceOwnerRecoveryLookupResult,
  type InstanceOwnerRecoveryLookupResult,
} from "@essential-budget/core/instance-owner-recovery";
import { createInstanceOwnerRecoveryLookupSession as create } from "../src/instance-owner-recovery-lookup-session.js";
import type { InstanceOwnerRecoveryTransport } from "../src/hosted-instance-owner-recovery.js";
import type { ReadBatches } from "../src/read-batches.js";
import { deferredAuth as deferred } from "./browser-auth-fixture.js";
import {
  ownerRecoveryScope as scope,
  ownerRecoveryIntent as intent,
  ownerRecoveryId as id,
} from "./instance-owner-recovery-fixture.js";
const request = {
    command: "instance-owner-recovery.lookup",
    projectReference: scope.projectReference,
    requestId: id(6),
    email: intent.target.email,
    managementToken: "synthetic-private-proof",
  },
  result = {
    command: request.command,
    projectReference: scope.projectReference,
    requestId: request.requestId,
    email: request.email,
    instanceId: intent.instanceId,
    status: "found",
    target: intent.target,
  };
function setup(readBatches?: ReadBatches) {
  const parent = new AbortController(),
    read = vi.fn<InstanceOwnerRecoveryTransport["lookup"]>(async () =>
      parseInstanceOwnerRecoveryLookupResult(result),
    ),
    input = {
      projectReference: scope.projectReference,
      lifetime: parent.signal,
      transport: { lookup: read },
      ...(readBatches ? { readBatches } : {}),
    },
    owner = create(input);
  return { parent, read, input, owner };
}
describe("transient owner target selection", () => {
  it("publishes only immutable correlated selection and keeps private requests out of snapshots", async () => {
    const f = setup(),
      input = { ...request },
      pending = f.owner.lookup(input);
    input.managementToken = "changed-proof";
    input.email = "other@example.test";
    expect(f.owner.getSnapshot()).toEqual({
      status: "loading",
      result: null,
      error: null,
    });
    expect(await pending).toEqual(result);
    expect(f.read.mock.calls[0]![0]).toEqual(request);
    expect(f.read.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(f.owner.getSnapshot()).toEqual({
      status: "ready",
      result,
      error: null,
    });
    expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
      request.managementToken,
    );
    expect(Object.isFrozen(f.owner.getSnapshot())).toBe(true);
    expect(Object.isFrozen(f.owner.getSnapshot().result)).toBe(true);
  });
  it("captures the project and lookup effect once", async () => {
    const f = setup();
    f.input.projectReference = "b".repeat(20);
    f.input.transport.lookup = vi.fn();
    expect(await f.owner.lookup(request)).toEqual(result);
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.input.transport.lookup).not.toHaveBeenCalled();
  });
  it.each(["not-found", "ambiguous", "ineligible"])(
    "preserves a valid %s nonselection",
    async (status) => {
      const f = setup(),
        { target: unused, ...fields } = result;
      void unused;
      f.read.mockResolvedValue(
        parseInstanceOwnerRecoveryLookupResult({ ...fields, status }),
      );
      expect(await f.owner.lookup(request)).toEqual({ ...fields, status });
      expect(f.owner.getSnapshot().status).toBe("ready");
    },
  );
  it.each([
    null,
    {},
    { ...request, projectReference: "b".repeat(20) },
    { ...request, managementToken: "" },
    { ...request, password: "private" },
    { ...intent, managementToken: request.managementToken },
  ])(
    "invalid input clears a prior selection before effects %#",
    async (raw) => {
      const f = setup();
      await f.owner.lookup(request);
      f.read.mockClear();
      await expect(f.owner.lookup(raw)).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "error",
        result: null,
        error: { code: "invalid_input" },
      });
      expect(f.read).not.toHaveBeenCalled();
    },
  );
  it.each([
    { requestId: id(9) },
    { projectReference: "b".repeat(20) },
    {
      email: "other@example.test",
      target: { ...intent.target, email: "other@example.test" },
    },
  ])("refuses uncorrelated returned selection %#", async (change) => {
    const f = setup();
    f.read.mockResolvedValue(
      parseInstanceOwnerRecoveryLookupResult({ ...result, ...change }),
    );
    await expect(f.owner.lookup(request)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.owner.getSnapshot().result).toBeNull();
  });
  it("sanitizes effect diagnostics and permits new credentials after denial", async () => {
    const f = setup();
    f.read.mockRejectedValueOnce(platformError("denied"));
    await expect(f.owner.lookup(request)).rejects.toEqual(
      platformError("denied"),
    );
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      result: null,
    });
    expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
      request.managementToken,
    );
    expect(
      await f.owner.lookup({
        ...request,
        managementToken: "replacement-proof",
      }),
    ).toEqual(result);
    expect(f.read).toHaveBeenCalledTimes(2);
    f.read.mockRejectedValueOnce({
      ...platformError("denied"),
      parameters: { private: request.managementToken },
    });
    await expect(f.owner.lookup(request)).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
      request.managementToken,
    );
    f.read.mockRejectedValue(new Error(request.managementToken));
    await expect(f.owner.lookup(request)).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(f.owner.getSnapshot().status).toBe("error");
  });
  it("never coalesces deliberate same-email reads across changed Management credentials", async () => {
    const f = setup(),
      first = deferred<InstanceOwnerRecoveryLookupResult>();
    f.read.mockReturnValueOnce(first.promise);
    const prior = f.owner.lookup(request);
    const refused = expect(prior).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledOnce());
    const next = f.owner.lookup({
      ...request,
      managementToken: "replacement-proof",
    });
    await refused;
    expect(await next).toEqual(result);
    expect(f.read).toHaveBeenCalledTimes(2);
    first.resolve(parseInstanceOwnerRecoveryLookupResult(result));
    await Promise.resolve();
    expect(f.owner.getSnapshot().result).toEqual(result);
  });
  it("supersedes uncooperative scheduler work and starts the new read", async () => {
    const scheduled = vi.fn();
    const f = setup({
      run<T>(read: () => Promise<T>): Promise<T> {
        scheduled();
        return scheduled.mock.calls.length === 1
          ? new Promise<T>(() => {})
          : read();
      },
    });
    const first = f.owner.lookup(request),
      cancelled = expect(first).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(scheduled).toHaveBeenCalledOnce());
    const next = f.owner.lookup({
      ...request,
      managementToken: "replacement-proof",
    });
    await cancelled;
    expect(await next).toEqual(result);
    expect(f.read).toHaveBeenCalledOnce();
  });
  it.each(["close", "dispose", "parent", "caller"] as const)(
    "clears selection and suppresses late reads on %s",
    async (kind) => {
      const f = setup(),
        gate = deferred<InstanceOwnerRecoveryLookupResult>(),
        caller = new AbortController();
      f.read.mockReturnValue(gate.promise);
      const pending = f.owner.lookup(request, { signal: caller.signal }),
        cancelled = expect(pending).rejects.toMatchObject({
          code: "cancelled",
        });
      await vi.waitFor(() => expect(f.read).toHaveBeenCalledOnce());
      if (kind === "parent") f.parent.abort();
      else if (kind === "caller") caller.abort();
      else f.owner[kind]();
      await cancelled;
      gate.resolve(parseInstanceOwnerRecoveryLookupResult(result));
      await Promise.resolve();
      expect(f.owner.getSnapshot()).toEqual({
        status: kind === "parent" || kind === "dispose" ? "closed" : "idle",
        result: null,
        error: null,
      });
    },
  );
  it("an already aborted caller clears selection without another provider request", async () => {
    const f = setup(),
      caller = new AbortController();
    await f.owner.lookup(request);
    caller.abort();
    await expect(
      f.owner.lookup(request, { signal: caller.signal }),
    ).rejects.toEqual(platformError("cancelled"));
    expect(f.owner.getSnapshot().status).toBe("idle");
    expect(f.read).toHaveBeenCalledOnce();
  });
  it("reentrant close before dispatch and after ready publication prevents return of stale selection", async () => {
    for (const phase of ["loading", "ready"]) {
      const f = setup();
      f.owner.subscribe(() => {
        if (f.owner.getSnapshot().status === phase) f.owner.close();
      });
      await expect(f.owner.lookup(request)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(f.owner.getSnapshot().status).toBe("idle");
      expect(f.read).toHaveBeenCalledTimes(phase === "loading" ? 0 : 1);
    }
  });
  it("unsubscribes and disposes idempotently, including an initially retired lifetime", async () => {
    const f = setup(),
      listener = vi.fn(),
      stop = f.owner.subscribe(listener);
    stop();
    await f.owner.lookup(request);
    expect(listener).not.toHaveBeenCalled();
    f.owner.dispose();
    f.owner.dispose();
    f.owner.close();
    f.owner.subscribe(listener)();
    await expect(f.owner.lookup(request)).rejects.toMatchObject({
      code: "cancelled",
    });
    f.parent.abort();
    expect(create(f.input).getSnapshot().status).toBe("closed");
    expect(() => create({ ...f.input, projectReference: "bad" })).toThrow();
  });
});
