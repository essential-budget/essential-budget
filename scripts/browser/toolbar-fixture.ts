import { expect, type Page } from "@playwright/test";

/** Follow the same reachable action whether it fits the toolbar or its overflow. */
export async function toolbarControl(
  page: Page,
  label: string,
  moreLabel: string,
) {
  const control = page.getByRole("button", { name: label, exact: true });
  const more = page.getByRole("button", { name: moreLabel, exact: true });
  await expect
    .poll(async () => (await control.isVisible()) || (await more.isVisible()))
    .toBe(true);
  if (!(await control.isVisible())) {
    await more.click();
    await expect(
      page.locator("ion-modal.eb-toolbar-overflow-modal.show-modal"),
    ).toBeVisible();
  }
  await expect(control).toBeVisible();
  return control;
}

export async function closeToolbarOverflow(page: Page, closeLabel: string) {
  const menu = page.locator("ion-modal.eb-toolbar-overflow-modal");
  if (await menu.isVisible()) {
    await menu.getByRole("button", { name: closeLabel, exact: true }).click();
    await expect(menu).toBeHidden();
  }
}

/** Committed work refreshes a report twice and disables its actions during each refresh.
 * A press that lands in one is dropped, so press again until the dialog opens. */
export async function openFromToolbar(
  page: Page,
  label: string,
  moreLabel: string,
) {
  const dialog = page.locator(
    "ion-modal.show-modal:not(.eb-toolbar-overflow-modal)",
  );
  await expect(async () => {
    if (!(await dialog.isVisible()))
      await (
        await toolbarControl(page, label, moreLabel)
      ).click({ timeout: 2000 });
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 10000 });
}
