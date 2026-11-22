import { useCallback, useId, useRef, useState, type RefObject } from "react";
import { IonInput, IonItem, IonTextarea } from "@ionic/react";
import { chevronExpandOutline, lockClosedOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  NumberUtils,
  DateUtils,
  type DateStyle,
  budgetFormNameIssue,
  type AccountEntity,
  type CategoryEntity,
  type OccurrenceFormBaseline,
  type OccurrenceFormDraft,
} from "@essential-budget/platform";
import { FieldLabel } from "./components/FieldLabel.js";
import { FormError } from "./components/FormError.js";
import { CurrencyInput } from "./components/CurrencyInput.js";
import { DatePicker } from "./components/DatePicker.js";
import { SelectionDialog } from "./components/SelectionDialog.js";
import { Icon } from "./components/Icon.js";
import { useInputAccessibility } from "./components/useInputAccessibility.js";

export function OccurrenceFields({
  dateFormat = "medium",
  baseline,
  draft,
  onChange,
  disabled,
  readOnly,
  accounts,
  categories,
  currency,
  locale,
  nameInput,
}: {
  dateFormat?: DateStyle;
  baseline: OccurrenceFormBaseline;
  draft: OccurrenceFormDraft;
  onChange(draft: OccurrenceFormDraft): void;
  disabled: boolean;
  readOnly: boolean;
  accounts: readonly Readonly<AccountEntity>[];
  categories: readonly Readonly<CategoryEntity>[];
  currency: string;
  locale: string;
  nameInput: RefObject<HTMLIonInputElement | null>;
}) {
  const { t } = useTranslation();
  const [nameTouched, setNameTouched] = useState(false);
  const [amountTouched, setAmountTouched] = useState(false);
  const [picker, setPicker] = useState<
    "account" | "destination" | "status" | null
  >(null);
  const nameErrorId = useId();
  const notesErrorId = useId();
  const transferErrorId = useId();
  const nameIssue = budgetFormNameIssue(draft.name, [], null);
  const nameError =
    nameIssue === "required"
      ? t("occurrenceNameRequired")
      : nameIssue
        ? t("flowNameInvalid")
        : "";
  const nameRef = useInputAccessibility(
    t("occurrenceName"),
    nameTouched && Boolean(nameError),
    nameErrorId,
  );
  const bindName = useCallback(
    (host: HTMLIonInputElement | null) => {
      nameInput.current = host;
      nameRef(host);
    },
    [nameInput, nameRef],
  );
  const notesInvalid = [...draft.description].length > 1000;
  const notesEpoch = useRef<symbol | null>(null);
  const notesRef = useCallback(
    (host: HTMLIonTextareaElement | null) => {
      const epoch = Symbol();
      notesEpoch.current = epoch;
      void host?.getInputElement().then((input) => {
        if (notesEpoch.current !== epoch) return;
        input.setAttribute("aria-label", t("flowNotes"));
        input.setAttribute("aria-invalid", String(notesInvalid));
        if (notesInvalid) input.setAttribute("aria-describedby", notesErrorId);
        else input.removeAttribute("aria-describedby");
      });
    },
    [t, notesInvalid, notesErrorId],
  );
  const category = categories.find(
    (row) =>
      row.id === (baseline.change?.categoryId ?? baseline.flow.categoryId),
  );
  const transfer = category?.type === "transfer";
  const sameAccount = transfer && draft.accountId === draft.transferToAccountId;
  const amountNegative =
    NumberUtils.validateCurrency(draft.amountText, currency, locale) === null &&
    NumberUtils.currencyToMinorUnits(draft.amountText, currency, locale) < 0;
  const patch = (value: Partial<OccurrenceFormDraft>) => {
    if (!disabled && !readOnly) onChange({ ...draft, ...value });
  };
  const selections = [
    {
      kind: "account" as const,
      label: t(transfer ? "flowFromAccount" : "gridAccount"),
      id: draft.accountId,
      placeholder: t(transfer ? "flowSelectSource" : "flowSelectAccount"),
    },
    ...(transfer
      ? [
          {
            kind: "destination" as const,
            label: t("flowToAccount"),
            id: draft.transferToAccountId,
            placeholder: t("flowSelectDestination"),
          },
        ]
      : []),
  ];
  const statusOptions = [
    { id: "scheduled", label: t("plannerScheduled") },
    { id: "pending", label: t("occurrencePaid") },
  ];
  return (
    <>
      <IonItem lines="full">
        <div className="occurrence-form-field">
          <FieldLabel label={t("occurrenceName")} required={!readOnly} />
          <IonInput
            ref={bindName}
            className="no-underline"
            value={draft.name}
            readonly={readOnly}
            disabled={disabled && !readOnly}
            autocorrect="off"
            autocapitalize="off"
            placeholder={t("occurrenceNamePlaceholder")}
            onIonInput={(event) => {
              patch({ name: event.detail.value ?? "" });
              setNameTouched(true);
            }}
            onIonBlur={() => setNameTouched(true)}
          />
          <FormError id={nameErrorId} message={nameError} show={nameTouched} />
        </div>
      </IonItem>
      <IonItem lines="full">
        <div className="occurrence-form-field">
          <FieldLabel label={t("scheduleAmount")} required={!readOnly} />
          {readOnly ? (
            <div className="occurrence-read-value">{draft.amountText}</div>
          ) : (
            <CurrencyInput
              value={draft.amountText}
              currency={currency}
              locale={locale}
              label={t("scheduleAmount")}
              touched={amountTouched}
              disabled={disabled}
              onValueChange={(amountText) => patch({ amountText })}
              onTouched={() => setAmountTouched(true)}
              validationMessage={
                amountNegative ? t("scheduleAmountNonnegative") : ""
              }
            />
          )}
        </div>
      </IonItem>
      <IonItem lines="full" className="datetime-field">
        <div className="occurrence-form-field">
          <FieldLabel label={t("occurrencePayOn")} required={!readOnly} />
          {readOnly ? (
            <div
              className="occurrence-read-value"
              data-testid="occurrence-read-date"
            >
              {DateUtils.formatDate(draft.payOnDate, locale, dateFormat)}
            </div>
          ) : (
            <DatePicker
              value={draft.payOnDate}
              label={t("occurrencePayOn")}
              disabled={disabled}
              clearable={false}
              onChange={(value) => {
                if (value) patch({ payOnDate: value });
              }}
            />
          )}
        </div>
      </IonItem>
      <IonItem lines="full">
        <div className="occurrence-form-field">
          <FieldLabel label={t("gridCategory")} icon={lockClosedOutline} />
          <div className="occurrence-read-value occurrence-locked-category">
            {category?.name ?? t("occurrenceReferenceMissing")}
          </div>
        </div>
      </IonItem>
      {selections.map((field) => (
        <IonItem
          lines="full"
          key={field.kind}
          className="occurrence-selection-item"
        >
          <div className="occurrence-form-field">
            <FieldLabel label={field.label} required={!readOnly} />
            {readOnly ? (
              <div className="occurrence-read-value">
                {accounts.find((row) => row.id === field.id)?.name ??
                  t("occurrenceReferenceMissing")}
              </div>
            ) : (
              <button
                type="button"
                className="occurrence-selection-trigger"
                aria-label={field.label}
                aria-invalid={field.kind === "destination" && sameAccount}
                aria-describedby={
                  field.kind === "destination" && sameAccount
                    ? transferErrorId
                    : undefined
                }
                disabled={disabled}
                onClick={() => setPicker(field.kind)}
              >
                <span>
                  {accounts.find((row) => row.id === field.id)?.name ??
                    field.placeholder}
                </span>
                <Icon ionIcon={chevronExpandOutline} size="1rem" />
              </button>
            )}
            {field.kind === "destination" && (
              <FormError
                id={transferErrorId}
                message={t("flowDifferentAccounts")}
                show={sameAccount}
              />
            )}
          </div>
        </IonItem>
      ))}
      <IonItem lines="full" className="occurrence-selection-item">
        <div className="occurrence-form-field">
          <FieldLabel
            label={t("plannerStatus")}
            info={t("occurrenceStatusHelp")}
          />
          {readOnly ? (
            <div className="occurrence-read-value">
              {t(
                draft.status === "scheduled"
                  ? "plannerScheduled"
                  : "occurrencePaid",
              )}
            </div>
          ) : (
            <button
              type="button"
              className="occurrence-selection-trigger"
              aria-label={t("plannerStatus")}
              disabled={disabled}
              onClick={() => setPicker("status")}
            >
              <span>
                {t(
                  draft.status === "scheduled"
                    ? "plannerScheduled"
                    : "occurrencePaid",
                )}
              </span>
              <Icon ionIcon={chevronExpandOutline} size="1rem" />
            </button>
          )}
        </div>
      </IonItem>
      <IonItem lines="full">
        <div className="occurrence-form-field">
          <FieldLabel label={t("flowNotes")} />
          {readOnly ? (
            <div className="occurrence-read-value">
              {draft.description || "\u00a0"}
            </div>
          ) : (
            <IonTextarea
              ref={notesRef}
              value={draft.description}
              disabled={disabled}
              autoGrow
              autocapitalize="off"
              placeholder={t("flowNotesPlaceholder")}
              onIonInput={(event) =>
                patch({ description: event.detail.value ?? "" })
              }
            />
          )}
          <FormError
            id={notesErrorId}
            message={t("accountDescriptionInvalid")}
            show={notesInvalid}
          />
        </div>
      </IonItem>
      {picker && !disabled && !readOnly && (
        <SelectionDialog
          title={
            picker === "status"
              ? t("plannerStatus")
              : selections.find((field) => field.kind === picker)!.label
          }
          options={
            picker === "status"
              ? statusOptions
              : accounts
                  .filter(
                    (row) =>
                      row.budgetId === baseline.budgetId &&
                      (picker !== "destination" || row.id !== draft.accountId),
                  )
                  .map((row) => ({ id: row.id, label: row.name }))
          }
          selectedId={
            picker === "status"
              ? draft.status
              : picker === "account"
                ? draft.accountId
                : draft.transferToAccountId
          }
          searchLabel={t("occurrenceSearchOptions")}
          emptyLabel={t("occurrenceNoOptions")}
          onClose={() => setPicker(null)}
          onSelect={(id) => {
            if (picker === "status") {
              if (id === "scheduled" || id === "pending") patch({ status: id });
            } else
              patch(
                picker === "account"
                  ? { accountId: id }
                  : { transferToAccountId: id },
              );
          }}
        />
      )}
    </>
  );
}
