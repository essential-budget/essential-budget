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
