/** Test-only composition entry for native Storage, fetch and identity retirement. */
import { createBrowserInstanceMemberResetRedemption } from "../src/browser-instance-member-reset-redemption.js";
import type { HostedAuthState } from "../src/hosted-auth.js";
function create(
  input: Omit<
    Parameters<typeof createBrowserInstanceMemberResetRedemption>[0],
    "auth"
  >,
) {
  let state: HostedAuthState = { status: "signed-out" };
  const listeners = new Set<() => void>();
  const controller = createBrowserInstanceMemberResetRedemption({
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
export type MemberResetRedemptionBrowserFactory = typeof create;
Object.defineProperty(globalThis, "__EB_MEMBER_RESET_REDEMPTION__", {
  value: create,
});
