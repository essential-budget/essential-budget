import { IonModal, IonContent, IonSpinner, IonButton } from "@ionic/react";
import { arrowBackOutline, closeOutline, saveOutline } from "ionicons/icons";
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
  onPresenting?: () => void;
  onPresented?: () => void;
  title: string;
  children: ReactNode;
  dirty?: boolean;
  onSave?: (signal: AbortSignal) => Promise<void>;
  saveDisabled?: boolean;
  saveLabel?: string;
  saveIcon?: string;
  formId?: string;
  dismissOnSave?: boolean;
  onBack?: () => void;
  onBeforeClose?: (signal: AbortSignal) => Promise<void>;
  busy?: boolean;
  timeoutMs?: number;
  className?: string;
  variant?: "sheet" | "calendar";
  keepContentsMounted?: boolean;
  initialFocus?: "close";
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
  onPresenting,
  onPresented,
  title,
  children,
  dirty = false,
  onSave,
  saveDisabled = false,
  saveLabel,
  saveIcon = saveOutline,
  formId,
  dismissOnSave = true,
  onBack,
  onBeforeClose,
  busy = false,
  timeoutMs = 15_000,
  className = "",
  variant = "sheet",
  keepContentsMounted = false,
  initialFocus,
}: ModalProps) {
  const { t } = useTranslation();
  const modal = useRef<HTMLIonModalElement>(null);
  const closeFrame = useRef<number | null>(null);
  const operation = useRef<AbortController | null>(null);
  const confirmation = useRef<((value: boolean) => void) | null>(null);
  const dismissConfirmed = useRef(false);
  const confirmButton = useRef<HTMLIonButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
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
  useEffect(
    () => () => {
      if (closeFrame.current !== null) cancelAnimationFrame(closeFrame.current);
    },
    [],
  );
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
    if (busy || operation.current || confirmation.current) return false;
    if (dirty) {
      setConfirming(true);
      const discard = await new Promise<boolean>((resolve) => {
        confirmation.current = resolve;
      });
      if (!discard) return false;
    }
    return onBeforeClose ? perform(onBeforeClose) : true;
  };
  const confirm = (discard: boolean) => {
    confirmation.current?.(discard);
    confirmation.current = null;
    setConfirming(false);
  };
  async function perform(
    action: (signal: AbortSignal) => Promise<void>,
    saved = false,
  ): Promise<boolean> {
    if (busy || operation.current || confirmation.current) return false;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setError(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void = () => {};
    try {
      await Promise.race([
        action(controller.signal),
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
      if (operation.current !== controller || controller.signal.aborted)
        return false;
      if (saved && dismissOnSave)
        await modal.current?.dismiss(undefined, "saved");
      return true;
    } catch (failure) {
      if (operation.current === controller)
        setError(errorTranslationKey(failure));
      return false;
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", cancel);
      if (operation.current === controller) {
        operation.current = null;
        setPending(false);
      }
    }
  }
  const save = () =>
    onSave && !saveDisabled ? perform(onSave, true) : Promise.resolve(false);
  return (
    <IonModal
      ref={modal}
      isOpen={isOpen}
      keepContentsMounted={keepContentsMounted}
      aria-label={title}
      canDismiss={canDismiss}
      backdropDismiss={!busy && !pending && !confirming}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        // A notification toast must not intercept the focused dialog's Escape.
        // Nested interactive overlays still own their own dismissal boundary.
        const foreground = Array.from(
          document.querySelectorAll(
            "ion-modal, ion-alert, ion-action-sheet, ion-popover, ion-loading, ion-picker-legacy",
          ),
        )
          .filter((element) => !element.classList.contains("overlay-hidden"))
          .at(-1);
        if (foreground !== modal.current) return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy && !pending && !confirming)
          void modal.current?.dismiss(undefined, "backdrop");
      }}
      onWillPresent={() => onPresenting?.()}
      onDidPresent={() => {
        synchronizeLabel();
        if (initialFocus === "close") closeButton.current?.focus();
        onPresented?.();
      }}
      onWillDismiss={() => {
        operation.current?.abort();
        operation.current = null;
      }}
      onDidDismiss={() => {
        dismissConfirmed.current = true;
        releasePageAfterModalRemoval();
        // Ionic restores its inline host after emitting dismissal. Remove the
        // React owner only after that work completes, before opening a sibling.
        if (closeFrame.current !== null)
          cancelAnimationFrame(closeFrame.current);
        closeFrame.current = requestAnimationFrame(() => {
          closeFrame.current = null;
          onClose();
        });
      }}
      {...(variant === "sheet"
        ? { breakpoints: [0, 1], initialBreakpoint: 1 }
        : {})}
      className={`standard-modal-layout ${className}`}
    >
      <Toolbar
        title={title}
        rightContent={
          <>
            {onBack && (
              <IconButton
                ionIcon={arrowBackOutline}
                ariaLabel={t("welcomeBack")}
                disabled={busy || pending || confirming}
                onClick={onBack}
              />
            )}
            {onSave && (
              <IconButton
                ionIcon={saveIcon}
                type={formId ? "submit" : "button"}
                {...(formId ? { form: formId } : {})}
                ariaLabel={pending ? t("saving") : (saveLabel ?? t("save"))}
                disabled={busy || pending || confirming || saveDisabled}
                onClick={() => {
                  if (!formId) void save();
                }}
              />
            )}
            <IconButton
              ref={closeButton}
              ionIcon={closeOutline}
              ariaLabel={t("close")}
              disabled={busy || pending || confirming}
              onClick={() => {
                void modal.current?.dismiss();
              }}
            />
          </>
        }
      />
      {variant === "calendar" ? (
        <div className="calendar-modal-content">{children}</div>
      ) : (
        <IonContent>
          <div
            className="modal-content"
            aria-busy={busy || pending}
            onSubmit={(event) => {
              if (
                formId &&
                event.target instanceof HTMLFormElement &&
                event.target.id === formId
              ) {
                event.preventDefault();
                void save();
              }
            }}
          >
            <fieldset
              disabled={busy || pending || confirming}
              inert={busy || pending || confirming}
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
      )}
    </IonModal>
  );
}
