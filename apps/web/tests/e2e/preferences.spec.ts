import { expect, test, type Page, type Locator } from "@playwright/test";
import { browserTestOrigins, browserTestTargets } from "./servers.js";

async function openModal(page: Page, trigger: Locator) {
  const presented = page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        document.addEventListener("ionModalDidPresent", () => resolve(), {
          once: true,
        }),
      ),
  );
  await trigger.click();
  await presented;
}
async function openSettings(page: Page) {
  await openModal(
    page,
    page.getByRole("button", { name: "Menu", exact: true }),
  );
  await page
    .locator("ion-modal.show-modal")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
}

for (const [, origin] of browserTestTargets) {
  test(`preferences persist separate language and formats in built shell ${origin}`, async ({
    page,
  }) => {
    await page.goto(origin);
    const chunks: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("settings-catalog"))
        chunks.push(request.url());
    });
    await openSettings(page);
    await expect(page).toHaveURL(`${origin}/user/settings`);
    expect(chunks.length).toBeGreaterThan(0);
    await expect(page.getByText(/Example: \$1,234\.56/)).toBeVisible();
    await openModal(
      page,
      page
        .locator("#language")
        .getByRole("button", { name: "Interface language", exact: true }),
    );
    let modal = page.locator("ion-modal.show-modal");
    await expect(
      page.getByRole("dialog", { name: "Interface language" }),
    ).toBeVisible();
    await modal.getByRole("button", { name: "Español", exact: true }).click();
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByText("Preferencias guardadas.")).toBeVisible();
    await expect(page.getByText(/Ejemplo: \$1,234\.56/)).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Ajustes", level: 1 }),
    ).toBeVisible();
    await openModal(
      page,
      page.locator("#language").getByRole("button", {
        name: "Formato de números y fechas",
        exact: true,
      }),
    );
    modal = page.locator("ion-modal.show-modal");
    await modal
      .getByRole("button", { name: "Español (España)", exact: true })
      .click();
    await modal.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(modal).toHaveCount(0);
    await page.getByRole("switch", { name: "Modo claro", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByText(/Ejemplo: 1234,56/)).toBeVisible();
    await page.getByRole("button", { name: "Ir al inicio" }).click();
    await expect(
      page.getByRole("heading", { name: "Essential Budget" }),
    ).toBeVisible();
  });
}

test("keyboard focus, Escape and discard confirmation use one dismissal boundary", async ({
  page,
  browserName,
}) => {
  await page.goto(`${browserTestOrigins.web}/preferences`);
  const trigger = page
    .locator("#language")
    .getByRole("button", { name: "Interface language", exact: true });
  await openModal(page, trigger);
  const modal = page.locator("ion-modal.show-modal");
  await modal.getByRole("button", { name: "Save", exact: true }).focus();
  // Default macOS WebKit uses Option-Tab to include native buttons.
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  await expect(
    modal.getByRole("button", { name: "Close", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await openModal(page, trigger);
  await modal.getByRole("button", { name: "Español", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Keep editing" }),
  ).toBeFocused();
  await modal.getByRole("button", { name: "English", exact: true }).focus();
  await expect(
    page.getByRole("button", { name: "Keep editing" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Discard changes" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Keep editing" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByRole("alertdialog")).not.toBeVisible();
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(modal).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

for (const label of [
  "Interface language",
  "Number and date format",
  "Date Format",
]) {
  test(`${label} restores pointer-opened dialog focus after Escape and Save`, async ({
    page,
  }) => {
    await page.goto(`${browserTestOrigins.web}/preferences`);
    const trigger = page
      .locator(".app-settings-page")
      .getByRole("button", { name: label, exact: true });
    const home = page.getByRole("button", { name: "Go to home", exact: true });
    const modal = page.locator("ion-modal.show-modal");
    await home.focus();
    await openModal(page, trigger);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await home.focus();
    await openModal(page, trigger);
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modal).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

test.describe("settings catalog network recovery", () => {
  test.use({ serviceWorkers: "block" });
  test("a lazy namespace failure is recoverable without reloading the session", async ({
    page,
  }) => {
    let fail = true;
    let attempts = 0;
    await page.route("**/*settings-catalog*", async (route) => {
      attempts += 1;
      if (fail) await route.abort();
      else await route.continue();
    });
    await page.goto(browserTestOrigins.web);
    await openSettings(page);
    await expect(page.getByRole("alert")).toContainText(
      "This page could not load",
    );
    expect(attempts).toBeGreaterThan(0);
    fail = false;
    await page
      .getByRole("alert")
      .getByRole("button", { name: "Try again" })
      .click();
    await expect(
      page
        .locator("#language")
        .getByRole("button", { name: "Interface language", exact: true }),
    ).toBeVisible();
  });
});

test("production ignores pseudo-locale query parameters", async ({ page }) => {
  await page.goto(`${browserTestOrigins.web}/?localePreview=en-XB`);
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(
    page.getByRole("heading", { name: "Essential Budget" }),
  ).toBeVisible();
});

test("direct settings entry retains keyboard home navigation", async ({
  page,
}) => {
  await page.goto(`${browserTestOrigins.web}/user/settings`);
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Go to home" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${browserTestOrigins.web}/`);
  await expect(
    page.getByRole("heading", { name: "Essential Budget" }),
  ).toBeVisible();
});

test("safe-area padding, enlarged text and reduced motion keep controls reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.goto(`${browserTestOrigins.web}/preferences`);
  await expect(
    page
      .locator("#language")
      .getByRole("button", { name: "Interface language", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--user-font-scale", "24px");
    root.style.setProperty("--user-font-scale-factor", "1.5");
    root.style.setProperty("--ion-safe-area-top", "62px");
    root.style.setProperty("--ion-safe-area-bottom", "34px");
    root.style.setProperty("--ion-safe-area-left", "40px");
    root.style.setProperty("--ion-safe-area-right", "40px");
  });
  expect(
    await page
      .locator(".app-header-toolbar")
      .evaluate((element) => getComputedStyle(element).paddingTop),
  ).toBe("62px");
  await openModal(
    page,
    page
      .locator("#language")
      .getByRole("button", { name: "Interface language", exact: true }),
  );
  const modal = page.locator("ion-modal.show-modal");
  const heading = modal.getByRole("heading", { name: "Interface language" });
  expect((await heading.boundingBox())?.y).toBeGreaterThanOrEqual(62);
  await expect(
    modal.getByRole("button", { name: "Save", exact: true }),
  ).toBeInViewport();
  expect(
    await modal
      .locator("fieldset")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  expect(
    await modal.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .some((animation) => animation.playState === "running"),
    ),
  ).toBe(false);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#1f1f1f",
  );
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#fff",
  );
});

for (const locale of ["en-XA", "en-XB"]) {
  test(`${locale} narrow-screen layout and review screenshot`, async ({
    page,
  }, testInfo) => {
    const missing: string[] = [];
    page.on("console", (message) => {
      if (message.text().startsWith("Missing translation"))
        missing.push(message.text());
    });
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(
      `${browserTestOrigins.development}/preferences?localePreview=${locale}`,
    );
    await openModal(
      page,
      page
        .getByRole("button", {
          name: /Interface language|Iinteerfaacee/i,
          exact: false,
        })
        .last(),
    );
    const modal = page.locator("ion-modal.show-modal");
    await expect(modal).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(
      "dir",
      locale === "en-XB" ? "rtl" : "ltr",
    );
    expect((await modal.boundingBox())?.width).toBeLessThanOrEqual(360);
    expect(
      await modal
        .locator("fieldset")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`${locale}.png`),
      fullPage: true,
    });
    expect(missing).toEqual([]);
  });
}

test("modal failures, timeout cancellation and unmount cleanup retain a retry path", async ({
  page,
}) => {
  await page.goto(`${browserTestOrigins.development}/tests/modal-harness.html`);
  const modal = page.locator("ion-modal");
  await openModal(page, page.getByRole("button", { name: "Open fixture" }));
  await modal.getByRole("button", { name: "Save", exact: true }).click();
  await expect(modal.getByRole("alert")).toHaveText(
    "Something went wrong. Try again.",
  );
  await expect(
    modal.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByLabel("Behavior").selectOption("timeout");
  await openModal(page, page.getByRole("button", { name: "Open fixture" }));
  await modal.getByRole("button", { name: "Save", exact: true }).dblclick();
  await expect(modal.getByRole("alert")).toHaveText(
    "This is taking too long. Try again.",
  );
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByLabel("Calls", { exact: true })).toHaveText("2");
  await expect(page.getByLabel("Aborts", { exact: true })).toHaveText("1");
  await page.getByLabel("Behavior").selectOption("unmount");
  await openModal(page, page.getByRole("button", { name: "Open fixture" }));
  await modal.getByRole("button", { name: "Save", exact: true }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.getByLabel("Aborts", { exact: true })).toHaveText("2");
  await page.getByLabel("Behavior").selectOption("success");
  await openModal(page, page.getByRole("button", { name: "Open fixture" }));
  await modal.getByRole("button", { name: "Save", exact: true }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.getByLabel("Calls", { exact: true })).toHaveText("4");
});

for (const language of ["en", "es"] as const) {
  test(`${language} dialogs translate validated conflicts and uncertain writes without private diagnostics`, async ({
    page,
  }) => {
    await page.goto(
      `${browserTestOrigins.development}/tests/modal-harness.html?language=${language}`,
    );
    const modal = page.locator("ion-modal");
    const save = language === "es" ? "Guardar" : "Save";
    const close = language === "es" ? "Cerrar" : "Close";
    const expected =
      language === "es"
        ? {
            conflict:
              "Este elemento cambió. Vuelve a cargarlo antes de guardar tus cambios.",
            uncertain:
              "La conexión terminó antes de confirmar el resultado. Revisa el estado actual antes de volver a intentarlo.",
            forged: "Algo salió mal. Inténtalo de nuevo.",
          }
        : {
            conflict:
              "This item changed. Reload it before saving your changes.",
            uncertain:
              "The connection ended before the result was confirmed. Check the current state before trying again.",
            forged: "Something went wrong. Try again.",
          };
    for (const mode of ["conflict", "uncertain", "forged"] as const) {
      await page.getByLabel("Behavior").selectOption(mode);
      await openModal(page, page.getByRole("button", { name: "Open fixture" }));
      await modal.getByRole("button", { name: save, exact: true }).click();
      await expect(modal.getByRole("alert")).toHaveText(expected[mode]);
      await expect(
        modal.getByRole("button", { name: save, exact: true }),
      ).toBeEnabled();
      await expect(page.getByText("private synthetic diagnostic")).toHaveCount(
        0,
      );
      await modal.getByRole("button", { name: close, exact: true }).click();
    }
    await expect(page.getByLabel("Calls", { exact: true })).toHaveText("3");
  });
}

test("Escape closes only the foreground dialog while a notification remains visible", async ({
  page,
}) => {
  await page.goto(`${browserTestOrigins.development}/tests/modal-harness.html`);
  await openModal(page, page.getByRole("button", { name: "Open fixture" }));
  const first = page.locator('ion-modal[aria-label="Test dialog"]');
  await first.getByRole("button", { name: "Show notice", exact: true }).click();
  const notice = page.locator("ion-toast");
  await expect(notice).toBeVisible();
  await openModal(
    page,
    first.getByRole("button", { name: "Open second fixture", exact: true }),
  );
  const second = page.locator('ion-modal[aria-label="Second dialog"]');
  await second.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(second).toHaveCount(0);
  await expect(first).toBeVisible();
  await expect(notice).toBeVisible();
  await first.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  await expect(notice).toBeVisible();
  await expect(page.getByLabel("Calls", { exact: true })).toHaveText("0");
});

test("removing one modal preserves another modal's accessibility lock until it closes", async ({
  page,
}) => {
  await page.goto(`${browserTestOrigins.development}/tests/modal-harness.html`);
  await openModal(page, page.getByRole("button", { name: "Open fixture" }));
  const first = page.locator('ion-modal[aria-label="Test dialog"]');
  await first
    .getByRole("button", { name: "Open second fixture", exact: true })
    .click();
  const second = page.locator('ion-modal[aria-label="Second dialog"]');
  await expect(second).toBeVisible();
  await second
    .getByRole("button", { name: "Remove first fixture", exact: true })
    .click();
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await expect(page.locator("#ion-view-container-root")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(page.locator("body")).toHaveClass(/backdrop-no-scroll/);
  await second.getByRole("button", { name: "Close", exact: true }).click();
  await expect(second).toHaveCount(0);
  await expect(page.locator("#ion-view-container-root")).not.toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(page.locator("body")).not.toHaveClass(/backdrop-no-scroll/);
  await page.getByRole("button", { name: "Open fixture", exact: true }).click();
  await expect(first).toBeVisible();
});
