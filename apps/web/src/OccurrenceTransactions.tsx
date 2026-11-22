import { useEffect, useRef, useState } from "react";
import { IonButton, IonItem, IonText } from "@ionic/react";
import { Plus, Pencil, Trash } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  type DateStyle,
  NumberUtils,
  errorTranslationKey,
  transactionEditorTotal,
  transactionEditorDuplicateCount,
  transactionFormEditable,
  transactionProgress,
  type TransactionEditorRow,
  type TransactionFormBaseline,
} from "@essential-budget/platform";
import { IconButton } from "./components/IconButton.js";
import { Icon } from "./components/Icon.js";
import { FieldLabel } from "./components/FieldLabel.js";
import { InlineTransactionForm } from "./InlineTransactionForm.js";
import type { TransactionEditor } from "./useTransactionEditor.js";
import "./OccurrenceTransactions.scss";

export function OccurrenceTransactions({
  dateFormat = "medium",
  editor,
  baseline,
  planned,
  currency,
  locale,
  disabled,
  readOnly,
}: {
  dateFormat?: DateStyle;
  editor: TransactionEditor;
  baseline: TransactionFormBaseline;
  planned: number;
  currency: string;
  locale: string;
  disabled: boolean;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const section = useRef<HTMLElement>(null);
  const lastTap = useRef<{ id: string; at: number } | null>(null);
  const cancelDelete = useRef<HTMLIonButtonElement>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  useEffect(() => {
    if (deleting === null) return;
    const frame = requestAnimationFrame(() => {
      cancelDelete.current?.shadowRoot?.querySelector("button")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [deleting]);
  const key = (row: TransactionEditorRow) =>
    row.kind === "new" ? row.operationId : row.original.id;
  const inlineKey =
    editor.inline?.target.kind === "new"
      ? editor.inline.target.operationId
      : editor.inline?.target.transactionId;
  useEffect(() => {
    if (!editor.inline || disabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.key !== "Enter" && event.key !== "Escape")
      )
        return;
      const modal = section.current?.closest("ion-modal");
      const foreground = Array.from(
        document.querySelectorAll(
          "ion-modal, ion-alert, ion-action-sheet, ion-popover, ion-loading, ion-picker-legacy",
        ),
      )
        .filter((element) => !element.classList.contains("overlay-hidden"))
        .at(-1);
      if (
        !modal ||
        foreground !== modal ||
        section.current?.closest("fieldset[disabled], [inert]")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") editor.cancel();
      else editor.stage();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [editor, disabled]);
  let total: number | null;
  try {
    total = transactionEditorTotal(editor.rows);
  } catch {
    total = null;
  }
  const progress =
    total === null
      ? null
      : transactionProgress(total, planned, baseline.category.type);
  const money = (amount: number) =>
    NumberUtils.formatCurrency(amount, currency, locale);
  const duplicateCount =
    editor.inline?.target.kind === "new"
      ? transactionEditorDuplicateCount(
          editor.rows,
          editor.inline.target,
          editor.inline.draft,
          currency,
          locale,
        )
      : 0;
  const form = editor.inline && (
    <>
      <InlineTransactionForm
        key={inlineKey}
        draft={editor.inline.draft}
        onChange={editor.change}
        onSave={editor.stage}
        onCancel={editor.cancel}
        currency={currency}
        locale={locale}
        disabled={disabled}
        attempted={editor.attempted}
      />
      {duplicateCount > 0 && (
        <IonText color="warning">
          <p role="status" className="transaction-duplicate-warning">
            {t("transactionDuplicate", { count: duplicateCount })}
          </p>
        </IonText>
      )}
    </>
  );
  return (
    <IonItem lines="full" className="occurrence-transactions-item">
      <section
        className="occurrence-transactions"
        ref={section}
        aria-label={t("transactions")}
      >
        <div className="transaction-section-header">
          <FieldLabel label={t("transactions")} info={t("transactionHelp")} />
          {progress && total !== null && (
            <div className="transaction-progress">
              <div
                className="transaction-progress-track"
                role="progressbar"
                aria-label={t("transactionProgress")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.progressWidth}
                aria-valuetext={new Intl.NumberFormat(locale, {
                  style: "percent",
                  maximumFractionDigits: 0,
                }).format(progress.progress / 100)}
              >
                <div
                  style={{
                    width: `${progress.progressWidth}%`,
                    backgroundColor: `var(--ion-color-${progress.progressTone})`,
                  }}
                />
              </div>
              <div className="transaction-progress-label">
                <small>
                  {t("transactionProgressAmounts", {
                    total: money(total),
                    planned: money(planned),
                  })}
                  {total !== planned && (
                    <span
                      className={
                        total > planned
                          ? "transaction-over"
                          : "transaction-under"
                      }
                      data-direction={baseline.category.type}
                    >
                      {" "}
                      {t(
                        total > planned
                          ? "transactionOver"
                          : "transactionUnder",
                        { amount: money(Math.abs(total - planned)) },
                      )}
                    </span>
                  )}
                </small>
                <IonText color={progress.detailTextTone}>
                  <small>
                    {new Intl.NumberFormat(locale, {
                      style: "percent",
                      maximumFractionDigits: 0,
                    }).format(progress.progress / 100)}
                  </small>
                </IonText>
              </div>
            </div>
          )}
          {!readOnly && (
            <IconButton
              icon={Plus}
              ariaLabel={t("addTransaction")}
              disabled={disabled || editor.inline !== null || deleting !== null}
              onClick={editor.add}
            />
          )}
        </div>
        {total === null && (
          <p role="alert">{t("transactionTotalUnavailable")}</p>
        )}
        {editor.error !== null && (
          <p role="alert">
            {t(errorTranslationKey(editor.error), { ns: "errors" })}
          </p>
        )}
        {editor.inline &&
          !editor.rows.some((row) => key(row) === inlineKey) && (
            <div className="new-transaction-form">{form}</div>
          )}
        <div className="transaction-rows">
          {editor.rows.map((row) => {
            const rowId = key(row),
              editable =
                row.kind === "new" || transactionFormEditable(row.original);
            const target =
              row.kind === "new"
                ? { kind: "new" as const, operationId: row.operationId }
                : { kind: "existing" as const, transactionId: row.original.id };
            return (
              <div key={rowId} data-transaction-id={rowId}>
                {inlineKey === rowId ? (
                  form
                ) : deleting === rowId ? (
                  <div
                    className="transaction-delete-confirmation"
                    role="alertdialog"
                    aria-label={t("deleteTransaction")}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setDeleting(null);
                      }
                    }}
                  >
                    <IonText>
                      <small>
                        {t("transactionDeletePrompt", {
                          amount: money(row.value.amount),
                        })}
                      </small>
                    </IonText>
                    <div className="transaction-delete-actions">
                      <IonButton
                        ref={cancelDelete}
                        fill="clear"
                        size="small"
                        disabled={disabled}
                        onClick={() => setDeleting(null)}
                      >
                        {t("cancel")}
                      </IonButton>
                      <IonButton
                        color="danger"
                        size="small"
                        disabled={disabled}
                        onClick={() => {
                          editor.remove(target);
                          setDeleting(null);
                        }}
                      >
                        {t("transactionDeleteAction")}
                      </IonButton>
                    </div>
                  </div>
                ) : (
                  <div
                    className="transaction-row"
                    onDoubleClick={(event) => {
                      if (
                        event.target instanceof Element &&
                        event.target.closest("button")
                      )
                        return;
                      if (
                        editable &&
                        !readOnly &&
                        !disabled &&
                        !editor.inline &&
                        deleting === null
                      )
                        editor.edit(row);
                    }}
                    onPointerUp={(event) => {
                      if (
                        event.pointerType !== "touch" ||
                        !editable ||
                        readOnly ||
                        disabled ||
                        editor.inline ||
                        deleting !== null
                      )
                        return;
                      if (
                        event.target instanceof Element &&
                        event.target.closest("button")
                      )
                        return;
                      const now = Date.now(),
                        previous = lastTap.current;
                      if (previous?.id === rowId && now - previous.at < 300) {
                        lastTap.current = null;
                        editor.edit(row);
                      } else lastTap.current = { id: rowId, at: now };
                    }}
                  >
                    <div className="transaction-row-values">
                      <IonText>
                        <small>
                          {DateUtils.formatDate(
                            row.value.date,
                            locale,
                            dateFormat,
                          )}
                        </small>
                      </IonText>
                      {row.value.description && (
                        <div
                          className="transaction-row-description"
                          title={row.value.description}
                        >
                          <IonText color="medium-shade">
                            <small>{row.value.description}</small>
                          </IonText>
                        </div>
                      )}
                      {!editable && (
                        <small className="transaction-protected">
                          {t("transactionProtected")}
                        </small>
                      )}
                    </div>
                    <IonText className="transaction-row-amount">
                      <strong>{money(row.value.amount)}</strong>
                    </IonText>
                    {!readOnly && editable && (
                      <div className="transaction-row-actions">
                        <button
                          type="button"
                          className="transaction-edit-button"
                          aria-label={t("editTransaction")}
                          disabled={
                            disabled ||
                            editor.inline !== null ||
                            deleting !== null
                          }
                          onClick={() => editor.edit(row)}
                        >
                          <Icon icon={Pencil} size="18px" />
                        </button>
                        <button
                          type="button"
                          className="transaction-delete-button"
                          aria-label={t("deleteTransaction")}
                          disabled={
                            disabled ||
                            editor.inline !== null ||
                            deleting !== null
                          }
                          onClick={() => setDeleting(rowId)}
                        >
                          <Icon icon={Trash} size="18px" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </IonItem>
  );
}
