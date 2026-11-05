import { z } from "zod";
import {
  accountEditorInputSchema,
  accountEntitySchema,
  type AccountEntity,
  type AccountEditorInput,
} from "./accounts.js";
import { formatCurrency, currencyToMinorUnits } from "./money.js";

const draftSchema = z.strictObject({
  name: z.string(),
  description: z.string().nullable(),
  iconName: z.string().nullable(),
  type: accountEntitySchema.shape.type,
  balanceText: z.string(),
});
export type AccountFormDraft = z.infer<typeof draftSchema>;

/** Select once at dialog creation; subsequent live writes must not move its version. */
export function accountFormBaseline(
  account: Readonly<AccountEntity>,
  current: readonly Readonly<AccountEntity>[],
): Readonly<AccountEntity> {
  const live = current.find(
    (row) => row.id === account.id && row.budgetId === account.budgetId,
  );
  return live && live.version >= account.version ? live : account;
}
export function initialAccountForm(
  account: Readonly<AccountEntity> | null,
  currency: string,
  locale: string,
): AccountFormDraft {
  return {
    name: account?.name ?? "",
    description: account?.description ?? null,
    iconName: account ? account.iconName : "Landmark",
    type: account?.type ?? "checking",
    balanceText: account
      ? formatCurrency(account.balance, currency, locale)
      : "",
  };
}
export function accountFormInput(
  draft: AccountFormDraft,
  currency: string,
  locale: string,
): AccountEditorInput | null {
  try {
    const { balanceText, ...fields } = draftSchema.parse(draft);
    const parsed = accountEditorInputSchema.safeParse({
      ...fields,
      balance: currencyToMinorUnits(balanceText, currency, locale),
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export function accountFormDirty(
  initial: AccountFormDraft,
  current: AccountFormDraft,
): boolean {
  return Object.keys(initial).some(
    (key) =>
      initial[key as keyof AccountFormDraft] !==
      current[key as keyof AccountFormDraft],
  );
}
