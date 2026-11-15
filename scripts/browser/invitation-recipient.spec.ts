import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budgetInvitationIssueReceiptSchema } from "../../packages/core/src/budget-invitation-issue.js";
import { claims, id, json } from "../tests/mutation-fixture.js";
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
const modal = (page: Page) =>
  page.locator("ion-modal.invitation-response-modal.show-modal");
const writes = () =>
  state!.requests.filter(
    (entry) => entry.name === "fn_budget_invitation_respond",
  );
async function offer(index = 0, role: "view" | "edit" | "owner" = "edit") {
  const budgetId = id(31000 + index);
  await state!
    .query(`UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(1)}';
    UPDATE auth.users SET email='inviter@example.invalid' WHERE id='${id(4)}';
    INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic invitation ${index}','USD');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(4)}','owner');SELECT 'null'::jsonb;`);
  const issued = budgetInvitationIssueReceiptSchema.parse(
    await state!.query(
      `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_issue(${json({ command: "budget-invitation.issue", requestId: id(31200 + index), budgetId, email: "recipient@example.invalid", role })});COMMIT;`,
    ),
  );
  return { budgetId, invitationId: issued.invitationId };
}
async function access(budgetId: string) {
  return state!.query(
    `SELECT COALESCE((SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${budgetId}' AND user_id='${id(1)}'),'null'::jsonb);`,
  );
}
for (const language of ["en", "es"] as const) {
  test(`${language} recipient accepts exact role and privately declines, blocks and unblocks`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    state = await createOnboardingFixture(language, true);
    const first = await offer(0, "owner"),
      second = await offer(1, "view");
    await state.connect(page, origins.get(context)!, "/invitations");
    const firstRow = page.getByRole("article", {
      name: "Synthetic invitation 0",
    });
    await expect(firstRow).toBeVisible();
    await expect(firstRow).toContainText(
      labels.sharingOfferedRole.replace("{{role}}", labels.sharingRoleOwner),
    );
    await firstRow
      .getByRole("button", { name: labels.invitationsAccept, exact: true })
      .click();
    await expect(modal(page)).toBeVisible();
    await expect(modal(page)).toHaveAttribute(
      "data-synthetic-presented",
      "true",
    );
    expect(writes()).toHaveLength(0);
    await expect(
      modal(page).getByText(
        labels.sharingRecoverAccept.replace(
          "{{role}}",
          labels.sharingRoleOwner,
        ),
        { exact: true },
      ),
    ).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath(`${language}-invitation-consent.png`),
    });
    await modal(page)
      .getByRole("button", { name: labels.sharingConfirm, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    expect(await access(first.budgetId)).toEqual(["owner", 1]);
    await page
      .getByRole("article", { name: "Synthetic invitation 1" })
      .getByRole("button", {
        name: labels.invitationsDeclineBlock,
        exact: true,
      })
      .click();
    await modal(page)
      .getByRole("button", { name: labels.sharingConfirm, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    expect(await access(second.budgetId)).toBeNull();
    expect(
      await state.query(
        `SELECT jsonb_build_array((SELECT count(*) FROM public.invitation_blocks WHERE owner_user_id='${id(1)}' AND blocked_user_id='${id(4)}'),(SELECT response FROM public.notifications WHERE invitation_id='${second.invitationId}'));`,
      ),
    ).toEqual([1, "declined_blocked"]);
    await offer(2);
    await page.reload();
    await expect(
      page.getByRole("article", { name: "Synthetic invitation 2" }),
    ).toBeVisible();
    await page.goto(origins.get(context)! + "/user/settings");
    const privacy = page.locator("#privacy");
    await expect(privacy).toContainText("inviter@example.invalid");
    await privacy.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(`${language}-private-block.png`),
    });
    await privacy
      .getByRole("button", { name: labels.sharingUnblock, exact: true })
      .click();
    await page
      .locator("ion-modal.invitation-unblock-modal.show-modal")
      .getByRole("button", { name: labels.sharingUnblock, exact: true })
      .click();
    await expect(
      page.locator("ion-modal.invitation-unblock-modal.show-modal"),
    ).toHaveCount(0);
    expect(
      await state.query(
        `SELECT count(*) FROM public.invitation_blocks WHERE owner_user_id='${id(1)}';`,
      ),
    ).toBe(0);
    expect(writes()).toHaveLength(2);
    await page.goto(origins.get(context)! + "/invitations");
    await expect(
      page.getByRole("article", { name: "Synthetic invitation 2" }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => navigator.serviceWorker.controller !== null),
      )
      .toBe(true);
    await context.setOffline(true);
    await page.reload();
    // Without an authenticated bootstrap, the shell uses this fixture's English guest locale.
    await expect(page.locator("ion-header")).toContainText(
      commonEn.invitationsTitle,
    );
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: commonEn.invitationsAccept,
        exact: true,
      }),
    ).toHaveCount(0);
    await context.setOffline(false);
  });
}
test("lost acceptance survives reload and cannot restore access removed later", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  const first = await offer();
  await state.connect(page, origins.get(context)!, "/invitations");
  await page
    .getByRole("button", { name: commonEn.invitationsAccept, exact: true })
    .click();
  state.loseNext("fn_budget_invitation_respond");
  await modal(page)
    .getByRole("button", { name: commonEn.sharingConfirm, exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingRetryOriginal,
      exact: true,
    }),
  ).toBeVisible();
  expect(await access(first.budgetId)).toEqual(["edit", 1]);
  await state.query(
    `BEGIN;${claims(4)}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.remove", requestId: id(31900), budgetId: first.budgetId, userId: id(1), expectedVersion: 1 })});COMMIT;`,
  );
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(0);
  await page
    .getByRole("button", { name: commonEn.sharingRetryOriginal, exact: true })
    .click();
  await expect(
    page.getByText(commonEn.sharingResponseSaved, { exact: true }),
  ).toBeVisible();
  expect(await access(first.budgetId)).toBeNull();
  expect(writes()).toHaveLength(2);
  expect(writes()[1]?.request).toEqual(writes()[0]?.request);
  expect(
    await state.query(
      "SELECT count(*) FROM public.mutation_receipts WHERE command='budget-invitation.respond';",
    ),
  ).toBe(1);
});
test("server role drift preserves original consent and requires a new review", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  const first = await offer(0, "view");
  await state.connect(page, origins.get(context)!, "/invitations");
  await page
    .getByRole("button", { name: commonEn.invitationsAccept, exact: true })
    .click();
  state.beforeNext("fn_budget_invitation_respond", async () => {
    await state!.query(
      `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_role_set(${json({ command: "budget-invitation.role.set", requestId: id(31901), budgetId: first.budgetId, invitationId: first.invitationId, expectedVersion: 1, role: "owner" })});COMMIT;`,
    );
  });
  await modal(page)
    .getByRole("button", { name: commonEn.sharingConfirm, exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: commonEn.sharingReviewConflict,
      exact: true,
    }),
  ).toBeVisible();
  expect(await access(first.budgetId)).toBeNull();
  expect(writes()[0]?.request).toMatchObject({
    expectedRole: "view",
    expectedVersion: 1,
  });
  await expect(page.getByRole("article")).toContainText(
    "Offered permission: Owner",
  );
});
test("bulk acceptance reports a committed response, lost reply and canceled offer separately", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await offer(0);
  const canceled = await offer(1);
  await offer(2);
  await state.connect(page, origins.get(context)!, "/invitations");
  await expect(page.getByRole("article")).toHaveCount(3);
  await page
    .getByRole("button", { name: commonEn.invitationsAcceptAll, exact: true })
    .click();
  state.beforeNext("fn_budget_invitation_respond", async () => {
    await state!.query(
      `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_cancel(${json({ command: "budget-invitation.cancel", requestId: id(31902), budgetId: canceled.budgetId, invitationId: canceled.invitationId, expectedVersion: 1 })});COMMIT;`,
    );
  });
  state.loseNext("fn_budget_invitation_respond");
  await modal(page)
    .getByRole("button", { name: commonEn.sharingConfirm, exact: true })
    .click();
  await expect(
    page.getByText("Confirmed: 1. Unsuccessful: 1. Unknown: 1.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(writes()).toHaveLength(3);
  await page
    .getByRole("button", { name: commonEn.sharingRetryOriginal, exact: true })
    .click();
  await expect(
    page.getByText("Confirmed: 2. Unsuccessful: 1. Unknown: 0.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(writes()).toHaveLength(4);
  expect(
    await state.query(
      "SELECT count(*) FROM public.mutation_receipts WHERE command='budget-invitation.respond';",
    ),
  ).toBe(2);
});

test("a refreshed role disables stale confirmation until the current offer is reviewed", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  const first = await offer(0, "view");
  const realtime = await state.connect(
    page,
    origins.get(context)!,
    "/invitations",
  );
  await page
    .getByRole("button", { name: commonEn.invitationsAccept, exact: true })
    .click();
  await state.query(
    `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_role_set(${json({ command: "budget-invitation.role.set", requestId: id(31903), budgetId: first.budgetId, invitationId: first.invitationId, expectedVersion: 1, role: "owner" })});COMMIT;`,
  );
  realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(1) },
    reason: "queue-overflow",
  });
  await expect(
    modal(page).getByText(commonEn.sharingOfferChanged, { exact: true }),
  ).toBeVisible();
  await expect(
    modal(page).getByRole("button", {
      name: commonEn.sharingConfirm,
      exact: true,
    }),
  ).toBeDisabled();
  expect(writes()).toHaveLength(0);
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: commonEn.invitationsAccept, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.sharingConfirm, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(await access(first.budgetId)).toEqual(["owner", 1]);
  expect(writes()[0]?.request).toMatchObject({
    expectedRole: "owner",
    expectedVersion: 2,
  });
});
