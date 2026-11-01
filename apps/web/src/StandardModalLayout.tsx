import { IonModal, IonContent, IonSpinner, IonButton } from "@ionic/react";
import { closeOutline, saveOutline } from "ionicons/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  UiError,
  type errorsEn,
} from "@essential-budget/platform";
import { Toolbar } from "./components/Toolbar.js";
import { IconButton } from "./components/IconButton.js";
import "./StandardModalLayout.scss";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  dirty?: boolean;
  onSave?: (signal: AbortSignal) => Promise<void>;
  timeoutMs?: number;
  className?: string;
}

// React can remove an open overlay before Ionic runs its dismissal lifecycle.
// Release only the shared page lock, and only once no overlay still owns it.
function releasePageAfterModalRemoval() {
  requestAnimationFrame(() => {
    if (
      document.querySelector(
        "ion-modal:not(.overlay-hidden), ion-alert:not(.overlay-hidden), ion-action-sheet:not(.overlay-hidden), ion-popover:not(.overlay-hidden), ion-loading:not(.overlay-hidden), ion-picker:not(.overlay-hidden)",
      )
    )
      return;
    const root = document.querySelector("ion-app") ?? document.body;
    root
      .querySelector("ion-router-outlet, #ion-view-container-root")
      ?.removeAttribute("aria-hidden");
    document.body.classList.remove("backdrop-no-scroll");
  });
}

export function StandardModalLayout({
  isOpen,
  onClose,
  title,
  children,
  dirty = false,
  onSave,
  timeoutMs = 15_000,
  className = "",
}: ModalProps) {
  const { t } = useTranslation();
  const modal = useRef<HTMLIonModalElement>(null);
  const operation = useRef<AbortController | null>(null);
  const confirmation = useRef<((value: boolean) => void) | null>(null);
  const dismissConfirmed = useRef(false);
  const confirmButton = useRef<HTMLIonButtonElement>(null);
  const discardButton = useRef<HTMLIonButtonElement>(null);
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
  useEffect(() => releasePageAfterModalRemoval, []);
  useEffect(() => {
    if (isOpen) {
      dismissConfirmed.current = false;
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
    const frame = requestAnimationFrame(() => {
      confirmButton.current?.shadowRoot?.querySelector("button")?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, [confirming]);
  const canDismiss = async (_data?: unknown, role?: string) => {
    if (dismissConfirmed.current || role === "saved") return true;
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
    if (!onSave || operation.current || confirmation.current) return;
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
        setError(errorTranslationKey(failure));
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
      onDidDismiss={() => {
        dismissConfirmed.current = true;
        releasePageAfterModalRemoval();
        onClose();
      }}
      breakpoints={[0, 1]}
      initialBreakpoint={1}
      className={`standard-modal-layout ${className}`}
    >
      <Toolbar
        title={title}
        rightContent={
          <>
            {onSave && (
              <IconButton
                ionIcon={saveOutline}
                ariaLabel={pending ? t("saving") : t("save")}
                disabled={pending || confirming}
                onClick={() => {
                  void save();
                }}
              />
            )}
            <IconButton
              ionIcon={closeOutline}
              ariaLabel={t("close")}
              disabled={pending || confirming}
              onClick={() => {
                void modal.current?.dismiss();
              }}
            />
          </>
        }
      />
      <IonContent>
        <div className="modal-content" aria-busy={pending}>
          <fieldset
            disabled={pending || confirming}
            inert={pending || confirming}
          >
            {children}
          </fieldset>
          {error && <p role="alert">{t(error, { ns: "errors" })}</p>}
          {confirming && (
            <div
              role="alertdialog"
              aria-label={t("unsaved")}
              onKeyDown={(event) => {
                if (event.key !== "Tab") return;
                event.preventDefault();
                const keep = confirmButton.current;
                const next =
                  keep && event.nativeEvent.composedPath().includes(keep)
                    ? discardButton.current
                    : keep;
                next?.shadowRoot?.querySelector("button")?.focus();
              }}
            >
              <p>{t("unsaved")}</p>
              <IonButton ref={confirmButton} onClick={() => confirm(false)}>
                {t("keepEditing")}
              </IonButton>
              <IonButton
                ref={discardButton}
                fill="outline"
                onClick={() => confirm(true)}
              >
                {t("discard")}
              </IonButton>
            </div>
          )}
        </div>
        {pending && (
          <div
            className="standard-modal-layout-loading-overlay"
            aria-hidden="true"
          >
            <IonSpinner name="crescent" />
          </div>
        )}
      </IonContent>
    </IonModal>
  );
}
