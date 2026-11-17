import { DomainError } from "@essential-budget/core/primitives";
import { interruptible } from "./async-request.js";
import { boundedBody } from "./response-body.js";
import {
  provisioningManagementConfiguration,
  provisioningManagementCredential,
  requireProvisioningManagementResponse,
} from "./provisioning-management-policy.js";

/** One bounded Management exchange boundary, shared by reads and single-attempt creation. */
export function createProvisioningManagementHttp(
  configurationInput: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
) {
  const configuration = provisioningManagementConfiguration(configurationInput),
    fetch = effects.fetch.bind(effects);

  async function send(
    descriptor: {
      url: string;
      method: "GET" | "POST" | "PUT" | "PATCH";
      headers: Readonly<Record<string, string>>;
      body?: string | InstanceType<typeof FormData>;
    },
    signal: AbortSignal,
    expectedStatus: 200 | 201 | 204 = 200,
  ): Promise<unknown> {
    let received: Response | undefined;
    try {
      if (signal.aborted) throw new DomainError("cancelled");
      const response = await interruptible(
        fetch(descriptor.url, {
          method: descriptor.method,
          headers: descriptor.headers,
          ...(descriptor.body === undefined ? {} : { body: descriptor.body }),
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal,
        }).then((response) => {
          if (signal.aborted) void response.body?.cancel().catch(() => {});
          return response;
        }),
        signal,
      );
      received = response;
      if (
        response.redirected ||
        response.url !== descriptor.url ||
        (response.status >= 300 && response.status < 400)
      )
        throw new DomainError("capability_unavailable");
      requireProvisioningManagementResponse(
        response.status,
        response.headers.get("content-type"),
        expectedStatus,
      );
      if (expectedStatus === 204) {
        // Native browsers may expose an empty stream for a bodyless response.
        try {
          await boundedBody(response, 0, signal);
        } catch {
          throw new DomainError("capability_unavailable");
        }
        return null;
      }
      const bytes = await boundedBody(response, 2 * 1024 * 1024, signal);
      try {
        return JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        ) as unknown;
      } finally {
        bytes.fill(0);
      }
    } finally {
      if (received?.body && !received.body.locked)
        void received.body.cancel().catch(() => {});
    }
  }

  async function perform<T>(
    credentialInput: unknown,
    caller: AbortSignal,
    work: (
      credential: ReturnType<typeof provisioningManagementCredential>,
      signal: AbortSignal,
    ) => Promise<T>,
  ): Promise<T> {
    const credential = provisioningManagementCredential(credentialInput),
      cleanup = new AbortController(),
      timeout = AbortSignal.timeout(configuration.timeoutMs),
      signal = AbortSignal.any([caller, cleanup.signal, timeout]);
    try {
      const result = await work(credential, signal);
      if (signal.aborted) throw new DomainError("cancelled");
      return result;
    } catch (error) {
      if (caller.aborted) throw new DomainError("cancelled");
      if (timeout.aborted) throw new DomainError("retry_later");
      if (
        error instanceof DomainError &&
        [
          "invalid_input",
          "denied",
          "not_found",
          "retry_later",
          "capability_unavailable",
          "duplicate_request_mismatch",
          "recovery_required",
        ].includes(error.code)
      )
        throw new DomainError(error.code);
      throw new DomainError("retry_later");
    } finally {
      cleanup.abort();
    }
  }

  return { perform, send };
}
