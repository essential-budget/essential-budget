import {
  connectionContextSchema,
  type ConnectionContext,
  type SessionContext,
} from "@essential-budget/core";
import { DomainError } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  imageMimeSchema,
  imageContainerFormat,
  imageDigestHex,
  IMAGE_MAX_BYTES,
} from "@essential-budget/core/images";
import {
  restoreImageRequestSchema,
  requireRestoreImageWork,
} from "@essential-budget/core/portable-restore-image";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  RestoreImagesCapability,
  CapabilityOptions,
} from "./capability-contracts.js";
import { hostedDataConfiguration } from "./hosted-data-policy.js";
import { hostedUserCredential } from "./hosted-user.js";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";
import { transportFailure } from "./database-errors.js";

/** One bounded image, scoped to the current session and confirmed from committed SQL. */
export function createHostedRestoreImages(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  configuration: unknown;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
  credentials(signal: AbortSignal): Promise<unknown>;
  now(): number;
}): RestoreImagesCapability {
  const bound = Object.freeze(connectionContextSchema.parse(input.connection));
  const configuration = hostedDataConfiguration(input.configuration);
  input.scope.captureConnection(bound);
  return {
    async upload(
      context: SessionContext,
      request,
      image,
      options: CapabilityOptions = {},
    ) {
      if (typeof image !== "object" || image === null)
        throw platformError("invalid_input");
      const descriptor = restoreImageRequestSchema.safeParse(request),
        mime = imageMimeSchema.safeParse(image.mimeType);
      if (
        !descriptor.success ||
        !mime.success ||
        !(image.bytes instanceof Uint8Array) ||
        !(image.bytes.buffer instanceof ArrayBuffer)
      )
        throw platformError("invalid_input");
      const size = image.bytes.byteLength;
      if (size === 0 || size > IMAGE_MAX_BYTES)
        throw platformError("image_size");
      const bytes = new Uint8Array(
        image.bytes.buffer,
        image.bytes.byteOffset,
        size,
      ).slice();
      try {
        imageContainerFormat(bytes, mime.data);
      } catch (error) {
        throw platformError(
          error instanceof DomainError ? error.code : "invalid_image",
        );
      }
      if (bound.mode !== "hosted")
        throw platformError("capability_unavailable");
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (context.userId !== configuration.userId)
        throw platformError("unauthenticated");
      const controller = new AbortController(),
        abort = () => controller.abort();
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      let responseForCleanup: Response | undefined,
        timer: ReturnType<typeof setTimeout> | undefined;
      let admission: { release(): void } | undefined,
        dispatched = false,
        timedOut = false;
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) abort();
        }
        if (controller.signal.aborted) throw platformError("cancelled");
        admission = input.scope.acquireData(bound);
        timer = setTimeout(() => {
          timedOut = true;
          abort();
        }, 10000);
        const digest = await interruptible(
          crypto.subtle.digest("SHA-256", bytes),
          controller.signal,
        );
        const credentials = await interruptible(
          input.credentials(controller.signal),
          controller.signal,
        );
        const token = hostedUserCredential(
          credentials,
          configuration.userId,
          configuration.projectReference,
        );
        const url = `${hostedFileOrigin(configuration.projectReference)}/functions/v1/eb-restore-image`;
        if (controller.signal.aborted) throw platformError("cancelled");
        dispatched = true;
        const response = await interruptible(
          input
            .fetch(url, {
              method: "POST",
              headers: {
                apikey: configuration.publishableKey,
                Authorization: `Bearer ${token}`,
                "Content-Type": mime.data,
                "x-eb-restore-stage": descriptor.data.stageId,
                "x-eb-source-object": descriptor.data.sourceObjectId,
              },
              body: bytes.buffer,
              credentials: "omit",
              cache: "no-store",
              redirect: "error",
              signal: controller.signal,
            })
            .then((reply) => {
              if (controller.signal.aborted)
                void reply.body?.cancel().catch(() => {});
              return reply;
            }),
          controller.signal,
        );
        responseForCleanup = response;
        if (
          response.redirected ||
          response.url !== url ||
          response.headers.get("cache-control")?.toLowerCase() !== "no-store" ||
          response.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() !== "application/json"
        )
          throw platformError("transport_outcome_unknown");
        const body: unknown = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(
            await boundedBody(response, 16384, controller.signal),
          ),
        );
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (controller.signal.aborted) throw platformError("cancelled");
        if (response.status !== 200) {
          const error = platformErrorSchema.safeParse(body);
          if (error.success) throw error.data;
          throw platformError("transport_outcome_unknown");
        }
        const result = requireRestoreImageWork(
          body,
          descriptor.data,
          input.now(),
        );
        if (
          result.state !== "image-verified" ||
          result.metadata.mimeType !== mime.data ||
          result.metadata.byteSize !== bytes.length ||
          result.metadata.sha256 !== imageDigestHex(new Uint8Array(digest))
        )
          throw platformError("transport_outcome_unknown");
        return result;
      } catch (error) {
        if (controller.signal.aborted)
          throw transportFailure({
            operation: "mutation",
            dispatched,
            cancelled: !timedOut,
          });
        const portable = platformErrorSchema.safeParse(error);
        if (portable.success) throw portable.data;
        if (!dispatched && error instanceof DomainError)
          throw platformError(error.code);
        throw transportFailure({
          operation: "mutation",
          dispatched,
          cancelled: false,
        });
      } finally {
        clearTimeout(timer);
        for (const signal of signals)
          signal.removeEventListener("abort", abort);
        controller.abort();
        if (responseForCleanup?.body && !responseForCleanup.body.locked)
          void responseForCleanup.body.cancel().catch(() => {});
        admission?.release();
      }
    },
  };
}
