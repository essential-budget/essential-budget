import { expect, it } from "vitest";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import {
  createHostedFunctionRuntimeHandler as create,
  hostedFunctionBuildFingerprint,
} from "../src/server/hosted-function-runtime-handler.js";
const projectReference = "abcdefghijklmnopqrst",
  functionId = "00000000-0000-4000-8000-000000000001",
  nonce = "00000000-0000-4000-8000-000000000002",
  secretKey = "sb_secret_" + "a".repeat(32);
function configuration(service = "images") {
  return {
    service,
    projectReference,
    fingerprint: "a".repeat(64),
    deploymentId: `${projectReference}_${functionId}_3`,
    secretKeys: JSON.stringify({ default: secretKey }),
  };
}
function request(
  path = "/functions/v1/eb-images/__eb_runtime",
  init: RequestInit = {},
) {
  return new Request("https://" + projectReference + ".supabase.co" + path, {
    headers: { apikey: secretKey, "x-eb-runtime-nonce": nonce },
    ...init,
  });
}
const delegate = async () => new Response("ordinary-handler", { status: 418 });
it.each(hostedFunctionCatalog)(
  "$service privately observes its initialized deployment without calling the ordinary operation",
  async ({ service, slug }) => {
    let calls = 0;
    const handler = create(configuration(service), async () => {
      calls++;
      return delegate();
    });
    for (const path of [
      `/${slug}/__eb_runtime`,
      `/functions/v1/${slug}/__eb_runtime`,
    ]) {
      const response = await handler(request(path));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        format: 1,
        service,
        fingerprint: "a".repeat(64),
        projectReference,
        functionId,
        version: 3,
        nonce,
      });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(calls).toBe(0);
  },
);
it("preserves the exact ordinary request, handler response and existing routes", async () => {
  const response = new Response("existing", { status: 202 });
  let seen: Request | undefined;
  const handler = create(configuration(), async (value) => {
    seen = value;
    return response;
  });
  for (const path of [
    "/functions/v1/eb-images",
    "/__eb_runtime",
    "/functions/v1/eb-images/__eb_runtime/",
    "/functions/v1/job-dispatch/__eb_runtime",
  ]) {
    const value = request(path, { method: "POST", body: "existing-body" });
    expect(await handler(value)).toBe(response);
    expect(seen).toBe(value);
  }
});
it("captures primitive configuration before external mutation", async () => {
  const input = configuration(),
    handler = create(input, delegate);
  input.secretKeys = "null";
  input.deploymentId = "changed";
  input.fingerprint = "changed";
  input.service = "job-dispatch";
  expect((await handler(request())).status).toBe(200);
});
it("never discloses runtime identity to missing, public, user-token or incorrect keys", async () => {
  const handler = create(configuration(), delegate);
  for (const key of [
    null,
    "sb_publishable_" + "a".repeat(32),
    "sb_secret_" + "b".repeat(32),
    "Bearer synthetic-user-token",
    "x".repeat(513),
  ]) {
    const headers: Record<string, string> = { "x-eb-runtime-nonce": nonce };
    if (key !== null) headers.apikey = key;
    const response = await handler(request(undefined, { headers }));
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain(functionId);
  }
});
it("rejects non-GET, query-bearing and invalid nonce probes without running a business operation", async () => {
  const handler = create(configuration(), delegate);
  for (const value of [
    request(undefined, { method: "POST", body: "discard" }),
    request(undefined, { method: "OPTIONS" }),
    request("/functions/v1/eb-images/__eb_runtime?unexpected=1"),
    request("/functions/v1/eb-images/__eb_runtime#unexpected"),
    request(undefined, { headers: { apikey: secretKey } }),
    request(undefined, {
      headers: { apikey: secretKey, "x-eb-runtime-nonce": "bad" },
    }),
  ]) {
    const response = await handler(value);
    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  }
});
it("unsealed builds, absent metadata or unavailable secret dictionaries cannot claim executable identity", async () => {
  for (const changed of [
    { fingerprint: hostedFunctionBuildFingerprint },
    { fingerprint: undefined },
    { deploymentId: undefined },
    { deploymentId: "wrong" },
    { secretKeys: undefined },
    { secretKeys: "null" },
    { secretKeys: "{" },
    { secretKeys: JSON.stringify({ default: "wrong" }) },
  ]) {
    const handler = create({ ...configuration(), ...changed }, delegate);
    expect((await handler(request())).status).toBe(503);
    expect((await handler(request("/functions/v1/eb-images"))).status).toBe(
      418,
    );
  }
});
it("an already retired request cannot return runtime observations", async () => {
  const controller = new AbortController();
  controller.abort();
  const response = await create(
    configuration(),
    delegate,
  )(request(undefined, { signal: controller.signal }));
  expect(response.status).not.toBe(200);
  expect(await response.text()).not.toContain(functionId);
});
