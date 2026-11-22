/** Synthetic browser fixture uses actual IndexedDB commits with controlled failure timing. */
import {
  openProvisioningFunctionStageStore,
  provisioningFunctionStageDatabaseName,
} from "../src/provisioning-function-stage-store.js";
import { wrapFactory } from "./provisioning-store-browser.js";
import { openProvisioningProjectStore } from "../src/provisioning-project-store.js";
import type { ArchiveIndexFactory } from "../src/browser-archive-index-ports.js";
async function raw(
  factory: ArchiveIndexFactory,
  originId: string,
  value?: unknown,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = factory.open(provisioningFunctionStageDatabaseName, 1);
    request.onerror = () => reject(new Error("fixture open failed"));
    request.onsuccess = () => {
      const db = request.result,
        tx = db.transaction(
          ["stages"],
          value === undefined ? "readonly" : "readwrite",
          { durability: "strict" },
        );
      const operation =
        value === undefined
          ? tx.objectStore("stages").get(originId)
          : tx.objectStore("stages").put(value);
      let observed: unknown;
      operation.onsuccess = () => {
        observed = operation.result;
      };
      tx.onabort = () => {
        db.close();
        reject(new Error("fixture transaction failed"));
      };
      tx.oncomplete = () => {
        db.close();
        resolve(observed);
      };
    };
  });
}
const probe = {
  open: openProvisioningFunctionStageStore,
  openProject: openProvisioningProjectStore,
  wrapFactory,
  raw,
};
export type ProvisioningFunctionStageBrowserProbe = typeof probe;
Object.defineProperty(globalThis, "__EB_PROVISIONING_FUNCTION_STAGE__", {
  value: probe,
});
