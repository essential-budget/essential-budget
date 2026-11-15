import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";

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

test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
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
    state?.release();
    await state?.dispose();
    state = undefined;
  }
});
const path = `/budgets/${budget}/sharing`;
const modal = (page: Page, kind = "member") =>
  page.locator(`ion-modal.budget-sharing-${kind}-modal.show-modal`);
const writes = (name = "fn_budget_member_mutate") =>
  state!.requests.filter((entry) => entry.name === name);
async function prepare(language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(
    `UPDATE auth.users SET email=CASE id WHEN '${id(1)}' THEN 'owner@example.invalid' WHEN '${id(2)}' THEN 'editor@example.invalid' WHEN '${id(4)}' THEN 'coowner@example.invalid' WHEN '${id(6)}' THEN 'viewer@example.invalid' END WHERE id IN ('${id(1)}','${id(2)}','${id(4)}','${id(6)}'); SELECT 'null'::jsonb;`,
  );
}
async function confirm(
  page: Page,
  kind = "member",
  language: "en" | "es" = "en",
) {
  await expect(modal(page, kind)).toHaveAttribute(
    "data-synthetic-presented",
    "true",
  );
  await modal(page, kind)
    .getByRole("button", {
      name: (language === "en" ? commonEn : commonEs).budgetSharingConfirm,
      exact: true,
    })
    .click();
}
async function access(userId = id(1)) {
  return state!.query(
    `SELECT COALESCE((SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${userId}'),'null'::jsonb);`,
  );
}
for (const language of ["en", "es"] as const)
  test(`${language} member and invitation controls preserve exact consent and accepted access`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    await prepare(language);
    await state!.connect(page, origins.get(context)!, path);
    const members = page.getByRole("region", {
      name: labels.budgetSharingMembers,
      exact: true,
    });
    await expect(members.getByRole("article")).toHaveCount(4);
    await expect(
      members
        .getByRole("article", { name: "coowner@example.invalid" })
        .getByRole("combobox"),
    ).toBeDisabled();
    await members
      .getByRole("article", { name: "viewer@example.invalid" })
      .getByRole("combobox")
      .selectOption("owner");
    expect(writes()).toHaveLength(0);
    await expect(modal(page)).toHaveAttribute(
      "data-synthetic-presented",
      "true",
    );
    await expect(
      modal(page).getByText(labels.budgetSharingPromoteHelp, { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath(`${language}-member-consent.png`),
    });
    await confirm(page, "member", language);
    await expect(modal(page)).toHaveCount(0);
    expect(await access(id(6))).toEqual(["owner", 2]);
    const form = page.getByRole("form", {
      name: labels.budgetSharingInvite,
      exact: true,
    });
    await form.getByRole("textbox").fill("NEW@EXAMPLE.INVALID");
    await form.getByRole("combobox").selectOption("edit");
    await form
      .getByRole("button", {
        name: labels.budgetSharingReviewInvite,
        exact: true,
      })
      .click();
    await expect(modal(page, "invitation")).toContainText(
      "new@example.invalid",
    );
    await confirm(page, "invitation", language);
    await expect(modal(page, "invitation")).toHaveCount(0);
    expect(await access(id(5))).toBeNull();
    await state!.query(
      `UPDATE auth.users SET email='new@example.invalid' WHERE id='${id(5)}'; SELECT 'null'::jsonb;`,
    );
    const invitation = page.getByRole("article", {
      name: "new@example.invalid",
    });
    await invitation
      .getByRole("button", { name: labels.budgetSharingBind, exact: true })
      .click();
    await confirm(page, "invitation", language);
    await expect(modal(page, "invitation")).toHaveCount(0);
    await expect(invitation).toContainText(labels.budgetSharingRecipientLinked);
    expect(await access(id(5))).toBeNull();
    await invitation.getByRole("combobox").selectOption("owner");
    await confirm(page, "invitation", language);
    await expect(modal(page, "invitation")).toHaveCount(0);
    await invitation
      .getByRole("button", {
        name: labels.budgetSharingCancelInvitation,
        exact: true,
      })
      .click();
    await confirm(page, "invitation", language);
    await expect(modal(page, "invitation")).toHaveCount(0);
    await expect(invitation).toHaveCount(0);
    expect(await access(id(5))).toBeNull();
    const visibility = page.getByRole("checkbox", {
      name: labels.budgetSharingShowDetails,
      exact: true,
    });
    await visibility.click();
    await expect(visibility).not.toBeChecked();
    await confirm(page, "visibility", language);
    await expect(modal(page, "visibility")).toHaveCount(0);
    await expect(visibility).toBeChecked();
    expect(
      await state!.query(
        `SELECT jsonb_build_array(share_details_visible_to_all,sharing_mode) FROM public.budgets WHERE id='${budget}';`,
      ),
    ).toEqual([true, "personal"]);
    const heading = members.getByRole("heading", {
      name: labels.budgetSharingMembers,
      exact: true,
    });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath(`${language}-sharing-controls.png`),
    });
    expect(writes()).toHaveLength(1);
    expect(writes("fn_budget_invitation_issue")).toHaveLength(1);
    expect(writes("fn_budget_invitation_bind")).toHaveLength(1);
    expect(writes("fn_budget_invitation_role_set")).toHaveLength(1);
    expect(writes("fn_budget_invitation_cancel")).toHaveLength(1);
    await expect
      .poll(() =>
        page.evaluate(() => navigator.serviceWorker.controller !== null),
      )
      .toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("ion-header")).toContainText(
      commonEn.budgetSharingTitle,
    );
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await context.setOffline(false);
  });
test("unknown self-removal survives navigation and reload through the saved request entry", async ({
  page,
  context,
}) => {
  await prepare();
  await state!.connect(page, origins.get(context)!, path);
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingRemoveSelf,
      exact: true,
    })
    .click();
  state!.loseNext("fn_budget_member_mutate");
  await confirm(page);
  await expect(
    modal(page).locator(".modal-content > [role=alert]"),
  ).toBeVisible();
  expect(await access()).toBeNull();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingRetryOriginal,
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingRecoveryTitle,
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Unavailable budget 1", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingRecoveryOpen,
      exact: true,
    })
    .click();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(writes()).toHaveLength(1);
  await page
    .getByRole("button", { name: commonEn.sharingRetryOriginal, exact: true })
    .click();
  await expect(
    page.getByText(commonEn.budgetSharingSaved, { exact: true }),
  ).toBeVisible();
  expect(writes()).toHaveLength(2);
  expect(writes()[1]?.request).toEqual(writes()[0]?.request);
  expect(await access()).toBeNull();
  expect(
    await state!.query(
      "SELECT count(*) FROM public.mutation_receipts WHERE command='budget-member.remove';",
    ),
  ).toBe(1);
});
test("server member drift preserves the staged command and exposes a conflict", async ({
  page,
  context,
}) => {
  await prepare();
  await state!.connect(page, origins.get(context)!, path);
  await page
    .getByRole("article", { name: "viewer@example.invalid" })
    .getByRole("combobox")
    .selectOption("owner");
  state!.beforeNext("fn_budget_member_mutate", async () => {
    await state!.query(
      `BEGIN;${claims(4)}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(32100), budgetId: budget, userId: id(6), expectedVersion: 1, role: "edit" })});COMMIT;`,
    );
  });
  await confirm(page);
  await expect(
    modal(page).locator(".modal-content > [role=alert]"),
  ).toBeVisible();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingReviewConflict,
      exact: true,
    }),
  ).toBeVisible();
  expect(writes()[0]?.request).toMatchObject({
    role: "owner",
    expectedVersion: 1,
  });
  expect(await access(id(6))).toEqual(["edit", 2]);
});
test("nonowners can leave hidden sharing while the last owner remains protected", async ({
  page,
  context,
}) => {
  await prepare();
  await state!.query(
    `BEGIN;${claims(4)}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(32101), budgetId: budget, userId: id(4), expectedVersion: 1, role: "edit" })});COMMIT;`,
  );
  await state!.connect(page, origins.get(context)!, path);
  await expect(
    page.getByRole("button", {
      name: commonEn.budgetSharingRemoveSelf,
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    page
      .getByRole("article", { name: "owner@example.invalid", exact: true })
      .getByRole("combobox"),
  ).toBeDisabled();
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(32102), budgetId: budget, userId: id(6), expectedVersion: 1, role: "owner" })});SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(32103), budgetId: budget, userId: id(1), expectedVersion: 1, role: "view" })});COMMIT;`,
  );
  await page.reload();
  await expect(
    page.getByText(commonEn.budgetSharingDetailsHidden, { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  await page
    .getByRole("button", { name: commonEn.budgetSharingLeave, exact: true })
    .click();
  await confirm(page);
  await expect(modal(page)).toHaveCount(0);
  expect(await access()).toBeNull();
  expect(writes()[0]?.request).toEqual({
    command: "budget-member.leave",
    requestId: expect.any(String),
    budgetId: budget,
  });
});
test("grid sharing opens without selecting a financial budget and lost cancellation stays recoverable", async ({
  page,
  context,
}) => {
  await prepare();
  await state!.connect(page, origins.get(context)!);
  await page.locator(".budget-sharing-chevron").dispatchEvent("dblclick");
  await expect(page).toHaveURL(new RegExp("/budgets$"));
  await page.locator(".budget-sharing-chevron").click();
  await expect(page).toHaveURL(new RegExp(path + "$"));
  expect(
    state!.requests.filter(
      (entry) => entry.name === "fn_budget_navigation_mutate",
    ),
  ).toHaveLength(0);
  const form = page.getByRole("form", {
    name: commonEn.budgetSharingInvite,
    exact: true,
  });
  await form.getByRole("textbox").fill("pending@example.invalid");
  await form
    .getByRole("button", {
      name: commonEn.budgetSharingReviewInvite,
      exact: true,
    })
    .click();
  await confirm(page, "invitation");
  await expect(modal(page, "invitation")).toHaveCount(0);
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingCancelInvitation,
      exact: true,
    })
    .click();
  state!.loseNext("fn_budget_invitation_cancel");
  await confirm(page, "invitation");
  await expect(
    modal(page, "invitation").locator(".modal-content > [role=alert]"),
  ).toBeVisible();
  await modal(page, "invitation")
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page, "invitation")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingRetryOriginal,
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("article", { name: "pending@example.invalid" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: commonEn.sharingRetryOriginal, exact: true })
    .click();
  await expect(
    page.getByText(commonEn.budgetSharingSaved, { exact: true }),
  ).toBeVisible();
  expect(writes("fn_budget_invitation_cancel")).toHaveLength(2);
  expect(writes("fn_budget_invitation_cancel")[1]?.request).toEqual(
    writes("fn_budget_invitation_cancel")[0]?.request,
  );
  expect(
    await state!.query(
      "SELECT count(*) FROM public.mutation_receipts WHERE command='budget-invitation.cancel';",
    ),
  ).toBe(1);
});
