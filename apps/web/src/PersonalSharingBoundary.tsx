import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type {
  BrowserSession,
  PersonalSharingSession,
} from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { SessionHome } from "./SessionHome.js";

function BrowserSharing({
  controller,
  children,
}: {
  controller: BrowserSession;
  children: (owner: PersonalSharingSession) => ReactNode;
}) {
  const state = useBrowserSnapshot(controller);
  const { t } = useTranslation();
  if (state.status !== "ready") return <SessionHome controller={controller} />;
  const ready = controller.ready();
  const context = ready.context;
  return ready.personalSharing ? (
    <div
      key={`${context.connectionId}:${context.generation}:${context.instanceId}:${context.userId}`}
    >
      {children(ready.personalSharing)}
    </div>
  ) : (
    <p role="status">{t("sharingUnavailable")}</p>
  );
}

/** The browser owns recovery; routes retire only their forms and local results. */
export function PersonalSharingBoundary({
  children,
}: {
  children: (owner: PersonalSharingSession) => ReactNode;
}) {
  const browser = useBrowserSession();
  const { t } = useTranslation();
  return browser ? (
    <BrowserSharing controller={browser.controller}>{children}</BrowserSharing>
  ) : (
    <p role="status">{t("sharingUnavailable")}</p>
  );
}
