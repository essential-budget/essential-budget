import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { preferenceKey } from "../../packages/core/src/localization.js";
import { connectionLink } from "../../packages/core/src/hosted-connection.js";
import { parseHostedInvitationLink } from "../../packages/core/src/hosted-invitation-link.js";
import { instanceInvitationCommandSchema } from "../../packages/core/src/instance-invitation-commands.js";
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
declare const navigator: { serviceWorker: { controller: unknown | null } };
declare const localStorage: {
  length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};
declare const window: {
  syntheticInvitationCopies: string[];
  syntheticFailEmailReceipt: boolean;
};
declare const Storage: {
  prototype: { setItem(key: string, value: string): void };
};
test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state:
  Awaited<ReturnType<typeof createAdmissionBrowserFixture>> | undefined;
let errors: string[];
const modal = (page: Page) =>
  page.locator('ion-modal.show-modal[data-synthetic-presented="true"]');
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
    window.syntheticInvitationCopies = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          window.syntheticInvitationCopies.push(value);
        },
      },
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
  await navigate(page, labels.groupInvitationsTitle, language);
  await expect(page).toHaveURL(origin + "/group-invitations");
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationCreate,
      exact: true,
    }),
  ).toBeEnabled();
  return { origin, labels };
}
test("offline invitation administration reload retains its shell without private rows or mutations", async ({
  page,
  context,
}) => {
  const { origin } = await start(page);
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
  const commands = state!.invitationCommands.length;
  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page).toHaveURL(origin + "/group-invitations");
    await expect(page.locator("ion-app")).toBeVisible();
    await expect(
      page.getByRole("button", { name: commonEn.switchGroup, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: commonEn.groupInvitationCreate,
        exact: true,
      }),
    ).toHaveCount(0);
    expect(state!.invitationCommands).toHaveLength(commands);
  } finally {
    await context.setOffline(false);
  }
  await page.reload();
  await expect(
    page.getByRole("button", {
      name: commonEn.groupInvitationCreate,
      exact: true,
    }),
  ).toBeEnabled();
  expect(state!.invitationCommands).toHaveLength(commands);
});
async function navigate(
  page: Page,
  name: string,
  language: "en" | "es" = "en",
) {
  const labels = language === "en" ? commonEn : commonEs;
  await expect(
    page.getByRole("button", { name: labels.menu, exact: true }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: labels.menu, exact: true }).click();
  await modal(page).getByRole("button", { name, exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
}
async function issue(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .getByRole("button", { name: labels.groupInvitationCreate, exact: true })
    .click();
  const before = state!.invitationCommands.length;
  await expect(modal(page)).toContainText(labels.groupInvitationConfirmIssue);
  expect(state!.invitationCommands).toHaveLength(before);
  await modal(page)
    .getByRole("button", { name: labels.groupInvitationCreate, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationViewLink,
      exact: true,
    }),
  ).toBeVisible();
}
async function copiedLink(
  page: Page,
  language: "en" | "es" = "en",
  screenshot?: string,
) {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .getByRole("button", { name: labels.groupInvitationViewLink, exact: true })
    .click();
  await expect(
    modal(page).getByRole("textbox", { name: labels.groupInvitationLinkLabel }),
  ).toBeVisible();
  const dialogBox = await modal(page).boundingBox();
  const fieldBox = await modal(page)
    .getByRole("textbox", { name: labels.groupInvitationLinkLabel })
    .boundingBox();
  expect(dialogBox).not.toBeNull();
  expect(fieldBox).not.toBeNull();
  expect(fieldBox!.x).toBeGreaterThanOrEqual(dialogBox!.x + 15);
  expect(fieldBox!.x + fieldBox!.width).toBeLessThanOrEqual(
    dialogBox!.x + dialogBox!.width - 15,
  );
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true });
  const link = await modal(page)
    .getByRole("textbox", { name: labels.groupInvitationLinkLabel })
    .inputValue();
  await modal(page)
    .getByRole("button", { name: labels.groupInvitationCopy, exact: true })
    .click();
  await expect(modal(page)).toContainText(labels.groupInvitationCopied);
  expect(await page.evaluate(() => window.syntheticInvitationCopies)).toEqual([
    link,
  ]);
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  return link;
}
async function durableMaterial(page: Page) {
  return page.evaluate(() => {
    const values: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key) values.push(localStorage.getItem(key) ?? "");
    }
    return values.join("\n");
  });
}
for (const language of ["en", "es"] as const)
  test(`${language} administrator issues, copies and revokes a confirmed invitation`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    const { labels } = await start(page, language);
    await issue(page, language);
    const link = await copiedLink(
        page,
        language,
        info.outputPath("invitation-link.png"),
      ),
      parsed = parseHostedInvitationLink(link);
    expect(await durableMaterial(page)).not.toContain(parsed.token);
    await page.screenshot({
      path: info.outputPath("invitation-history.png"),
      fullPage: true,
    });
    const row = page.locator("article").filter({
      has: page.getByRole("button", {
        name: labels.groupInvitationViewLink,
        exact: true,
      }),
    });
    await row
      .getByRole("button", { name: labels.groupInvitationRevoke, exact: true })
      .click();
    await expect(modal(page)).toContainText(
      labels.groupInvitationConfirmRevoke,
    );
    await modal(page)
      .getByRole("button", { name: labels.groupInvitationRevoke, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByText(labels.groupInvitationRevoked, { exact: true }),
    ).toBeVisible();
    expect(
      await state!.query(
        `SELECT jsonb_build_object('revoked',revoked_at IS NOT NULL,'version',version) FROM public.invitations WHERE id='${parsed.invitationId}';`,
      ),
    ).toEqual({ revoked: true, version: 2 });
    expect(state!.invitationCommands).toHaveLength(2);
  });
test("copied administrator link creates one new member without budget access", async ({
  page,
}) => {
  const { origin, labels } = await start(page);
  await issue(page);
  const link = await copiedLink(page),
    parsed = parseHostedInvitationLink(link);
  await navigate(page, labels.signOut);
  await expect(page).toHaveURL(origin + "/");
  await expect(
    page.getByRole("button", { name: labels.signIn, exact: true }),
  ).toBeVisible();
  const originalDocument = await page.evaluate(() => performance.timeOrigin);
  await page.goto(link);
  await expect(page).toHaveURL(origin + "/groups");
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(
    originalDocument,
  );
  await page
    .locator("form")
    .getByRole("button", { name: labels.openGroup, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: labels.continue, exact: true })
    .click();
  await page
    .getByRole("textbox", { name: labels.email, exact: true })
    .fill("invited@example.test");
  await page
    .getByLabel(labels.password, { exact: true })
    .fill("invited password");
  await page
    .getByRole("button", { name: labels.groupJoinAccept, exact: true })
    .click();
  await expect(page).toHaveURL(origin + "/");
  expect(
    await state!.query(
      `SELECT jsonb_build_object('used',i.accepted_at IS NOT NULL,'members',(SELECT count(*) FROM public.instance_members WHERE user_id=i.accepted_by),'budgets',(SELECT count(*) FROM public.budget_access WHERE user_id=i.accepted_by)) FROM public.invitations i WHERE id='${parsed.invitationId}';`,
    ),
  ).toEqual({ used: true, members: 1, budgets: 0 });
  expect(state!.creates()).toBe(1);
  expect(state!.joins).toHaveLength(1);
  expect(await durableMaterial(page)).not.toContain(parsed.token);
});
for (const kind of ["join", "connect"] as const)
  test(`same-document malformed ${kind} links clear their fragment before confirmation`, async ({
    page,
  }) => {
    const { origin, labels } = await start(page);
    await navigate(page, labels.signOut);
    await expect(page).toHaveURL(origin + "/");
    await expect(
      page.getByRole("button", { name: labels.signIn, exact: true }),
    ).toBeVisible();
    const originalDocument = await page.evaluate(() => performance.timeOrigin);
    await page.goto(origin + "/#" + kind + "=%");
    await expect(page).toHaveURL(origin + "/groups");
    expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(
      originalDocument,
    );
    const form = page.locator("form");
    await form
      .getByRole("button", { name: labels.openGroup, exact: true })
      .click();
    await expect(page.getByRole("alert")).toHaveText(labels.groupLinkInvalid);
    expect(state!.creates()).toBe(0);
    expect(state!.joins).toHaveLength(0);
    expect(await durableMaterial(page)).not.toContain("#" + kind + "=%");
  });
test("reload recovers the original issued invitation without recreating its link", async ({
  page,
}) => {
  const { labels } = await start(page);
  state!.loseNextInvitationReply();
  await page
    .getByRole("button", { name: labels.groupInvitationCreate, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: labels.groupInvitationCreate, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationRetryOriginal,
      exact: true,
    }),
  ).toBeEnabled();
  await page
    .getByRole("button", {
      name: labels.groupInvitationRetryOriginal,
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationRetryOriginal,
      exact: true,
    }),
  ).toHaveCount(0);
  expect(state!.invitationCommands).toHaveLength(2);
  expect(state!.invitationCommands[1]).toEqual(state!.invitationCommands[0]);
  const command = instanceInvitationCommandSchema.parse(
    state!.invitationCommands[0],
  );
  expect(
    await state!.query(
      `SELECT count(*)::int FROM public.mutation_receipts WHERE request_id='${command.requestId}' AND command='instance-invitation.issue';`,
    ),
  ).toBe(1);
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationViewLink,
      exact: true,
    }),
  ).toHaveCount(0);
});
test("route departure clears token access while invitation history remains", async ({
  page,
}) => {
  const { labels } = await start(page);
  await issue(page);
  const parsed = parseHostedInvitationLink(await copiedLink(page));
  await navigate(page, labels.groups);
  await navigate(page, labels.groupInvitationsTitle);
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationCreate,
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationViewLink,
      exact: true,
    }),
  ).toHaveCount(0);
  expect(await durableMaterial(page)).not.toContain(parsed.token);
  expect(state!.invitationCommands).toHaveLength(1);
});
test("current role loss removes invitation administration and keeps ordinary membership", async ({
  page,
}) => {
  const { origin, labels } = await start(page);
  await issue(page);
  await state!.query(
    `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  await page
    .getByRole("button", { name: labels.groupInvitationsRefresh, exact: true })
    .click();
  await expect(
    page.getByText(labels.groupInvitationsUnavailable, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: labels.menu, exact: true }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: labels.menu, exact: true }).click();
  await expect(
    modal(page).getByRole("button", {
      name: labels.groupInvitationsTitle,
      exact: true,
    }),
  ).toHaveCount(0);
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await page.goto(origin);
  await expect(
    page.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  expect(state!.invitationCommands).toHaveLength(1);
});

test("loads remaining administrator history without inventing copy access", async ({
  page,
}) => {
  const { labels } = await start(page);
  await state!
    .query(`INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
    SELECT ('00000000-0000-4000-8000-'||lpad((1000+n)::text,12,'0'))::uuid,repeat(md5(n::text),2),'${id(1)}',clock_timestamp()-n*interval '1 second',clock_timestamp()+interval '7 days'
    FROM generate_series(1,101) n;SELECT 'null'::jsonb;`);
  await page
    .getByRole("button", { name: labels.groupInvitationsRefresh, exact: true })
    .click();
  await expect(page.locator(".group-invitations article")).toHaveCount(100);
  await page
    .getByRole("button", { name: labels.groupInvitationsLoadMore, exact: true })
    .click();
  await expect(page.locator(".group-invitations article")).toHaveCount(102);
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationsLoadMore,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: labels.groupInvitationViewLink,
      exact: true,
    }),
  ).toHaveCount(0);
  expect(state!.invitationCommands).toEqual([]);
});

async function emailForm(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .getByRole("button", { name: labels.groupInvitationSendEmail, exact: true })
    .click();
  await expect(modal(page)).toContainText(labels.groupInvitationEmailConsent);
  await expect(
    modal(page).getByRole("button", {
      name: labels.groupInvitationSendEmail,
      exact: true,
    }),
  ).toBeDisabled();
  await modal(page)
    .getByRole("textbox", {
      name: labels.groupInvitationEmailRecipient,
      exact: true,
    })
    .fill("member@example.test");
  await expect(
    modal(page).getByRole("button", {
      name: labels.groupInvitationSendEmail,
      exact: true,
    }),
  ).toBeEnabled();
}
async function confirmEmail(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await modal(page)
    .getByRole("button", { name: labels.groupInvitationSendEmail, exact: true })
    .click();
}
async function checkEmail(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .getByRole("region", {
      name: labels.groupInvitationEmailHistory,
      exact: true,
    })
    .getByRole("button", {
      name: labels.groupInvitationRetryOriginal,
      exact: true,
    })
    .click();
}
async function checkEmailPrivacy(page: Page) {
  const token = state!.emailRequests[0]!.token;
  const saved = await page.evaluate(() =>
    Array.from(
      { length: localStorage.length },
      (_, index) => localStorage.getItem(localStorage.key(index)!) ?? "",
    ),
  );
  for (const value of saved) expect(value).not.toContain(token);
}
for (const language of ["en", "es"] as const) {
  test(`${language} explicitly sends one invitation email and recovers its original after reload`, async ({
    page,
  }, info) => {
    if (language === "es")
      await page.setViewportSize({ width: 390, height: 844 });
    else await page.setViewportSize({ width: 1280, height: 800 });
    const { labels } = await start(page, language);
    await issue(page, language);
    await emailForm(page, language);
    expect(state!.emailCalls()).toBe(0);
    expect(state!.emailRequests).toHaveLength(0);
    await modal(page)
      .getByRole("textbox", {
        name: labels.groupInvitationEmailRecipient,
        exact: true,
      })
      .fill("invalid address");
    await expect(
      modal(page).getByRole("button", {
        name: labels.groupInvitationSendEmail,
        exact: true,
      }),
    ).toBeDisabled();
    await modal(page)
      .getByRole("textbox", {
        name: labels.groupInvitationEmailRecipient,
        exact: true,
      })
      .fill(" MEMBER@EXAMPLE.TEST ");
    if (language === "en") {
      const selector = (current: string) =>
        modal(page).getByRole("button", {
          name: labels.groupInvitationEmailLanguage + ", " + current,
          exact: true,
        });
      await expect(selector(labels.groupInvitationEmailEnglish)).toBeEnabled();
      // Ionic's visible text receives pointer events; its internal button owns keyboard access.
      await modal(page)
        .getByText(labels.groupInvitationEmailEnglish, { exact: true })
        .filter({ visible: true })
        .click();
      await page
        .getByRole("radio", {
          name: labels.groupInvitationEmailSpanish,
          exact: true,
        })
        .click();
      await expect(
        page.locator("ion-popover:not(.overlay-hidden)"),
      ).toHaveCount(0);
      await selector(labels.groupInvitationEmailSpanish).press("Space");
      await page
        .getByRole("radio", {
          name: labels.groupInvitationEmailEnglish,
          exact: true,
        })
        .click();
      await expect(
        page.locator("ion-popover:not(.overlay-hidden)"),
      ).toHaveCount(0);
      await selector(labels.groupInvitationEmailEnglish).press("Space");
      await page
        .getByRole("radio", {
          name: labels.groupInvitationEmailSpanish,
          exact: true,
        })
        .click();
      await expect(
        page.locator("ion-popover:not(.overlay-hidden)"),
      ).toHaveCount(0);
    }
    const dialogBox = await modal(page).boundingBox(),
      fieldBox = await modal(page)
        .getByRole("textbox", {
          name: labels.groupInvitationEmailRecipient,
          exact: true,
        })
        .boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(fieldBox).not.toBeNull();
    expect(fieldBox!.x).toBeGreaterThanOrEqual(dialogBox!.x + 15);
    expect(fieldBox!.x + fieldBox!.width).toBeLessThanOrEqual(
      dialogBox!.x + dialogBox!.width - 15,
    );
    await page.screenshot({
      path: info.outputPath(`email-${language}-form.png`),
      fullPage: true,
    });
    await confirmEmail(page, language);
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByText(labels.groupInvitationEmailAccepted, { exact: true }),
    ).toBeVisible();
    expect(state!.emailRequests).toHaveLength(1);
    expect(state!.emailRequests[0]).toMatchObject({
      recipient: "member@example.test",
      language: "es",
    });
    expect(state!.emailCalls()).toBe(1);
    expect(JSON.stringify(state!.emailMessages[0])).toContain(
      "https://budget.example.test/#join=",
    );
    expect(
      await state!.query(
        "SELECT to_jsonb(count(*)) FROM eb_private.instance_invitation_emails;",
      ),
    ).toBe(1);
    await checkEmailPrivacy(page);
    await page.reload();
    await expect(
      page.getByText(labels.groupInvitationEmailAccepted, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: labels.groupInvitationSendEmail,
        exact: true,
      }),
    ).toHaveCount(0);
    await checkEmail(page, language);
    await expect.poll(() => state!.emailReads()).toBe(1);
    expect(state!.emailCalls()).toBe(1);
    expect(state!.emailRequests).toHaveLength(1);
    const history = page.getByRole("region", {
      name: labels.groupInvitationEmailHistory,
      exact: true,
    });
    await history.scrollIntoViewIfNeeded();
    await expect(
      history.getByText(labels.groupInvitationEmailAccepted, { exact: true }),
    ).toBeInViewport();
    await page.screenshot({
      path: info.outputPath(`email-${language}-recovery.png`),
      fullPage: true,
    });
  });
}
for (const loss of ["reserve", "finish", "browser"] as const) {
  test(`lost email ${loss} response recovers only by reading the original`, async ({
    page,
  }) => {
    const { labels } = await start(page);
    await issue(page);
    state!.loseNextEmailReply(loss);
    await emailForm(page);
    await confirmEmail(page);
    await expect.poll(() => state!.emailResults.length).toBe(1);
    await expect(
      modal(page).getByRole("button", { name: labels.close, exact: true }),
    ).toBeEnabled();
    await modal(page)
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(
      page.getByText(labels.groupInvitationEmailUnknown, { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("region", {
        name: labels.groupInvitationEmailHistory,
        exact: true,
      }),
    ).toBeVisible();
    await checkEmail(page);
    await expect(
      page.getByText(
        loss === "reserve"
          ? labels.groupInvitationEmailAttempting
          : labels.groupInvitationEmailAccepted,
        { exact: true },
      ),
    ).toBeVisible();
    expect(state!.emailCalls()).toBe(loss === "reserve" ? 0 : 1);
    expect(state!.emailRequests).toHaveLength(1);
    expect(state!.emailReads()).toBe(1);
    await checkEmailPrivacy(page);
  });
}
for (const outcome of ["rejected", "unknown"] as const) {
  test(`email provider ${outcome} remains distinct and is never retried by original checks`, async ({
    page,
  }) => {
    const { labels } = await start(page);
    await issue(page);
    state!.setEmailOutcome(outcome);
    await emailForm(page);
    await confirmEmail(page);
    await expect(modal(page)).toHaveCount(0);
    const text =
      outcome === "rejected"
        ? labels.groupInvitationEmailRejected
        : labels.groupInvitationEmailUnknown;
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await checkEmail(page);
    await expect.poll(() => state!.emailReads()).toBe(1);
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    expect(state!.emailCalls()).toBe(1);
    expect(state!.emailRequests).toHaveLength(1);
  });
}
test("an absent email original after interruption does not create a replacement send", async ({
  page,
}) => {
  const { labels } = await start(page);
  await issue(page);
  state!.loseNextEmailReply("before");
  await emailForm(page);
  await confirmEmail(page);
  await expect.poll(() => state!.emailRequests.length).toBe(1);
  await expect(
    modal(page).getByRole("button", { name: labels.close, exact: true }),
  ).toBeEnabled();
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await page.reload();
  await checkEmail(page);
  await expect(
    page.getByText(labels.groupInvitationEmailAbsent, { exact: true }),
  ).toBeVisible();
  expect(state!.emailCalls()).toBe(0);
  expect(state!.emailReads()).toBe(1);
  expect(state!.emailRequests).toHaveLength(1);
  expect(state!.invitationCommands).toHaveLength(1);
});
test("copying stays available when email delivery is not configured", async ({
  page,
}) => {
  const { labels } = await start(page);
  await issue(page);
  state!.setEmailConfigured(false);
  await emailForm(page);
  await confirmEmail(page);
  await expect.poll(() => state!.emailRequests.length).toBe(1);
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByText(labels.groupInvitationEmailRejected, { exact: true }),
  ).toBeVisible();
  expect(state!.emailResults.at(-1)).toMatchObject({
    status: 200,
    body: { state: "rejected" },
  });
  const link = await copiedLink(page);
  expect(parseHostedInvitationLink(link).connection).toEqual(
    admissionConnection,
  );
  expect(state!.emailCalls()).toBe(0);
  expect(state!.invitationCommands).toHaveLength(1);
});
test("role loss during delivery clears the form and later recovery reads the original committed fact", async ({
  page,
}) => {
  const { labels, origin } = await start(page);
  await issue(page);
  const held = state!.holdEmailProvider();
  await emailForm(page);
  await confirmEmail(page);
  await held.started;
  await state!.query(
    `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  await page.goto(origin);
  await expect(
    page.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  held.release();
  await expect.poll(() => state!.emailResults.length).toBe(1);
  expect(state!.emailResults[0]).toMatchObject({
    status: 200,
    body: { state: "accepted" },
  });
  await state!.query(
    `UPDATE public.instance_members SET role='administrator' WHERE user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  await navigate(page, labels.groupInvitationsTitle);
  await checkEmail(page);
  await expect(
    page.getByText(labels.groupInvitationEmailAccepted, { exact: true }),
  ).toBeVisible();
  expect(state!.emailCalls()).toBe(1);
  expect(state!.emailRequests).toHaveLength(1);
  await checkEmailPrivacy(page);
});
test("a confirmed email with failed browser persistence retries saving without another provider call", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.syntheticFailEmailReceipt = true;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (
        window.syntheticFailEmailReceipt &&
        key.startsWith("essential-budget:instance-invitation-email:") &&
        key.includes(":accepted:")
      )
        throw new Error("Synthetic storage quota");
      set.call(this, key, value);
    };
  });
  const { labels } = await start(page);
  await issue(page);
  await emailForm(page);
  await confirmEmail(page);
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByText(labels.groupInvitationEmailAccepted, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(labels.groupInvitationEmailSaveError, { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.syntheticFailEmailReceipt = false;
  });
  await checkEmail(page);
  await expect(
    page.getByText(labels.groupInvitationEmailSaveError, { exact: true }),
  ).toHaveCount(0);
  expect(state!.emailReads()).toBe(0);
  expect(state!.emailCalls()).toBe(1);
  expect(state!.emailRequests).toHaveLength(1);
  await checkEmailPrivacy(page);
});

test("an oversized email recipient is rejected without truncating it into another address", async ({
  page,
}) => {
  const { labels } = await start(page);
  await issue(page);
  await emailForm(page);
  const canonical =
    "x".repeat(64) +
    "@" +
    "y".repeat(63) +
    "." +
    "z".repeat(63) +
    "." +
    "q".repeat(56) +
    ".test";
  expect(canonical.length).toBe(254);
  const input = modal(page).getByRole("textbox", {
    name: labels.groupInvitationEmailRecipient,
    exact: true,
  });
  await input.fill(canonical + "x");
  await expect(input).toHaveValue(canonical + "x");
  await expect(
    modal(page).getByRole("button", {
      name: labels.groupInvitationSendEmail,
      exact: true,
    }),
  ).toBeDisabled();
  expect(state!.emailRequests).toHaveLength(0);
  await input.fill(canonical);
  await confirmEmail(page);
  await expect(modal(page)).toHaveCount(0);
  expect(state!.emailRequests[0]?.recipient).toBe(canonical);
  expect(state!.emailCalls()).toBe(1);
});
