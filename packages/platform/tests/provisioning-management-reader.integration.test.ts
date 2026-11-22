/// <reference lib="es2024.promise" />
import { afterEach, expect, it, vi } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import { createProvisioningManagementReader as create } from "../src/provisioning-management-reader.js";

const token = { managementToken: "sbp_fc_synthetic_only" },
  slug = "synthetic-organization",
  ref = "abcdefghijklmnopqrst",
  signal = () => new AbortController().signal;
const org = { id: "synthetic-id", slug, name: "Synthetic organization" };
const project = {
  ref,
  organization_slug: slug,
  name: "Synthetic project",
  region: "us-east-1",
  created_at: "2026-11-16T12:00:00Z",
  status: "ACTIVE_HEALTHY",
};
function reply(url: string, value: unknown, status = 200) {
  const response = Response.json(value, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function row(index: number) {
  return {
    ref:
      "a".repeat(18) +
      String.fromCharCode(97 + Math.floor(index / 26), 97 + (index % 26)),
    name: "Synthetic project",
    region: "us-east-1",
    is_branch: false,
    status: "COMING_UP",
  };
}
function page(offset: number, count = 101) {
  return {
    projects: Array.from({ length: Math.min(100, count - offset) }, (_, i) =>
      row(offset + i),
    ),
    pagination: { offset, limit: 100, count },
  };
}
afterEach(() => vi.restoreAllMocks());

it("reads all selection and readiness projections with transient fixed-origin requests", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const effects = {
    async fetch(url: string, init: RequestInit) {
      calls.push({ url, init });
      if (url.endsWith("/organizations")) return reply(url, [org]);
      if (url.endsWith("/organizations/" + slug))
        return reply(url, { ...org, plan: "free" });
      if (url.includes("available-regions"))
        return reply(url, {
          all: {
            specific: [
              {
                code: "us-east-1",
                name: "East US",
                type: "specific",
                provider: "AWS",
              },
            ],
          },
        });
      if (url.includes("/health?"))
        return reply(
          url,
          ["auth", "db", "rest", "storage", "realtime"].map((name) => ({
            name,
            status: "ACTIVE_HEALTHY",
            healthy: false,
            error: "not-public",
          })),
        );
      return reply(url, project);
    },
  };
  const reader = create({}, effects);
  expect(await reader.organizations(token, signal())).toEqual([org]);
  expect((await reader.organization(slug, token, signal())).plan).toBe("free");
  expect((await reader.regions(slug, token, signal())).regions[0]!.code).toBe(
    "us-east-1",
  );
  expect((await reader.project(ref, token, signal())).identity.reference).toBe(
    ref,
  );
  expect((await reader.health(ref, token, signal())).ready).toBe(true);
  expect(calls).toHaveLength(5);
  for (const { url, init } of calls) {
    expect(new URL(url).origin).toBe("https://api.supabase.com");
    expect(init).toMatchObject({
      method: "GET",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({
      Authorization: "Bearer sbp_fc_synthetic_only",
      Accept: "application/json",
      "Cache-Control": "no-store",
    });
    expect(init.signal!.aborted).toBe(true);
  }
  expect(JSON.stringify(reader)).not.toContain(token.managementToken);
});

it("owns one deadline, detached credential and captured effect through complete pagination", async () => {
  const input = { ...token },
    calls: RequestInit[] = [];
  const effects = {
    async fetch(url: string, init: RequestInit) {
      calls.push(init);
      if (calls.length === 1) {
        input.managementToken = "changed";
        effects.fetch = async () => {
          throw new Error("replaced");
        };
      }
      return reply(url, page(Number(new URL(url).searchParams.get("offset"))));
    },
  };
  const result = await create({}, effects).projects(slug, input, signal());
  expect(result.projects).toHaveLength(101);
  expect(result.nextOffset).toBeNull();
  expect(calls).toHaveLength(2);
  expect(calls[0]!.signal).toBe(calls[1]!.signal);
  expect(calls[1]!.signal!.aborted).toBe(true);
  expect(calls[1]!.headers).toMatchObject({
    Authorization: "Bearer sbp_fc_synthetic_only",
  });
});

it.each([401, 403, 404, 429, 500])(
  "returns sanitized HTTP failure %s without reading its body or retrying",
  async (status) => {
    const cancel = vi.fn(),
      fetch = vi.fn(async (url: string) => {
        const response = new Response(new ReadableStream({ cancel }), {
          status,
          headers: { "content-type": "text/html" },
        });
        Object.defineProperty(response, "url", { value: url });
        return response;
      });
    await expect(
      create({}, { fetch }).organizations(token, signal()),
    ).rejects.toMatchObject({
      code:
        status === 401 || status === 403
          ? "denied"
          : status === 404
            ? "not_found"
            : "retry_later",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledOnce();
  },
);

it.each(["redirected", "foreign-url", "redirect-status", "content-type"])(
  "rejects %s before accepting data",
  async (kind) => {
    const fetch = vi.fn(async (url: string) => {
      const response = reply(
        kind === "foreign-url" ? "https://foreign.example.test" : url,
        [org],
        kind === "redirect-status" ? 302 : 200,
      );
      if (kind === "redirected")
        Object.defineProperty(response, "redirected", { value: true });
      if (kind === "content-type")
        response.headers.set("content-type", "text/html");
      return response;
    });
    await expect(
      create({}, { fetch }).organizations(token, signal()),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);

it.each([
  new Error("sbp_fc_private-error"),
  new DomainError("secret_required"),
  Object.assign(new DomainError("denied"), { code: "sbp_fc_private-code" }),
])("sanitizes untrusted transport errors (%#)", async (error) => {
  const fetch = vi.fn(async () => {
    throw error;
  });
  await expect(
    create({}, { fetch }).organizations(token, signal()),
  ).rejects.toMatchObject({ code: "retry_later", message: "retry_later" });
  expect(fetch).toHaveBeenCalledOnce();
});

it("rejects invalid arguments before dispatch", async () => {
  const fetch = vi.fn();
  const reader = create({}, { fetch });
  await expect(
    reader.project("foreign", token, signal()),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    reader.organizations({ managementToken: "invalid" }, signal()),
  ).rejects.toMatchObject({ code: "invalid_input" });
  expect(fetch).not.toHaveBeenCalled();
});

it("does not dispatch an already cancelled read", async () => {
  const controller = new AbortController(),
    fetch = vi.fn();
  controller.abort();
  await expect(
    create({}, { fetch }).organizations(token, controller.signal),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(fetch).not.toHaveBeenCalled();
});

it("interrupts an uncooperative fetch and cancels its eventual response", async () => {
  const gate = Promise.withResolvers<Response>(),
    started = Promise.withResolvers<string>(),
    controller = new AbortController(),
    cancel = vi.fn();
  const fetch = vi.fn((url: string) => {
    started.resolve(url);
    return gate.promise;
  });
  const pending = create({}, { fetch }).organizations(token, controller.signal);
  const rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  const url = await started.promise;
  controller.abort();
  await rejected;
  const response = new Response(new ReadableStream({ cancel }));
  Object.defineProperty(response, "url", { value: url });
  gate.resolve(response);
  await Promise.resolve();
  await Promise.resolve();
  expect(cancel).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});

it("bounds a stalled body and cleans it without retrying", async () => {
  const cancel = vi.fn(),
    keepAlive = setTimeout(() => {}, 1000);
  try {
    const fetch = vi.fn(async (url: string) => {
      const response = new Response(new ReadableStream({ cancel }), {
        headers: { "content-type": "application/json" },
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    await expect(
      create({ timeoutMs: 10 }, { fetch }).organizations(token, signal()),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(fetch).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    clearTimeout(keepAlive);
  }
});

it.each(["length", "stream", "json", "utf8"])(
  "rejects a malformed or oversized %s response",
  async (kind) => {
    const fetch = vi.fn(async (url: string) => {
      const bytes =
        kind === "stream"
          ? new Uint8Array(2 * 1024 * 1024 + 1)
          : kind === "utf8"
            ? new Uint8Array([0xff])
            : new TextEncoder().encode("not-json-synthetic-private");
      const response = new Response(bytes, {
        headers: {
          "content-type": "application/json",
          ...(kind === "length"
            ? { "content-length": String(2 * 1024 * 1024 + 1) }
            : {}),
        },
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    await expect(
      create({}, { fetch }).organizations(token, signal()),
    ).rejects.toMatchObject({ code: "retry_later", message: "retry_later" });
    expect(fetch).toHaveBeenCalledOnce();
  },
);

it("refuses bad pages and a changed project identity without retrying", async () => {
  const fetch = vi.fn(async (url: string) =>
    reply(
      url,
      url.includes("offset=") ? page(1) : { ...project, ref: "b".repeat(20) },
    ),
  );
  const reader = create({}, { fetch });
  await expect(reader.projects(slug, token, signal())).rejects.toMatchObject({
    code: "capability_unavailable",
  });
  await expect(reader.project(ref, token, signal())).rejects.toMatchObject({
    code: "capability_unavailable",
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("retires a result when cancellation occurs after body receipt but before publication", async () => {
  const controller = new AbortController(),
    original = JSON.parse.bind(JSON);
  const fetch = vi.fn(async (url: string) => reply(url, [org]));
  vi.spyOn(JSON, "parse").mockImplementationOnce((text: string) => {
    controller.abort();
    return original(text) as unknown;
  });
  await expect(
    create({}, { fetch }).organizations(token, controller.signal),
  ).rejects.toMatchObject({ code: "cancelled" });
});
