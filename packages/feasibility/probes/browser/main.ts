import { z } from "zod";

// Disposable browser orchestration. Never accepts or persists real credentials.
const response = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready") }),
  z.object({
    status: z.literal("complete"),
    durationMs: z.number().finite().nonnegative(),
    encryptedIdentityBytes: z.number().int().positive(),
    workFactor: z.literal(18),
  }),
  z.object({ status: z.enum(["allocation-refused", "derivation-failed"]) }),
]);
const status = document.querySelector("#status");
const heartbeat = document.querySelector("#heartbeat");
const measurement = document.querySelector("#measurement");
const cancel = document.querySelector("#cancel");
if (
  !status ||
  !heartbeat ||
  !measurement ||
  !(cancel instanceof HTMLButtonElement)
) {
  throw new Error("Missing recovery fixture controls");
}
let active: Worker | undefined;
let deadline: ReturnType<typeof setTimeout> | undefined;
let ticks = 0;
const heartbeatTimer = setInterval(() => {
  heartbeat.textContent = String(++ticks);
}, 25);

const finish = (value: string) => {
  active?.terminate();
  active = undefined;
  clearTimeout(deadline);
  deadline = undefined;
  cancel.disabled = true;
  status.textContent = value;
};

const start = (mode: "derive" | "allocation" | "crash" | "timeout") => {
  finish("starting");
  measurement.textContent = "";
  const worker = new Worker(new URL("./recovery.worker.ts", import.meta.url), {
    type: "module",
  });
  active = worker;
  cancel.disabled = false;
  deadline = setTimeout(
    () => finish("timed-out"),
    mode === "timeout" ? 500 : 60000,
  );
  worker.onerror = (event) => {
    event.preventDefault();
    if (active === worker) finish("worker-failed");
  };
  worker.onmessageerror = () => {
    if (active === worker) finish("worker-failed");
  };
  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (active !== worker) return;
    const parsed = response.safeParse(event.data);
    if (!parsed.success) return finish("worker-failed");
    if (parsed.data.status === "ready") {
      status.textContent = "deriving";
      worker.postMessage({ mode });
      return;
    }
    measurement.textContent = JSON.stringify(parsed.data);
    finish(parsed.data.status);
  };
};

document
  .querySelector("#start")
  ?.addEventListener("click", () => start("derive"));
document
  .querySelector("#allocation")
  ?.addEventListener("click", () => start("allocation"));
document
  .querySelector("#crash")
  ?.addEventListener("click", () => start("crash"));
document
  .querySelector("#timeout")
  ?.addEventListener("click", () => start("timeout"));
cancel.addEventListener("click", () => finish("canceled"));
window.addEventListener("pagehide", () => {
  finish("closed");
  clearInterval(heartbeatTimer);
});
