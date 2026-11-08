import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonTextarea,
  IonToggle,
} from "@ionic/react";
import { chevronExpandOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  categoryTree,
  createDefaultCategoryColor,
  defaultAccountColor,
  flowFormCategory,
  type AccountCollection,
  type AccountViewRow,
  type CategoryCollection,
  type CategoryViewRow,
  type FlowFormDraft,
} from "@essential-budget/platform";
import { AccountFormDialog } from "./AccountFormDialog.js";
import { CategoryFormDialog } from "./CategoryFormDialog.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { FormError } from "./components/FormError.js";
import { Icon } from "./components/Icon.js";
import { BudgetIcon } from "./components/BudgetIcon.js";
import { SelectionDialog } from "./components/SelectionDialog.js";
import { useInputAccessibility } from "./components/useInputAccessibility.js";
import "./components/Toggle.scss";

export function FlowFields({
  draft,
  onChange,
  disabled,
  readOnly,
  nameError,
  nameInput,
  accounts,
  categories,
  budgetId,
  currency,
  dark,
  accountStore,
  categoryStore,
}: {
  draft: FlowFormDraft;
  onChange(draft: FlowFormDraft): void;
  disabled: boolean;
  readOnly: boolean;
  nameError: string;
  nameInput: RefObject<HTMLIonInputElement | null>;
  accounts: readonly AccountViewRow[];
  categories: readonly CategoryViewRow[];
  budgetId: string;
  currency: string;
  dark: boolean;
  accountStore: AccountCollection;
  categoryStore: CategoryCollection;
}) {
  const { t } = useTranslation();
  const [nameTouched, setNameTouched] = useState(false);
  const [picker, setPicker] = useState<
    "category" | "account" | "destination" | null
  >(null);
  const [adding, setAdding] = useState<"category" | "account" | null>(null);
  const nameErrorId = useId();
  const notesErrorId = useId();
  const transferErrorId = useId();
  const nameRef = useInputAccessibility(
    t("flowName"),
    nameTouched && Boolean(nameError),
    nameErrorId,
  );
  const bankRef = useInputAccessibility(t("flowBankDescription"));
  const notesInvalid = [...(draft.description ?? "")].length > 1000;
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
  const bindName = useCallback(
    (host: HTMLIonInputElement | null) => {
      nameInput.current = host;
      nameRef(host);
    },
    [nameInput, nameRef],
  );
  const color = useMemo(
    () => createDefaultCategoryColor(categories, dark),
    [categories, dark],
  );
  const category = categories.find(
    (row) => row.id === draft.categoryId && !row.pending,
  );
  const account = accounts.find(
    (row) => row.id === draft.accountId && !row.pending,
  );
  const destination = accounts.find(
    (row) => row.id === draft.transferToAccountId && !row.pending,
  );
  const transfer = category?.type === "transfer";
  const categoryOptions = categoryTree(
    categories.filter((row) => !row.pending),
    "",
  ).items.flatMap(({ row, children }) =>
    [row, ...children].map((value) => ({
      id: value.id,
      label: value.name,
      sublabel: t(
        value.type === "income"
          ? "categoryIncome"
          : value.type === "transfer"
            ? "categoryTransfer"
            : "categoryExpense",
      ),
      icon: value.iconName ?? "FolderKanban",
      color: color(value),
      indent: value.parentId !== null,
    })),
  );
  const accountOptions = accounts
    .filter((row) => !row.pending)
    .map((value, index) => ({
      id: value.id,
      label: value.name,
      sublabel: t(
        value.type === "savings" ? "accountSavings" : "accountChecking",
      ),
      icon: value.iconName ?? "Wallet",
      color: defaultAccountColor(index, dark),
    }));
  const selections = [
    {
      kind: "category",
      label: t("gridCategory"),
      value: category,
      placeholder: t("flowSelectCategory"),
      color: category ? color(category) : "var(--ion-color-primary)",
      icon: "FolderKanban",
    },
    {
      kind: "account",
      label: t(transfer ? "flowFromAccount" : "gridAccount"),
      value: account,
      placeholder: t(transfer ? "flowSelectSource" : "flowSelectAccount"),
      color: defaultAccountColor(
        Math.max(
          0,
          accounts.findIndex((row) => row.id === account?.id),
        ),
        dark,
      ),
      icon: "Wallet",
    },
    ...(transfer
      ? [
          {
            kind: "destination" as const,
            label: t("flowToAccount"),
            value: destination,
            placeholder: t("flowSelectDestination"),
            color: defaultAccountColor(
              Math.max(
                0,
                accounts.findIndex((row) => row.id === destination?.id),
              ),
              dark,
            ),
            icon: "Wallet",
          },
        ]
      : []),
  ] as const;
  const patch = (value: Partial<FlowFormDraft>) => {
    if (!disabled) onChange({ ...draft, ...value });
  };
  return (
    <>
      <IonList className="eb-form flow-details" inset>
        <IonItem lines="full">
          <div className="flow-form-field">
            <FieldLabel
              label={t("flowName")}
              required={!readOnly}
              info={t("flowNameHelp")}
            />
            <IonInput
              ref={bindName}
              value={draft.name}
              disabled={disabled && !readOnly}
              readonly={readOnly}
              autocorrect="off"
              autocapitalize="off"
              placeholder={t("flowNamePlaceholder")}
              onIonInput={(event) => {
                patch({ name: event.detail.value ?? "" });
                setNameTouched(true);
              }}
              onIonBlur={() => setNameTouched(true)}
            />
            <FormError
              id={nameErrorId}
              message={nameError}
              show={nameTouched}
            />
          </div>
        </IonItem>
        <IonItem lines="full">
          <div className="flow-form-field">
            <FieldLabel
              label={t("flowBankDescription")}
              info={t("flowBankHelp")}
            />
            {readOnly ? (
              <div className="flow-read-value">
                {draft.bankDescription || "\u00a0"}
              </div>
            ) : (
              <IonInput
                ref={bankRef}
                maxlength={50}
                value={draft.bankDescription ?? ""}
                disabled={disabled && !readOnly}
                readonly={readOnly}
                autocorrect="off"
                autocapitalize="off"
                placeholder={t("flowBankPlaceholder")}
                onIonInput={(event) =>
                  patch({ bankDescription: event.detail.value ?? "" })
                }
              />
            )}
          </div>
        </IonItem>
        {selections.map((selection) => (
          <IonItem key={selection.kind} lines="full">
            <div className="flow-form-field">
              <FieldLabel label={selection.label} required={!readOnly} />
              <button
                type="button"
                className="selection-trigger"
                aria-label={selection.label}
                disabled={disabled}
                onClick={() => setPicker(selection.kind)}
              >
                {selection.value && (
                  <BudgetIcon
                    name={selection.value.iconName ?? selection.icon}
                    color={selection.color}
                  />
                )}
                <span>{selection.value?.name ?? selection.placeholder}</span>
                {!readOnly && (
                  <Icon
                    ionIcon={chevronExpandOutline}
                    style={{ color: "var(--ion-color-medium)" }}
                  />
                )}
              </button>
              {selection.kind === "destination" && (
                <FormError
                  id={transferErrorId}
                  message={t("flowDifferentAccounts")}
                  show={Boolean(
                    draft.accountId &&
                    draft.accountId === draft.transferToAccountId,
                  )}
                />
              )}
            </div>
          </IonItem>
        ))}
        {(
          ["autoPay", ...(transfer ? [] : ["showProgress", "spansPeriod"])] as (
            "autoPay" | "showProgress" | "spansPeriod"
          )[]
        ).map((key) => {
          const label = t(
            key === "autoPay"
              ? "flowAutoPay"
              : key === "showProgress"
                ? "flowShowProgress"
                : "flowSpansPeriod",
          );
          return (
            <IonItem key={key} lines="full">
              <IonLabel>
                <FieldLabel
                  label={label}
                  stacked
                  {...(key === "autoPay"
                    ? {}
                    : {
                        info: t(
                          key === "showProgress"
                            ? "flowProgressHelp"
                            : "flowRangeHelp",
                        ),
                      })}
                />
              </IonLabel>
              <IonToggle
                slot="end"
                className="eb-toggle"
                aria-label={label}
                checked={draft[key]}
                disabled={disabled}
                onIonChange={(event) => patch({ [key]: event.detail.checked })}
              />
            </IonItem>
          );
        })}
        <IonItem lines="full">
          <div className="flow-form-field">
            <FieldLabel label={t("flowNotes")} />
            {readOnly ? (
              <div className="flow-read-value">
                {draft.description || "\u00a0"}
              </div>
            ) : (
              <IonTextarea
                ref={notesRef}
                value={draft.description ?? ""}
                disabled={disabled && !readOnly}
                readonly={readOnly}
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
      </IonList>
      {picker && !disabled && (
        <SelectionDialog
          title={t(
            picker === "category"
              ? "flowSelectCategory"
              : picker === "destination"
                ? "flowSelectDestination"
                : "flowSelectAccount",
          )}
          searchLabel={t(
            picker === "category" ? "searchCategories" : "searchAccounts",
          )}
          emptyLabel={t(
            picker === "category" ? "categoryNoParents" : "flowNoAccounts",
          )}
          options={picker === "category" ? categoryOptions : accountOptions}
          selectedId={
            picker === "category"
              ? draft.categoryId
              : picker === "destination"
                ? draft.transferToAccountId
                : draft.accountId
          }
          onSelect={(id) => {
            if (picker === "category") {
              const current = categoryStore.getSnapshot();
              if (
                !current.closed &&
                current.confirmed.some(
                  (row) => row.id === id && row.budgetId === budgetId,
                )
              )
                onChange(
                  flowFormCategory(draft, budgetId, id, current.confirmed),
                );
            } else
              patch(
                picker === "destination"
                  ? { transferToAccountId: id }
                  : { accountId: id },
              );
          }}
          onClose={() => setPicker(null)}
          onAdd={() =>
            setAdding(picker === "category" ? "category" : "account")
          }
        />
      )}
      {adding === "account" && !disabled && (
        <AccountFormDialog
          store={accountStore}
          account={null}
          currency={currency}
          onClose={() => setAdding(null)}
        />
      )}
      {adding === "category" && !disabled && (
        <CategoryFormDialog
          store={categoryStore}
          category={null}
          parent={null}
          dark={dark}
          onClose={() => setAdding(null)}
        />
      )}
    </>
  );
}
