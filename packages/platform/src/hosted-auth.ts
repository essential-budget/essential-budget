import { AuthClient } from "@supabase/auth-js";
import {
  hostedConnectionSchema,
  passwordSignInSchema,
} from "@essential-budget/core";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import {
  authDestination,
  authFailure,
  authIdentity,
  storedAuthSession,
  type AuthIdentity,
} from "./hosted-auth-policy.js";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";

export interface BrowserStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface BrowserAuthEffects {
  storage: BrowserStorage;
  storageChanges?: (listener: (key: string | null) => void) => () => void;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
}
export type HostedAuthState = Readonly<
  | { status: "checking" | "signed-out" }
  | { status: "authenticated"; identity: AuthIdentity }
  | { status: "error"; error: PlatformError }
>;

/** One selected project owns one SDK instance, its storage and background work. */
export function createHostedAuth(input: unknown, effects: BrowserAuthEffects) {
  const parsed = hostedConnectionSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  const config = parsed.data;
  const origin = hostedFileOrigin(config.projectReference);
  const storageKey = `essential-budget:auth:${config.projectReference}`;
  const lifetime = new AbortController();
  const events = new EventTarget();
  let state: HostedAuthState = Object.freeze({ status: "checking" });
  let closed = false;
  let signingOut = false;
  let signOutSession: string | null = null;
  let busy = false;
  let storageFailure: PlatformError | null = null;
  const listeners = new Set<() => void>();
  const storage = {
    getItem(key: string) {
      if (closed) return null;
      if (signingOut) return key === storageKey ? signOutSession : null;
      try {
        const value = effects.storage.getItem(key);
        return key === storageKey
          ? storedAuthSession(value, config.projectReference)
          : value;
      } catch (error) {
        const parsed = platformErrorSchema.safeParse(error);
        storageFailure = parsed.success
          ? parsed.data
          : platformError("retry_later");
        return null;
      }
    },
    setItem(key: string, value: string) {
      if (!closed && !signingOut) {
        effects.storage.setItem(key, value);
        if (key === storageKey) storageFailure = null;
      }
    },
    removeItem(key: string) {
      if (signingOut) {
        signOutSession = null;
        return;
      }
      if (!closed) effects.storage.removeItem(key);
    },
  };
  const client = new AuthClient({
    url: origin + "/auth/v1",
    headers: { apikey: config.publishableKey },
    storageKey,
    storage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: "pkce",
    debug: false,
    fetch: async (input, init) => {
      const url = authDestination(String(input), origin, init?.method ?? "GET");
      const controller = new AbortController();
      const abort = () => controller.abort();
      lifetime.signal.addEventListener("abort", abort, { once: true });
      if (lifetime.signal.aborted) abort();
      const timer = setTimeout(abort, 10_000);
      let response: Response | undefined;
      try {
        if (controller.signal.aborted) throw platformError("cancelled");
        const receivedResponse = await interruptible<Response>(
          effects
            .fetch(url, {
              ...init,
              signal: controller.signal,
              redirect: "error",
              credentials: "omit",
              cache: "no-store",
            })
            .then((received) => {
              if (controller.signal.aborted)
                void received.body?.cancel().catch(() => {});
              return received;
            }),
          controller.signal,
        );
        response = receivedResponse;
        if (
          response.redirected ||
          response.url !== url ||
          (response.status >= 300 && response.status < 400)
        )
          throw platformError("capability_unavailable");
        const body = await boundedBody(response, 256 * 1024, controller.signal);
        return new Response(response.status === 204 ? null : body, {
          status: response.status,
          headers: response.headers,
        });
      } finally {
        clearTimeout(timer);
        lifetime.signal.removeEventListener("abort", abort);
        if (response?.body && !response.body.locked)
          void response.body.cancel().catch(() => {});
      }
    },
  });
  function publish(next: HostedAuthState) {
    if (closed) return;
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  function receive(session: unknown) {
    if (closed || signingOut) return;
    clearTimeout(initializationTimer);
    if (storageFailure) {
      publish({ status: "error", error: storageFailure });
      return;
    }
    try {
      const identity = authIdentity(session, config.projectReference);
      publish(
        identity
          ? { status: "authenticated", identity }
          : { status: "signed-out" },
      );
    } catch {
      publish({ status: "error", error: platformError("unauthenticated") });
    }
  }
  const {
    data: { subscription },
  } = client.onAuthStateChange((_event, session) => receive(session));
  const initializationTimer = setTimeout(() => {
    publish({ status: "error", error: platformError("retry_later") });
    dispose();
  }, 15_000);
  void client
    .initialize()
    .then(({ error }) => {
      if (error && !closed) {
        clearTimeout(initializationTimer);
        publish({ status: "error", error: authFailure(error) });
      }
    })
    .catch(() => {
      clearTimeout(initializationTimer);
      publish({ status: "error", error: platformError("retry_later") });
    });
  function active() {
    if (closed || signingOut) throw platformError("cancelled");
  }
  function dispose() {
    if (closed) return;
    closed = true;
    clearTimeout(initializationTimer);
    lifetime.abort();
    subscription.unsubscribe();
    void client.dispose();
    signOutSession = null;
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    async signIn(input: unknown): Promise<void> {
      active();
      const parsed = passwordSignInSchema.safeParse(input);
      if (!parsed.success) throw platformError("invalid_input");
      if (busy) throw platformError("retry_later");
      busy = true;
      try {
        const { data, error } = await client.signInWithPassword(parsed.data);
        active();
        if (error) throw authFailure(error);
        receive(data.session);
        if (state.status === "error") throw state.error;
      } catch (error) {
        active();
        const parsed = platformErrorSchema.safeParse(error);
        throw parsed.success ? parsed.data : platformError("retry_later");
      } finally {
        busy = false;
      }
    },
    async credentials(signal: AbortSignal): Promise<unknown> {
      active();
      if (signal.aborted) throw platformError("cancelled");
      const { data, error } = await interruptible(client.getSession(), signal);
      active();
      if (error) throw authFailure(error);
      const identity = authIdentity(data.session, config.projectReference);
      if (!identity || !data.session) throw platformError("unauthenticated");
      return {
        userId: identity.userId,
        accessToken: data.session.access_token,
      };
    },
    async signOut(): Promise<void> {
      active();
      // Keep only the SDK's private read view while deleting persistent credentials
      // immediately. Late refresh/sign-in results cannot re-create a signed-out session.
      signOutSession = storageFailure
        ? null
        : storedAuthSession(
            effects.storage.getItem(storageKey),
            config.projectReference,
          );
      signingOut = true;
      try {
        effects.storage.removeItem(storageKey);
        effects.storage.removeItem(storageKey + "-code-verifier");
        effects.storage.removeItem(storageKey + "-user");
        publish({ status: "signed-out" });
        const { error } = await client.signOut({ scope: "local" });
        if (error) throw authFailure(error);
      } finally {
        dispose();
      }
    },
    dispose,
  };
}
export type HostedAuth = ReturnType<typeof createHostedAuth>;
