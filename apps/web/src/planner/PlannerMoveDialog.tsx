import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetOccurrencesSchema,
  plannerMoveOccurrences,
  plannerOccurrenceId,
  DateUtils,
  errorTranslationKey,
  platformError,
  type BudgetOccurrenceCollection,
  type BudgetOccurrences,
  type PlannerMoveTarget,
} from "@essential-budget/platform";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { DatePicker } from "../components/DatePicker.js";
import { useLocaleSession } from "../LocaleProvider.js";
import { useApiRequest } from "../useApiRequest.js";
import type { PlannerMoveReview } from "./usePlannerMoves.js";

export function PlannerMoveDialog({
  store,
  review,
  onApply,
  onClose,
}: {
  store: BudgetOccurrenceCollection;
  review: PlannerMoveReview;
  onApply(
    target: PlannerMoveTarget,
    original: BudgetOccurrences,
  ): Promise<boolean>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { preferences } = useLocaleSession();
  const { request } = useApiRequest();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [original, setOriginal] = useState(review.original);
  const [target, setTarget] = useState(review.target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const operation = useRef<AbortController | null>(null);
  const writable = state.permission === "edit" || state.permission === "owner";
  const blocked =
    busy ||
    !writable ||
    state.closed ||
    state.recoveryError ||
    state.refreshing ||
    state.error !== null ||
    state.pending.length > 0 ||
    state.scopeRevision < state.latestRevision;
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (state.closed || !writable) onClose();
  }, [state.closed, writable, onClose]);
  async function refresh() {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setOriginal(null);
    setError(null);
    const result = await request(
      async () => {
        await store.refresh();
        const current = store.getSnapshot();
        if (
          current.closed ||
          current.recoveryError ||
          current.scopeRevision < current.latestRevision
        )
          throw platformError("retry_later");
        return budgetOccurrencesSchema.parse(current.data);
      },
      {
        context: t("plannerRefresh"),
        signal: controller.signal,
        showErrorToast: false,
      },
    );
    if (!controller.signal.aborted) {
      if (result.ok) setOriginal(result.data);
      else setError(result.error);
      setBusy(false);
    }
    if (operation.current === controller) operation.current = null;
  }
  // Conflict reviews fetch once per dialog, then retain that exact reviewed read.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled && review.conflict) void refresh();
    });
    return () => {
      cancelled = true;
    };
    // The parent remounts the dialog for each new review.
  }, []);
  const choices = useMemo(() => {
    if (!original) return null;
    try {
      const rows = plannerMoveOccurrences(
        original,
        target,
        preferences.formatLocale,
      );
      return {
        moving: rows.find((row) => plannerOccurrenceId(row) === target.eventId),
        peers: rows.filter(
          (row) => plannerOccurrenceId(row) !== target.eventId,
        ),
      };
    } catch {
      return null;
    }
  }, [original, target, preferences.formatLocale]);
  const anchorExists =
    target.afterId === null ||
    Boolean(
      choices?.peers.some((row) => plannerOccurrenceId(row) === target.afterId),
    );
  const format = (date: string) =>
    DateUtils.formatDate(
      date,
      preferences.formatLocale,
      preferences.dateFormat ?? "short",
    );
  return (
    <StandardModalLayout
      isOpen
      title={t(review.conflict ? "updateConflict" : "plannerMoveAction")}
      className="planner-move-dialog"
      busy={busy}
      onClose={onClose}
    >
      <form
        className="ion-padding"
        onSubmit={(event) => {
          event.preventDefault();
          if (blocked || !original || !choices?.moving || !anchorExists) return;
          const controller = new AbortController();
          operation.current = controller;
          setBusy(true);
          void onApply(target, original).finally(() => {
            if (!controller.signal.aborted) setBusy(false);
            if (operation.current === controller) operation.current = null;
          });
        }}
      >
        {review.conflict && <p>{t("plannerMoveChanged")}</p>}
        {review.context && (
          <div>
            <p>
              {t("plannerMoveOriginal", {
                name: review.context.moving.name,
                from: format(review.context.moving.payOnDate),
                to: format(review.context.target.payOnDate),
              })}
            </p>
            <p>
              {t("plannerMoveOriginalPosition", {
                position: review.context.anchor?.name ?? t("plannerMoveFirst"),
              })}
            </p>
          </div>
        )}
        {choices?.moving && (
          <p>
            {t("plannerMoveCurrent", {
              name: choices.moving.name,
              date: format(choices.moving.payOnDate),
            })}
          </p>
        )}
        <DatePicker
          label={t("occurrencePayOn")}
          value={target.payOnDate}
          clearable={false}
          disabled={blocked}
          onChange={(payOnDate) => {
            if (payOnDate) setTarget({ ...target, payOnDate, afterId: null });
          }}
        />
        <label className="planner-move-position">
          <span>{t("plannerMoveAfter")}</span>
          <select
            value={target.afterId ?? ""}
            disabled={blocked || !choices?.moving}
            onChange={(event) =>
              setTarget({ ...target, afterId: event.target.value || null })
            }
          >
            <option value="">{t("plannerMoveFirst")}</option>
            {!anchorExists && (
              <option value={target.afterId!} disabled>
                {t("plannerMoveAnchorMissing")}
              </option>
            )}
            {choices?.peers.map((row) => (
              <option
                key={plannerOccurrenceId(row)}
                value={plannerOccurrenceId(row)}
              >
                {t("plannerMovePeer", {
                  name: row.name,
                  date: format(row.dueDate),
                  position: row.position,
                })}
              </option>
            ))}
          </select>
        </label>
        <p>{t("plannerMoveOrderHelp")}</p>
        {original && !choices?.moving && (
          <p role="alert">{t("plannerMoveUnavailable")}</p>
        )}
        {!anchorExists && <p role="alert">{t("plannerMoveAnchorMissing")}</p>}
        {error !== null && (
          <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
        )}
        {review.conflict && (
          <IonButton
            type="button"
            fill="outline"
            disabled={busy || !writable}
            onClick={() => {
              void refresh();
            }}
          >
            {t("plannerRefresh")}
          </IonButton>
        )}
        <IonButton
          type="submit"
          disabled={blocked || !choices?.moving || !anchorExists}
        >
          {t(
            review.conflict ? "plannerMoveConfirmCurrent" : "plannerMoveAction",
          )}
        </IonButton>
      </form>
    </StandardModalLayout>
  );
}
