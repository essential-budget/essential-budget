import { expect, test } from "@playwright/test";
import { browserTestOrigins } from "./servers.js";
for (const [runtime, origin] of [
  ["web", browserTestOrigins.web],
  ["desktop", browserTestOrigins.desktop],
] as const) {
  test(`built ${runtime} shell uses the shared UI without external requests`, async ({
    page,
  }) => {
    const external: string[] = [];
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "127.0.0.1") {
        external.push(url.hostname);
        await route.abort();
      } else await route.continue();
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.name));
    await page.goto(origin);
    await expect(
      page.getByRole("heading", { name: "Essential Budget", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("ion-app")).toHaveAttribute(
      "data-runtime",
      runtime,
    );
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.locator("html")).toHaveAttribute(
      "data-version",
      /^\d+\.\d+\.\d+$/,
    );
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}
