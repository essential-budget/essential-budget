import type { Preferences, SessionContext } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  createRestoreIntent,
  requireRestoreIntentResult,
  requireRestoreAdmission,
  type RestoreJournalRecord,
} from "@essential-budget/core/restore-intent";
import {
  restoreSelectionChoicesSchema,
  requireRestoreSelectionCommitReceipt,
} from "@essential-budget/core/restore-selection";
import type { RestoreJobResult } from "@essential-budget/core/restore-jobs";
import type {
  RestoreJobsCapability,
  RestoreAdmissionCapability,
} from "./capability-contracts.js";
import type {
  createBrowserPortableRestore,
  PreparedPortableRestore,
  PortableRestoreProgress,
} from "./browser-portable-restore.js";
import type { RestoreJournal } from "./restore-journal.js";
import { interruptible } from "./async-request.js";

export interface RestoreState {
  phase:
    | "input"
    | "working"
    | "review"
    | "submitting"
    | "checking"
    | "pending"
    | "finishing"
    | "finish-retry"
    | "complete"
    | "failed"
    | "not-submitted"
    | "closed";
  progress: PortableRestoreProgress | null;
  review: PreparedPortableRestore | null;
  pending: readonly RestoreJournalRecord[];
  result: RestoreJobResult | null;
  error: unknown;
  cleanupPending: boolean;
}
export type RestoreDeviceAdoption = (
  preferences: Preferences,
  signal: AbortSignal,
) => Promise<void>;

/** Screen lifetime is independent of durable publication. Closing stops reads,
 * while journaled admission remains available for exact reconciliation. */
export function createRestoreSetup(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  archive: Pick<ReturnType<typeof createBrowserPortableRestore>, "run">;
  jobs: RestoreJobsCapability;
  admission: RestoreAdmissionCapability;
  journal: RestoreJournal;
  adopt: RestoreDeviceAdoption;
  published(signal: AbortSignal): Promise<void>;
}) {
  const pending = input.journal.read();
  let state: Readonly<RestoreState> = Object.freeze({
    phase: pending.length ? "pending" : "input",
    progress: null,
    review: null,
    pending,
    result: null,
    error: null,
    cleanupPending: false,
  });
  let operation: AbortController | undefined,
    closed = false;
  let current: RestoreJournalRecord | undefined;
  let decision: ((value: unknown) => void) | undefined;
  let deviceApplied = false;
  const listeners = new Set<() => void>();
  function publish(update: Partial<RestoreState>) {
    if (closed) return;
    state = Object.freeze({ ...state, ...update });
    for (const listener of listeners) listener();
  }
  function active(controller: AbortController) {
    if (closed || input.lifetime.aborted || controller.signal.aborted)
      throw platformError("cancelled");
  }
  function requireCurrent(): RestoreJournalRecord {
    if (!current) throw platformError("recovery_invalid");
    return current;
  }
  async function effect<T>(
    controller: AbortController,
    work: (signal: AbortSignal) => Promise<T>,
    admission = false,
  ): Promise<T> {
    active(controller);
    const request = new AbortController(),
      stop = () => request.abort();
    let expired = false;
    controller.signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      expired = true;
      stop();
    }, 10000);
    try {
      const result = await interruptible(work(request.signal), request.signal);
      active(controller);
      return result;
    } catch (error) {
      active(controller);
      if (expired)
        throw platformError(
          admission ? "transport_outcome_unknown" : "retry_later",
          current?.intent.request.requestId,
        );
      throw error;
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", stop);
      request.abort();
    }
  }
  async function pause(controller: AbortController) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await interruptible(
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 1000);
        }),
        controller.signal,
      );
    } finally {
      clearTimeout(timer);
    }
    active(controller);
  }
  async function finish(controller: AbortController) {
    active(controller);
    if (!current || !state.result?.publication)
      throw platformError("recovery_invalid");
    publish({ phase: "finishing", error: null });
    if (current.intent.devicePreferences && !deviceApplied) {
      await effect(controller, (signal) =>
        input.adopt(current!.intent.devicePreferences!, signal),
      );
      deviceApplied = true;
    }
    await effect(controller, input.published);
    active(controller);
    input.journal.remove(current.intent);
    publish({ phase: "complete", pending: input.journal.read() });
    current = undefined;
  }
  async function check(controller: AbortController) {
    if (!current) throw platformError("recovery_invalid");
    publish({
      phase: "checking",
      review: null,
      progress: null,
      error: null,
      result: null,
    });
    if (!current.receipt) {
      const resolved = requireRestoreAdmission(
        current.intent.request,
        await effect(controller, (signal) =>
          input.admission.resolve(input.context, current!.intent.request, {
            signal,
          }),
        ),
      );
      if (resolved.state === "absent") {
        publish({ phase: "not-submitted" });
        return;
      }
      const receipt =
        resolved.state === "submitted"
          ? resolved.receipt
          : requireRestoreSelectionCommitReceipt(
              current.intent.request,
              await effect(
                controller,
                (signal) =>
                  input.jobs.commit(input.context, current!.intent.request, {
                    signal,
                  }),
                true,
              ),
            );
      current = input.journal.acknowledge(current.intent, receipt);
      publish({ pending: input.journal.read() });
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      const result = requireRestoreIntentResult(
        current,
        await effect(controller, (signal) =>
          input.jobs.read(
            input.context,
            { jobId: current!.receipt!.jobId },
            { signal },
          ),
        ),
        input.context.userId,
      );
      publish({ result });
      if (result.publication) {
        await finish(controller);
        return;
      }
      if (result.job.state === "failed" || result.job.state === "cancelled") {
        publish({ phase: "failed", error: result.job.error });
        return;
      }
      if (attempt < 7) await pause(controller);
    }
    publish({ phase: "pending" });
  }
  async function run(work: (controller: AbortController) => Promise<void>) {
    if (closed || input.lifetime.aborted) throw platformError("cancelled");
    if (operation) throw platformError("retry_later");
    const controller = new AbortController();
    operation = controller;
    try {
      await work(controller);
    } catch (error) {
      const failure =
        controller.signal.aborted || closed
          ? platformError("cancelled")
          : error;
      publish({
        phase: state.result?.publication
          ? "finish-retry"
          : current || state.pending.length
            ? "pending"
            : "input",
        review: null,
        progress: null,
        error: controller.signal.aborted ? null : failure,
      });
      throw failure;
    } finally {
      decision = undefined;
      controller.abort();
      if (operation === controller) operation = undefined;
    }
  }
  function dispose() {
    if (closed) return;
    operation?.abort();
    decision = undefined;
    current = undefined;
    publish({
      phase: "closed",
      review: null,
      progress: null,
      pending: [],
      result: null,
      error: null,
    });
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
    start(value: unknown) {
      return run(async (controller) => {
        const pending = input.journal.read();
        if (pending.length) publish({ pending });
        if (state.phase !== "input" || pending.length)
          throw platformError("retry_later");
        current = undefined;
        publish({
          phase: "working",
          error: null,
          result: null,
          cleanupPending: false,
        });
        const result = await input.archive.run(
          input.context,
          value,
          async (review, signal) => {
            active(controller);
            try {
              return await interruptible(
                new Promise<unknown>((resolve) => {
                  decision = resolve;
                  publish({ phase: "review", review });
                }),
                signal,
              );
            } finally {
              decision = undefined;
            }
          },
          {
            signal: controller.signal,
            progress(progress) {
              active(controller);
              publish({ progress });
            },
            committing(submission) {
              active(controller);
              current = input.journal.put(createRestoreIntent(submission));
              publish({
                phase: "submitting",
                review: null,
                pending: [
                  ...state.pending.filter(
                    (record) =>
                      record.intent.request.requestId !==
                      current!.intent.request.requestId,
                  ),
                  current,
                ],
              });
            },
          },
        );
        active(controller);
        const admitted = requireCurrent();
        if (
          JSON.stringify(admitted.intent) !==
          JSON.stringify(
            createRestoreIntent({
              request: result.request,
              summary: result.summary,
              devicePreferences: result.devicePreferences,
            }),
          )
        )
          throw platformError("recovery_invalid");
        current = input.journal.acknowledge(admitted.intent, result.receipt);
        publish({
          pending: input.journal.read(),
          cleanupPending:
            result.archiveCleanup.some((value) => value !== "complete") ||
            result.stageRelease.some((value) => value !== "confirmed"),
        });
        await check(controller);
      });
    },
    confirm(value: unknown) {
      if (closed || state.phase !== "review" || !decision)
        throw platformError("invalid_input");
      const choices = restoreSelectionChoicesSchema.safeParse(value);
      if (!choices.success) throw platformError("invalid_input");
      decision(choices.data);
      decision = undefined;
      publish({ phase: "working", review: null });
    },
    check(requestId: string) {
      return run(async (controller) => {
        deviceApplied = false;
        current = input.journal
          .read()
          .find((record) => record.intent.request.requestId === requestId);
        if (!current) throw platformError("recovery_invalid");
        await check(controller);
      });
    },
    finish() {
      return run(finish);
    },
    reset() {
      if (
        closed ||
        operation ||
        !["complete", "failed", "not-submitted"].includes(state.phase)
      )
        throw platformError("invalid_input");
      if (
        (state.phase === "failed" || state.phase === "not-submitted") &&
        current
      )
        input.journal.remove(current.intent);
      current = undefined;
      deviceApplied = false;
      const pending = input.journal.read();
      publish({
        phase: pending.length ? "pending" : "input",
        pending,
        result: null,
        error: null,
        cleanupPending: false,
      });
    },
    cancel() {
      if (state.phase === "working" || state.phase === "review")
        operation?.abort();
    },
    dispose,
  };
}
export type RestoreSetup = ReturnType<typeof createRestoreSetup>;
