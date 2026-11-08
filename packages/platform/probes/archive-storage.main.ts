import { executeBudgetWorkerProbe } from "./budget-worker-browser-fixture.js";
import { executePersonalWorkerProbe } from "./personal-worker-browser-fixture.js";
interface ProbeWorker {
  postMessage(value: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
}
declare const Worker: {
  new (url: URL, options: { type: "module" }): ProbeWorker;
};
const held = new Map<string, ProbeWorker>();
function run(
  request: { operation: string; runId: string },
  keep = false,
): Promise<unknown> {
  if (request.operation.startsWith("budget-worker-"))
    return executeBudgetWorkerProbe(request.operation, request.runId);
  if (request.operation.startsWith("personal-worker-"))
    return executePersonalWorkerProbe(request.operation, request.runId);
  const worker = new Worker(
    new URL("./archive-storage.worker.js", import.meta.url),
    { type: "module" },
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => {
        worker.terminate();
        reject(new Error("Fixture worker timeout"));
      },
      request.operation === "writer-many" ? 120000 : 30000,
    );
    worker.onerror = () => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error("Fixture worker failure"));
    };
    worker.onmessage = (event) => {
      clearTimeout(timer);
      if (keep) held.set(request.runId, worker);
      else worker.terminate();
      resolve(event.data);
    };
    worker.postMessage(request);
  });
}
(
  globalThis as unknown as {
    archiveStorageProbe: {
      run: typeof run;
      hold(request: { operation: string; runId: string }): Promise<unknown>;
      terminate(runId: string): void;
    };
  }
).archiveStorageProbe = {
  run,
  hold: (request) => run(request, true),
  terminate(runId) {
    held.get(runId)?.terminate();
    held.delete(runId);
  },
};
