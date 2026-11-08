import {
  preferencesSchema,
  type Preferences,
  type SessionContext,
} from "@essential-budget/core";
import {
  recoveryEnrollmentInputSchema,
  recoveryCryptoReplySchema,
  type RecoveryKeyMaterial,
} from "@essential-budget/core/recovery-keys";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { createBrowserRecoveryCrypto } from "./browser-recovery-crypto.js";
import type { createBrowserPersonalExportWorker } from "./browser-personal-export-worker.js";
import type { createBrowserArchiveDelivery } from "./browser-archive-delivery.js";

type ExportReceipt = Awaited<
  ReturnType<ReturnType<typeof createBrowserPersonalExportWorker>["run"]>
>;
export interface PersonalExportState {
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
  receipt: ExportReceipt | null;
}

/** Ephemeral screen controller. No passphrase or encrypted key is published in
 * observable state or storage. A retry takes a fresh capture with the same key. */
export function createPersonalExportSetup(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  crypto: Pick<ReturnType<typeof createBrowserRecoveryCrypto>, "execute">;
  archive: Pick<ReturnType<typeof createBrowserPersonalExportWorker>, "run">;
  delivery: Pick<ReturnType<typeof createBrowserArchiveDelivery>, "register">;
}) {
  let state: Readonly<PersonalExportState> = Object.freeze({
    phase: "input",
    url: null,
    error: null,
    receipt: null,
  });
  let operation: AbortController | undefined;
  let prepared:
    | { material: RecoveryKeyMaterial; devicePreferences: Preferences | null }
    | undefined;
  let closed = false;
  const listeners = new Set<() => void>();
  function publish(
    phase: PersonalExportState["phase"],
    options: Partial<Omit<PersonalExportState, "phase">> = {},
  ) {
    if (closed) return;
    state = Object.freeze({
      phase,
      url: null,
      error: null,
      receipt: null,
      ...options,
    });
    for (const listener of listeners) listener();
  }
  function active(controller: AbortController) {
    if (closed || controller.signal.aborted || input.lifetime.aborted)
      throw platformError("cancelled");
  }
  async function exportPrepared(controller: AbortController) {
    active(controller);
    if (!prepared) throw platformError("recovery_invalid");
    publish("exporting");
    const receipt = await input.archive.run(
      input.context,
      prepared,
      async (offer, port, signal) => {
        const url = await input.delivery.register(offer, port, signal);
        active(controller);
        publish("ready", { url });
      },
      { signal: controller.signal },
    );
    active(controller);
    publish(receipt.delivery === "delivered" ? "complete" : "retry", {
      receipt,
    });
    if (receipt.delivery === "delivered") prepared = undefined;
  }
  async function run(work: (controller: AbortController) => Promise<void>) {
    if (closed || input.lifetime.aborted) throw platformError("cancelled");
    if (operation) throw platformError("retry_later");
    const controller = new AbortController();
    operation = controller;
    try {
      await work(controller);
    } catch (error) {
      const failure = controller.signal.aborted
        ? platformError("cancelled")
        : archiveIndexFailure(error);
      if (controller.signal.aborted) publish("input");
      else publish(prepared ? "retry" : "input", { error: failure });
      throw failure;
    } finally {
      controller.abort();
      if (operation === controller) operation = undefined;
    }
  }
  function dispose() {
    if (closed) return;
    operation?.abort();
    prepared = undefined;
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
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(value: unknown, devicePreferences: unknown) {
      // Synchronous validation does not retain raw form values in a long export.
      const parsed = recoveryEnrollmentInputSchema.safeParse(value);
      const device = preferencesSchema.nullable().safeParse(devicePreferences);
      if (!parsed.success || !device.success)
        return Promise.reject(platformError("invalid_input"));
      let enrollment = parsed.data;
      const preferences = device.data;
      return run(async (controller) => {
        prepared = undefined;
        publish("preparing");
        const requestId = crypto.randomUUID();
        let reply;
        try {
          reply = recoveryCryptoReplySchema.parse(
            await input.crypto.execute(
              input.context,
              {
                operation: "prepare",
                requestId,
                input: enrollment,
              },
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
        prepared = { material: reply.material, devicePreferences: preferences };
        await exportPrepared(controller);
      });
    },
    retry() {
      if (state.phase !== "retry" || !prepared)
        return Promise.reject(platformError("invalid_input"));
      return run(exportPrepared);
    },
    beginDownload() {
      if (
        closed ||
        input.lifetime.aborted ||
        state.phase !== "ready" ||
        !state.url
      )
        return false;
      publish("delivering");
      return true;
    },
    cancel() {
      prepared = undefined;
      if (operation) {
        publish("cancelling");
        operation.abort();
      } else publish("input");
    },
    dispose,
  };
}
export type PersonalExportSetup = ReturnType<typeof createPersonalExportSetup>;
