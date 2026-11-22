import {
  IonButton,
  IonItem,
  IonLabel,
  IonToggle,
  IonList,
  IonNote,
  IonText,
} from "@ionic/react";
import { arrowUndoOutline, folderOpen, walletOutline } from "ionicons/icons";
import { Icon } from "./components/Icon.js";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  NumberUtils,
  errorTranslationKey,
  type HistoryUndoContext,
  type BudgetOccurrenceCollection,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { VersionConflictModal } from "./VersionConflictModal.js";
import { useHistoryUndo } from "./useHistoryUndo.js";
import { useLocaleSession } from "./LocaleProvider.js";
import "./components/Toggle.scss";

const blockerKeys = {
  "missing-parent": "historyUndoMissingParent",
  "version-limit": "historyUndoVersionLimit",
  "missing-marker": "historyUndoMissingMarker",
  "changed-schedule": "historyUndoChangedSchedule",
  "changed-references": "historyUndoChangedReferences",
  "protected-payment": "historyUndoProtectedPayment",
} as const;
export function HistoryUndoBlocker({
  context,
}: {
  context: HistoryUndoContext;
}) {
  const { t } = useTranslation();
  return context.blocker ? (
    <p role="alert">{t(blockerKeys[context.blocker])}</p>
  ) : null;
}
export function HistoryUndoDialog({
  store,
  context,
  currency,
  readCurrent,
  onClose,
  onCommitted,
  onUseCurrent,
}: {
  store: BudgetOccurrenceCollection;
  context: HistoryUndoContext;
  currency: string;
  readCurrent(signal: AbortSignal): Promise<HistoryUndoContext>;
  onClose(): void;
  onCommitted(): void;
  onUseCurrent(): void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const undo = useHistoryUndo({
    store,
    context,
    readCurrent,
    onClose,
    onCommitted,
  });
  const history = context.baseline.history;
  const review = undo.reviewed;
  return (
    <>
      <StandardModalLayout
        isOpen
        title={t(
          history.status === "deleted"
            ? "historyUndoDeletion"
            : "historyUndoResolution",
          { name: history.name },
        )}
        onClose={onClose}
        busy={undo.saving || undo.reading || undo.showConflict}
        className="history-undo-dialog"
      >
        <div className="ion-padding history-undo-content">
          <div className="history-undo-effects">
            <IonText color="dark">
              <h5>{t("historyUndoWill")}</h5>
            </IonText>
            <IonList lines="none">
              <IonItem>
                <Icon
                  ionIcon={folderOpen}
                  style={{ color: "var(--ion-color-medium)" }}
                  slot="start"
                />
                <IonLabel>
                  <strong>{t("historyRestorePlanner")}</strong>
                  <br />
                  <IonNote>{t("historyUndoHelp")}</IonNote>
                </IonLabel>
              </IonItem>
              <IonItem>
                <Icon
                  ionIcon={walletOutline}
                  style={{ color: "var(--ion-color-medium)" }}
                  slot="start"
                />
                <IonLabel>
                  <strong>
                    {t(
                      context.allowsBalanceReversal
                        ? "historyReverseBalance"
                        : "accountBalance",
                    )}
                  </strong>
                  <br />
                  <IonNote>
                    {t(
                      context.allowsBalanceReversal
                        ? "historyReverseBalanceHelp"
                        : context.transactions.length
                          ? "historyUndoPayments"
                          : "historyUndoDeleted",
                    )}
                  </IonNote>
                </IonLabel>
                {context.allowsBalanceReversal && (
                  <IonToggle
                    slot="end"
                    checked={undo.reverseBalance}
                    aria-label={t("historyReverseBalance")}
                    disabled={undo.saving || undo.uncertain || undo.conflict}
                    onIonChange={(event) =>
                      undo.setReverseBalance(event.detail.checked)
                    }
                  />
                )}
              </IonItem>
              {context.allowsBalanceReversal && (
                <div className="history-reversal-note">
                  <IonText color="medium">
                    <p>
                      {t(
                        undo.reverseBalance
                          ? "historyReverseBalanceOn"
                          : "historyReverseBalanceOff",
                      )}
                    </p>
                  </IonText>
                </div>
              )}
            </IonList>
          </div>
          <HistoryUndoBlocker context={context} />
          {undo.uncertain && <p role="status">{t("occurrenceUnconfirmed")}</p>}
          {undo.error !== null && !undo.uncertain && !undo.conflict && (
            <p role="alert">
              {t(errorTranslationKey(undo.error), { ns: "errors" })}
            </p>
          )}
          {undo.state.recoveryError && (
            <div role="alert">
              <p>{t("budgetRecoveryError")}</p>
              <IonButton onClick={store.recover}>{t("retry")}</IonButton>
            </div>
          )}
          {undo.conflict ? (
            <IonButton onClick={undo.openConflict}>
              {t("updateConflict")}
            </IonButton>
          ) : (
            <div className="history-undo-actions">
              <IonButton
                expand="block"
                fill="clear"
                color="danger"
                disabled={undo.blocked || context.blocker !== null}
                onClick={() => {
                  void undo.run();
                }}
              >
                <Icon
                  ionIcon={arrowUndoOutline}
                  slot="start"
                  style={{ color: "var(--ion-color-danger)" }}
                />
                {t(undo.uncertain ? "retry" : "historyUndo")}
              </IonButton>
              {undo.uncertain && (
                <IonButton
                  expand="block"
                  color="medium"
                  fill="outline"
                  disabled={undo.saving || undo.reading}
                  onClick={onClose}
                >
                  {t("cancel")}
                </IonButton>
              )}
            </div>
          )}
        </div>
      </StandardModalLayout>
      {undo.showConflict && (
        <VersionConflictModal
          name={history.name}
          description={t("historyUndoChanged")}
          serverName={review?.baseline.history.name ?? null}
          busy={undo.reading || undo.saving}
          error={undo.reviewError}
          retryDisabled={!review || review.blocker !== null || undo.blocked}
          preview={
            review && (
              <>
                <p>{review.baseline.history.name}</p>
                <p>
                  {DateUtils.formatDate(
                    review.baseline.history.dueDate,
                    preferences.formatLocale,
                    preferences.dateFormat ?? "short",
                  )}
                </p>
                <p>
                  {NumberUtils.formatCurrency(
                    review.baseline.history.amount,
                    currency,
                    preferences.formatLocale,
                  )}
                </p>
                <p>
                  {t("historyPaymentCount", {
                    count: review.transactions.length,
                  })}
                </p>
                {review.flow && (
                  <p>
                    {t("historyCurrentFlowName", { name: review.flow.name })}
                  </p>
                )}
                <ul className="history-payments">
                  {review.transactions.map((payment) => (
                    <li key={payment.id}>
                      <span>
                        {DateUtils.formatDate(
                          payment.date,
                          preferences.formatLocale,
                          preferences.dateFormat ?? "short",
                        )}
                      </span>
                      <span>
                        {NumberUtils.formatCurrency(
                          payment.amount,
                          currency,
                          preferences.formatLocale,
                        )}
                      </span>
                      {payment.description && (
                        <span className="history-payment-description">
                          {payment.description}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {review.allowsBalanceReversal ? (
                  <>
                    <IonItem lines="none">
                      <IonLabel>{t("historyReverseBalance")}</IonLabel>
                      <IonToggle
                        slot="end"
                        checked={undo.reverseBalance}
                        aria-label={t("historyReverseBalance")}
                        disabled={undo.saving || undo.reading}
                        onIonChange={(event) =>
                          undo.setReverseBalance(event.detail.checked)
                        }
                      />
                    </IonItem>
                    <p>
                      {t(
                        undo.reverseBalance
                          ? "historyReverseBalanceOn"
                          : "historyReverseBalanceOff",
                      )}
                    </p>
                  </>
                ) : (
                  <p>
                    {t(
                      review.transactions.length
                        ? "historyUndoPayments"
                        : "historyUndoDeleted",
                    )}
                  </p>
                )}
                <HistoryUndoBlocker context={review} />
              </>
            )
          }
          onClose={undo.closeConflict}
          onRefresh={() => {
            void undo.review();
          }}
          onUseServerVersion={onUseCurrent}
          onRetry={() => {
            if (review) void undo.run(review);
          }}
        />
      )}
    </>
  );
}
