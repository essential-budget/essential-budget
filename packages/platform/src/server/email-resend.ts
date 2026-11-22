import { boundedBody } from "../response-body.js";
import { interruptible } from "../async-request.js";
import { requireServiceJson } from "./hosted-service-policy.js";
import { DomainError } from "@essential-budget/core/primitives";
import {
  emailProviderConfiguration,
  emailDelivery,
  emailDeliveryKey,
  emailResendOutcome,
  type EmailOutcome,
} from "./email-provider-policy.js";

const endpoint = "https://api.resend.com/emails";
/** One fixed-origin request. The application reservation, not provider retention, prevents replay. */
export function createResendEmailProvider(
  input: unknown,
  effects: { fetch(url: string, init: RequestInit): Promise<Response> },
) {
  const config = emailProviderConfiguration(input);
  if (config.provider !== "resend")
    throw new DomainError("capability_unavailable");
  const fetch = effects.fetch.bind(effects);
  return {
    async send(input: unknown, signal: AbortSignal): Promise<EmailOutcome> {
      const delivery = emailDelivery(input);
      const controller = new AbortController(),
        abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      const timer = setTimeout(abort, config.timeoutMs);
      let responseForCleanup: Response | undefined;
      try {
        if (controller.signal.aborted) return "unknown";
        const response = await interruptible(
          fetch(endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${config.apiKey}`,
              "Content-Type": "application/json",
              "Idempotency-Key": emailDeliveryKey(delivery),
            },
            body: JSON.stringify({
              from: config.sender,
              to: [delivery.to],
              subject: delivery.subject,
              text: delivery.text,
            }),
            redirect: "error",
            signal: controller.signal,
          }).then((received) => {
            if (controller.signal.aborted)
              void received.body?.cancel().catch(() => {});
            return received;
          }),
          controller.signal,
        );
        responseForCleanup = response;
        if (
          response.redirected ||
          response.url !== endpoint ||
          (response.status >= 300 && response.status < 400)
        )
          return "unknown";
        requireServiceJson(response.headers.get("content-type"));
        const bytes = await boundedBody(response, 16384, controller.signal);
        try {
          return emailResendOutcome(
            response.status,
            JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
          );
        } finally {
          bytes.fill(0);
        }
      } catch {
        return "unknown";
      } finally {
        clearTimeout(timer);
        controller.abort();
        signal.removeEventListener("abort", abort);
        if (responseForCleanup?.body && !responseForCleanup.body.locked)
          void responseForCleanup.body.cancel().catch(() => {});
      }
    },
  };
}
