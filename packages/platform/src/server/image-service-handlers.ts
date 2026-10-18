import { DomainError } from "@essential-budget/core/primitives";
import {
  imageServiceRequest,
  imageCleanupResultSchema,
  fileServiceFailure,
} from "@essential-budget/core/file-service";
import { boundedBody } from "./bounded-response.js";
import { createHostedImageTransport } from "./hosted-image-transport.js";
import { hostedFileConfiguration } from "./hosted-file-policy.js";
import {
  imageUserAuthorization,
  requireImageServiceKey,
  requireImageJson,
  emptyImageCleanupRequest,
} from "./image-handler-policy.js";
import {
  confirmStoredImage,
  readSignedImage,
  cleanImages,
} from "./image-operations.js";

type HttpEffects = Parameters<typeof createHostedImageTransport>[1];
const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
async function readRequest(
  request: Request,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    requireImageJson(request.headers.get("content-type"));
    const bytes = await boundedBody(request, 2048, controller.signal);
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new DomainError(
      controller.signal.aborted ? "retry_later" : "invalid_input",
    );
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (request.body && !request.body.locked)
      void request.body.cancel().catch(() => {});
  }
}

export function createImageUserHandler(
  input: unknown,
  effects: HttpEffects,
): (request: Request) => Promise<Response> {
  const config = hostedFileConfiguration(input);
  const transport = createHostedImageTransport(config, effects);
  return async (request) => {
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
      const command = imageServiceRequest(
        await readRequest(request, config.timeoutMs),
      );
      const ports = await transport.forUser(token);
      const object = { objectId: command.objectId };
      const result =
        command.operation === "confirm"
          ? await confirmStoredImage(object, ports.confirmation)
          : await readSignedImage(object, ports.reading);
      return Response.json(result, { headers });
    } catch (error) {
      const failure = fileServiceFailure(error);
      return Response.json(failure.body, { status: failure.status, headers });
    } finally {
      if (request.body && !request.body.locked)
        void request.body.cancel().catch(() => {});
    }
  };
}
export function createImageCleanupHandler(
  input: unknown,
  effects: HttpEffects,
): (request: Request) => Promise<Response> {
  const config = hostedFileConfiguration(input);
  const transport = createHostedImageTransport(config, effects);
  return async (request) => {
    // Service cleanup is never a browser CORS endpoint or a current-user action.
    const privateHeaders = { "Cache-Control": "no-store" };
    try {
      if (request.method !== "POST")
        return Response.json(
          fileServiceFailure(new DomainError("invalid_input")).body,
          { status: 405, headers: privateHeaders },
        );
      requireImageServiceKey(request.headers.get("apikey"), config.secretKey);
      emptyImageCleanupRequest(await readRequest(request, config.timeoutMs));
      const result = imageCleanupResultSchema.parse(
        await cleanImages(transport.cleanup),
      );
      return Response.json(result, { headers: privateHeaders });
    } catch (error) {
      const failure = fileServiceFailure(error);
      return Response.json(failure.body, {
        status: failure.status,
        headers: privateHeaders,
      });
    } finally {
      if (request.body && !request.body.locked)
        void request.body.cancel().catch(() => {});
    }
  };
}

export async function unavailableImageHandler(
  request: Request,
  caller: "user" | "service",
): Promise<Response> {
  const responseHeaders =
    caller === "user" ? headers : { "Cache-Control": "no-store" };
  try {
    if (caller === "user" && request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: responseHeaders });
    const failure = fileServiceFailure(
      new DomainError("capability_unavailable"),
    );
    return Response.json(failure.body, {
      status: failure.status,
      headers: responseHeaders,
    });
  } finally {
    if (request.body && !request.body.locked)
      void request.body.cancel().catch(() => {});
  }
}
