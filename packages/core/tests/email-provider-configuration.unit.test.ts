import { expect, it } from "vitest";
import { DomainError } from "../src/primitives.js";
import {
  emailProviderConfigurationSchema,
  emailProviderSettingsSchema,
  emailProviderSettings,
  parseEmailProviderConfiguration,
} from "../src/email-provider-configuration.js";

const resend = {
  provider: "resend",
  sender: "sender@example.invalid",
  apiKey: "re_synthetic-key",
};
const smtp = {
  provider: "smtp",
  sender: "sender@example.invalid",
  host: "mail.example.invalid",
  port: 465,
  security: "tls",
  username: " synthetic-user ",
  password: " synthetic-password ",
};

it("preserves existing provider defaults, exact credentials and protected input isolation", () => {
  const parsed = parseEmailProviderConfiguration(smtp);
  expect(parsed).toEqual({ ...smtp, timeoutMs: 10000 });
  expect(Object.isFrozen(parsed)).toBe(true);
  expect(parsed).not.toBe(smtp);
  expect(parseEmailProviderConfiguration(resend)).toEqual({
    ...resend,
    timeoutMs: 10000,
  });
  expect(
    parseEmailProviderConfiguration({
      ...smtp,
      port: 2465,
      security: "starttls",
      timeoutMs: 1,
    }),
  ).toMatchObject({ port: 2465, security: "starttls", timeoutMs: 1 });
});

it("projects only explicit administrator metadata and rejects secret-expanded public shapes", () => {
  const publicSmtp = {
    provider: "smtp",
    sender: smtp.sender,
    host: smtp.host,
    port: 465,
    security: "tls",
    timeoutMs: 10000,
  };
  const publicResend = {
    provider: "resend",
    sender: resend.sender,
    timeoutMs: 10000,
  };
  expect(emailProviderSettings(smtp)).toEqual(publicSmtp);
  expect(emailProviderSettings(resend)).toEqual(publicResend);
  expect(Object.isFrozen(emailProviderSettings(smtp))).toBe(true);
  for (const settings of [publicSmtp, publicResend])
    for (const field of [
      "username",
      "password",
      "apiKey",
      "credentialDigest",
      "vaultId",
    ])
      expect(
        emailProviderSettingsSchema.safeParse({
          ...settings,
          [field]: "private",
        }).success,
      ).toBe(false);
  expect(() => emailProviderSettings({ ...resend, apiKey: "" })).toThrow(
    DomainError,
  );
});

it.each([
  null,
  {},
  { ...resend, provider: "other" },
  { ...resend, sender: "Sender@example.invalid" },
  { ...resend, sender: "invalid" },
  { ...resend, sender: "sender@example.invalid\nBcc: x@example.invalid" },
  { ...resend, apiKey: "short" },
  { ...resend, apiKey: "re_" + "x".repeat(254) },
  { ...resend, apiKey: "re_synthetic\n" },
  { ...resend, apiKey: "xx_synthetic" },
  { ...resend, timeoutMs: 0 },
  { ...resend, timeoutMs: 10001 },
  { ...resend, timeoutMs: 1.1 },
  { ...resend, timeoutMs: "1000" },
  { ...resend, endpoint: "https://example.invalid" },
  { ...smtp, host: "127.0.0.1" },
  { ...smtp, host: "localhost" },
  { ...smtp, host: "Mail.example.invalid" },
  { ...smtp, host: "-bad.example.invalid" },
  { ...smtp, host: "x".repeat(64) + ".example.invalid" },
  { ...smtp, host: "a.".repeat(127) + "invalid" },
  { ...smtp, port: 25 },
  { ...smtp, port: 587 },
  { ...smtp, port: 0 },
  { ...smtp, port: 65536 },
  { ...smtp, port: 465.1 },
  { ...smtp, security: "none" },
  { ...smtp, username: "" },
  { ...smtp, username: "x".repeat(1025) },
  { ...smtp, username: "user\rname" },
  { ...smtp, password: "" },
  { ...smtp, password: "x".repeat(4097) },
  { ...smtp, password: "synthetic\0password" },
  { ...smtp, apiKey: "re_unexpected" },
])(
  "refuses malformed provider input without returning credential-bearing diagnostics (%#)",
  (input) => {
    expect(emailProviderConfigurationSchema.safeParse(input).success).toBe(
      false,
    );
    try {
      parseEmailProviderConfiguration(input);
      throw new Error("Expected refusal");
    } catch (failure) {
      expect(failure).toBeInstanceOf(DomainError);
      expect(failure).toMatchObject({ code: "invalid_input" });
      expect(String(failure)).not.toContain("synthetic");
      expect(failure).not.toHaveProperty("issues");
    }
  },
);

it("accepts inclusive operational bounds and opaque non-control credentials without normalization", () => {
  for (const port of [1, 465, 2465, 65535])
    expect(
      emailProviderConfigurationSchema.safeParse({ ...smtp, port }).success,
    ).toBe(true);
  expect(
    parseEmailProviderConfiguration({
      ...smtp,
      username: "u".repeat(1024),
      password: "p".repeat(4096),
    }),
  ).toHaveProperty("password", "p".repeat(4096));
  expect(
    parseEmailProviderConfiguration({
      ...smtp,
      username: "usuário",
      password: " clave-é ",
    }),
  ).toMatchObject({ username: "usuário", password: " clave-é " });
});
