import { useCallback, useRef, useState } from "react";
import { IonItem, IonLabel, IonList, IonSearchbar } from "@ionic/react";
import { addOutline, checkmarkOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import { filterSelectionOptions } from "@essential-budget/platform";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { focusOnOpen } from "./focusOnOpen.js";
import { Icon } from "./Icon.js";
import { IconButton } from "./IconButton.js";
import { BudgetIcon } from "./BudgetIcon.js";
import { useInputAccessibility } from "./useInputAccessibility.js";
import "./SelectionModal.scss";
export interface SelectionOption {
  id: string;
  label: string;
  sublabel?: string;
  icon?: string;
  color?: string;
  indent?: boolean;
}
export function SelectionDialog({
  title,
  options,
  selectedId,
  searchLabel,
  emptyLabel,
  onSelect,
  onClose,
  onAdd,
}: {
  title: string;
  options: readonly SelectionOption[];
  selectedId: string | null;
  searchLabel: string;
  emptyLabel: string;
  onSelect(id: string): void;
  onClose(): void;
  onAdd?: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLIonSearchbarElement | null>(null);
  const accessibility = useInputAccessibility(searchLabel);
  const bindSearch = useCallback(
    (host: HTMLIonSearchbarElement | null) => {
      search.current = host;
      accessibility(host);
    },
    [accessibility],
  );
  const showSearch = options.length > 5 || onAdd !== undefined;
  const filtered = filterSelectionOptions(options, query);
  return (
    <StandardModalLayout
      isOpen
      title={title}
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
              placeholder={searchLabel}
              debounce={0}
              className="selection-modal-search"
            />
            {onAdd && (
              <IconButton
                ionIcon={addOutline}
                onClick={onAdd}
                ariaLabel={t("selectionAddNew")}
                className="selection-modal-add-button"
              />
            )}
          </div>
        )}
        <IonList className="selection-modal-list">
          {filtered.map((option) => (
            <IonItem
              key={option.id}
              button
              detail={false}
              onClick={() => {
                onSelect(option.id);
                onClose();
              }}
              className={`selection-modal-item${option.id === selectedId ? " selection-modal-item-selected" : ""}${option.indent ? " selection-modal-item-subcategory" : ""}`}
            >
              {option.icon && (
                <BudgetIcon
                  name={option.icon}
                  color={option.color ?? "var(--ion-color-primary)"}
                  className="selection-modal-icon"
                />
              )}
              <IonLabel>
                <h2>{option.label}</h2>
                {option.sublabel && <p>{option.sublabel}</p>}
              </IonLabel>
              {option.id === selectedId && (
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
              <IonLabel color="medium">{emptyLabel}</IonLabel>
            </IonItem>
          )}
        </IonList>
      </div>
    </StandardModalLayout>
  );
}
