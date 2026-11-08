import { createInterface } from "node:readline";
import { z } from "zod";
import {
  privateChangeTopic,
  type ChangeEnvelope,
  type ResourceScope,
} from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createHostedSubscriptions } from "../src/hosted-subscriptions.js";
import { hostedDataConfiguration } from "../src/hosted-data-policy.js";
import {
  realtimeWireMessage,
  validateRealtimeSocketUrl,
} from "../src/realtime-policy.js";

class RuntimeSocket extends WebSocket {
  declare onerror: ((event: Event) => void) | null;
}

// Opt-in controller protocol. Credentials stay in memory and never enter output.
const credentialSchema = z.strictObject({
  userId: uuidSchema,
  accessToken: z.string().max(16384),
});
const inputSchema = z.strictObject({
  projectReference: z.string().regex(/^[a-z]{20}$/),
  publishableKey: z.string().startsWith("sb_publishable_"),
  sessions: z.strictObject({
    owner: credentialSchema,
    viewer: credentialSchema,
    unrelated: credentialSchema,
  }),
  budgetId: uuidSchema,
});
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
const incoming = lines[Symbol.asyncIterator]();
const owners: Array<() => void> = [];
const sockets = new Set<WebSocket>();
const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
class ProbeFailure extends Error {}
function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new ProbeFailure(code);
}
function report(check: string, details: Record<string, number | boolean> = {}) {
  process.stdout.write(
    JSON.stringify({ kind: "check", check, ...details }) + "\n",
  );
}
async function waitFor(
  check: () => boolean,
  milliseconds: number,
  code: string,
) {
  const end = Date.now() + milliseconds;
  while (!check() && Date.now() < end) await pause(25);
  assert(check(), code);
}
async function readControl() {
  const line = await incoming.next();
  assert(!line.done && line.value.length <= 65536, "controller-input");
  const value: unknown = JSON.parse(line.value);
  return value;
}
try {
  const input = inputSchema.parse(await readControl());
  const ownerConfig = hostedDataConfiguration({
    userId: input.sessions.owner.userId,
    projectReference: input.projectReference,
    publishableKey: input.publishableKey,
  });
  async function session(credential: z.infer<typeof credentialSchema>) {
    const configuration = {
      projectReference: input.projectReference,
      publishableKey: input.publishableKey,
      userId: credential.userId,
    };
    const scope = createAdapterScope();
    owners.push(scope.clear);
    const connection = scope.select({
      connectionId: crypto.randomUUID(),
      mode: "hosted",
    });
    const data = createDataAdapter({
      connection,
      scope,
      transport: createHostedDataTransport(configuration, {
        fetch: (url, init) => fetch(url, init),
        credentials: async () => credential,
      }),
    });
    const bootstrap = await data.bootstrap(connection);
    assert(bootstrap.state === "ready", "session-bootstrap");
    const context = scope.bind(connection, bootstrap);
    const subscriptions = createHostedSubscriptions({
      configuration,
      scope,
      context,
      effects: {
        transport: RuntimeSocket,
        credentials: async () => credential,
      },
    });
    owners.push(subscriptions.dispose);
    return { data, context, subscriptions, bootstrap };
  }
  const [owner, viewer] = await Promise.all([
    session(input.sessions.owner),
    session(input.sessions.viewer),
  ]);
  const topicScope: ResourceScope = { kind: "budget", id: input.budgetId };
  const budgetTopic = privateChangeTopic(topicScope);
  const changes: ChangeEnvelope[] = [];
  const errors: string[] = [];
  const observer = {
    change: (value: ChangeEnvelope) => {
      changes.push(value);
    },
    reconcile: () => {},
    error: () => {
      errors.push("subscription-error");
    },
  };
  for (const scope of [
    topicScope,
    { kind: "personal" as const, id: owner.context.userId },
    { kind: "instance" as const, id: owner.context.instanceId },
  ]) {
    let admitted = false;
    for (let attempt = 0; attempt < 3 && !admitted; attempt += 1) {
      try {
        await owner.subscriptions.subscribe(
          owner.context,
          { scope, afterRevision: 0 },
          observer,
        );
        admitted = true;
      } catch {
        if (attempt === 2) throw new ProbeFailure("private-admission");
        await pause(1000);
      }
    }
  }
  errors.length = 0;
  report("realtime-production-private-admission");

  async function rawChannel(
    topic: string,
    token: string | null,
    isPrivate = true,
  ) {
    const address = new URL(
      `wss://${input.projectReference}.supabase.co/realtime/v1/websocket`,
    );
    address.searchParams.set("apikey", input.publishableKey);
    address.searchParams.set("vsn", "1.0.0");
    const socket = new WebSocket(
      validateRealtimeSocketUrl(address.href, ownerConfig),
    );
    sockets.add(socket);
    let reply: "ok" | "error" | undefined;
    let ended = false;
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          topic: "realtime:" + topic,
          event: "phx_join",
          payload: {
            config: {
              private: isPrivate,
              broadcast: { ack: true, self: true },
              presence: { enabled: false },
            },
            ...(token ? { access_token: token } : {}),
          },
          ref: "1",
          join_ref: "1",
        }),
      );
    socket.onmessage = (event) => {
      const frame = realtimeWireMessage(event.data);
      if (!frame) return;
      if (
        frame.topic === "realtime:" + topic &&
        frame.event === "phx_reply" &&
        frame.ref === "1"
      ) {
        if (frame.payload.status === "ok" || frame.payload.status === "error")
          reply = frame.payload.status;
      }
      if (frame.topic === "realtime:" + topic && frame.event === "phx_close")
        ended = true;
    };
    socket.onclose = () => {
      ended = true;
    };
    socket.onerror = () => {
      ended = true;
    };
    await waitFor(
      () => reply !== undefined || ended,
      15000,
      "raw-join-timeout",
    );
    assert(reply !== undefined, "raw-join-closed");
    return { socket, reply, ended: () => ended, topic };
  }
  for (const scenario of [
    {
      label: "realtime-public-denied",
      topic: budgetTopic,
      token: input.sessions.owner.accessToken,
      private: false,
    },
    {
      label: "realtime-anonymous-denied",
      topic: budgetTopic,
      token: null,
      private: true,
    },
    {
      label: "realtime-unrelated-denied",
      topic: budgetTopic,
      token: input.sessions.unrelated.accessToken,
      private: true,
    },
    {
      label: "realtime-other-personal-denied",
      topic: privateChangeTopic({
        kind: "personal",
        id: viewer.context.userId,
      }),
      token: input.sessions.owner.accessToken,
      private: true,
    },
    {
      label: "realtime-instance-role-denied",
      topic: privateChangeTopic({
        kind: "instance",
        id: owner.context.instanceId,
      }),
      token: input.sessions.viewer.accessToken,
      private: true,
    },
  ]) {
    const channel = await rawChannel(
      scenario.topic,
      scenario.token,
      scenario.private,
    );
    assert(channel.reply === "error", "unauthorized-join");
    channel.socket.close();
    report(scenario.label);
  }
  const uncooperative = await rawChannel(
    budgetTopic,
    input.sessions.viewer.accessToken,
  );
  assert(uncooperative.reply === "ok", "viewer-admission");
  const heartbeat = setInterval(() => {
    if (uncooperative.socket.readyState === WebSocket.OPEN)
      uncooperative.socket.send(
        JSON.stringify({
          topic: "phoenix",
          event: "heartbeat",
          payload: {},
          ref: "heartbeat",
          join_ref: null,
        }),
      );
  }, 20000);
  owners.push(() => clearInterval(heartbeat));
  report("realtime-viewer-private-admission");
  const requestId = crypto.randomUUID();
  const started = Date.now();
  await owner.data.mutateBudget(owner.context, {
    command: "budget.update",
    requestId,
    budgetId: input.budgetId,
    expectedVersion: 1,
    patch: { name: "Updated synthetic budget" },
  });
  await waitFor(
    () =>
      changes.some((event) =>
        event.changes.some((change) => change.requestId === requestId),
      ),
    3000,
    "committed-delivery",
  );
  const elapsedMs = Date.now() - started;
  assert(elapsedMs < 3000, "normal-delivery-bound");
  assert(
    JSON.stringify(changes).indexOf("Updated synthetic budget") < 0,
    "financial-payload",
  );
  report("realtime-committed-identifiers", { elapsedMs });
  const forgedRequest = crypto.randomUUID();
  uncooperative.socket.send(
    JSON.stringify({
      topic: "realtime:" + budgetTopic,
      event: "broadcast",
      payload: {
        type: "broadcast",
        event: "change",
        payload: {
          protocolVersion: 1,
          scope: topicScope,
          changes: [
            {
              entityKind: "budget",
              entityId: input.budgetId,
              entityVersion: 9999,
              scopeRevision: 9999,
              operation: "invalidate",
              requestId: forgedRequest,
            },
          ],
        },
      },
      ref: "forged",
      join_ref: "1",
    }),
  );
  await pause(1000);
  const positiveRequest = crypto.randomUUID();
  await owner.data.mutateBudget(owner.context, {
    command: "budget.update",
    requestId: positiveRequest,
    budgetId: input.budgetId,
    expectedVersion: 2,
    patch: { name: "Authorized positive control" },
  });
  await waitFor(
    () =>
      changes.some((event) =>
        event.changes.some((change) => change.requestId === positiveRequest),
      ),
    3000,
    "publication-positive-control",
  );
  assert(
    !changes.some((event) =>
      event.changes.some((change) => change.requestId === forgedRequest),
    ),
    "client-publication",
  );
  report("realtime-client-publication-denied");
  process.stdout.write(JSON.stringify({ kind: "revoke-viewer" }) + "\n");
  z.strictObject({ revoked: z.literal(true) }).parse(await readControl());
  const revokedRead = await viewer.data.listBudgets(viewer.context);
  assert(
    revokedRead.budgets.every((budget) => budget.id !== input.budgetId),
    "revoked-read",
  );
  const revokedJoin = await rawChannel(
    budgetTopic,
    input.sessions.viewer.accessToken,
  );
  assert(revokedJoin.reply === "error", "revoked-join");
  revokedJoin.socket.close();
  report("realtime-revoked-read-and-join");
  const encoded = input.sessions.viewer.accessToken.split(".")[1];
  assert(encoded, "token-shape");
  const claims = z
    .object({ exp: z.number().int().positive() })
    .parse(JSON.parse(Buffer.from(encoded, "base64url").toString()));
  const remaining = claims.exp * 1000 - Date.now();
  assert(remaining > 0 && remaining <= 210000, "expiry-test-bound");
  while (Date.now() <= claims.exp * 1000 + 1500) {
    report("realtime-expiry-observation", {
      remainingSeconds: Math.max(
        0,
        Math.ceil((claims.exp * 1000 - Date.now()) / 1000),
      ),
    });
    await pause(
      Math.min(15000, Math.max(100, claims.exp * 1000 + 1500 - Date.now())),
    );
  }
  await waitFor(uncooperative.ended, 10000, "expired-channel-retained");
  const expired = await rawChannel(
    budgetTopic,
    input.sessions.viewer.accessToken,
  );
  assert(expired.reply === "error", "expired-token-admitted");
  expired.socket.close();
  report("realtime-uncooperative-expiry");
  assert(errors.length === 0, "owner-subscription-failure");
  process.stdout.write(JSON.stringify({ kind: "complete" }) + "\n");
} catch (error) {
  process.stdout.write(
    JSON.stringify({
      kind: "failed",
      code: error instanceof ProbeFailure ? error.message : "runtime-failure",
    }) + "\n",
  );
  process.exitCode = 1;
} finally {
  for (const close of owners.reverse()) close();
  for (const socket of sockets) socket.close();
  lines.close();
  await pause(200);
}
