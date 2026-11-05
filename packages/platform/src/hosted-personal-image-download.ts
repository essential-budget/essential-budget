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
  hostedFileOrigin,
  personalImageReadFor,
} from "@essential-budget/core/file-access";
import { imageVerificationSchema } from "@essential-budget/core/files";
import { validateCapturedImageBytes } from "@essential-budget/core/backup-export-image";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  CapabilityOptions,
  PersonalImageDownloadsCapability,
} from "./capability-contracts.js";
import { hostedDataConfiguration } from "./hosted-data-policy.js";
import { hostedUserCredential } from "./hosted-user.js";
import { boundedBody } from "./response-body.js";
import { interruptible } from "./async-request.js";

/** Current-user signing and bounded personal image reads. Credentials go only to
 * the fixed image service; the exact signed Storage URL receives no credentials.
 * Returned bytes belong to the caller and must be cleared after use. */
export function createHostedPersonalImageDownload(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  configuration: unknown;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
  credentials(signal: AbortSignal): Promise<unknown>;
  now(): number;
}) {
  const bound = Object.freeze(connectionContextSchema.parse(input.connection)),
    configuration = hostedDataConfiguration(input.configuration);
  input.scope.captureConnection(bound);
  return {
    async read(
      context: SessionContext,
      value: unknown,
      options: CapabilityOptions = {},
    ): Promise<Uint8Array<ArrayBuffer>> {
      const parsed = imageVerificationSchema.safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      if (bound.mode !== "hosted")
        throw platformError("capability_unavailable");
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (context.userId !== configuration.userId)
        throw platformError("unauthenticated");
      const controller = new AbortController(),
        cancel = () => controller.abort();
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      const responses: Response[] = [];
      let admission: { release(): void } | undefined,
        timer: ReturnType<typeof setTimeout> | undefined,
        timedOut = false,
        delivered = false;
      let payload: Uint8Array | undefined,
        output: Uint8Array<ArrayBuffer> | undefined;
      function active() {
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (controller.signal.aborted) throw platformError("cancelled");
      }
      async function request(
        url: string,
        init: RequestInit & { cache: "no-store" },
      ) {
        active();
        const response = await interruptible(
          input.fetch(url, init).then((reply) => {
            responses.push(reply);
            if (controller.signal.aborted)
              void reply.body?.cancel().catch(() => {});
            return reply;
          }),
          controller.signal,
        );
        active();
        if (response.redirected || response.url !== url)
          throw platformError("file_unavailable");
        if (response.status === 401) throw platformError("unauthenticated");
        if (response.status === 403) throw platformError("denied");
        if (response.status === 429 || response.status === 503)
          throw platformError("retry_later");
        return response;
      }
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        active();
        admission = input.scope.acquireData(bound);
        timer = setTimeout(() => {
          timedOut = true;
          cancel();
        }, 10000);
        const credentials = await interruptible(
          input.credentials(controller.signal),
          controller.signal,
        );
        active();
        const token = hostedUserCredential(
          credentials,
          configuration.userId,
          configuration.projectReference,
        );
        const serviceUrl =
          hostedFileOrigin(configuration.projectReference) +
          "/functions/v1/eb-images";
        const response = await request(serviceUrl, {
          method: "POST",
          headers: {
            apikey: configuration.publishableKey,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            operation: "read",
            objectId: parsed.data.objectId,
          }),
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        });
        if (
          response.headers.get("cache-control")?.toLowerCase() !== "no-store" ||
          response.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() !== "application/json"
        )
          throw platformError("file_unavailable");
        const encoded = await boundedBody(response, 16384, controller.signal);
        let body: unknown;
        try {
          body = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(encoded),
          );
        } finally {
          encoded.fill(0);
        }
        active();
        if (response.status !== 200) {
          const failure = platformErrorSchema.safeParse(body);
          throw failure.success
            ? failure.data
            : platformError("file_unavailable");
        }
        const signed = personalImageReadFor(
          configuration.projectReference,
          parsed.data,
          body,
          input.now(),
        );
        const image = await request(signed.url, {
          method: "GET",
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        });
        if (
          image.status !== 200 ||
          image.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() !== parsed.data.metadata.mimeType
        )
          throw platformError("file_unavailable");
        payload = await boundedBody(
          image,
          parsed.data.metadata.byteSize,
          controller.signal,
        );
        await interruptible(
          validateCapturedImageBytes(parsed.data, payload).then((checked) => {
            output = checked;
            if (controller.signal.aborted) output.fill(0);
          }),
          controller.signal,
        );
        active();
        personalImageReadFor(
          configuration.projectReference,
          parsed.data,
          signed,
          input.now(),
        );
        if (!output) throw platformError("file_unavailable");
        delivered = true;
        return output;
      } catch (error) {
        if (controller.signal.aborted)
          throw platformError(timedOut ? "retry_later" : "cancelled");
        const known = platformErrorSchema.safeParse(error);
        if (known.success) throw known.data;
        if (error instanceof DomainError && error.code === "unauthenticated")
          throw platformError("unauthenticated");
        throw platformError(
          error instanceof RangeError ? "recovery_memory" : "file_unavailable",
        );
      } finally {
        clearTimeout(timer);
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        controller.abort();
        for (const response of responses)
          void response.body?.cancel().catch(() => {});
        payload?.fill(0);
        if (!delivered) output?.fill(0);
        admission?.release();
      }
    },
  } satisfies PersonalImageDownloadsCapability;
}
