import { expect, test } from "@playwright/test";
import { browserTestOrigins } from "./servers.js";

for (const width of [360, 768, 1280]) {
  test(`local startup preserves accessible translated progress at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(
      `${browserTestOrigins.development}/tests/foundation-harness.html?view=startup&state=recovering&language=es&scale=2`,
    );
    const status = page.getByRole("status");
    await expect(status).toHaveText("Recuperando tu base de datos local…");
    await expect(status).toHaveAttribute("aria-live", "polite");
    const stop = page.getByRole("button", { name: "Dejar de esperar" });
    await stop.focus();
    await expect(stop).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: testInfo.outputPath("startup-progress.png"),
    });
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("El inicio local puede continuar en segundo plano."),
    ).toBeVisible();
    await expect(page.getByRole("status")).toContainText("Dejaste de esperar");
    await expect(page.locator("ion-spinner")).toHaveCount(0);
  });
}

test("progress failures expose explicit retry and stop controls", async ({
  page,
}) => {
  await page.goto(
    `${browserTestOrigins.development}/tests/foundation-harness.html?view=startup&state=error`,
  );
  await expect(page.getByRole("alert")).toContainText(
    "Startup progress is unavailable",
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Waiting for local startup…",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Startup progress is unavailable",
  );
  await page.getByRole("button", { name: "Stop waiting" }).click();
  await expect(page.getByText("You stopped waiting")).toBeVisible();
});
