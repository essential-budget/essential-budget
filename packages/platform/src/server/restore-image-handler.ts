import { platformErrorSchema } from "@essential-budget/core/errors";
import { DomainError } from "@essential-budget/core/primitives";
import {
  IMAGE_MAX_BYTES,
  imageMimeSchema,
} from "@essential-budget/core/images";
import { fileServiceFailure } from "@essential-budget/core/file-service";
import {
  restoreImageRequestSchema,
  requireRestoreImageWork,
  type RestoreImageWork,
} from "@essential-budget/core/portable-restore-image";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { boundedBody } from "../response-body.js";
import { imageUserAuthorization } from "./image-handler-policy.js";
import { hostedServiceConfiguration } from "./hosted-service-policy.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { createHostedRestoreImageStorage } from "./hosted-restore-image-storage.js";
import { fileHttpFailure } from "./hosted-file-policy.js";
import { validateImageBytes } from "./image-validation.js";
import { runRestoreImageStep } from "./restore-image-step.js";

const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-eb-restore-stage, x-eb-source-object",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Authenticate before private IO; actual immutable bytes and final user confirmation are both required. */
export function createRestoreImageHandler(
  input: unknown,
  effects: HostedServiceHttpEffects,
) {
  const configuration = hostedServiceConfiguration(input);
  return async (request: Request): Promise<Response> => {
    const controller = new AbortController(),
      abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();
    const timer = setTimeout(abort, configuration.timeoutMs);
    try {
      if (request.method === "OPTIONS")
        return new Response(null, { status: 204, headers });
      if (request.method !== "POST")
        return Response.json(
          fileServiceFailure(new DomainError("invalid_input")).body,
          { status: 405, headers },
        );
      const token = imageUserAuthorization(
        request.headers.get("authorization"),
      );
      const descriptor = restoreImageRequestSchema.safeParse({
        stageId: request.headers.get("x-eb-restore-stage"),
        sourceObjectId: request.headers.get("x-eb-source-object"),
      });
      const mime = imageMimeSchema.safeParse(
        request.headers.get("content-type"),
      );
      if (!descriptor.success || !mime.success)
        throw new DomainError("invalid_input");
      const exchange = createHostedServiceExchange(
        configuration,
        effects,
        controller.signal,
      );
      const storage = createHostedRestoreImageStorage(
        configuration,
        effects,
        controller.signal,
      );
      const origin = hostedFileOrigin(configuration.projectReference);
      let reserved: RestoreImageWork | undefined;
      const userRpc = async (
        name: "fn_restore_image_prepare" | "fn_restore_image_confirm",
        value: unknown,
      ) => {
        const reply = await exchange.send({
          url: `${origin}/rest/v1/rpc/${name}`,
          method: "POST",
          contentType: "application/json",
          userToken: token,
          body: JSON.stringify({ request: value }),
          response: { kind: "user-authorization" },
        });
        if (reply.status !== 200)
          throw fileHttpFailure(reply.status, reply.body, true, "user");
        return reply.body;
      };
      const result = await runRestoreImageStep(
        descriptor.data,
        {
          reserve: async (value) => {
            const work = requireRestoreImageWork(
              await userRpc("fn_restore_image_prepare", value),
              value,
              effects.now(),
            );
            if (work.metadata.mimeType !== mime.data)
              throw new DomainError("invalid_image");
            reserved = work;
            return work;
          },
          read: (work) => storage.read(work),
          upload: (work, bytes) => storage.upload(work, bytes),
          source: () =>
            boundedBody(request, IMAGE_MAX_BYTES, controller.signal),
          validate: validateImageBytes,
          verify: async (value, metadata) => {
            if (!reserved) throw new DomainError("invalid_input");
            const reply = await exchange.send({
              url: `${origin}/rest/v1/rpc/fn_restore_image_attest`,
              method: "POST",
              contentType: "application/json",
              body: JSON.stringify({
                request: { objectId: reserved.objectId, metadata },
              }),
              response: {
                kind: "worker",
                status: 200,
                format: "json",
                maximum: 16384,
              },
            });
            if (reply.body !== true) throw new DomainError("file_unavailable");
            return userRpc("fn_restore_image_confirm", {
              ...value,
              leaseExpiresAt: reserved.leaseExpiresAt,
            });
          },
          now: effects.now,
        },
        controller.signal,
      );
      if (controller.signal.aborted || result.state === "interrupted")
        throw new DomainError("transport_outcome_unknown");
      return Response.json(result, { headers });
    } catch (error) {
      const known = platformErrorSchema.safeParse(error);
      const failure = fileServiceFailure(
        known.success ? new DomainError(known.data.code) : error,
      );
      return Response.json(failure.body, { status: failure.status, headers });
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", abort);
      controller.abort();
      if (request.body && !request.body.locked)
        void request.body.cancel().catch(() => {});
    }
  };
}

export async function unavailableRestoreImageHandler(
  request: Request,
): Promise<Response> {
  try {
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
    const failure = fileServiceFailure(
      new DomainError("capability_unavailable"),
    );
    return Response.json(failure.body, { status: failure.status, headers });
  } finally {
    if (request.body && !request.body.locked)
      void request.body.cancel().catch(() => {});
  }
}
