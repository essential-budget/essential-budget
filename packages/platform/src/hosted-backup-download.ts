import {
  backupDownloadReferenceSchema,
  validateCapturedBackupImage,
} from "@essential-budget/core/backup-export-image";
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
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { validateBackupObject } from "@essential-budget/core/backup-object";
import type { AdapterScope } from "./adapter-scope.js";
import type { CapabilityOptions } from "./capability-contracts.js";
import { hostedDataConfiguration } from "./hosted-data-policy.js";
import { hostedUserCredential } from "./hosted-user.js";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";

/** User-token POST reads; the Edge boundary rechecks the current hold around private IO. */
export function createHostedBackupDownload(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  configuration: unknown;
  fetch(
    url: string,
    init: RequestInit & { cache: "no-store" },
  ): Promise<Response>;
  credentials(signal: AbortSignal): Promise<unknown>;
}) {
  const bound = Object.freeze(connectionContextSchema.parse(input.connection));
  const configuration = hostedDataConfiguration(input.configuration);
  input.scope.captureConnection(bound);
  return {
    async read(
      context: SessionContext,
      value: unknown,
      options: CapabilityOptions = {},
    ): Promise<Uint8Array<ArrayBuffer>> {
      const parsed = backupDownloadReferenceSchema.safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      if (bound.mode !== "hosted")
        throw platformError("capability_unavailable");
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (context.userId !== configuration.userId)
        throw platformError("unauthenticated");
      const abort = new AbortController(),
        cancel = () => abort.abort();
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      let responseForCleanup: Response | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let admission: { release(): void } | undefined;
      let timedOut = false;
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        if (abort.signal.aborted) throw platformError("cancelled");
        admission = input.scope.acquireData(bound);
        timer = setTimeout(() => {
          timedOut = true;
          cancel();
        }, 10000);
        const credentials = await interruptible(
          input.credentials(abort.signal),
          abort.signal,
        );
        const token = hostedUserCredential(
          credentials,
          configuration.userId,
          configuration.projectReference,
        );
        const descriptor = parsed.data;
        const url = `${hostedFileOrigin(configuration.projectReference)}/functions/v1/eb-backup-download`;
        const response = await interruptible(
          input
            .fetch(url, {
              method: "POST",
              headers: {
                apikey: configuration.publishableKey,
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify(descriptor),
              credentials: "omit",
              cache: "no-store",
              redirect: "error",
              signal: abort.signal,
            })
            .then((reply) => {
              if (abort.signal.aborted)
                void reply.body?.cancel().catch(() => {});
              return reply;
            }),
          abort.signal,
        );
        responseForCleanup = response;
        if (response.redirected || response.url !== url)
          throw platformError("file_unavailable");
        if (response.status === 401) throw platformError("unauthenticated");
        if (response.status === 403) throw platformError("denied");
        if (response.status === 429 || response.status === 503)
          throw platformError("retry_later");
        if (
          response.status !== 200 ||
          response.headers.get("cache-control")?.toLowerCase() !== "no-store" ||
          response.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() !== "application/octet-stream"
        )
          throw platformError("file_unavailable");
        const bytes = await boundedBody(
          response,
          "operation" in descriptor
            ? descriptor.metadata.byteSize
            : descriptor.ciphertextBytes,
          abort.signal,
        );
        const checked =
          "operation" in descriptor
            ? (
                await interruptible(
                  validateCapturedBackupImage(descriptor, bytes),
                  abort.signal,
                )
              ).bytes
            : (
                await interruptible(
                  validateBackupObject(descriptor, bytes),
                  abort.signal,
                )
              ).ciphertext;
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (abort.signal.aborted) throw platformError("cancelled");
        return checked;
      } catch (error) {
        if (abort.signal.aborted)
          throw platformError(timedOut ? "retry_later" : "cancelled");
        const portable = platformErrorSchema.safeParse(error);
        if (portable.success) throw portable.data;
        if (error instanceof DomainError && error.code === "unauthenticated")
          throw platformError("unauthenticated");
        throw platformError("file_unavailable");
      } finally {
        clearTimeout(timer);
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        abort.abort();
        void responseForCleanup?.body?.cancel().catch(() => {});
        admission?.release();
      }
    },
  };
}
