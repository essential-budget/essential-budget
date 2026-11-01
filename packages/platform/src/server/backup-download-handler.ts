import { DomainError } from "@essential-budget/core/primitives";
import { fileServiceFailure } from "@essential-budget/core/file-service";
import {
  backupCipherReferenceSchema,
  backupCipherObjectKey,
  validateBackupObject,
  type BackupCipherReference,
} from "@essential-budget/core/backup-object";
import { boundedBody } from "../response-body.js";
import { interruptible } from "../async-request.js";
import { imageUserAuthorization } from "./image-handler-policy.js";
import {
  hostedServiceConfiguration,
  requireServiceJson,
} from "./hosted-service-policy.js";
import {
  createHostedServiceExchange,
  type HostedServiceHttpEffects,
} from "./hosted-service-exchange.js";
import { fileHttpFailure } from "./hosted-file-policy.js";
import { backupStorageRequest } from "./backup-storage-policy.js";
import { hostedFileOrigin } from "@essential-budget/core/file-access";

const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** No signed URL or direct bucket grant: every bounded POST checks current SQL authority twice. */
export function createBackupDownloadHandler(
  input: unknown,
  effects: HostedServiceHttpEffects,
) {
  const configuration = hostedServiceConfiguration(input);
  return async (request: Request): Promise<Response> => {
    const controller = new AbortController();
    const abort = () => controller.abort();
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
      requireServiceJson(request.headers.get("content-type"));
      let descriptor: BackupCipherReference;
      try {
        const bytes = await boundedBody(request, 2048, controller.signal);
        descriptor = backupCipherReferenceSchema.parse(
          JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        );
      } catch {
        throw new DomainError(
          controller.signal.aborted ? "retry_later" : "invalid_input",
        );
      }
      const exchange = createHostedServiceExchange(
        configuration,
        effects,
        controller.signal,
      );
      const identity = {
        generationId: descriptor.generationId,
        id: descriptor.id,
      };
      const key = backupCipherObjectKey(identity);
      async function authorize(): Promise<void> {
        const reply = await exchange.send({
          url:
            hostedFileOrigin(configuration.projectReference) +
            "/rest/v1/rpc/fn_backup_object_read_allowed",
          method: "POST",
          contentType: "application/json",
          userToken: token,
          body: JSON.stringify({ object_name: key }),
          response: { kind: "user-authorization" },
        });
        if (reply.status !== 200)
          throw fileHttpFailure(reply.status, reply.body, false, "user");
        if (reply.body === false) throw new DomainError("denied");
        if (reply.body !== true) throw new DomainError("file_unavailable");
      }
      await authorize();
      const reply = await exchange.send(
        backupStorageRequest(configuration.projectReference, "read", identity),
      );
      if (reply.status !== 200) throw new DomainError("file_unavailable");
      const verified = await interruptible(
        validateBackupObject(descriptor, reply.body),
        controller.signal,
      );
      await authorize();
      if (controller.signal.aborted) throw new DomainError("retry_later");
      return new Response(verified.ciphertext, {
        headers: { ...headers, "Content-Type": "application/octet-stream" },
      });
    } catch (error) {
      const failure = fileServiceFailure(
        controller.signal.aborted ? new DomainError("retry_later") : error,
      );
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

export async function unavailableBackupDownloadHandler(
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
