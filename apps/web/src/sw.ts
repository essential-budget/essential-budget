import { clientsClaim } from "workbox-core";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import {
  installArchiveDeliveryWorker,
  type ArchiveDeliveryWorkerEnvironment,
} from "@essential-budget/platform/archive-delivery-worker";
declare const self: ArchiveDeliveryWorkerEnvironment & {
  __WB_MANIFEST: { url: string; revision: string | null }[];
  skipWaiting(): Promise<void>;
};
installArchiveDeliveryWorker(self);
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();
// Only application navigation receives the offline shell. Downloads, API calls,
// authentication callbacks and arbitrary server paths never become cached HTML.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    allowlist: [/^\/(?:groups|budgets|preferences|user\/settings)?(?:\?.*)?$/],
  }),
);
self.addEventListener("message", (event) => {
  const value: unknown = event.data;
  if (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === "SKIP_WAITING"
  )
    event.waitUntil(self.skipWaiting());
});
