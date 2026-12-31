import { expect, test, type Page, type BrowserContext } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { prepareProvisioningFunctionStage } from "../../packages/core/src/hosted-provisioning-function-stage.js";
import {
  uploadBuild,
  uploadIntent,
  uploadResponse,
  record,
  origin as setupOrigin,
  currentProject,
  credential,
  stageReceipt,
} from "../../packages/platform/tests/provisioning-function-upload-fixture.js";
import { provisioningOriginRead } from "../../packages/platform/src/provisioning-origin-sql.js";
import type { ProvisioningFunctionUploader } from "../../packages/platform/src/provisioning-function-uploader.js";
import type { ProvisioningFunctionUploadBrowserProbe } from "../../packages/platform/probes/provisioning-function-upload-browser.js";
import type { ArchiveIndexFactory } from "../../packages/platform/src/browser-archive-index-ports.js";
declare const indexedDB: ArchiveIndexFactory;
declare const window: {
  __EB_PROVISIONING_FUNCTION_UPLOAD__: ProvisioningFunctionUploadBrowserProbe;
  uploader: ProvisioningFunctionUploader;
  uploadDispatches: number;
};
const input = uploadIntent();
const servers: Server[] = [];
test.afterEach(async () => {
  for (const server of servers.splice(0))
    await new Promise<void>((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
});
const querySchema = z.object({
    query: z.string(),
    parameters: z.array(z.string()),
    read_only: z.boolean(),
  }),
  transitionSchema = z.object({ previous: z.unknown(), next: z.unknown() });
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/provisioning-function-upload", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/provisioning-function-upload-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/provisioning-function-upload/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/provisioning-function-upload/browser-probe.js",
    "utf8",
  );
});
async function routeFixture(context: BrowserContext) {
  const state = {
    origin: "",
    serverError: "",
    remote: prepareProvisioningFunctionStage(input) as unknown,
    uploads: 0,
    writes: 0,
    loseUpload: false,
    failReceipt: false,
    fields: [] as string[],
    source: "",
    filename: "",
    contentType: "",
    metadata: null as unknown,
  };
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url!, "http://127.0.0.1");
      if (url.pathname === "/") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(
          '<!doctype html><html lang="en"><title>Function upload fixture</title></html>',
        );
        return;
      }
      if (!url.pathname.startsWith("/v1/projects/abcdefghijklmnopqrst")) {
        response.writeHead(404);
        response.end();
        return;
      }
      expect(request.headers.authorization).toBe(
        "Bearer " + credential.managementToken,
      );
      const chunks: Buffer[] = [];
      for await (const chunk of request)
        chunks.push(z.instanceof(Buffer).parse(chunk));
      const buffer = Buffer.concat(chunks);
      let result: unknown,
        status = 201;
      if (url.pathname.endsWith("/functions/deploy")) {
        state.uploads++;
        expect(url.searchParams.get("bundleOnly")).toBe("1");
        state.contentType = request.headers["content-type"]!;
        const form = await new Response(new Blob([new Uint8Array(buffer)]), {
          headers: { "content-type": state.contentType },
        }).formData();
        state.fields = [...form.keys()];
        state.metadata = JSON.parse(String(form.get("metadata")));
        const file = form.get("file");
        if (file === null || typeof file === "string")
          throw new Error("expected source file");
        state.source = await file.text();
        state.filename = file.name;
        if (state.loseUpload) {
          request.socket.destroy();
          return;
        }
        result = uploadResponse();
      } else if (request.method === "GET") {
        result = currentProject;
        status = 200;
      } else {
        const body = querySchema.parse(JSON.parse(buffer.toString("utf8")));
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
        else if (state.failReceipt && state.uploads > 0) {
          state.failReceipt = false;
          result = { private: "receipt write unavailable" };
          status = 500;
        } else {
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
            result = [{ committed: true }];
          }
        }
      }
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(result));
    })().catch((error) => {
      state.serverError =
        error instanceof Error ? error.message : String(error);
      response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  servers.push(server);
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("expected loopback port");
  state.origin = "http://127.0.0.1:" + address.port;
  await context.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(state.origin + "/")
      ? route.continue()
      : route.abort(),
  );
  return state;
}
async function open(page: Page, origin: string) {
  await page.goto(origin);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(
    async ({ build, origin }) => {
      const owner = new AbortController(),
        probe = window.__EB_PROVISIONING_FUNCTION_UPLOAD__,
        store = await probe.open(indexedDB, owner.signal);
      window.uploadDispatches = 0;
      window.uploader = probe.create(
        build,
        {},
        {
          fetch: async (url, init) => {
            if (url.includes("/functions/deploy?")) window.uploadDispatches++;
            const target = new URL(url);
            const response = await fetch(
              origin + target.pathname + target.search,
              init,
            );
            Object.defineProperty(response, "url", { value: url });
            return response;
          },
        },
        store,
        owner.signal,
      );
    },
    { build: uploadBuild(), origin },
  );
}
async function stage(page: Page) {
  return page.evaluate(
    async ({ input, credential }) => {
      try {
        return {
          ok: true as const,
          record: await window.uploader.stage(
            input,
            "images",
            credential,
            new AbortController().signal,
          ),
        };
      } catch (error) {
        return {
          ok: false as const,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    { input, credential },
  );
}
test("native multipart serialization sends the checked source with a browser boundary after committed claims", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  await open(page, state.origin);
  expect(await stage(page)).toMatchObject({
    ok: true,
    record: { stages: { images: { receipt: stageReceipt() } } },
  });
  expect(state.serverError).toBe("");
  expect(state.contentType).toMatch(/^multipart\/form-data; boundary=/);
  expect(state.fields).toEqual(["metadata", "file"]);
  expect(state.filename).toBe("index.js");
  expect(state.source).toBe(uploadBuild().sources.images);
  expect(state.metadata).toEqual({
    entrypoint_path: "index.js",
    verify_jwt: true,
    name: "eb-images",
  });
  await open(page, state.origin);
  expect(await stage(page)).toMatchObject({
    ok: true,
    record: { stages: { images: { receipt: stageReceipt() } } },
  });
  expect(state.uploads).toBe(1);
  expect(state.writes).toBe(2);
});
test("a lost upload reply survives reload without a repeated multipart request", async ({
  page,
  context,
}, testInfo) => {
  const state = await routeFixture(context);
  state.loseUpload = true;
  await open(page, state.origin);
  expect(await stage(page)).toEqual({ ok: false, error: "retry_later" });
  const firstDispatches = await page.evaluate(() => window.uploadDispatches),
    firstDeliveries = state.uploads;
  expect(firstDispatches).toBe(1);
  await open(page, state.origin);
  expect(await stage(page)).toMatchObject({
    ok: true,
    record: { stages: { images: { dispatched: true, receipt: null } } },
  });
  const resumedDispatches = await page.evaluate(() => window.uploadDispatches);
  expect(resumedDispatches).toBe(0);
  expect(state.uploads).toBe(firstDeliveries);
  await testInfo.attach("upload-delivery-observations", {
    contentType: "application/json",
    body: JSON.stringify({
      firstDispatches,
      firstDeliveries,
      resumedDispatches,
      finalDeliveries: state.uploads,
      remoteWrites: state.writes,
    }),
  });
  expect(state.writes).toBe(1);
});
test("a lost upload reply reaches the server exactly once", async ({
  page,
  context,
  browserName,
}) => {
  // Chromium's network stack resends the app's single request after a dropped connection.
  // The case above holds what the app controls. This one turns red if Chromium stops.
  test.fail(browserName === "chromium", "D2030: Chromium resends the upload");
  const state = await routeFixture(context);
  state.loseUpload = true;
  await open(page, state.origin);
  await stage(page);
  expect(state.uploads).toBe(1);
});
test("a committed local receipt resynchronizes after a refused remote write and reload", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context);
  state.failReceipt = true;
  await open(page, state.origin);
  expect(await stage(page)).toEqual({ ok: false, error: "retry_later" });
  await open(page, state.origin);
  expect(await stage(page)).toMatchObject({
    ok: true,
    record: { stages: { images: { receipt: stageReceipt() } } },
  });
  expect(state.uploads).toBe(1);
  expect(state.writes).toBe(2);
});
test("two browser tabs cannot send two uploads for the same original claim", async ({
  page,
  context,
}) => {
  const state = await routeFixture(context),
    other = await context.newPage();
  await open(page, state.origin);
  await open(other, state.origin);
  await Promise.all([stage(page), stage(other)]);
  expect(state.uploads).toBe(1);
  await open(page, state.origin);
  expect(await stage(page)).toMatchObject({
    ok: true,
    record: { stages: { images: { receipt: stageReceipt() } } },
  });
  expect(state.uploads).toBe(1);
  await other.close();
});
