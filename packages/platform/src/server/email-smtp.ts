import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import type { SendMailOptions } from "nodemailer";
import { lookup } from "node:dns/promises";
import { DomainError } from "@essential-budget/core/primitives";
import { interruptible } from "../async-request.js";
import {
  emailProviderConfiguration,
  emailDelivery,
  emailSmtpAddress,
  emailSmtpOutcome,
  emailSmtpFailure,
  type EmailOutcome,
} from "./email-provider-policy.js";

type SmtpEmailTransport = {
  sendMail(input: SendMailOptions): Promise<unknown>;
  close(): void;
};
export type SmtpEmailEffects = {
  resolve(host: string): Promise<unknown>;
  createTransport(options: SMTPTransport.Options): SmtpEmailTransport;
};
/** Effects are injected only by server composition, never accepted from deployment JSON or clients. */
export function createSmtpEmailProvider(
  input: unknown,
  effects: SmtpEmailEffects = {
    resolve: (host) => lookup(host, { all: true, verbatim: true }),
    createTransport: (options) => nodemailer.createTransport(options),
  },
) {
  const config = emailProviderConfiguration(input);
  if (config.provider !== "smtp")
    throw new DomainError("capability_unavailable");
  const resolve = effects.resolve.bind(effects),
    createTransport = effects.createTransport.bind(effects);
  return {
    async send(input: unknown, signal: AbortSignal): Promise<EmailOutcome> {
      const delivery = emailDelivery(input),
        controller = new AbortController(),
        abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      const timer = setTimeout(abort, config.timeoutMs);
      let transport: SmtpEmailTransport | undefined;
      try {
        if (controller.signal.aborted) return "unknown";
        const destination = emailSmtpAddress(
          await interruptible(resolve(config.host), controller.signal),
        );
        if (controller.signal.aborted) return "unknown";
        transport = createTransport({
          host: destination.address,
          port: config.port,
          secure: config.security === "tls",
          requireTLS: true,
          opportunisticTLS: false,
          ignoreTLS: false,
          tls: {
            servername: config.host,
            rejectUnauthorized: true,
            minVersion: "TLSv1.2",
          },
          auth: { user: config.username, pass: config.password },
          forceAuth: true,
          name: "essential-budget.invalid",
          pool: false,
          connectionTimeout: config.timeoutMs,
          greetingTimeout: config.timeoutMs,
          socketTimeout: config.timeoutMs,
          dnsTimeout: config.timeoutMs,
          logger: false,
          debug: false,
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        const result = await interruptible(
          transport.sendMail({
            from: { name: "", address: config.sender },
            to: [{ name: "", address: delivery.to }],
            envelope: { from: config.sender, to: [delivery.to] },
            subject: delivery.subject,
            text: delivery.text,
            messageId: `<${delivery.instanceId}.${delivery.actorId}.${delivery.requestId}@essential-budget.invalid>`,
            disableFileAccess: true,
            disableUrlAccess: true,
            signal: controller.signal,
          }),
          controller.signal,
        );
        return emailSmtpOutcome(delivery.to, result);
      } catch (error) {
        return emailSmtpFailure(error);
      } finally {
        clearTimeout(timer);
        controller.abort();
        signal.removeEventListener("abort", abort);
        transport?.close();
      }
    },
  };
}
