import {
  installArchiveDeliveryWorker,
  type ArchiveDeliveryWorkerEnvironment,
} from "../src/archive-delivery-worker.js";
declare const self: ArchiveDeliveryWorkerEnvironment & {
  addEventListener(
    type: "install" | "activate",
    listener: (event: { waitUntil(value: Promise<unknown>): void }) => void,
  ): void;
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
  };
};
installArchiveDeliveryWorker(self);
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
