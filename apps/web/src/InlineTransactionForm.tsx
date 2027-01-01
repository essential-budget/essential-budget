import { useId, useState } from "react";
import { IonInput } from "@ionic/react";
import { Save, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  NumberUtils,
  transactionEntitySchema,
  dateOnlySchema,
  type TransactionFormDraft,
} from "@essential-budget/platform";
import { CurrencyInput } from "./components/CurrencyInput.js";
import { DatePicker } from "./components/DatePicker.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { FormError } from "./components/FormError.js";
import { IconButton } from "./components/IconButton.js";
import { useInputAccessibility } from "./components/useInputAccessibility.js";

export function InlineTransactionForm({
  draft,
  onChange,
  onSave,
  onCancel,
  currency,
  locale,
  disabled,
  attempted,
}: {
  draft: TransactionFormDraft;
  /** Only the edited fields: the others may hold typing that is not rendered yet. */
  onChange(typed: Partial<TransactionFormDraft>): void;
  onSave(): void;
  onCancel(): void;
  currency: string;
  locale: string;
  disabled: boolean;
  attempted: boolean;
}) {
  const { t } = useTranslation();
  const [touched, setTouched] = useState({ date: false, amount: false });
  const dateError = useId(),
    descriptionError = useId();
  const descriptionLabel = t("transactionDescription");
  const invalidDescription =
    !transactionEntitySchema.shape.description.safeParse(
      draft.description.trim(),
    ).success;
  const descriptionInput = useInputAccessibility(
    descriptionLabel,
    invalidDescription,
    descriptionError,
  );
  const amountIssue = NumberUtils.validateCurrency(
    draft.amountText,
    currency,
    locale,
  );
  const nonpositive =
    amountIssue === null &&
    NumberUtils.currencyToMinorUnits(draft.amountText, currency, locale) <= 0;
  return (
    <div className="inline-transaction-form">
      <div className="inline-transaction-actions">
        <IconButton
          icon={Save}
          ariaLabel={t("saveTransaction")}
          disabled={disabled}
          onClick={onSave}
        />
        <IconButton
          icon={X}
          ariaLabel={t("cancelTransaction")}
          disabled={disabled}
          onClick={onCancel}
        />
      </div>
      <div className="inline-transaction-fields">
        <div>
          <FieldLabel label={t("transactionDate")} required stacked />
          <DatePicker
            value={draft.date || null}
            label={t("transactionDate")}
            disabled={disabled}
            onChange={(date) => {
              onChange({ date: date ?? "" });
              setTouched((current) => ({ ...current, date: true }));
            }}
            onFocus={() =>
              setTouched((current) => ({ ...current, date: true }))
            }
            invalid={
              (attempted || touched.date) &&
              !dateOnlySchema.safeParse(draft.date).success
            }
            errorDescription={t("transactionDateRequired")}
          />
          <FormError
            id={dateError}
            message={t("transactionDateRequired")}
            show={
              (attempted || touched.date) &&
              !dateOnlySchema.safeParse(draft.date).success
            }
          />
        </div>
        <div>
          <FieldLabel label={t("scheduleAmount")} required stacked />
          <CurrencyInput
            value={draft.amountText}
            currency={currency}
            locale={locale}
            label={t("transactionAmount")}
            disabled={disabled}
            touched={attempted || touched.amount}
            onTouched={() =>
              setTouched((current) => ({ ...current, amount: true }))
            }
            onValueChange={(amountText) => onChange({ amountText })}
            validationMessage={
              nonpositive ? t("transactionAmountPositive") : ""
            }
          />
        </div>
      </div>
      <FieldLabel label={descriptionLabel} stacked />
      <IonInput
        ref={descriptionInput}
        value={draft.description}
        disabled={disabled}
        placeholder={t("transactionDescriptionPlaceholder")}
        className="transaction-description-input no-underline"
        onIonInput={(event) =>
          onChange({ description: event.detail.value ?? "" })
        }
      />
      <FormError
        id={descriptionError}
        message={t("transactionDescriptionInvalid")}
        show={invalidDescription}
      />
    </div>
  );
}
