import type { SessionContext } from "@essential-budget/core";
import {
  reportExportInputSchema,
  type ReportExportInput,
} from "@essential-budget/core/report-export-worker";
import {
  recoveryEnrollmentInputSchema,
  recoveryCryptoReplySchema,
  type RecoveryKeyMaterial,
} from "@essential-budget/core/recovery-keys";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { createBrowserRecoveryCrypto } from "./browser-recovery-crypto.js";
import type { createBrowserReportExportWorker } from "./browser-report-export-worker.js";
import type { createBrowserArchiveDelivery } from "./browser-archive-delivery.js";
import type { captureReportReadScope } from "./report-read-scope.js";

type Receipt = Awaited<
  ReturnType<ReturnType<typeof createBrowserReportExportWorker>["run"]>
>;
export interface ReportExportState {
  phase:
    | "input"
    | "preparing"
    | "exporting"
    | "ready"
    | "delivering"
    | "cancelling"
    | "complete"
    | "retry"
    | "closed";
  url: string | null;
  error: PlatformError | null;
  receipt: Receipt | null;
}
/** Ephemeral screen owner. Retrying uses the same protected key and exact captured
 * values; read invalidation discards them instead of silently capturing new data. */
export function createReportExportSetup(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  captureRead(
    request: ReportExportInput,
  ): ReturnType<typeof captureReportReadScope>;
  crypto: Pick<ReturnType<typeof createBrowserRecoveryCrypto>, "execute">;
  archive: Pick<ReturnType<typeof createBrowserReportExportWorker>, "run">;
  delivery: Pick<ReturnType<typeof createBrowserArchiveDelivery>, "register">;
  createId(): string;
}) {
  let state: Readonly<ReportExportState> = Object.freeze({
    phase: "input",
    url: null,
    error: null,
    receipt: null,
  });
  let operation: AbortController | undefined;
  let closed = false;
  let prepared:
    | {
        report: ReportExportInput;
        read: ReturnType<typeof captureReportReadScope>;
        material: RecoveryKeyMaterial | undefined;
        stop(): void;
      }
    | undefined;
  const listeners = new Set<() => void>();
  function publish(
    phase: ReportExportState["phase"],
    options: Partial<Omit<ReportExportState, "phase">> = {},
  ) {
    if (closed) return;
    state = Object.freeze({
      phase,
      url: null,
      error: null,
      receipt: null,
      ...options,
    });
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Observers do not own export outcomes. */
      }
    }
  }
  function clearPrepared() {
    const previous = prepared;
    prepared = undefined;
    previous?.stop();
    previous?.read.dispose();
  }
  function active(controller: AbortController) {
    if (closed || input.lifetime.aborted) throw platformError("cancelled");
    if (controller.signal.aborted) {
      const reason = platformErrorSchema.safeParse(controller.signal.reason);
      throw reason.success ? reason.data : platformError("cancelled");
    }
    prepared?.read.assertActive();
  }
  function hold(report: ReportExportInput) {
    const current: NonNullable<typeof prepared> = {
      report,
      read: input.captureRead(report),
      material: undefined,
      stop: () => {},
    };
    prepared = current;
    const invalidate = () => {
      if (prepared !== current) return;
      let failure = platformError("cancelled");
      try {
        current.read.assertActive();
      } catch (error) {
        failure = archiveIndexFailure(error);
      }
      clearPrepared();
      if (operation) operation.abort(failure);
      else publish("input", { error: failure });
    };
    current.stop = () =>
      current.read.signal.removeEventListener("abort", invalidate);
    current.read.signal.addEventListener("abort", invalidate, { once: true });
    if (current.read.signal.aborted) invalidate();
    return current;
  }
  async function exportPrepared(controller: AbortController) {
    active(controller);
    const current = prepared;
    if (!current?.material) throw platformError("recovery_invalid");
    publish("exporting");
    const receipt = await input.archive.run(
      input.context,
      current.report,
      current.material,
      async (offer, port, signal) => {
        const url = await input.delivery.register(offer, port, signal);
        active(controller);
        publish("ready", { url });
      },
      { signal: controller.signal },
    );
    active(controller);
    if (receipt.delivery === "delivered") clearPrepared();
    publish(receipt.delivery === "delivered" ? "complete" : "retry", {
      receipt,
    });
  }
  async function run(work: (controller: AbortController) => Promise<void>) {
    if (closed || input.lifetime.aborted) throw platformError("cancelled");
    if (operation) throw platformError("retry_later");
    const controller = new AbortController();
    operation = controller;
    try {
      await work(controller);
    } catch (error) {
      const reason = platformErrorSchema.safeParse(controller.signal.reason);
      let failure = controller.signal.aborted
        ? reason.success
          ? reason.data
          : platformError("cancelled")
        : archiveIndexFailure(error);
      let retry = false;
      if (prepared?.material && !controller.signal.aborted) {
        try {
          prepared.read.assertActive();
          retry =
            failure.code !== "invalid_input" && failure.code !== "cancelled";
        } catch (error) {
          failure = archiveIndexFailure(error);
        }
      }
      if (!retry) clearPrepared();
      publish(retry ? "retry" : "input", {
        error: failure.code === "cancelled" ? null : failure,
      });
      throw failure;
    } finally {
      controller.abort();
      if (operation === controller) operation = undefined;
    }
  }
  function dispose() {
    if (closed) return;
    operation?.abort(platformError("cancelled"));
    clearPrepared();
    publish("closed");
    closed = true;
    input.lifetime.removeEventListener("abort", dispose);
    listeners.clear();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(value: unknown, report: unknown) {
      const parsed = recoveryEnrollmentInputSchema.safeParse(value),
        captured = reportExportInputSchema.safeParse(report);
      if (!parsed.success || !captured.success)
        return Promise.reject(platformError("invalid_input"));
      let enrollment = parsed.data;
      return run(async (controller) => {
        clearPrepared();
        const current = hold(captured.data);
        active(controller);
        publish("preparing");
        const requestId = input.createId();
        let reply;
        try {
          reply = recoveryCryptoReplySchema.parse(
            await input.crypto.execute(
              input.context,
              { operation: "prepare", requestId, input: enrollment },
              { signal: controller.signal },
            ),
          );
        } finally {
          enrollment = {
            passphrase: "",
            confirmation: "",
            independentRecoveryConfirmed: true,
          };
        }
        active(controller);
        if (reply.requestId !== requestId)
          throw platformError("recovery_invalid");
        if (reply.state === "failed") throw platformError(reply.code);
        if (reply.state !== "prepared") throw platformError("recovery_invalid");
        current.material = reply.material;
        await exportPrepared(controller);
      });
    },
    retry() {
      if (state.phase !== "retry" || !prepared?.material)
        return Promise.reject(platformError("invalid_input"));
      return run(exportPrepared);
    },
    beginDownload() {
      if (
        closed ||
        input.lifetime.aborted ||
        state.phase !== "ready" ||
        !state.url ||
        !prepared
      )
        return false;
      try {
        prepared.read.assertActive();
      } catch (error) {
        const failure = archiveIndexFailure(error);
        clearPrepared();
        operation?.abort(failure);
        publish("input", { error: failure });
        return false;
      }
      publish("delivering");
      return true;
    },
    cancel() {
      clearPrepared();
      if (operation) {
        publish("cancelling");
        operation.abort(platformError("cancelled"));
      } else publish("input");
    },
    dispose,
  };
}
export type ReportExportSetup = ReturnType<typeof createReportExportSetup>;
