import { afterEach, describe, expect, it, vi } from "vitest";
import {
  budgetContentsRequestSchema,
  budgetOccurrencePageRequestSchema,
  budgetOccurrencePageSchema,
  subscriptionRequestSchema,
} from "@essential-budget/core";
import { createBrowserSession } from "../src/browser-session.js";
import {
  readyBootstrap,
  sessionBudget,
  sessionUser,
} from "./bootstrap-fixture.js";
import {
  authResponse,
  authSession,
  browserConnection,
  deferredAuth,
  memoryBrowserStorage,
} from "./browser-auth-fixture.js";

const other = "00000000-0000-4000-8000-000000000077";
const password = {
  email: "member@example.invalid",
  password: "synthetic-password",
};
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
});

function fixture(delay = 0) {
  let userId = sessionUser;
  let blockedBudget: string | null = null;
  let refusal: string | null = null;
  const blocked: {
    signal: AbortSignal | null | undefined;
    gate: ReturnType<typeof deferredAuth<void>>;
  }[] = [];
  const pages: string[] = [];
  function bootstrap(reference: string) {
    const initial = readyBootstrap();
    if (initial.state !== "ready")
      throw new Error("Expected synthetic ready bootstrap");
    return {
      ...initial,
      user: { ...initial.user, id: userId },
      instanceId:
        reference === browserConnection.projectReference
          ? initial.instanceId
          : other,
    };
  }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const reference = new URL(url).hostname.split(".")[0]!;
    if (url.includes("/token?"))
      return authResponse(url, authSession(reference, userId));
    if (url.includes("/logout?")) return authResponse(url, null, 204);
    if (url.endsWith("fn_session_bootstrap"))
      return authResponse(url, bootstrap(reference));
    if (typeof init.body !== "string")
      throw new Error("Expected synthetic JSON request");
    const envelope: unknown = JSON.parse(init.body);
    const body =
      envelope && typeof envelope === "object" && "request" in envelope
        ? envelope.request
        : undefined;
    if (
      ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some((name) =>
        url.endsWith(name),
      )
    ) {
      const { budgetId } = budgetContentsRequestSchema.parse(body);
      return authResponse(url, {
        budgetId,
        permission: "view",
        scopeRevision: 4,
        items: [],
      });
    }
    if (url.endsWith("fn_changes_read")) {
      const request = subscriptionRequestSchema.parse(body);
      return authResponse(url, {
        ...request,
        state: "changes",
        scopeRevision: 4,
        minimumRetainedRevision: 0,
        changes: [],
      });
    }
    if (url.endsWith("fn_budget_occurrences_read")) {
      const request = budgetOccurrencePageRequestSchema.parse(body);
      pages.push(request.family);
      if (request.budgetId === blockedBudget) {
        const gate = deferredAuth<void>();
        blocked.push({ signal: init.signal, gate });
        await gate.promise;
      }
      if (refusal)
        return authResponse(url, { code: "42501", message: refusal }, 403);
      return authResponse(
        url,
        budgetOccurrencePageSchema.parse({
          budgetId: request.budgetId,
          permission: "view",
          scopeRevision: 4,
          family: request.family,
          afterId: request.afterId,
          nextAfterId: null,
          totalCount: 0,
          items: [],
        }),
      );
    }
    throw new Error("Unexpected synthetic browser occurrence request");
  });
  const controller = createBrowserSession({
    storage: memoryBrowserStorage(),
    fetch,
  });
  cleanups.push(() => {
    controller.dispose();
    for (const row of blocked) row.gate.resolve(undefined);
  });
  async function signIn() {
    await controller.signIn(password);
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
    return controller.ready();
  }
  async function initialize() {
    controller.select(browserConnection);
    await expect.poll(() => controller.getSnapshot().status).toBe("signed-out");
    return signIn();
  }
  return {
    controller,
    fetch,
    pages,
    blocked,
    initialize,
    signIn,
    subject(value: string) {
      userId = value;
    },
    block(value: string | null) {
      blockedBudget = value;
    },
    refuse(value: string | null) {
      refusal = value;
    },
  };
}
describe("browser-owned complete occurrence snapshots", () => {
  it("exposes one current owner and reaches complete data through all six hosted pages", async () => {
    const state = fixture(40);
    const ready = await state.initialize();
    expect(ready.budgetOccurrences.getSnapshot().collection).toBeNull();
    await ready.budgetEntry.open(sessionBudget);
    const collection = ready.budgetOccurrences.getSnapshot().collection!;
    expect(collection.getSnapshot()).toMatchObject({
      status: "loading",
      data: null,
    });
    await expect.poll(() => collection.getSnapshot().status).toBe("ready");
    expect(state.pages.sort()).toEqual([
      "accounts",
      "categories",
      "changes",
      "flows",
      "history",
      "openTransactions",
    ]);
    expect(collection.getSnapshot()).toMatchObject({
      budgetId: sessionBudget,
      permission: "view",
      scopeRevision: 4,
      data: { accounts: [], history: [] },
    });
    expect(Object.isFrozen(collection.getSnapshot().data?.history)).toBe(true);
    expect(state.controller.ready().budgetOccurrences).toBe(
      ready.budgetOccurrences,
    );
  });
  it("drains old paged work before opening another budget and ignores late HTTP replies", async () => {
    const state = fixture();
    const ready = await state.initialize();
    state.block(sessionBudget);
    await ready.budgetEntry.open(sessionBudget);
    const previous = ready.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => state.blocked.length).toBe(3);
    await ready.budgetEntry.open(other);
    expect(state.blocked.every((row) => row.signal?.aborted)).toBe(true);
    const current = ready.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => current.getSnapshot().status).toBe("ready");
    for (const row of state.blocked) row.gate.resolve(undefined);
    await previous.settled();
    expect(previous.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
    });
    expect(current.getSnapshot().data?.budgetId).toBe(other);
    expect(state.controller.ready().budgetOccurrences).toBe(
      ready.budgetOccurrences,
    );
  });
  it("clears and drains noncooperative page reads on sign-out", async () => {
    const state = fixture();
    const ready = await state.initialize();
    state.block(sessionBudget);
    await ready.budgetEntry.open(sessionBudget);
    const previous = ready.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => state.blocked.length).toBe(3);
    await state.controller.signOut();
    await ready.budgetOccurrences.settled();
    expect(state.blocked.every((row) => row.signal?.aborted)).toBe(true);
    expect(previous.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
    });
    expect(ready.budgetOccurrences.getSnapshot()).toMatchObject({
      closed: true,
      collection: null,
    });
    for (const row of state.blocked) row.gate.resolve(undefined);
    await previous.settled();
    expect(() => state.controller.ready()).toThrow();
  });
  it("creates a fresh owner for another authenticated person", async () => {
    const state = fixture();
    const ready = await state.initialize();
    await ready.budgetEntry.open(sessionBudget);
    const previous = ready.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => previous.getSnapshot().status).toBe("ready");
    await state.controller.signOut();
    state.subject(other);
    const current = await state.signIn();
    expect(current.context.userId).toBe(other);
    expect(current.budgetOccurrences).not.toBe(ready.budgetOccurrences);
    expect(current.budgetOccurrences.getSnapshot().collection).toBeNull();
    expect(previous.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
    });
  });
  it("retires the old instance when selecting another hosted group", async () => {
    const state = fixture();
    const ready = await state.initialize();
    await ready.budgetEntry.open(sessionBudget);
    const previous = ready.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => previous.getSnapshot().status).toBe("ready");
    state.controller.select({
      ...browserConnection,
      id: other,
      projectReference: "b".repeat(20),
    });
    await expect
      .poll(() => state.controller.getSnapshot().status)
      .toBe("signed-out");
    const current = await state.signIn();
    expect(current.context.instanceId).toBe(other);
    expect(current.budgetOccurrences).not.toBe(ready.budgetOccurrences);
    expect(current.budgetOccurrences.getSnapshot().collection).toBeNull();
    expect(previous.getSnapshot()).toMatchObject({
      status: "closed",
      data: null,
    });
  });
  it.each([
    "EB_DENIED",
    "EB_MEMBERSHIP_REQUIRED",
    "EB_UNAUTHENTICATED",
  ] as const)(
    "handles occurrence authority loss %s through the browser lifetime",
    async (message) => {
      const state = fixture();
      const ready = await state.initialize();
      await ready.budgetEntry.open(sessionBudget);
      const previous = ready.budgetOccurrences.getSnapshot().collection!;
      await expect.poll(() => previous.getSnapshot().status).toBe("ready");
      state.refuse(message);
      const code =
        message === "EB_DENIED"
          ? "denied"
          : message === "EB_MEMBERSHIP_REQUIRED"
            ? "membership_required"
            : "unauthenticated";
      await expect(previous.refresh()).rejects.toMatchObject({ code });
      expect(previous.getSnapshot()).toMatchObject({
        status: "closed",
        data: null,
      });
      expect(ready.budgetOccurrences.getSnapshot().collection).toBeNull();
      if (message === "EB_DENIED") {
        expect(state.controller.getSnapshot().status).toBe("ready");
        expect(ready.budgetEntry.getSnapshot().status).toBe("denied");
      } else {
        expect(state.controller.getSnapshot()).toMatchObject({
          status: "auth-error",
          error: { code },
        });
        expect(ready.budgetOccurrences.getSnapshot().closed).toBe(true);
        expect(() => state.controller.ready()).toThrow();
      }
    },
  );
});
