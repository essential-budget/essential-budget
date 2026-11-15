import { useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetMemberActions,
  budgetMemberCommandSchema,
  errorTranslationKey,
  platformError,
  type BudgetMember,
  type BudgetMemberCommand,
  type BudgetSharingOwner,
} from "@essential-budget/platform";
import { SharingRecovery } from "./SharingRecovery.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useSharingWrite } from "./useSharingWrite.js";

const roles = {
  view: "sharingRoleView",
  edit: "sharingRoleEdit",
  owner: "sharingRoleOwner",
} as const;
const reasons = {
  unavailable: "budgetSharingMemberUnavailable",
  "not-owner": "budgetSharingReadOnly",
  "co-owner": "budgetSharingCoOwner",
  "last-owner": "budgetSharingLastOwner",
  inactive: "budgetSharingInactive",
} as const;
type Choice = {
  command: BudgetMemberCommand;
  previousRole?: BudgetMember["role"];
};
export function BudgetMembersPanel({
  owner,
  actorId,
}: {
  owner: BudgetSharingOwner["members"];
  actorId: string;
}) {
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot),
    { t } = useTranslation();
  const action = useSharingWrite(() => owner.getSnapshot().closed),
    [choice, setChoice] = useState<Choice | null>(null);
  const waiting =
    action.busy || state.pending.some((entry) => entry.status === "saving");
  const current =
    !waiting &&
    !state.closed &&
    !state.refreshing &&
    !state.refreshRequired &&
    !state.recoveryError &&
    state.pending.length === 0;
  const canManage =
    current && state.status === "ready" && state.permission === "owner";
  const canLeave =
    current && (state.permission === "view" || state.permission === "edit");
  const targetId =
    choice && choice.command.command !== "budget-member.leave"
      ? choice.command.userId
      : undefined;
  const target = state.roster?.members.find((row) => row.userId === targetId);
  const changed = choice
    ? choice.command.command === "budget-member.leave"
      ? !canLeave
      : !target ||
        target.version !== choice.command.expectedVersion ||
        target.role !== choice.previousRole
    : false;
  const targetActions =
    target && state.roster
      ? budgetMemberActions(state.roster, target.userId)
      : null;
  const consentAllowed =
    choice?.command.command === "budget-member.leave"
      ? canLeave
      : canManage &&
        !!targetActions &&
        (choice?.command.command === "budget-member.remove"
          ? targetActions.canRemove
          : choice?.command.command === "budget-member.role.set" &&
            targetActions.roleOptions.includes(choice.command.role));
  function describe(command: BudgetMemberCommand) {
    if (command.command === "budget-member.role.set")
      return t("budgetSharingRecoverRole", { role: t(roles[command.role]) });
    return t(
      command.command === "budget-member.leave"
        ? "budgetSharingRecoverLeave"
        : "budgetSharingRecoverRemove",
    );
  }

  function choose(
    row: Readonly<BudgetMember>,
    kind: "role" | "remove",
    role?: string,
  ) {
    if (!canManage || !state.roster) return;
    const allowed = budgetMemberActions(state.roster, row.userId);
    if (
      kind === "remove"
        ? !allowed.canRemove
        : !allowed.roleOptions.some((value) => value === role) ||
          role === row.role
    )
      return;
    const command = budgetMemberCommandSchema.safeParse({
      command:
        kind === "role" ? "budget-member.role.set" : "budget-member.remove",
      requestId: crypto.randomUUID(),
      budgetId: state.budgetId,
      userId: row.userId,
      expectedVersion: row.version,
      ...(kind === "role" ? { role } : {}),
    });
    if (!command.success) return;
    action.reset();
    setChoice({ command: command.data, previousRole: row.role });
  }
  function chooseLeave() {
    if (!canLeave) return;
    action.reset();
    setChoice({
      command: budgetMemberCommandSchema.parse({
        command: "budget-member.leave",
        requestId: crypto.randomUUID(),
        budgetId: state.budgetId,
      }),
    });
  }
  async function save(signal: AbortSignal) {
    if (!choice || changed || !consentAllowed)
      throw platformError("retry_later");
    await action.perform(() => owner.mutate(choice.command), signal);
  }
  return (
    <section
      className="budget-sharing-section"
      aria-label={t("budgetSharingMembers")}
    >
      <h2>{t("budgetSharingMembers")}</h2>
      <p>{t("budgetSharingMembersHelp")}</p>
      {action.saved && <p role="status">{t("budgetSharingSaved")}</p>}
      {action.failure && (
        <p role="alert">
          {t(errorTranslationKey(action.failure), { ns: "errors" })}
        </p>
      )}
      <SharingRecovery
        state={state}
        busy={waiting}
        refresh={() => {
          void owner.refresh().catch(() => {});
        }}
        recover={owner.recover}
        retry={(requestId) => {
          void action.perform(() => owner.retry(requestId)).catch(() => {});
        }}
        dismiss={owner.dismissConflict}
        pending={state.pending.map((entry) => ({
          requestId: entry.command.requestId,
          status: entry.status,
          description: describe(entry.command),
          ...(entry.retryError ? { retryError: entry.retryError } : {}),
        }))}
        conflicts={state.conflicts.map((entry) => ({
          requestId: entry.command.requestId,
          description: describe(entry.command),
          error: entry.error,
        }))}
      />
      {state.status === "denied" && state.permission !== null && (
        <p role="status">{t("budgetSharingDetailsHidden")}</p>
      )}
      {state.permission === null &&
        state.status !== "idle" &&
        state.status !== "loading" && (
          <p role="status">{t("budgetSharingAccessRemoved")}</p>
        )}
      <div className="budget-sharing-list">
        {state.rows.map((row) => {
          const controls = state.roster
            ? budgetMemberActions(state.roster, row.userId)
            : null;
          return (
            <article
              className="budget-sharing-row"
              key={row.userId}
              aria-label={row.email ?? t("sharingAccountUnavailable")}
            >
              <div className="budget-sharing-person">
                <h3>{row.email ?? t("sharingAccountUnavailable")}</h3>
                {row.userId === actorId && <p>{t("budgetSharingYou")}</p>}
                <p>
                  {t(
                    row.active
                      ? "budgetSharingAccepted"
                      : "budgetSharingInactive",
                  )}
                </p>
              </div>
              <label>
                {t("budgetSharingPermission")}
                <select
                  aria-label={t("budgetSharingPermissionFor", {
                    name: row.email ?? t("sharingAccountUnavailable"),
                  })}
                  value={row.role}
                  disabled={
                    !canManage || !controls || controls.roleOptions.length < 2
                  }
                  onChange={(event) =>
                    choose(row, "role", event.currentTarget.value)
                  }
                >
                  {(["view", "edit", "owner"] as const).map((role) => (
                    <option
                      key={role}
                      value={role}
                      disabled={!controls?.roleOptions.includes(role)}
                    >
                      {t(roles[role])}
                    </option>
                  ))}
                </select>
              </label>
              {state.permission === "owner" && (
                <IonButton
                  fill="outline"
                  color="danger"
                  disabled={!canManage || !controls?.canRemove}
                  onClick={() => choose(row, "remove")}
                >
                  {t(
                    row.userId === actorId
                      ? "budgetSharingRemoveSelf"
                      : "budgetSharingRemove",
                  )}
                </IonButton>
              )}
              {controls?.reason && controls.reason !== "not-owner" && (
                <p className="budget-sharing-row-help">
                  {t(reasons[controls.reason])}
                </p>
              )}
            </article>
          );
        })}
      </div>
      {(state.permission === "view" || state.permission === "edit") && (
        <IonButton
          fill="outline"
          color="danger"
          disabled={!canLeave}
          onClick={chooseLeave}
        >
          {t("budgetSharingLeave")}
        </IonButton>
      )}
      <StandardModalLayout
        isOpen={choice !== null}
        onClose={() => setChoice(null)}
        title={t("budgetSharingConfirmMember")}
        onSave={save}
        saveDisabled={changed || !consentAllowed}
        busy={action.busy}
        saveLabel={t("budgetSharingConfirm")}
        className="sharing-modal budget-sharing-member-modal"
      >
        {choice && (
          <>
            {choice.command.command !== "budget-member.leave" && (
              <h2>{target?.email ?? t("sharingAccountUnavailable")}</h2>
            )}
            <p>{describe(choice.command)}</p>
            {choice.command.command === "budget-member.role.set" &&
              choice.command.role === "owner" && (
                <p>{t("budgetSharingPromoteHelp")}</p>
              )}
            {choice.previousRole === "owner" && (
              <p>{t("budgetSharingSelfChangeHelp")}</p>
            )}
            {(choice.command.command === "budget-member.leave" ||
              choice.command.command === "budget-member.remove") && (
              <p>{t("budgetSharingRemoveHelp")}</p>
            )}
            {changed && <p role="alert">{t("budgetSharingChanged")}</p>}
          </>
        )}
      </StandardModalLayout>
    </section>
  );
}
