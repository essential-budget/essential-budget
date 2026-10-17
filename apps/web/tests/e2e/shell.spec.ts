import { expect, test } from "@playwright/test";
for (const [runtime, port] of [
  ["web", 4173],
  ["desktop", 4174],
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
    await page.goto(`http://127.0.0.1:${port}`);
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
