import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { preferenceKey } from "../../packages/core/src/localization.js";
import { connectionLink } from "../../packages/core/src/hosted-connection.js";
import { parseInstanceMemberResetCode } from "../../packages/core/src/instance-member-reset-code.js";
import { parseInstanceMemberResetRedeem } from "../../packages/core/src/instance-member-reset.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { admissionConnection } from "./instance-admission-fixture.js";
import {
  createOwnerRecoveryBrowserFixture,
  ownerManagementProof,
} from "./instance-owner-recovery-fixture.js";
import { id } from "../tests/mutation-fixture.js";

declare const HTMLElement: {
  new (): { dataset: Record<string, string | undefined> };
};
declare const document: {
  addEventListener(
    name: string,
    listener: (event: { target: unknown }) => void,
  ): void;
};
declare const localStorage: Storage;
declare const navigator: { serviceWorker: { controller: unknown | null } };
declare const Storage: { prototype: Storage };
declare const window: { ownerStorageBlocked: boolean };
type Labels = typeof commonEn | typeof commonEs;
const modal = (page: Page) =>
  page.locator('ion-modal.show-modal[data-synthetic-presented="true"]');
let state:
    Awaited<ReturnType<typeof createOwnerRecoveryBrowserFixture>> | undefined,
  errors: string[];
test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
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
    window.ownerStorageBlocked = false;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (
        window.ownerStorageBlocked &&
        key.startsWith("essential-budget:instance-owner-recovery:") &&
        value.includes('"issuedAt"')
      )
        throw new Error("Synthetic receipt storage unavailable");
      set.call(this, key, value);
    };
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
  state = await createOwnerRecoveryBrowserFixture();
  await state.connect(page);
  const origin = origins.get(page.context());
  if (!origin) throw new Error("Synthetic origin required");
  const labels = language === "en" ? commonEn : commonEs;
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
  await page.goto(connectionLink(admissionConnection, origin));
  await page
    .locator("form")
    .getByRole("button", { name: labels.openGroup, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: labels.continue, exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: labels.signIn, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: labels.ownerRecoveryTitle, exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: labels.memberResetAdminHistory,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: labels.signIn, exact: true }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: labels.menu, exact: true }),
  ).toHaveCount(1);
  return { origin, labels };
}
async function close(page: Page, labels: Labels = commonEn) {
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
}
async function proof(
  page: Page,
  action: string,
  labels: Labels = commonEn,
  token = ownerManagementProof,
) {
  await modal(page)
    .getByLabel(labels.ownerRecoveryToken, { exact: true })
    .fill(token);
  await modal(page).getByRole("button", { name: action, exact: true }).click();
}
async function find(
  page: Page,
  labels: Labels = commonEn,
  email = "member1@example.test",
) {
  await page
    .getByRole("button", { name: labels.ownerRecoveryFind, exact: true })
    .click();
  await modal(page)
    .getByLabel(labels.ownerRecoveryEmail, { exact: true })
    .fill(email);
  await proof(page, labels.ownerRecoveryFind, labels);
  await expect(modal(page)).toHaveCount(0);
}
async function issue(
  page: Page,
  labels: Labels = commonEn,
  screenshot?: string,
) {
  await find(page, labels);
  await page
    .getByRole("button", { name: labels.memberResetAdminCreate, exact: true })
    .click();
  await expect(
    modal(page).getByLabel(labels.ownerRecoveryToken, { exact: true }),
  ).toHaveValue("");
  await expect(modal(page)).toContainText(labels.ownerRecoveryReplace);
  if (screenshot) await modal(page).screenshot({ path: screenshot });
  expect(
    state!.ownerRequests.filter(
      (value) => value.command === "instance-owner-recovery.issue",
    ),
  ).toHaveLength(0);
  await proof(page, labels.memberResetAdminCreate, labels);
}
async function code(page: Page, labels: Labels = commonEn) {
  await expect(modal(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: labels.memberResetAdminViewCode, exact: true })
    .click();
  const value = await modal(page)
    .getByLabel(labels.memberResetCode, { exact: true })
    .inputValue();
  expect(
    parseInstanceMemberResetCode(value, admissionConnection.projectReference)
      .token,
  ).toMatch(/^[a-f0-9]{64}$/);
  await close(page, labels);
  return value;
}
async function navigate(page: Page, name: string, labels: Labels = commonEn) {
  await expect(
    page.getByRole("button", { name: labels.menu, exact: true }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: labels.menu, exact: true }).click();
  await modal(page).getByRole("button", { name, exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
}
for (const language of ["en", "es"] as const)
  test(`${language} signed-out owner recovery issues through protected SQL and uses the shared reset screen`, async ({
    page,
  }, testInfo) => {
    if (language === "es")
      await page.setViewportSize({ width: 390, height: 844 });
    const { origin, labels } = await start(page, language);
    await page.screenshot({
      path: `.local/instance-owner-recovery-controls/${testInfo.project.name}-${language}-owner.png`,
    });
    await issue(
      page,
      labels,
      `.local/instance-owner-recovery-controls/${testInfo.project.name}-${language}-confirmation.png`,
    );
    const value = await code(page, labels);
    expect(state!.managementProofs).toHaveLength(4);
    const writes: ReturnType<typeof parseInstanceMemberResetRedeem>[] = [];
    state!.setMemberResetHandler(async (request) => {
      const value = parseInstanceMemberResetRedeem(await request.json());
      writes.push(value);
      return Response.json(
        {
          command: "instance-member-reset.result",
          requestId: value.requestId,
          resetId: value.resetId,
          instanceId: id(3),
          state: "committed",
          attemptedAt: "2026-11-16T12:00:00.000Z",
          committedAt: "2026-11-16T12:00:01.000Z",
        },
        { headers: { "cache-control": "no-store" } },
      );
    });
    await page
      .getByRole("button", { name: labels.memberResetUseCode, exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: labels.memberResetHistory,
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: labels.memberResetUseCode, exact: true })
      .click();
    await modal(page)
      .getByLabel(labels.memberResetCode, { exact: true })
      .fill(value);
    await modal(page)
      .getByLabel(labels.memberResetNewPassword, { exact: true })
      .fill("synthetic chosen owner password");
    await modal(page)
      .getByRole("button", { name: labels.memberResetSetPassword, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByText(labels.memberResetCommitted, { exact: true }),
    ).toBeVisible();
    expect(writes).toHaveLength(1);
    const stored = await page.evaluate(() =>
      JSON.stringify(Object.values(localStorage)),
    );
    expect(stored).not.toContain(ownerManagementProof);
    expect(stored).not.toContain(value);
    expect(stored).not.toContain(
      parseInstanceMemberResetCode(value, admissionConnection.projectReference)
        .token,
    );
    expect(stored).not.toContain("synthetic chosen owner password");
    await page
      .getByRole("button", { name: labels.memberResetSignInAgain, exact: true })
      .click();
    await expect(page).toHaveURL(origin + "/");
    await expect(
      page.getByRole("button", { name: labels.signIn, exact: true }),
    ).toBeVisible();
  });
test("lost owner issuance survives reload and only a fresh-proof original read confirms it", async ({
  page,
}) => {
  await start(page);
  state!.loseNextOwnerReply();
  await issue(page);
  await expect(modal(page)).toContainText(commonEn.ownerRecoveryOriginalOnly);
  await expect(
    modal(page).getByLabel(commonEn.ownerRecoveryToken, { exact: true }),
  ).toHaveValue("");
  await expect(
    modal(page).getByRole("button", {
      name: commonEn.memberResetAdminCreate,
      exact: true,
    }),
  ).toBeDisabled();
  await close(page);
  await page.reload();
  await expect(
    page.getByText(commonEn.memberResetAdminUnknown, { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: commonEn.memberResetAdminCheckGrant,
      exact: true,
    })
    .click();
  await proof(
    page,
    commonEn.memberResetAdminCheckGrant,
    commonEn,
    "replacement-proof",
  );
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByText(commonEn.ownerRecoveryIssued, { exact: true }),
  ).toBeVisible();
  const issued = state!.ownerRequests.filter(
      (value) => value.command === "instance-owner-recovery.issue",
    ),
    reads = state!.ownerRequests.filter(
      (value) => value.command === "instance-owner-recovery.read",
    );
  expect(issued).toHaveLength(1);
  expect(reads).toEqual([
    {
      ...issued[0],
      command: "instance-owner-recovery.read",
      managementToken: "replacement-proof",
    },
  ]);
  await expect(
    page.getByRole("button", {
      name: commonEn.memberResetAdminViewCode,
      exact: true,
    }),
  ).toHaveCount(0);
});
test("native validation and denied proof keep the form recoverable without an issuance", async ({
  page,
}) => {
  await start(page);
  await page
    .getByRole("button", { name: commonEn.ownerRecoveryFind, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.ownerRecoveryFind, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeFocused();
  await expect(
    modal(page).getByLabel(commonEn.ownerRecoveryEmail, { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  expect(state!.ownerRequests).toHaveLength(0);
  await modal(page)
    .getByLabel(commonEn.ownerRecoveryEmail, { exact: true })
    .fill("member1@example.test");
  await proof(page, commonEn.ownerRecoveryFind, commonEn, "denied-proof");
  await expect(
    modal(page).getByLabel(commonEn.ownerRecoveryToken, { exact: true }),
  ).toHaveValue("");
  await expect(modal(page).getByRole("alert")).toBeFocused();
  expect(state!.rpcRequests).toHaveLength(0);
  await proof(page, commonEn.ownerRecoveryFind, commonEn, "replacement-proof");
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: commonEn.memberResetAdminCreate,
      exact: true,
    }),
  ).toBeVisible();
  expect(state!.rpcRequests).toHaveLength(1);
});
test("receipt persistence failure uses a separate storage-only repair action", async ({
  page,
}) => {
  await start(page);
  await page.evaluate(() => {
    window.ownerStorageBlocked = true;
  });
  await issue(page);
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByText(commonEn.memberResetUnsaved, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: commonEn.memberResetAdminCheckGrant,
      exact: true,
    }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.ownerStorageBlocked = false;
  });
  await page
    .getByRole("button", {
      name: commonEn.memberResetRepairStorage,
      exact: true,
    })
    .click();
  await expect(
    page.getByText(commonEn.memberResetUnsaved, { exact: true }),
  ).toHaveCount(0);
  expect(state!.ownerRequests).toHaveLength(2);
  await page.reload();
  await expect(
    page.getByText(commonEn.ownerRecoveryIssued, { exact: true }),
  ).toBeVisible();
});
test("closing a pending issuance clears proof and navigation leaves only recoverable history", async ({
  page,
}) => {
  await start(page);
  const held = state!.holdNextOwnerReply();
  try {
    await issue(page);
    await held.started;
    await expect(
      modal(page).getByLabel(commonEn.ownerRecoveryToken, { exact: true }),
    ).toHaveValue("");
    await close(page);
    held.release();
    await navigate(page, commonEn.groups);
    await expect(page).toHaveURL(origins.get(page.context())! + "/groups");
    await navigate(page, commonEn.ownerRecoveryTitle);
    await expect(
      page.getByText(commonEn.memberResetAdminUnknown, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: commonEn.memberResetAdminViewCode,
        exact: true,
      }),
    ).toHaveCount(0);
    await page
      .getByRole("button", {
        name: commonEn.memberResetAdminCheckGrant,
        exact: true,
      })
      .click();
    await proof(page, commonEn.memberResetAdminCheckGrant);
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByText(commonEn.ownerRecoveryIssued, { exact: true }),
    ).toBeVisible();
    expect(
      state!.ownerRequests.filter(
        (value) => value.command === "instance-owner-recovery.issue",
      ),
    ).toHaveLength(1);
  } finally {
    held.release();
  }
});
test("the owner recovery route reloads offline with local history and no implicit network read", async ({
  page,
  context,
}) => {
  await start(page);
  await issue(page);
  await expect(modal(page)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
  await context.setOffline(true);
  try {
    await page.reload();
    await expect(
      page.getByText(commonEn.ownerRecoveryIssued, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: commonEn.memberResetAdminViewCode,
        exact: true,
      }),
    ).toHaveCount(0);
    expect(state!.ownerRequests).toHaveLength(2);
  } finally {
    await context.setOffline(false);
  }
});
