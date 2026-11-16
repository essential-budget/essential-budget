import { describe, expect, it } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import {
  emailProviderConfiguration,
  emailDelivery,
  emailDeliveryKey,
  emailSmtpAddress,
  emailResendOutcome,
  emailSmtpOutcome,
  emailSmtpFailure,
} from "../src/server/email-provider-policy.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const resend = {
  provider: "resend",
  sender: "sender@example.test",
  apiKey: "re_synthetic",
};
const smtp = {
  provider: "smtp",
  sender: resend.sender,
  host: "smtp.example.test",
  port: 465,
  security: "tls",
  username: "synthetic",
  password: "synthetic password",
};
const delivery = {
  instanceId: id(1),
  actorId: id(2),
  requestId: id(3),
  to: "member@example.test",
  subject: "Invitation",
  text: "Synthetic invitation",
};
describe("protected email provider policy", () => {
  it("captures strictly validated deployment configuration with an operational deadline", () => {
    for (const input of [
      resend,
      smtp,
      { ...smtp, security: "starttls", port: 2525, timeoutMs: 100 },
    ]) {
      const result = emailProviderConfiguration(input);
      expect(result).toEqual({
        ...input,
        timeoutMs: "timeoutMs" in input ? input.timeoutMs : 10000,
      });
      expect(Object.isFrozen(result)).toBe(true);
      expect(result).not.toBe(input);
    }
  });
  it.each([
    null,
    {},
    { ...resend, apiKey: "secret\r\nheader" },
    { ...resend, sender: "Sender <sender@example.test>" },
    { ...resend, sender: "UPPER@example.test" },
    { ...resend, url: "https://other.example.test" },
    { ...smtp, port: 25 },
    { ...smtp, port: 587 },
    { ...smtp, port: 0 },
    { ...smtp, port: 65536 },
    { ...smtp, host: "127.0.0.1" },
    { ...smtp, host: "localhost" },
    { ...smtp, host: "smtp.example.test/path" },
    { ...smtp, host: "smtp.example.test." },
    { ...smtp, security: "plain" },
    { ...smtp, tls: { rejectUnauthorized: false } },
    { ...smtp, username: "a\nb" },
    { ...smtp, password: "a\0b" },
    { ...smtp, password: "" },
    { ...resend, timeoutMs: 0 },
    { ...resend, timeoutMs: 10001 },
    { ...resend, timeoutMs: 1.5 },
  ])("refuses invalid configuration without exposing it: %#", (input) => {
    try {
      emailProviderConfiguration(input);
      expect.fail("accepted");
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect(error).toMatchObject({ code: "capability_unavailable" });
      expect(String(error)).not.toContain("secret");
    }
  });
  it("validates immutable plain-text delivery and scopes provider deduplication across instance/actor/request", () => {
    const result = emailDelivery(delivery);
    expect(result).toEqual(delivery);
    expect(result).not.toBe(delivery);
    expect(Object.isFrozen(result)).toBe(true);
    expect(emailDeliveryKey(delivery)).toBe(
      `invitation/${id(1)}/${id(2)}/${id(3)}`,
    );
    for (const key of ["instanceId", "actorId", "requestId"])
      expect(emailDeliveryKey({ ...delivery, [key]: id(9) })).not.toBe(
        emailDeliveryKey(delivery),
      );
  });
  it.each([
    null,
    { ...delivery, html: "<p>test</p>" },
    { ...delivery, to: "a@example.test,b@example.test" },
    { ...delivery, to: "A@example.test" },
    { ...delivery, subject: "Title\r\nBcc:other@example.test" },
    { ...delivery, subject: "Title\u202e" },
    { ...delivery, text: "a\0b" },
    { ...delivery, text: "x".repeat(16385) },
    { ...delivery, actorId: "bad" },
  ])("rejects malformed or expanded delivery: %#", (input) => {
    expect(() => emailDelivery(input)).toThrow(DomainError);
  });
  it.each([
    { address: "8.8.8.8", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ])("pins a canonical public address: $address", (address) => {
    const result = emailSmtpAddress([address]);
    expect(result).toEqual(address);
    expect(result).not.toBe(address);
    expect(Object.isFrozen(result)).toBe(true);
  });
  it.each(
    [
      [],
      null,
      [{ address: "8.8.8.8", family: 6 }],
      [{ address: "2606:4700:4700::1111", family: 4 }],
      [{ address: "2606:4700:4700::1111%eth0", family: 6 }],
      [{ address: "2606:4700:4700:0:0:0:0:1111", family: 6 }],
      ...[
        "127.0.0.1",
        "10.0.0.1",
        "169.254.169.254",
        "172.16.0.1",
        "192.168.1.1",
        "100.64.0.1",
        "0.0.0.0",
        "224.0.0.1",
        "198.18.0.1",
        "192.0.2.1",
        "203.0.113.1",
        "240.0.0.1",
        "8.8.8.999",
        "010.0.0.1",
      ].map((address) => [{ address, family: 4 }]),
      ...[
        "::1",
        "::ffff:8.8.8.8",
        "fc00::1",
        "fe80::1",
        "ff02::1",
        "64:ff9b::808:808",
        "2002:808:808::1",
        "2001:db8::1",
        "4000::1",
        "3fff::1",
      ].map((address) => [{ address, family: 6 }]),
      [
        { address: "8.8.8.8", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ],
    ].map((input) => ({ input })),
  )(
    "refuses nonpublic, mixed, invalid or noncanonical answers: %#",
    ({ input }) => {
      expect(() => emailSmtpAddress(input)).toThrow(DomainError);
    },
  );
  it("accepts only positive provider proof", () => {
    expect(emailResendOutcome(200, { id: id(1) })).toBe("accepted");
    for (const [status, body] of [
      [200, { id: "bad" }],
      [201, { id: id(1) }],
      [500, { name: "validation_error" }],
      [409, { name: "concurrent_idempotent_requests" }],
      [400, {}],
      [400, { name: "unrecognized" }],
    ] as const)
      expect(emailResendOutcome(status, body)).toBe("unknown");
    for (const [status, name] of [
      [400, "validation_error"],
      [401, "missing_api_key"],
      [403, "invalid_permission"],
      [422, "missing_required_field"],
      [429, "rate_limit_exceeded"],
    ] as const)
      expect(
        emailResendOutcome(status, { name, message: "sensitive diagnostic" }),
      ).toBe("rejected");
  });
  it("accepts exactly the intended SMTP recipient and final positive response", () => {
    const result = {
      accepted: [delivery.to],
      rejected: [],
      response: "250 queued",
    };
    expect(emailSmtpOutcome(delivery.to, result)).toBe("accepted");
    for (const value of [
      null,
      { ...result, accepted: ["other@example.test"] },
      { ...result, rejected: [delivery.to] },
      { ...result, response: "550 rejected" },
      { ...result, accepted: [] },
    ])
      expect(emailSmtpOutcome(delivery.to, value)).toBe("unknown");
  });
  it("uses structured negative SMTP replies and never parses raw error messages", () => {
    expect(
      emailSmtpFailure({
        responseCode: 550,
        command: "DATA",
        message: "private",
      }),
    ).toBe("rejected");
    expect(emailSmtpFailure({ responseCode: 450, command: "RCPT TO" })).toBe(
      "rejected",
    );
    for (const error of [
      new Error("550 rejected"),
      { responseCode: 250, command: "DATA" },
      { responseCode: 550, command: "unknown" },
      { code: "ETIMEDOUT" },
    ])
      expect(emailSmtpFailure(error)).toBe("unknown");
  });
});
