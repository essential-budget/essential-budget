import { z } from "zod";
import { recoveryWorkerStartSchema } from "@essential-budget/core/portable-recovery-worker";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import { runPortableRecoveryWorker } from "../portable-recovery-worker.js";
import {
  initializeImageValidator,
  validateImageBytes,
} from "../image-validation.js";
import type { ArchiveDeliveryPort } from "../archive-delivery-ports.js";
import type { ArchiveSelectionEnvironment } from "../browser-archive-selection.js";

declare const navigator: Pick<ArchiveSelectionEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveSelectionEnvironment["indexedDB"];
declare const FileReader: {
  new (): ReturnType<ArchiveSelectionEnvironment["createReader"]>;
};
declare const self: {
  addEventListener(
    type: "message",
    listener: (event: {
      data: unknown;
      ports: readonly ArchiveDeliveryPort[];
    }) => void,
    options: { once: true },
  ): void;
  postMessage(value: unknown): void;
  close(): void;
};

/** Install once in a disposable dedicated Worker with its bundled decoder URL. */
export function installPortableRecoveryWorker(imageValidatorUrl: string | URL) {
  const inputSchema = z.strictObject({
    command: recoveryWorkerStartSchema,
    file: z.instanceof(File),
  });
  self.addEventListener(
    "message",
    (event) => {
      void (async () => {
        const parsed = inputSchema.safeParse(event.data);
        let initialized = false;
        try {
          if (!parsed.success || event.ports.length !== 1) return;
          await runPortableRecoveryWorker({
            command: parsed.data.command,
            file: parsed.data.file,
            environment: {
              storage: navigator.storage,
              locks: navigator.locks,
              indexedDB,
              createReader: () => new FileReader(),
            },
            rpc: event.ports[0]!,
            signal: new AbortController().signal,
            now: () => performance.now(),
            post: (notice) => self.postMessage(notice),
            async validateImage(bytes, mime) {
              if (!initialized) {
                const response = await fetch(imageValidatorUrl);
                if (!response.ok) throw platformError("recovery_failed");
                await initializeImageValidator(
                  new Uint8Array(await response.arrayBuffer()),
                );
                initialized = true;
              }
              const validated = await validateImageBytes(bytes, mime);
              try {
                return validated.metadata;
              } finally {
                validated.bytes.fill(0);
              }
            },
          });
        } catch (error) {
          if (parsed.success) {
            try {
              self.postMessage({
                jobId: parsed.data.command.job.id,
                state: "failed",
                error: archiveIndexFailure(error),
              });
            } catch {
              /* Parent termination also bounds a lost message. */
            }
          }
        } finally {
          for (const port of event.ports) port.close();
          self.close();
        }
      })();
    },
    { once: true },
  );
}
