import { z } from "zod";
import { DomainError } from "./primitives.js";

const sender = z
  .email()
  .max(254)
  .refine((value) => value === value.toLowerCase());
const common = {
  sender,
  timeoutMs: z.number().int().min(1).max(10000).default(10000),
};
const resendSettings = z.strictObject({
  ...common,
  provider: z.literal("resend"),
});
const smtpSettings = z.strictObject({
  ...common,
  provider: z.literal("smtp"),
  host: z
    .string()
    .max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
  port: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .refine((value) => value !== 25 && value !== 587),
  security: z.enum(["tls", "starttls"]),
});

/** Current administrator metadata. Never contains provider credentials. */
export const emailProviderSettingsSchema = z.discriminatedUnion("provider", [
  resendSettings,
  smtpSettings,
]);
export type EmailProviderSettings = z.infer<typeof emailProviderSettingsSchema>;

/** Transient protected input. Never persist it in browser state or expose schema diagnostics. */
export const emailProviderConfigurationSchema = z.discriminatedUnion(
  "provider",
  [
    resendSettings.extend({
      apiKey: z
        .string()
        .min(8)
        .max(256)
        .regex(/^re_[A-Za-z0-9_-]+$/),
    }),
    smtpSettings.extend({
      username: z
        .string()
        .min(1)
        .max(1024)
        .regex(/^[^\p{Cc}]*$/u),
      password: z
        .string()
        .min(1)
        .max(4096)
        .regex(/^[^\p{Cc}]*$/u),
    }),
  ],
);
export type EmailProviderConfiguration = z.infer<
  typeof emailProviderConfigurationSchema
>;

export function parseEmailProviderConfiguration(input: unknown) {
  const parsed = emailProviderConfigurationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze(parsed.data);
}

/** Explicit projection prevents credentials from entering settings, receipts or recovery records. */
export function emailProviderSettings(
  input: unknown,
): Readonly<EmailProviderSettings> {
  const value = parseEmailProviderConfiguration(input);
  const common = {
    provider: value.provider,
    sender: value.sender,
    timeoutMs: value.timeoutMs,
  };
  return Object.freeze(
    emailProviderSettingsSchema.parse(
      value.provider === "smtp"
        ? {
            ...common,
            host: value.host,
            port: value.port,
            security: value.security,
          }
        : common,
    ),
  );
}
