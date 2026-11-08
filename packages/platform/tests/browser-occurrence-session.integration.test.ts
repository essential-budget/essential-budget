import { afterEach, describe, expect, it, vi } from "vitest";
import {
  budgetContentsRequestSchema,
  budgetOccurrencePageRequestSchema,
  budgetOccurrencePageSchema,
  subscriptionRequestSchema,
  occurrenceCommandSchema,
  occurrenceMutationIntent,
  occurrenceIntentCommand,
  hostedPreferenceScope,
  type OccurrenceCommand,
} from "@essential-budget/core";
import {
  populatedOccurrenceSnapshot,
  occurrenceSnapshot,
} from "./budget-occurrence-fixture.js";
import { createBrowserOccurrenceJournal } from "../src/occurrence-journal.js";
import { memoryStorage } from "./restore-setup-fixture.js";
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

function fixture(delay = 0, populated = false) {
  let userId = sessionUser;
  let blockedBudget: string | null = null;
  let refusal: string | null = null;
  let mutationRefusal: string | null = null;
  let loseReply = false;
  let committed = false;
  const requests: OccurrenceCommand[] = [];
  const mutationStorage = memoryStorage();
  const raw = populatedOccurrenceSnapshot();
  const inBudget = <Row extends { budgetId: string }>(row: Row) => ({
    ...row,
    budgetId: sessionBudget,
  });
  const source = {
    ...raw,
    budgetId: sessionBudget,
    accounts: raw.accounts.map(inBudget),
    categories: raw.categories.map(inBudget),
    flows: raw.flows.map((row) => ({
      ...inBudget(row),
      schedules: row.schedules.map(inBudget),
    })),
    changes: raw.changes.map(inBudget),
  };
  function complete(budgetId: string) {
    if (!populated || budgetId !== sessionBudget)
      return occurrenceSnapshot(4, budgetId);
    return committed
      ? {
          ...source,
          scopeRevision: 5,
          changes: [],
          flows: source.flows.map((row) => ({ ...row, version: 2 })),
        }
      : source;
  }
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
    if (url.endsWith("fn_occurrence_mutate")) {
      expect(new Headers(init.headers).get("authorization")).toBe(
        `Bearer ${authSession(reference, userId).access_token}`,
      );
      const command = occurrenceCommandSchema.parse(body);
      requests.push(command);
      if (mutationRefusal)
        return authResponse(
          url,
          { code: "42501", message: mutationRefusal },
          403,
        );
      committed = true;
      if (loseReply) {
        loseReply = false;
        throw new Error("Synthetic committed reply loss");
      }
      return authResponse(url, {
        requestId: command.requestId,
        scopeRevision: 5,
        entities: [
          { kind: "flow", entity: { ...source.flows[0]!, version: 2 } },
        ],
        deleted: [
          { kind: "occurrence-change", id: source.changes[0]!.id, version: 2 },
        ],
      });
    }
    if (
      ["fn_accounts_read", "fn_categories_read", "fn_flows_read"].some((name) =>
        url.endsWith(name),
      )
    ) {
      const { budgetId } = budgetContentsRequestSchema.parse(body);
      const current = complete(budgetId);
      const family = url.endsWith("fn_accounts_read")
        ? "accounts"
        : url.endsWith("fn_categories_read")
          ? "categories"
          : "flows";
      return authResponse(url, {
        budgetId,
        permission: current.permission,
        scopeRevision: current.scopeRevision,
        items: current[family],
      });
    }
    if (url.endsWith("fn_changes_read")) {
      const request = subscriptionRequestSchema.parse(body);
      const current = complete(request.scope.id);
      return authResponse(url, {
        ...request,
        state: "changes",
        scopeRevision: current.scopeRevision,
        minimumRetainedRevision: 0,
        changes:
          committed &&
          request.scope.kind === "budget" &&
          current.scopeRevision > request.afterRevision
            ? [
                {
                  entityKind: "occurrence-change",
                  entityId: source.changes[0]!.id,
                  entityVersion: 2,
                  scopeRevision: 5,
                  operation: "delete",
                  requestId: requests[0]!.requestId,
                },
              ]
            : [],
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
      const current = complete(request.budgetId);
      return authResponse(
        url,
        budgetOccurrencePageSchema.parse({
          budgetId: request.budgetId,
          permission: current.permission,
          scopeRevision: current.scopeRevision,
          family: request.family,
          afterId: request.afterId,
          nextAfterId: null,
          totalCount: current[request.family].length,
          items: current[request.family],
        }),
      );
    }
    throw new Error("Unexpected synthetic browser occurrence request");
  });
  const controller = createBrowserSession({
    storage: memoryBrowserStorage(),
    fetch,
    mutationStorage,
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
    source,
    requests,
    mutationStorage,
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
    refuseMutation(value: string) {
      mutationRefusal = value;
    },
    loseMutationReply() {
      loseReply = true;
    },
  };
}
describe("browser-owned complete occurrence snapshots", () => {
  function resetCommand(
    source: ReturnType<typeof populatedOccurrenceSnapshot>,
  ) {
    return occurrenceMutationIntent(
      {
        command: "occurrence.reset",
        requestId: other,
        budgetId: sessionBudget,
        flowId: source.flows[0]!.id,
        scheduleId: source.changes[0]!.scheduleId,
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: 1,
      },
      source.changes[0],
    );
  }
  it("recovers a reset through hosted transport across sign-out with its original scoped intent", async () => {
    const state = fixture(0, true);
    const ready = await state.initialize();
    await ready.budgetEntry.open(sessionBudget);
    const collection = ready.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => collection.getSnapshot().status).toBe("ready");
    const command = resetCommand(state.source);
    state.loseMutationReply();
    await expect(collection.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const scope = hostedPreferenceScope(
      browserConnection.projectReference,
      ready.context,
    );
    const journal = createBrowserOccurrenceJournal(
      state.mutationStorage,
      scope,
      sessionBudget,
    );
    expect(journal.read()).toEqual([command]);
    expect(
      createBrowserOccurrenceJournal(
        state.mutationStorage,
        { ...scope, user: other },
        sessionBudget,
      ).read(),
    ).toEqual([]);
    expect(
      createBrowserOccurrenceJournal(
        state.mutationStorage,
        { ...scope, instance: other },
        sessionBudget,
      ).read(),
    ).toEqual([]);
    await state.controller.signOut();
    expect(collection.getSnapshot()).toMatchObject({
      closed: true,
      data: null,
      presentation: null,
    });
    const current = await state.signIn();
    await current.budgetEntry.open(sessionBudget);
    const recovered = current.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => recovered.getSnapshot().status).toBe("ready");
    expect(recovered.getSnapshot()).toMatchObject({
      scopeRevision: 5,
      pending: [{ requestId: other, status: "uncertain" }],
    });
    expect(recovered.getSnapshot().data!.changes).toEqual([]);
    expect(recovered.getSnapshot().presentation!.pending).toEqual([]);
    await recovered.retry(other);
    expect(state.requests).toEqual([
      occurrenceIntentCommand(command),
      occurrenceIntentCommand(command),
    ]);
    expect(journal.read()).toEqual([]);
    expect(recovered.getSnapshot().data!.changes).toEqual([]);
    expect(recovered.getSnapshot().presentation!.committed).toEqual([]);
  });
  it("keeps an uncertain occurrence journal out of another person's or group's browser owner", async () => {
    const state = fixture(0, true);
    const ready = await state.initialize();
    await ready.budgetEntry.open(sessionBudget);
    const original = ready.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => original.getSnapshot().status).toBe("ready");
    const command = resetCommand(state.source);
    state.loseMutationReply();
    await expect(original.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const journal = createBrowserOccurrenceJournal(
      state.mutationStorage,
      hostedPreferenceScope(browserConnection.projectReference, ready.context),
      sessionBudget,
    );
    await state.controller.signOut();
    state.subject(other);
    const person = await state.signIn();
    await person.budgetEntry.open(sessionBudget);
    const personal = person.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => personal.getSnapshot().status).toBe("ready");
    expect(personal.getSnapshot().pending).toEqual([]);
    state.controller.select({
      ...browserConnection,
      id: other,
      projectReference: "b".repeat(20),
    });
    await expect
      .poll(() => state.controller.getSnapshot().status)
      .toBe("signed-out");
    const group = await state.signIn();
    await group.budgetEntry.open(sessionBudget);
    const grouped = group.budgetOccurrences.getSnapshot().collection!;
    await expect.poll(() => grouped.getSnapshot().status).toBe("ready");
    expect(grouped.getSnapshot().pending).toEqual([]);
    expect(journal.read()).toEqual([command]);
    expect(state.requests).toEqual([occurrenceIntentCommand(command)]);
  });
  it.each([
    "EB_DENIED",
    "EB_UNAUTHENTICATED",
    "EB_MEMBERSHIP_REQUIRED",
  ] as const)(
    "routes occurrence write authority loss %s through the browser session",
    async (message) => {
      const state = fixture(0, true);
      const ready = await state.initialize();
      await ready.budgetEntry.open(sessionBudget);
      const collection = ready.budgetOccurrences.getSnapshot().collection!;
      await expect.poll(() => collection.getSnapshot().status).toBe("ready");
      state.refuseMutation(message);
      const code =
        message === "EB_DENIED"
          ? "denied"
          : message === "EB_UNAUTHENTICATED"
            ? "unauthenticated"
            : "membership_required";
      await expect(
        collection.mutate(resetCommand(state.source)),
      ).rejects.toMatchObject({ code });
      expect(collection.getSnapshot()).toMatchObject({
        closed: true,
        data: null,
        presentation: null,
      });
      if (message === "EB_DENIED") {
        expect(state.controller.getSnapshot().status).toBe("ready");
        expect(ready.budgetEntry.getSnapshot().status).toBe("denied");
      } else {
        expect(state.controller.getSnapshot()).toMatchObject({
          status: "auth-error",
          error: { code },
        });
        expect(ready.budgetAccounts.getSnapshot().collection).toBeNull();
        expect(ready.budgetCategories.getSnapshot().collection).toBeNull();
        expect(ready.budgetFlows.getSnapshot().collection).toBeNull();
        expect(() => state.controller.ready()).toThrow();
      }
    },
  );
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
