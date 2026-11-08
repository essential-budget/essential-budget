import { executeRecoveryCrypto } from "../recovery-crypto.js";

declare const self: {
  addEventListener(
    type: "message",
    handler: (event: { data: unknown }) => void,
    options: { once: true },
  ): void;
  postMessage(value: unknown): void;
  close(): void;
};

// Each Worker accepts exactly one operation. Termination is the cancellation
// boundary even while the synchronous scrypt implementation is deriving a key.
self.addEventListener(
  "message",
  (event) => {
    void (async () => {
      try {
        self.postMessage(await executeRecoveryCrypto(event.data));
      } catch {
        try {
          self.postMessage({ state: "unavailable" });
        } catch {
          /* Parent timeout also covers a failed message allocation. */
        }
      } finally {
        self.close();
      }
    })();
  },
  { once: true },
);
