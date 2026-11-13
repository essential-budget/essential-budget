import {
  archiveDeliveryOfferSchema,
  requireArchiveDeliveryRegistration,
} from "@essential-budget/core/archive-delivery";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
import { executeRecoveryWorkerProbe } from "./recovery-worker-browser-fixture.js";
import {
  createBrowserArchiveDelivery,
  type ArchiveDeliveryWorkers,
} from "../src/browser-archive-delivery.js";
import { runProductionReportFixture } from "./report-export-browser-fixture.js";
interface ProbeWorker {
  postMessage(value: unknown, transfer?: readonly object[]): void;
  terminate(): void;
  onmessage:
    | ((event: {
        data: unknown;
        ports: readonly ArchiveDeliveryPort[];
      }) => void)
    | null;
  onerror: (() => void) | null;
  onmessageerror: (() => void) | null;
}
declare const Worker: {
  new (url: URL, options: { type: "module" }): ProbeWorker;
};
declare const navigator: {
  serviceWorker: ArchiveDeliveryWorkers & {
    register(url: string): Promise<{ scope: string }>;
    ready: Promise<unknown>;
    addEventListener(
      type: "controllerchange",
      listener: () => void,
      options: { once: true },
    ): void;
  };
};
declare const document: {
  getElementById(
    id: string,
  ): { href: string; files?: { item(index: number): File | null } } | null;
};
const registration = navigator.serviceWorker.register("./sw.js");
const ready = (async () => {
  const active = await registration;
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller)
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, {
        once: true,
      }),
    );
  return active;
})();
let worker: ProbeWorker | undefined;
let completed: Promise<unknown> | undefined;
let stop: (() => void) | undefined;
let productionController: AbortController | undefined;
async function startProductionReport(
  runId: string,
  kind: "csv" | "xlsx",
  large: boolean,
) {
  if (worker || productionController)
    throw new Error("Fixture worker already active");
  const controller = new AbortController();
  productionController = controller;
  let offered!: (value: unknown) => void,
    rejectOffer!: (error: unknown) => void;
  const offer = new Promise((resolve, reject) => {
    offered = resolve;
    rejectOffer = reject;
  });
  const delivery = createBrowserArchiveDelivery({
    base: new URL(".", import.meta.url).href,
    workers: navigator.serviceWorker,
    createChannel: () => new MessageChannel(),
  });
  completed = (async () => {
    await ready;
    return runProductionReportFixture({
      runId,
      kind,
      large,
      signal: controller.signal,
      createWorker() {
        const active = new Worker(
          new URL("./production-report-export.worker.js", import.meta.url),
          { type: "module" },
        );
        return {
          post(command, ports) {
            active.postMessage(command, ports);
          },
          listen(observer) {
            active.onmessage = (event) =>
              observer.message(event.data, event.ports);
            active.onerror = observer.error;
            active.onmessageerror = observer.error;
            return () => {
              active.onmessage = null;
              active.onerror = null;
              active.onmessageerror = null;
            };
          },
          terminate() {
            active.terminate();
          },
        };
      },
      async deliver(value, port, signal) {
        const url = await delivery.register(value, port, signal);
        const link = document.getElementById("download");
        if (!link) throw new Error("Missing fixture link");
        link.href = url;
        offered({ ...value, url });
      },
    });
  })()
    .catch((error) => {
      rejectOffer(error);
      throw error;
    })
    .finally(() => {
      if (productionController === controller) productionController = undefined;
    });
  void completed.catch(() => {});
  return offer;
}
function run(input: {
  operation: string;
  runId: string;
  large: boolean;
  slow?: boolean;
  file?: File;
}) {
  if (worker || productionController)
    throw new Error("Fixture worker already active");
  const active = new Worker(
    new URL("./archive-delivery.worker.js", import.meta.url),
    { type: "module" },
  );
  worker = active;
  let offered!: (value: unknown) => void,
    rejectOffer!: (error: unknown) => void;
  const offer = new Promise((resolve, reject) => {
    offered = resolve;
    rejectOffer = reject;
  });
  let stage = "worker-start";
  completed = new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      active.terminate();
      if (worker === active) {
        worker = undefined;
        stop = undefined;
      }
    };
    const fail = (error: unknown) => {
      finish();
      rejectOffer(error);
      reject(error);
    };
    const timer = setTimeout(
      () => fail(new Error("Download fixture deadline: " + stage)),
      45000,
    );
    stop = () => {
      finish();
      offered({ state: "terminated" });
      resolve({ state: "terminated" });
    };
    active.onerror = () => fail(new Error("Download fixture worker failed"));
    active.onmessage = (event) => {
      const value = event.data;
      if (
        typeof value === "object" &&
        value !== null &&
        "state" in value &&
        value.state === "progress" &&
        "stage" in value &&
        typeof value.stage === "string"
      ) {
        stage = value.stage;
        return;
      }
      if (
        typeof value === "object" &&
        value !== null &&
        "state" in value &&
        value.state === "offered" &&
        "offer" in value
      ) {
        void (async () => {
          const parsed = archiveDeliveryOfferSchema.parse(value.offer);
          const port = event.ports[0];
          if (!port) throw new Error("Missing producer port");
          const scope = (await ready).scope;
          if (worker !== active) throw new Error("Fixture owner ended");
          const acknowledgment = new MessageChannel();
          try {
            const accepted = new Promise<string>((resolve, reject) => {
              const timer = setTimeout(
                () => reject(new Error("Registration deadline")),
                10000,
              );
              acknowledgment.port1.addEventListener(
                "message",
                (event: Event) => {
                  clearTimeout(timer);
                  try {
                    const reply = requireArchiveDeliveryRegistration(
                      "data" in event ? event.data : undefined,
                      parsed,
                      scope,
                    );
                    if (reply.state === "failed") throw reply.error;
                    resolve(reply.url);
                  } catch (error) {
                    reject(error);
                  }
                },
                { once: true },
              );
              acknowledgment.port1.start();
            });
            navigator.serviceWorker.controller!.postMessage(
              { ...parsed, operation: "archive-download" },
              [port, acknowledgment.port2],
            );
            const url = await accepted;
            if (worker !== active) throw new Error("Fixture owner ended");
            const link = document.getElementById("download");
            if (!link) throw new Error("Missing fixture link");
            link.href = url;
            offered({ ...parsed, url });
          } finally {
            acknowledgment.port1.close();
            acknowledgment.port2.close();
          }
        })().catch(fail);
      } else {
        finish();
        offered(value);
        resolve(value);
      }
    };
    active.postMessage(input);
  });
  // Retain late failure for done() without an unhandled rejected promise.
  void completed.catch(() => {});
  return offer;
}
const probe = {
  startProductionReport,
  recoverWorker(mode: string) {
    const file = document.getElementById("saved")?.files?.item(0);
    if (!file) throw new Error("Missing saved fixture file");
    return executeRecoveryWorkerProbe(
      file,
      mode,
      mode === "production"
        ? new URL("./production-recovery.worker.js", import.meta.url)
        : undefined,
    );
  },
  start: (runId: string, large = false, slow = false) =>
    run({ operation: "export", runId, large, slow }),
  startWorkbook: (runId: string, large = false) =>
    run({ operation: "workbook-export", runId, large }),
  startCsv: (runId: string, large = false) =>
    run({ operation: "csv-export", runId, large }),
  recoverCsv: (large = false) => {
    const file = document.getElementById("saved")?.files?.item(0);
    if (!file) throw new Error("Missing saved CSV fixture file");
    return run({
      operation: "csv-recover",
      runId: crypto.randomUUID(),
      large,
      file,
    });
  },
  recoverWorkbook: (large = false) => {
    const file = document.getElementById("saved")?.files?.item(0);
    if (!file) throw new Error("Missing saved workbook fixture file");
    return run({
      operation: "workbook-recover",
      runId: crypto.randomUUID(),
      large,
      file,
    });
  },
  startReport: (runId: string, large = false) =>
    run({ operation: "report-export", runId, large }),
  recoverReport: (large = false) => {
    const file = document.getElementById("saved")?.files?.item(0);
    if (!file) throw new Error("Missing saved report fixture file");
    return run({
      operation: "report-recover",
      runId: crypto.randomUUID(),
      large,
      file,
    });
  },
  done: () => completed,
  cancel: () => {
    worker?.postMessage("cancel");
    productionController?.abort();
  },
  terminate: async () => {
    stop?.();
    productionController?.abort();
    await completed?.catch(() => {});
  },
  reclaim: (runId: string) =>
    run({ operation: "reclaim", runId, large: false }),
  recover: (large = false) => {
    const file = document.getElementById("saved")?.files?.item(0);
    if (!file) throw new Error("Missing saved fixture file");
    return run({
      operation: "recover",
      runId: crypto.randomUUID(),
      large,
      file,
    });
  },
};
(
  globalThis as unknown as { archiveDeliveryProbe: typeof probe }
).archiveDeliveryProbe = probe;
