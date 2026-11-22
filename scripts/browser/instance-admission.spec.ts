import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { preferenceKey } from "../../packages/core/src/localization.js";
import { connectionLink } from "../../packages/core/src/hosted-connection.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import {
  createAdmissionBrowserFixture,
  admissionToken,
  admissionConnection,
} from "./instance-admission-fixture.js";

declare const HTMLElement: {
  new (): { dataset: Record<string, string | undefined> };
};
declare const document: {
  addEventListener(
    name: string,
    listener: (event: { target: unknown }) => void,
  ): void;
};
declare const navigator: { serviceWorker: { controller: object | null } };
declare const localStorage: {
  length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};
test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state:
  Awaited<ReturnType<typeof createAdmissionBrowserFixture>> | undefined;
let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    document.addEventListener("ionModalWillPresent", (event) => {
      if (event.target instanceof HTMLElement)
        delete event.target.dataset.syntheticPresented;
    });
    document.addEventListener("ionModalDidPresent", (event) => {
      if (event.target instanceof HTMLElement)
        event.target.dataset.syntheticPresented = "true";
    });
  });
});
test.afterEach(async ({ context }) => {
  try {
    expect(errors).toEqual([]);
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    await state?.dispose();
    state = undefined;
  }
});
async function start(page: Page, language: "en" | "es" = "en") {
  state = await createAdmissionBrowserFixture();
  await state.connect(page);
  const origin = origins.get(page.context());
  if (!origin) throw new Error("Synthetic app origin missing");
  await page.addInitScript(
    ({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    {
      key: preferenceKey({ instance: "web:" + origin, user: "guest" }),
      value: {
        language,
        formatLocale: language === "en" ? "en-US" : "es-ES",
        theme: "light",
      },
    },
  );
  return origin;
}
async function consent(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  paste = false,
) {
  const labels = language === "en" ? commonEn : commonEs;
  if (paste)
    await page
      .getByRole("textbox", { name: labels.groupLink, exact: true })
      .fill(state!.link(origin));
  else await page.goto(state!.link(origin));
  await expect(page).toHaveURL(origin + "/groups");
  const before = state!.requests.length;
  await page
    .locator("form")
    .getByRole("button", { name: labels.openGroup, exact: true })
    .click();
  const modal = page.locator(
    'ion-modal.show-modal[data-synthetic-presented="true"]',
  );
  await expect(modal).toBeVisible();
  await expect(
    modal.getByRole("heading", { name: admissionConnection.name, exact: true }),
  ).toBeVisible();
  await expect(modal).toContainText(
    `https://${admissionConnection.projectReference}.supabase.co`,
  );
  expect(state!.requests).toHaveLength(before);
  await modal
    .getByRole("button", { name: labels.continue, exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: labels.joinGroup.replace("{{name}}", admissionConnection.name),
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".group-join form")).toBeVisible();
}
async function fill(
  page: Page,
  language: "en" | "es",
  email: string,
  password: string,
) {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .getByRole("textbox", { name: labels.email, exact: true })
    .fill(email);
  await page.getByLabel(labels.password, { exact: true }).fill(password);
}
async function durableMaterial(page: Page) {
  return page.evaluate(() => {
    const values: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (
        key &&
        (key.startsWith("essential-budget:instance-admission:") ||
          key === "essential-budget:connections:v1")
      )
        values.push(localStorage.getItem(key) ?? "");
    }
    return values.join("\n");
  });
}
for (const language of ["en", "es"] as const) {
  test(`${language} invitation consent clears the URL and creates one account with fresh membership`, async ({
    page,
  }, info) => {
    const origin = await start(page, language),
      labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    await consent(page, origin, language);
    expect(state!.requests).toEqual([]);
    await page.screenshot({
      path: info.outputPath("join-form.png"),
      fullPage: true,
    });
    for (const button of await page
      .locator(".group-join-choices ion-button")
      .all()) {
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeLessThan(80);
    }
    await fill(page, language, "new@example.test", "original password");
    await page
      .getByRole("button", { name: labels.groupJoinAccept, exact: true })
      .click();
    await expect(page).toHaveURL(origin + "/");
    await expect.poll(() => state!.bootstrapReads()).toBe(1);
    expect(state!.joins).toHaveLength(1);
    expect(state!.creates()).toBe(1);
    expect(await state!.counts()).toEqual({
      enrollments: 1,
      users: 7,
      members: 6,
      budgetAccess: 4,
      receipts: 1,
    });
    const material = await durableMaterial(page);
    expect(material).not.toContain(admissionToken);
    expect(material).not.toContain("original password");
    expect(material).not.toContain(state!.joins[0]!.requestId);
    await expect
      .poll(() =>
        page.evaluate(() => navigator.serviceWorker.controller !== null),
      )
      .toBe(true);
  });
}
test("an existing member keeps the invitation through sign-in and explicitly accepts without a password reset", async ({
  page,
}) => {
  const origin = await start(page);
  await consent(page, origin);
  await page
    .getByRole("button", {
      name: commonEn.groupJoinExistingAccount,
      exact: true,
    })
    .click();
  await fill(page, "en", "member2@example.test", "existing password");
  await page
    .getByRole("button", { name: commonEn.signIn, exact: true })
    .click();
  await expect(
    page.getByText(commonEn.groupJoinCurrentAccount, { exact: true }),
  ).toBeVisible();
  expect(state!.joins).toHaveLength(0);
  await page
    .getByRole("button", { name: commonEn.groupJoinAccept, exact: true })
    .click();
  await expect(page).toHaveURL(origin + "/");
  expect(state!.joins).toHaveLength(1);
  expect(state!.joins[0]).not.toHaveProperty("password");
  expect(state!.creates()).toBe(0);
  expect(state!.bootstrapReads()).toBe(2);
  expect(await state!.counts()).toEqual({
    enrollments: 0,
    users: 6,
    members: 5,
    budgetAccess: 4,
    receipts: 1,
  });
});
test("lost admission survives reload and a changed retry password never resets the reserved account", async ({
  page,
}) => {
  const origin = await start(page);
  state!.loseNextReply();
  await consent(page, origin);
  await fill(page, "en", "new@example.test", "original password");
  await page
    .getByRole("button", { name: commonEn.groupJoinAccept, exact: true })
    .click();
  await expect.poll(() => state!.results.length).toBe(1);
  await expect(
    page.getByText(commonEn.groupJoinRecoverOriginal, { exact: true }),
  ).toBeVisible();
  const original = state!.joins[0]!;
  const material = await durableMaterial(page);
  expect(material).toContain(original.requestId);
  expect(material).not.toContain(admissionToken);
  expect(material).not.toContain("original password");
  await page.reload();
  await consent(page, origin, "en", true);
  await expect(
    page.getByRole("textbox", { name: commonEn.email, exact: true }),
  ).toHaveValue("new@example.test");
  await page
    .getByLabel(commonEn.password, { exact: true })
    .fill("replacement password");
  await page
    .getByRole("button", { name: commonEn.groupJoinRecover, exact: true })
    .click();
  await expect(
    page.getByText(commonEn.groupJoinSignInToFinish, { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(
    "Sign in again to continue.",
  );
  expect(state!.joins).toHaveLength(2);
  expect(state!.joins[1]).toMatchObject({
    requestId: original.requestId,
    invitationId: original.invitationId,
  });
  expect(state!.creates()).toBe(1);
  await page
    .getByLabel(commonEn.password, { exact: true })
    .fill("original password");
  await page
    .getByRole("button", { name: commonEn.signIn, exact: true })
    .click();
  await expect(page).toHaveURL(origin + "/");
  expect(await state!.counts()).toEqual({
    enrollments: 1,
    users: 7,
    members: 6,
    budgetAccess: 4,
    receipts: 1,
  });
  expect(state!.joins).toHaveLength(2);
});
for (const kind of ["expired", "revoked", "used"] as const) {
  test(`${kind} invitation refuses before account creation and retains the original request`, async ({
    page,
  }) => {
    const origin = await start(page);
    await state!.retire(kind);
    await consent(page, origin);
    await fill(page, "en", "new@example.test", "original password");
    await page
      .getByRole("button", { name: commonEn.groupJoinAccept, exact: true })
      .click();
    await expect.poll(() => state!.results.length).toBe(1);
    expect(state!.results[0]!.status).not.toBe(200);
    await expect(page.locator(".group-join [role=alert]")).toBeVisible();
    expect(state!.creates()).toBe(0);
    expect(await state!.counts()).toEqual({
      enrollments: 0,
      users: 6,
      members: 5,
      budgetAccess: 4,
      receipts: 0,
    });
    expect(await durableMaterial(page)).toContain(state!.joins[0]!.requestId);
    await page
      .getByRole("button", { name: commonEn.cancel, exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: commonEn.groupLink, exact: true }),
    ).toHaveValue("");
    await expect(
      page
        .locator("ion-list ion-item")
        .filter({ hasText: admissionConnection.name }),
    ).toBeVisible();
    expect(state!.joins).toHaveLength(1);
  });
}

test("departing before consent drops the unsubmitted invitation from the cached page", async ({
  page,
}) => {
  const origin = await start(page);
  await page.goto(state!.link(origin));
  await expect(
    page.getByRole("textbox", { name: commonEn.groupLink, exact: true }),
  ).toHaveValue(state!.link(origin));
  await page
    .getByRole("button", { name: commonEn.goHome, exact: true })
    .click();
  await expect(page).toHaveURL(origin + "/");
  await page
    .locator("section")
    .getByRole("button", { name: commonEn.openGroup, exact: true })
    .click();
  await expect(page).toHaveURL(origin + "/groups");
  await expect(
    page.getByRole("textbox", { name: commonEn.groupLink, exact: true }),
  ).toHaveValue("");
  expect(state!.requests).toEqual([]);
});

test("connection-only consent preserves restored sign-in and cross-tab logout after unavailable revocation", async ({
  page,
  context,
}) => {
  const origin = await start(page);
  await page.goto(connectionLink(admissionConnection, origin));
  await expect(page).toHaveURL(origin + "/groups");
  await page
    .locator("form")
    .getByRole("button", { name: commonEn.openGroup, exact: true })
    .click();
  const modal = page.locator(
    'ion-modal.show-modal[data-synthetic-presented="true"]',
  );
  await expect(modal).toBeVisible();
  expect(state!.requests).toEqual([]);
  await modal
    .getByRole("button", { name: commonEn.continue, exact: true })
    .click();
  await expect(page).toHaveURL(origin + "/");
  const heading = commonEn.signInToGroup.replace(
    "{{name}}",
    admissionConnection.name,
  );
  await expect(
    page.getByRole("heading", { name: heading, exact: true }),
  ).toBeVisible();
  await fill(page, "en", "member2@example.test", "existing password");
  await page
    .getByRole("button", { name: commonEn.signIn, exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  const other = await context.newPage();
  try {
    await other.goto(origin);
    await expect(
      other.getByRole("button", { name: "Synthetic original", exact: true }),
    ).toBeVisible();
    expect(state!.joins).toEqual([]);
    expect(state!.creates()).toBe(0);
    expect(state!.bootstrapReads()).toBe(3);
    state!.loseNextLogout();
    await page
      .getByRole("button", { name: commonEn.menu, exact: true })
      .click();
    await expect(modal).toBeVisible();
    await modal
      .getByRole("button", { name: commonEn.signOut, exact: true })
      .click();
    await expect(
      other.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    expect(state!.bootstrapReads()).toBe(3);
    expect(await durableMaterial(page)).not.toContain(admissionToken);
  } finally {
    await other.close();
  }
});
