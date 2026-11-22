import { DomainError } from "@essential-budget/core/primitives";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  parseProvisioningFirstOwnerRecord,
  requireProvisioningFirstOwnerOriginal,
} from "@essential-budget/core/hosted-provisioning-first-owner";
import { requireProvisioningFirstOwnerSelection } from "@essential-budget/core/hosted-provisioning-first-owner-recovery";
import {
  requireProvisioningOwnerChoice,
  provisioningOwnerHandoff,
} from "@essential-budget/core/hosted-provisioning-owner-handoff";
import {
  provisioningManagementConfiguration,
  provisioningManagementCredential,
} from "../provisioning-management-policy.js";
import { createProvisioningManagementHttp } from "../provisioning-management-http.js";
import {
  createProvisioningInitializer,
  type ProvisioningInitializer,
} from "./provisioning-initializer.js";
import { createProvisioningFirstOwnerCoordinator } from "./provisioning-first-owner-coordinator.js";
import { createProvisioningFirstOwnerJournal } from "./provisioning-first-owner-journal.js";
import { createProvisioningKeyReader } from "./provisioning-key-reader.js";
import {
  provisioningFirstOwnerPassword,
  provisioningFirstOwnerResult,
} from "./provisioning-first-owner-auth-policy.js";

type Initialized = Awaited<ReturnType<ProvisioningInitializer["initialize"]>>;
type OwnerResult = ReturnType<typeof provisioningFirstOwnerResult>;
/** Deliberate owner completion ends at a public sign-in handoff, never a session or current-access claim. */
export function createProvisioningOwnerSetup(
  ...input: Parameters<typeof createProvisioningInitializer>
) {
  const [build, configurationInput, effects, store, lifetime] = input,
    buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    configuration = provisioningManagementConfiguration(configurationInput),
    captured = {
      fetch: effects.fetch.bind(effects),
      randomUUID: effects.randomUUID.bind(effects),
      now: effects.now.bind(effects),
    },
    owner = AbortSignal.any([lifetime, store.signal]),
    initialize = createProvisioningInitializer(
      build,
      configuration,
      captured,
      store,
      owner,
    ),
    ownerBuild = { buildId, migrations: build.migrations.manifest },
    firstOwner = createProvisioningFirstOwnerCoordinator(
      ownerBuild,
      configuration,
      captured,
      owner,
    ),
    journal = createProvisioningFirstOwnerJournal(
      ownerBuild,
      configuration,
      captured,
      owner,
    ),
    keys = createProvisioningKeyReader(buildId, configuration, captured, owner),
    http = createProvisioningManagementHttp(configuration, captured);
  let busy = false;
  async function perform(
    choice: ReturnType<typeof requireProvisioningOwnerChoice>,
    credentialInput: unknown,
    caller: AbortSignal,
    work: (
      initialized: Initialized,
      credential: ReturnType<typeof provisioningManagementCredential>,
      owned: AbortSignal,
    ) => Promise<OwnerResult>,
  ) {
    const credential = provisioningManagementCredential(credentialInput),
      parent = AbortSignal.any([caller, owner]);
    if (parent.aborted) throw new DomainError("cancelled");
    if (busy) throw new DomainError("retry_later");
    busy = true;
    const cleanup = new AbortController(),
      signal = AbortSignal.any([parent, cleanup.signal]);
    const result = await (async () => {
      try {
        const initialized = await initialize.initialize(
          choice.record,
          credential,
          signal,
        );
        requireProvisioningFirstOwnerOriginal(
          initialized.origin,
          choice.record,
          choice.intent,
          buildId,
        );
        const completed = await http.perform(
          credential,
          signal,
          (token, owned) => {
            owned.throwIfAborted();
            return work(initialized, token, owned);
          },
        );
        return await http.perform(credential, signal, async (token, owned) => {
          owned.throwIfAborted();
          const current = await keys.read(
            initialized.origin,
            choice.record,
            token,
            owned,
          );
          owned.throwIfAborted();
          if (
            current.keys.publishableKey !==
            initialized.connection.publishableKey
          )
            throw new DomainError("recovery_required");
          return provisioningOwnerHandoff(
            initialized.connection,
            completed.owner,
            completed.passwordOutcome,
          );
        });
      } finally {
        cleanup.abort();
        busy = false;
      }
    })();
    if (parent.aborted) throw new DomainError("cancelled");
    return result;
  }
  return Object.freeze({
    provision(
      recordInput: unknown,
      intentInput: unknown,
      credential: unknown,
      passwordInput: unknown,
      caller: AbortSignal,
    ) {
      const choice = requireProvisioningOwnerChoice(
          recordInput,
          intentInput,
          buildId,
        ),
        password = provisioningFirstOwnerPassword(passwordInput);
      return perform(choice, credential, caller, (initialized, token, owned) =>
        firstOwner.provision(
          initialized.origin,
          choice.record,
          choice.intent,
          token,
          password,
          owned,
        ),
      );
    },
    completeAttempt(
      recordInput: unknown,
      previousInput: unknown,
      selectedInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const previous = parseProvisioningFirstOwnerRecord(previousInput),
        selected = requireProvisioningFirstOwnerSelection(
          previous,
          selectedInput,
        ),
        choice = requireProvisioningOwnerChoice(
          recordInput,
          selected.owner.intent,
          buildId,
        );
      return perform(
        choice,
        credential,
        caller,
        async (initialized, token, owned) => {
          const result = await journal.completeAttempt(
            initialized.origin,
            choice.record,
            previous,
            selected,
            token,
            owned,
          );
          return provisioningFirstOwnerResult(result.current, "unchanged");
        },
      );
    },
  });
}
export type ProvisioningOwnerSetup = ReturnType<
  typeof createProvisioningOwnerSetup
>;
