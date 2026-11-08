import { useEffect, useMemo, useState } from "react";
import { IonButton, IonContent } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  localStartupMessage,
  type ConnectionContext,
  type LocalStartupProgressCapability,
  type LocalStartupProgress as Progress,
} from "@essential-budget/platform";
import { DelayedSpinner } from "./DelayedSpinner.js";
import { EmptyListMessage } from "./EmptyListMessage.js";

type Props = {
  connection: ConnectionContext;
  progress: LocalStartupProgressCapability;
  /** Stops the caller's bootstrap wait; it does not stop native initialization. */
  onCancel(): void;
};

/** Mount only while bootstrap is pending. Its owner handles completion/retry. */
export function LocalStartupProgress(props: Props) {
  const { connectionId, generation, mode } = props.connection;
  const connection = useMemo(
    () => ({ connectionId, generation, mode }),
    [connectionId, generation, mode],
  );
  return (
    <ProgressReader
      key={`${connection.mode}:${connection.connectionId}:${connection.generation}`}
      {...props}
      connection={connection}
    />
  );
}

function ProgressReader({ connection, progress, onCancel }: Props) {
  const { t } = useTranslation();
  const [stage, setStage] = useState<Progress["stage"]>("waiting");
  const [failed, setFailed] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (stopped) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    async function read() {
      try {
        const value = await progress.read(connection, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        failures = 0;
        setStage(value.stage);
      } catch {
        if (controller.signal.aborted) return;
        failures += 1;
        if (failures === 3) {
          setFailed(true);
          return;
        }
      }
      timer = setTimeout(() => {
        void read();
      }, 500);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [connection, progress, stopped, attempt]);

  const cancel = () => {
    setStopped(true);
    onCancel();
  };
  if (stopped)
    return (
      <IonContent>
        <div role="status" aria-live="polite" aria-atomic="true">
          <EmptyListMessage
            title={t("local_startup_stopped")}
            description={t("local_startup_stopped_description")}
            testId="local-startup-stopped"
          />
        </div>
      </IonContent>
    );
  if (failed)
    return (
      <IonContent>
        <div role="alert">
          <EmptyListMessage
            title={t("local_startup_progress_unavailable")}
            description={t("local_startup_progress_retry")}
            testId="local-startup-progress-error"
            action={{
              label: t("retry"),
              onClick: () => {
                setFailed(false);
                setStage("waiting");
                setAttempt((value) => value + 1);
              },
            }}
          />
        </div>
        <IonButton fill="clear" onClick={cancel}>
          {t("local_startup_stop_waiting")}
        </IonButton>
      </IonContent>
    );
  return (
    <DelayedSpinner delay={0} message={t(localStartupMessage(stage))}>
      <IonButton fill="clear" onClick={cancel}>
        {t("local_startup_stop_waiting")}
      </IonButton>
    </DelayedSpinner>
  );
}
