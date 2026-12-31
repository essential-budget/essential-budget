import type { SessionContext } from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import {
  backupGenerationPageSchema,
  backupJobPageSchema,
  matchesBackupGenerationPage,
  matchesBackupJobPage,
  type BackupGenerationPage,
  type BackupJobPage,
  type BackupListRequest,
} from "@essential-budget/core";
import {
  budgetBackupPageRequest,
  budgetBackupIntentSchema,
  budgetBackupKeyState,
  requireBudgetBackupReceipt,
  requireBudgetBackupJob,
  requireBudgetBackupCancellation,
  type BudgetBackupIntent,
} from "@essential-budget/core/budget-backup-controls";
import { type JobStatus, type JobCancelRequest } from "@essential-budget/core";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type {
  BackupManagementCapability,
  JobCapability,
  RecoveryKeysCapability,
} from "./capability-contracts.js";
import type { BackupCreationJournal } from "./backup-journal.js";
import { interruptible } from "./async-request.js";

type Operation = "reading" | "creating" | "checking" | "cancelling";
export interface BudgetBackupState {
  retained: boolean;
  closed: boolean;
  operation: Operation | null;
  generations: BackupGenerationPage | null;
  jobs: BackupJobPage | null;
  key: "unknown" | "missing" | "ready";
  pending: readonly BudgetBackupIntent[];
  activeJob: JobStatus | null;
  trackingJobId: string | null;
  cancellingJobId: string | null;
  error: PlatformError | null;
}
/** Live or retained budget recovery. Creation intent is durable before admission; a
 * receipt acknowledges only a queued job. Published generations come from reads. */
export function createBudgetBackupSetup(input: {
  context: SessionContext;
  budgetId: string;
  retained?: boolean;
  lifetime: AbortSignal;
  backups: BackupManagementCapability;
  jobs: JobCapability;
  keys: RecoveryKeysCapability;
  journal: BackupCreationJournal;
  /** Admission shared with background reads. */
  slots: {
    free(wanted: number): boolean;
    released(signal: AbortSignal): Promise<void>;
  };
  createId(): string;
}) {
  const retained = input.retained === true,
    budgetId = uuidSchema.parse(input.budgetId),
    listeners = new Set<() => void>();
  let state: Readonly<BudgetBackupState> = Object.freeze({
    retained,
    closed: false,
    operation: null,
    generations: null,
    jobs: null,
    key: "unknown",
    pending: [],
    activeJob: null,
    trackingJobId: null,
    cancellingJobId: null,
    error: null,
  });
  let operation: AbortController | undefined,
    closed = false,
    cancellation: JobCancelRequest | undefined;
  function publish(patch: Partial<BudgetBackupState>) {
    if (closed) return;
    state = Object.freeze({ ...state, ...patch });
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Observers do not own request outcomes. */
      }
    }
  }
  function active(controller: AbortController) {
    if (closed || controller.signal.aborted || input.lifetime.aborted)
      throw platformError("cancelled");
  }
  async function effect<T>(
    controller: AbortController,
    work: (signal: AbortSignal) => Promise<T>,
  ) {
    active(controller);
    const request = new AbortController(),
      cancel = () => request.abort(),
      timer = setTimeout(cancel, 10000);
    controller.signal.addEventListener("abort", cancel, { once: true });
    try {
      const value = await interruptible(work(request.signal), request.signal);
      active(controller);
      return value;
    } catch (error) {
      active(controller);
      throw request.signal.aborted ? platformError("retry_later") : error;
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", cancel);
      request.abort();
    }
  }
  function pending() {
    if (retained) return [];
    const values = input.journal
      .read()
      .map((value) => budgetBackupIntentSchema.parse(value));
    if (values.some((value) => value.budgetId !== budgetId))
      throw platformError("invalid_input");
    publish({ pending: values });
    return values;
  }
  async function generations(
    controller: AbortController,
    cursor: BackupListRequest["cursor"] = null,
  ) {
    const asked = budgetBackupPageRequest(budgetId, cursor),
      page = await effect(controller, (signal) =>
        input.backups.list(input.context, asked, { signal }),
      );
    if (!matchesBackupGenerationPage(asked, page))
      throw platformError("invalid_input");
    return backupGenerationPageSchema.parse(page);
  }
  async function jobs(
    controller: AbortController,
    cursor: BackupListRequest["cursor"] = null,
  ) {
    const asked = budgetBackupPageRequest(budgetId, cursor),
      page = await effect(controller, (signal) =>
        input.backups.jobs(input.context, asked, { signal }),
      );
    if (!matchesBackupJobPage(asked, page))
      throw platformError("invalid_input");
    return backupJobPageSchema.parse(page);
  }
  async function load(controller: AbortController) {
    pending();
    // Background reads share the same few request slots, and one refused read fails this
    // whole screen. Wait for room, and check it in the turn that starts the reads, because
    // background work can take a released slot first. The wait is bounded.
    for (
      let waits = 0;
      waits < 20 && !input.slots.free(retained ? 2 : 3);
      waits++
    )
      await effect(controller, (signal) => input.slots.released(signal));
    const [generationPage, jobPage, key] = await Promise.all([
      generations(controller),
      jobs(controller),
      retained
        ? Promise.resolve<BudgetBackupState["key"]>("unknown")
        : effect(controller, async (signal) =>
            budgetBackupKeyState(
              await input.keys.read(input.context, { budgetId }, { signal }),
              budgetId,
            ),
          ),
    ]);
    active(controller);
    publish({ generations: generationPage, jobs: jobPage, key });
  }
  async function pause(controller: AbortController) {
    active(controller);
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
  }
  async function observe(controller: AbortController, jobId: string) {
    publish({
      trackingJobId: jobId,
      activeJob: state.activeJob?.id === jobId ? state.activeJob : null,
    });
    for (let attempt = 0; attempt < 8; attempt++) {
      const job = requireBudgetBackupJob(
        await effect(controller, (signal) =>
          input.jobs.read(input.context, { jobId }, { signal }),
        ),
        budgetId,
        jobId,
      );
      publish({ activeJob: job });
      if (["succeeded", "failed", "cancelled"].includes(job.state)) {
        await load(controller);
        return;
      }
      if (attempt < 7) await pause(controller);
    }
    await load(controller);
  }
  async function run(
    kind: Operation,
    work: (controller: AbortController) => Promise<void>,
  ) {
    if (closed || input.lifetime.aborted) throw platformError("cancelled");
    if (retained && kind !== "reading") throw platformError("denied");
    if (operation) throw platformError("retry_later");
    const controller = new AbortController();
    operation = controller;
    publish({ operation: kind, error: null });
    try {
      await work(controller);
      active(controller);
    } catch (error) {
      const failure = controller.signal.aborted
        ? platformError("cancelled")
        : archiveIndexFailure(error);
      if (failure.code === "denied" || failure.code === "unauthenticated")
        publish({
          generations: null,
          jobs: null,
          key: "unknown",
          activeJob: null,
          trackingJobId: null,
          cancellingJobId: null,
        });
      publish({ error: failure.code === "cancelled" ? null : failure });
      throw failure;
    } finally {
      controller.abort();
      if (operation === controller) {
        operation = undefined;
        publish({ operation: null });
      }
    }
  }
  async function submit(
    controller: AbortController,
    intent: BudgetBackupIntent,
  ) {
    const receipt = requireBudgetBackupReceipt(
      intent,
      await effect(controller, (signal) =>
        input.backups.create(
          input.context,
          {
            requestId: intent.requestId,
            scope: { kind: "budget", budgetId },
            kind: "logical",
          },
          { signal },
        ),
      ),
    );
    publish({ trackingJobId: receipt.jobId, activeJob: null });
    // Keep durable intent on storage failure, including after a committed reply.
    input.journal.remove(receipt.requestId);
    pending();
    publish({ operation: "checking" });
    await load(controller);
    await observe(controller, receipt.jobId);
  }
  function dispose() {
    if (closed) return;
    operation?.abort();
    cancellation = undefined;
    publish({
      closed: true,
      operation: null,
      generations: null,
      jobs: null,
      key: "unknown",
      pending: [],
      activeJob: null,
      trackingJobId: null,
      cancellingJobId: null,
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
    refresh() {
      return run("reading", load);
    },
    olderGenerations() {
      return run("reading", async (controller) => {
        const cursor = state.generations?.nextCursor;
        if (!cursor) throw platformError("invalid_input");
        publish({ generations: await generations(controller, cursor) });
      });
    },
    olderJobs() {
      return run("reading", async (controller) => {
        const cursor = state.jobs?.nextCursor;
        if (!cursor) throw platformError("invalid_input");
        publish({ jobs: await jobs(controller, cursor) });
      });
    },
    create() {
      return run("creating", async (controller) => {
        if (pending().length) throw platformError("retry_later");
        if (state.key !== "ready") throw platformError("recovery_required");
        const intent = budgetBackupIntentSchema.parse({
          requestId: input.createId(),
          budgetId,
        });
        input.journal.put(intent);
        pending();
        await submit(controller, intent);
      });
    },
    confirmPending() {
      return run("creating", async (controller) => {
        const intent = pending()[0];
        if (!intent) throw platformError("invalid_input");
        await submit(controller, intent);
      });
    },
    check(jobId: string) {
      return run("checking", (controller) =>
        observe(controller, uuidSchema.parse(jobId)),
      );
    },
    cancelJob(jobId: string) {
      return run("cancelling", async (controller) => {
        const id = uuidSchema.parse(jobId);
        if (cancellation && cancellation.jobId !== id)
          throw platformError("retry_later");
        if (!cancellation) {
          const job = requireBudgetBackupJob(
            await effect(controller, (signal) =>
              input.jobs.read(input.context, { jobId: id }, { signal }),
            ),
            budgetId,
            id,
          );
          if (job.finishedAt !== null) {
            publish({ activeJob: job, trackingJobId: id });
            await load(controller);
            return;
          }
          cancellation = {
            requestId: input.createId(),
            jobId: id,
            expectedVersion: job.version,
          };
        }
        const attempted = cancellation;
        publish({ cancellingJobId: id, trackingJobId: id });
        try {
          const job = requireBudgetBackupCancellation(
            await effect(controller, (signal) =>
              input.jobs.cancel(input.context, attempted, { signal }),
            ),
            budgetId,
            attempted,
          );
          cancellation = undefined;
          publish({ activeJob: job, cancellingJobId: null });
          await load(controller);
        } catch (error) {
          if (archiveIndexFailure(error).code === "version_conflict") {
            cancellation = undefined;
            publish({ cancellingJobId: null });
          }
          throw error;
        }
      });
    },
    stopChecking() {
      operation?.abort();
    },
    dispose,
  };
}
export type BudgetBackupSetup = ReturnType<typeof createBudgetBackupSetup>;
