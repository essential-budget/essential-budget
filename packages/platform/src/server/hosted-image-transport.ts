import { boundedBody } from "../response-body.js";
import { interruptible } from "../async-request.js";
import { DomainError } from "@essential-budget/core/primitives";
import { IMAGE_MAX_BYTES } from "@essential-budget/core/images";
import {
  IMAGE_SIGNED_URL_SECONDS,
  imageObjectInput,
} from "@essential-budget/core/file-access";
import {
  imageVerificationSchema,
  imageCleanupFinishSchema,
} from "@essential-budget/core/files";
import {
  authenticatedFileUser,
  fileHttpFailure,
  hostedFileConfiguration,
  hostedFileDestination,
  hostedUserToken,
  storageDeletionFor,
  storedImageAbsent,
} from "./hosted-file-policy.js";
import type {
  ImageConfirmationPorts,
  SignedImageReadPorts,
  ImageCleanupPorts,
} from "./image-operations.js";

type FileFetch = (url: string, init: RequestInit) => Promise<Response>;
type Reply = { status: number; bytes: Uint8Array; mimeType: string };

export function createHostedImageTransport(
  input: unknown,
  effects: { fetch: FileFetch; now(): number },
) {
  const config = hostedFileConfiguration(input);
  async function request(
    path: string,
    method: "GET" | "POST" | "DELETE",
    body: unknown,
    token: string | null,
    maximum: number,
    mutation: boolean,
  ): Promise<Reply> {
    const url = hostedFileDestination(config.projectReference, path);
    const data = body === undefined ? undefined : JSON.stringify(body);
    if (data !== undefined && data.length > 8192)
      throw new DomainError("invalid_input");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    let responseForCleanup: Response | undefined;
    try {
      const response = await interruptible(
        effects
          .fetch(url, {
            method,
            headers: {
              apikey: token === null ? config.secretKey : config.publishableKey,
              Authorization: `Bearer ${token === null ? config.secretKey : token}`,
              ...(data === undefined
                ? {}
                : { "Content-Type": "application/json" }),
            },
            ...(data === undefined ? {} : { body: data }),
            redirect: "error",
            signal: controller.signal,
          })
          .then((received) => {
            // An injected or runtime transport may settle after the deadline.
            // Release its body even though the caller has already returned.
            if (controller.signal.aborted)
              void received.body?.cancel().catch(() => {});
            return received;
          }),
        controller.signal,
      );
      responseForCleanup = response;
      if (
        response.redirected ||
        response.url !== url ||
        (response.status >= 300 && response.status < 400)
      )
        throw new DomainError("file_unavailable");
      const bytes = await boundedBody(response, maximum, controller.signal);
      return {
        status: response.status,
        bytes,
        mimeType: response.headers.get("content-type") ?? "",
      };
    } catch {
      throw new DomainError(
        mutation ? "transport_outcome_unknown" : "retry_later",
      );
    } finally {
      clearTimeout(timer);
      controller.abort();
      // Header/redirect rejection can occur before a reader is acquired.
      if (responseForCleanup?.body && !responseForCleanup.body.locked)
        void responseForCleanup.body.cancel().catch(() => {});
    }
  }
  async function json(
    path: string,
    method: "GET" | "POST" | "DELETE",
    body: unknown,
    token: string | null,
    mutation: boolean,
  ): Promise<unknown> {
    const reply = await request(path, method, body, token, 65536, mutation);
    let value: unknown;
    try {
      value = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(reply.bytes),
      );
    } catch {
      throw new DomainError(
        mutation ? "transport_outcome_unknown" : "retry_later",
      );
    }
    if (reply.status < 200 || reply.status >= 300)
      throw fileHttpFailure(
        reply.status,
        value,
        mutation,
        token === null ? "service" : path === "/auth/v1/user" ? "auth" : "user",
      );
    return value;
  }
  const rpc = (
    name: string,
    body: unknown,
    token: string | null,
    mutation: boolean,
  ) => json(`/rest/v1/rpc/${name}`, "POST", body, token, mutation);
  async function forUser(inputToken: unknown): Promise<{
    confirmation: ImageConfirmationPorts;
    reading: SignedImageReadPorts;
  }> {
    const token = hostedUserToken(inputToken);
    authenticatedFileUser(
      await json("/auth/v1/user", "GET", undefined, token, false),
    );
    return {
      confirmation: {
        currentUser: {
          uploadAllowed: (objectId) =>
            rpc(
              "fn_image_upload_allowed",
              { object_name: imageObjectInput({ objectId }).objectId },
              token,
              false,
            ),
          confirm: (request) =>
            rpc(
              "fn_image_confirm",
              { request: imageObjectInput(request) },
              token,
              true,
            ),
        },
        storage: {
          download: async (objectId) => {
            const id = imageObjectInput({ objectId }).objectId;
            const reply = await request(
              `/storage/v1/object/authenticated/eb-images/${id}`,
              "GET",
              undefined,
              null,
              IMAGE_MAX_BYTES,
              false,
            );
            if (reply.status !== 200)
              throw fileHttpFailure(reply.status, null, false, "service");
            return { bytes: reply.bytes, mimeType: reply.mimeType };
          },
        },
        attest: (request) =>
          rpc(
            "fn_image_verify",
            { request: imageVerificationSchema.parse(request) },
            null,
            true,
          ),
      },
      reading: {
        currentUser: {
          pin: (request) =>
            rpc(
              "fn_image_pin",
              { request: imageObjectInput(request) },
              token,
              true,
            ),
          read: (request) =>
            rpc(
              "fn_image_read",
              { request: imageObjectInput(request) },
              token,
              false,
            ),
        },
        sign: (objectId, expiresIn) => {
          const id = imageObjectInput({ objectId }).objectId;
          if (expiresIn !== IMAGE_SIGNED_URL_SECONDS)
            throw new DomainError("invalid_input");
          return json(
            `/storage/v1/object/sign/eb-images/${id}`,
            "POST",
            { expiresIn },
            null,
            false,
          );
        },
        projectReference: config.projectReference,
        now: () => effects.now(),
      },
    };
  }
  const cleanup: ImageCleanupPorts = {
    reconcile: () => rpc("fn_image_cleanup_reconcile", {}, null, true),
    claim: () => rpc("fn_image_cleanup_claim", {}, null, true),
    remove: async (objectId) => {
      const id = imageObjectInput({ objectId }).objectId;
      storageDeletionFor(
        id,
        await json(
          "/storage/v1/object/eb-images",
          "DELETE",
          { prefixes: [id] },
          null,
          true,
        ),
      );
      const readback = await request(
        `/storage/v1/object/authenticated/eb-images/${id}`,
        "GET",
        undefined,
        null,
        65536,
        false,
      );
      let value: unknown;
      try {
        value = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(readback.bytes),
        );
      } catch {
        throw new DomainError("file_unavailable");
      }
      if (!storedImageAbsent(readback.status, value))
        throw new DomainError("file_unavailable");
    },
    finish: (request) =>
      rpc(
        "fn_image_cleanup_finish",
        { request: imageCleanupFinishSchema.parse(request) },
        null,
        true,
      ),
  };
  return { forUser, cleanup };
}
