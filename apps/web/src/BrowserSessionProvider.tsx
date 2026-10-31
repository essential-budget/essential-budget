import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  BrowserConnections,
  BrowserSession,
} from "@essential-budget/platform";

const context = createContext<{
  controller: BrowserSession;
  connections: BrowserConnections;
  incomingLink: string | null;
} | null>(null);
export function BrowserSessionProvider({
  children,
  ...value
}: {
  children: ReactNode;
  controller: BrowserSession;
  connections: BrowserConnections;
  incomingLink: string | null;
}) {
  return <context.Provider value={value}>{children}</context.Provider>;
}
export function useBrowserSession() {
  return useContext(context);
}
export function useBrowserSnapshot(controller: BrowserSession) {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}
