import { afterEach, expect, it, vi } from "vitest";
import {
  instanceInvitationEmailRequestSchema,
  instanceInvitationEmailReceiptSchema,
  instanceInvitationEmailIntentSchema,
} from "@essential-budget/core/instance-invitation-email";
import { platformError } from "@essential-budget/core/errors";
import { createBrowserInstanceInvitationSession } from "../src/browser-instance-invitation-session.js";
import { createReadBatches } from "../src/read-batches.js";
import { browserInstanceInvitationsFixture } from "./browser-instance-invitations-fixture.js";
import {
  authSession,
  authResponse,
  browserConnection,
  browserOrigin,
  deferredAuth,
} from "./browser-auth-fixture.js";
import {
  invitationSessionFixture,
  invitationStateIssue as issue,
  invitationStateId as id,
} from "./instance-invitation-session-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
const fixtures: { dispose(): void }[] = [];
const choice = {
  issueRequestId: id(3400),
  requestId: id(3401),
  recipient: " MEMBER@EXAMPLE.TEST ",
  language: "es",
};
function setup() {
  const f = browserInstanceInvitationsFixture({
    now: () => Date.parse("2026-11-16T00:00:00.000Z"),
  });
  fixtures.push(f);
  const sends: ReturnType<typeof instanceInvitationEmailRequestSchema.parse>[] =
      [],
    reads: ReturnType<typeof instanceInvitationEmailIntentSchema.parse>[] = [];
  const receipts = new Map<
    string,
    ReturnType<typeof instanceInvitationEmailReceiptSchema.parse>
  >();
  let lose = false,
    state: "accepted" | "rejected" | "unknown" = "accepted";
  f.overrides.set("instance-invitation-email", (url, init) => {
    const request = instanceInvitationEmailRequestSchema.parse(
      JSON.parse(String(init.body)),
    );
    sends.push(request);
    const result = instanceInvitationEmailReceiptSchema.parse({
      command: request.command,
      requestId: request.requestId,
      invitationId: request.invitationId,
      expectedVersion: request.expectedVersion,
      recipient: request.recipient,
      language: request.language,
      actorId: id(1),
      instanceId: id(3),
      state,
      attemptedAt: "2026-11-16T00:00:00.000Z",
      completedAt: "2026-11-16T00:00:01.000Z",
    });
    receipts.set(request.requestId, result);
    if (lose) {
      lose = false;
      throw new Error("Synthetic lost email response");
    }
    const response = authResponse(url, result);
    response.headers.set("cache-control", "no-store");
    return response;
  });
  f.overrides.set("fn_instance_invitation_email_read", (url, init) => {
    const value: unknown = JSON.parse(String(init.body));
    if (!value || typeof value !== "object" || !("request" in value))
      throw new Error("Expected synthetic envelope");
    const intent = instanceInvitationEmailIntentSchema.parse(value.request);
    reads.push(intent);
    return authResponse(url, receipts.get(intent.requestId) ?? null);
  });
  return {
    ...f,
    sends,
    reads,
    receipts,
    lose() {
      lose = true;
    },
    outcome(value: typeof state) {
      state = value;
    },
  };
}
function administration(f: ReturnType<typeof setup>) {
  const owner = f.controller.ready().instanceInvitations;
  if (!owner?.email) throw new Error("Synthetic email capability required");
  return { owner, email: owner.email };
}
async function issued(f: ReturnType<typeof setup>) {
  await f.start();
  const result = administration(f);
  await result.owner.refresh();
  await result.owner.issue(choice.issueRequestId);
  return result;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
it("creates lazy email without sending or reading originals during bootstrap", async () => {
  const f = setup();
  await f.start();
  const { owner, email } = administration(f);
  expect(email.getSnapshot()).toMatchObject({
    status: "ready",
    entries: [],
    busy: false,
  });
  owner.recover();
  await f.controller.refresh();
  expect(administration(f).email).toBe(email);
  expect(f.sends).toEqual([]);
  expect(f.reads).toEqual([]);
});
it("derives raw material and version only from a current owned issue", async () => {
  const f = setup(),
    { owner, email } = await issued(f);
  const raw = owner.linkMaterial(
    choice.issueRequestId,
    "2026-11-16T00:00:00.000Z",
  );
  const result = await email.send(choice);
  expect(result).toMatchObject({
    state: "accepted",
    recipient: "member@example.test",
    language: "es",
  });
  expect(f.sends).toEqual([
    {
      command: "instance-invitation.email",
      requestId: choice.requestId,
      invitationId: raw.invitationId,
      expectedVersion: 1,
      recipient: "member@example.test",
      language: "es",
      token: raw.token,
    },
  ]);
  for (let n = 0; n < f.mutationStorage.length; n++) {
    const key = f.mutationStorage.key(n)!;
    expect(f.mutationStorage.getItem(key)).not.toContain(raw.token);
  }
  expect(f.reads).toEqual([]);
  expect(JSON.stringify(email.getSnapshot())).not.toContain(raw.token);
});
it.each(["accepted", "rejected", "unknown"] as const)(
  "sign-in recovers %s without retained material or replacement delivery",
  async (state) => {
    const f = setup(),
      { email } = await issued(f);
    f.outcome(state);
    await email.send(choice);
    await f.controller.signOut();
    await f.signIn();
    const next = administration(f);
    next.owner.recover();
    expect(next.email.getSnapshot().entries).toHaveLength(1);
    expect(await next.email.checkOriginal(choice.requestId)).toMatchObject({
      state,
    });
    await next.owner.refresh();
    await expect(
      next.email.send({ ...choice, requestId: id(3402) }),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(f.sends).toHaveLength(1);
    expect(f.reads).toHaveLength(1);
  },
);
it("recovers a lost reply after route close without replaying the original send", async () => {
  const f = setup(),
    { owner, email } = await issued(f);
  f.lose();
  await expect(email.send(choice)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  owner.close();
  expect(email.getSnapshot()).toMatchObject({ busy: false, entries: [] });
  owner.recover();
  await owner.refresh();
  expect(await email.checkOriginal(choice.requestId)).toMatchObject({
    state: "accepted",
  });
  await expect(
    email.send({ ...choice, requestId: id(3402) }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(f.sends).toHaveLength(1);
});
it.each([
  "token",
  "invitationId",
  "expectedVersion",
  "actorId",
  "provider",
] as const)(
  "rejects UI-supplied %s before mail or storage effects",
  async (key) => {
    const f = setup(),
      { email } = await issued(f);
    const length = f.mutationStorage.length;
    await expect(
      email.send({ ...choice, [key]: "untrusted" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.sends).toHaveLength(0);
    expect(f.mutationStorage.length).toBe(length);
  },
);
it("refuses an unknown issue, invalid recipient or already-cancelled caller", async () => {
  const f = setup(),
    { email } = await issued(f),
    caller = new AbortController();
  caller.abort();
  await expect(
    email.send({ ...choice, issueRequestId: id(9999) }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    email.send({ ...choice, recipient: "bad" }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    email.send(choice, { signal: caller.signal }),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(f.sends).toHaveLength(0);
});
it("refuses revoked invitation material while retaining original email recovery", async () => {
  const f = setup(),
    { owner, email } = await issued(f);
  const result = await email.send(choice);
  await owner.revoke({
    command: "instance-invitation.revoke",
    requestId: id(3410),
    invitationId: result.invitationId,
    expectedVersion: 1,
  });
  await expect(
    email.send({ ...choice, requestId: id(3402) }),
  ).rejects.toMatchObject({ code: "denied" });
  expect(await email.checkOriginal(choice.requestId)).toMatchObject({
    state: "accepted",
  });
  expect(f.sends).toHaveLength(1);
});
it("retires email and issue material on bootstrap role loss while preserving membership", async () => {
  const f = setup(),
    { owner, email } = await issued(f),
    budgets = f.controller.ready().budgets;
  await email.send(choice);
  f.setRole("member");
  await f.controller.refresh();
  expect(f.controller.ready().instanceInvitations).toBeUndefined();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(email.getSnapshot()).toMatchObject({ status: "closed", entries: [] });
  await expect(email.send(choice)).rejects.toMatchObject({ code: "cancelled" });
  expect(owner.getSnapshot().status).toBe("closed");
  f.setRole("administrator");
  await f.controller.refresh();
  const next = administration(f);
  next.owner.recover();
  expect(await next.email.checkOriginal(choice.requestId)).toMatchObject({
    state: "accepted",
  });
  expect(f.sends).toHaveLength(1);
});
it("reconciles email authority denial without signing out ordinary membership", async () => {
  const f = setup(),
    { email } = await issued(f),
    budgets = f.controller.ready().budgets;
  f.setRole("member");
  f.overrides.set("instance-invitation-email", (url) => {
    const response = authResponse(
      url,
      platformError("denied", choice.requestId),
      403,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  });
  await expect(email.send(choice)).rejects.toMatchObject({ code: "denied" });
  await expect
    .poll(() => f.controller.ready().instanceInvitations)
    .toBeUndefined();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(email.getSnapshot()).toMatchObject({ status: "closed", entries: [] });
});
it.each(["unauthenticated", "membership_required"] as const)(
  "retires all private browser capabilities after email %s",
  async (code) => {
    const f = setup(),
      { email } = await issued(f),
      budgets = f.controller.ready().budgets;
    f.overrides.set("instance-invitation-email", (url) => {
      const response = authResponse(
        url,
        platformError(code, choice.requestId),
        403,
      );
      response.headers.set("cache-control", "no-store");
      return response;
    });
    await expect(email.send(choice)).rejects.toMatchObject({ code });
    expect(f.controller.getSnapshot().status).toBe("auth-error");
    expect(budgets.getSnapshot().rows).toEqual([]);
    expect(email.getSnapshot().status).toBe("closed");
  },
);
it.each(["close", "sign-out", "role"] as const)(
  "ignores a late email response after %s",
  async (action) => {
    const f = setup(),
      { owner, email } = await issued(f),
      held = deferredAuth<Response>();
    let url = "";
    f.overrides.set("instance-invitation-email", (value) => {
      url = value;
      return held.promise;
    });
    const pending = email.send(choice),
      outcome = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
    await vi.waitFor(() =>
      expect(url).toBe(
        browserOrigin + "/functions/v1/instance-invitation-email",
      ),
    );
    if (action === "close") owner.close();
    else if (action === "sign-out") await f.controller.signOut();
    else {
      f.setRole("member");
      await f.controller.refresh();
    }
    await outcome;
    const response = authResponse(url, {});
    response.headers.set("cache-control", "no-store");
    held.resolve(response);
    await Promise.resolve();
    expect(email.getSnapshot()).toMatchObject({ busy: false, entries: [] });
    expect(f.mutationStorage.length).toBe(1);
  },
);
it("keeps copied delivery available when optional email is unconfigured", async () => {
  const f = setup(),
    { owner, email } = await issued(f);
  f.overrides.set("instance-invitation-email", (url) => {
    const response = authResponse(
      url,
      platformError("capability_unavailable", choice.requestId),
      503,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  });
  await expect(email.send(choice)).rejects.toMatchObject({
    code: "capability_unavailable",
  });
  expect(
    owner.linkMaterial(choice.issueRequestId, "2026-11-16T00:00:00.000Z").token,
  ).toMatch(/^[a-f0-9]{64}$/);
  expect(owner.getSnapshot().status).toBe("ready");
});
function direct() {
  const f = invitationSessionFixture();
  f.owner.dispose();
  const lifetime = new AbortController();
  const sessionId = id(20),
    connection = { ...browserConnection, id: f.context.connectionId };
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url, init) => {
      const request = instanceInvitationEmailRequestSchema.parse(
        JSON.parse(String(init.body)),
      );
      const response = authResponse(url, {
        command: request.command,
        requestId: request.requestId,
        invitationId: request.invitationId,
        expectedVersion: request.expectedVersion,
        recipient: request.recipient,
        language: request.language,
        actorId: f.context.userId,
        instanceId: f.context.instanceId,
        state: "accepted",
        attemptedAt: "2026-11-16T00:00:00.000Z",
        completedAt: "2026-11-16T00:00:01.000Z",
      });
      response.headers.set("cache-control", "no-store");
      return response;
    },
  );
  const credential = {
    userId: f.context.userId,
    accessToken: authSession(
      connection.projectReference,
      f.context.userId,
      sessionId,
    ).access_token,
  };
  const credentials = vi.fn(async () => ({ ...credential }));
  const now = vi.fn(() => "2026-11-16T00:00:00.000Z");
  const input = {
    context: f.context,
    lifetime: lifetime.signal,
    projectReference: connection.projectReference,
    storage: f.storage,
    data: f.input.data,
    readBatches: createReadBatches(),
    tokens: { generate: f.generate },
    invalidated: vi.fn(),
    email: { connection, sessionId, credentials, fetch, now },
  };
  const owner = createBrowserInstanceInvitationSession(input);
  fixtures.push({
    dispose() {
      owner.dispose();
      lifetime.abort();
      f.cleanup();
    },
  });
  return { ...f, lifetime, input, owner, credentials, fetch, now };
}
it("captures configured email effects and clock before caller replacement", async () => {
  const f = direct();
  f.input.email.connection.projectReference = "b".repeat(20);
  f.input.email.fetch = vi.fn();
  f.input.email.credentials = vi.fn();
  f.input.email.now = vi.fn(() => "2026-11-23T00:00:00.000Z");
  await f.owner.refresh();
  await f.owner.issue(issue.requestId);
  await f.owner.email!.send({ ...choice, issueRequestId: issue.requestId });
  expect(f.fetch.mock.calls[0]?.[0]).toBe(
    browserOrigin + "/functions/v1/instance-invitation-email",
  );
  expect(f.credentials).toHaveBeenCalledOnce();
  expect(f.now).toHaveBeenCalledOnce();
});
it("refuses expired material and sanitizes clock failures before acquiring credentials", async () => {
  const f = direct();
  await f.owner.refresh();
  await f.owner.issue(issue.requestId);
  f.now.mockReturnValue("2026-11-22T12:00:00.000Z");
  await expect(
    f.owner.email!.send({ ...choice, issueRequestId: issue.requestId }),
  ).rejects.toMatchObject({ code: "denied" });
  f.now.mockImplementation(() => {
    throw new Error("private clock diagnostic");
  });
  await expect(
    f.owner.email!.send({ ...choice, issueRequestId: issue.requestId }),
  ).rejects.toEqual(platformError("invalid_input"));
  expect(f.credentials).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
});
it("refuses mismatched email project or connection before durable recovery", () => {
  const f = direct(),
    get = vi.spyOn(f.storage, "getItem"),
    key = vi.spyOn(f.storage, "key");
  for (const connection of [
    { ...f.input.email.connection, projectReference: "b".repeat(20) },
    { ...f.input.email.connection, id: id(9999) },
  ])
    expect(() =>
      createBrowserInstanceInvitationSession({
        ...f.input,
        email: { ...f.input.email, connection },
      }),
    ).toThrow();
  expect(get).not.toHaveBeenCalled();
  expect(key).not.toHaveBeenCalled();
});
