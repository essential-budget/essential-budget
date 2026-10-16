import { IonApp, IonContent, IonPage } from "@ionic/react";
import type { Runtime } from "@essential-budget/platform";

export function App({ runtime }: { runtime: Runtime }) {
  return (
    <IonApp data-runtime={runtime}>
      <IonPage>
        <IonContent>
          <main className="app-shell">
            <h1>Essential Budget</h1>
          </main>
        </IonContent>
      </IonPage>
    </IonApp>
  );
}
