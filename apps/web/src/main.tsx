import { createBudgetExportWorker } from "./budget-export-worker.js";
import { createReportExportWorker } from "./report-export-worker.js";
import { createBrowserArchiveMaintenance } from "@essential-budget/platform/browser-archive-maintenance";
import { createArchiveMaintenanceWorker } from "./archive-maintenance-worker.js";
import { createPersonalExportWorker } from "./personal-export-worker.js";
import { createPortableRecoveryWorker } from "./portable-recovery-worker.js";
import { createPwaSession } from "./pwa-session.js";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setupIonicReact } from "@ionic/react";
import {
  createPreferenceStore,
  createBrowserSession,
  createBrowserArchiveDelivery,
  createBrowserConnections,
  captureBrowserGroupLinks,
  createBrowserGroupLinks,
  previewLocale,
  runtimeSchema,
} from "@essential-budget/platform";
import { createRecoveryWorker } from "./recovery-worker.js";
import { BrowserApplication } from "./BrowserApplication.js";
import { App } from "./App.js";
import { createLocaleSession } from "./localization.js";
import "@ionic/react/css/core.css";
import "@ionic/react/css/normalize.css";
import "@ionic/react/css/structure.css";
import "@ionic/react/css/typography.css";
import "@ionic/react/css/padding.css";
import "@ionic/react/css/float-elements.css";
import "@ionic/react/css/text-alignment.css";
import "@ionic/react/css/text-transformation.css";
import "@ionic/react/css/flex-utils.css";
import "@ionic/react/css/display.css";
import "@ionic/react/css/palettes/dark.class.css";
import "./theme/global.scss";
import "./styles.scss";

setupIonicReact({
  mode: "md",
  animated: !matchMedia("(prefers-reduced-motion: reduce)").matches,
});
const runtime = runtimeSchema.parse(import.meta.env.VITE_APP_RUNTIME);
const groupLinks =
  runtime === "web"
    ? captureBrowserGroupLinks({ location, history })
    : createBrowserGroupLinks();
// A link opened on the current document must pass through the same early capture
// and confirmation flow as a new page, before restoring a remembered account.
const openIncomingGroupLink = () => {
  if (
    runtime === "web" &&
    (location.hash.startsWith("#join=") ||
      location.hash.startsWith("#connect="))
  )
    location.reload();
};
window.addEventListener("hashchange", openIncomingGroupLink);
const container = document.getElementById("root");
if (!container) throw new Error("Application mount is missing");
document.documentElement.dataset.version = import.meta.env.VITE_APP_VERSION;
const preview = previewLocale(
  new URLSearchParams(location.search).get("localePreview"),
  import.meta.env.DEV,
);
const session = await createLocaleSession({
  store: createPreferenceStore(
    {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
    },
    { instance: `${runtime}:${location.origin}`, user: "guest" },
  ),
  browserLanguage: navigator.language,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  development: import.meta.env.DEV,
  ...(preview ? { preview } : {}),
  reportMissing: (namespace, key) => {
    console.warn("Missing translation", namespace, key);
  },
});
const storage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
  removeItem: (key: string) => localStorage.removeItem(key),
};
const browser =
  runtime === "web"
    ? createBrowserSession({
        mutationStorage: localStorage,
        createRecoveryWorker,
        createPersonalExportWorker,
        createBudgetExportWorker,
        createReportExportWorker,
        createPortableRecoveryWorker,
        ...("serviceWorker" in navigator
          ? {
              archiveDelivery: createBrowserArchiveDelivery({
                base: new URL(import.meta.env.BASE_URL, location.origin).href,
                workers: navigator.serviceWorker,
                createChannel: () => new MessageChannel(),
              }),
            }
          : {}),
        realtime: {
          transport: WebSocket,
          foreground: (listener) => {
            const visible = () => {
              if (document.visibilityState === "visible") listener();
            };
            document.addEventListener("visibilitychange", visible);
            window.addEventListener("online", visible);
            window.addEventListener("pageshow", visible);
            return () => {
              document.removeEventListener("visibilitychange", visible);
              window.removeEventListener("online", visible);
              window.removeEventListener("pageshow", visible);
            };
          },
        },
        storage,
        fetch: (url, init) => fetch(url, init),
        storageChanges: (listener) => {
          const changed = (event: StorageEvent) => {
            if (event.storageArea === localStorage) listener(event.key);
          };
          window.addEventListener("storage", changed);
          return () => window.removeEventListener("storage", changed);
        },
      })
    : null;
const pwa =
  runtime === "web" && import.meta.env.PROD
    ? createPwaSession({
        workers:
          "serviceWorker" in navigator ? navigator.serviceWorker : undefined,
        base: new URL(import.meta.env.BASE_URL, location.origin),
        reload: () => location.reload(),
      })
    : undefined;
const maintenance =
  runtime === "web"
    ? createBrowserArchiveMaintenance({
        createWorker: createArchiveMaintenanceWorker,
        createId: () => crypto.randomUUID(),
      })
    : undefined;
const pauseMaintenance = () => {
  groupLinks.clear();
  maintenance?.cancel();
  // Page navigation does not unmount React; cancel owned reads before unloading.
  browser?.disconnect();
};
const resumeMaintenance = (event: PageTransitionEvent) => {
  if (event.persisted) {
    restoreRememberedConnection();
    void maintenance?.start();
  }
};
window.addEventListener("beforeunload", pauseMaintenance);
window.addEventListener("pagehide", pauseMaintenance);
window.addEventListener("pageshow", resumeMaintenance);
void maintenance?.start();
const connections = createBrowserConnections(storage);
function restoreRememberedConnection() {
  if (!browser) return;
  try {
    const remembered = connections.read();
    const selected = remembered.connections.find(
      (entry) => entry.id === remembered.selectedId,
    );
    if (selected) browser.select(selected);
  } catch {
    // The group screen exposes corrupt or inaccessible browser storage.
  }
}
if (browser && groupLinks.getSnapshot().incoming === null)
  restoreRememberedConnection();
createRoot(container).render(
  <StrictMode>
    {browser ? (
      <BrowserApplication
        controller={browser}
        connections={connections}
        storage={storage}
        guestSession={session}
        groupLinks={groupLinks}
        invitationDelivery={{
          appOrigin: window.location.origin,
          clipboard: navigator.clipboard,
        }}
        pwa={pwa}
        maintenance={maintenance}
      />
    ) : (
      <App runtime={runtime} session={session} />
    )}
  </StrictMode>,
);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    groupLinks.dispose();
    window.removeEventListener("hashchange", openIncomingGroupLink);
    window.removeEventListener("beforeunload", pauseMaintenance);
    window.removeEventListener("pagehide", pauseMaintenance);
    window.removeEventListener("pageshow", resumeMaintenance);
    maintenance?.dispose();
    pwa?.dispose();
    browser?.dispose();
    session.dispose();
  });
