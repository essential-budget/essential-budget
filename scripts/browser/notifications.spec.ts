import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { notificationReadCommandSchema } from "../../packages/core/src/notification-read.js";
import { budgetInvitationIssueReceiptSchema } from "../../packages/core/src/budget-invitation-issue.js";
import { claims, id, json } from "../tests/mutation-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { test, origins, gateways, revisions } from "./pwa-app-fixture.js";

declare const HTMLElement: {
  new (): {
    dataset: Record<string, string | undefined>;
    classList: { contains(name: string): boolean };
  };
};
declare const document: {
  documentElement: { dataset: Record<string, string | undefined> };
  addEventListener(
    name: string,
    listener: (event: { target: unknown }) => void,
  ): void;
};
declare const location: { pathname: string };
declare const localStorage: {
  length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
};
declare const navigator: {
  serviceWorker: {
    controller: object | null;
    getRegistration(): Promise<
      { waiting: object | null; update(): Promise<unknown> } | undefined
    >;
  };
};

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
    document.addEventListener("ionModalDidDismiss", (event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.classList.contains("notification-panel-modal")
      )
        document.documentElement.dataset.notificationDismissPath =
          location.pathname;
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
const stamp = "2026-11-15T12:00:00.000Z";
async function prepare(language: "en" | "es", count: number) {
  state = await createOnboardingFixture(language, true);
  await state.query(`DELETE FROM public.notifications;
    INSERT INTO public.notifications(id,recipient_id,kind,parameters,created_at,updated_at)
    SELECT ('00000000-0000-4000-8000-'||lpad((5000+n)::text,12,'0'))::uuid,'${id(1)}','system',
      jsonb_build_object('version',1,'title','Synthetic notice '||n,'message','Synthetic retained detail '||n), '${stamp}', '${stamp}'
    FROM generate_series(1,${count}) n; SELECT 'null'::jsonb;`);
}
const panel = (page: Page) =>
  page.locator("ion-modal.notification-panel-modal.show-modal");
const history = (page: Page) =>
  page.locator(".ion-page:not(.ion-page-hidden) .notifications-shell");
const writes = () =>
  state!.requests
    .filter((entry) => entry.name === "fn_notifications_mark_read")
    .map((entry) => notificationReadCommandSchema.parse(entry.request));
async function unread() {
  return state!.query(
    `SELECT count(*)::int FROM public.notifications WHERE recipient_id='${id(1)}' AND read_at IS NULL;`,
  );
}

for (const language of ["en", "es"] as const) {
  test(`${language} bell dismissal, responsive history, selection and Home preserve one current inbox`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    await prepare(language, 3);
    await state!.connect(page, origins.get(context)!, "/budgets");
    const bell = page.getByRole("button", {
      name: labels.notificationsTitle,
      exact: true,
    });
    await expect(bell).toContainText("3");
    expect(writes()).toHaveLength(0);
    await bell.click();
    await expect(panel(page)).toHaveAttribute(
      "data-synthetic-presented",
      "true",
    );
    await expect(panel(page).locator(".notifications-shell")).toHaveClass(
      /is-compact/,
    );
    await panel(page)
      .getByRole("button", { name: labels.notificationsOpenPage, exact: true })
      .click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute(
      "data-notification-dismiss-path",
      "/budgets",
    );
    await expect(history(page)).toHaveClass(
      language === "en" ? /is-wide/ : /is-compact/,
    );
    expect(writes()).toHaveLength(0);
    await history(page)
      .getByRole("button", { name: /^Synthetic notice 2/ })
      .click();
    await expect.poll(unread).toBe(2);
    await expect(
      history(page).getByText("Synthetic retained detail 2"),
    ).toBeVisible();
    expect(writes()[0]?.targets).toEqual([
      { notificationId: id(5002), expectedVersion: 1 },
    ]);
    await page.screenshot({
      path: info.outputPath(`${language}-notification-history.png`),
    });
    await page.setViewportSize({ width: 320, height: 852 });
    await page.locator("html").evaluate((root) => {
      root.style.setProperty("--user-font-scale", "32px");
      root.style.setProperty("--user-font-scale-factor", "2");
    });
    await expect(history(page)).toHaveClass(/is-compact/);
    await expect
      .poll(() =>
        history(page).evaluate((node) => {
          const root = node
            .closest(".ion-page")
            ?.querySelector(".header-buttons");
          if (!root) throw new Error("Missing current notification header");
          const bounds = root.getBoundingClientRect();
          return [...root.querySelectorAll("button")].every((button) => {
            const rect = button.getBoundingClientRect();
            return (
              rect.width === 0 ||
              (rect.left >= bounds.left && rect.right <= bounds.right)
            );
          });
        }),
      )
      .toBe(true);
    await page.screenshot({
      path: info.outputPath(`${language}-notification-large-text.png`),
    });
    await page.goto(origins.get(context)! + "/");
    const card = page
      .locator(".home-card")
      .filter({ hasText: labels.notificationsTitle });
    await expect(
      card.getByText("Synthetic notice 2", { exact: true }),
    ).toBeVisible();
    await card
      .locator("ion-item")
      .filter({ hasText: "Synthetic notice 3" })
      .click();
    await expect(page).toHaveURL(/\/notifications$/);
    expect(writes()).toHaveLength(1);
  });
}

test("captured 205-item read preserves mixed outcomes, later arrivals and exact recovery after reload", async ({
  page,
  context,
}) => {
  await prepare("en", 205);
  await state!.connect(page, origins.get(context)!, "/notifications");
  await expect(history(page).locator(".notification-item")).toHaveCount(100);
  // The initial personal convergence refresh must settle before this capture.
  await expect
    .poll(
      () =>
        state!.requests.filter(
          (entry) => entry.name === "fn_notifications_read",
        ).length,
    )
    .toBeGreaterThanOrEqual(2);
  await expect(
    history(page).getByRole("button", {
      name: commonEn.notificationsMarkAllRead,
      exact: true,
    }),
  ).toBeEnabled();
  state!.loseNext("fn_notifications_mark_read");
  state!.beforeNext("fn_notifications_mark_read", async () => {
    await state!
      .query(`INSERT INTO public.notifications(id,recipient_id,kind,parameters) VALUES('${id(5999)}','${id(1)}','system','{"version":1,"title":"Synthetic later arrival"}');
      UPDATE public.notifications SET version=version+1 WHERE id='${id(5101)}'; SELECT 'null'::jsonb;`);
  });
  await history(page)
    .getByRole("button", {
      name: commonEn.notificationsMarkAllRead,
      exact: true,
    })
    .click();
  await expect.poll(() => writes().length).toBe(3);
  await expect(
    history(page).getByRole("region", { name: commonEn.notificationsResults }),
  ).toContainText("Confirmed: 5. Failed: 100. Unconfirmed: 100.");
  expect(writes().map((command) => command.targets.length)).toEqual([
    100, 100, 5,
  ]);
  const original = writes()[0]!;
  expect(
    writes()
      .flatMap((command) => command.targets)
      .map((target) => target.notificationId),
  ).toEqual(Array.from({ length: 205 }, (_, index) => id(5001 + index)));
  await expect.poll(unread).toBe(101);
  await page.reload();
  await expect(
    history(page).getByRole("button", {
      name: commonEn.notificationsRetryOriginal,
      exact: true,
    }),
  ).toBeEnabled();
  expect(writes()).toHaveLength(3);
  await history(page)
    .getByRole("button", {
      name: commonEn.notificationsRetryOriginal,
      exact: true,
    })
    .click();
  await expect.poll(() => writes().length).toBe(4);
  expect(writes()[3]).toEqual(original);
  await expect(
    history(page).getByRole("button", {
      name: commonEn.notificationsRetryOriginal,
      exact: true,
    }),
  ).toHaveCount(0);
  expect(await unread()).toBe(101);
});

test("notification invitation actions use current consent and preserve historical response", async ({
  page,
  context,
}) => {
  await prepare("en", 0);
  const budgetId = id(31000);
  await state!
    .query(`UPDATE auth.users SET email='recipient@example.invalid' WHERE id='${id(1)}';
    UPDATE auth.users SET email='inviter@example.invalid' WHERE id='${id(4)}';
    INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic notification offer','USD');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(4)}','owner');SELECT 'null'::jsonb;`);
  const issued = budgetInvitationIssueReceiptSchema.parse(
    await state!.query(
      `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_issue(${json({ command: "budget-invitation.issue", requestId: id(31200), budgetId, email: "recipient@example.invalid", role: "view" })});COMMIT;`,
    ),
  );
  await page.setViewportSize({ width: 393, height: 900 });
  await state!.connect(page, origins.get(context)!, "/notifications");
  await expect
    .poll(
      () =>
        state!.requests.filter(
          (entry) => entry.name === "fn_notifications_read",
        ).length,
    )
    .toBeGreaterThanOrEqual(2);
  await expect(
    history(page).getByRole("button", {
      name: commonEn.notificationsMarkAllRead,
      exact: true,
    }),
  ).toBeEnabled();
  state!.holdNext("fn_notifications_mark_read");
  await history(page)
    .getByRole("button", {
      name: new RegExp(commonEn.notificationBudgetInviteTitle),
    })
    .click();
  await expect(
    history(page).getByRole("button", {
      name: commonEn.invitationsAccept,
      exact: true,
    }),
  ).toBeEnabled();
  expect(
    await state!.query(
      `SELECT count(*)::int FROM public.budget_access WHERE budget_id='${budgetId}' AND user_id='${id(1)}';`,
    ),
  ).toBe(0);
  await history(page)
    .getByRole("button", { name: commonEn.invitationsAccept, exact: true })
    .click();
  const consent = page.locator(
    "ion-modal.invitation-response-modal.show-modal",
  );
  await expect(consent).toHaveAttribute("data-synthetic-presented", "true");
  await expect.poll(() => state!.waiting()).toBe(true);
  const priorReads = state!.requests.filter(
    (entry) => entry.name === "fn_notifications_read",
  ).length;
  state!.release();
  await expect
    .poll(
      () =>
        state!.requests.filter(
          (entry) => entry.name === "fn_notifications_read",
        ).length,
    )
    .toBeGreaterThan(priorReads);
  await expect(history(page).locator(".notification-item")).toHaveCount(1);
  await expect(consent).toHaveAttribute("data-synthetic-presented", "true");
  await expect(consent).toContainText(commonEn.sharingRoleView);
  await consent
    .getByRole("button", { name: commonEn.sharingConfirm, exact: true })
    .click();
  await expect(consent).toHaveCount(0);
  await expect
    .poll(() =>
      state!.query(
        `SELECT COALESCE((SELECT to_jsonb(role) FROM public.budget_access WHERE budget_id='${budgetId}' AND user_id='${id(1)}'),'null'::jsonb);`,
      ),
    )
    .toBe("view");
  expect(
    state!.requests
      .filter((entry) => entry.name === "fn_budget_invitation_respond")
      .at(-1)?.request,
  ).toMatchObject({ invitationId: issued.invitationId, expectedRole: "view" });
  await expect(
    history(page).getByText(commonEn.notificationAccepted, { exact: true }),
  ).toBeVisible();
});

test("built PWA update remains unread through mark-all and reloads only on explicit application", async ({
  page,
  context,
}) => {
  await prepare("en", 1);
  await state!.connect(page, origins.get(context)!, "/notifications");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  revisions.get(context)!();
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });
  await page.waitForFunction(async () =>
    Boolean((await navigator.serviceWorker.getRegistration())?.waiting),
  );
  await expect(
    history(page).getByText(commonEn.notificationUpdateTitle, { exact: true }),
  ).toBeVisible();
  await history(page)
    .getByRole("button", {
      name: commonEn.notificationsMarkAllRead,
      exact: true,
    })
    .click();
  await expect.poll(unread).toBe(0);
  await expect(
    page.getByRole("button", {
      name: commonEn.notificationsTitle,
      exact: true,
    }),
  ).toContainText("1");
  await expect(
    history(page).getByText(commonEn.notificationUpdateTitle, { exact: true }),
  ).toBeVisible();
  expect(writes()).toHaveLength(1);
  await Promise.all([
    page.waitForEvent("load"),
    history(page)
      .getByRole("button", {
        name: commonEn.notificationApplyUpdate,
        exact: true,
      })
      .click(),
  ]);
  await expect(
    history(page).getByText(commonEn.notificationUpdateTitle, { exact: true }),
  ).toHaveCount(0);
  await expect(history(page).locator(".notification-item")).toHaveCount(1);
  expect(writes()).toHaveLength(1);
  await context.setOffline(true);
  await page.goto(origins.get(context)! + "/notifications");
  await expect(
    page.getByRole("heading", {
      name: commonEn.notificationsTitle,
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".notification-item")).toHaveCount(0);
  await expect(page.getByRole("alert")).toBeVisible();
  await context.setOffline(false);
});

test("current membership withdrawal removes private mounted history and preserves original unknown recovery", async ({
  page,
  context,
}) => {
  await prepare("en", 1);
  await state!.connect(page, origins.get(context)!, "/notifications");
  await expect
    .poll(
      () =>
        state!.requests.filter(
          (entry) => entry.name === "fn_notifications_read",
        ).length,
    )
    .toBeGreaterThanOrEqual(2);
  await page
    .getByRole("button", { name: commonEn.notificationsTitle, exact: true })
    .click();
  await expect(panel(page)).toHaveAttribute("data-synthetic-presented", "true");
  state!.loseNext("fn_notifications_mark_read");
  await panel(page)
    .getByRole("button", {
      name: commonEn.notificationsMarkAllRead,
      exact: true,
    })
    .click();
  await expect(
    panel(page).getByRole("button", {
      name: commonEn.notificationsRetryOriginal,
      exact: true,
    }),
  ).toBeEnabled();
  const original = writes()[0]!;
  const recovery = async () => {
    const values = await page.evaluate(() =>
      Array.from({ length: localStorage.length }, (_, index) =>
        localStorage.key(index),
      )
        .filter(
          (key): key is string =>
            key !== null &&
            key.startsWith("essential-budget:notification-read:v1:"),
        )
        .map((key) => localStorage.getItem(key)),
    );
    return values.map((value) =>
      notificationReadCommandSchema.parse(JSON.parse(value ?? "null")),
    );
  };
  expect(await recovery()).toEqual([original]);
  await state!.query(
    `DELETE FROM public.instance_members WHERE user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  await panel(page)
    .getByRole("button", { name: commonEn.sharingRefresh, exact: true })
    .click();
  await expect(panel(page)).toHaveCount(0);
  await expect(
    page.getByText("Synthetic notice 1", { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".notification-item")).toHaveCount(0);
  expect(await recovery()).toEqual([original]);
  expect(writes()).toHaveLength(1);
  await state!.query(
    `INSERT INTO public.instance_members(user_id,role) VALUES('${id(1)}','administrator');SELECT 'null'::jsonb;`,
  );
  await page.reload();
  await expect(
    history(page).getByRole("button", {
      name: commonEn.notificationsRetryOriginal,
      exact: true,
    }),
  ).toBeEnabled();
  expect(writes()).toHaveLength(1);
  await history(page)
    .getByRole("button", {
      name: commonEn.notificationsRetryOriginal,
      exact: true,
    })
    .click();
  await expect.poll(() => writes().length).toBe(2);
  expect(writes()[1]).toEqual(original);
  await expect.poll(recovery).toEqual([]);
  expect(await unread()).toBe(0);
});
