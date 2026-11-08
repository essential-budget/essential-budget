import { expect, test } from "@playwright/test";
import { browserTestOrigins } from "./servers.js";

test("production Worker prepares and verifies portable keys without blocking UI or storing secrets", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== browserTestOrigins.development)
      external.push("unexpected-origin");
  });
  await page.goto(
    browserTestOrigins.development + "/tests/recovery-harness.html",
  );
  await page.getByRole("button", { name: "Prepare synthetic key" }).click();
  await expect(page.locator("#result")).toHaveText("prepared", {
    timeout: 30000,
  });
  expect(
    Number(await page.locator("#result").getAttribute("data-heartbeats")),
  ).toBeGreaterThan(2);
  await expect(page.locator("#workers")).toHaveText("1/1");
  await page.getByRole("button", { name: "Try wrong passphrase" }).click();
  await expect(page.locator("#result")).toHaveText("recovery_invalid", {
    timeout: 30000,
  });
  await page
    .getByRole("button", { name: "Verify synthetic key", exact: true })
    .click();
  await expect(page.locator("#result")).toHaveText("verified", {
    timeout: 30000,
  });
  await expect(page.locator("#workers")).toHaveText("3/3");
  expect(
    await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      databases: (await indexedDB.databases()).length,
    })),
  ).toEqual({ local: 0, session: 0, databases: 0 });
  expect(external).toEqual([]);
});

for (const action of ["Cancel operation", "Change synthetic group"]) {
  test(`actual Worker termination survives ${action.toLowerCase()} and permits retry`, async ({
    page,
  }) => {
    await page.goto(
      browserTestOrigins.development + "/tests/recovery-harness.html",
    );
    await page.getByRole("button", { name: "Prepare synthetic key" }).click();
    await expect(page.locator("#result")).toHaveText("working");
    await page.getByRole("button", { name: action }).click();
    await expect(page.locator("#result")).toHaveText("cancelled");
    await expect(page.locator("#workers")).toHaveText("1/1");
    await page.getByRole("button", { name: "Prepare synthetic key" }).click();
    await expect(page.locator("#result")).toHaveText("prepared", {
      timeout: 30000,
    });
    await expect(page.locator("#workers")).toHaveText("2/2");
  });
}
