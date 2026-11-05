import {
  createAdapterScope,
  platformErrorSchema,
} from "@essential-budget/platform";
import {
  createBrowserRecoveryCrypto,
  type RecoveryKeyMaterial,
} from "@essential-budget/platform/browser-recovery-crypto";
import RecoveryWorker from "../src/recovery.worker?worker";

// A local-only fixture exercises the production Worker without Auth/network mocks
// replacing crypto. It is not an implemented enrollment screen or database flow.
const scope = createAdapterScope();
const result = document.querySelector("#result");
const ticks = document.querySelector("#ticks");
const workers = document.querySelector("#workers");
if (!result || !ticks || !workers) throw new Error("Missing fixture output");
const output = { result, ticks, workers };
let heartbeat = 0;
let created = 0;
let terminated = 0;
let busy = false;
let material: RecoveryKeyMaterial | undefined;
let cancellation: AbortController | undefined;
const passphrase = "synthetic creek maple moon lantern";

function select() {
  const connection = scope.select({
    connectionId: crypto.randomUUID(),
    mode: "hosted",
  });
  const session = scope.bind(connection, {
    state: "ready",
    mode: "hosted",
    instanceId: "00000000-0000-4000-8000-000000000001",
    user: { id: "00000000-0000-4000-8000-000000000002", email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  const capability = createBrowserRecoveryCrypto({
    connection,
    scope,
    createWorker() {
      const worker = new RecoveryWorker();
      created += 1;
      output.workers.textContent = `${created}/${terminated}`;
      return {
        post(request) {
          worker.postMessage(request);
        },
        listen(observer) {
          const message = (event: MessageEvent<unknown>) =>
            observer.message(event.data);
          const error = (event: Event) => {
            event.preventDefault();
            observer.error();
          };
          worker.addEventListener("message", message);
          worker.addEventListener("error", error);
          worker.addEventListener("messageerror", error);
          return () => {
            worker.removeEventListener("message", message);
            worker.removeEventListener("error", error);
            worker.removeEventListener("messageerror", error);
          };
        },
        terminate() {
          worker.terminate();
          terminated += 1;
          output.workers.textContent = `${created}/${terminated}`;
        },
      };
    },
  });
  return { session, capability };
}
let selected = select();
async function run(operation: "prepare" | "verify", wrong = false) {
  if (busy || (operation === "verify" && !material)) return;
  busy = true;
  cancellation = new AbortController();
  output.result.textContent = "working";
  const initialHeartbeat = heartbeat;
  const requestId = crypto.randomUUID();
  try {
    const request =
      operation === "prepare"
        ? {
            requestId,
            operation,
            input: {
              passphrase,
              confirmation: passphrase,
              independentRecoveryConfirmed: true,
            },
          }
        : {
            requestId,
            operation,
            input: { material, passphrase: wrong ? "wrong" : passphrase },
          };
    const reply = await selected.capability.execute(selected.session, request, {
      signal: cancellation.signal,
    });
    if (reply.state === "prepared") material = reply.material;
    output.result.textContent =
      reply.state === "failed" ? reply.code : reply.state;
  } catch (error) {
    const safe = platformErrorSchema.safeParse(error);
    output.result.textContent = safe.success ? safe.data.code : "unexpected";
  } finally {
    output.result.setAttribute(
      "data-heartbeats",
      String(heartbeat - initialHeartbeat),
    );
    cancellation = undefined;
    busy = false;
  }
}
document
  .querySelector("#prepare")
  ?.addEventListener("click", () => void run("prepare"));
document
  .querySelector("#verify")
  ?.addEventListener("click", () => void run("verify"));
document
  .querySelector("#wrong")
  ?.addEventListener("click", () => void run("verify", true));
document
  .querySelector("#cancel")
  ?.addEventListener("click", () => cancellation?.abort());
document.querySelector("#group")?.addEventListener("click", () => {
  selected = select();
});
const timer = setInterval(() => {
  heartbeat += 1;
  output.ticks.textContent = String(heartbeat);
}, 16);
window.addEventListener(
  "pagehide",
  () => {
    clearInterval(timer);
    scope.clear();
  },
  { once: true },
);
