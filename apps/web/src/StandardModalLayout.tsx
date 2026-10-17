import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonContent,
  IonFooter,
} from "@ionic/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  DomainError,
  UiError,
  type errorsEn,
} from "@essential-budget/platform";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  dirty?: boolean;
  onSave: (signal: AbortSignal) => Promise<void>;
  timeoutMs?: number;
}

export function StandardModalLayout({
  isOpen,
  onClose,
  title,
  children,
  dirty = false,
  onSave,
  timeoutMs = 15_000,
}: ModalProps) {
  const { t } = useTranslation();
  const modal = useRef<HTMLIonModalElement>(null);
  const operation = useRef<AbortController | null>(null);
  const confirmation = useRef<((value: boolean) => void) | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<keyof typeof errorsEn | null>(null);
  // Ionic captures aria-label only at creation; keep its shadow dialog current after a language change.
  const synchronizeLabel = () => {
    modal.current?.shadowRoot
      ?.querySelector('[role="dialog"]')
      ?.setAttribute("aria-label", title);
  };
  useEffect(synchronizeLabel, [title]);
  useEffect(() => {
    if (isOpen) {
      setError(null);
      setPending(false);
      setConfirming(false);
    }
    return () => {
      operation.current?.abort();
      operation.current = null;
      confirmation.current?.(false);
      confirmation.current = null;
    };
  }, [isOpen]);
  useEffect(() => {
    if (!confirming) return;
    const previous = document.activeElement;
    confirmButton.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, [confirming]);
  const canDismiss = async (_data?: unknown, role?: string) => {
    if (role === "saved") return true;
    if (operation.current || confirmation.current) return false;
    if (!dirty) return true;
    setConfirming(true);
    return new Promise<boolean>((resolve) => {
      confirmation.current = resolve;
    });
  };
  const confirm = (discard: boolean) => {
    confirmation.current?.(discard);
    confirmation.current = null;
    setConfirming(false);
  };
  const save = async () => {
    if (operation.current || confirmation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setError(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void = () => {};
    try {
      await Promise.race([
        onSave(controller.signal),
        new Promise<never>((_resolve, reject) => {
          cancel = () => {
            clearTimeout(timer);
            reject(controller.signal.reason);
          };
          controller.signal.addEventListener("abort", cancel, { once: true });
          timer = setTimeout(() => {
            controller.abort(new UiError("timeout"));
          }, timeoutMs);
        }),
      ]);
      if (operation.current === controller && !controller.signal.aborted)
        await modal.current?.dismiss(undefined, "saved");
    } catch (failure) {
      if (operation.current === controller)
        setError(
          failure instanceof UiError || failure instanceof DomainError
            ? failure.code
            : "unexpected",
        );
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", cancel);
      if (operation.current === controller) {
        operation.current = null;
        setPending(false);
      }
    }
  };
  return (
    <IonModal
      ref={modal}
      isOpen={isOpen}
      aria-label={title}
      canDismiss={canDismiss}
      onDidPresent={synchronizeLabel}
      onWillDismiss={() => {
        operation.current?.abort();
        operation.current = null;
      }}
      onDidDismiss={onClose}
      className="standard-modal"
    >
      <IonHeader>
        <IonToolbar>
          <div className="modal-heading">
            <h2>{title}</h2>
            <button
              type="button"
              disabled={pending || confirming}
              onClick={() => {
                void modal.current?.dismiss();
              }}
            >
              {t("close")}
            </button>
          </div>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="modal-content" aria-busy={pending}>
          <fieldset disabled={pending || confirming}>{children}</fieldset>
          {error && <p role="alert">{t(error, { ns: "errors" })}</p>}
          {confirming && (
            <div role="alertdialog" aria-label={t("unsaved")}>
              <p>{t("unsaved")}</p>
              <button
                ref={confirmButton}
                type="button"
                onClick={() => confirm(false)}
              >
                {t("keepEditing")}
              </button>
              <button type="button" onClick={() => confirm(true)}>
                {t("discard")}
              </button>
            </div>
          )}
        </div>
      </IonContent>
      <IonFooter>
        <div className="modal-actions">
          <button
            type="button"
            disabled={pending || confirming}
            onClick={() => {
              void save();
            }}
          >
            {pending ? t("saving") : t("save")}
          </button>
        </div>
      </IonFooter>
    </IonModal>
  );
}
