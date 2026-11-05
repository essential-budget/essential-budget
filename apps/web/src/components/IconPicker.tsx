import { useMemo, useState } from "react";
import {
  IonSearchbar,
  IonLabel,
  IonGrid,
  IonRow,
  IonCol,
  IonItem,
} from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetIcons,
  groupedBudgetIcons,
  type BudgetIconEntry,
} from "@essential-budget/platform";
import { useLocaleSession } from "../LocaleProvider.js";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { FieldLabel } from "./FieldLabel.js";
import { BudgetIcon } from "./BudgetIcon.js";
import { useInputAccessibility } from "./useInputAccessibility.js";
import "./IconPicker.scss";

export function IconPicker({
  label,
  color,
  value,
  disabled,
  onChange,
}: {
  label: string;
  color: string;
  value: string | null;
  disabled: boolean;
  onChange(icon: string): void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<BudgetIconEntry | null>(null);
  const selected = budgetIcons.find(
    (icon) => icon.icon === (value ?? "Landmark"),
  );
  const groups = useMemo(
    () => groupedBudgetIcons(search, preferences.language),
    [search, preferences.language],
  );
  const bindSearch = useInputAccessibility(t("searchIcons"));
  const show = () => {
    if (disabled) return;
    setDraft(selected ?? null);
    setSearch("");
    setOpen(true);
  };
  return (
    <>
      <div
        className="icon-picker"
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled}
        onClick={show}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            show();
          }
        }}
      >
        <FieldLabel label={label} />
        <div className="icon-picker-preview">
          <BudgetIcon
            name={value}
            color={color}
            className="icon-picker-preview-icon"
          />
          <span className="icon-picker-name">
            {selected
              ? t(selected.nameKey)
              : t(value ? "iconCustom" : "iconNone")}
          </span>
        </div>
      </div>
      {open && (
        <StandardModalLayout
          isOpen
          title={t("selectIcon")}
          className="icon-picker-modal"
          onClose={() => {
            setOpen(false);
            setDraft(null);
            setSearch("");
          }}
          saveDisabled={draft === null || disabled}
          onSave={() => {
            if (draft && !disabled) onChange(draft.icon);
            return Promise.resolve();
          }}
        >
          <div className="icon-picker-content">
            <IonItem lines="none" className="search-container">
              <IonSearchbar
                ref={bindSearch}
                value={search}
                onIonInput={(event) => setSearch(event.detail.value ?? "")}
                placeholder={t("searchIcons")}
                debounce={0}
                className="ion-no-padding"
              />
            </IonItem>
            <div className="icon-grid-container">
              {groups.map((group) => (
                <div key={group.categoryKey}>
                  <IonLabel color="medium" className="ion-padding-horizontal">
                    <h2>{t(group.categoryKey)}</h2>
                  </IonLabel>
                  <IonGrid>
                    <IonRow>
                      {group.icons.map((icon) => (
                        <IonCol
                          size="1.5"
                          size-sm="1"
                          key={icon.nameKey}
                          className="ion-text-center"
                          style={{ padding: 0 }}
                        >
                          <button
                            type="button"
                            onClick={() => setDraft(icon)}
                            disabled={disabled}
                            className={`icon-wrapper${draft?.icon === icon.icon ? " selected-icon" : ""}`}
                            aria-pressed={draft?.icon === icon.icon}
                            aria-label={t(icon.nameKey)}
                            title={t(icon.nameKey)}
                          >
                            <BudgetIcon name={icon.icon} color={color} />
                          </button>
                        </IonCol>
                      ))}
                    </IonRow>
                  </IonGrid>
                </div>
              ))}
              {groups.length === 0 && <p role="status">{t("iconNoMatches")}</p>}
            </div>
          </div>
        </StandardModalLayout>
      )}
    </>
  );
}
