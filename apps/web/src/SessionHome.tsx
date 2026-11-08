import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IonButton, IonCard, IonInput } from "@ionic/react";
import { useTranslation } from "react-i18next";
import { walletOutline } from "ionicons/icons";
import {
  errorTranslationKey,
  type BrowserSession,
  type BudgetCollection,
} from "@essential-budget/platform";
import { useBrowserSnapshot } from "./BrowserSessionProvider.js";
import { useNavigation } from "./useNavigation.js";
import HomeCard from "./home/HomeCard.js";
import "./LoginPage.scss";

function SignIn({
  controller,
  name,
}: {
  controller: BrowserSession;
  name: string;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const mounted = useRef(true);
  const operation = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return (
    <IonCard className="login-page__card">
      <div className="login-page__header">
        <div className="login-page__logo">
          <img src="/logo.png" alt="" />
        </div>
        <h2 className="login-page__title">{t("brand")}</h2>
        <p className="login-page__tagline">{t("welcome")}</p>
      </div>
      <form
        className="login-page__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (operation.current) return;
          operation.current = true;
          setPending(true);
          setError(null);
          const submitted = password;
          setPassword("");
          void controller
            .signIn({ email, password: submitted })
            .catch((error: unknown) => {
              if (mounted.current) setError(error);
            })
            .finally(() => {
              operation.current = false;
              if (mounted.current) setPending(false);
            });
        }}
      >
        <h2>{t("signInToGroup", { name })}</h2>
        <IonInput
          fill="outline"
          label={t("email")}
          labelPlacement="stacked"
          type="email"
          autocomplete="username"
          value={email}
          onIonInput={(event) => setEmail(event.detail.value ?? "")}
          required
          maxlength={254}
          disabled={pending}
        />
        <IonInput
          fill="outline"
          label={t("password")}
          labelPlacement="stacked"
          type="password"
          autocomplete="current-password"
          value={password}
          onIonInput={(event) => setPassword(event.detail.value ?? "")}
          required
          maxlength={1024}
          disabled={pending}
        />
        {error !== null && (
          <p role="alert">{t(errorTranslationKey(error), { ns: "errors" })}</p>
        )}
        <IonButton
          type="submit"
          disabled={pending || !email.trim() || !password}
        >
          {t(pending ? "signingIn" : "signIn")}
        </IonButton>
      </form>
    </IonCard>
  );
}

export function SessionHome({ controller }: { controller: BrowserSession }) {
  const state = useBrowserSnapshot(controller);
  const { t } = useTranslation();
  const { navigate } = useNavigation();
  if (state.status === "unselected")
    return (
      <section>
        <h2>{t("welcome")}</h2>
        <p>{t("openGroupHelp")}</p>
        <IonButton onClick={() => navigate("/groups")}>
          {t("openGroup")}
        </IonButton>
      </section>
    );
  return (
    <section className="session-home login-page">
      {state.status === "signed-out" && (
        <SignIn
          key={state.connection.id}
          controller={controller}
          name={state.connection.name}
        />
      )}
      {(state.status === "unknown" ||
        state.status === "checking" ||
        state.status === "checking-auth") && (
        <p role="status">{t("loading")}</p>
      )}
      {(state.status === "error" || state.status === "auth-error") && (
        <div role="alert">
          <p>{t(errorTranslationKey(state.error), { ns: "errors" })}</p>
          {(state.error.retryable || state.status === "auth-error") && (
            <IonButton
              onClick={() => {
                void controller.retry().catch(() => {});
              }}
            >
              {t("retry")}
            </IonButton>
          )}
        </div>
      )}
      {state.status === "required" && (
        <p role="status">{t("groupMembershipRequired")}</p>
      )}
      {state.status === "ready" && (
        <BudgetHome store={controller.ready().budgets} />
      )}
      <IonButton fill="clear" onClick={() => navigate("/groups")}>
        {t("switchGroup")}
      </IonButton>
    </section>
  );
}

function BudgetHome({ store }: { store: BudgetCollection }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { t } = useTranslation();
  const { navigate } = useNavigation();
  return (
    <HomeCard
      title={t("budgets")}
      icon={walletOutline}
      count={state.rows.length}
      items={state.rows.map((budget) => ({
        id: budget.id,
        label: budget.name,
        sublabel: budget.currency,
      }))}
      emptyTitle={t("noBudgets")}
      emptyMessage={t("noBudgetsHelp")}
      ariaLabel={t("budgets")}
      onHeaderClick={() => navigate("/budgets")}
      onItemClick={() => navigate("/budgets")}
    />
  );
}
