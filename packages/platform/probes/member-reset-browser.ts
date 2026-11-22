/** Test-only browser entry; absent from the application and production exports. */
import { createBrowserSession } from "../src/browser-session.js";

declare const window: {
  addEventListener(
    type: "storage",
    listener: (event: {
      key: string | null;
      storageArea: Storage | null;
    }) => void,
  ): void;
  removeEventListener(
    type: "storage",
    listener: (event: {
      key: string | null;
      storageArea: Storage | null;
    }) => void,
  ): void;
};

const controller = createBrowserSession({
  storage: globalThis.localStorage,
  mutationStorage: globalThis.localStorage,
  fetch: (url, init) => fetch(url, init),
  storageChanges(listener) {
    const changed = (event: {
      key: string | null;
      storageArea: Storage | null;
    }) => {
      if (event.storageArea === globalThis.localStorage) listener(event.key);
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  },
});
export type MemberResetBrowserProbe = typeof controller;
Object.defineProperty(globalThis, "__EB_MEMBER_RESET_BROWSER__", {
  value: controller,
});
