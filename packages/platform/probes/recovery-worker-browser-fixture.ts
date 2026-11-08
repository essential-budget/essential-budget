import {
  createBrowserPortableRecoveryWorker,
  type PortableRecoveryWorkerPort,
  type PortableRecoveryConsumer,
} from "../src/browser-portable-recovery-worker.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
import type { PortableManifest } from "@essential-budget/core/portable-manifest";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  exportFixtureId as id,
  exportFixtureCheck as check,
  exportFixturePassphrase,
} from "./portable-export-fixture.js";
import { assertExportJobAbsent } from "./portable-export-browser-fixture.js";

declare const navigator: Pick<ArchiveJobEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveJobEnvironment["indexedDB"];
declare const Worker: {
  new (
    url: URL,
    options: { type: "module" },
  ): {
    postMessage(value: unknown, ports: readonly ArchiveDeliveryPort[]): void;
    onmessage:
      | ((event: {
          data: unknown;
          ports: readonly ArchiveDeliveryPort[];
        }) => void)
      | null;
    onerror: (() => void) | null;
    onmessageerror: (() => void) | null;
    terminate(): void;
  };
};

/** Bounded synthetic consumer only. SQL projection/publication has separate real
 * database controls; this fixture verifies actual File, Worker and scratch IO. */
export async function executeRecoveryWorkerProbe(
  file: File,
  mode: string,
  workerUrl = new URL("./portable-recovery.worker.js", import.meta.url),
) {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(20), mode: "hosted" });
  const context = scope.bind(connection, {
    state: "ready",
    mode: "hosted",
    instanceId: id(21),
    user: { id: id(22), email: null },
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
  const lifetime = new AbortController(),
    jobs: string[] = [],
    rows = new Map<string, number[]>();
  let terminated = 0,
    finished = false,
    projected = false,
    images = 0,
    captured: PortableManifest | undefined;
  let retainedImage: Uint8Array | undefined;
  const held = {
    stageId: id(23),
    signal: lifetime.signal,
    assertActive() {
      scope.captureSession(context);
      if (lifetime.signal.aborted) throw platformError("cancelled");
    },
  };
  const controller = createBrowserPortableRecoveryWorker({
    scope,
    connection,
    now: Date.now,
    createChannel: () => new MessageChannel(),
    createId() {
      const value = crypto.randomUUID();
      jobs.push(value);
      return value;
    },
    createWorker(): PortableRecoveryWorkerPort {
      const worker = new Worker(workerUrl, { type: "module" });
      return {
        post: (command, file, ports) =>
          worker.postMessage({ command, file }, ports),
        listen(observer) {
          worker.onmessage = (event) =>
            observer.message(event.data, event.ports);
          worker.onerror = () => observer.error();
          worker.onmessageerror = () => observer.error();
          return () => {
            worker.onmessage = null;
            worker.onerror = null;
            worker.onmessageerror = null;
          };
        },
        terminate() {
          terminated++;
          worker.terminate();
        },
      };
    },
  });
  const stage: PortableRecoveryConsumer = {
    async manifest(value) {
      check(!captured, "one authenticated first root");
      captured = value;
      return held;
    },
    async append(request) {
      check(!finished && !projected && images === 0, "provisional rows only");
      if (mode === "cancel") lifetime.abort();
      if (mode === "signout") scope.clear();
      const prior = rows.get(request.entity) ?? [];
      check(request.offset === prior.length, "exact chunk offset");
      const bytes = Uint8Array.from(atob(request.payload), (value) =>
        value.charCodeAt(0),
      );
      check(prior.length + bytes.length < 65536, "bounded synthetic row");
      rows.set(request.entity, prior.concat([...bytes]));
    },
    async rowsReady() {
      check(
        rows.size === 3 && images === 0 && !finished,
        "all three row streams precede images",
      );
      const budget: unknown = JSON.parse(
        new TextDecoder().decode(new Uint8Array(rows.get("budget")!)),
      );
      check(
        JSON.stringify(budget) ===
          JSON.stringify({
            id: id(2),
            name: "Synthetic budget ".repeat(60),
            currency: "USD",
          }),
        "exact recovered budget row",
      );
      finished = true;
    },
    async image() {
      throw new Error("Unexpected first-pass image transfer");
    },
  };
  try {
    if (mode === "retry") {
      const failed = await controller
        .run(
          context,
          {
            phase: "stage",
            file,
            passphrase: "synthetic incorrect recovery passphrase",
          },
          stage,
        )
        .then(
          () => {
            throw new Error("Expected wrong-passphrase refusal");
          },
          (error) => platformErrorSchema.parse(error),
        );
      check(
        failed.code === "recovery_invalid" &&
          captured === undefined &&
          rows.size === 0,
        "no writes after failed unlock",
      );
    }
    const first = await controller
      .run(
        context,
        { phase: "stage", file, passphrase: exportFixturePassphrase },
        stage,
        { signal: lifetime.signal },
      )
      .then(
        (value) => ({ state: "complete" as const, value }),
        (error) => ({
          state: "failed" as const,
          error: platformErrorSchema.parse(error),
        }),
      );
    if (mode === "cancel" || mode === "signout") {
      check(
        first.state === "failed" && first.error.code === "cancelled",
        "scoped first-pass cancellation",
      );
      check(
        !finished && images === 0,
        "no post-cancellation row finish or image",
      );
      return { state: "cancelled", cleanup: true, terminated: true };
    }
    check(
      first.state === "complete" &&
        captured !== undefined &&
        finished &&
        images === 0,
      "first-pass verification complete",
    );
    projected = true;
    const expected = structuredClone(captured);
    if (mode === "changed") expected.createdAt = "2026-11-02T12:00:00.000Z";
    const second = await controller
      .run(
        context,
        {
          phase: "images",
          stageId: held.stageId,
          expected,
          file,
          passphrase: exportFixturePassphrase,
        },
        {
          async manifest() {
            check(
              projected && finished,
              "group projection precedes image pass",
            );
            return held;
          },
          async append() {
            throw new Error("Unexpected second-pass row write");
          },
          async rowsReady() {
            check(projected, "image pass requires completed projection");
          },
          async image(request) {
            check(
              projected &&
                request.part.kind === "image" &&
                request.part.objectId === id(5),
              "exact scoped fixture image",
            );
            const expected = Uint8Array.from(
              atob(
                "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGPUqr7EAAZMEGre2moAHaEDQSXYbkQAAAAASUVORK5CYII=",
              ),
              (value) => value.charCodeAt(0),
            );
            check(
              request.bytes.length === expected.length &&
                request.bytes.every((byte, at) => byte === expected[at]),
              "exact verified image bytes",
            );
            retainedImage = request.bytes;
            images++;
          },
        },
      )
      .then(
        (value) => ({ state: "complete" as const, value }),
        (error) => ({
          state: "failed" as const,
          error: platformErrorSchema.parse(error),
        }),
      );
    if (mode === "changed") {
      check(
        second.state === "failed" &&
          second.error.code === "recovery_invalid" &&
          images === 0,
        "changed authenticated root refused before images",
      );
      return { state: "changed", cleanup: true, terminated: true };
    }
    check(second.state === "complete", "complete second-pass receipt");
    check(Number(images) === 1, "one second-pass image transfer");
    check(
      retainedImage !== undefined && retainedImage.every((byte) => byte === 0),
      "owned image erased after acknowledgment",
    );
    check(
      second.value.parts === first.value.parts && second.value.images === 1,
      "complete second inventory",
    );
    return {
      state: "recovered",
      passes: 2,
      parts: second.value.parts,
      images,
      cleanup: true,
      terminated: true,
    };
  } finally {
    lifetime.abort();
    check(terminated === jobs.length, "every disposable Worker terminated");
    for (const jobId of jobs) {
      let cleanup: string = "pending";
      for (let n = 0; n < 8 && cleanup === "pending"; n++)
        cleanup = await reclaimBrowserArchiveJob(
          { storage: navigator.storage, locks: navigator.locks, indexedDB },
          jobId,
          new AbortController().signal,
        );
      check(cleanup === "complete", "owned cleanup complete");
      await assertExportJobAbsent(jobId);
    }
  }
}
