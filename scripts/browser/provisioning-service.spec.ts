import { expect, test, type Page, type BrowserContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import {
  currentProject,
  origin,
  record,
  credential,
  intent,
} from "../../packages/platform/tests/provisioning-migration-fixture.js";
import type { ProvisioningServiceCoordinator } from "../../packages/platform/src/provisioning-service-coordinator.js";
import type { ProvisioningServiceBrowserProbe } from "../../packages/platform/probes/provisioning-service-browser.js";
declare const window: {
  __EB_PROVISIONING_SERVICE__: ProvisioningServiceBrowserProbe;
  coordinator: ProvisioningServiceCoordinator;
};
const pageOrigin = "https://service-setup.example.test";
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/provisioning-service-configuration", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/provisioning-service-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/provisioning-service-configuration/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/provisioning-service-configuration/browser-probe.js",
    "utf8",
  );
});
async function routeFixture(context: BrowserContext) {
  const state = {
    values: {
      auth: false as boolean | null,
      realtime: false as boolean | null,
    },
    patches: { auth: 0, realtime: 0 },
    loseReply: null as "auth" | "realtime" | null,
    applyRealtime: true,
    regressAuth: false,
    malformedAuth: false,
    bodies: [] as { service: string; body: unknown }[],
  };
  await context.route("**/*", async (route) => {
    const request = route.request(),
      url = request.url();
    if (url === pageOrigin + "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Service setup fixture</title></html>',
      });
    if (
      !url.startsWith(
        "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst",
      )
    )
      return route.abort();
    const headers = {
      "access-control-allow-origin": pageOrigin,
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      "access-control-allow-headers":
        "authorization, content-type, cache-control",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe(
      "Bearer " + credential.managementToken,
    );
    let result: unknown,
      status = 200;
    if (url.endsWith("/config/auth") || url.endsWith("/config/realtime")) {
      const service = url.endsWith("/auth") ? "auth" : "realtime",
        key = service === "auth" ? "disable_signup" : "private_only";
      if (request.method() === "PATCH") {
        expect(request.headers()["content-type"]).toBe("application/json");
        const body = request.postDataJSON() as unknown;
        expect(body).toEqual({ [key]: true });
        state.bodies.push({ service, body });
        state.patches[service]++;
        if (service === "auth" || state.applyRealtime)
          state.values[service] = true;
        if (service === "realtime" && state.regressAuth)
          state.values.auth = false;
        if (state.loseReply === service) return route.abort("connectionreset");
        if (service === "realtime")
          return route.fulfill({ status: 204, headers });
      }
      result =
        service === "auth" && state.malformedAuth
          ? { smtp_pass: "private-setting" }
          : { [key]: state.values[service], smtp_pass: "private-setting" };
    } else if (request.method() === "POST") {
      result = [
        {
          format: 1,
          origin_id: origin.originId,
          created_at: origin.createdAt,
          intent: record.intent,
          project: record.project,
        },
      ];
      status = 201;
    } else result = currentProject;
    await route.fulfill({
      status,
      headers,
      contentType: "application/json",
      body: JSON.stringify(result),
    });
  });
  return state;
}
async function open(page: Page) {
  await page.goto(pageOrigin);
  await page.addScriptTag({ content: bundle });
  await page.evaluate((buildId) => {
    window.coordinator = window.__EB_PROVISIONING_SERVICE__.create(
      buildId,
      {},
      { fetch: (url, init) => fetch(url, init) },
      new AbortController().signal,
    );
  }, intent.buildId);
}
async function configure(page: Page) {
  return page.evaluate(
    async ({ origin, record, credential }) => {
      try {
        return {
          saved: await window.coordinator.configure(
            origin,
            record,
            credential,
            new AbortController().signal,
          ),
          error: null,
        };
      } catch (error) {
        return {
          saved: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    { origin, record, credential },
  );
}
test("native PATCH handles JSON Auth and empty Realtime acknowledgments with fresh readback and reload", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.values.realtime = null;
  await open(page);
  const first = await configure(page);
  expect(first.error).toBeNull();
  expect(first.saved!.auth.configured).toBe(true);
  expect(first.saved!.realtime.configured).toBe(true);
  expect(JSON.stringify(first)).not.toContain("private-setting");
  expect(state.patches).toEqual({ auth: 1, realtime: 1 });
  await open(page);
  expect(await configure(page)).toEqual(first);
  expect(state.patches).toEqual({ auth: 1, realtime: 1 });
});
for (const service of ["auth", "realtime"] as const) {
  test(
    "lost " + service + " reply resumes current state without another patch",
    async ({ page, context }) => {
      const state = await routeFixture(context);
      state.values[service === "auth" ? "realtime" : "auth"] = true;
      state.loseReply = service;
      await open(page);
      expect((await configure(page)).error).toBe("retry_later");
      await open(page);
      const resumed = await configure(page);
      expect(resumed.error).toBeNull();
      expect(
        resumed.saved!.auth.configured && resumed.saved!.realtime.configured,
      ).toBe(true);
      expect(state.patches[service]).toBe(1);
    },
  );
}
test("partial setup resumes only the setting still requiring change", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.applyRealtime = false;
  await open(page);
  expect((await configure(page)).error).toBe("recovery_required");
  expect(state.values).toEqual({ auth: true, realtime: false });
  state.applyRealtime = true;
  await open(page);
  expect((await configure(page)).error).toBeNull();
  expect(state.patches).toEqual({ auth: 1, realtime: 2 });
});
test("competing tabs converge on fixed settings without modifying unrelated configuration", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context),
    other = await context.newPage();
  await open(page);
  await open(other);
  const results = await Promise.all([configure(page), configure(other)]);
  expect(results.every((result) => result.error === null)).toBe(true);
  expect(state.values).toEqual({ auth: true, realtime: true });
  for (const { service, body } of state.bodies)
    expect(body).toEqual(
      service === "auth" ? { disable_signup: true } : { private_only: true },
    );
  await other.close();
});
test("a previously ready Auth setting must be read again after changing Realtime", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.values.auth = true;
  state.regressAuth = true;
  await open(page);
  expect((await configure(page)).error).toBe("recovery_required");
  expect(state.patches).toEqual({ auth: 0, realtime: 1 });
});
test("missing configuration fields refuse setup without leaking other settings", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.malformedAuth = true;
  await open(page);
  const result = await configure(page);
  expect(result).toEqual({ saved: null, error: "capability_unavailable" });
  expect(state.patches).toEqual({ auth: 0, realtime: 0 });
});
