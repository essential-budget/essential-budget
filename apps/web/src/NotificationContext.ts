import { createContext, useContext, useSyncExternalStore } from "react";
import type {
  BudgetCollection,
  PersonalNotificationsSession,
  PersonalSharingSession,
} from "@essential-budget/platform";
import type { PwaSession } from "./pwa-session.js";

export interface NotificationCenterValue {
  owner: PersonalNotificationsSession;
  invitations: PersonalSharingSession["invitations"] | null;
  budgets: BudgetCollection;
  selectedId: string | null;
  select(id: string | null): void;
  open(): void;
  close(): void;
  navigate(path: string): void;
}
export const NotificationContext =
  createContext<NotificationCenterValue | null>(null);
export const NotificationPwaContext = createContext<PwaSession | undefined>(
  undefined,
);
export const useNotificationCenter = () => useContext(NotificationContext);
const absent = Object.freeze({
  phase: "unsupported" as const,
  update: false,
  dismissed: false,
  applying: false,
});
const readAbsent = () => absent;
const subscribeAbsent = () => () => {};
export function useNotificationUpdate() {
  const session = useContext(NotificationPwaContext);
  const state = useSyncExternalStore(
    session?.subscribe ?? subscribeAbsent,
    session?.read ?? readAbsent,
  );
  return { state, apply: () => session?.apply() };
}
