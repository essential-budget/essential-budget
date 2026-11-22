import { expect, test, type Page, type BrowserContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { hostedFunctionCatalog } from "../../packages/core/src/hosted-function-artifacts.js";
import {
  stageBuild,
  completeStage,
  publishedFunctions,
  origin as setupOrigin,
  record,
  credential,
} from "../../packages/platform/tests/provisioning-function-stage-fixture.js";
import { currentProject } from "../../packages/platform/tests/provisioning-migration-fixture.js";
import { provisioningOriginRead } from "../../packages/platform/src/provisioning-origin-sql.js";
import type { ProvisioningFunctionPublisher } from "../../packages/platform/src/provisioning-function-publisher.js";
import type { ProvisioningFunctionPublisherBrowserProbe } from "../../packages/platform/probes/provisioning-function-publisher-browser.js";
import type { ArchiveIndexFactory } from "../../packages/platform/src/browser-archive-index-ports.js";
declare const indexedDB: ArchiveIndexFactory;
declare const window: {
  __EB_PROVISIONING_FUNCTION_PUBLISHER__: ProvisioningFunctionPublisherBrowserProbe;
  publisher: ProvisioningFunctionPublisher;
  publicationDispatches: number;
};
const pageOrigin = "https://function-publication.example.test",
  before = completeStage();
const querySchema = z.object({
    query: z.string(),
    parameters: z.array(z.string()),
    read_only: z.boolean(),
  }),
  transitionSchema = z.object({ previous: z.unknown(), next: z.unknown() });
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/provisioning-function-publisher", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/provisioning-function-publisher-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/provisioning-function-publisher/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/provisioning-function-publisher/browser-probe.js",
    "utf8",
  );
});
async function routeFixture(context: BrowserContext) {
  const state = {
    remote: before as unknown,
    functions: [] as unknown,
    publications: 0,
    writes: 0,
    losePublication: false,
    loseObservation: false,
    partialResponse: false,
    bodies: [] as unknown[],
    contentTypes: [] as string[],
  };
  await context.route("**/*", async (route) => {
    const request = route.request(),
      url = request.url();
    if (url === pageOrigin + "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Function publication fixture</title></html>',
      });
    if (
      !url.startsWith(
        "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst",
      )
    )
      return route.abort();
    const headers = {
      "access-control-allow-origin": pageOrigin,
      "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
      "access-control-allow-headers":
        "authorization, content-type, cache-control",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe(
      "Bearer " + credential.managementToken,
    );
    let result: unknown,
      status = 201;
    if (request.method() === "PUT") {
      expect(url).toBe(
        "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/functions",
      );
      state.publications++;
      state.bodies.push(request.postDataJSON());
      state.contentTypes.push(request.headers()["content-type"]!);
      state.functions = publishedFunctions();
      if (state.losePublication) return route.abort("connectionreset");
      result = {
        functions: state.partialResponse
          ? publishedFunctions().slice(0, 1)
          : state.functions,
      };
      status = 200;
    } else if (request.method() === "GET") {
      result = url.endsWith("/functions") ? state.functions : currentProject;
      status = 200;
    } else {
      const body = querySchema.parse(request.postDataJSON());
      if (body.query === provisioningOriginRead)
        result = [
          {
            format: 1,
            origin_id: setupOrigin.originId,
            created_at: setupOrigin.createdAt,
            intent: record.intent,
            project: record.project,
          },
        ];
      else if (body.read_only)
        result = [{ stage: state.remote, empty: state.remote === null }];
      else {
        const transition = transitionSchema.parse(
          JSON.parse(body.parameters[1]!),
        );
        if (
          JSON.stringify(state.remote) !== JSON.stringify(transition.previous)
        ) {
          result = { private: "stale write" };
          status = 400;
        } else {
          state.remote = transition.next;
          state.writes++;
          if (state.loseObservation && state.publications)
            return route.abort("connectionreset");
          result = [{ committed: true }];
        }
      }
    }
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
  await page.evaluate(async (build) => {
    const owner = new AbortController(),
      store = await window.__EB_PROVISIONING_FUNCTION_PUBLISHER__.open(
        indexedDB,
        owner.signal,
      );
    window.publicationDispatches = 0;
    window.publisher = window.__EB_PROVISIONING_FUNCTION_PUBLISHER__.create(
      build,
      {},
      {
        fetch(url, init) {
          if (init.method === "PUT") window.publicationDispatches++;
          return fetch(url, init);
        },
      },
      store,
      owner.signal,
    );
  }, stageBuild());
}
async function publish(page: Page) {
  return page.evaluate(
    async ({ intent, credential }) => {
      try {
        return {
          saved: await window.publisher.publish(
            intent,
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
    { intent: before.intent, credential },
  );
}
test("native browser PUT sends all ten original metadata entries and reload cannot dispatch again", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  await open(page);
  const first = await publish(page);
  expect(first.error).toBeNull();
  expect(first.saved!.publication).toEqual({ dispatched: true, matched: true });
  expect(state.contentTypes).toEqual(["application/json"]);
  expect(state.bodies).toEqual([
    hostedFunctionCatalog.map(({ service, slug, verifyJwt }) => ({
      id: "synthetic-" + service,
      slug,
      name: slug,
      status: "ACTIVE",
      version: 1,
      verify_jwt: verifyJwt,
      entrypoint_path: "index.js",
      import_map: false,
      ezbr_sha256: "opaque-" + service,
    })),
  ]);
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(1);
  await open(page);
  expect(await publish(page)).toEqual(first);
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(0);
  expect(state.publications).toBe(1);
  expect(state.writes).toBe(2);
});
test("lost publication response recovers the original from current metadata after reload", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.losePublication = true;
  await open(page);
  expect((await publish(page)).error).toBe("retry_later");
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(1);
  await open(page);
  expect((await publish(page)).saved!.publication!.matched).toBe(true);
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(0);
  expect(state.publications).toBe(1);
  expect(state.writes).toBe(2);
});
test("lost committed observation response recovers without another PUT or SQL write", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.loseObservation = true;
  await open(page);
  expect((await publish(page)).error).toBe("retry_later");
  await open(page);
  expect((await publish(page)).saved!.publication!.matched).toBe(true);
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(0);
  expect(state.publications).toBe(1);
  expect(state.writes).toBe(2);
});
test("two tabs issue at most one application publication for the claimed original", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context),
    other = await context.newPage();
  await open(page);
  await open(other);
  const results = await Promise.all([publish(page), publish(other)]);
  expect(results.some((result) => result.error === null)).toBe(true);
  const dispatches = await Promise.all(
    [page, other].map((tab) =>
      tab.evaluate(() => window.publicationDispatches),
    ),
  );
  expect(dispatches[0]! + dispatches[1]!).toBe(1);
  expect(state.publications).toBe(1);
  await other.close();
});
test("unknown original bundle metadata cannot consume a publication claim", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.remote = {
    ...before,
    stages: {
      ...before.stages,
      images: {
        dispatched: true,
        receipt: { ...before.stages.images.receipt!, bundleSha256: null },
      },
    },
  };
  await open(page);
  expect((await publish(page)).error).toBe("recovery_required");
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(0);
  expect(state.publications).toBe(0);
  expect(state.writes).toBe(0);
});
test("a partial PUT reply stays uncertain until a later complete current read", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.partialResponse = true;
  await open(page);
  expect((await publish(page)).error).toBe("recovery_required");
  expect(state.writes).toBe(1);
  await open(page);
  expect((await publish(page)).saved!.publication!.matched).toBe(true);
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(0);
  expect(state.publications).toBe(1);
  expect(state.writes).toBe(2);
});

test("a reload preserves local publication uncertainty when the remote record regresses", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.losePublication = true;
  await open(page);
  expect((await publish(page)).error).toBe("retry_later");
  state.remote = before;
  state.functions = [];
  state.losePublication = false;
  await open(page);
  expect((await publish(page)).error).toBe("duplicate_request_mismatch");
  expect(await page.evaluate(() => window.publicationDispatches)).toBe(0);
  expect(state.publications).toBe(1);
  expect(state.writes).toBe(1);
});
