import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { WebSocketLike } from "@supabase/realtime-js";
import { createHostedSubscriptions } from "../src/hosted-subscriptions.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import {
  readyBootstrap,
  sessionUser,
  sessionBudget,
} from "./bootstrap-fixture.js";
import {
  authSession,
  browserConnection,
  deferredAuth,
} from "./browser-auth-fixture.js";
const frameSchema = z.object({
  topic: z.string(),
  event: z.string(),
  payload: z.record(z.string(), z.unknown()),
  ref: z.string().nullable(),
  join_ref: z.string().nullable().optional(),
});
class SyntheticSocket extends EventTarget implements WebSocketLike {
  static sockets: SyntheticSocket[] = [];
  static respond = true;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  protocol = "";
  binaryType = "arraybuffer";
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: ((event: Event) => void) | null = null;
  readonly frames: z.infer<typeof frameSchema>[] = [];
  readonly url: string;
  constructor(address: string | URL) {
    super();
    this.url = String(address);
    SyntheticSocket.sockets.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (typeof data !== "string")
      throw new Error("Unexpected synthetic binary frame");
    const frame = frameSchema.parse(JSON.parse(data));
    this.frames.push(frame);
    if (SyntheticSocket.respond || frame.event === "phx_leave")
      queueMicrotask(() =>
        this.receive({
          topic: frame.topic,
          event: "phx_reply",
          payload: { status: "ok", response: { postgres_changes: [] } },
          ref: frame.ref,
          join_ref: frame.join_ref ?? null,
        }),
      );
  }
  receive(message: unknown) {
    if (this.readyState === 1)
      this.onmessage?.(
        new MessageEvent("message", {
          data: typeof message === "string" ? message : JSON.stringify(message),
        }),
      );
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.(
      Object.assign(new Event("close"), {
        code: 1000,
        reason: "",
        wasClean: true,
      }),
    );
  }
}
const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const close of cleanups.splice(0)) close();
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(200);
  vi.useRealTimers();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
function fixture(credentials?: () => Promise<unknown>) {
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: browserConnection.id,
    mode: "hosted",
  });
  const context = scope.bind(connection, readyBootstrap());
  const source = vi.fn(
    credentials ??
      (async () => ({
        userId: sessionUser,
        accessToken: authSession().access_token,
      })),
  );
  const capability = createHostedSubscriptions({
    configuration: {
      projectReference: browserConnection.projectReference,
      publishableKey: browserConnection.publishableKey,
      userId: sessionUser,
    },
    context,
    scope,
    effects: { transport: SyntheticSocket, credentials: source },
  });
  cleanups.push(capability.dispose);
  return { scope, context, capability, source };
}
const request = {
  scope: { kind: "personal" as const, id: sessionUser },
  afterRevision: 4,
};
const observer = () => ({
  change: vi.fn(),
  reconcile: vi.fn(),
  error: vi.fn(),
});
function broadcast(scope = request.scope) {
  return {
    topic: `realtime:eb:v1:${request.scope.kind}:${request.scope.id}`,
    event: "broadcast",
    ref: null,
    join_ref: null,
    payload: {
      event: "change",
      payload: {
        id: sessionBudget,
        protocolVersion: 1,
        scope,
        changes: [
          {
            entityKind: "budget",
            entityId: sessionBudget,
            operation: "invalidate",
            entityVersion: 2,
            scopeRevision: 5,
            requestId: null,
          },
        ],
      },
    },
  };
}
describe("real Realtime SDK behind a scoped private subscription boundary", () => {
  it("shares private channels, keeps credentials out of URLs, validates hints and releases the last subscriber", async () => {
    const { capability, context } = fixture();
    const first = observer();
    const second = observer();
    const [one, two] = await Promise.all([
      capability.subscribe(context, request, first),
      capability.subscribe(context, request, second),
    ]);
    expect(SyntheticSocket.sockets).toHaveLength(1);
    const socket = SyntheticSocket.sockets[0]!;
    expect(socket.url).not.toContain("access_token");
    const joins = socket.frames.filter((frame) => frame.event === "phx_join");
    expect(joins).toHaveLength(1);
    expect(joins[0]?.payload).toMatchObject({
      access_token: authSession().access_token,
      config: { private: true, broadcast: { ack: false, self: false } },
    });
    expect(first.reconcile).toHaveBeenCalledWith("initial");
    expect(second.reconcile).toHaveBeenCalledWith("initial");
    socket.receive(broadcast());
    expect(first.change).toHaveBeenCalledOnce();
    expect(second.change).toHaveBeenCalledOnce();
    socket.receive(broadcast({ ...request.scope, id: sessionBudget }));
    expect(first.change).toHaveBeenCalledOnce();
    socket.receive({
      ...broadcast(),
      payload: { event: "change", payload: { protocolVersion: 2 } },
    });
    expect(first.reconcile).toHaveBeenCalledWith("unknown-protocol");
    socket.receive({
      ...broadcast(),
      payload: {
        event: "reconcile",
        payload: {
          protocolVersion: 1,
          scope: request.scope,
          reason: "queue-overflow",
        },
      },
    });
    expect(first.reconcile).toHaveBeenLastCalledWith("queue-overflow");
    socket.receive({
      ...broadcast(),
      payload: { event: "reconcile", payload: {} },
    });
    expect(first.reconcile).toHaveBeenLastCalledWith("unknown-protocol");
    socket.receive("{");
    expect(second.reconcile).toHaveBeenCalledWith("unknown-protocol");
    await one.dispose();
    socket.receive(broadcast());
    expect(first.change).toHaveBeenCalledOnce();
    expect(second.change).toHaveBeenCalledTimes(2);
    await two.dispose();
    expect(socket.readyState).toBe(3);
  });
  it("does not close another subscriber when one caller cancels during admission", async () => {
    const { capability, context } = fixture();
    const abort = new AbortController();
    const first = capability.subscribe(context, request, observer(), {
      signal: abort.signal,
    });
    const failed = expect(first).rejects.toMatchObject({ code: "cancelled" });
    const other = observer();
    const second = capability.subscribe(context, request, other);
    abort.abort();
    await failed;
    const subscription = await second;
    SyntheticSocket.sockets[0]?.receive(broadcast());
    expect(other.change).toHaveBeenCalledOnce();
    await subscription.dispose();
  });
  it("reconciles after a channel rejoin without duplicating observers", async () => {
    vi.useFakeTimers();
    const { capability, context } = fixture();
    const events = observer();
    await capability.subscribe(context, request, events);
    const socket = SyntheticSocket.sockets[0]!;
    socket.receive({
      topic: broadcast().topic,
      event: "phx_error",
      payload: {},
      ref: null,
      join_ref: null,
    });
    await vi.advanceTimersByTimeAsync(1500);
    expect(events.reconcile).toHaveBeenLastCalledWith("reconnect");
    socket.receive(broadcast());
    expect(events.change).toHaveBeenCalledOnce();
  });
  it("closes old connections and rejects late credentials after a group switch", async () => {
    const credentials = deferredAuth<unknown>();
    const { capability, context, scope } = fixture(() => credentials.promise);
    const events = observer();
    const operation = capability.subscribe(context, request, events);
    const failed = expect(operation).rejects.toMatchObject({
      code: "cancelled",
    });
    scope.clear();
    credentials.resolve({
      userId: sessionUser,
      accessToken: authSession().access_token,
    });
    await failed;
    expect(events.change).not.toHaveBeenCalled();
    expect(
      SyntheticSocket.sockets.every((socket) => socket.readyState === 3),
    ).toBe(true);
    await expect(
      capability.subscribe(context, request, events),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("closes an admitted socket when heartbeat credentials fail instead of reusing the cached token", async () => {
    vi.useFakeTimers();
    const { capability, context, source } = fixture();
    const events = observer();
    await capability.subscribe(context, request, events);
    const socket = SyntheticSocket.sockets[0]!;
    source.mockRejectedValue(new Error("private credential failure"));
    await vi.advanceTimersByTimeAsync(25200);
    expect(events.error).toHaveBeenLastCalledWith({
      code: "unauthenticated",
      parameters: {},
      retryable: false,
    });
    expect(socket.readyState).toBe(3);
    socket.receive(broadcast());
    expect(events.change).not.toHaveBeenCalled();
  });
  it("fails a bounded initial join instead of retrying forever", async () => {
    vi.useFakeTimers();
    SyntheticSocket.respond = false;
    const { capability, context } = fixture();
    const events = observer();
    const operation = capability.subscribe(context, request, events);
    const failed = expect(operation).rejects.toMatchObject({
      code: "retry_later",
    });
    await vi.advanceTimersByTimeAsync(10200);
    await failed;
    expect(events.error).toHaveBeenCalled();
    expect(SyntheticSocket.sockets[0]?.readyState).toBe(3);
  });
  it("rejects wrong personal scope or identity before sending credentials and sanitizes a mismatched credential", async () => {
    const { capability, context, source } = fixture();
    await expect(
      capability.subscribe(
        context,
        { ...request, scope: { ...request.scope, id: sessionBudget } },
        observer(),
      ),
    ).rejects.toMatchObject({ code: "denied" });
    await expect(
      capability.subscribe(
        { ...context, generation: context.generation + 1 },
        request,
        observer(),
      ),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(source).not.toHaveBeenCalled();
    expect(SyntheticSocket.sockets).toHaveLength(0);
    const wrong = fixture(async () => ({
      userId: sessionBudget,
      accessToken: authSession().access_token,
    }));
    await expect(
      wrong.capability.subscribe(wrong.context, request, observer()),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(
      SyntheticSocket.sockets
        .flatMap((socket) => socket.frames)
        .some((frame) => frame.event === "phx_join"),
    ).toBe(false);
  });
});
