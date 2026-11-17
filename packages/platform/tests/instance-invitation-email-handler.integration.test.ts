import { afterEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import { syntheticSmtpServer } from "./email-smtp-fixture.js";
import {
  createInstanceInvitationEmailHandler,
  unavailableInstanceInvitationEmailHandler,
} from "../src/server/instance-invitation-email-handler.js";
import {
  emailConfig as config,
  emailService as service,
  emailRequest as body,
  emailIdentity as identity,
  emailAttempt as attempt,
  emailReceipt as receipt,
  emailUrls as urls,
  emailReply as reply,
  emailHttpRequest as request,
  emailId as id,
} from "./instance-invitation-email-handler-fixture.js";
function setup(
  override?: (
    url: string,
    init: RequestInit,
  ) => Response | undefined | Promise<Response | undefined>,
) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const custom = await override?.(url, init);
    if (custom) return custom;
    if (url === urls.identity) return reply(url, identity);
    if (url === urls.reserve) return reply(url, attempt);
    if (url === urls.ready) return reply(url, true);
    if (url === urls.configuration)
      return reply(url, { version: 0, configuration: null });
    if (url === urls.provider) return reply(url, { id: id(8) });
    if (url === urls.finish)
      return reply(url, {
        ...receipt,
        state: JSON.parse(String(init.body)).request.state,
        completedAt: "2026-11-15T12:00:01.000Z",
      });
    throw new Error("Unexpected synthetic email destination");
  });
  const effects = { fetch, now: () => Date.parse(receipt.attemptedAt) },
    handler = createInstanceInvitationEmailHandler(config, effects);
  return { fetch, effects, handler };
}
afterEach(() => vi.useRealTimers());
describe("protected invitation email handler", () => {
  it("allows preflight for unavailable configuration so the browser can read the structured refusal", async () => {
    const handler: (request: Request) => Promise<Response> =
      unavailableInstanceInvitationEmailHandler;
    const preflight = await handler(
      new Request(urls.identity, { method: "OPTIONS" }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    const response = await handler(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: "capability_unavailable",
    });
  });
  it("selects configured SMTP and commits one real encrypted synthetic submission", async () => {
    const server = await syntheticSmtpServer();
    try {
      const h = setup();
      const handler = createInstanceInvitationEmailHandler(
        {
          ...config,
          provider: {
            provider: "smtp",
            sender: config.provider.sender,
            host: "smtp.example.test",
            port: 465,
            security: "tls",
            username: "synthetic",
            password: "synthetic password",
            timeoutMs: 3000,
          },
        },
        {
          ...h.effects,
          smtp: {
            resolve: async () => [{ address: "8.8.8.8", family: 4 }],
            createTransport: (options) =>
              nodemailer.createTransport({
                ...options,
                host: "127.0.0.1",
                port: server.port,
                tls: { ...options.tls, ca: server.cert },
              }),
          },
        },
      );
      const response = await handler(request());
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ state: "accepted" });
      expect(server.messages).toHaveLength(1);
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
        urls.identity,
        urls.reserve,
        urls.ready,
        urls.configuration,
        urls.finish,
      ]);
    } finally {
      await server.close();
    }
  });
  it("validates the current self identity, reserves once, sends and returns only the committed public receipt", async () => {
    const h = setup(),
      response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ...receipt,
      state: "accepted",
      completedAt: "2026-11-15T12:00:01.000Z",
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
      urls.identity,
      urls.reserve,
      urls.ready,
      urls.configuration,
      urls.provider,
      urls.finish,
    ]);
    const [self, reserve, ready, configuration, send, finish] =
      h.fetch.mock.calls;
    expect(self?.[1].headers).toMatchObject({
      apikey: service.publishableKey,
      Authorization: "Bearer synthetic.user.signature",
    });
    for (const call of [reserve, ready, configuration, finish]) {
      expect(call?.[1].headers).toMatchObject({ apikey: service.secretKey });
      expect(String(call?.[1].body)).not.toContain(body.token);
    }
    const reserved = JSON.parse(String(reserve?.[1].body)).request;
    expect(reserved).toMatchObject({
      actorId: identity.actorId,
      instanceId: identity.instanceId,
      sessionId: identity.sessionId,
      intent: { recipient: body.recipient, language: "en" },
    });
    expect(reserved.intent.tokenDigest).toMatch(/^[a-f0-9]{64}$/);
    const sent = JSON.parse(String(send?.[1].body));
    expect(sent.from).toBe(config.provider.sender);
    expect(sent.to).toEqual([body.recipient]);
    expect(sent.text).toContain(config.appOrigin + "/#join=");
    expect(sent.text).toContain(body.token);
    expect(sent).not.toHaveProperty("html");
    expect(JSON.parse(String(finish?.[1].body)).request).toMatchObject({
      attemptToken: attempt.attemptToken,
      state: "accepted",
    });
    for (const [, init] of h.fetch.mock.calls) {
      expect(init.redirect).toBe("error");
      expect(init.signal?.aborted).toBe(true);
    }
  });
  it.each(["attempting", "accepted", "rejected", "unknown"])(
    "returns original %s without another provider attempt",
    async (state) => {
      const original = {
        ...receipt,
        state,
        completedAt: state === "attempting" ? null : "2026-11-15T12:00:01.000Z",
      };
      const h = setup((url) =>
          url === urls.reserve
            ? reply(url, { dispatch: false, receipt: original })
            : undefined,
        ),
        response = await h.handler(request());
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(original);
      expect(h.fetch.mock.calls.map(([url]) => url)).toEqual([
        urls.identity,
        urls.reserve,
      ]);
    },
  );
  it.each([
    null,
    { ...body, actorId: id(9) },
    { ...body, sender: "other@example.test" },
    { ...body, token: "bad" },
    { ...body, recipient: "first@example.test,second@example.test" },
  ])(
    "refuses malformed or injected input without effects: %#",
    async (input) => {
      const h = setup(),
        response = await h.handler(request(input));
      expect(response.status).toBe(400);
      expect(h.fetch).not.toHaveBeenCalled();
    },
  );
  it("handles preflight, wrong method, absent authorization and content type before effects", async () => {
    const h = setup();
    expect(
      (await h.handler(new Request(urls.identity, { method: "OPTIONS" })))
        .status,
    ).toBe(204);
    expect((await h.handler(new Request(urls.identity))).status).toBe(405);
    expect(
      (
        await h.handler(
          request(body, { headers: { "content-type": "application/json" } }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await h.handler(
          request(body, {
            headers: { authorization: "Bearer synthetic.user.signature" },
          }),
        )
      ).status,
    ).toBe(400);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(
      (await unavailableInstanceInvitationEmailHandler(request())).status,
    ).toBe(503);
  });
  it.each([
    "identity-denied",
    "identity-malformed",
    "reserve-denied",
    "reserve-malformed",
    "reserve-foreign",
    "reserve-private-extra",
  ])("does not send after %s", async (kind) => {
    const h = setup((url) => {
      if (kind === "identity-denied" && url === urls.identity)
        return reply(url, { code: "42501", message: "EB_DENIED" }, 403);
      if (kind === "identity-malformed" && url === urls.identity)
        return reply(url, {});
      if (url !== urls.reserve) return;
      if (kind === "reserve-denied")
        return reply(url, { code: "42501", message: "EB_DENIED" }, 403);
      if (kind === "reserve-malformed") return reply(url, {});
      if (kind === "reserve-foreign")
        return reply(url, {
          ...attempt,
          receipt: { ...receipt, actorId: id(9) },
        });
      if (kind === "reserve-private-extra")
        return reply(url, {
          dispatch: false,
          receipt,
          attemptToken: attempt.attemptToken,
        });
    });
    const response = await h.handler(request());
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(
      h.fetch.mock.calls.some(
        ([url]) => url === urls.provider || url === urls.finish,
      ),
    ).toBe(false);
    expect(await response.text()).not.toContain(attempt.attemptToken);
  });
  it.each(["rejected", "unknown"])(
    "commits provider %s without exposing raw diagnostics",
    async (state) => {
      const h = setup((url) =>
        url === urls.provider
          ? reply(
              url,
              { name: "validation_error", message: config.provider.apiKey },
              state === "rejected" ? 400 : 500,
            )
          : undefined,
      );
      const response = await h.handler(request());
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ state });
      expect(
        h.fetch.mock.calls.filter(([url]) => url === urls.provider),
      ).toHaveLength(1);
    },
  );
  it.each(["reserve", "finish"] as const)(
    "keeps a lost %s response uncertain and never resends",
    async (stage) => {
      const h = setup((url) => {
        if (url === urls[stage])
          throw new Error("private transport diagnostic");
        return undefined;
      });
      const response = await h.handler(request());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(
        h.fetch.mock.calls.filter(([url]) => url === urls.provider),
      ).toHaveLength(stage === "reserve" ? 0 : 1);
    },
  );
  it.each(["wrong-state", "wrong-time", "bad-body", "failure"])(
    "preserves uncertainty for %s completion",
    async (kind) => {
      const h = setup((url) =>
        url === urls.finish
          ? reply(
              url,
              kind === "bad-body"
                ? {}
                : {
                    ...receipt,
                    state: kind === "wrong-state" ? "unknown" : "accepted",
                    attemptedAt:
                      kind === "wrong-time"
                        ? "2026-11-15T12:00:00.001Z"
                        : receipt.attemptedAt,
                    completedAt: "2026-11-15T12:00:01.000Z",
                  },
              kind === "failure" ? 403 : 200,
            )
          : undefined,
      );
      const response = await h.handler(request());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(
        h.fetch.mock.calls.filter(([url]) => url === urls.provider),
      ).toHaveLength(1);
    },
  );
  it("records rejection if the invitation expires before message construction", async () => {
    const h = setup();
    const handler = createInstanceInvitationEmailHandler(config, {
      fetch: h.fetch,
      now: () => Date.parse(attempt.invitation.expiresAt),
    });
    const response = await handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: "rejected" });
    expect(h.fetch.mock.calls.some(([url]) => url === urls.provider)).toBe(
      false,
    );
  });
  it("still records an uncertain original after the caller aborts during sending", async () => {
    const controller = new AbortController();
    const h = setup((url) => {
      if (url === urls.provider) controller.abort();
      return undefined;
    });
    const response = await h.handler(
      request(body, { signal: controller.signal }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: "unknown" });
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.finish),
    ).toHaveLength(1);
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.provider),
    ).toHaveLength(1);
  });
  it("bounds finish separately after sending and never substitutes an uncommitted receipt", async () => {
    vi.useFakeTimers();
    const h = setup((url) =>
      url === urls.finish ? new Promise<Response>(() => {}) : undefined,
    );
    const pending = h.handler(request());
    await vi.advanceTimersByTimeAsync(100);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.provider),
    ).toHaveLength(1);
  });
  it("captures the configured clock and effects before later caller replacement", async () => {
    const h = setup();
    h.effects.now = () => Number.NaN;
    h.effects.fetch = vi.fn(async () => reply(urls.identity, {}, 500));
    const response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: "accepted" });
  });
  it("uses saved provider credentials and reviewed context with the captured project identity", async () => {
    const selected = {
      connectionId: id(90),
      groupName: "Saved group",
      appOrigin: "https://saved.example.test",
      provider: {
        ...config.provider,
        sender: "saved@example.test",
        apiKey: "re_saved",
      },
    };
    const h = setup((url) =>
      url === urls.configuration
        ? reply(url, { version: 3, configuration: selected })
        : undefined,
    );
    expect(await (await h.handler(request())).json()).toMatchObject({
      state: "accepted",
    });
    const read = h.fetch.mock.calls.find(
      ([url]) => url === urls.configuration,
    )!;
    expect(JSON.parse(String(read[1].body))).toEqual({
      request: {
        authority: {
          actorId: identity.actorId,
          instanceId: identity.instanceId,
          sessionId: identity.sessionId,
        },
        requestId: body.requestId,
        attemptToken: attempt.attemptToken,
      },
    });
    const send = h.fetch.mock.calls.find(([url]) => url === urls.provider)!;
    expect(new Headers(send[1].headers).get("authorization")).toBe(
      "Bearer re_saved",
    );
    const message = JSON.parse(String(send[1].body));
    expect(message.from).toBe("saved@example.test");
    expect(message.text).toContain("https://saved.example.test/#join=");
    expect(message.text).toContain(service.projectReference);
  });
  it("runs with service environment alone after settings have been saved", async () => {
    const h = setup((url) =>
      url === urls.configuration
        ? reply(url, {
            version: 1,
            configuration: {
              connectionId: config.connection.id,
              groupName: config.connection.name,
              appOrigin: config.appOrigin,
              provider: config.provider,
            },
          })
        : undefined,
    );
    const handler = createInstanceInvitationEmailHandler(
      { service },
      h.effects,
    );
    expect(await (await handler(request())).json()).toMatchObject({
      state: "accepted",
    });
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.provider),
    ).toHaveLength(1);
  });
  it("records a rejected original without sending when neither saved nor deployment settings exist", async () => {
    const h = setup(),
      handler = createInstanceInvitationEmailHandler({ service }, h.effects);
    expect(await (await handler(request())).json()).toMatchObject({
      state: "rejected",
    });
    expect(h.fetch.mock.calls.some(([url]) => url === urls.provider)).toBe(
      false,
    );
    expect(
      h.fetch.mock.calls.filter(([url]) => url === urls.finish),
    ).toHaveLength(1);
  });
  it.each([
    { version: 2, configuration: null },
    null,
    { version: 0, configuration: {} },
    {
      version: 1,
      configuration: {
        connectionId: id(90),
        groupName: "Saved",
        appOrigin: config.appOrigin,
        provider: { ...config.provider, endpoint: "https://elsewhere.invalid" },
      },
    },
  ])(
    "never falls back after explicit disable or an invalid protected result (%#)",
    async (value) => {
      const h = setup((url) =>
        url === urls.configuration ? reply(url, value) : undefined,
      );
      expect(await (await h.handler(request())).json()).toMatchObject({
        state: "rejected",
      });
      expect(h.fetch.mock.calls.some(([url]) => url === urls.provider)).toBe(
        false,
      );
      expect(
        h.fetch.mock.calls.filter(([url]) => url === urls.finish),
      ).toHaveLength(1);
    },
  );
  it.each(["unready", "denied", "unavailable", "lost"])(
    "does not send when protected configuration cannot be consumed (%s)",
    async (failure) => {
      const h = setup((url) => {
        if (failure === "unready" && url === urls.ready)
          return reply(url, false);
        if (url !== urls.configuration) return undefined;
        if (failure === "lost")
          throw new Error("Synthetic protected read lost");
        return reply(
          url,
          {
            code: failure === "denied" ? "42501" : "55000",
            message:
              failure === "denied" ? "EB_DENIED" : "EB_SECRET_UNAVAILABLE",
          },
          failure === "denied" ? 403 : 500,
        );
      });
      expect(await (await h.handler(request())).json()).toMatchObject({
        state: "rejected",
      });
      expect(h.fetch.mock.calls.some(([url]) => url === urls.provider)).toBe(
        false,
      );
      if (failure === "unready")
        expect(
          h.fetch.mock.calls.some(([url]) => url === urls.configuration),
        ).toBe(false);
    },
  );
  it("captures SMTP effects before selecting a saved provider on a later request", async () => {
    const h = setup((url) =>
      url === urls.configuration
        ? reply(url, {
            version: 1,
            configuration: {
              connectionId: config.connection.id,
              groupName: config.connection.name,
              appOrigin: config.appOrigin,
              provider: {
                provider: "smtp",
                sender: config.provider.sender,
                host: "mail.example.test",
                port: 465,
                security: "tls",
                username: "synthetic-user",
                password: "synthetic-password",
                timeoutMs: 100,
              },
            },
          })
        : undefined,
    );
    const close = vi.fn(),
      resolve = vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]);
    const createTransport = vi.fn(() => ({
      sendMail: async () => ({
        accepted: [body.recipient],
        rejected: [],
        response: "250 Synthetic accepted",
      }),
      close,
    }));
    const smtp = { resolve, createTransport },
      handler = createInstanceInvitationEmailHandler(
        { service },
        { ...h.effects, smtp },
      );
    smtp.resolve = vi.fn(async () => []);
    smtp.createTransport = vi.fn(() => {
      throw new Error("Uncaptured replacement");
    });
    expect(await (await handler(request())).json()).toMatchObject({
      state: "accepted",
    });
    expect(resolve).toHaveBeenCalledWith("mail.example.test");
    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(smtp.resolve).not.toHaveBeenCalled();
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });
});
