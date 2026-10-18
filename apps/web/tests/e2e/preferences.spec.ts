import { expect, test, type Page, type Locator } from "@playwright/test";
import { browserTestOrigins } from "./servers.js";

async function openModal(page: Page, trigger: Locator) {
  const presented = page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        document.addEventListener("ionModalDidPresent", () => resolve(), {
          once: true,
        });
      }),
  );
  await trigger.click();
  await presented;
}

for (const origin of [browserTestOrigins.web, browserTestOrigins.desktop]) {
  test(`preferences persist separate language and formats in built shell ${origin}`, async ({
    page,
  }) => {
    await page.goto(origin);
    const chunks: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("settings-catalog"))
        chunks.push(request.url());
    });
    await page
      .getByRole("button", { name: "Preferences", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Your preferences" }),
    ).toBeVisible();
    expect(chunks.length).toBeGreaterThan(0);
    await expect(page.getByText(/Example: \$1,234\.56/)).toBeVisible();
    await openModal(
      page,
      page.getByRole("button", { name: "Edit preferences" }),
    );
    const modal = page.locator("ion-modal");
    await expect(
      page.getByRole("dialog", { name: "Your preferences" }),
    ).toBeVisible();
    await expect(modal).toBeVisible();
    await modal.getByLabel("Interface language").selectOption("es");
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByText("Preferencias guardadas.")).toBeVisible();
    await expect(page.getByText(/Ejemplo: \$1,234\.56/)).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Tus preferencias" }),
    ).toBeVisible();
    await openModal(
      page,
      page.getByRole("button", { name: "Editar preferencias" }),
    );
    await expect(
      page.getByRole("dialog", { name: "Tus preferencias" }),
    ).toBeVisible();
    await page.getByLabel("Formato de números y fechas").selectOption("es-ES");
    await page.getByLabel("Apariencia").selectOption("dark");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByText(/Ejemplo: 1234,56/)).toBeVisible();
    await page.getByRole("button", { name: "Atrás" }).click();
    await expect(
      page.getByRole("heading", { name: "Essential Budget" }),
    ).toBeVisible();
  });
}

test("keyboard focus, Escape and discard confirmation use one dismissal boundary", async ({
  page,
}) => {
  await page.goto(`${browserTestOrigins.web}/preferences`);
  const trigger = page.getByRole("button", { name: "Edit preferences" });
  await openModal(page, trigger);
  const modal = page.locator("ion-modal");
  await expect(
    page.getByRole("dialog", { name: "Your preferences" }),
  ).toBeVisible();
  await expect(modal).toBeVisible();
  await modal.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(
    modal.getByRole("button", { name: "Close", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(modal).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await openModal(page, trigger);
  await modal.getByLabel("Interface language").selectOption("es");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Keep editing" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByRole("alertdialog")).not.toBeVisible();
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(modal).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("a lazy namespace failure is recoverable without reloading the session", async ({
  page,
}) => {
  await page.goto(`${browserTestOrigins.web}`);
  let fail = true;
  await page.route("**/*settings-catalog*", async (route) => {
    if (fail) await route.abort();
    else await route.continue();
  });
  await page.getByRole("button", { name: "Preferences", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "This page could not load",
  );
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { name: "Your preferences" }),
  ).toBeVisible();
});

test("production ignores pseudo-locale query parameters", async ({ page }) => {
  await page.goto(`${browserTestOrigins.web}/?localePreview=en-XB`);
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(
    page.getByRole("heading", { name: "Essential Budget" }),
  ).toBeVisible();
});

test("direct page entry uses the home fallback when there is no app history", async ({
  page,
}) => {
  await page.goto(`${browserTestOrigins.web}/preferences`);
  await expect(
    page.getByRole("heading", { name: "Your preferences" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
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
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.fontSize = "24px";
    root.style.setProperty("--ion-safe-area-top", "62px");
    root.style.setProperty("--ion-safe-area-bottom", "34px");
    root.style.setProperty("--ion-safe-area-left", "40px");
    root.style.setProperty("--ion-safe-area-right", "40px");
  });
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  expect(
    await main
      .locator(".app-shell")
      .evaluate((element) => getComputedStyle(element).paddingTop),
  ).toBe("62px");
  expect(
    await main
      .locator(".app-shell")
      .evaluate((element) => getComputedStyle(element).paddingLeft),
  ).toBe("40px");
  await openModal(page, page.getByRole("button", { name: "Edit preferences" }));
  const modal = page.locator("ion-modal");
  await expect(
    page.getByRole("dialog", { name: "Your preferences" }),
  ).toBeVisible();
  const heading = modal.getByRole("heading", { name: "Your preferences" });
  expect((await heading.boundingBox())?.y).toBeGreaterThanOrEqual(62);
  expect((await heading.boundingBox())?.y).toBeLessThan(110);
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
    "#12231c",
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
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(
      `${browserTestOrigins.development}/preferences?localePreview=${locale}`,
    );
    await openModal(page, page.getByRole("button", { name: /Edit|Eediit/i }));
    const modal = page.locator("ion-modal");
    await expect(modal).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(
      "dir",
      locale === "en-XB" ? "rtl" : "ltr",
    );
    const bounds = await modal.boundingBox();
    expect(bounds?.width).toBeLessThanOrEqual(360);
    expect(
      await modal
        .locator("fieldset")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`${locale}.png`),
      fullPage: true,
    });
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
