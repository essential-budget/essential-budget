import { clientsClaim } from "workbox-core";
import {
  addPlugins,
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { imageValidatorUrl } from "@essential-budget/platform/browser/image-validator-url";
import { bufferStaticAssetResponse } from "@essential-budget/platform/static-asset-cache";
import { reportNavigationPattern } from "@essential-budget/platform/report-route";
import { plannerNavigationPattern } from "@essential-budget/platform/planner-navigation";
import { NavigationRoute, registerRoute } from "workbox-routing";
import {
  installArchiveDeliveryWorker,
  type ArchiveDeliveryWorkerEnvironment,
} from "@essential-budget/platform/archive-delivery-worker";
declare const self: ArchiveDeliveryWorkerEnvironment & {
  location: { href: string };
  __WB_MANIFEST: { url: string; revision: string | null }[];
  skipWaiting(): Promise<void>;
};
installArchiveDeliveryWorker(self);
addPlugins([
  {
    fetchDidSucceed: ({ request, response }) =>
      bufferStaticAssetResponse(
        new URL(imageValidatorUrl, self.location.href),
        request,
        response,
      ),
  },
]);
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();
// Only application navigation receives the offline shell. Downloads, API calls,
// authentication callbacks and arbitrary server paths never become cached HTML.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    allowlist: [
      /^\/(?:groups|group-invitations|reset-password|owner-recovery|group-member-recovery|notifications|invitations|sharing-requests|budgets|preferences|user\/settings)?(?:\?.*)?$/,
      plannerNavigationPattern,
      reportNavigationPattern,
      /^\/budgets\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/(?:history|sharing)(?:\?[^#]*)?$/,
    ],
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
