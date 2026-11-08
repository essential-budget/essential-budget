import {
  RealtimeClient,
  type RealtimeChannel,
  type WebSocketLikeConstructor,
  type WebSocketLike,
} from "@supabase/realtime-js";
import {
  privateChangeTopic,
  sameSession,
  type SessionContext,
  type SubscriptionRequest,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { DomainError } from "@essential-budget/core/primitives";
import type { AdapterScope } from "./adapter-scope.js";
import type { SubscriptionCapability } from "./capability-contracts.js";
import { hostedDataConfiguration } from "./hosted-data-policy.js";
import { hostedUserCredential } from "./hosted-user.js";
import { interruptible } from "./async-request.js";
import {
  realtimeEndpoint,
  realtimeSubscription,
  realtimeWireMessage,
  realtimeReconciliation,
  realtimeChangePayload,
  validateRealtimeSocketUrl,
} from "./realtime-policy.js";

type Observer = Parameters<SubscriptionCapability["subscribe"]>[2];
type Listener = { observer: Observer; stop(): void; active: boolean };
type Entry = {
  channel: RealtimeChannel;
  client: RealtimeClient;
  listeners: Set<Listener>;
  ready: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
  joined: boolean;
  closed: boolean;
  failures: number;
  failure?: PlatformError;
  timer: ReturnType<typeof setTimeout>;
  cleanup?: Promise<void>;
};

/** The SDK can retain page-restoration callbacks after disconnect. A retired
 * session supplies a closed transport, so those callbacks cannot open a native
 * socket, dispatch credentials or throw outside subscription admission. */
class RetiredSocket extends EventTarget implements WebSocketLike {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly readyState = 3;
  readonly protocol = "";
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  constructor(readonly url: string) {
    super();
  }
  close() {}
  send() {}
}

/** A session owns one SDK connection and shared private channels. No publish API escapes. */
export function createHostedSubscriptions(input: {
  configuration: unknown;
  context: SessionContext;
  scope: AdapterScope;
  effects: {
    transport: WebSocketLikeConstructor;
    credentials(signal: AbortSignal): Promise<unknown>;
  };
}): SubscriptionCapability & { dispose(): void } {
  const config = hostedDataConfiguration(input.configuration);
  if (config.userId !== input.context.userId)
    throw platformError("unauthenticated");
  const lifetime = input.scope.captureSession(input.context).signal;
  const entries = new Map<string, Entry>();
  let client: RealtimeClient | undefined;
  let closed = false;
  function active() {
    if (closed) throw platformError("cancelled");
    input.scope.captureSession(input.context);
  }
  function notify(entry: Entry, callback: (observer: Observer) => void) {
    for (const listener of [...entry.listeners])
      if (listener.active) {
        try {
          callback(listener.observer);
        } catch {
          /* One observer cannot block other consumers. */
        }
      }
  }
  function closeEntry(
    key: string,
    entry: Entry,
    failure = platformError("cancelled"),
  ): Promise<void> {
    if (entry.cleanup) return entry.cleanup;
    entry.closed = true;
    entry.failure = failure;
    clearTimeout(entry.timer);
    entry.reject(failure);
    for (const listener of entry.listeners) {
      listener.active = false;
      listener.stop();
    }
    entry.listeners.clear();
    entry.cleanup = entry.channel
      .unsubscribe(100)
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        entry.channel.teardown();
        if (entries.get(key) === entry) entries.delete(key);
      });
    if (
      [...entries.values()].every((value) => value.closed) &&
      client === entry.client
    ) {
      client = undefined;
      void entry.client.disconnect().catch(() => {});
    }
    return entry.cleanup;
  }
  function closeAll(owner: RealtimeClient, failure: PlatformError) {
    for (const [key, entry] of [...entries]) {
      if (entry.client !== owner) continue;
      notify(entry, (observer) => observer.error(failure));
      void closeEntry(key, entry, failure);
    }
  }
  function connect(): RealtimeClient {
    active();
    if (client) return client;
    const NativeSocket = input.effects.transport;
    class ScopedSocket extends NativeSocket {
      constructor(address: string | URL, protocols?: string | string[]) {
        const url = validateRealtimeSocketUrl(String(address), config);
        if (closed || lifetime.aborted || client !== created)
          return new RetiredSocket(url);
        active();
        super(url, protocols);
      }
    }
    const created = new RealtimeClient(realtimeEndpoint(config), {
      params: { apikey: config.publishableKey },
      vsn: "1.0.0",
      transport: ScopedSocket,
      timeout: 10000,
      heartbeatIntervalMs: 25000,
      disconnectOnEmptyChannelsAfterMs: 0,
      logger: () => {},
      fetch: async () => {
        throw platformError("capability_unavailable");
      },
      decode: (raw, callback) => {
        const frame = realtimeWireMessage(raw);
        if (frame) callback({ ...frame, join_ref: frame.join_ref ?? null });
        else
          for (const entry of entries.values())
            if (!entry.closed && entry.client === created)
              notify(entry, (observer) =>
                observer.reconcile("unknown-protocol"),
              );
      },
      accessToken: async () => {
        const controller = new AbortController();
        const abort = () => controller.abort();
        lifetime.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(abort, 10000);
        try {
          active();
          if (client !== created) throw platformError("cancelled");
          const raw = await interruptible(
            input.effects.credentials(controller.signal),
            controller.signal,
          );
          active();
          if (client !== created) throw platformError("cancelled");
          return hostedUserCredential(
            raw,
            config.userId,
            config.projectReference,
          );
        } catch (error) {
          const parsed = platformErrorSchema.safeParse(error);
          const failure = parsed.success
            ? parsed.data
            : platformError("unauthenticated");
          closeAll(created, failure);
          throw failure;
        } finally {
          clearTimeout(timer);
          lifetime.removeEventListener("abort", abort);
          controller.abort();
        }
      },
    });
    client = created;
    return created;
  }
  function dispose() {
    if (closed) return;
    closed = true;
    lifetime.removeEventListener("abort", dispose);
    for (const [key, entry] of [...entries]) void closeEntry(key, entry);
    const previous = client;
    client = undefined;
    void previous?.disconnect().catch(() => {});
  }
  lifetime.addEventListener("abort", dispose, { once: true });
  if (lifetime.aborted) dispose();
  return {
    async subscribe(context, raw, observer, options = {}) {
      active();
      if (!sameSession(context, input.context))
        throw platformError("cancelled");
      if (options.signal?.aborted) throw platformError("cancelled");
      let request: SubscriptionRequest;
      try {
        request = realtimeSubscription(context, raw);
      } catch (error) {
        throw platformError(
          error instanceof DomainError ? error.code : "invalid_input",
        );
      }
      const key = privateChangeTopic(request.scope);
      let entry = entries.get(key);
      if (entry?.closed) throw platformError("retry_later");
      let fresh = false;
      if (!entry) {
        if (entries.size >= 32) throw platformError("retry_later");
        const current = connect();
        const channel = current.channel(key, {
          config: {
            private: true,
            broadcast: { ack: false, self: false },
            presence: { enabled: false },
          },
        });
        let resolve!: () => void;
        let reject!: (error: unknown) => void;
        const ready = new Promise<void>((yes, no) => {
          resolve = yes;
          reject = no;
        });
        void ready.catch(() => {});
        const next: Entry = {
          channel,
          client: current,
          listeners: new Set(),
          ready,
          resolve,
          reject,
          joined: false,
          closed: false,
          failures: 0,
          timer: setTimeout(() => {
            const failure = platformError("retry_later");
            notify(next, (listener) => listener.error(failure));
            void closeEntry(key, next, failure);
          }, 10000),
        };
        entries.set(key, next);
        entry = next;
        fresh = true;
      }
      const selected = entry;
      const detach = () => {
        listener.active = false;
        listener.stop();
        selected.listeners.delete(listener);
        return selected.listeners.size === 0
          ? closeEntry(key, selected)
          : Promise.resolve();
      };
      const abort = () => {
        void detach();
      };
      const listener: Listener = {
        observer,
        active: true,
        stop: () => options.signal?.removeEventListener("abort", abort),
      };
      selected.listeners.add(listener);
      options.signal?.addEventListener("abort", abort, { once: true });
      try {
        if (fresh) {
          await selected.client.setAuth();
          active();
          if (selected.closed)
            throw selected.failure ?? platformError("cancelled");
          selected.channel
            .on(
              "broadcast",
              { event: "change" },
              (message: { payload?: unknown }) => {
                if (selected.closed || closed) return;
                const envelope = realtimeChangePayload(message.payload);
                if (!envelope) {
                  notify(selected, (listener) =>
                    listener.reconcile("unknown-protocol"),
                  );
                  return;
                }
                if (privateChangeTopic(envelope.scope) !== key) return;
                notify(selected, (listener) => listener.change(envelope));
              },
            )
            .on(
              "broadcast",
              { event: "reconcile" },
              (message: { payload?: unknown }) => {
                if (selected.closed || closed) return;
                const reason = realtimeReconciliation(
                  message.payload,
                  request.scope,
                );
                if (reason)
                  notify(selected, (listener) => listener.reconcile(reason));
              },
            )
            .subscribe((status) => {
              if (selected.closed || closed) return;
              if (status === "SUBSCRIBED") {
                const reconnect = selected.joined;
                selected.joined = true;
                selected.failures = 0;
                clearTimeout(selected.timer);
                selected.resolve();
                if (reconnect)
                  notify(selected, (listener) =>
                    listener.reconcile("reconnect"),
                  );
              } else {
                const failure = platformError("retry_later");
                selected.failures += 1;
                notify(selected, (listener) => listener.error(failure));
                if (!selected.joined || selected.failures >= 3)
                  void closeEntry(key, selected, failure);
              }
            });
        }
        await (options.signal
          ? interruptible(selected.ready, options.signal)
          : selected.ready);
        active();
        if (!listener.active || selected.closed)
          throw platformError("cancelled");
        try {
          observer.reconcile("initial");
        } catch {
          /* Observer exceptions do not change admission. */
        }
        return { dispose: detach };
      } catch (error) {
        await detach();
        const parsed = platformErrorSchema.safeParse(error);
        throw parsed.success
          ? parsed.data
          : platformError(
              options.signal?.aborted ? "cancelled" : "retry_later",
            );
      }
    },
    dispose,
  };
}
