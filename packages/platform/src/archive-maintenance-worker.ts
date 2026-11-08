import {
  archiveMaintenanceCommandSchema,
  type ArchiveMaintenanceCommand,
  type ArchiveMaintenanceNotice,
} from "@essential-budget/core/archive-maintenance";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import type { sweepBrowserArchiveJobs } from "./browser-archive-sweep.js";

/** One parent-acknowledged cursor step at a time. The parent terminates this
 * disposable Worker if native cleanup stalls or retains uncertain handles. */
export function createArchiveMaintenanceWorker(input: {
  sweep(signal: AbortSignal): ReturnType<typeof sweepBrowserArchiveJobs>;
  post(notice: ArchiveMaintenanceNotice): void;
  close(): void;
}) {
  const controller = new AbortController();
  let iterator: ReturnType<typeof sweepBrowserArchiveJobs> | undefined;
  let current: ArchiveMaintenanceCommand | undefined;
  let busy = false,
    closed = false;
  function close() {
    if (closed) return;
    closed = true;
    controller.abort();
    input.close();
  }
  function fail(error: unknown) {
    if (closed) return;
    try {
      if (current)
        input.post({
          ...current,
          state: "failed",
          error: archiveIndexFailure(error),
        });
    } finally {
      close();
    }
  }
  return {
    async receive(value: unknown) {
      if (closed) return;
      try {
        const command = archiveMaintenanceCommandSchema.parse(value);
        if (
          busy ||
          (current
            ? command.requestId !== current.requestId ||
              command.sequence !== current.sequence + 1
            : command.sequence !== 1)
        )
          throw platformError("recovery_invalid");
        current = command;
        busy = true;
        iterator ??= input.sweep(controller.signal);
        const result = await iterator.next();
        if (closed) return;
        if (result.done) {
          input.post({ ...command, state: "complete" });
          close();
        } else {
          if (result.value.state === "pending") await iterator.return();
          if (closed) return;
          busy = false;
          input.post({
            ...command,
            state: "progress",
            outcome: result.value.state,
          });
          if (result.value.state === "pending") close();
        }
      } catch (error) {
        fail(error);
      }
    },
    dispose: close,
  };
}
