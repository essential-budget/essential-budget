import { useCallback, useMemo, useRef, useState } from "react";
import { IonItem, IonLabel, IonList, IonSearchbar } from "@ionic/react";
import { checkmarkOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  createDefaultCategoryColor,
  filterCategoryNames,
  type CategoryEntity,
  type CategoryViewRow,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { focusOnOpen } from "./components/focusOnOpen.js";
import { Icon } from "./components/Icon.js";
import { BudgetIcon } from "./components/BudgetIcon.js";
import { useInputAccessibility } from "./components/useInputAccessibility.js";
import "./components/SelectionModal.scss";

export function CategoryParentDialog({
  parents,
  rows,
  selectedId,
  dark,
  onClose,
  onSelect,
}: {
  parents: readonly Readonly<CategoryEntity>[];
  rows: readonly CategoryViewRow[];
  selectedId: string | null;
  dark: boolean;
  onClose(): void;
  onSelect(id: string | null): void;
}) {
  const { t } = useTranslation();
  const color = useMemo(
    () => createDefaultCategoryColor(rows, dark),
    [rows, dark],
  );
  const [query, setQuery] = useState("");
  const search = useRef<HTMLIonSearchbarElement | null>(null);
  const accessibility = useInputAccessibility(t("searchCategories"));
  const bindSearch = useCallback(
    (host: HTMLIonSearchbarElement | null) => {
      search.current = host;
      accessibility(host);
    },
    [accessibility],
  );
  const choices = [
    { id: null, name: t("categoryNoParent"), category: null },
    ...parents.map((category) => ({
      id: category.id,
      name: category.name,
      category,
    })),
  ];
  const filtered = filterCategoryNames(choices, query);
  const showSearch = choices.length > 5;
  return (
    <StandardModalLayout
      isOpen
      title={t("categorySelectParent")}
      className="selection-modal"
      onClose={onClose}
      onPresented={() => {
        if (showSearch) void focusOnOpen(search.current);
      }}
    >
      <div className="selection-modal-container">
        {showSearch && (
          <div className="selection-modal-search-row">
            <IonSearchbar
              ref={bindSearch}
              value={query}
              onIonInput={(event) => setQuery(event.detail.value ?? "")}
              placeholder={t("searchCategories")}
              debounce={0}
              className="selection-modal-search"
            />
          </div>
        )}
        <IonList className="selection-modal-list">
          {filtered.map((choice) => (
            <IonItem
              key={choice.id ?? "none"}
              button
              detail={false}
              onClick={() => onSelect(choice.id)}
              className={`selection-modal-item${choice.id === selectedId ? " selection-modal-item-selected" : ""}`}
            >
              {choice.category && (
                <BudgetIcon
                  name={choice.category.iconName ?? "FolderKanban"}
                  color={color({ ...choice.category, pending: null })}
                  className="selection-modal-icon"
                />
              )}
              <IonLabel>
                <h2>{choice.name}</h2>
              </IonLabel>
              {choice.id === selectedId && (
                <Icon
                  ionIcon={checkmarkOutline}
                  slot="end"
                  className="selection-modal-checkmark"
                  style={{ color: "var(--ion-color-primary)" }}
                />
              )}
            </IonItem>
          ))}
          {filtered.length === 0 && (
            <IonItem lines="none" className="selection-modal-empty">
              <IonLabel color="medium">{t("categoryNoParents")}</IonLabel>
            </IonItem>
          )}
        </IonList>
      </div>
    </StandardModalLayout>
  );
}
