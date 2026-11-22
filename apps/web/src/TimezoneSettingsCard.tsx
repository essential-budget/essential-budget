import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
} from "@ionic/react";
import { caretDownSharp, checkmarkOutline, timeOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  platformError,
  timezoneChoiceSchema,
  timezoneCommandSchema,
  type BrowserSession,
  type TimezoneCommand,
  type TimezoneSession,
  type PlatformError,
} from "@essential-budget/platform";
import {
  useBrowserSession,
  useBrowserSnapshot,
} from "./BrowserSessionProvider.js";
import { useLocaleSession } from "./LocaleProvider.js";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useApiRequest } from "./useApiRequest.js";
import { Icon } from "./components/Icon.js";

const labels = {
  UTC: "timezoneUTC",
  "America/New_York": "timezoneEastern",
  "America/Chicago": "timezoneCentral",
  "America/Denver": "timezoneMountain",
  "America/Phoenix": "timezoneArizona",
  "America/Los_Angeles": "timezonePacific",
  "America/Anchorage": "timezoneAlaska",
  "Pacific/Honolulu": "timezoneHawaii",
  "Europe/London": "timezoneLondon",
  "Europe/Paris": "timezoneParis",
  "Asia/Tokyo": "timezoneTokyo",
  "Australia/Sydney": "timezoneSydney",
} as const;
const emptySnapshot = () => null;
const emptySubscription = () => () => {};

export function TimezoneSettingsCard({
  owner,
  error,
  retrySession,
}: {
  owner: TimezoneSession | null;
  error?: PlatformError | undefined;
  retrySession?: (() => Promise<void>) | undefined;
}) {
  const { session } = useLocaleSession();
  const { t } = useTranslation();
  const { request, requestOrThrow } = useApiRequest();
  const snapshot = useSyncExternalStore(
    owner?.subscribe ?? emptySubscription,
    owner?.getSnapshot ?? emptySnapshot,
  );
  const item = useRef<HTMLIonItemElement>(null);
  const mounted = useRef(true);
  const focusFrame = useRef<number | null>(null);
  const command = useRef<TimezoneCommand | null>(null);
  const [draft, setDraft] = useState<{
    timezone: string;
    version: number;
  } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const timezone = snapshot?.timezone ?? session.timeZone;
  const label = (value: string) => {
    const parsed = timezoneChoiceSchema.safeParse(value);
    return parsed.success ? t(labels[parsed.data], { ns: "settings" }) : value;
  };
  const title = t("timezone", { ns: "settings" });
  const selectedLabel = label(timezone);
  const pending = snapshot?.pending ?? [];
  const busy =
    !!snapshot?.refreshing ||
    pending.some((entry) => entry.status === "saving");
  const canEdit =
    !!snapshot?.available &&
    !busy &&
    pending.length === 0 &&
    !snapshot.recoveryError &&
    !snapshot.refreshRequired;
  const needsReview =
    draft !== null &&
    !busy &&
    (conflict ||
      (command.current === null &&
        draft.version !== snapshot?.settingsVersion));
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    };
  }, []);
  useEffect(() => {
    const element = item.current;
    if (!element) return;
    let active = true;
    let observer: MutationObserver | undefined;
    void customElements.whenDefined(element.localName).then(() => {
      if (!active || !element.shadowRoot) return;
      const root = element.shadowRoot;
      const describe = () => {
        const button = root.querySelector("button");
        if (!button) return;
        button.setAttribute("aria-label", title);
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-description", selectedLabel);
      };
      observer = new MutationObserver(describe);
      observer.observe(root, { childList: true, subtree: true });
      describe();
    });
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [title, selectedLabel]);
  const controls = owner && snapshot && (
    <>
      {snapshot.recoveryError && (
        <div role="alert">
          <p>{t("timezoneRecovery", { ns: "settings" })}</p>
          <IonButton disabled={busy} onClick={() => owner.recover()}>
            {t("timezoneRecover", { ns: "settings" })}
          </IonButton>
        </div>
      )}
      {snapshot.refreshRequired && !snapshot.refreshing && (
        <div role="alert">
          <p>{t("timezoneRefresh", { ns: "settings" })}</p>
          <IonButton
            onClick={() => {
              void request(() => owner.refresh(), {
                context: "timezone-refresh",
                showErrorToast: false,
              });
            }}
          >
            {t("timezoneRefreshRetry", { ns: "settings" })}
          </IonButton>
        </div>
      )}
      {pending.map((entry) => (
        <div key={entry.command.requestId} role="status">
          <p>
            {t("timezonePending", {
              ns: "settings",
              timezone: label(entry.command.timezone),
            })}
          </p>
          <IonButton
            disabled={
              busy || snapshot.recoveryError || snapshot.refreshRequired
            }
            onClick={() => {
              void request(() => owner.retry(entry.command.requestId), {
                context: "timezone-retry",
                showErrorToast: false,
              }).then((result) => {
                if (!mounted.current || owner.getSnapshot().closed) return;
                if (result.ok) {
                  setSaved(true);
                  setDraft(null);
                  command.current = null;
                } else if (result.error.code === "version_conflict") {
                  setConflict(true);
                  command.current = null;
                }
              });
            }}
          >
            {t("timezoneRetry", { ns: "settings" })}
          </IonButton>
        </div>
      ))}
      {snapshot.refreshError && (
        <p role="alert">
          {t(errorTranslationKey(snapshot.refreshError), { ns: "errors" })}
        </p>
      )}
      {snapshot.error &&
        snapshot.error.code !== "transport_outcome_unknown" &&
        !(draft && snapshot.error.code === "version_conflict") && (
          <p role="alert">
            {t(errorTranslationKey(snapshot.error), { ns: "errors" })}
          </p>
        )}
    </>
  );
  return (
    <>
      <IonCard id="timezone">
        <IonCardHeader>
          <IonCardTitle>
            <div className="section-header">
              <Icon ionIcon={timeOutline} />
              <span>{title}</span>
            </div>
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <p style={{ color: "var(--ion-color-medium)", marginBottom: "16px" }}>
            {t("timezoneDescription", { ns: "settings" })}
          </p>
          <IonList lines="none">
            <IonItem
              ref={item}
              button
              detail={false}
              className="date-format-item"
              disabled={!canEdit}
              aria-label={title}
              onClick={() => {
                if (!canEdit || snapshot?.settingsVersion == null) return;
                command.current = null;
                setConflict(false);
                setSaved(false);
                setDraft({ timezone, version: snapshot.settingsVersion });
              }}
            >
              <IonLabel>{title}</IonLabel>
              <IonNote slot="end" className="date-format-choice">
                <span>{selectedLabel}</span>
                <IonIcon
                  icon={caretDownSharp}
                  aria-hidden="true"
                  className="date-format-icon"
                />
              </IonNote>
            </IonItem>
          </IonList>
          {!snapshot?.available && !error && (
            <p>{t("timezoneUnavailable", { ns: "settings" })}</p>
          )}
          {error && (
            <div role="alert">
              <p>{t(errorTranslationKey(error), { ns: "errors" })}</p>
              {retrySession && (
                <IonButton
                  onClick={() => {
                    void request(retrySession, {
                      context: "timezone-session-retry",
                      showErrorToast: false,
                    });
                  }}
                >
                  {t("retry")}
                </IonButton>
              )}
            </div>
          )}
          {draft === null && controls}
          {saved && (
            <p role="status">{t("timezoneSaved", { ns: "settings" })}</p>
          )}
        </IonCardContent>
      </IonCard>
      <StandardModalLayout
        isOpen={draft !== null}
        onClose={() => {
          setDraft(null);
          command.current = null;
          if (focusFrame.current !== null)
            cancelAnimationFrame(focusFrame.current);
          focusFrame.current = requestAnimationFrame(() => {
            focusFrame.current = null;
            const native = item.current?.shadowRoot?.querySelector("button");
            if (mounted.current && native && !native.disabled) native.focus();
          });
        }}
        title={title}
        className="selection-modal timezone-modal"
        dirty={draft !== null && draft.timezone !== timezone}
        busy={busy}
        saveDisabled={
          !owner ||
          !draft ||
          !timezoneChoiceSchema.safeParse(draft.timezone).success ||
          needsReview ||
          pending.length > 0 ||
          !!snapshot?.recoveryError ||
          !!snapshot?.refreshRequired
        }
        onSave={async (signal) => {
          if (!owner || !draft) throw platformError("invalid_input");
          const current = owner.getSnapshot();
          if (draft.version !== current.settingsVersion) {
            setConflict(true);
            throw platformError("version_conflict");
          }
          command.current ??= timezoneCommandSchema.parse({
            command: "timezone.set",
            requestId: crypto.randomUUID(),
            expectedVersion: draft.version,
            timezone: draft.timezone,
          });
          const intent = command.current;
          setSaved(false);
          try {
            await requestOrThrow(() => owner.mutate(intent), {
              context: "timezone-save",
              signal,
              showErrorToast: false,
            });
            if (
              !signal.aborted &&
              mounted.current &&
              !owner.getSnapshot().closed
            ) {
              setSaved(true);
              command.current = null;
            }
          } catch (failure) {
            if (owner.getSnapshot().error?.code !== "transport_outcome_unknown")
              command.current = null;
            if (owner.getSnapshot().error?.code === "version_conflict")
              setConflict(true);
            throw failure;
          }
        }}
      >
        {needsReview && (
          <div role="alert">
            <p>
              {t("timezoneConflict", {
                ns: "settings",
                timezone: selectedLabel,
              })}
            </p>
            <IonButton
              disabled={busy || !!snapshot?.refreshRequired}
              onClick={() => {
                if (snapshot?.settingsVersion == null) return;
                setDraft(
                  (value) =>
                    value && { ...value, version: snapshot.settingsVersion! },
                );
                setConflict(false);
                command.current = null;
              }}
            >
              {t("timezoneReview", { ns: "settings" })}
            </IonButton>
          </div>
        )}
        {draft !== null && controls}
        <div className="selection-modal-container">
          <IonList className="selection-modal-list">
            {timezoneChoiceSchema.options.map((value) => (
              <IonItem
                key={value}
                button
                detail={false}
                disabled={busy || pending.length > 0}
                className={`selection-modal-item ${draft?.timezone === value ? "selection-modal-item-selected" : ""}`}
                onClick={() =>
                  setDraft(
                    (current) => current && { ...current, timezone: value },
                  )
                }
              >
                <IonLabel>
                  <h2>{label(value)}</h2>
                </IonLabel>
                {draft?.timezone === value && (
                  <Icon
                    ionIcon={checkmarkOutline}
                    slot="end"
                    className="selection-modal-checkmark"
                  />
                )}
              </IonItem>
            ))}
          </IonList>
        </div>
      </StandardModalLayout>
    </>
  );
}

function BrowserTimezoneSettings({
  controller,
}: {
  controller: BrowserSession;
}) {
  const state = useBrowserSnapshot(controller);
  return (
    <TimezoneSettingsCard
      owner={state.status === "ready" ? controller.ready().timezone : null}
      error={
        state.status === "error" || state.status === "auth-error"
          ? state.error
          : undefined
      }
      retrySession={() => controller.retry()}
    />
  );
}
export function TimezoneSettingsMount() {
  const browser = useBrowserSession();
  return browser ? (
    <BrowserTimezoneSettings controller={browser.controller} />
  ) : (
    <TimezoneSettingsCard owner={null} />
  );
}
