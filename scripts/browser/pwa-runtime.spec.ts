import { expect, type Page, type BrowserContext } from "@playwright/test";
import { readFileSync } from "node:fs";
import { hygienePolicySchema } from "../policy/hygiene.js";
import { test, origins, external, revisions } from "./pwa-app-fixture.js";
const decoder = hygienePolicySchema
  .parse(JSON.parse(readFileSync("hygiene-policy.json", "utf8")))
  .reviewedPackageBinaries.find(
    (entry) => entry.package === "@imagemagick/magick-wasm",
  );
if (!decoder) throw new Error("Missing reviewed recovery decoder");
const decoderAsset = decoder.artifactPaths[0]!.replace("apps/web/dist", "");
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
test("opens Planner, History and Reports links offline using only the static shell", async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  const budget = "00000000-0000-4000-8000-000000000020";
  for (const suffix of [
    "/planner/grid",
    "/history?search=rent",
    "/reports",
    "/reports/account-balance",
    "/reports/category?period=monthly",
    "/reports/unresolved-expenses",
    "/reports/cashflow-sankey",
    "/planner/calendar?itemId=00000000-0000-4000-8000-000000000051&dueDate=2026-11-09",
  ]) {
    const response = await page.goto(
      `${origins.get(context)!}/budgets/${budget}${suffix}`,
    );
    expect(response?.status()).toBe(200);
    await expect(page.locator("#root ion-app")).toBeVisible();
  }
  expect(
    await page.evaluate(async () => {
      const archive = await fetch(
        "/__eb_archive__/00000000-0000-4000-8000-000000000001",
      );
      let api = "unexpected response";
      try {
        await fetch("/rest/v1/budgets");
      } catch {
        api = "network unavailable";
      }
      const stored: string[] = [];
      for (const name of await caches.keys())
        for (const request of await (await caches.open(name)).keys())
          stored.push(new URL(request.url).pathname);
      return {
        archive: {
          status: archive.status,
          type: archive.headers.get("content-type"),
          cache: archive.headers.get("cache-control"),
        },
        api,
        financialPaths: stored.filter(
          (path) =>
            path.startsWith("/budgets/") ||
            path.startsWith("/rest/") ||
            path.startsWith("/__eb_archive__/"),
        ),
      };
    }),
  ).toEqual({
    archive: { status: 404, type: null, cache: "no-store" },
    api: "network unavailable",
    financialPaths: [],
  });
});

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
  expect(cached).toContain(decoderAsset);
  const notices = decoder.notice.path.replace("apps/web/public", "");
  expect(cached).toContain(notices);
  expect(cached).toContain("/grid-notices.txt");
  expect(
    await page.evaluate(async () => (await fetch("/grid-notices.txt")).text()),
  ).toBe(readFileSync("apps/web/public/grid-notices.txt", "utf8"));
  const gridAssets = [
    /\/BudgetsGrid-[\w-]+\.js$/,
    /\/DataGrid-[\w-]+\.js$/,
    /\/DataGrid-[\w-]+\.css$/,
  ].map((pattern) => {
    const matches = cached.filter((path) => pattern.test(path));
    expect(matches).toHaveLength(1);
    return matches[0]!;
  });
  expect(
    await page.evaluate(
      async (paths) =>
        Promise.all(paths.map(async (path) => (await fetch(path)).status)),
      gridAssets,
    ),
  ).toEqual([200, 200, 200]);

  expect(
    await page.evaluate(async (path) => {
      const response = await fetch(path),
        bytes = await response.arrayBuffer();
      return {
        status: response.status,
        sha256: [
          ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        ]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      };
    }, notices),
  ).toEqual({ status: 200, sha256: decoder.notice.sha256 });
  expect(
    cached.filter((path) =>
      /\/portable-recovery\.worker-[\w-]+\.js$/.test(path),
    ),
  ).toHaveLength(1);
  expect(
    await page.evaluate(async (path) => {
      const response = await fetch(path),
        bytes = await response.arrayBuffer();
      return {
        status: response.status,
        bytes: bytes.byteLength,
        sha256: [
          ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        ]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      };
    }, decoderAsset),
  ).toEqual({ status: 200, bytes: decoder.byteSize, sha256: decoder.sha256 });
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
