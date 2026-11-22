/** Synthetic browser transport fixture; production composition supplies its own release and lifetime. */
import { createProvisioningFunctionUploader } from "../src/provisioning-function-uploader.js";
import { openProvisioningFunctionStageStore } from "../src/provisioning-function-stage-store.js";
const probe = {
  create: createProvisioningFunctionUploader,
  open: openProvisioningFunctionStageStore,
};
export type ProvisioningFunctionUploadBrowserProbe = typeof probe;
Object.defineProperty(globalThis, "__EB_PROVISIONING_FUNCTION_UPLOAD__", {
  value: probe,
});
