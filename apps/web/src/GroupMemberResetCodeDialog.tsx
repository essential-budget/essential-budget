import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DateUtils,
  errorTranslationKey,
  instanceMemberResetCode,
  platformError,
  type BrowserInstanceMemberReset,
} from "@essential-budget/platform";
import { StandardModalLayout } from "./StandardModalLayout.js";
import { useLocaleSession } from "./LocaleProvider.js";

export function GroupMemberResetCodeDialog({
  owner,
  projectReference,
  requestId,
  help,
  onClose,
}: {
  owner: Pick<BrowserInstanceMemberReset, "issuedMaterial">;
  projectReference: string;
  requestId: string;
  help?: string;
  onClose(): void;
}) {
  const { t } = useTranslation(),
    { session, preferences } = useLocaleSession(),
    id = useId();
  const [material, setMaterial] = useState<{
      code: string;
      expiresAt: string;
    } | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = owner.issuedMaterial(requestId, new Date().toISOString());
      setMaterial({
        code: instanceMemberResetCode({
          projectReference,
          resetId: value.resetId,
          token: value.token,
        }),
        expiresAt: value.expiresAt,
      });
      timer = setTimeout(
        () => {
          setMaterial(null);
          setFailure(platformError("denied"));
        },
        Math.max(0, Date.parse(value.expiresAt) - Date.now()),
      );
    } catch (error) {
      setFailure(error);
    }
    return () => {
      clearTimeout(timer);
    };
  }, [owner, projectReference, requestId]);
  return (
    <StandardModalLayout
      isOpen
      title={t("memberResetAdminViewCode")}
      className="sharing-modal member-reset-modal"
      onClose={onClose}
      onBeforeClose={async () => {
        setMaterial(null);
      }}
    >
      <div className="member-reset-form">
        <p id={`${id}-help`}>{help ?? t("memberResetAdminCodeHelp")}</p>
        {material && (
          <>
            <p>
              {t("memberResetAdminExpires", {
                when: DateUtils.formatDateTime(
                  material.expiresAt,
                  preferences.formatLocale,
                  session.timeZone,
                ),
              })}
            </p>
            <label htmlFor={`${id}-code`}>{t("memberResetCode")}</label>
            <textarea
              id={`${id}-code`}
              readOnly
              rows={5}
              value={material.code}
              aria-describedby={`${id}-help`}
              onFocus={(event) => event.currentTarget.select()}
            />
          </>
        )}
        {failure !== null && (
          <p role="alert">
            {t(errorTranslationKey(failure), { ns: "errors" })}
          </p>
        )}
      </div>
    </StandardModalLayout>
  );
}
