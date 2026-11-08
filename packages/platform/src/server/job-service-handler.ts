import { maintainRestores } from "./restore-housekeeping.js";
import { createHostedRestoreMaintenance } from "./hosted-restore-maintenance.js";
import { createHostedRestoreImageCleanup } from "./hosted-restore-image-cleanup.js";
import { maintainBackups } from "./backup-housekeeping.js";
import { createHostedBackupMaintenance } from "./hosted-backup-maintenance.js";
import { createHostedBackupObjectCleanup } from "./hosted-backup-object-cleanup.js";
import { createHostedBackupWorker } from "./hosted-backup-worker.js";
import { createHostedBackupJob } from "./hosted-backup-job.js";
import { runBackupJobStep } from "./backup-job-step.js";
import { createHostedWorkerPost } from "./hosted-worker-post.js";
import { maintainChanges } from "./maintenance.js";
import { DomainError } from "@essential-budget/core/primitives";
import { boundedBody } from "../response-body.js";
import {
  hostedServiceConfiguration,
  requireServiceJson,
} from "./hosted-service-policy.js";
import {
  createHostedJobTransport,
  type JobHttpEffects,
} from "./hosted-job-transport.js";
import { dispatchJob } from "./job-dispatch.js";
import { dispatchDelivery } from "./delivery-dispatch.js";
import { createHostedDeliveryTransport } from "./hosted-delivery-transport.js";
import { workerSummarySchema } from "./delivery-dispatch-policy.js";
import {
  jobDispatchRequest,
  jobServiceFailure,
  requireJobServiceAuthorization,
} from "./job-dispatch-policy.js";

const headers = { "Cache-Control": "no-store" };
async function readRequest(
  request: Request,
  controller: AbortController,
  timeoutMs: number,
): Promise<void> {
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    requireServiceJson(request.headers.get("content-type"));
    const bytes = await boundedBody(request, 2048, controller.signal);
    jobDispatchRequest(
      "claim",
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } catch {
    throw new DomainError(
      controller.signal.aborted ? "retry_later" : "invalid_input",
    );
  } finally {
    clearTimeout(timer);
  }
}
export function createJobDispatchHandler(
  input: unknown,
  effects: JobHttpEffects & { wallNow(): number },
) {
  const config = hostedServiceConfiguration(input);
  return async (request: Request): Promise<Response> => {
    const startedAt = effects.now();
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();
    const timer = setTimeout(abort, 60000);
    try {
      if (request.method !== "POST")
        return Response.json(
          { error: "invalid_input" },
          { status: 405, headers },
        );
      requireJobServiceAuthorization(
        request.headers.get("apikey"),
        request.headers.get("authorization"),
        config,
      );
      await readRequest(request, controller, config.timeoutMs);
      const transport = createHostedJobTransport(
        config,
        effects,
        controller.signal,
      );
      const delivery = createHostedDeliveryTransport(
        config,
        effects,
        controller.signal,
      );
      const invocation = {
        startedAt,
        now: () => effects.now(),
        signal: controller.signal,
      };
      const post = createHostedWorkerPost(config, effects, controller.signal);
      const [jobResult, background] = await Promise.all([
        dispatchJob(
          {
            ...transport,
            backup: (claim) =>
              runBackupJobStep(
                claim,
                {
                  ...createHostedBackupWorker(
                    config,
                    { ...effects, newId: () => crypto.randomUUID() },
                    controller.signal,
                  ),
                  job: createHostedBackupJob(
                    config,
                    effects,
                    controller.signal,
                  ),
                },
                controller.signal,
              ),
          },
          invocation,
        ),
        (async () => {
          const deliveryResult = await dispatchDelivery(delivery, invocation);
          // Each maintenance path is sequential: at most three calls here plus one job call.
          // Independent paths retain progress when another service is slow.
          const [
            maintenanceResult,
            backupMaintenanceResult,
            restoreMaintenanceResult,
          ] = await Promise.all([
            maintainChanges(() => post("change-prune", {}), invocation),
            maintainBackups(
              {
                ...createHostedBackupMaintenance(
                  config,
                  effects,
                  controller.signal,
                ),
                cleanup: createHostedBackupObjectCleanup(
                  config,
                  effects,
                  controller.signal,
                ),
              },
              invocation,
            ),
            maintainRestores(
              {
                ...createHostedRestoreMaintenance(
                  config,
                  effects,
                  controller.signal,
                ),
                cleanup: createHostedRestoreImageCleanup(
                  config,
                  {
                    fetch: effects.fetch,
                    now: () => effects.wallNow(),
                  },
                  controller.signal,
                ),
              },
              invocation,
            ),
          ]);
          return {
            deliveryResult,
            maintenanceResult,
            backupMaintenanceResult,
            restoreMaintenanceResult,
          };
        })(),
      ]);
      // Delivery has its own durable lease/backoff. A Realtime outage must not
      // impose the scheduler's transport backoff on otherwise healthy job work.
      const result = workerSummarySchema.parse({
        protocolVersion: 4,
        job: jobResult,
        delivery: background.deliveryResult,
        maintenance: background.maintenanceResult,
        backupMaintenance: background.backupMaintenanceResult,
        restoreMaintenance: background.restoreMaintenanceResult,
      });
      return Response.json(result, {
        status: jobResult.state === "interrupted" ? 503 : 200,
        headers,
      });
    } catch (error) {
      const failure = jobServiceFailure(error);
      return Response.json(failure.body, { status: failure.status, headers });
    } finally {
      clearTimeout(timer);
      controller.abort();
      request.signal.removeEventListener("abort", abort);
      if (request.body && !request.body.locked)
        void request.body.cancel().catch(() => {});
    }
  };
}
export async function unavailableJobHandler(
  request: Request,
): Promise<Response> {
  try {
    return Response.json(
      { error: "capability_unavailable" },
      { status: 503, headers },
    );
  } finally {
    if (request.body && !request.body.locked)
      void request.body.cancel().catch(() => {});
  }
}
