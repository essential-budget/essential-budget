import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setupIonicReact } from "@ionic/react";
import { runtimeSchema } from "@essential-budget/platform";
import { App } from "./App.js";
import "@ionic/react/css/core.css";
import "@ionic/react/css/normalize.css";
import "./styles.scss";

setupIonicReact();
const runtime = runtimeSchema.parse(import.meta.env.VITE_APP_RUNTIME);
const container = document.getElementById("root");
if (!container) throw new Error("Application mount is missing");
document.documentElement.dataset.version = import.meta.env.VITE_APP_VERSION;
createRoot(container).render(
  <StrictMode>
    <App runtime={runtime} />
  </StrictMode>,
);
