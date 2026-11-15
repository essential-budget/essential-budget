import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  BrowserConnections,
  BrowserSession,
  BrowserGroupLinks,
} from "@essential-budget/platform";

const context = createContext<{
  controller: BrowserSession;
  connections: BrowserConnections;
  groupLinks: BrowserGroupLinks;
  localeReady: boolean;
} | null>(null);
export function BrowserSessionProvider({
  children,
  ...value
}: {
  children: ReactNode;
  controller: BrowserSession;
  connections: BrowserConnections;
  groupLinks: BrowserGroupLinks;
  localeReady: boolean;
}) {
  return <context.Provider value={value}>{children}</context.Provider>;
}
export function useBrowserSession() {
  return useContext(context);
}
export function useBrowserSnapshot(controller: BrowserSession) {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}
