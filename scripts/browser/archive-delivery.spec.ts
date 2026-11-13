import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  expect,
  test as base,
  chromium,
  webkit,
  type Page,
  type BrowserContext,
} from "@playwright/test";
interface Probe {
  startProductionReport(
    id: string,
    kind: "csv" | "xlsx",
    large: boolean,
  ): Promise<{ id: string; bytes: number; url: string }>;
  start(
    id: string,
    large: boolean,
    slow: boolean,
  ): Promise<{ id: string; bytes: number; url: string }>;
  done(): Promise<unknown>;
  cancel(): void;
  terminate(): Promise<void>;
  reclaim(id: string): Promise<unknown>;
  recover(large: boolean): Promise<unknown>;
  startReport(
    id: string,
    large: boolean,
  ): Promise<{ id: string; bytes: number; url: string }>;
  recoverReport(large: boolean): Promise<unknown>;
  startWorkbook(
    id: string,
    large: boolean,
  ): Promise<{ id: string; bytes: number; url: string }>;
  recoverWorkbook(large: boolean): Promise<unknown>;
  startCsv(
    id: string,
    large: boolean,
  ): Promise<{ id: string; bytes: number; url: string }>;
  recoverCsv(large: boolean): Promise<unknown>;

  recoverWorker(mode: string): Promise<unknown>;
}
declare const navigator: {
  serviceWorker: {
    controller: object | null;
    getRegistrations(): Promise<{ unregister(): Promise<boolean> }[]>;
    getRegistration(): Promise<{ unregister(): Promise<boolean> } | undefined>;
  };
  storage: {
    getDirectory(): Promise<{
      getDirectoryHandle(name: string): Promise<unknown>;
      removeEntry(name: string, options: { recursive: true }): Promise<void>;
    }>;
  };
};
declare const caches: {
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
};
const origins = new WeakMap<BrowserContext, string>();
const external = new WeakMap<BrowserContext, string[]>();
const servers: Server[] = [];
const test = base.extend({
  context: async ({ browserName }, use) => {
    // Native service workers cannot use Playwright's page-only route proxy.
    // Reserve a genuinely unique loopback origin for each test, retaining the
    // listener through this worker's tests so the OS cannot recycle its port.
    let active = true;
    const server = createServer((request, response) => {
      if (!active) {
        response.writeHead(410);
        response.end();
        return;
      }
      const path = request.url;
      if (
        request.method !== "GET" ||
        !path ||
        !/^\/(?:empty|sw\.js|production-report-export\.worker\.js|image-validator\.wasm|assets\/magick-[\w-]+\.wasm|(?:portable|production)-recovery\.worker\.js|archive-delivery\.(?:main|worker|sw)\.js)?$/.test(
          path,
        )
      ) {
        response.writeHead(404);
        response.end();
        return;
      }
      void fetch("http://127.0.0.1:18478" + path)
        .then(async (upstream) => {
          response.writeHead(
            upstream.status,
            Object.fromEntries(upstream.headers),
          );
          response.end(Buffer.from(await upstream.arrayBuffer()));
        })
        .catch(() => {
          response.writeHead(502);
          response.end();
        });
    });
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing fixture port");
    const origin = `http://127.0.0.1:${address.port}`;
    const profile = await mkdtemp(join(tmpdir(), "eb-archive-delivery-"));
    try {
      const context = await (
        browserName === "webkit" ? webkit : chromium
      ).launchPersistentContext(profile, {
        headless: true,
        acceptDownloads: true,
        serviceWorkers: "allow",
        baseURL: origin,
      });
      origins.set(context, origin);
      const requests: string[] = [];
      external.set(context, requests);
      context.on("request", (request) => {
        if (new URL(request.url()).origin !== origin)
          requests.push(request.url());
      });
      await context.route("**/*", async (route) => {
        if (new URL(route.request().url()).origin === origin)
          await route.continue();
        else await route.abort();
      });
      try {
        await use(context);
      } finally {
        await context.close();
      }
    } finally {
      active = false;
      await rm(profile, { recursive: true, force: true });
    }
  },
});
test.afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
test.beforeEach(async ({ page, context }) => {
  const origin = origins.get(context);
  if (!origin) throw new Error("Missing origin");
  await page.goto(origin + "/empty");
  expect(
    await page.evaluate(async () => ({
      registrations: (await navigator.serviceWorker.getRegistrations()).length,
      caches: await caches.keys(),
      controlled: navigator.serviceWorker.controller !== null,
    })),
  ).toEqual({ registrations: 0, caches: [], controlled: false });
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try {
      await root.getDirectoryHandle("essential-budget-archive-staging-v1");
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError")
        return;
      throw error;
    }
    throw new Error("Download fixture origin is not empty");
  });
  await page.goto(origin);
  await page.waitForFunction(() => "archiveDeliveryProbe" in globalThis);
});
test.afterEach(async ({ page, context }) => {
  expect(external.get(context)).toEqual([]);
  await page.evaluate(async () => {
    await (
      globalThis as unknown as { archiveDeliveryProbe: Probe }
    ).archiveDeliveryProbe.terminate();
    for (const registration of await navigator.serviceWorker.getRegistrations())
      await registration.unregister();
    for (const name of await caches.keys()) await caches.delete(name);
    // This recursive teardown is restricted to the unique synthetic origin.
    const root = await navigator.storage.getDirectory();
    try {
      await root.removeEntry("essential-budget-archive-staging-v1", {
        recursive: true,
      });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError"))
        throw error;
    }
  });
});
function start(page: Page, large = false, slow = false, id = randomUUID()) {
  return page.evaluate(
    ({ id, large, slow }) =>
      (
        globalThis as unknown as { archiveDeliveryProbe: Probe }
      ).archiveDeliveryProbe.start(id, large, slow),
    { id, large, slow },
  );
}
function done(page: Page) {
  return page.evaluate(() =>
    (
      globalThis as unknown as { archiveDeliveryProbe: Probe }
    ).archiveDeliveryProbe.done(),
  );
}
async function save(page: Page, filename = "essential-budget-backup.zip") {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#download").click(),
  ]);
  expect(download.suggestedFilename()).toBe(filename);
  return download;
}
test("production Worker cancellation settles before storage reclamation and permits another export", async ({
  page,
}) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = randomUUID();
    await page.evaluate(
      (id) =>
        (
          globalThis as unknown as { archiveDeliveryProbe: Probe }
        ).archiveDeliveryProbe.startProductionReport(id, "csv", false),
      id,
    );
    expect(
      await page.evaluate(async () => {
        const probe = (globalThis as unknown as { archiveDeliveryProbe: Probe })
          .archiveDeliveryProbe;
        probe.cancel();
        try {
          await probe.done();
          return null;
        } catch (error) {
          return typeof error === "object" && error !== null && "code" in error
            ? error.code
            : null;
        }
      }),
    ).toBe("cancelled");
    expect(
      await page.evaluate(
        (id) =>
          (
            globalThis as unknown as { archiveDeliveryProbe: Probe }
          ).archiveDeliveryProbe.reclaim(id),
        id,
      ),
    ).toEqual({ state: "complete", cleanup: true });
  }
});
for (const production of [false, true])
  for (const format of ["workbook", "CSV"] as const)
    for (const large of [false, true])
      test(`${production ? "production Worker " : ""}saves and recovers a protected ${large ? "large" : "small"} ${format}`, async ({
        page,
      }) => {
        const offer = await page.evaluate(
          ({ id, large, format, production }) => {
            const probe = (
              globalThis as unknown as { archiveDeliveryProbe: Probe }
            ).archiveDeliveryProbe;
            return production
              ? probe.startProductionReport(
                  id,
                  format === "workbook" ? "xlsx" : "csv",
                  large,
                )
              : format === "workbook"
                ? probe.startWorkbook(id, large)
                : probe.startCsv(id, large);
          },
          { id: randomUUID(), large, format, production },
        );
        const download = await save(page, "essential-budget-report.zip");
        const path = await download.path();
        if (!path) throw Error("Missing saved document archive");
        expect(await download.failure()).toBeNull();
        expect((await stat(path)).size).toBe(offer.bytes);
        const checked = spawnSync(
          "python3",
          [
            "-c",
            "import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.namelist() == ['key.age','manifest.age','document.age']\n assert z.testzip() is None",
            path,
          ],
          { encoding: "utf8" },
        );
        expect(checked.status).toBe(0);
        expect(await done(page)).toEqual({ state: "delivered", cleanup: true });
        await page.locator("#saved").setInputFiles(path);
        expect(
          await page.evaluate(
            ({ large, format }) => {
              const probe = (
                globalThis as unknown as { archiveDeliveryProbe: Probe }
              ).archiveDeliveryProbe;
              return format === "workbook"
                ? probe.recoverWorkbook(large)
                : probe.recoverCsv(large);
            },
            { large, format },
          ),
        ).toEqual({
          state: format === "workbook" ? "workbook-recovered" : "csv-recovered",
          records: large ? (format === "workbook" ? 4099 : 4100) : 3,
          exact: true,
          protectedIdentity: true,
        });
        await download.delete();
        expect(
          await page.evaluate(
            async (url) => (await fetch(url)).status,
            offer.url,
          ),
        ).toBe(404);
      });
for (const large of [false, true])
  test(`saves and recovers a protected ${large ? "large" : "small"} report with its fixed filename`, async ({
    page,
  }) => {
    const offer = await page.evaluate(
      ({ id, large }) =>
        (
          globalThis as unknown as { archiveDeliveryProbe: Probe }
        ).archiveDeliveryProbe.startReport(id, large),
      { id: randomUUID(), large },
    );
    const download = await save(page, "essential-budget-report.zip");
    const path = await download.path();
    if (!path) throw new Error("No actual saved report");
    expect(await download.failure()).toBeNull();
    expect((await stat(path)).size).toBe(offer.bytes);
    const checked = spawnSync(
      "python3",
      [
        "-c",
        "import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as archive:\n assert archive.namelist() == ['key.age','manifest.age','document.age']\n assert archive.testzip() is None\n print('verified')",
        path,
      ],
      { encoding: "utf8" },
    );
    expect(checked.status).toBe(0);
    expect(checked.stdout.trim()).toBe("verified");
    expect(await done(page)).toEqual({ state: "delivered", cleanup: true });
    await page.locator("#saved").setInputFiles(path);
    expect(
      await page.evaluate(
        (large) =>
          (
            globalThis as unknown as { archiveDeliveryProbe: Probe }
          ).archiveDeliveryProbe.recoverReport(large),
        large,
      ),
    ).toEqual({
      state: "report-recovered",
      plaintextBytes: large ? 16777217 : 65537,
      exact: true,
      protectedIdentity: true,
    });
    await download.delete();
    expect(
      await page.evaluate(async (url) => (await fetch(url)).status, offer.url),
    ).toBe(404);
  });
for (const large of [false, true])
  test(`saves and independently recovers ${large ? "261" : "8"} encrypted entries`, async ({
    page,
  }) => {
    const offer = await start(page, large);
    const download = await save(page);
    const path = await download.path();
    if (!path) throw new Error("No actual saved file");
    expect(await download.failure()).toBeNull();
    expect((await stat(path)).size).toBe(offer.bytes);
    const verified = spawnSync(
      "python3",
      [
        "-c",
        "import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as archive:\n assert len(archive.infolist()) == int(sys.argv[2])\n for entry in archive.infolist():\n  with archive.open(entry) as source:\n   while source.read(65536): pass\n print('verified')",
        path,
        large ? "261" : "8",
      ],
      { encoding: "utf8" },
    );
    expect(verified.status).toBe(0);
    expect(verified.stdout.trim()).toBe("verified");
    expect(await done(page)).toEqual({ state: "delivered", cleanup: true });
    await page.locator("#saved").setInputFiles(path);
    expect(
      await page.evaluate(
        (large) =>
          (
            globalThis as unknown as { archiveDeliveryProbe: Probe }
          ).archiveDeliveryProbe.recover(large),
        large,
      ),
    ).toEqual({
      state: "recovered",
      entries: large ? 261 : 8,
      pages: large ? 2 : 1,
      parts: large ? 257 : 5,
      images: 1,
    });
    await download.delete();
    expect(
      await page.evaluate(async (url) => (await fetch(url)).status, offer.url),
    ).toBe(404);
  });
for (const mode of [
  "small",
  "large",
  "retry",
  "cancel",
  "signout",
  "changed",
  "production",
])
  test(`selected-file recovery Worker ${mode}`, async ({ page }) => {
    await start(page, mode === "large");
    const download = await save(page);
    const path = await download.path();
    if (!path) throw new Error("No actual saved file");
    expect(await download.failure()).toBeNull();
    expect(await done(page)).toEqual({ state: "delivered", cleanup: true });
    await page.locator("#saved").setInputFiles(path);
    const result = await page.evaluate(
      (mode) =>
        (
          globalThis as unknown as { archiveDeliveryProbe: Probe }
        ).archiveDeliveryProbe.recoverWorker(mode),
      mode,
    );
    expect(result).toEqual(
      mode === "cancel" || mode === "signout"
        ? { state: "cancelled", cleanup: true, terminated: true }
        : mode === "changed"
          ? { state: "changed", cleanup: true, terminated: true }
          : {
              state: "recovered",
              passes: 2,
              parts: mode === "large" ? 257 : 5,
              images: 1,
              cleanup: true,
              terminated: true,
            },
    );
    await download.delete();
  });
test("rejects another window, ranges and modified capabilities before a valid download", async ({
  page,
  context,
}) => {
  const offer = await start(page);
  const other = await context.newPage();
  try {
    await other.goto(origins.get(context)!);
    expect(
      await other.evaluate(async (url) => (await fetch(url)).status, offer.url),
    ).toBe(403);
  } finally {
    await other.close();
  }
  expect(
    await page.evaluate(
      async (url) => (await fetch(url + "?copied=1")).status,
      offer.url,
    ),
  ).toBe(404);
  expect(
    await page.evaluate(
      async (url) =>
        (await fetch(url, { headers: { Range: "bytes=0-1" } })).status,
      offer.url,
    ),
  ).toBe(416);
  const download = await save(page);
  expect(await download.failure()).toBeNull();
  expect(await done(page)).toEqual({ state: "delivered", cleanup: true });
  await download.delete();
});
test("browser download cancellation cleans the real encrypted archive", async ({
  page,
}) => {
  const offer = await start(page, false, true);
  expect(offer.bytes).toBeGreaterThan(6000000);
  const download = await save(page);
  await download.cancel();
  expect(await download.failure()).toBe("canceled");
  expect(await done(page)).toEqual({ state: "cancelled", cleanup: true });
});
test("session end invalidates an offered archive and leaves reclaimable cleanup", async ({
  page,
}) => {
  const offer = await start(page);
  await page.evaluate(() =>
    (
      globalThis as unknown as { archiveDeliveryProbe: Probe }
    ).archiveDeliveryProbe.cancel(),
  );
  expect(await done(page)).toEqual({ state: "failed", code: "cancelled" });
  expect(
    await page.evaluate(
      (id) =>
        (
          globalThis as unknown as { archiveDeliveryProbe: Probe }
        ).archiveDeliveryProbe.reclaim(id),
      offer.id,
    ),
  ).toEqual({ state: "complete", cleanup: true });
});
test("terminated producer storage can be reclaimed by a fresh worker", async ({
  page,
}) => {
  const offer = await start(page);
  await page.evaluate(() =>
    (
      globalThis as unknown as { archiveDeliveryProbe: Probe }
    ).archiveDeliveryProbe.terminate(),
  );
  await expect
    .poll(
      () =>
        page.evaluate(
          (id) =>
            (
              globalThis as unknown as { archiveDeliveryProbe: Probe }
            ).archiveDeliveryProbe.reclaim(id),
          offer.id,
        ),
      { timeout: 10000 },
    )
    .toEqual({ state: "complete", cleanup: true });
});

test("session cancellation during browser transfer fails the download and cleans staging", async ({
  page,
}) => {
  const offer = await start(page, false, true);
  const download = await save(page);
  await page.evaluate(() =>
    (
      globalThis as unknown as { archiveDeliveryProbe: Probe }
    ).archiveDeliveryProbe.cancel(),
  );
  expect(await download.failure()).not.toBeNull();
  expect(await done(page)).toEqual({ state: "failed", code: "cancelled" });
  expect(
    await page.evaluate(
      (id) =>
        (
          globalThis as unknown as { archiveDeliveryProbe: Probe }
        ).archiveDeliveryProbe.reclaim(id),
      offer.id,
    ),
  ).toEqual({ state: "complete", cleanup: true });
});
test("a replacement service worker rejects the old capability and fresh cleanup reclaims its producer", async ({
  page,
}) => {
  const offer = await start(page);
  expect(
    await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration())?.unregister(),
    ),
  ).toBe(true);
  await page.reload();
  await page.waitForFunction(
    () =>
      "archiveDeliveryProbe" in globalThis &&
      navigator.serviceWorker.controller !== null,
  );
  expect(
    await page.evaluate(async (url) => {
      const response = await fetch(url);
      return {
        status: response.status,
        cache: response.headers.get("cache-control"),
        sniff: response.headers.get("x-content-type-options"),
      };
    }, offer.url),
  ).toEqual({ status: 404, cache: "no-store", sniff: "nosniff" });
  await expect
    .poll(
      () =>
        page.evaluate(
          (id) =>
            (
              globalThis as unknown as { archiveDeliveryProbe: Probe }
            ).archiveDeliveryProbe.reclaim(id),
          offer.id,
        ),
      { timeout: 10000 },
    )
    .toEqual({ state: "complete", cleanup: true });
});
