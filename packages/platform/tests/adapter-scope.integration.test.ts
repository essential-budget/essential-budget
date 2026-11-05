import { describe, expect, it } from "vitest";
import { createAdapterScope } from "../src/adapter-scope.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const selection = { connectionId: id, mode: "hosted" };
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

describe("adapter connection and session lifetimes", () => {
  it("releases each admission once and isolates old completions from a new selection", () => {
    const scope = createAdapterScope();
    const first = scope.select(selection);
    const previous = scope.acquireData(first);
    const current = scope.select(selection);
    const held = Array.from({ length: 4 }, () => scope.acquireData(current));
    previous.release();
    previous.release();
    expect(() => scope.acquireData(current)).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    held[0]!.release();
    held[0]!.release();
    const replacement = scope.acquireData(current);
    expect(() => scope.acquireData(current)).toThrow(
      expect.objectContaining({ code: "retry_later" }),
    );
    replacement.release();
    for (const admission of held) admission.release();
    expect(() => scope.acquireData(first)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    scope.clear();
  });
  it("binds validated bootstrap identity and exposes one cancellable lifetime", () => {
    const scope = createAdapterScope();
    const connection = scope.select(selection);
    expect(connection).toEqual({ ...selection, generation: 1 });
    expect(Object.isFrozen(connection)).toBe(true);
    const lease = scope.captureConnection(connection);
    const session = scope.bind(connection, ready);
    expect(session).toEqual({ ...connection, instanceId: id, userId: id });
    expect(Object.isFrozen(session)).toBe(true);
    expect(scope.captureSession(session).signal).toBe(lease.signal);
    expect(scope.bind(connection, ready)).toEqual(session);
    expect(lease.signal.aborted).toBe(false);
  });

  it("aborts old work and rejects late captures after replacement or sign-out, including reused identities", () => {
    const scope = createAdapterScope();
    const first = scope.select(selection);
    const session = scope.bind(first, ready);
    const lease = scope.captureSession(session);
    const next = scope.select(selection);
    expect(next.generation).toBe(2);
    expect(lease.signal.aborted).toBe(true);
    expect(() => scope.captureConnection(first)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    expect(() => scope.captureSession(session)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    const nextLease = scope.captureConnection(next);
    scope.clear();
    expect(nextLease.signal.aborted).toBe(true);
    expect(() => scope.captureConnection(next)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    expect(scope.select(selection).generation).toBe(4);
  });

  it("does not treat a connection or a caller-selected user as an established session", () => {
    const scope = createAdapterScope();
    const connection = scope.select(selection);
    const candidate = { ...connection, instanceId: id, userId: id };
    expect(() => scope.captureSession(candidate)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    const session = scope.bind(connection, ready);
    for (const patch of [
      { userId: other },
      { instanceId: other },
      { generation: 2 },
      { connectionId: other },
      { mode: "local" as const },
    ])
      expect(() => scope.captureSession({ ...session, ...patch })).toThrow(
        expect.objectContaining({ code: "cancelled" }),
      );
  });

  it("refuses malformed boundaries and required bootstrap states without replacing an active lifetime", () => {
    const scope = createAdapterScope();
    const connection = scope.select(selection);
    const lease = scope.captureConnection(connection);
    for (const value of [
      null,
      { ...selection, token: "private" },
      { ...selection, generation: 50 },
      { ...selection, mode: "web" },
    ])
      expect(() => scope.select(value)).toThrow(
        expect.objectContaining({ code: "invalid_input" }),
      );
    for (const value of [
      {},
      { ...ready, user: { id: "invalid", email: null } },
      {
        state: "membership-required",
        mode: "hosted",
        instanceId: id,
        userId: id,
      },
    ])
      expect(() => scope.bind(connection, value)).toThrow(
        expect.objectContaining({ code: "invalid_input" }),
      );
    expect(() =>
      scope.captureConnection({ ...connection, generation: 0 }),
    ).toThrow(expect.objectContaining({ code: "invalid_input" }));
    expect(() =>
      scope.captureSession({
        ...connection,
        instanceId: id,
        userId: "invalid",
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_input" }));
    expect(lease.signal.aborted).toBe(false);
  });

  it("invalidates an incompatible mode or an unexpected identity change before reuse", () => {
    for (const patch of [
      { mode: "local" },
      { instanceId: other },
      { user: { id: other, email: null } },
    ]) {
      const scope = createAdapterScope();
      const connection = scope.select(selection);
      scope.bind(connection, ready);
      const lease = scope.captureConnection(connection);
      expect(() => scope.bind(connection, { ...ready, ...patch })).toThrow(
        expect.objectContaining({
          code: "mode" in patch ? "capability_unavailable" : "unauthenticated",
        }),
      );
      expect(lease.signal.aborted).toBe(true);
      expect(() => scope.captureConnection(connection)).toThrow(
        expect.objectContaining({ code: "cancelled" }),
      );
    }
  });
});
