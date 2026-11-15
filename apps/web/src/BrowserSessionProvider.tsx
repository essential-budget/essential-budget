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
  InvitationClipboard,
} from "@essential-budget/platform";

const context = createContext<{
  controller: BrowserSession;
  connections: BrowserConnections;
  groupLinks: BrowserGroupLinks;
  localeReady: boolean;
  invitationDelivery?:
    | { appOrigin: string; clipboard?: InvitationClipboard | undefined }
    | undefined;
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
  invitationDelivery?:
    | { appOrigin: string; clipboard?: InvitationClipboard | undefined }
    | undefined;
}) {
  return <context.Provider value={value}>{children}</context.Provider>;
}
export function useBrowserSession() {
  return useContext(context);
}
export function useBrowserSnapshot(controller: BrowserSession) {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}
