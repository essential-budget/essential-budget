import { IonInput } from "@ionic/react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { NumberUtils } from "@essential-budget/platform";
import { FormError } from "./FormError.js";
import { useInputAccessibility } from "./useInputAccessibility.js";

/** Controlled text stays exact while typing; valid values format on blur only. */
export function CurrencyInput({
  value,
  currency,
  locale,
  label,
  touched,
  disabled,
  onValueChange,
  onTouched,
  validationMessage = "",
}: {
  value: string;
  currency: string;
  locale: string;
  label: string;
  touched: boolean;
  disabled: boolean;
  onValueChange(value: string): void;
  onTouched(): void;
  validationMessage?: string;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const issue = NumberUtils.validateCurrency(value, currency, locale);
  const inputMessage = !value.trim()
    ? t("amountRequired")
    : issue === null
      ? ""
      : issue === "invalid_input"
        ? t("amountInvalid")
        : t(issue, { ns: "errors" });
  const message = inputMessage || validationMessage;
  const bindInput = useInputAccessibility(
    label,
    touched && Boolean(message),
    errorId,
  );
  return (
    <>
      <IonInput
        ref={bindInput}
        type="text"
        value={value}
        placeholder={NumberUtils.formatCurrency(0, currency, locale)}
        required
        disabled={disabled}
        autocorrect="off"
        autocapitalize="off"
        onIonInput={(event) => {
          onValueChange(event.detail.value ?? "");
          onTouched();
        }}
        onIonBlur={(event) => {
          const raw = String(event.target.value ?? "");
          if (NumberUtils.validateCurrency(raw, currency, locale) === null)
            onValueChange(
              NumberUtils.formatCurrency(
                NumberUtils.currencyToMinorUnits(raw, currency, locale),
                currency,
                locale,
              ),
            );
          onTouched();
        }}
      />
      <FormError id={errorId} message={message} show={touched} />
    </>
  );
}
