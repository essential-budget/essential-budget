import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonItem,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
} from "@ionic/react";
import { Trash } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  categoryCommandSchema,
  errorTranslationKey,
  platformError,
  type CategoryCollection,
  type CategoryCommand,
  type CategoryDeletionImpact,
  type CategoryEntity,
  type BrowserSession,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { Icon } from "./components/Icon.js";
import "./CategoryDeleteDialog.scss";

/** Each opening owns its impact snapshot; an uncertain request keeps that exact choice. */
export function CategoryDeleteDialog({
  controller,
  store,
  category,
  onClose,
}: {
  controller: BrowserSession;
  store: CategoryCollection;
  category: Readonly<CategoryEntity>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { request, requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [impact, setImpact] = useState<CategoryDeletionImpact | null>(null);
  const [reading, setReading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [readError, setReadError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const command = useRef<CategoryCommand | null>(null);
  const operation = useRef<AbortController | null>(null);
  const currentCategory = state.confirmed.find((row) => row.id === category.id);
  const writable = state.permission === "owner" || state.permission === "edit";
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      operation.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (
      state.closed ||
      !writable ||
      state.budgetId !== category.budgetId ||
      !currentCategory
    )
      onClose();
  }, [
    state.closed,
    writable,
    state.budgetId,
    currentCategory,
    category,
    onClose,
  ]);
  useEffect(() => {
    if (command.current) return;
    const owner = new AbortController();
    setReading(true);
    setImpact(null);
    setChoice("");
    setReadError(null);
    void requestOrThrow(
      ({ signal }) => {
        const ready = controller.ready();
        return ready.data.readCategoryDeletionImpact(
          ready.context,
          { budgetId: category.budgetId, categoryId: category.id },
          { signal },
        );
      },
      {
        context: t("deleteCategory"),
        signal: owner.signal,
        showErrorToast: false,
        onError: (error) => {
          if (error.code === "denied" || error.code === "not_found")
            void store.refresh().catch(() => {});
        },
      },
    )
      .then((value) => {
        if (owner.signal.aborted) return;
        setImpact(value);
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setReadError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReading(false);
      });
    return () => owner.abort();
  }, [
    controller,
    store,
    category.budgetId,
    category.id,
    epoch,
    requestOrThrow,
    t,
  ]);
  const hasChildren = Boolean(impact && impact.affected.subcategories > 0);
  const needsReplacement = Boolean(impact && impact.affected.flows > 0);
  const noCandidates = needsReplacement && impact?.replacements.length === 0;
  const replacement = impact?.replacements.find(
    (option) => option.id === choice,
  );
  const disabled =
    reading ||
    !impact ||
    readError !== null ||
    !writable ||
    state.closed ||
    state.recoveryError ||
    saving ||
    hasChildren ||
    noCandidates ||
    (needsReplacement && !replacement);
  const confirm = async () => {
    if (!alive.current || disabled || operation.current || !impact) return;
    const owner = new AbortController();
    operation.current = owner;
    setSaving(true);
    setSaveError(null);
    try {
      command.current ??= categoryCommandSchema.parse({
        command: "category.delete",
        requestId: crypto.randomUUID(),
        budgetId: impact.budgetId,
        categoryId: impact.category.id,
        expectedVersion: impact.category.version,
        expectedScopeRevision: impact.scopeRevision,
        replacement:
          needsReplacement && replacement
            ? {
                categoryId: replacement.id,
                expectedVersion: replacement.version,
              }
            : null,
      });
      const value = command.current;
      const result = await request(
        () => {
          if (store.getSnapshot().closed) throw platformError("cancelled");
          return store
            .getSnapshot()
            .pending.some((entry) => entry.requestId === value.requestId)
            ? store.retry(value.requestId)
            : store.mutate(value);
        },
        {
          context: t("deleteCategory"),
          signal: owner.signal,
          showErrorToast: false,
          optimistic: true,
        },
      );
      if (owner.signal.aborted) return;
      if (result.ok) onClose();
      else if (result.error.code === "transport_outcome_unknown")
        setUncertain(true);
      else {
        command.current = null;
        setUncertain(false);
        if (result.error.code === "version_conflict") {
          setChanged(true);
          setEpoch((value) => value + 1);
        } else {
          setSaveError(result.error);
          if (
            result.error.code === "denied" ||
            result.error.code === "not_found"
          )
            void store.refresh().catch(() => {});
        }
      }
    } catch (error) {
      if (!owner.signal.aborted) setSaveError(error);
    } finally {
      if (operation.current === owner) operation.current = null;
      if (!owner.signal.aborted) setSaving(false);
    }
  };
  return (
    <StandardModalLayout
      isOpen
      title={t("deleteCategory")}
      onClose={onClose}
      busy={saving}
      className="category-delete-dialog readable-fonts"
    >
      <div className="ion-padding category-delete-content">
        {reading ? (
          <IonText>
            <p role="status">{t("categoryDeleteAnalyzing")}</p>
          </IonText>
        ) : readError !== null || !impact ? (
          <>
            <IonText>
              <p>
                <strong>
                  {t("categoryDeleteAnalysisFailed", { name: category.name })}
                </strong>
              </p>
              <p>{t("categoryDeleteAnalysisHelp")}</p>
            </IonText>
            <p role="alert">
              {t(errorTranslationKey(readError), { ns: "errors" })}
            </p>
            <IonButton
              fill="clear"
              onClick={() => setEpoch((value) => value + 1)}
            >
              {t("retry")}
            </IonButton>
          </>
        ) : (
          <>
            {changed && <p role="status">{t("categoryDeleteChanged")}</p>}
            {hasChildren ? (
              <IonText>
                <p>
                  <strong>
                    {t("categoryDeleteQuotedName", {
                      name: impact.category.name,
                    })}
                  </strong>{" "}
                  {t("categoryDeleteChildren", {
                    count: impact.affected.subcategories,
                  })}
                </p>
              </IonText>
            ) : noCandidates ? (
              <IonText>
                <p>
                  <strong>{impact.category.name}</strong>{" "}
                  {t("categoryDeleteNoCandidates", {
                    count: impact.affected.flows,
                    type: t(
                      impact.category.type === "income"
                        ? "categoryIncome"
                        : impact.category.type === "transfer"
                          ? "categoryTransfer"
                          : "categoryExpense",
                    ),
                  })}
                </p>
              </IonText>
            ) : (
              <IonText>
                <p>
                  {t("categoryDeleteQuestion", { name: impact.category.name })}
                </p>
              </IonText>
            )}
            {!hasChildren && needsReplacement && !noCandidates && (
              <>
                <IonText>
                  <p>
                    {t("categoryDeleteFlows", { count: impact.affected.flows })}
                  </p>
                </IonText>
                <IonItem lines="none">
                  <div className="category-delete-choice">
                    <FieldLabel
                      label={t("categoryDeleteReplacement")}
                      stacked
                      required
                    />
                    <IonSelect
                      value={choice}
                      aria-label={t("categoryDeleteReplacement")}
                      placeholder={t("categoryDeleteSelect")}
                      interface="alert"
                      interfaceOptions={{
                        header: t("categoryDeleteReplacement"),
                      }}
                      cancelText={t("cancel")}
                      okText={t("welcomeContinue")}
                      disabled={saving || uncertain}
                      onIonChange={(event) => {
                        const value: unknown = event.detail.value;
                        if (
                          typeof value === "string" &&
                          impact.replacements.some(
                            (option) => option.id === value,
                          )
                        )
                          setChoice(value);
                      }}
                    >
                      {impact.replacements.map((option) => (
                        <IonSelectOption key={option.id} value={option.id}>
                          {option.name}
                        </IonSelectOption>
                      ))}
                    </IonSelect>
                  </div>
                </IonItem>
                <IonText color="medium">
                  <p className="category-delete-hint">
                    {t("categoryDeleteReassigned")}
                  </p>
                </IonText>
              </>
            )}
            {!hasChildren && !noCandidates && (
              <>
                {impact.affected.occurrenceChanges > 0 && (
                  <IonText>
                    <p>
                      {t("categoryDeleteOverrides", {
                        count: impact.affected.occurrenceChanges,
                      })}
                    </p>
                  </IonText>
                )}
                {impact.affected.history > 0 && (
                  <IonText>
                    <p>{t("categoryDeleteHistory")}</p>
                  </IonText>
                )}
                {uncertain && (
                  <p role="status">{t("categoryDeleteUnconfirmed")}</p>
                )}
                {saveError !== null && (
                  <p role="alert">
                    {t(errorTranslationKey(saveError), { ns: "errors" })}
                  </p>
                )}
                <div className="modal-action-buttons">
                  <IonButton
                    fill="clear"
                    color="danger"
                    disabled={disabled}
                    onClick={() => {
                      void confirm();
                    }}
                  >
                    {saving ? (
                      <IonSpinner slot="start" name="crescent" />
                    ) : (
                      <Icon
                        slot="start"
                        icon={Trash}
                        style={{ color: "var(--ion-color-danger)" }}
                      />
                    )}
                    {t(
                      saving
                        ? "categoryDeleting"
                        : uncertain
                          ? "retry"
                          : "deleteCategory",
                    )}
                  </IonButton>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </StandardModalLayout>
  );
}
