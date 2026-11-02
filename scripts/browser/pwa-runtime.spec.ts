import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  expect,
  test as base,
  chromium,
  webkit,
  type BrowserContext,
  type Page,
} from "@playwright/test";
declare const navigator: {
  serviceWorker: {
    controller: object | null;
    getRegistration(): Promise<
      | {
          active: { state: string } | null;
          waiting: { postMessage(value: unknown): void } | null;
          update(): Promise<unknown>;
          unregister(): Promise<boolean>;
        }
      | undefined
    >;
  };
};
declare const caches: {
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
  open(name: string): Promise<{ keys(): Promise<Request[]> }>;
};
const origins = new WeakMap<BrowserContext, string>();
const external = new WeakMap<BrowserContext, string[]>();
const revisions = new WeakMap<BrowserContext, () => void>();
const servers: Server[] = [];
const files = new Map<string, Buffer>();
const test = base.extend({
  context: async ({ browserName, locale }, use) => {
    if (files.size === 0) {
      const root = "apps/web/dist";
      for (const name of await readdir(root, { recursive: true })) {
        if (!/\.(?:js|css|html|svg|webmanifest|woff2?|png)$/.test(name))
          continue;
        files.set("/" + name, await readFile(join(root, name)));
      }
      if (!files.has("/sw.js") || !files.has("/index.html"))
        throw new Error("Build the application before its PWA checks");
    }
    let revision = 1,
      active = true;
    const server = createServer((request, response) => {
      if (!active || request.method !== "GET") {
        response.writeHead(410);
        response.end();
        return;
      }
      const path = new URL(request.url ?? "/", "http://fixture.invalid")
        .pathname;
      const name = /^\/(?:groups|budgets|preferences|user\/settings)?$/.test(
        path,
      )
        ? "/index.html"
        : path;
      let bytes = files.get(name);
      if (bytes && name === "/sw.js")
        bytes = Buffer.concat([
          bytes,
          Buffer.from(
            `\n/* Isolated update fixture revision ${revision}. */\n`,
          ),
        ]);
      const type = name.endsWith(".html")
        ? "text/html"
        : name.endsWith(".css")
          ? "text/css"
          : name.endsWith(".svg")
            ? "image/svg+xml"
            : name.endsWith(".png")
              ? "image/png"
              : name.endsWith(".webmanifest")
                ? "application/manifest+json"
                : name.endsWith(".woff2")
                  ? "font/woff2"
                  : "text/javascript";
      response.writeHead(bytes ? 200 : 404, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(bytes);
    });
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing PWA fixture port");
    const origin = `http://127.0.0.1:${address.port}`;
    const profile = await mkdtemp(join(tmpdir(), "eb-pwa-runtime-"));
    try {
      const context = await (
        browserName === "webkit" ? webkit : chromium
      ).launchPersistentContext(profile, {
        headless: true,
        serviceWorkers: "allow",
        baseURL: origin,
        ...(locale ? { locale } : {}),
      });
      origins.set(context, origin);
      revisions.set(context, () => {
        revision++;
      });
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
  await page.goto(origins.get(context)!);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect(
    page.getByRole("heading", { name: "Essential Budget", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reload", exact: true }),
  ).toHaveCount(0);
});
test.afterEach(async ({ page, context }) => {
  expect(external.get(context)).toEqual([]);
  await context.setOffline(false);
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.unregister();
    for (const key of await caches.keys()) await caches.delete(key);
  });
});
async function waiting(page: Page, context: BrowserContext) {
  revisions.get(context)!();
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error("Missing native PWA registration");
    await registration.update();
  });
  await page.waitForFunction(async () =>
    Boolean((await navigator.serviceWorker.getRegistration())?.waiting),
  );
}
test("registers the built application and opens its shell offline without caching financial routes", async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  await page.goto(origins.get(context)! + "/budgets");
  await expect(
    page.getByRole("heading", { name: "Essential Budget", level: 1 }),
  ).toBeVisible();
  expect(
    await page.evaluate(async () => {
      const response = await fetch(
        "/__eb_archive__/00000000-0000-4000-8000-000000000001",
      );
      return {
        status: response.status,
        type: response.headers.get("content-type"),
        cache: response.headers.get("cache-control"),
      };
    }),
  ).toEqual({ status: 404, type: null, cache: "no-store" });
  expect(
    await page.evaluate(async () => {
      try {
        await fetch("/rest/v1/budgets");
        return "unexpected response";
      } catch {
        return "network unavailable";
      }
    }),
  ).toBe("network unavailable");
  const cached = await page.evaluate(async () => {
    const paths: string[] = [];
    for (const name of await caches.keys())
      for (const request of await (await caches.open(name)).keys())
        paths.push(new URL(request.url).pathname);
    return paths;
  });
  expect(cached).toContain("/index.html");
  expect(
    cached.some((path) => /__eb_archive__|\/rest\/|\/auth\//.test(path)),
  ).toBe(false);
});
test("keeps the current page until the user accepts a waiting update", async ({
  page,
  context,
}) => {
  await page.evaluate(() => {
    (globalThis as unknown as { fixtureMarker: string }).fixtureMarker =
      "unsaved synthetic draft";
  });
  await waiting(page, context);
  await expect(
    page.getByRole("button", { name: "Reload", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (globalThis as unknown as { fixtureMarker: string }).fixtureMarker,
    ),
  ).toBe("unsaved synthetic draft");
  await Promise.all([
    page.waitForEvent("load"),
    page.getByRole("button", { name: "Reload", exact: true }).click(),
  ]);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  expect(await page.evaluate(() => "fixtureMarker" in globalThis)).toBe(false);
  await expect(
    page.getByRole("button", { name: "Reload", exact: true }),
  ).toHaveCount(0);
});
test("an update activated by another page still waits for this page's reload action", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  try {
    await other.goto(origins.get(context)!);
    await other.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await page.evaluate(() => {
      (globalThis as unknown as { fixtureMarker: string }).fixtureMarker =
        "preserve this page";
    });
    await waiting(page, context);
    await expect(
      other.getByRole("button", { name: "Reload", exact: true }),
    ).toBeVisible();
    await Promise.all([
      other.waitForEvent("load"),
      other.getByRole("button", { name: "Reload", exact: true }).click(),
    ]);
    await page.waitForFunction(
      async () =>
        (await navigator.serviceWorker.getRegistration())?.waiting === null,
    );
    await expect(
      page.getByRole("button", { name: "Reload", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          (globalThis as unknown as { fixtureMarker: string }).fixtureMarker,
      ),
    ).toBe("preserve this page");
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("button", { name: "Reload", exact: true }).click(),
    ]);
    expect(await page.evaluate(() => "fixtureMarker" in globalThis)).toBe(
      false,
    );
  } finally {
    await other.close();
  }
});

test("Chromium accepts the built manifest and icon for installation", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Native installability inspection uses Chromium's protocol",
  );
  const session = await context.newCDPSession(page);
  try {
    const result: unknown = await session.send("Page.getInstallabilityErrors");
    expect(result).toEqual({ installabilityErrors: [] });
  } finally {
    await session.detach();
  }
});

test.describe("Spanish update prompt", () => {
  test.use({ locale: "es-ES" });
  test("uses Spanish copy and allows postponing a native update", async ({
    page,
    context,
  }) => {
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await page.evaluate(() => {
      (globalThis as unknown as { fixtureMarker: string }).fixtureMarker =
        "preserve localized page";
    });
    await waiting(page, context);
    await expect(
      page.getByRole("button", { name: "Volver a cargar", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Más tarde", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Volver a cargar", exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (globalThis as unknown as { fixtureMarker: string }).fixtureMarker,
      ),
    ).toBe("preserve localized page");
  });
});
