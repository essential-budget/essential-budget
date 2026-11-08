import { expect, it } from "vitest";
import {
  accountFormBaseline,
  initialAccountForm,
  accountFormInput,
  accountFormDirty,
} from "../src/account-form.js";
import { formatCurrency } from "../src/money.js";
import type { AccountEntity } from "../src/accounts.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const account: AccountEntity = {
  id,
  budgetId: id,
  name: "Cash",
  description: null,
  iconName: null,
  type: "checking",
  balance: -125,
  sortOrder: "1.1",
  bankAccountId: null,
  lastModifiedBy: id,
  version: 2,
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
};
it("pins the newest matching account once without accepting another scope", () => {
  expect(accountFormBaseline(account, [])).toBe(account);
  expect(
    accountFormBaseline(account, [
      { ...account, id: other },
      { ...account, budgetId: other },
    ]),
  ).toBe(account);
  expect(accountFormBaseline(account, [{ ...account, version: 1 }])).toBe(
    account,
  );
  const current = { ...account, version: 3, name: "Updated" };
  expect(accountFormBaseline(account, [current])).toBe(current);
  const same = { ...account };
  expect(accountFormBaseline(account, [same])).toBe(same);
});
it.each([
  ["JPY", "en-US"],
  ["BHD", "es-ES"],
  ["USD", "en-US"],
])(
  "keeps %s/%s exact and preserves nullable editor fields",
  (currency, locale) => {
    const initial = initialAccountForm(account, currency!, locale!);
    expect(initial.balanceText).toBe(formatCurrency(-125, currency!, locale!));
    expect(accountFormInput(initial, currency!, locale!)).toEqual({
      name: "Cash",
      description: null,
      iconName: null,
      type: "checking",
      balance: -125,
    });
    expect(accountFormDirty(initial, { ...initial })).toBe(false);
    for (const [key, value] of Object.entries({
      name: "Changed",
      description: "",
      iconName: "Wallet",
      type: "savings",
      balanceText: "0",
    }))
      expect(accountFormDirty(initial, { ...initial, [key]: value })).toBe(
        true,
      );
    for (const balance of [
      -Number.MAX_SAFE_INTEGER,
      0,
      Number.MAX_SAFE_INTEGER,
    ]) {
      const draft = initialAccountForm(
        { ...account, balance, description: "" },
        currency!,
        locale!,
      );
      expect(accountFormInput(draft, currency!, locale!)).toMatchObject({
        balance,
        description: "",
      });
    }
  },
);
it("requires a valid complete create draft before generating a financial request", () => {
  const initial = initialAccountForm(null, "USD", "en-US");
  expect(initial).toEqual({
    name: "",
    balanceText: "",
    description: null,
    iconName: "Landmark",
    type: "checking",
  });
  expect(accountFormInput(initial, "USD", "en-US")).toBeNull();
  const valid = { ...initial, name: " Cash ", balanceText: "0" };
  expect(accountFormInput(valid, "USD", "en-US")).toMatchObject({
    name: "Cash",
    balance: 0,
  });
  for (const patch of [
    { name: " " },
    { balanceText: "0.001" },
    { balanceText: "9007199254740992" },
    { description: "🥕".repeat(1001) },
    { iconName: "a\0b" },
  ])
    expect(accountFormInput({ ...valid, ...patch }, "USD", "en-US")).toBeNull();
});
