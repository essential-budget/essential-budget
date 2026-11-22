import { afterEach, describe, expect, it, vi } from "vitest";
import { deferredAuth } from "./browser-auth-fixture.js";
import { platformError } from "@essential-budget/core/errors";
import { createHostedInstanceOwnerRecovery as create } from "../src/hosted-instance-owner-recovery.js";
import { createInstanceOwnerRecoveryHandler } from "../src/server/instance-owner-recovery-handler.js";
import {
  ownerRecoveryScope as scope,
  ownerRecoveryIntent as intent,
  ownerRecoveryReceipt as receipt,
  ownerRecoveryId as id,
} from "./instance-owner-recovery-fixture.js";

const connection = {
    id: scope.connectionId,
    projectReference: scope.projectReference,
    name: "Synthetic group",
    publishableKey: "sb_publishable_" + "p".repeat(32),
  },
  endpoint = `https://${scope.projectReference}.supabase.co/functions/v1/instance-owner-recovery`,
  managementToken = "synthetic-management-proof",
  issue = { ...intent, managementToken },
  read = { ...issue, command: "instance-owner-recovery.read" },
  lookup = {
    command: "instance-owner-recovery.lookup",
    projectReference: scope.projectReference,
    requestId: id(6),
    managementToken,
    email: intent.target.email,
  },
  found = {
    command: lookup.command,
    projectReference: scope.projectReference,
    instanceId: intent.instanceId,
    requestId: lookup.requestId,
    email: lookup.email,
    status: "found",
    target: intent.target,
  },
  requests = { lookup, issue, read };
const kinds = ["lookup", "issue", "read"] as const;
function bindUrl(response: Response, url = endpoint) {
  Object.defineProperty(response, "url", { value: url, configurable: true });
  return response;
}
function reply(value: unknown = receipt, status = 200) {
  return bindUrl(
    Response.json(value, { status, headers: { "Cache-Control": "no-store" } }),
  );
}
function setup() {
  const lifetime = new AbortController(),
    caller = new AbortController(),
    fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => reply(),
    ),
    dispatched = vi.fn(),
    input = { connection: { ...connection }, lifetime: lifetime.signal, fetch },
    transport = create(input),
    options = { signal: caller.signal, dispatched };
  return { input, lifetime, caller, fetch, dispatched, transport, options };
}
afterEach(() => vi.restoreAllMocks());

describe("selected-project owner recovery transport", () => {
  it.each(kinds)(
    "sends one %s request with transient proof and only a public project header",
    async (kind) => {
      const h = setup(),
        value = kind === "lookup" ? found : receipt;
      h.fetch.mockResolvedValue(reply(value));
      const result = await h.transport[kind](requests[kind], h.options);
      expect(result).toEqual(value);
      expect(Object.isFrozen(result)).toBe(true);
      expect(h.fetch).toHaveBeenCalledOnce();
      expect(h.dispatched).toHaveBeenCalledTimes(kind === "issue" ? 1 : 0);
      const [url, init] = h.fetch.mock.calls[0]!;
      expect(url).toBe(endpoint);
      expect(init).toMatchObject({
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
      expect(init.headers).toEqual({
        apikey: connection.publishableKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      });
      expect(JSON.parse(String(init.body))).toEqual(requests[kind]);
      expect(init.signal?.aborted).toBe(true);
      expect(JSON.stringify(result)).not.toContain(managementToken);
    },
  );
  it("captures configuration and fetch and detaches request data before awaiting", async () => {
    const h = setup(),
      supplied = structuredClone(issue),
      pending = h.transport.issue(supplied, h.options);
    supplied.target.email = "other@example.test";
    h.input.connection.projectReference = "b".repeat(20);
    h.input.fetch = vi.fn();
    expect(await pending).toEqual(receipt);
    expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual(issue);
    expect(await h.transport.read(read, h.options)).toEqual(receipt);
    expect(h.input.fetch).not.toHaveBeenCalled();
  });
  it.each(["not-found", "ambiguous", "ineligible"])(
    "preserves lookup nonselection %s",
    async (status) => {
      const h = setup(),
        { target: unused, ...fields } = found;
      void unused;
      h.fetch.mockResolvedValue(reply({ ...fields, status }));
      expect(await h.transport.lookup(lookup, h.options)).toEqual({
        ...fields,
        status,
      });
    },
  );
  it("permits absence only for an exact original read and accepts replacement proof", async () => {
    const h = setup();
    h.fetch.mockImplementation(async () => reply(null));
    expect(
      await h.transport.read(
        { ...read, managementToken: "replacement-proof" },
        h.options,
      ),
    ).toBeNull();
    expect(JSON.parse(String(h.fetch.mock.calls[0]![1].body))).toEqual({
      ...read,
      managementToken: "replacement-proof",
    });
    await expect(h.transport.issue(issue, h.options)).rejects.toEqual(
      platformError("transport_outcome_unknown", issue.requestId),
    );
    await expect(h.transport.lookup(lookup, h.options)).rejects.toEqual(
      platformError("retry_later", lookup.requestId),
    );
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });
  it.each([
    null,
    {},
    { ...issue, projectReference: "b".repeat(20) },
    { ...issue, managementToken: "" },
    { ...issue, password: "private" },
    { ...issue, actorId: id(9) },
    read,
    lookup,
  ])("refuses invalid issuance before dispatch %#", async (value) => {
    const h = setup();
    await expect(h.transport.issue(value, h.options)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(h.dispatched).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it.each(["lookup", "read"] as const)(
    "refuses an issue command through %s",
    async (kind) => {
      const h = setup();
      await expect(h.transport[kind](issue, h.options)).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(h.fetch).not.toHaveBeenCalled();
    },
  );
  it("validates the selected connection before any effect", () => {
    const h = setup();
    expect(() =>
      create({
        ...h.input,
        connection: { ...connection, publishableKey: "sb_secret_private" },
      }),
    ).toThrow();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("bounds encoded request bytes before dispatch while retaining valid long credentials", async () => {
    const h = setup();
    await expect(
      h.transport.issue(
        { ...issue, managementToken: '"'.repeat(8192) },
        h.options,
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.dispatched).not.toHaveBeenCalled();
    expect(
      await h.transport.issue(
        { ...issue, managementToken: "m".repeat(8192) },
        h.options,
      ),
    ).toEqual(receipt);
  });
  it.each(kinds)(
    "cancels %s before dispatch when caller or lifetime is retired",
    async (kind) => {
      const h = setup();
      h.caller.abort(managementToken);
      await expect(
        h.transport[kind](requests[kind], h.options),
      ).rejects.toEqual(platformError("cancelled"));
      h.lifetime.abort();
      await expect(
        h.transport[kind](requests[kind], {
          ...h.options,
          signal: new AbortController().signal,
        }),
      ).rejects.toEqual(platformError("cancelled"));
      expect(h.fetch).not.toHaveBeenCalled();
    },
  );
  it("allows the dispatch observer to retire the view before sending and sanitizes its errors", async () => {
    const h = setup();
    h.dispatched.mockImplementation(() => h.caller.abort());
    await expect(h.transport.issue(issue, h.options)).rejects.toEqual(
      platformError("cancelled", issue.requestId),
    );
    expect(h.fetch).not.toHaveBeenCalled();
    const next = setup();
    next.dispatched.mockImplementation(() => {
      throw new Error(managementToken);
    });
    await expect(next.transport.issue(issue, next.options)).rejects.toEqual(
      platformError("retry_later", issue.requestId),
    );
    expect(next.fetch).not.toHaveBeenCalled();
  });
  it.each(kinds)(
    "bounds uncooperative %s effects without retry",
    async (kind) => {
      const h = setup(),
        deadline = new AbortController(),
        timeout = vi
          .spyOn(AbortSignal, "timeout")
          .mockReturnValue(deadline.signal);
      h.fetch.mockReturnValue(new Promise(() => {}));
      const pending = h.transport[kind](requests[kind], h.options);
      deadline.abort(new DOMException(managementToken, "TimeoutError"));
      await expect(pending).rejects.toEqual(
        platformError(
          kind === "issue" ? "transport_outcome_unknown" : "retry_later",
          requests[kind].requestId,
        ),
      );
      expect(timeout).toHaveBeenCalledWith(15000);
      expect(h.fetch).toHaveBeenCalledOnce();
    },
  );
  it.each(kinds)(
    "cleans up late %s responses and suppresses retired results",
    async (kind) => {
      const h = setup(),
        response = reply(kind === "lookup" ? found : receipt),
        cancel = vi.spyOn(response.body!, "cancel");
      h.fetch.mockImplementation(async () => {
        h.lifetime.abort(managementToken);
        return response;
      });
      await expect(
        h.transport[kind](requests[kind], h.options),
      ).rejects.toEqual(
        platformError(
          kind === "issue" ? "transport_outcome_unknown" : "cancelled",
          requests[kind].requestId,
        ),
      );
      expect(cancel).toHaveBeenCalledOnce();
      expect(h.fetch).toHaveBeenCalledOnce();
    },
  );
  it.each(kinds)(
    "interrupts a stalled %s body without waiting for producer cancellation",
    async (kind) => {
      const h = setup(),
        ready = deferredAuth<void>(),
        cancel = vi.fn(() => new Promise<void>(() => {}));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{"));
        },
        pull() {
          ready.resolve();
        },
        cancel,
      });
      const response = bindUrl(
        new Response(stream, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        }),
      );
      h.fetch.mockResolvedValue(response);
      const pending = h.transport[kind](requests[kind], h.options);
      await ready.promise;
      h.caller.abort(managementToken);
      await expect(pending).rejects.toEqual(
        platformError(
          kind === "issue" ? "transport_outcome_unknown" : "cancelled",
          requests[kind].requestId,
        ),
      );
      expect(cancel).toHaveBeenCalledOnce();
      expect(response.body?.locked).toBe(false);
      expect(h.fetch).toHaveBeenCalledOnce();
    },
  );
  it.each([
    "redirect",
    "origin",
    "cache",
    "type",
    "status",
    "json",
    "utf8",
    "oversize",
  ])(
    "rejects the %s reply boundary with private diagnostics suppressed",
    async (mode) => {
      for (const kind of kinds) {
        const h = setup();
        let response = reply(kind === "lookup" ? found : receipt);
        if (mode === "redirect")
          Object.defineProperty(response, "redirected", { value: true });
        if (mode === "origin")
          bindUrl(response, "https://foreign.example.test");
        if (mode === "cache") response.headers.delete("cache-control");
        if (mode === "type") response.headers.set("content-type", "text/plain");
        if (mode === "status") response = reply(managementToken, 302);
        if (["json", "utf8", "oversize"].includes(mode))
          response = bindUrl(
            new Response(
              mode === "utf8"
                ? new Uint8Array([255])
                : mode === "json"
                  ? "{" + managementToken
                  : "x".repeat(16385),
              {
                headers: {
                  "Cache-Control": "no-store",
                  "Content-Type": "application/json",
                },
              },
            ),
          );
        h.fetch.mockResolvedValue(response);
        await expect(
          h.transport[kind](requests[kind], h.options),
        ).rejects.toEqual(
          platformError(
            kind === "issue" ? "transport_outcome_unknown" : "retry_later",
            requests[kind].requestId,
          ),
        );
        expect(h.fetch).toHaveBeenCalledOnce();
      }
    },
  );
  it.each([
    { requestId: id(9) },
    { projectReference: "b".repeat(20) },
    {
      email: "other@example.test",
      target: { ...intent.target, email: "other@example.test" },
    },
    { managementToken },
  ])("rejects uncorrelated or private lookup replies %#", async (change) => {
    const h = setup();
    h.fetch.mockResolvedValue(reply({ ...found, ...change }));
    await expect(h.transport.lookup(lookup, h.options)).rejects.toEqual(
      platformError("retry_later", lookup.requestId),
    );
  });
  it.each([
    { requestId: id(9) },
    { instanceId: id(9) },
    { projectReference: "b".repeat(20) },
    { target: { ...intent.target, userVersion: 9 } },
    { target: { ...intent.target, membershipVersion: 9 } },
    { target: { ...intent.target, userId: id(9) } },
    { target: { ...intent.target, email: "other@example.test" } },
    { managementToken },
    { expiresAt: receipt.issuedAt },
  ])("rejects uncorrelated or private issuance history %#", async (change) => {
    for (const kind of ["issue", "read"] as const) {
      const h = setup();
      h.fetch.mockResolvedValue(reply({ ...receipt, ...change }));
      await expect(
        h.transport[kind](requests[kind], h.options),
      ).rejects.toEqual(
        platformError(
          kind === "issue" ? "transport_outcome_unknown" : "retry_later",
          issue.requestId,
        ),
      );
    }
  });
  it("returns only correlated sanitized service failures", async () => {
    for (const kind of kinds) {
      const h = setup(),
        requestId = requests[kind].requestId;
      h.fetch.mockResolvedValue(reply(platformError("denied", requestId), 403));
      await expect(
        h.transport[kind](requests[kind], h.options),
      ).rejects.toEqual(platformError("denied", requestId));
      h.fetch.mockResolvedValue(reply(platformError("denied", id(9)), 403));
      await expect(
        h.transport[kind](requests[kind], h.options),
      ).rejects.toEqual(
        platformError(
          kind === "issue" ? "transport_outcome_unknown" : "retry_later",
          requestId,
        ),
      );
      h.fetch.mockRejectedValue(new Error(managementToken));
      await expect(
        h.transport[kind](requests[kind], h.options),
      ).rejects.toEqual(
        platformError(
          kind === "issue" ? "transport_outcome_unknown" : "retry_later",
          requestId,
        ),
      );
    }
  });
  it("recovers a lost write through a replacement handler with fresh Management proof and no reissue", async () => {
    let issued = false,
      loseReply = true;
    const h = setup(),
      secretKey = "sb_secret_" + "s".repeat(32),
      managementOrigin = `https://api.supabase.com/v1/projects/${scope.projectReference}`;
    const effects = {
      now: () => 0,
      fetch: vi.fn(async (url: string, init: RequestInit) => {
        if (url === managementOrigin)
          return bindUrl(
            Response.json({
              ref: scope.projectReference,
              status: "ACTIVE_HEALTHY",
            }),
            url,
          );
        if (url === managementOrigin + "/api-keys?reveal=true")
          return bindUrl(
            Response.json([{ type: "secret", api_key: secretKey }]),
            url,
          );
        expect(new Headers(init.headers).get("apikey")).toBe(secretKey);
        const body = JSON.parse(String(init.body));
        expect(JSON.stringify(body)).not.toContain(managementToken);
        if (url.endsWith("fn_instance_owner_recovery_issue")) {
          issued = true;
          return bindUrl(Response.json(receipt), url);
        }
        expect(url.endsWith("fn_instance_owner_recovery_read")).toBe(true);
        return bindUrl(Response.json(issued ? receipt : null), url);
      }),
    };
    const config = {
      projectReference: scope.projectReference,
      publishableKey: connection.publishableKey,
      timeoutMs: 10000,
    };
    let handler = createInstanceOwnerRecoveryHandler(config, effects);
    h.fetch.mockImplementation(async (url, init) => {
      const response = await handler(new Request(url, init));
      if (loseReply) {
        loseReply = false;
        throw new Error(managementToken);
      }
      return bindUrl(response, url);
    });
    await expect(h.transport.issue(issue, h.options)).rejects.toEqual(
      platformError("transport_outcome_unknown", issue.requestId),
    );
    handler = createInstanceOwnerRecoveryHandler(config, effects);
    expect(
      await h.transport.read(
        { ...read, managementToken: "replacement-proof" },
        h.options,
      ),
    ).toEqual(receipt);
    expect(
      effects.fetch.mock.calls.filter(([url]) =>
        url.endsWith("fn_instance_owner_recovery_issue"),
      ),
    ).toHaveLength(1);
    expect(
      effects.fetch.mock.calls.filter(([url]) => url === managementOrigin),
    ).toHaveLength(2);
    expect(
      new Headers(effects.fetch.mock.calls[3]![1].headers).get("authorization"),
    ).toBe("Bearer replacement-proof");
  });
});
