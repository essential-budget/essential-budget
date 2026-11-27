import { DomainError } from "@essential-budget/core/primitives";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import {
  createProvisioningReleasePolicy,
  requireProvisioningReleaseRecorded,
} from "./provisioning-release-policy.js";

/** One guarded write of this build's first release row, accepting an exact replay on resume. */
export function createProvisioningReleaseRecorder(
  build: { buildId: string; migrations: unknown; fingerprint: string },
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  lifetime: AbortSignal,
) {
  const policy = createProvisioningReleasePolicy(build),
    http = createProvisioningManagementHttp(configuration, effects);
  return Object.freeze({
    async record(
      origin: unknown,
      record: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const request = policy.recordRequest(origin, record, credential),
        signal = AbortSignal.any([caller, lifetime]);
      await http.perform(credential, signal, async (_captured, owned) => {
        requireProvisioningReleaseRecorded(
          await http.send(request, owned, 201),
        );
      });
      if (signal.aborted) throw new DomainError("cancelled");
      return policy.entry;
    },
  });
}
