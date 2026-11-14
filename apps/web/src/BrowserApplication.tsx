import type { BrowserArchiveMaintenance } from "@essential-budget/platform/browser-archive-maintenance";
import type { PwaSession } from "./pwa-session.js";
import { useEffect, useState } from "react";
import {
  createPreferenceStore,
  bootstrapPreferences,
  hostedPreferenceScope,
  type BrowserConnections,
  type BrowserSession,
  type BrowserStorage,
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
  incomingLink,
  pwa,
  maintenance,
}: {
  controller: BrowserSession;
  connections: BrowserConnections;
  storage: BrowserStorage;
  guestSession: LocaleSession;
  incomingLink: string | null;
  pwa?: PwaSession | undefined;
  maintenance?: BrowserArchiveMaintenance | undefined;
}) {
  const snapshot = useBrowserSnapshot(controller);
  const ready = snapshot.status === "ready" ? snapshot : null;
  const key = ready
    ? `${ready.context.connectionId}:${ready.context.generation}:${ready.context.instanceId}:${ready.context.userId}`
    : "guest";
  const [scoped, setScoped] = useState<{
    key: string;
    session: LocaleSession;
  } | null>(null);
  useEffect(() => {
    if (!ready) {
      setScoped(null);
      return;
    }
    let current = true;
    let loaded: LocaleSession | undefined;
    const store = createPreferenceStore(
      storage,
      hostedPreferenceScope(ready.connection.projectReference, ready.context),
    );
    void createLocaleSession({
      store: {
        read: () => store.read() ?? bootstrapPreferences(ready.bootstrap),
        write: store.write,
      },
      browserLanguage: navigator.language,
      timeZone: ready.bootstrap.timezone,
      development: import.meta.env.DEV,
      reportMissing: (namespace, key) =>
        console.warn("Missing translation", namespace, key),
    }).then((session) => {
      loaded = session;
      if (current) setScoped({ key, session });
      else session.dispose();
    });
    return () => {
      current = false;
      loaded?.dispose();
    };
  }, [key, ready, storage]);
  return (
    <BrowserSessionProvider
      controller={controller}
      connections={connections}
      incomingLink={incomingLink}
      localeReady={
        ready
          ? scoped?.key === key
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
        session={scoped?.key === key ? scoped.session : guestSession}
      />
    </BrowserSessionProvider>
  );
}
