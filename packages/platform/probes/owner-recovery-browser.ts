/** Test-only entry for native owner recovery composition and Auth retirement. */
import { createBrowserInstanceOwnerRecovery } from "../src/browser-instance-owner-recovery.js";
import { createBrowserSession } from "../src/browser-session.js";
import type { HostedAuthState } from "../src/hosted-auth.js";
function create(
  input: Omit<Parameters<typeof createBrowserInstanceOwnerRecovery>[0], "auth">,
) {
  let state: HostedAuthState = { status: "signed-out" };
  const listeners = new Set<() => void>();
  const controller = createBrowserInstanceOwnerRecovery({
    ...input,
    auth: {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  });
  return Object.freeze({
    current: controller.current,
    dispose: controller.dispose,
    change(next: HostedAuthState) {
      state = next;
      for (const listener of listeners) listener();
    },
  });
}
export type OwnerRecoveryBrowserFactory = typeof create;
export type OwnerRecoverySessionFactory = typeof createBrowserSession;
Object.defineProperties(globalThis, {
  __EB_OWNER_RECOVERY__: { value: create },
  __EB_OWNER_SESSION__: { value: createBrowserSession },
});
