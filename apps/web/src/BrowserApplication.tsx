import type { BrowserArchiveMaintenance } from "@essential-budget/platform/browser-archive-maintenance";
import type { PwaSession } from "./pwa-session.js";
import { useEffect, useMemo, useState } from "react";
import {
  createPreferenceStore,
  bootstrapPreferences,
  hostedPreferenceScope,
  type BrowserConnections,
  type BrowserSession,
  type BrowserStorage,
  type BrowserGroupLinks,
  type InvitationClipboard,
} from "@essential-budget/platform";
import {
  BrowserSessionProvider,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { App } from "./App.js";
import { createLocaleSession, type LocaleSession } from "./localization.js";

export function BrowserApplication({
  controller,
  connections,
  storage,
  guestSession,
  groupLinks,
  pwa,
  maintenance,
  invitationDelivery,
}: {
  controller: BrowserSession;
  connections: BrowserConnections;
  storage: BrowserStorage;
  guestSession: LocaleSession;
  groupLinks: BrowserGroupLinks;
  pwa?: PwaSession | undefined;
  maintenance?: BrowserArchiveMaintenance | undefined;
  invitationDelivery?:
    | { appOrigin: string; clipboard?: InvitationClipboard | undefined }
    | undefined;
}) {
  const snapshot = useBrowserSnapshot(controller);
  const ready = snapshot.status === "ready" ? snapshot : null;
  const key = ready
    ? `${ready.context.connectionId}:${ready.context.generation}:${ready.context.instanceId}:${ready.context.userId}`
    : "guest";
  const preferenceScope = ready
    ? hostedPreferenceScope(ready.connection.projectReference, ready.context)
    : null;
  const seed = ready ? bootstrapPreferences(ready.bootstrap) : null;
  const instance = preferenceScope?.instance;
  const user = preferenceScope?.user;
  const language = seed?.language;
  const formatLocale = seed?.formatLocale;
  const theme = seed?.theme;
  const localeKey = JSON.stringify([
    key,
    instance,
    user,
    language,
    formatLocale,
    theme,
  ]);
  const timeZone = ready?.bootstrap.timezone ?? guestSession.timeZone;
  const guestTimeZone = guestSession.timeZone;
  const [scoped, setScoped] = useState<{
    key: string;
    session: LocaleSession;
  } | null>(null);
  useEffect(() => {
    if (!instance || !user || !language || !formatLocale || !theme) {
      setScoped(null);
      return;
    }
    let current = true;
    let loaded: LocaleSession | undefined;
    const store = createPreferenceStore(storage, { instance, user });
    void createLocaleSession({
      store: {
        read: () => store.read() ?? { language, formatLocale, theme },
        write: store.write,
      },
      browserLanguage: navigator.language,
      defaultPreferences: { language, formatLocale, theme },
      // The immutable view below supplies current account timezone independently
      // of the scoped translation/preference lifetime.
      timeZone: guestTimeZone,
      development: import.meta.env.DEV,
      reportMissing: (namespace, key) =>
        console.warn("Missing translation", namespace, key),
    }).then((session) => {
      loaded = session;
      if (current) setScoped({ key: localeKey, session });
      else session.dispose();
    });
    return () => {
      current = false;
      loaded?.dispose();
    };
  }, [
    localeKey,
    instance,
    user,
    language,
    formatLocale,
    theme,
    storage,
    guestTimeZone,
  ]);
  const session = useMemo(
    () =>
      scoped?.key === localeKey
        ? Object.freeze({ ...scoped.session, timeZone })
        : guestSession,
    [scoped, localeKey, timeZone, guestSession],
  );
  return (
    <BrowserSessionProvider
      controller={controller}
      connections={connections}
      groupLinks={groupLinks}
      invitationDelivery={invitationDelivery}
      localeReady={
        ready
          ? scoped?.key === localeKey
          : snapshot.status !== "checking-auth" &&
            snapshot.status !== "unknown" &&
            snapshot.status !== "checking"
      }
    >
      <App
        key={key}
        runtime="web"
        pwa={pwa}
        maintenance={maintenance}
        session={session}
      />
    </BrowserSessionProvider>
  );
}
