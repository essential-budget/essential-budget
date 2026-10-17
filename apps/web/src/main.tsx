import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setupIonicReact } from "@ionic/react";
import {
  createPreferenceStore,
  previewLocale,
  runtimeSchema,
} from "@essential-budget/platform";
import { App } from "./App.js";
import { createLocaleSession } from "./localization.js";
import "@ionic/react/css/core.css";
import "@ionic/react/css/normalize.css";
import "./styles.scss";

setupIonicReact({
  animated: !matchMedia("(prefers-reduced-motion: reduce)").matches,
});
const runtime = runtimeSchema.parse(import.meta.env.VITE_APP_RUNTIME);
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
createRoot(container).render(
  <StrictMode>
    <App runtime={runtime} session={session} />
  </StrictMode>,
);
if (import.meta.hot) import.meta.hot.dispose(() => session.dispose());
