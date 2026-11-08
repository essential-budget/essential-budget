import {
  IonCheckbox,
  IonButton,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonRadio,
  IonRadioGroup,
  IonReorder,
  IonReorderGroup,
  IonSegment,
  IonSegmentButton,
} from "@ionic/react";
import { GripHorizontal } from "lucide-react";
import { refreshOutline, swapHorizontalOutline } from "ionicons/icons";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { GridLayout } from "@essential-budget/platform";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { Icon } from "../components/Icon.js";
import "./GridSettingsDialog.scss";

export function GridSettingsDialog<Column extends string>({
  layout,
  labels,
  onSizingMode,
  onColumnOrder,
  onColumnVisibility,
  onAutoSize,
  onReset,
  onClose,
  onRetry,
  additionalTabs = [],
}: {
  layout: {
    sizingMode: GridLayout["sizingMode"];
    columns: readonly { colId: Column; hide: boolean }[];
  };
  labels: Readonly<Record<Column, string>>;
  onSizingMode(mode: GridLayout["sizingMode"]): boolean;
  onColumnOrder(from: number, to: number): void;
  onColumnVisibility(columnId: Column, hidden: boolean): boolean;
  onAutoSize(): void;
  onReset(): void;
  onClose(): void;
  onRetry?: () => void;
  additionalTabs?: readonly { id: string; label: string; content: ReactNode }[];
}) {
  const { t } = useTranslation();
  const dragging = useRef(false);
  const [tab, setTab] = useState("columns");
  return (
    <StandardModalLayout
      isOpen
      onClose={onClose}
      title={t("gridSettings")}
      className="grid-settings-dialog"
    >
      {onRetry && (
        <div role="alert" className="budget-notice">
          <p>{t("preferences_save", { ns: "errors" })}</p>
          <IonButton onClick={onRetry}>{t("retry")}</IonButton>
        </div>
      )}
      {additionalTabs.length > 0 && (
        <IonSegment
          value={tab}
          onIonChange={(event) => {
            if (typeof event.detail.value === "string")
              setTab(event.detail.value);
          }}
          className="grid-settings-tabs"
        >
          <IonSegmentButton value="columns">
            <IonLabel>{t("gridColumnsTab")}</IonLabel>
          </IonSegmentButton>
          {additionalTabs.map((item) => (
            <IonSegmentButton key={item.id} value={item.id}>
              <IonLabel>{item.label}</IonLabel>
            </IonSegmentButton>
          ))}
        </IonSegment>
      )}
      {tab === "columns" && (
        <IonList inset>
          <IonListHeader>
            <IonLabel>{t("gridColumnLayout")}</IonLabel>
          </IonListHeader>
          <IonRadioGroup
            value={layout.sizingMode}
            onIonChange={(event) => {
              if (
                event.detail.value === "flex" ||
                event.detail.value === "autoSize"
              )
                if (!onSizingMode(event.detail.value))
                  event.target.value = layout.sizingMode;
            }}
          >
            <IonItem lines="full" button onClick={() => onSizingMode("flex")}>
              <IonRadio
                slot="start"
                value="flex"
                aria-label={t("gridFlexColumns")}
              />
              <IonLabel>{t("gridFlexColumns")}</IonLabel>
            </IonItem>
            <IonItem
              lines="full"
              button
              onClick={() => onSizingMode("autoSize")}
            >
              <IonRadio
                slot="start"
                value="autoSize"
                aria-label={t("gridFixedColumns")}
              />
              <IonLabel>{t("gridFixedColumns")}</IonLabel>
            </IonItem>
          </IonRadioGroup>
          <IonItem
            button
            onClick={onAutoSize}
            detail={false}
            lines="full"
            disabled={layout.sizingMode !== "autoSize"}
            className="grid-auto-size"
          >
            <Icon slot="start" ionIcon={swapHorizontalOutline} />
            <IonLabel>{t("gridAutoSize")}</IonLabel>
          </IonItem>
          <IonListHeader>
            <IonLabel>{t("gridVisibleColumns")}</IonLabel>
          </IonListHeader>
          <IonReorderGroup
            disabled={false}
            onIonItemReorder={(event) => {
              dragging.current = false;
              onColumnOrder(event.detail.from, event.detail.to);
              void event.detail.complete(false);
            }}
          >
            {layout.columns.map((column) => (
              <IonItem
                key={column.colId}
                lines="full"
                onClick={(event) => {
                  if (
                    dragging.current ||
                    (event.target instanceof Element &&
                      event.target.closest("ion-checkbox, ion-reorder"))
                  )
                    return;
                  onColumnVisibility(column.colId, !column.hide);
                }}
              >
                <IonReorder
                  slot="start"
                  aria-label={t("gridMoveColumn", {
                    name: labels[column.colId],
                  })}
                  onPointerDown={() => {
                    dragging.current = true;
                  }}
                  onPointerUp={() => {
                    dragging.current = false;
                  }}
                  onPointerCancel={() => {
                    dragging.current = false;
                  }}
                >
                  <GripHorizontal className="grip-handle" aria-hidden="true" />
                </IonReorder>
                <IonCheckbox
                  slot="start"
                  checked={!column.hide}
                  aria-label={labels[column.colId]}
                  onIonChange={(event) => {
                    if (
                      !onColumnVisibility(column.colId, !event.detail.checked)
                    )
                      event.target.checked = !column.hide;
                  }}
                />
                <IonLabel>{labels[column.colId]}</IonLabel>
              </IonItem>
            ))}
          </IonReorderGroup>
          <IonItem lines="none" />
          <IonItem
            button
            onClick={onReset}
            detail={false}
            lines="none"
            className="ion-text-center"
          >
            <IonLabel color="primary">
              <Icon ionIcon={refreshOutline} className="grid-reset-icon" />
              {t("gridReset")}
            </IonLabel>
          </IonItem>
        </IonList>
      )}
      {additionalTabs.map(
        (item) => tab === item.id && <div key={item.id}>{item.content}</div>,
      )}
    </StandardModalLayout>
  );
}
