import { expect } from "@playwright/test";
import { test } from "./fixture.js";
import { observeBrowserMemory } from "./memory.js";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("derives and recovers the identity in a worker while the UI keeps responding", async ({
  page,
  context,
  browserName,
}) => {
  const browser = context.browser();
  if (!browser) throw new Error("Browser process unavailable for measurement");
  const memory = await observeBrowserMemory(browser);
  try {
    const before = Number(await page.locator("#heartbeat").textContent());
    await page.getByRole("button", { name: "Run recovery derivation" }).click();
    await expect(page.locator("#status")).toHaveText("deriving");
    await expect
      .poll(async () => Number(await page.locator("#heartbeat").textContent()))
      .toBeGreaterThan(before + 3);
    await expect(page.locator("#status")).toHaveText("complete", {
      timeout: 60000,
    });
    await expect(
      page.getByRole("button", { name: "Cancel derivation" }),
    ).toBeDisabled();
    const measurement = await page.locator("#measurement").textContent();
    const memoryResult = await memory.stop();
    console.info(
      JSON.stringify({
        proof: "browser-worker-identity",
        browserName,
        measurement,
        ...memoryResult,
      }),
    );
    expect(memoryResult.memorySampleCount).toBeGreaterThan(2);
    expect(
      await page.evaluate(() => ({
        local: localStorage.length,
        session: sessionStorage.length,
      })),
    ).toEqual({ local: 0, session: 0 });
  } finally {
    await memory.stop();
  }
});

test("cancels active derivation and rejects late worker completion", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Run recovery derivation" }).click();
  await expect(page.locator("#status")).toHaveText("deriving");
  await page.getByRole("button", { name: "Cancel derivation" }).click();
  await expect(page.locator("#status")).toHaveText("canceled");
  await expect(
    page.getByRole("button", { name: "Cancel derivation" }),
  ).toBeDisabled();
  await page.waitForTimeout(2000);
  await expect(page.locator("#status")).toHaveText("canceled");
  await expect(page.locator("#measurement")).toHaveText("");
});

for (const [button, outcome] of [
  ["Test allocation refusal", "allocation-refused"],
  ["Test worker failure", "worker-failed"],
  ["Test worker timeout", "timed-out"],
] as const) {
  test(`${button} leaves controls usable for another attempt`, async ({
    page,
  }) => {
    await page.getByRole("button", { name: button }).click();
    await expect(page.locator("#status")).toHaveText(outcome);
    await expect(
      page.getByRole("button", { name: "Cancel derivation" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Run recovery derivation" }).click();
    await expect(page.locator("#status")).toHaveText("complete", {
      timeout: 60000,
    });
  });
}
