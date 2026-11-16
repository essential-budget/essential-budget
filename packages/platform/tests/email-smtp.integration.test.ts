import { afterEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import {
  createSmtpEmailProvider,
  type SmtpEmailEffects,
} from "../src/server/email-smtp.js";
import { syntheticSmtpServer } from "./email-smtp-fixture.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  provider: "smtp",
  sender: "sender@example.test",
  host: "smtp.example.test",
  port: 465,
  security: "tls",
  username: "synthetic-user",
  password: "synthetic-password",
  timeoutMs: 5000,
};
const delivery = {
  instanceId: id(1),
  actorId: id(2),
  requestId: id(3),
  to: "member@example.test",
  subject: "Invitation",
  text: "Synthetic invitation\n.local text",
};
const servers: Awaited<ReturnType<typeof syntheticSmtpServer>>[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});
async function setup(
  options: Parameters<typeof syntheticSmtpServer>[0] = {},
  trusted = true,
  configuration: { host?: string; timeoutMs?: number } = {},
) {
  const server = await syntheticSmtpServer(options);
  servers.push(server);
  const captured: SMTPTransport.Options[] = [];
  const resolve = vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]);
  const effects: SmtpEmailEffects = {
    resolve,
    createTransport(options) {
      captured.push(options);
      return nodemailer.createTransport({
        ...options,
        host: "127.0.0.1",
        port: server.port,
        tls: { ...options.tls, ...(trusted ? { ca: server.cert } : {}) },
      });
    },
  };
  return {
    server,
    captured,
    resolve,
    provider: createSmtpEmailProvider(
      {
        ...config,
        ...configuration,
        security: options.starttls ? "starttls" : "tls",
      },
      effects,
    ),
  };
}
describe("encrypted SMTP provider", () => {
  it.each([false, true])(
    "submits one real local MIME message with encrypted credentials, STARTTLS=%s",
    async (starttls) => {
      const h = await setup({ starttls });
      expect(
        await h.provider.send(delivery, new AbortController().signal),
      ).toBe("accepted");
      expect(h.resolve).toHaveBeenCalledExactlyOnceWith(config.host);
      expect(h.captured).toHaveLength(1);
      expect(h.captured[0]).toMatchObject({
        host: "8.8.8.8",
        port: 465,
        secure: !starttls,
        requireTLS: true,
        opportunisticTLS: false,
        ignoreTLS: false,
        pool: false,
        logger: false,
        debug: false,
        name: "essential-budget.invalid",
        disableFileAccess: true,
        disableUrlAccess: true,
        tls: {
          servername: config.host,
          rejectUnauthorized: true,
          minVersion: "TLSv1.2",
        },
      });
      expect(h.server.messages).toHaveLength(1);
      const message = h.server.messages[0]!;
      expect(message).toContain("To: member@example.test");
      expect(message).toContain("Content-Type: text/plain");
      expect(message).toContain("Subject: Invitation");
      expect(message).not.toContain(config.password);
      expect(h.server.commands.filter((line) => line === "DATA")).toHaveLength(
        1,
      );
      const auth = h.server.commands.findIndex((line) =>
        line.startsWith("AUTH"),
      );
      expect(auth).toBeGreaterThan(0);
      if (starttls)
        expect(h.server.commands.indexOf("STARTTLS")).toBeLessThan(auth);
    },
  );
  it.each([
    "auth-rejected",
    "recipient-rejected",
    "data-rejected",
    "disconnect",
  ] as const)(
    "preserves provider outcome %s without replay",
    async (outcome) => {
      const h = await setup({ outcome });
      expect(
        await h.provider.send(delivery, new AbortController().signal),
      ).toBe(outcome === "disconnect" ? "unknown" : "rejected");
      expect(h.captured).toHaveLength(1);
      expect(h.server.messages.length).toBeLessThanOrEqual(1);
    },
  );
  it("refuses untrusted certificates before authentication", async () => {
    const h = await setup({}, false);
    expect(await h.provider.send(delivery, new AbortController().signal)).toBe(
      "unknown",
    );
    expect(h.server.commands.some((line) => line.startsWith("AUTH"))).toBe(
      false,
    );
    expect(h.server.messages).toHaveLength(0);
  });
  it("verifies the configured hostname even when the certificate issuer is trusted", async () => {
    const h = await setup({}, true, { host: "other.example.test" });
    expect(await h.provider.send(delivery, new AbortController().signal)).toBe(
      "unknown",
    );
    expect(h.server.commands.some((line) => line.startsWith("AUTH"))).toBe(
      false,
    );
    expect(h.server.messages).toHaveLength(0);
  });
  it("closes a stalled actual submission at the provider deadline", async () => {
    const h = await setup({ outcome: "stall" }, true, { timeoutMs: 500 });
    expect(await h.provider.send(delivery, new AbortController().signal)).toBe(
      "unknown",
    );
    await vi.waitFor(() => expect(h.server.sockets.size).toBe(0));
    expect(h.server.messages).toHaveLength(1);
    expect(h.captured).toHaveLength(1);
  });
  it("refuses missing STARTTLS before releasing credentials", async () => {
    const h = await setup({ starttls: true, outcome: "no-tls" });
    expect(await h.provider.send(delivery, new AbortController().signal)).toBe(
      "unknown",
    );
    expect(h.server.commands.some((line) => line.startsWith("AUTH"))).toBe(
      false,
    );
    expect(h.server.messages).toHaveLength(0);
  });
  it("closes an actual in-flight SMTP submission on cancellation without resending", async () => {
    const h = await setup({ outcome: "stall" }),
      controller = new AbortController();
    const pending = h.provider.send(delivery, controller.signal);
    await vi.waitFor(() => expect(h.server.messages).toHaveLength(1));
    controller.abort();
    expect(await pending).toBe("unknown");
    await vi.waitFor(() => expect(h.server.sockets.size).toBe(0));
    expect(h.captured).toHaveLength(1);
  });
  it("never creates a transport for private DNS, invalid input, or pre-abort", async () => {
    const createTransport = vi.fn(),
      resolve = vi.fn(async () => [{ address: "127.0.0.1", family: 4 }]);
    const provider = createSmtpEmailProvider(config, {
      createTransport,
      resolve,
    });
    expect(await provider.send(delivery, new AbortController().signal)).toBe(
      "unknown",
    );
    expect(createTransport).not.toHaveBeenCalled();
    await expect(
      provider.send({ ...delivery, to: "bad" }, new AbortController().signal),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(await provider.send(delivery, AbortSignal.abort())).toBe("unknown");
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(() =>
      createSmtpEmailProvider(
        { provider: "resend", sender: config.sender, apiKey: "re_synthetic" },
        { createTransport, resolve },
      ),
    ).toThrow();
  });
  it("bounds stalled DNS and ignores late resolution", async () => {
    vi.useFakeTimers();
    let finish!: (value: unknown) => void;
    const createTransport = vi.fn(),
      resolve = vi.fn(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    const pending = createSmtpEmailProvider(
      { ...config, timeoutMs: 100 },
      { createTransport, resolve },
    ).send(delivery, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toBe("unknown");
    finish([{ address: "8.8.8.8", family: 4 }]);
    await Promise.resolve();
    expect(createTransport).not.toHaveBeenCalled();
  });
  it("captures effects/configuration and closes after send failure", async () => {
    const close = vi.fn(),
      sendMail = vi.fn(async () => {
        throw new Error("sensitive SMTP diagnostic");
      });
    const options: SMTPTransport.Options[] = [],
      effects = {
        resolve: async () => [{ address: "8.8.8.8", family: 4 }],
        createTransport: (option: SMTPTransport.Options) => {
          options.push(option);
          return { close, sendMail };
        },
      },
      input = { ...config };
    const provider = createSmtpEmailProvider(input, effects);
    input.password = "changed";
    effects.createTransport = () => {
      throw new Error("changed");
    };
    expect(await provider.send(delivery, new AbortController().signal)).toBe(
      "unknown",
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(options[0]?.auth?.pass).toBe(config.password);
    expect(sendMail.mock.calls).toHaveLength(1);
  });
});
