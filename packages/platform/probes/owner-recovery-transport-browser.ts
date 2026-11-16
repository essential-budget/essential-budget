/** Test-only entry for actual browser fetch and cancellation; no application registration. */
import { createHostedInstanceOwnerRecovery } from "../src/hosted-instance-owner-recovery.js";
export type OwnerRecoveryTransportFactory =
  typeof createHostedInstanceOwnerRecovery;
Object.defineProperty(globalThis, "__EB_OWNER_RECOVERY_TRANSPORT_FACTORY__", {
  value: createHostedInstanceOwnerRecovery,
});
