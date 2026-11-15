import { useState, useSyncExternalStore } from "react";
import { IonButton } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  budgetInvitationWriteCommandSchema,
  budgetInvitationCancelCommandSchema,
  errorTranslationKey,
  platformError,
  type BudgetInvitationWriteCommand,
  type BudgetInvitationCancelCommand,
  type BudgetSharingInvitation,
  type BudgetSharingOwner,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { SharingRecovery } from "./SharingRecovery.js";
import { useSharingWrite } from "./useSharingWrite.js";

const roles = {
  view: "sharingRoleView",
  edit: "sharingRoleEdit",
  owner: "sharingRoleOwner",
} as const;
type Command = BudgetInvitationWriteCommand | BudgetInvitationCancelCommand;
type Choice = {
  command: Command;
  previousRole?: BudgetSharingInvitation["role"];
};
export function BudgetInvitationsPanel({
  owner,
}: {
  owner: BudgetSharingOwner;
}) {
  const writes = owner.invitations,
    cancellations = owner.cancellations;
  const state = useSyncExternalStore(writes.subscribe, writes.getSnapshot),
    cancel = useSyncExternalStore(
      cancellations.subscribe,
      cancellations.getSnapshot,
    ),
    { t } = useTranslation();
  const action = useSharingWrite(
    () => writes.getSnapshot().closed || cancellations.getSnapshot().closed,
  );
  const [email, setEmail] = useState(""),
    [role, setRole] = useState<BudgetSharingInvitation["role"]>("view"),
    [invalid, setInvalid] = useState(false),
    [choice, setChoice] = useState<Choice | null>(null);
  const waiting =
    action.busy ||
    [...state.pending, ...cancel.pending].some(
      (entry) => entry.status === "saving",
    );
  const canWrite =
    !waiting &&
    [state, cancel].every(
      (value) =>
        value.status === "ready" &&
        !value.closed &&
        !value.refreshing &&
        !value.refreshRequired &&
        !value.recoveryError &&
        value.pending.length === 0 &&
        value.sharing?.permission === "owner",
    );
  // Each existing owner supplies its own exact optimistic projection. User writes
  // are mutually disabled across the two views while a command is pending.
  const rows = cancel.pending.some((entry) => entry.status === "saving")
    ? cancel.rows
    : state.rows;
  const chosen = choice?.command,
    targetId =
      chosen && chosen.command !== "budget-invitation.issue"
        ? chosen.invitationId
        : undefined;
  const target = state.sharing?.invitations.find((row) => row.id === targetId);
  const changed =
    chosen && chosen.command !== "budget-invitation.issue"
      ? !target ||
        target.version !== chosen.expectedVersion ||
        target.role !== choice?.previousRole
      : false;
  function describe(command: Command) {
    if (command.command === "budget-invitation.issue")
      return t("budgetSharingRecoverIssue", {
        email: command.email,
        role: t(roles[command.role]),
      });
    if (command.command === "budget-invitation.role.set")
      return t("budgetSharingRecoverInvitationRole", {
        role: t(roles[command.role]),
      });
    return t(
      command.command === "budget-invitation.bind"
        ? "budgetSharingRecoverBind"
        : "budgetSharingRecoverCancel",
    );
  }
  function chooseIssue() {
    if (!canWrite) return;
    const parsed = budgetInvitationWriteCommandSchema.safeParse({
      command: "budget-invitation.issue",
      requestId: crypto.randomUUID(),
      budgetId: owner.budgetId,
      email,
      role,
    });
    setInvalid(!parsed.success);
    if (!parsed.success) return;
    action.reset();
    setChoice({ command: parsed.data });
  }
  function choose(
    row: Readonly<BudgetSharingInvitation>,
    kind: "role" | "bind" | "cancel",
    nextRole?: string,
  ) {
    if (
      !canWrite ||
      (kind === "role" && nextRole === row.role) ||
      (kind === "bind" && (row.recipientId !== null || row.expiresAt !== null))
    )
      return;
    const value = {
      command:
        kind === "role"
          ? "budget-invitation.role.set"
          : kind === "bind"
            ? "budget-invitation.bind"
            : "budget-invitation.cancel",
      requestId: crypto.randomUUID(),
      budgetId: owner.budgetId,
      invitationId: row.id,
      expectedVersion: row.version,
      ...(kind === "role" ? { role: nextRole } : {}),
    };
    const parsed =
      kind === "cancel"
        ? budgetInvitationCancelCommandSchema.safeParse(value)
        : budgetInvitationWriteCommandSchema.safeParse(value);
    if (!parsed.success) return;
    action.reset();
    setChoice({ command: parsed.data, previousRole: row.role });
  }
  async function save(signal: AbortSignal) {
    if (!choice || !canWrite || changed) throw platformError("retry_later");
    const command = choice.command;
    const current = await action.perform(
      () =>
        command.command === "budget-invitation.cancel"
          ? cancellations.mutate(command)
          : writes.mutate(command),
      signal,
    );
    if (current && command.command === "budget-invitation.issue") {
      setEmail("");
      setRole("view");
      setInvalid(false);
    }
  }
  return (
    <section
      className="budget-sharing-section"
      aria-label={t("budgetSharingInvitations")}
    >
      <h2>{t("budgetSharingInvitations")}</h2>
      <p>{t("budgetSharingInvitationsHelp")}</p>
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
          void writes.refresh().catch(() => {});
        }}
        recover={writes.recover}
        retry={(id) => {
          void action.perform(() => writes.retry(id)).catch(() => {});
        }}
        dismiss={writes.dismissConflict}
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
      <SharingRecovery
        state={cancel}
        busy={waiting}
        refresh={() => {
          void cancellations.refresh().catch(() => {});
        }}
        recover={cancellations.recover}
        retry={(id) => {
          void action.perform(() => cancellations.retry(id)).catch(() => {});
        }}
        dismiss={cancellations.dismissConflict}
        pending={cancel.pending.map((entry) => ({
          requestId: entry.command.requestId,
          status: entry.status,
          description: describe(entry.command),
          ...(entry.retryError ? { retryError: entry.retryError } : {}),
        }))}
        conflicts={cancel.conflicts.map((entry) => ({
          requestId: entry.command.requestId,
          description: describe(entry.command),
          error: entry.error,
        }))}
      />
      {state.sharing?.permission === "owner" && (
        <form
          className="budget-sharing-invite-form"
          aria-label={t("budgetSharingInvite")}
          onSubmit={(event) => {
            event.preventDefault();
            chooseIssue();
          }}
        >
          <h3>{t("budgetSharingInvite")}</h3>
          <label>
            {t("budgetSharingEmail")}
            <input
              type="email"
              value={email}
              maxLength={254}
              required
              disabled={!canWrite}
              onChange={(event) => {
                setEmail(event.currentTarget.value);
                setInvalid(false);
              }}
            />
          </label>
          <label>
            {t("budgetSharingOfferRole")}
            <select
              value={role}
              disabled={!canWrite}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (value === "view" || value === "edit" || value === "owner")
                  setRole(value);
              }}
            >
              {(["view", "edit", "owner"] as const).map((value) => (
                <option key={value} value={value}>
                  {t(roles[value])}
                </option>
              ))}
            </select>
          </label>
          <IonButton
            type="submit"
            disabled={!canWrite || email.trim().length === 0}
          >
            {t("budgetSharingReviewInvite")}
          </IonButton>
          {invalid && (
            <p role="alert">{t("invalid_input", { ns: "errors" })}</p>
          )}
        </form>
      )}
      {state.status === "ready" && rows.length === 0 && (
        <p>{t("invitationsEmpty")}</p>
      )}
      <div className="budget-sharing-list">
        {rows.map((row) => (
          <article
            key={row.id}
            className="budget-sharing-row"
            aria-label={row.recipientEmail ?? t("sharingAccountUnavailable")}
          >
            <div className="budget-sharing-person">
              <h3>{row.recipientEmail ?? t("sharingAccountUnavailable")}</h3>
              <p>
                {t(
                  row.recipientId
                    ? "budgetSharingRecipientLinked"
                    : "budgetSharingRecipientUnlinked",
                )}
              </p>
              <p>
                {t("budgetSharingInvitationFrom", {
                  name: row.inviterEmail ?? t("sharingAccountUnavailable"),
                })}
              </p>
            </div>
            <label>
              {t("budgetSharingOfferRole")}
              <select
                aria-label={t("budgetSharingPermissionFor", {
                  name: row.recipientEmail ?? t("sharingAccountUnavailable"),
                })}
                value={row.role}
                disabled={!canWrite}
                onChange={(event) =>
                  choose(row, "role", event.currentTarget.value)
                }
              >
                {(["view", "edit", "owner"] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(roles[value])}
                  </option>
                ))}
              </select>
            </label>
            {state.sharing?.permission === "owner" && (
              <div className="sharing-actions">
                {row.recipientId === null && row.expiresAt === null && (
                  <IonButton
                    fill="outline"
                    disabled={!canWrite}
                    onClick={() => choose(row, "bind")}
                  >
                    {t("budgetSharingBind")}
                  </IonButton>
                )}
                <IonButton
                  fill="clear"
                  color="danger"
                  disabled={!canWrite}
                  onClick={() => choose(row, "cancel")}
                >
                  {t("budgetSharingCancelInvitation")}
                </IonButton>
              </div>
            )}
          </article>
        ))}
      </div>
      <StandardModalLayout
        isOpen={choice !== null}
        onClose={() => setChoice(null)}
        title={t("budgetSharingConfirmInvitation")}
        onSave={save}
        saveDisabled={!canWrite || changed}
        busy={action.busy}
        saveLabel={t("budgetSharingConfirm")}
        className="sharing-modal budget-sharing-invitation-modal"
      >
        {choice && (
          <>
            {choice.command.command !== "budget-invitation.issue" && (
              <h2>
                {target?.recipientEmail ?? t("sharingAccountUnavailable")}
              </h2>
            )}
            <p>{describe(choice.command)}</p>
            {choice.command.command === "budget-invitation.bind" && (
              <p>{t("budgetSharingBindHelp")}</p>
            )}
            {choice.command.command === "budget-invitation.cancel" && (
              <p>{t("budgetSharingCancelHelp")}</p>
            )}
            {(choice.command.command === "budget-invitation.issue" ||
              choice.command.command === "budget-invitation.role.set") &&
              choice.command.role === "owner" && (
                <p>{t("budgetSharingPromoteHelp")}</p>
              )}
            {changed && <p role="alert">{t("budgetSharingChanged")}</p>}
          </>
        )}
      </StandardModalLayout>
    </section>
  );
}
