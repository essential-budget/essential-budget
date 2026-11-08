import { z } from "zod";
import type {
  ConnectionContext,
  SessionContext,
  Preferences,
} from "@essential-budget/core";
import { recoveryPassphraseSchema } from "@essential-budget/core/recovery-keys";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import {
  requireRestoreStageResult,
  restoreProjectionPosition,
  type RestoreStageRequest,
} from "@essential-budget/core/restore-staging";
import {
  restoreSelectionSummary,
  requireRestoreSelectionReview,
  requireRestoreSelectionDevice,
  restoreSelectionSubmission,
  requireRestoreSelectionCommitReceipt,
} from "@essential-budget/core/restore-selection";
import {
  requireRestoreImageWork,
  requireRestoreImageMetadata,
} from "@essential-budget/core/portable-restore-image";
import type { PortableManifest } from "@essential-budget/core/portable-manifest";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  CapabilityOptions,
  RestoreStagingCapability,
  RestoreImagesCapability,
  RestoreJobsCapability,
} from "./capability-contracts.js";
import {
  createRestoreStageSession,
  type HeldRestoreStage,
} from "./restore-stage-session.js";
import { createRestoreStageWriter } from "./restore-stage-writer.js";
import type { createBrowserPortableRecoveryWorker } from "./browser-portable-recovery-worker.js";
import { interruptible } from "./async-request.js";

type Summary = ReturnType<typeof restoreSelectionSummary>;
export type PortableRestoreSubmission = ReturnType<
  typeof restoreSelectionSubmission
> & {
  summary: Summary;
};
type Submission = PortableRestoreSubmission & {
  receipt: ReturnType<typeof requireRestoreSelectionCommitReceipt>;
};
export interface PreparedPortableRestore {
  summary: Summary;
  preferences: ReturnType<
    typeof requireRestoreSelectionReview
  >["review"]["preferences"];
  devicePreferences: Preferences | null;
}
export interface PortableRestoreProgress {
  phase: "verifying" | "projecting" | "images" | "review" | "submitting";
  file: number;
  files: number;
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

/** Hold renewable SQL owners while processing Files sequentially. No archive
 * Worker survives its pass, and no image is published before the whole group
 * finishes projection. The returned receipt means durable submission only. */
export function createBrowserPortableRestore(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  staging: RestoreStagingCapability;
  images: RestoreImagesCapability;
  jobs: RestoreJobsCapability;
  archive: Pick<ReturnType<typeof createBrowserPortableRecoveryWorker>, "run">;
  createId(): string;
  now(): number;
}) {
  const bound = Object.freeze({ ...input.connection });
  input.scope.captureConnection(bound);
  let busy = false;
  return {
    async run(
      context: SessionContext,
      value: unknown,
      choose: (
        prepared: PreparedPortableRestore,
        signal: AbortSignal,
      ) => Promise<unknown>,
      options: CapabilityOptions & {
        progress?(value: PortableRestoreProgress): void;
        committing?(value: PortableRestoreSubmission): void;
      } = {},
    ) {
      const parsed = z
        .union([
          z
            .strictObject({
              files: z.array(z.instanceof(File)).min(1),
              passphrase: recoveryPassphraseSchema,
            })
            .transform(({ files, passphrase }) =>
              files.map((file) => ({ file, passphrase })),
            ),
          z
            .strictObject({
              entries: z
                .array(
                  z.strictObject({
                    file: z.instanceof(File),
                    passphrase: recoveryPassphraseSchema,
                  }),
                )
                .min(1),
            })
            .transform(({ entries }) => entries),
        ])
        .safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (lifetime.aborted || options.signal?.aborted)
        throw platformError("cancelled");
      if (busy) throw platformError("retry_later");
      busy = true;
      const files = parsed.data,
        owner = new AbortController();
      const records: Array<{
        file: File;
        manifest: PortableManifest;
        held: HeldRestoreStage;
      }> = [];
      const releases: Array<"confirmed" | "unconfirmed"> = [],
        archiveCleanup: Array<"complete" | "pending" | "foreign"> = [];
      let failure: PlatformError | undefined;
      function fail(error: unknown) {
        const known = platformErrorSchema.safeParse(error);
        failure ??= known.success ? known.data : archiveIndexFailure(error);
        owner.abort();
      }
      const cancel = () => fail(platformError("cancelled"));
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      function active() {
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (owner.signal.aborted) throw failure ?? platformError("cancelled");
      }
      function selected() {
        return records.map(({ manifest, held }) => ({
          manifest,
          stageId: held.stageId,
        }));
      }
      function progress(phase: PortableRestoreProgress["phase"], file: number) {
        active();
        options.progress?.({ phase, file, files: files.length });
      }
      async function effect<T>(
        work: (signal: AbortSignal) => Promise<T>,
        caller: AbortSignal = owner.signal,
        requestId?: string,
      ): Promise<T> {
        active();
        const request = new AbortController(),
          stop = () => request.abort(),
          parents = [...new Set([owner.signal, caller])];
        let timedOut = false;
        for (const signal of parents) {
          signal.addEventListener("abort", stop, { once: true });
          if (signal.aborted) stop();
        }
        const timer = setTimeout(() => {
          timedOut = true;
          stop();
        }, 10000);
        try {
          if (request.signal.aborted) throw platformError("cancelled");
          const result = await interruptible(
            work(request.signal),
            request.signal,
          );
          active();
          if (timedOut)
            throw platformError("transport_outcome_unknown", requestId);
          if (request.signal.aborted) throw platformError("cancelled");
          return result;
        } catch (error) {
          active();
          if (timedOut)
            throw platformError("transport_outcome_unknown", requestId);
          if (request.signal.aborted) throw platformError("cancelled");
          throw error;
        } finally {
          clearTimeout(timer);
          for (const signal of parents)
            signal.removeEventListener("abort", stop);
          request.abort();
        }
      }
      function stage(request: RestoreStageRequest, signal?: AbortSignal) {
        return effect(
          async (signal) =>
            requireRestoreStageResult(
              request,
              await input.staging.stage(context, request, { signal }),
            ),
          signal,
        );
      }
      async function finish(): Promise<Submission> {
        const selection = selected(),
          summary = restoreSelectionSummary(selection);
        for (const [index, record] of records.entries()) {
          progress("projecting", index);
          const writer = createRestoreStageWriter({
            context,
            held: record.held,
            staging: input.staging,
          });
          for await (const step of writer.project(summary.stageIds)) {
            void step;
            active();
          }
        }
        for (const [index, record] of records.entries()) {
          if (record.manifest.imageCount === 0) continue;
          progress("images", index);
          const result = await input.archive.run(
            context,
            {
              phase: "images",
              file: record.file,
              passphrase: files[index]!.passphrase,
              stageId: record.held.stageId,
              expected: record.manifest,
            },
            {
              async manifest() {
                active();
                record.held.assertActive();
                return record.held;
              },
              async append() {
                throw platformError("recovery_invalid");
              },
              async rowsReady(signal) {
                const position = restoreProjectionPosition(
                  {
                    operation: "select",
                    stageId: record.held.stageId,
                    selectedStageIds: summary.stageIds,
                  },
                  await stage(
                    { operation: "status", stageId: record.held.stageId },
                    signal,
                  ),
                );
                if (position.offset !== position.rows)
                  throw platformError("recovery_invalid");
              },
              async image(request, signal) {
                record.held.assertActive();
                if (
                  request.part.kind !== "image" ||
                  !(request.bytes.buffer instanceof ArrayBuffer)
                )
                  throw platformError("recovery_invalid");
                const descriptor = {
                  stageId: record.held.stageId,
                  sourceObjectId: request.part.objectId,
                };
                const result = await effect(
                  (signal) =>
                    input.images.upload(
                      context,
                      descriptor,
                      {
                        bytes: new Uint8Array(
                          request.bytes.buffer,
                          request.bytes.byteOffset,
                          request.bytes.byteLength,
                        ),
                        mimeType: request.part.metadata.mimeType,
                      },
                      { signal },
                    ),
                  signal,
                );
                const verified = requireRestoreImageWork(
                  result,
                  descriptor,
                  input.now(),
                );
                requireRestoreImageMetadata(
                  verified.metadata,
                  request.part.metadata,
                );
                if (verified.state !== "image-verified")
                  throw platformError("recovery_invalid");
              },
            },
            { signal: owner.signal },
          );
          active();
          archiveCleanup.push(result.cleanup);
        }
        const first = records[0]!;
        const reviewed = requireRestoreSelectionReview(
          selection,
          await createRestoreStageWriter({
            context,
            held: first.held,
            staging: input.staging,
          }).review(),
        );
        const device = requireRestoreSelectionDevice(
          selection,
          await stage({
            operation: "device-preferences",
            stageId: first.held.stageId,
          }),
        );
        progress("review", files.length);
        const choices = await interruptible(
          choose(
            structuredClone({
              summary: reviewed.summary,
              preferences: reviewed.review.preferences,
              devicePreferences: device.preferences,
            }),
            owner.signal,
          ),
          owner.signal,
        );
        active();
        if (choices === null) throw platformError("cancelled");
        const submission = restoreSelectionSubmission(
          selection,
          reviewed.review,
          device,
          input.createId(),
          choices,
        );
        progress("submitting", files.length);
        options.committing?.(
          structuredClone({ ...submission, summary: reviewed.summary }),
        );
        active();
        const receipt = requireRestoreSelectionCommitReceipt(
          submission.request,
          await effect(
            (signal) =>
              input.jobs.commit(context, submission.request, { signal }),
            owner.signal,
            submission.request.requestId,
          ),
        );
        active();
        return { ...submission, receipt, summary: reviewed.summary };
      }
      async function prepare(index: number): Promise<Submission> {
        active();
        if (index === files.length) return finish();
        const { file, passphrase } = files[index]!,
          admitted = deferred<HeldRestoreStage>(),
          verified = deferred<void>();
        let current: HeldRestoreStage | undefined;
        let heldRun:
          | Promise<{ value: Submission; release: "confirmed" | "unconfirmed" }>
          | undefined;
        progress("verifying", index);
        try {
          const result = await input.archive.run(
            context,
            { phase: "stage", file, passphrase },
            {
              async manifest(manifest, signal) {
                if (heldRun) throw platformError("recovery_invalid");
                signal.addEventListener("abort", cancel, { once: true });
                if (signal.aborted) cancel();
                try {
                  active();
                  heldRun = createRestoreStageSession(input).run(
                    context,
                    {
                      operation: "begin",
                      requestId: input.createId(),
                      manifest,
                    },
                    async (held) => {
                      restoreSelectionSummary([
                        ...selected(),
                        { stageId: held.stageId, manifest },
                      ]);
                      current = held;
                      admitted.resolve(held);
                      await verified.promise;
                      active();
                      held.assertActive();
                      records.push({ file, manifest, held });
                      return prepare(index + 1);
                    },
                    { signal: owner.signal },
                  );
                  void heldRun.catch((error) => {
                    admitted.reject(error);
                    verified.reject(error);
                    fail(error);
                  });
                  return await admitted.promise;
                } finally {
                  signal.removeEventListener("abort", cancel);
                }
              },
              async append(request, signal) {
                if (!current || request.stageId !== current.stageId)
                  throw platformError("recovery_invalid");
                current.assertActive();
                await stage(request, signal);
              },
              async rowsReady(signal) {
                if (!current) throw platformError("recovery_invalid");
                current.assertActive();
                await stage(
                  { operation: "finish", stageId: current.stageId },
                  signal,
                );
              },
              async image() {
                throw platformError("recovery_invalid");
              },
            },
            { signal: owner.signal },
          );
          active();
          if (!heldRun) throw platformError("recovery_invalid");
          archiveCleanup.push(result.cleanup);
          verified.resolve();
          const completed = await heldRun;
          releases.push(completed.release);
          return completed.value;
        } catch (error) {
          verified.reject(error);
          admitted.reject(error);
          fail(error);
          await heldRun?.catch(() => {});
          throw failure;
        }
      }
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        const submitted = await prepare(0);
        active();
        return {
          ...submitted,
          archiveCleanup: [...archiveCleanup],
          stageRelease: [...releases],
        };
      } catch (error) {
        fail(error);
        throw failure;
      } finally {
        owner.abort();
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        records.length = 0;
        for (const entry of files) entry.passphrase = "";
        files.length = 0;
        busy = false;
      }
    },
  };
}
