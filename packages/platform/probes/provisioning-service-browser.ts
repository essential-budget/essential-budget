/** Synthetic service setup browser composition with explicit captured release and lifetime. */
import { createProvisioningServiceCoordinator } from "../src/provisioning-service-coordinator.js";
const probe = { create: createProvisioningServiceCoordinator };
export type ProvisioningServiceBrowserProbe = typeof probe;
Object.defineProperty(globalThis, "__EB_PROVISIONING_SERVICE__", {
  value: probe,
});
