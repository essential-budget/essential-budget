import { useState } from "react";
import { createRoot } from "react-dom/client";
import { IonApp, IonToast, setupIonicReact } from "@ionic/react";
import { StandardModalLayout } from "../src/StandardModalLayout.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { platformErrorSchema } from "@essential-budget/platform";
import "@ionic/react/css/core.css";
import "../src/styles.scss";

setupIonicReact({ animated: false });
function Harness() {
  const [open, setOpen] = useState(false);
  const [second, setSecond] = useState(false);
  const [mounted, setMounted] = useState(true);
  const [mode, setMode] = useState("failure");
  const [calls, setCalls] = useState(0);
  const [aborts, setAborts] = useState(0);
  const [notice, setNotice] = useState(false);
  return (
    <IonApp>
      <main className="app-shell" id="ion-view-container-root">
        <label>
          Behavior
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value)}
          >
            <option value="failure">Failure</option>
            <option value="conflict">Conflict</option>
            <option value="uncertain">Uncertain</option>
            <option value="forged">Forged</option>
            <option value="timeout">Timeout</option>
            <option value="unmount">Unmount</option>
            <option value="success">Success</option>
          </select>
        </label>
        <button
          onClick={() => {
            setMounted(true);
            setOpen(true);
          }}
        >
          Open fixture
        </button>
        <output aria-label="Calls">{calls}</output>
        <output aria-label="Aborts">{aborts}</output>
        {mounted && (
          <StandardModalLayout
            isOpen={open}
            onClose={() => setOpen(false)}
            title="Test dialog"
            timeoutMs={100}
            onSave={async (signal) => {
              setCalls((value) => value + 1);
              if (mode === "failure")
                throw new Error("private synthetic diagnostic");
              if (mode === "conflict" || mode === "uncertain")
                throw platformErrorSchema.parse({
                  code:
                    mode === "conflict"
                      ? "version_conflict"
                      : "transport_outcome_unknown",
                  parameters: {},
                  retryable: false,
                });
              if (mode === "forged")
                throw {
                  code: "version_conflict",
                  parameters: { secret: "private synthetic diagnostic" },
                  retryable: false,
                };
              if (mode === "success") return;
              signal.addEventListener(
                "abort",
                () => setAborts((value) => value + 1),
                { once: true },
              );
              if (mode === "unmount") setMounted(false);
              await new Promise(() => {});
            }}
          >
            <button onClick={() => setNotice(true)}>Show notice</button>
            <button onClick={() => setSecond(true)}>Open second fixture</button>
            <label>
              Fixture input
              <input />
            </label>
          </StandardModalLayout>
        )}
        {second && (
          <StandardModalLayout
            isOpen
            title="Second dialog"
            onClose={() => setSecond(false)}
          >
            <button onClick={() => setMounted(false)}>
              Remove first fixture
            </button>
          </StandardModalLayout>
        )}
      </main>
      <IonToast isOpen={notice} message="Synthetic notification" />
    </IonApp>
  );
}
const session = await createLocaleSession({
  store: { read: () => undefined, write: () => {} },
  browserLanguage:
    new URLSearchParams(location.search).get("language") === "es" ? "es" : "en",
  timeZone: "UTC",
  development: false,
  reportMissing: () => {},
});
const root = document.getElementById("root");
if (!root) throw new Error("Fixture root missing");
createRoot(root).render(
  <LocaleProvider session={session}>
    <Harness />
  </LocaleProvider>,
);
