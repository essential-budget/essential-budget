import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";

declare const HTMLElement: {
  new (): { dataset: Record<string, string | undefined> };
};
declare const document: {
  documentElement: { dataset: Record<string, string | undefined> };
  addEventListener(
    name: string,
    listener: (event: { target: unknown; composedPath(): unknown[] }) => void,
    capture?: boolean,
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
    document.addEventListener(
      "click",
      (event) => {
        for (const target of event.composedPath())
          if (target instanceof HTMLElement && target.dataset.syntheticConfirm)
            document.documentElement.dataset.syntheticConfirmed =
              target.dataset.syntheticConfirm;
      },
      true,
    );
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
  const button = modal(page, kind).getByRole("button", {
    name: (language === "en" ? commonEn : commonEs).budgetSharingConfirm,
    exact: true,
  });
  const marker = randomUUID();
  await button.evaluate((element, value) => {
    element.setAttribute("data-synthetic-confirm", value);
  }, marker);
  // A refresh can disable the control after pointer actionability is checked.
  // Repeat only suppressed input, never a delivered click or remote mutation.
  for (let attempt = 0; attempt < 3; attempt++) {
    await button.click();
    if (
      await page.evaluate(
        (value) =>
          document.documentElement.dataset.syntheticConfirmed === value,
        marker,
      )
    )
      return;
  }
  throw new Error("No native confirmation click was delivered");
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

for (const language of ["en", "es"] as const)
  test(`${language} reviewed mode changes preserve owners and financial rows through committed SQL`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    await prepare(language);
    await state!
      .query(`UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';
      INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email,created_at,expires_at) VALUES
        ('${id(710)}','named','${budget}','view','${id(1)}','${id(2)}','editor@example.invalid','2019-01-01T00:00:00Z','2020-01-01T00:00:00Z'),
        ('${id(711)}','named','${budget}','edit','${id(1)}',NULL,'pending-mode@example.invalid','2019-01-01T00:00:00Z',NULL),
        ('${id(712)}','named','${budget}','owner','${id(1)}',NULL,'owner-mode@example.invalid','2019-01-01T00:00:00Z',NULL);
      INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${id(713)}','${budget}','Synthetic preserved','checking',1234);
      SELECT 'null'::jsonb;`);
    await state!.connect(page, origins.get(context)!, path);
    const panel = page.getByRole("region", {
      name: labels.budgetSharingModeTitle,
      exact: true,
    });
    await panel
      .getByRole("button", {
        name: labels.budgetSharingModeMakePersonal,
        exact: true,
      })
      .click();
    await expect(modal(page, "mode")).toHaveAttribute(
      "data-synthetic-presented",
      "true",
    );
    await expect(
      modal(page, "mode").getByRole("button", {
        name: labels.close,
        exact: true,
      }),
    ).toBeFocused();
    for (const [key, count] of [
      ["budgetSharingModeRemoveCount", 2],
      ["budgetSharingModeCancelCount", 2],
      ["budgetSharingModeOwnerCount", 2],
      ["budgetSharingModeOwnerOfferCount", 1],
    ] as const)
      await expect(
        modal(page, "mode").getByText(
          labels[key].replace("{{count}}", String(count)),
          { exact: true },
        ),
      ).toBeInViewport({ ratio: 1 });
    expect(writes("fn_budget_sharing_mode_set")).toEqual([]);
    await page.screenshot({
      path: info.outputPath(`${language}-mode-confirmation.png`),
    });
    await confirm(page, "mode", language);
    await expect(modal(page, "mode")).toHaveCount(0);
    await expect(
      panel.getByText(
        labels.budgetSharingModeCurrent.replace(
          "{{mode}}",
          labels.budgetSharingModePersonal,
        ),
        { exact: true },
      ),
    ).toBeVisible();
    expect(writes("fn_budget_sharing_mode_set")[0]?.request).toMatchObject({
      command: "budget-sharing-mode.set",
      mode: "personal",
      expectedVersion: 1,
      expectedScopeRevision: 0,
    });
    expect(
      await state!.query(`SELECT jsonb_build_array(
      (SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}' AND role='owner'),
      (SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}' AND role<>'owner'),
      (SELECT count(*) FROM public.invitations WHERE budget_id='${budget}' AND revoked_at IS NOT NULL),
      (SELECT count(*) FROM public.invitations WHERE budget_id='${budget}' AND revoked_at IS NULL AND budget_role='owner'),
      (SELECT balance FROM public.accounts WHERE id='${id(713)}'));`),
    ).toEqual([2, 0, 2, 1, 1234]);
    await panel
      .getByRole("button", {
        name: labels.budgetSharingModeMakeShared,
        exact: true,
      })
      .click();
    await expect(modal(page, "mode")).toContainText(
      labels.budgetSharingModeSharedHelp,
    );
    await confirm(page, "mode", language);
    await expect(modal(page, "mode")).toHaveCount(0);
    await expect(
      panel.getByText(
        labels.budgetSharingModeCurrent.replace(
          "{{mode}}",
          labels.budgetSharingModeShared,
        ),
        { exact: true },
      ),
    ).toBeVisible();
    expect(
      await state!.query(
        `SELECT jsonb_build_array((SELECT sharing_mode FROM public.budgets WHERE id='${budget}'),(SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}'));`,
      ),
    ).toEqual(["shared", 2]);
    expect(writes("fn_budget_sharing_mode_set")).toHaveLength(2);
  });

test("mode review drift keeps the original confirmation open and refuses ordinary access cleanup", async ({
  page,
  context,
}) => {
  await prepare();
  await state!.query(
    `UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';SELECT 'null'::jsonb;`,
  );
  await state!.connect(page, origins.get(context)!, path);
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingModeMakePersonal,
      exact: true,
    })
    .click();
  state!.beforeNext("fn_budget_sharing_mode_set", async () => {
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(32200), budgetId: budget, userId: id(2), role: "view", expectedVersion: 1 })});COMMIT;`,
    );
  });
  await confirm(page, "mode");
  await expect(
    modal(page, "mode").getByText(commonEn.budgetSharingChanged),
  ).toBeVisible();
  await expect(
    modal(page, "mode").getByRole("button", {
      name: commonEn.budgetSharingConfirm,
      exact: true,
    }),
  ).toBeDisabled();
  expect(writes("fn_budget_sharing_mode_set")).toHaveLength(1);
  expect(writes("fn_budget_sharing_mode_set")[0]?.request).toMatchObject({
    expectedVersion: 1,
    expectedScopeRevision: 0,
  });
  expect(
    await state!.query(
      `SELECT jsonb_build_array((SELECT sharing_mode FROM public.budgets WHERE id='${budget}'),(SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}'));`,
    ),
  ).toEqual(["shared", 4]);
  await modal(page, "mode")
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page, "mode")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingReviewConflict,
      exact: true,
    }),
  ).toBeVisible();
});

test("lost mode reply survives a full reload and explicit original retry preserves later Shared state", async ({
  page,
  context,
}) => {
  await prepare();
  await state!.query(
    `UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';SELECT 'null'::jsonb;`,
  );
  await state!.connect(page, origins.get(context)!, path);
  state!.loseNext("fn_budget_sharing_mode_set");
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingModeMakePersonal,
      exact: true,
    })
    .click();
  await confirm(page, "mode");
  await expect(
    modal(page, "mode").locator(".modal-content > [role=alert]"),
  ).toBeVisible();
  await modal(page, "mode")
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page, "mode")).toHaveCount(0);
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingRecoveryTitle,
      exact: true,
    })
    .click();
  await page.reload();
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingRecoveryOpen,
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingRetryOriginal,
      exact: true,
    }),
  ).toBeVisible();
  expect(writes("fn_budget_sharing_mode_set")).toHaveLength(1);
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_budget_sharing_mode_set(${json({ command: "budget-sharing-mode.set", requestId: id(32201), budgetId: budget, mode: "shared", expectedVersion: 2, expectedScopeRevision: 1 })});COMMIT;`,
  );
  await state!
    .query(`BEGIN;INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(2)}','view');
    UPDATE public.scope_revisions SET revision=revision+1 WHERE kind='budget' AND id='${budget}';COMMIT;SELECT 'null'::jsonb;`);
  await page
    .getByRole("button", { name: commonEn.sharingRetryOriginal, exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingRetryOriginal,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      commonEn.budgetSharingModeCurrent.replace("{{mode}}", "Shared"),
      { exact: true },
    ),
  ).toBeVisible();
  await expect.poll(() => writes("fn_budget_sharing_mode_set").length).toBe(2);
  expect(writes("fn_budget_sharing_mode_set")[1]?.request).toEqual(
    writes("fn_budget_sharing_mode_set")[0]?.request,
  );
  expect(await access(id(2))).toEqual(["view", 1]);
  expect(
    await state!.query(
      "SELECT count(*) FROM public.mutation_receipts WHERE command='budget-sharing-mode.set';",
    ),
  ).toBe(2);
});

test("uncertain mode recovery remains available after owner loss across reload", async ({
  page,
  context,
}) => {
  await prepare();
  await state!.query(
    `UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}';SELECT 'null'::jsonb;`,
  );
  await state!.connect(page, origins.get(context)!, path);
  state!.loseNext("fn_budget_sharing_mode_set");
  await page
    .getByRole("button", {
      name: commonEn.budgetSharingModeMakePersonal,
      exact: true,
    })
    .click();
  await confirm(page, "mode");
  await expect(
    modal(page, "mode").locator(".modal-content > [role=alert]"),
  ).toBeVisible();
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(32202), budgetId: budget, userId: id(1), role: "edit", expectedVersion: 1 })});COMMIT;`,
  );
  await page.reload();
  const panel = page.getByRole("region", {
    name: commonEn.budgetSharingModeTitle,
    exact: true,
  });
  await expect(
    panel.getByRole("button", {
      name: commonEn.sharingRetryOriginal,
      exact: true,
    }),
  ).toBeEnabled();
  await panel
    .getByRole("button", { name: commonEn.sharingRetryOriginal, exact: true })
    .click();
  await expect.poll(() => writes("fn_budget_sharing_mode_set").length).toBe(2);
  await expect(
    panel.getByText(commonEn.sharingUncertain, { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", {
      name: commonEn.sharingRetryOriginal,
      exact: true,
    }),
  ).toBeEnabled();
  expect(writes("fn_budget_sharing_mode_set")[1]?.request).toEqual(
    writes("fn_budget_sharing_mode_set")[0]?.request,
  );
  expect(await access()).toEqual(["edit", 2]);
});
