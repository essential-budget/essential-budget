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
