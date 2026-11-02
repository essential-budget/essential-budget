import { createArchiveDeliveryService } from "./archive-delivery-service.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
interface DeliveryMessage {
  data: unknown;
  source: unknown;
  ports: readonly ArchiveDeliveryPort[];
  waitUntil(promise: Promise<unknown>): void;
}
interface DeliveryFetch {
  request: Request;
  clientId: string;
  respondWith(response: Response): void;
  waitUntil(promise: Promise<unknown>): void;
}
export interface ArchiveDeliveryWorkerEnvironment {
  registration: { scope: string };
  clients: { get(id: string): Promise<unknown> };
  addEventListener(
    type: "message",
    listener: (event: DeliveryMessage) => void,
  ): void;
  addEventListener(
    type: "fetch",
    listener: (event: DeliveryFetch) => void,
  ): void;
  removeEventListener(
    type: "message",
    listener: (event: DeliveryMessage) => void,
  ): void;
  removeEventListener(
    type: "fetch",
    listener: (event: DeliveryFetch) => void,
  ): void;
}
/** Install before navigation/precache handlers. Reserved download responses must
 * never become offline HTML or enter a cache. The worker owns only live ports. */
export function installArchiveDeliveryWorker(
  environment: ArchiveDeliveryWorkerEnvironment,
) {
  const lifetime = new AbortController();
  const service = createArchiveDeliveryService({
    scope: environment.registration.scope,
    client: (id) => environment.clients.get(id),
    signal: lifetime.signal,
  });
  const message = (event: DeliveryMessage) => {
    const data = event.data;
    if (
      typeof data !== "object" ||
      data === null ||
      !("operation" in data) ||
      data.operation !== "archive-download"
    )
      return;
    event.waitUntil(service.register(data, event.source, event.ports));
  };
  const fetch = (event: DeliveryFetch) => {
    const delivery = service.respond(event.request, event.clientId);
    if (!delivery) return;
    event.respondWith(delivery.response);
    event.waitUntil(delivery.finished);
  };
  environment.addEventListener("message", message);
  environment.addEventListener("fetch", fetch);
  return () => {
    environment.removeEventListener("message", message);
    environment.removeEventListener("fetch", fetch);
    lifetime.abort();
    service.dispose();
  };
}
