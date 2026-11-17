import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningOriginTarget,
  provisioningMigrationOrigin,
} from "@essential-budget/core/hosted-provisioning-origin";
import {
  requireProvisioningFirstOwnerOriginal,
  mergeProvisioningFirstOwnerRecords,
  type ProvisioningFirstOwnerRecord,
} from "@essential-budget/core/hosted-provisioning-first-owner";
import { provisioningServiceConfiguration } from "@essential-budget/core/hosted-provisioning-services";
import { provisioningManagementConfiguration } from "../provisioning-management-policy.js";
import { createProvisioningManagementHttp } from "../provisioning-management-http.js";
import { provisioningServiceReadRequest } from "../provisioning-service-policy.js";
import { createProvisioningKeyReader } from "./provisioning-key-reader.js";
import { createProvisioningFirstOwnerJournal } from "./provisioning-first-owner-journal.js";
import { createHostedServiceExchange } from "./hosted-service-exchange.js";
import { admissionAuthAbsent } from "./instance-admission-policy.js";
import {
  provisioningFirstOwnerPassword,
  provisioningFirstOwnerAuthCreation,
  matchesProvisioningFirstOwnerAuth,
  provisioningFirstOwnerAuthFailure,
  provisioningFirstOwnerResult,
  type ProvisioningFirstOwnerPasswordOutcome,
} from "./provisioning-first-owner-auth-policy.js";

/** Privileged first-owner setup. Durable history never contains passwords or grants another creation attempt. */
export function createProvisioningFirstOwnerCoordinator(
  build: { buildId: string; migrations: unknown },
  configurationInput: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  lifetime: AbortSignal,
) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    configuration = provisioningManagementConfiguration(configurationInput),
    fetch = effects.fetch.bind(effects),
    capturedEffects = { fetch },
    http = createProvisioningManagementHttp(configuration, capturedEffects),
    journal = createProvisioningFirstOwnerJournal(
      build,
      configuration,
      capturedEffects,
      lifetime,
    ),
    keys = createProvisioningKeyReader(
      buildId,
      configuration,
      capturedEffects,
      lifetime,
    );
  return Object.freeze({
    async provision(
      originInput: unknown,
      recordInput: unknown,
      intentInput: unknown,
      credential: unknown,
      passwordInput: unknown,
      caller: AbortSignal,
    ) {
      const target = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(originInput, target, buildId),
        intent = requireProvisioningFirstOwnerOriginal(
          origin,
          target,
          intentInput,
          buildId,
        ),
        password = provisioningFirstOwnerPassword(passwordInput),
        signal = AbortSignal.any([caller, lifetime]);
      const result = await http.perform(
        credential,
        signal,
        async (captured, owned) => {
          const reserved = await journal.prepare(
            origin,
            target,
            intent,
            captured,
            owned,
          );
          owned.throwIfAborted();
          async function finish(
            owner: ProvisioningFirstOwnerRecord,
            outcome: ProvisioningFirstOwnerPasswordOutcome,
          ) {
            const completed = await journal.finalize(
              origin,
              target,
              owner,
              captured,
              owned,
            );
            owned.throwIfAborted();
            return provisioningFirstOwnerResult(completed, outcome);
          }
          if (reserved.provisionedAt !== null)
            return finish(reserved, "unchanged");
          async function requireDisabledSignup() {
            const response = await http.send(
              provisioningServiceReadRequest(
                target.project.reference,
                "auth",
                captured,
              ),
              owned,
            );
            owned.throwIfAborted();
            if (!provisioningServiceConfiguration("auth", response).configured)
              throw new DomainError("recovery_required");
          }
          const [currentKeys] = await Promise.all([
            keys.read(origin, target, captured, owned),
            requireDisabledSignup(),
          ]);
          owned.throwIfAborted();
          const exchange = createHostedServiceExchange(
              {
                projectReference: target.project.reference,
                ...currentKeys.keys,
                timeoutMs: Math.min(configuration.timeoutMs, 10000),
              },
              {
                fetch: (url, init) =>
                  fetch(url, {
                    ...init,
                    cache: "no-store",
                    credentials: "omit",
                    referrerPolicy: "no-referrer",
                  }),
                now: Date.now,
              },
              owned,
            ),
            authOrigin = hostedFileOrigin(target.project.reference);
          async function readAuth(owner: ProvisioningFirstOwnerRecord) {
            const reply = await exchange.send({
              url: authOrigin + "/auth/v1/admin/users/" + owner.userId,
              method: "GET",
              response: { kind: "auth-administration" },
            });
            owned.throwIfAborted();
            if (admissionAuthAbsent(reply.status, reply.body)) return false;
            if (reply.status !== 200)
              throw provisioningFirstOwnerAuthFailure(reply.status, reply.body);
            if (!matchesProvisioningFirstOwnerAuth(owner, reply.body))
              throw new DomainError("recovery_required");
            return true;
          }
          if (await readAuth(reserved)) return finish(reserved, "unchanged");
          if (reserved.dispatched) throw new DomainError("recovery_required");
          if (password === undefined) throw new DomainError("invalid_input");
          await requireDisabledSignup();
          const claimed = await journal.claim(
            origin,
            target,
            reserved,
            captured,
            owned,
          );
          owned.throwIfAborted();
          if (claimed === null) {
            const current = await journal.read(origin, target, captured, owned);
            owned.throwIfAborted();
            if (current.owner === null)
              throw new DomainError("recovery_required");
            const recovered = mergeProvisioningFirstOwnerRecords(
              reserved,
              current.owner,
            );
            if (recovered.provisionedAt !== null)
              return finish(recovered, "unchanged");
            if (!recovered.dispatched || !(await readAuth(recovered)))
              throw new DomainError("recovery_required");
            return finish(recovered, "unchanged");
          }
          let outcome: ProvisioningFirstOwnerPasswordOutcome;
          try {
            const reply = await exchange.send({
              url: authOrigin + "/auth/v1/admin/users",
              method: "POST",
              body: JSON.stringify(
                provisioningFirstOwnerAuthCreation(claimed, password),
              ),
              contentType: "application/json",
              response: { kind: "auth-administration" },
            });
            owned.throwIfAborted();
            if (reply.status !== 200)
              throw provisioningFirstOwnerAuthFailure(reply.status, reply.body);
            if (!matchesProvisioningFirstOwnerAuth(claimed, reply.body))
              throw new DomainError("recovery_required");
            outcome = "accepted";
          } catch (error) {
            owned.throwIfAborted();
            if (!(await readAuth(claimed))) {
              if (
                error instanceof DomainError &&
                error.code !== "transport_outcome_unknown"
              )
                throw error;
              throw new DomainError("recovery_required");
            }
            outcome = "uncertain";
          }
          return finish(claimed, outcome);
        },
      );
      if (signal.aborted) throw new DomainError("cancelled");
      return result;
    },
  });
}
export type ProvisioningFirstOwnerCoordinator = ReturnType<
  typeof createProvisioningFirstOwnerCoordinator
>;
