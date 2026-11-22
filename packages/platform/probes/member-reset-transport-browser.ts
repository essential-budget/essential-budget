/** Test-only entry for actual browser fetch and cancellation; no application registration. */
import { createHostedInstanceMemberReset } from "../src/hosted-instance-member-reset.js";
export type MemberResetTransportFactory =
  typeof createHostedInstanceMemberReset;
Object.defineProperty(globalThis, "__EB_MEMBER_RESET_TRANSPORT_FACTORY__", {
  value: createHostedInstanceMemberReset,
});
