import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { preferenceKey } from "../../packages/core/src/localization.js";
import { connectionLink } from "../../packages/core/src/hosted-connection.js";
import { parseInstanceMemberResetCode } from "../../packages/core/src/instance-member-reset-code.js";
import {
  parseInstanceMemberResetRedeem,
  parseInstanceMemberResetRecovery,
} from "../../packages/core/src/instance-member-reset.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import {
  createAdmissionBrowserFixture,
  admissionConnection,
} from "./instance-admission-fixture.js";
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
declare const Storage: { prototype: Storage };
declare const window: {
  resetStorageBlocked: boolean;
  logoutSettled: number;
  releaseLogout: () => void;
};
const modal = (page: Page) =>
  page.locator('ion-modal.show-modal[data-synthetic-presented="true"]');
let state:
    Awaited<ReturnType<typeof createAdmissionBrowserFixture>> | undefined,
  errors: string[];
let writes: ReturnType<typeof parseInstanceMemberResetRedeem>[],
  reads: ReturnType<typeof parseInstanceMemberResetRecovery>[];
let lost = false;
type Labels = typeof commonEn | typeof commonEs;
test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
test.beforeEach(async ({ page }) => {
  errors = [];
  writes = [];
  reads = [];
  lost = false;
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
    window.resetStorageBlocked = false;
    window.logoutSettled = 0;
    const nativeFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      try {
        return await nativeFetch(input, init);
      } finally {
        if (String(input).endsWith("/auth/v1/logout?scope=local"))
          window.logoutSettled += 1;
      }
    };
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (
        window.resetStorageBlocked &&
        key.startsWith("essential-budget:instance-member-reset-issue:")
      )
        throw new Error("Synthetic storage unavailable");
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
async function navigate(page: Page, name: string, labels: Labels = commonEn) {
  const menu = page.getByRole("button", { name: labels.menu, exact: true });
  await expect(menu).toHaveCount(1);
  await menu.click();
  await modal(page).getByRole("button", { name, exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
}
async function start(page: Page, language: "en" | "es" = "en") {
  state = await createAdmissionBrowserFixture();
  await state.connect(page);
  // Issuance reaches disposable PostgreSQL. Redemption replies are controlled browser fixtures.
  state.setMemberResetHandler(async (request) => {
    const raw: unknown = await request.json();
    let value:
      | ReturnType<typeof parseInstanceMemberResetRecovery>
      | ReturnType<typeof parseInstanceMemberResetRedeem>;
    try {
      value = parseInstanceMemberResetRedeem(raw);
      writes.push(value);
    } catch {
      value = parseInstanceMemberResetRecovery(raw);
      reads.push(value);
    }
    if (lost && value.command === "instance-member-reset.redeem") {
      lost = false;
      return Response.json(
        { code: "retry_later" },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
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
  await state.query(
    `UPDATE public.user_settings SET interface_language='${language}',format_locale='${language === "en" ? "en-US" : "es-ES"}',welcome_complete=true WHERE user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  const origin = origins.get(page.context());
  if (!origin) throw new Error("Synthetic origin missing");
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
  await page
    .getByRole("textbox", { name: labels.email, exact: true })
    .fill("member1@example.test");
  await page
    .getByLabel(labels.password, { exact: true })
    .fill("administrator password");
  await page.getByRole("button", { name: labels.signIn, exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  await navigate(page, labels.memberResetAdminTitle, labels);
  return { origin, labels };
}
async function createCode(page: Page, labels: Labels = commonEn) {
  await page
    .getByLabel(labels.email, { exact: true })
    .fill("member2@example.test");
  await page
    .getByRole("button", {
      name: labels.memberResetAdminFindMember,
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: labels.memberResetAdminCreate, exact: true })
    .click();
  const before = state!.requests.filter((value) =>
    value.endsWith("fn_instance_member_reset_issue"),
  ).length;
  await expect(modal(page)).toContainText(
    labels.memberResetAdminReplaceWarning,
  );
  expect(
    state!.requests.filter((value) =>
      value.endsWith("fn_instance_member_reset_issue"),
    ),
  ).toHaveLength(before);
  await modal(page)
    .getByRole("button", { name: labels.memberResetAdminCreate, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: labels.memberResetAdminViewCode, exact: true })
    .click();
  const code = await modal(page)
    .getByLabel(labels.memberResetCode, { exact: true })
    .inputValue();
  expect(
    parseInstanceMemberResetCode(code, admissionConnection.projectReference)
      .token,
  ).toMatch(/^[a-f0-9]{64}$/);
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  return code;
}
async function signedOutRecovery(page: Page, labels: Labels = commonEn) {
  await navigate(page, labels.signOut, labels);
  await expect(page).toHaveURL(origins.get(page.context())! + "/");
  await expect(
    page.getByRole("button", { name: labels.signIn, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: labels.memberResetUseCode, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: labels.memberResetHistory, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: labels.signIn, exact: true }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: labels.menu, exact: true }),
  ).toHaveCount(1);
}
async function redeem(
  page: Page,
  code: string,
  labels: Labels = commonEn,
  screenshot?: string,
) {
  await page
    .getByRole("button", { name: labels.memberResetUseCode, exact: true })
    .click();
  if (screenshot) {
    await expect(modal(page)).toBeVisible();
    await modal(page).screenshot({ path: screenshot });
  }
  await modal(page)
    .getByLabel(labels.memberResetCode, { exact: true })
    .fill(code);
  await modal(page)
    .getByLabel(labels.memberResetNewPassword, { exact: true })
    .fill("  member chosen password  ");
  await modal(page)
    .getByRole("button", { name: labels.memberResetSetPassword, exact: true })
    .click();
}
for (const language of ["en", "es"] as const)
  test(`${language} mounted administrator and member controls preserve transient material and fresh sign-in`, async ({
    page,
  }, testInfo) => {
    if (language === "es")
      await page.setViewportSize({ width: 390, height: 844 });
    const { origin, labels } = await start(page, language);
    await expect(
      page.getByRole("button", { name: labels.menu, exact: true }),
    ).toHaveCount(1);
    await page.screenshot({
      path: `.local/instance-member-reset-controls/${testInfo.project.name}-${language}-administrator.png`,
    });
    const code = await createCode(page, labels);
    await signedOutRecovery(page, labels);
    await redeem(
      page,
      code,
      labels,
      `.local/instance-member-reset-controls/${testInfo.project.name}-${language}-member.png`,
    );
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByText(labels.memberResetCommitted, { exact: true }),
    ).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.password).toBe("  member chosen password  ");
    expect(reads).toHaveLength(0);
    const stored = await page.evaluate(() => {
      const values: string[] = [];
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index)!;
        if (key.startsWith("essential-budget:instance-member-reset"))
          values.push(localStorage.getItem(key)!);
      }
      return values.join("\n");
    });
    expect(stored).not.toContain(code);
    expect(stored).not.toContain(
      parseInstanceMemberResetCode(code, admissionConnection.projectReference)
        .token,
    );
    expect(stored).not.toContain("member chosen password");
    await page
      .getByRole("button", { name: labels.memberResetSignInAgain, exact: true })
      .click();
    await expect(page).toHaveURL(origin + "/");
    await expect(
      page.getByRole("button", { name: labels.signIn, exact: true }),
    ).toBeVisible();
  });
test("lost mounted reset reply survives reload and only the original read can confirm it", async ({
  page,
}) => {
  await start(page);
  const code = await createCode(page);
  await signedOutRecovery(page);
  lost = true;
  await redeem(page, code);
  await expect(
    modal(page).getByLabel(commonEn.memberResetNewPassword, { exact: true }),
  ).toHaveValue("");
  await expect(
    modal(page).getByRole("button", {
      name: commonEn.memberResetSetPassword,
      exact: true,
    }),
  ).toBeDisabled();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(page).toHaveURL(
    origins.get(page.context())! + "/reset-password",
  );
  await page.reload();
  await expect(
    page.getByText(commonEn.memberResetUnknown, { exact: true }),
  ).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(reads).toHaveLength(0);
  await page
    .getByRole("button", {
      name: commonEn.memberResetCheckOriginal,
      exact: true,
    })
    .click();
  await expect(
    modal(page).getByLabel(commonEn.memberResetNewPassword, { exact: true }),
  ).toHaveCount(0);
  await modal(page)
    .getByLabel(commonEn.memberResetCode, { exact: true })
    .fill(code);
  await modal(page)
    .getByRole("button", {
      name: commonEn.memberResetCheckOriginal,
      exact: true,
    })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByText(commonEn.memberResetCommitted, { exact: true }),
  ).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(reads).toHaveLength(1);
  expect(reads[0]?.requestId).toBe(writes[0]?.requestId);
});
for (const [language, name, heading] of [
  ["en", "memberResetUseCode", "memberResetHistory"],
  ["es", "ownerRecoveryTitle", "memberResetAdminHistory"],
] as const)
  test(`${language} ${name} opened before the sign-out reply waits and then opens`, async ({
    page,
  }) => {
    const { labels } = await start(page, language);
    await page.evaluate(() => {
      const settle = globalThis.fetch.bind(globalThis);
      globalThis.fetch = async (input, init) => {
        const reply = await settle(input, init);
        if (String(input).endsWith("/auth/v1/logout?scope=local"))
          await new Promise<void>((resolve) => {
            window.releaseLogout = resolve;
          });
        return reply;
      };
    });
    await navigate(page, labels.signOut, labels);
    await page.getByRole("button", { name: labels[name], exact: true }).click();
    const current = page.locator(".ion-page:not(.ion-page-hidden) ion-content");
    await expect(
      current.getByRole("status").filter({ hasText: labels.loading }),
    ).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.evaluate(() => window.releaseLogout());
    await expect(
      current.getByRole("heading", { name: labels[heading], exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
test("native validation, keyboard focus and project binding prevent an invalid reset request", async ({
  page,
}) => {
  await start(page);
  await page
    .getByRole("button", {
      name: commonEn.memberResetAdminFindMember,
      exact: true,
    })
    .click();
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(
    page.getByLabel(commonEn.email, { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  expect(
    state!.requests.filter((value) =>
      value.endsWith("fn_instance_member_lookup"),
    ),
  ).toHaveLength(0);
  const code = await createCode(page);
  await signedOutRecovery(page);
  await page
    .getByRole("button", { name: commonEn.memberResetUseCode, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.memberResetSetPassword, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeFocused();
  await expect(
    modal(page).getByLabel(commonEn.memberResetCode, { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(
    modal(page).getByLabel(commonEn.memberResetNewPassword, { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  expect(writes).toHaveLength(0);
  await modal(page)
    .getByLabel(commonEn.memberResetCode, { exact: true })
    .fill(code.replace(admissionConnection.projectReference, "b".repeat(20)));
  await modal(page)
    .getByLabel(commonEn.memberResetNewPassword, { exact: true })
    .fill("synthetic password");
  await modal(page)
    .getByRole("button", { name: commonEn.memberResetSetPassword, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeFocused();
  expect(writes).toHaveLength(0);
  await expect(
    modal(page).getByLabel(commonEn.memberResetCode, { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
});
test("cross-tab sign-out removes a displayed administrator code", async ({
  page,
  context,
}) => {
  const { origin } = await start(page);
  await createCode(page);
  await page
    .getByRole("button", {
      name: commonEn.memberResetAdminViewCode,
      exact: true,
    })
    .click();
  const second = await context.newPage();
  await second.goto(origin);
  await second.evaluate(
    (key) => localStorage.removeItem(key),
    `essential-budget:auth:${admissionConnection.projectReference}`,
  );
  await expect(
    page.getByLabel(commonEn.memberResetCode, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: commonEn.signIn, exact: true }),
  ).toBeVisible();
  await second.close();
});
test("offline reload opens the new recovery shell without an automatic reset request", async ({
  page,
  context,
}) => {
  const { origin } = await start(page);
  await signedOutRecovery(page);
  await context.setOffline(true);
  await page.goto(origin + "/reset-password");
  await expect(
    page.getByRole("heading", {
      name: commonEn.memberResetHistory,
      exact: true,
    }),
  ).toBeVisible();
  expect(writes).toHaveLength(0);
  expect(reads).toHaveLength(0);
});
test("a deliberate group navigation during pending sign-out remains the current destination", async ({
  page,
}) => {
  const { origin } = await start(page),
    held = state!.holdNextLogout();
  try {
    await expect(
      page.getByRole("button", { name: commonEn.menu, exact: true }),
    ).toHaveCount(1);
    await page
      .getByRole("button", { name: commonEn.menu, exact: true })
      .click();
    await modal(page)
      .getByRole("button", { name: commonEn.signOut, exact: true })
      .click();
    await held.started;
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: commonEn.menu, exact: true }),
    ).toHaveCount(1);
    await page
      .getByRole("button", { name: commonEn.menu, exact: true })
      .click();
    await modal(page)
      .getByRole("button", { name: commonEn.groups, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(page).toHaveURL(origin + "/groups");
    held.release();
    await expect.poll(() => page.evaluate(() => window.logoutSettled)).toBe(1);
    // A later menu gesture runs after the completed sign-out notification and navigation lifecycle.
    await expect(
      page.getByRole("button", { name: commonEn.menu, exact: true }),
    ).toHaveCount(1);
    await page
      .getByRole("button", { name: commonEn.menu, exact: true })
      .click();
    await expect(modal(page)).toBeVisible();
    await modal(page)
      .getByRole("button", { name: commonEn.close, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(page).toHaveURL(origin + "/groups");
  } finally {
    held.release();
  }
});
test("removed member receipt storage becomes repairable without a remote original read", async ({
  page,
}) => {
  await start(page);
  await createCode(page);
  await page.evaluate(() => {
    const keys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index)!,
    );
    for (const key of keys)
      if (key.startsWith("essential-budget:instance-member-reset-issue:"))
        localStorage.removeItem(key);
  });
  await page
    .getByRole("button", {
      name: commonEn.memberResetReloadHistory,
      exact: true,
    })
    .click();
  await expect(
    page.getByText(commonEn.memberResetUnsaved, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(commonEn.memberResetStorageError, { exact: true }),
  ).toBeVisible();
  const requests = state!.requests.length;
  await page
    .getByRole("button", {
      name: commonEn.memberResetRepairStorage,
      exact: true,
    })
    .click();
  await expect(
    page.getByText(commonEn.memberResetUnsaved, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(commonEn.memberResetStorageError, { exact: true }),
  ).toHaveCount(0);
  expect(
    state!.requests
      .slice(requests)
      .filter((value) => value.includes("instance_member_reset")),
  ).toEqual([]);
  await page.reload();
  await expect(
    page.getByText(commonEn.memberResetAdminIssued, { exact: true }),
  ).toBeVisible();
});
