import { afterEach, expect, it } from "vitest";
import {
  instanceEmailConfigurationIntent,
  parseInstanceEmailConfigurationOperation,
  parseInstanceEmailConfigurationReceipt,
  parseInstanceEmailConfigurationStatus,
  type InstanceEmailConfigurationReceipt,
} from "@essential-budget/core/instance-email-configuration";
import { platformError } from "@essential-budget/core/errors";
import { browserInstanceInvitationsFixture } from "./browser-instance-invitations-fixture.js";
import { authResponse, browserConnection } from "./browser-auth-fixture.js";
import { invitationStateId as id } from "./instance-invitation-session-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
const fixtures: { dispose(): void }[] = [];
const request = {
  command: "instance-email.configure",
  requestId: id(3500),
  expectedVersion: 0,
  configuration: {
    connectionId: browserConnection.id,
    groupName: "Synthetic group",
    appOrigin: "https://budget.example.test",
    provider: {
      provider: "resend",
      sender: "sender@example.test",
      apiKey: "re_synthetic",
    },
  },
};
function setup() {
  const f = browserInstanceInvitationsFixture();
  fixtures.push(f);
  let current = parseInstanceEmailConfigurationStatus({
      actorId: id(1),
      instanceId: id(3),
      version: 0,
      source: "none",
      configuration: null,
      updatedAt: null,
    }),
    lose = false,
    denied = false;
  const calls: ReturnType<typeof parseInstanceEmailConfigurationOperation>[] =
      [],
    receipts = new Map<
      string,
      ReturnType<typeof parseInstanceEmailConfigurationReceipt>
    >();
  f.overrides.set("instance-email-configuration", (url, init) => {
    const operation = parseInstanceEmailConfigurationOperation(
      JSON.parse(String(init.body)),
    );
    calls.push(operation);
    if (denied) {
      const response = authResponse(url, platformError("denied"), 403);
      response.headers.set("cache-control", "no-store");
      return response;
    }
    let result:
      typeof current | Readonly<InstanceEmailConfigurationReceipt> | null;
    if (operation.command === "instance-email.status") result = current;
    else if (operation.command === "instance-email.read")
      result = receipts.get(operation.intent.requestId) ?? null;
    else {
      const intent = instanceEmailConfigurationIntent(operation);
      const receipt = parseInstanceEmailConfigurationReceipt({
        ...intent,
        actorId: id(1),
        instanceId: id(3),
        version: intent.expectedVersion + 1,
        configuration:
          intent.command === "instance-email.configure"
            ? intent.configuration
            : null,
        committedAt: "2026-11-16T00:00:00.000Z",
      });
      receipts.set(intent.requestId, receipt);
      current = parseInstanceEmailConfigurationStatus({
        ...current,
        version: receipt.version,
        source: "instance",
        configuration: receipt.configuration,
        updatedAt: receipt.committedAt,
      });
      result = receipt;
      if (lose) {
        lose = false;
        throw new Error("Synthetic lost configuration reply");
      }
    }
    const response = authResponse(url, result);
    response.headers.set("cache-control", "no-store");
    return response;
  });
  return {
    ...f,
    calls,
    receipts,
    lose() {
      lose = true;
    },
    deny() {
      denied = true;
    },
  };
}
function administration(f: ReturnType<typeof setup>) {
  const owner = f.controller.ready().instanceInvitations;
  if (!owner?.emailConfiguration)
    throw new Error("Synthetic configuration capability required");
  return { owner, configuration: owner.emailConfiguration };
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
it("creates configuration lazily without current reads, writes or provider effects during bootstrap", async () => {
  const f = setup();
  await f.start();
  const { owner, configuration } = administration(f);
  expect(configuration.getSnapshot()).toMatchObject({
    configuration: null,
    entries: [],
    busy: false,
  });
  owner.recover();
  await f.controller.refresh();
  expect(administration(f).configuration).toBe(configuration);
  expect(f.calls).toEqual([]);
});
it("composes public original recovery and current configuration under the selected administrator", async () => {
  const f = setup();
  await f.start();
  const { owner, configuration } = administration(f);
  await configuration.refresh();
  const saved = await configuration.write(request);
  expect(saved).toMatchObject({ version: 1 });
  expect(configuration.getSnapshot().configuration).toBeNull();
  await configuration.refresh();
  expect(configuration.getSnapshot().configuration?.version).toBe(1);
  owner.close();
  expect(configuration.getSnapshot()).toMatchObject({
    configuration: null,
    entries: [],
  });
  owner.recover();
  expect(await configuration.checkOriginal(request.requestId)).toEqual(saved);
  expect(f.calls.map((value) => value.command)).toEqual([
    "instance-email.status",
    "instance-email.configure",
    "instance-email.status",
    "instance-email.read",
  ]);
  for (let index = 0; index < f.mutationStorage.length; index++)
    expect(
      f.mutationStorage.getItem(f.mutationStorage.key(index)!),
    ).not.toMatch(/apiKey|re_synthetic|credentialDigest/);
});
it("lost writes recover through only the exact public original", async () => {
  const f = setup();
  await f.start();
  const { owner, configuration } = administration(f);
  await configuration.refresh();
  f.lose();
  await expect(configuration.write(request)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  owner.close();
  owner.recover();
  expect(await configuration.checkOriginal(request.requestId)).toMatchObject({
    version: 1,
  });
  expect(
    f.calls.filter((value) => value.command === "instance-email.configure"),
  ).toHaveLength(1);
});
it("bootstrap role loss retires configuration and email together while ordinary membership remains", async () => {
  const f = setup();
  await f.start();
  const { owner, configuration } = administration(f),
    budgets = f.controller.ready().budgets;
  await configuration.refresh();
  await configuration.write(request);
  f.setRole("member");
  await f.controller.refresh();
  expect(f.controller.ready().instanceInvitations).toBeUndefined();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(configuration.getSnapshot()).toMatchObject({
    status: "closed",
    configuration: null,
    entries: [],
  });
  expect(owner.email!.getSnapshot().status).toBe("closed");
  await expect(configuration.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  f.setRole("administrator");
  await f.controller.refresh();
  const next = administration(f);
  expect(next.configuration).not.toBe(configuration);
  next.owner.recover();
  expect(
    await next.configuration.checkOriginal(request.requestId),
  ).toMatchObject({ version: 1 });
});
it("configuration authority denial retires administration without signing out ordinary membership", async () => {
  const f = setup();
  await f.start();
  const { configuration } = administration(f),
    budgets = f.controller.ready().budgets;
  f.setRole("member");
  f.deny();
  await expect(configuration.refresh()).rejects.toMatchObject({
    code: "denied",
  });
  await f.controller.refresh();
  expect(f.controller.ready().budgets).toBe(budgets);
  expect(f.controller.ready().instanceInvitations).toBeUndefined();
  expect(configuration.getSnapshot().status).toBe("closed");
});
it("sign-out removes configuration snapshots while retaining credential-free recovery", async () => {
  const f = setup();
  await f.start();
  const { configuration } = administration(f);
  await configuration.refresh();
  await configuration.write(request);
  await f.controller.signOut();
  expect(configuration.getSnapshot()).toMatchObject({
    status: "closed",
    configuration: null,
    entries: [],
  });
  for (let index = 0; index < f.mutationStorage.length; index++)
    expect(
      f.mutationStorage.getItem(f.mutationStorage.key(index)!),
    ).not.toMatch(/apiKey|re_synthetic/);
});
