import { afterEach, describe, expect, it, vi } from "vitest";
import { createResendEmailProvider } from "../src/server/email-resend.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  provider: "resend",
  sender: "sender@example.test",
  apiKey: "re_synthetic",
  timeoutMs: 100,
};
const delivery = {
  instanceId: id(1),
  actorId: id(2),
  requestId: id(3),
  to: "member@example.test",
  subject: "Invitación",
  text: "Synthetic invitation link",
};
const endpoint = "https://api.resend.com/emails";
function reply(body: unknown = { id: id(4) }, status = 200) {
  const result = Response.json(body, { status });
  Object.defineProperty(result, "url", { value: endpoint, configurable: true });
  return result;
}
afterEach(() => vi.useRealTimers());
describe("bounded Resend delivery", () => {
  it("captures configuration and effects and sends one plain-text message to the fixed destination", async () => {
    const input = { ...config },
      fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
        async () => reply(),
      ),
      effects = { fetch };
    const provider = createResendEmailProvider(input, effects);
    input.apiKey = "re_changed";
    effects.fetch = vi.fn(async () => reply({}, 500));
    const signal = new AbortController().signal;
    expect(await provider.send(delivery, signal)).toBe("accepted");
    expect(fetch).toHaveBeenCalledTimes(1);
    const call = fetch.mock.calls[0]!;
    expect(call[0]).toBe(endpoint);
    expect(call[1].redirect).toBe("error");
    expect(call[1].headers).toEqual({
      Authorization: "Bearer re_synthetic",
      "Content-Type": "application/json",
      "Idempotency-Key": `invitation/${id(1)}/${id(2)}/${id(3)}`,
    });
    expect(JSON.parse(String(call[1].body))).toEqual({
      from: config.sender,
      to: [delivery.to],
      subject: delivery.subject,
      text: delivery.text,
    });
    expect(call[1].signal?.aborted).toBe(true);
    expect(signal.aborted).toBe(false);
  });
  it.each([400, 401, 403, 429, 500, 409])(
    "never retries status %s",
    async (status) => {
      const fetch = vi.fn(async () =>
        reply(
          { name: status === 429 ? "rate_limit_exceeded" : "validation_error" },
          status,
        ),
      );
      expect(
        await createResendEmailProvider(config, { fetch }).send(
          delivery,
          new AbortController().signal,
        ),
      ).toBe([400, 401, 403, 429].includes(status) ? "rejected" : "unknown");
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each(["redirected", "origin", "status", "type", "json", "size", "utf8"])(
    "preserves uncertainty for invalid response %s",
    async (kind) => {
      let response = reply();
      if (kind === "redirected")
        Object.defineProperty(response, "redirected", { value: true });
      if (kind === "origin")
        Object.defineProperty(response, "url", {
          value: "https://other.example.test/emails",
        });
      if (kind === "status") response = reply({}, 302);
      if (kind === "type") response.headers.set("content-type", "text/html");
      if (["json", "size", "utf8"].includes(kind)) {
        response = new Response(
          kind === "utf8"
            ? new Uint8Array([255])
            : kind === "size"
              ? "x".repeat(16385)
              : "not json",
          { headers: { "content-type": "application/json" } },
        );
        Object.defineProperty(response, "url", { value: endpoint });
      }
      const fetch = vi.fn(async () => response);
      expect(
        await createResendEmailProvider(config, { fetch }).send(
          delivery,
          new AbortController().signal,
        ),
      ).toBe("unknown");
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it("does not call a provider for invalid input or pre-abort", async () => {
    const fetch = vi.fn(async () => reply()),
      provider = createResendEmailProvider(config, { fetch });
    await expect(
      provider.send({ ...delivery, html: "bad" }, new AbortController().signal),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(await provider.send(delivery, AbortSignal.abort())).toBe("unknown");
    expect(fetch).not.toHaveBeenCalled();
    expect(() =>
      createResendEmailProvider({ ...config, provider: "smtp" }, { fetch }),
    ).toThrow();
  });
  it("bounds stalled fetches and cancels late bodies", async () => {
    vi.useFakeTimers();
    let finish!: (r: Response) => void;
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const pending = createResendEmailProvider(config, { fetch }).send(
      delivery,
      new AbortController().signal,
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toBe("unknown");
    const cancel = vi.fn(),
      response = new Response(new ReadableStream({ cancel }));
    finish(response);
    await Promise.resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("cancels a stalled response body on caller abort and sanitizes transport exceptions", async () => {
    const cancel = vi.fn(),
      response = new Response(new ReadableStream({ cancel }), {
        headers: { "content-type": "application/json" },
      });
    Object.defineProperty(response, "url", { value: endpoint });
    const controller = new AbortController();
    const provider = createResendEmailProvider(config, {
      fetch: async () => response,
    });
    const pending = provider.send(delivery, controller.signal);
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    expect(await pending).toBe("unknown");
    expect(cancel).toHaveBeenCalled();
    expect(
      await createResendEmailProvider(config, {
        fetch: async () => {
          throw new Error(config.apiKey);
        },
      }).send(delivery, new AbortController().signal),
    ).toBe("unknown");
  });
});
