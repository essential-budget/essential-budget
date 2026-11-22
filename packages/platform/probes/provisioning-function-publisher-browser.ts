/** Synthetic browser publication composition; production supplies its captured release and owner. */
import { createProvisioningFunctionPublisher } from "../src/provisioning-function-publisher.js";
import { openProvisioningFunctionStageStore } from "../src/provisioning-function-stage-store.js";
const probe = {
  create: createProvisioningFunctionPublisher,
  open: openProvisioningFunctionStageStore,
};
export type ProvisioningFunctionPublisherBrowserProbe = typeof probe;
Object.defineProperty(globalThis, "__EB_PROVISIONING_FUNCTION_PUBLISHER__", {
  value: probe,
});
