import {
  useEffect,
  useMemo,
  useCallback,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  IonButton,
  IonInput,
  IonItem,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
} from "@ionic/react";
import { chevronExpandOutline } from "ionicons/icons";
import { Trash } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  categoryFormCommand,
  categoryFormParent,
  categoryFormType,
  categoryFormParents,
  type CategoryFormReview,
  createDefaultCategoryColor,
  categoryFormReview,
  initialCategoryForm,
  categoryFormInput,
  categoryFormDirty,
  budgetFormNameIssue,
  platformError,
  platformErrorSchema,
  type CategoryCollection,
  type CategoryCommand,
  type CategoryEntity,
} from "@essential-budget/platform";
import { useLocaleSession } from "./LocaleProvider.js";
import { useApiRequest } from "./useApiRequest.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { focusOnOpen } from "./components/focusOnOpen.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { FormError } from "./components/FormError.js";
import { IconPicker } from "./components/IconPicker.js";
import { Icon } from "./components/Icon.js";
import { useInputAccessibility } from "./components/useInputAccessibility.js";
import { BudgetIcon } from "./components/BudgetIcon.js";
import { CategoryParentDialog } from "./CategoryParentDialog.js";
import "./CategoryFormDialog.scss";

/** Mount one dialog per opening so its fields and complete reviewed versions share a baseline. */
export function CategoryFormDialog({
  store,
  category,
  parent,
  dark,
  onClose,
  onDelete,
}: {
  store: CategoryCollection;
  category: Readonly<CategoryEntity> | null;
  parent: Readonly<CategoryEntity> | null;
  dark: boolean;
  onClose(): void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const { requestOrThrow } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [review] = useState(() =>
    category ? categoryFormReview(category, state.confirmed) : null,
  );
  const baseline = review?.category ?? null;
  const [openingWritable] = useState(
    () => state.permission === "owner" || state.permission === "edit",
  );
  const [initial] = useState(() =>
    initialCategoryForm(baseline, parent, state.confirmed),
  );
  const [parentOpen, setParentOpen] = useState(false);
  const [draft, setDraft] = useState(initial);
  const [nameTouched, setNameTouched] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [conflictEpoch, setConflictEpoch] = useState(0);
  const [showConflict, setShowConflict] = useState(false);
  const [conflictCategory, setConflictCategory] =
    useState<CategoryFormReview | null>(null);
  const [conflictError, setConflictError] = useState<unknown>(null);
  const [readingConflict, setReadingConflict] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const command = useRef<CategoryCommand | null>(null);
  const retryOperation = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const nameErrorId = useId();
  const descriptionErrorId = useId();
  const conflict = conflictEpoch > 0;
  const writable = state.permission === "owner" || state.permission === "edit";
  const readOnly = !writable;
  const disabled = pinned || conflict || readOnly || state.recoveryError;
  const nameIssue = budgetFormNameIssue(
    draft.name,
    state.rows,
    baseline?.id ?? null,
  );
  const nameError =
    nameIssue === "required"
      ? t("categoryNameRequired")
      : nameIssue === "invalid"
        ? t("categoryNameInvalid")
        : nameIssue === "duplicate"
          ? t("categoryNameDuplicate", { name: draft.name.trim() })
          : "";
  const nameRef = useInputAccessibility(
    t("categoryName"),
    nameTouched && Boolean(nameError),
    nameErrorId,
  );
  const nameInput = useRef<HTMLIonInputElement | null>(null);
  const bindName = useCallback(
    (host: HTMLIonInputElement | null) => {
      nameInput.current = host;
      nameRef(host);
    },
    [nameRef],
  );
  const descriptionInvalid = [...(draft.description ?? "")].length > 1000;
  const descriptionRef = useInputAccessibility(
    t("categoryDescription"),
    descriptionInvalid,
    descriptionErrorId,
  );
  const input = categoryFormInput(draft);
  const hasChildren = Boolean(
    baseline && state.confirmed.some((row) => row.parentId === baseline.id),
  );
  const parents = categoryFormParents(
    state.budgetId,
    draft,
    baseline?.id ?? null,
    state.confirmed,
    preferences.language,
  );
  const currentParent = state.confirmed.find(
    (row) => row.id === draft.parentId,
  );
  const colorRow = {
    id: baseline?.id ?? "draft",
    budgetId: state.budgetId,
    ...draft,
    sortOrder: baseline?.sortOrder ?? null,
    version: baseline?.version ?? null,
    pending: null,
  };
  const categoryColor = useMemo(
    () => createDefaultCategoryColor(state.rows, dark),
    [state.rows, dark],
  );
  const color = categoryColor(colorRow);
  const typeLabel =
    draft.type === "income"
      ? "categoryIncome"
      : draft.type === "expense"
        ? "categoryExpense"
        : "categoryTransfer";
  const title = t(
    baseline ? (readOnly ? "viewCategory" : "editCategory") : "createCategory",
  );
  const pending = state.pending.some(
    (entry) =>
      entry.requestId === command.current?.requestId &&
      entry.status === "saving",
  );
  const mayDelete = writable;
  useEffect(() => {
    if (disabled || hasChildren) setParentOpen(false);
  }, [disabled, hasChildren]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      retryOperation.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (
      state.closed ||
      state.permission === null ||
      (openingWritable && !writable) ||
      (baseline &&
        (baseline.budgetId !== state.budgetId ||
          !state.confirmed.some((row) => row.id === baseline.id)))
    )
      onClose();
  }, [
    state.closed,
    state.permission,
    state.budgetId,
    state.confirmed,
    openingWritable,
    writable,
    baseline,
    onClose,
  ]);
  useEffect(() => {
    if (!conflictEpoch || !baseline) return;
    const owner = new AbortController();
    setReadingConflict(true);
    setConflictCategory(null);
    setConflictError(null);
    void requestOrThrow(() => store.refresh(), {
      context: t("updateConflict"),
      signal: owner.signal,
      showErrorToast: false,
    })
      .then(() => {
        if (owner.signal.aborted) return;
        const snapshot = store.getSnapshot();
        const current = snapshot.confirmed.find(
          (row) => row.id === baseline.id,
        );
        if (
          !current ||
          (snapshot.permission !== "owner" && snapshot.permission !== "edit")
        )
          throw platformError("denied");
        setConflictCategory(categoryFormReview(current, snapshot.confirmed));
      })
      .catch((error: unknown) => {
        if (!owner.signal.aborted) setConflictError(error);
      })
      .finally(() => {
        if (!owner.signal.aborted) setReadingConflict(false);
      });
    return () => owner.abort();
  }, [conflictEpoch, baseline, store, requestOrThrow, t]);

  const save = async (
    signal: AbortSignal,
    expectedReview?: CategoryFormReview,
  ) => {
    if (!writable || state.closed) throw platformError("denied");
    if (conflict && expectedReview === undefined)
      throw platformError("version_conflict");
    if (!command.current) {
      setNameTouched(true);
      if (nameIssue || !input) throw platformError("invalid_input");
      const requestId = crypto.randomUUID();
      command.current = categoryFormCommand(
        requestId,
        state.budgetId,
        expectedReview ?? review,
        input,
      );
      setPinned(true);
    }
    const value = command.current;
    await requestOrThrow(
      async () => {
        try {
          const recovering = store
            .getSnapshot()
            .pending.some((entry) => entry.requestId === value.requestId);
          return await (recovering
            ? store.retry(value.requestId)
            : store.mutate(value));
        } catch (failure) {
          const error = platformErrorSchema.safeParse(failure);
          if (
            error.success &&
            error.data.code !== "transport_outcome_unknown"
          ) {
            command.current = null;
            if (mounted.current) setPinned(false);
          }
          throw failure;
        }
      },
      {
        context: title,
        signal,
        showErrorToast: false,
        optimistic: true,
        onVersionConflict: () => {
          setConflictEpoch((epoch) => epoch + 1);
          setShowConflict(true);
        },
        onError: (error) => {
          if (error.code !== "transport_outcome_unknown") {
            command.current = null;
            setPinned(false);
          }
          if (error.code === "transport_outcome_unknown") {
            setConflictEpoch(0);
            setShowConflict(false);
          }
          if (error.code === "denied" || error.code === "not_found")
            void store.refresh().catch(() => {});
        },
      },
    );
  };
  const retryChanges = async () => {
    if (
      !conflictCategory ||
      retryOperation.current ||
      readingConflict ||
      !writable
    )
      return;
    const controller = new AbortController();
    retryOperation.current = controller;
    setRetrying(true);
    setConflictError(null);
    try {
      await save(controller.signal, conflictCategory);
      if (!controller.signal.aborted) onClose();
    } catch (error) {
      if (!controller.signal.aborted) setConflictError(error);
    } finally {
      if (retryOperation.current === controller) retryOperation.current = null;
      if (!controller.signal.aborted) setRetrying(false);
    }
  };
  return (
    <>
      <StandardModalLayout
        isOpen
        title={title}
        onClose={onClose}
        className="category-form-dialog"
        onPresented={() => {
          if (!readOnly) void focusOnOpen(nameInput.current);
        }}
        busy={showConflict || retrying || parentOpen}
        dirty={!readOnly && categoryFormDirty(initial, draft)}
        {...(writable ? { onSave: (signal: AbortSignal) => save(signal) } : {})}
        saveDisabled={
          conflict ||
          pending ||
          state.recoveryError ||
          (!pinned && (nameIssue !== null || input === null))
        }
      >
        <IonList inset>
          <IonItem>
            <div className="category-form-field">
              <FieldLabel label={t("categoryName")} required={!readOnly} />
              <IonInput
                ref={bindName}
                className="no-underline"
                value={draft.name}
                onIonInput={(event) => {
                  setDraft((value) => ({
                    ...value,
                    name: event.detail.value ?? "",
                  }));
                  setNameTouched(true);
                }}
                onIonBlur={() => setNameTouched(true)}
                placeholder={t("categoryNamePlaceholder")}
                disabled={disabled && !readOnly}
                readonly={readOnly}
                required
                autocorrect="off"
                autocapitalize="off"
              />
              <FormError
                id={nameErrorId}
                message={nameError}
                show={nameTouched && !pinned}
              />
            </div>
          </IonItem>
          <IonItem>
            <div className="category-form-field">
              <FieldLabel label={t("categoryDescription")} />
              {readOnly ? (
                <div className="category-readonly-value">
                  {draft.description || "\u00a0"}
                </div>
              ) : (
                <IonInput
                  ref={descriptionRef}
                  className="no-underline"
                  value={draft.description ?? ""}
                  onIonInput={(event) =>
                    setDraft((value) => ({
                      ...value,
                      description: event.detail.value ?? "",
                    }))
                  }
                  placeholder={t("categoryDescriptionPlaceholder")}
                  disabled={disabled}
                  autocorrect="off"
                  autocapitalize="off"
                />
              )}
              <FormError
                id={descriptionErrorId}
                message={t("categoryDescriptionInvalid")}
                show={descriptionInvalid}
              />
            </div>
          </IonItem>
          <IonItem>
            <div className="category-form-field">
              <FieldLabel label={t("categoryTypeField")} />
              {draft.parentId !== null ? (
                <div className="category-inherited-type">
                  <span>{t(typeLabel)}</span>
                  {draft.parentId !== null && (
                    <span className="category-inherited-label">
                      {t("categoryInheritedType")}
                    </span>
                  )}
                </div>
              ) : (
                <>
                  <IonSelect
                    value={draft.type}
                    aria-label={t("categoryType")}
                    interface="alert"
                    interfaceOptions={{ header: t("categoryType") }}
                    cancelText={t("cancel")}
                    okText={t("welcomeContinue")}
                    disabled={disabled}
                    onIonChange={(event) => {
                      const type: unknown = event.detail.value;
                      if (
                        type === "income" ||
                        type === "expense" ||
                        type === "transfer"
                      )
                        setDraft((value) =>
                          categoryFormType(value, type, state.confirmed),
                        );
                    }}
                  >
                    <IonSelectOption value="income">
                      {t("categoryIncome")}
                    </IonSelectOption>
                    <IonSelectOption value="expense">
                      {t("categoryExpense")}
                    </IonSelectOption>
                    <IonSelectOption value="transfer">
                      {t("categoryTransfer")}
                    </IonSelectOption>
                  </IonSelect>
                  {hasChildren && (
                    <IonNote className="category-cascade-note" color="warning">
                      {t("categoryTypeCascade")}
                    </IonNote>
                  )}
                </>
              )}
            </div>
          </IonItem>
          <IonItem>
            <div className="category-form-field">
              <FieldLabel label={t("categoryParent")} />
              <button
                type="button"
                className={`category-parent-trigger${hasChildren ? " has-children" : ""}`}
                aria-label={t("categoryParent")}
                disabled={disabled || hasChildren}
                onClick={() => setParentOpen(true)}
              >
                {currentParent && (
                  <BudgetIcon
                    name={currentParent.iconName ?? "FolderKanban"}
                    color={categoryColor({ ...currentParent, pending: null })}
                  />
                )}
                <span className="category-parent-label">
                  {currentParent?.name ?? t("categoryNoParent")}
                </span>
                {!readOnly && !hasChildren && (
                  <Icon
                    ionIcon={chevronExpandOutline}
                    style={{
                      color: "var(--ion-color-medium)",
                      fontSize: "1.125rem",
                    }}
                  />
                )}
              </button>
            </div>
          </IonItem>
          <IonItem>
            <IconPicker
              label={t("categoryIcon")}
              color={color}
              value={draft.iconName ?? "FolderKanban"}
              disabled={disabled}
              onChange={(iconName) =>
                setDraft((value) => ({ ...value, iconName }))
              }
            />
          </IonItem>
        </IonList>
        {baseline && onDelete && mayDelete && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={onDelete}
              disabled={disabled}
            >
              <Icon
                slot="start"
                icon={Trash}
                style={{ color: "var(--ion-color-danger)" }}
              />
              {t("deleteCategory")}
            </IonButton>
          </div>
        )}
        {pinned && !pending && (
          <p role="status" className="category-form-caption">
            {t("categoryUnconfirmed")}
          </p>
        )}
        {conflict && (
          <div className="category-form-caption">
            <p role="status">{t("categoryChangedSinceOpen")}</p>
            <IonButton onClick={() => setShowConflict(true)}>
              {t("conflictReview")}
            </IonButton>
          </div>
        )}
      </StandardModalLayout>
      {parentOpen && !disabled && !hasChildren && (
        <CategoryParentDialog
          parents={parents}
          rows={state.rows}
          selectedId={draft.parentId}
          dark={dark}
          onClose={() => setParentOpen(false)}
          onSelect={(parentId) => {
            setDraft((value) =>
              categoryFormParent(value, parentId, state.confirmed),
            );
            setParentOpen(false);
          }}
        />
      )}
      {showConflict && baseline && (
        <VersionConflictModal
          name={baseline.name}
          description={t("categoryChangedSinceOpen")}
          serverName={conflictCategory?.category.name ?? null}
          busy={readingConflict || retrying || !writable}
          error={conflictError}
          preview={
            conflictCategory && (
              <dl className="category-conflict-preview">
                <dt>{t("categoryName")}</dt>
                <dd>{conflictCategory.category.name}</dd>
                <dt>{t("categoryType")}</dt>
                <dd>
                  {t(
                    conflictCategory.category.type === "income"
                      ? "categoryIncome"
                      : conflictCategory.category.type === "expense"
                        ? "categoryExpense"
                        : "categoryTransfer",
                  )}
                </dd>
                <dt>{t("categoryDescription")}</dt>
                <dd>{conflictCategory.category.description}</dd>
                <dt>{t("categoryChildren")}</dt>
                <dd>
                  {conflictCategory.children
                    .map((row) => row.name)
                    .join(", ") || t("categoryNoChildren")}
                </dd>
              </dl>
            )
          }
          onClose={() => setShowConflict(false)}
          onRefresh={() => setConflictEpoch((epoch) => epoch + 1)}
          onRetry={() => {
            void retryChanges();
          }}
          onUseServerVersion={onClose}
        />
      )}
    </>
  );
}
