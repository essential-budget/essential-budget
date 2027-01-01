import { DomainError } from "@essential-budget/core/primitives";
import { toISO } from "@essential-budget/core";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import { requireHostedFunctionRuntimeBinding } from "@essential-budget/core/hosted-function-runtime";
import {
  createProvisioningFunctionStageIntent,
  mergeProvisioningFunctionStages,
  recoverProvisioningFunctionStage,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import { requireProvisioningServiceOriginal } from "@essential-budget/core/hosted-provisioning-services";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import { interruptible } from "../async-request.js";
import {
  provisioningManagementConfiguration,
  provisioningManagementCredential,
} from "../provisioning-management-policy.js";
import { createProvisioningManagementHttp } from "../provisioning-management-http.js";
import { createProvisioningOriginCoordinator } from "../provisioning-origin-coordinator.js";
import { createProvisioningMigrationCoordinator } from "../provisioning-migration-coordinator.js";
import { createProvisioningServiceCoordinator } from "../provisioning-service-coordinator.js";
import { createProvisioningFunctionStageCoordinator } from "../provisioning-function-stage-coordinator.js";
import { createProvisioningFunctionStagePolicy } from "../provisioning-function-stage-policy.js";
import { createProvisioningFunctionReader } from "../provisioning-function-reader.js";
import { createProvisioningFunctionUploader } from "../provisioning-function-uploader.js";
import { createProvisioningFunctionPublisher } from "../provisioning-function-publisher.js";
import type { ProvisioningFunctionStageStore } from "../provisioning-function-stage-store.js";
import { createProvisioningReleaseRecorder } from "../provisioning-release-recorder.js";
import { createProvisioningVaultCoordinator } from "./provisioning-vault-coordinator.js";
import { createProvisioningKeyReader } from "./provisioning-key-reader.js";
import { createProvisioningRuntimeReader } from "./provisioning-runtime-reader.js";

/** Initializes an already selected original. Owner creation and ordinary sign-in remain deliberate separate operations. */
export function createProvisioningInitializer(
  build: {
    buildId: string;
    migrations: {
      manifest: unknown;
      sources: Readonly<Record<string, string>>;
    };
    functions: {
      manifest: unknown;
      sources: Readonly<Record<string, string>>;
      runtime: unknown;
    };
  },
  configurationInput: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
    randomUUID(): string;
    now(): number;
  },
  store: Pick<
    ProvisioningFunctionStageStore,
    "signal" | "read" | "recover" | "observe"
  >,
  lifetime: AbortSignal,
) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    binding = requireHostedFunctionRuntimeBinding(
      build.functions.runtime,
      build.functions.manifest,
    ),
    configuration = provisioningManagementConfiguration(configurationInput),
    captured = {
      fetch: effects.fetch.bind(effects),
      randomUUID: effects.randomUUID.bind(effects),
    },
    now = effects.now.bind(effects),
    saved = Object.freeze({
      signal: store.signal,
      read: store.read.bind(store),
      recover: store.recover.bind(store),
      observe: store.observe.bind(store),
    }),
    owner = AbortSignal.any([lifetime, saved.signal]),
    shared = {
      buildId,
      migrations: build.migrations.manifest,
      functions: binding.manifest,
    },
    http = createProvisioningManagementHttp(configuration, captured),
    origins = createProvisioningOriginCoordinator(
      configuration,
      captured,
      owner,
    ),
    migrations = createProvisioningMigrationCoordinator(
      { ...build.migrations, buildId },
      configuration,
      captured,
      owner,
    ),
    services = createProvisioningServiceCoordinator(
      buildId,
      configuration,
      captured,
      owner,
    ),
    stages = createProvisioningFunctionStageCoordinator(
      shared,
      configuration,
      captured,
      owner,
    ),
    stagePolicy = createProvisioningFunctionStagePolicy(shared),
    functions = createProvisioningFunctionReader(
      binding.manifest,
      configuration,
      captured,
    ),
    uploader = createProvisioningFunctionUploader(
      { ...shared, sources: build.functions.sources },
      configuration,
      captured,
      saved,
      owner,
    ),
    publisher = createProvisioningFunctionPublisher(
      shared,
      configuration,
      captured,
      saved,
      owner,
    ),
    vault = createProvisioningVaultCoordinator(
      shared,
      configuration,
      captured,
      owner,
    ),
    keys = createProvisioningKeyReader(buildId, configuration, captured, owner),
    runtime = createProvisioningRuntimeReader(
      { ...shared, runtime: binding },
      configuration,
      captured,
      owner,
    ),
    releases = createProvisioningReleaseRecorder(
      {
        buildId,
        migrations: build.migrations.manifest,
        fingerprint: binding.fingerprint,
      },
      configuration,
      captured,
      owner,
    );
  let busy = false;

  async function perform(
    record: ReturnType<typeof provisioningOriginTarget>,
    credential: ReturnType<typeof provisioningManagementCredential>,
    parent: AbortSignal,
  ) {
    if (parent.aborted) throw new DomainError("cancelled");
    if (busy) throw new DomainError("retry_later");
    busy = true;
    const cleanup = new AbortController(),
      signal = AbortSignal.any([parent, cleanup.signal]);
    function step<T>(work: (owned: AbortSignal) => Promise<T>) {
      return http.perform(credential, signal, async (_token, owned) => {
        owned.throwIfAborted();
        return interruptible(work(owned), owned);
      });
    }
    try {
      const origin = await step(async (owned) =>
        provisioningMigrationOrigin(
          await origins.claim(record, credential, owned),
          record,
          buildId,
        ),
      );
      await step((owned) => migrations.apply(record, credential, owned));
      await step((owned) =>
        services.configure(origin, record, credential, owned),
      );
      let stage = await step(async (owned) => {
        const [remote, local] = await Promise.all([
          stages.read(record, credential, owned),
          saved.read(origin.originId, owned),
        ]);
        owned.throwIfAborted();
        requireProvisioningServiceOriginal(
          origin,
          remote.origin,
          record,
          buildId,
        );
        if (remote.stage !== null) {
          const original = stagePolicy.requireOriginal(
            origin,
            record,
            remote.stage,
          );
          return saved.recover(
            recoverProvisioningFunctionStage(local, original),
            owned,
          );
        }
        if (local !== null) throw new DomainError("recovery_required");
        const current = await functions.read(
          record.project.reference,
          credential,
          owned,
        );
        owned.throwIfAborted();
        // This initial-setup path cannot replace an existing function set without its original journal.
        if (current.functions.some((entry) => entry.observed !== null))
          throw new DomainError("recovery_required");
        const intent = createProvisioningFunctionStageIntent({
          deploymentId: captured.randomUUID(),
          requestedAt: toISO(new Date(now())),
          origin,
          record,
          manifest: binding.manifest,
          baseline: Object.fromEntries(
            hostedFunctionCatalog.map(({ service }) => [service, null]),
          ),
        });
        const prepared = await stages.prepare(intent, credential, owned);
        owned.throwIfAborted();
        return saved.recover(prepared, owned);
      });
      for (const { service } of hostedFunctionCatalog) {
        stage = mergeProvisioningFunctionStages(
          stage,
          await step((owned) =>
            uploader.stage(stage.intent, service, credential, owned),
          ),
        );
        if (stage.stages[service].receipt === null)
          throw new DomainError("recovery_required");
      }
      stage = mergeProvisioningFunctionStages(
        stage,
        await step((owned) =>
          publisher.publish(stage.intent, credential, owned),
        ),
      );
      const configured = await step((owned) =>
          vault.configure(origin, record, credential, owned),
        ),
        observed = await step((owned) =>
          runtime.read(stage, credential, owned),
        );
      const initialized = await step(async (owned) => {
        const [settings, material] = await Promise.all([
          services.read(origin, record, credential, owned),
          keys.read(origin, record, credential, owned),
        ]);
        owned.throwIfAborted();
        if (
          !settings.auth.configured ||
          !settings.realtime.configured ||
          material.keys.publishableKey !== configured.publishableKey
        )
          throw new DomainError("recovery_required");
        return Object.freeze({
          origin,
          stage: mergeProvisioningFunctionStages(stage, observed.stage),
          functions: observed.functions,
          connection: Object.freeze(
            hostedConnectionSchema.parse({
              id: origin.originId,
              name: record.intent.groupName,
              projectReference: record.project.reference,
              publishableKey: material.keys.publishableKey,
            }),
          ),
        });
      });
      // Last, once every check above passed: the group now runs this release. A resumed setup
      // replays the same row.
      await step((owned) => releases.record(origin, record, credential, owned));
      return initialized;
    } finally {
      cleanup.abort();
      busy = false;
    }
  }
  return Object.freeze({
    async initialize(
      recordInput: unknown,
      credentialInput: unknown,
      caller: AbortSignal,
    ) {
      const record = provisioningOriginTarget(recordInput),
        credential = provisioningManagementCredential(credentialInput),
        parent = AbortSignal.any([caller, owner]);
      if (record.intent.buildId !== buildId)
        throw new DomainError("duplicate_request_mismatch");
      const result = await perform(record, credential, parent);
      if (parent.aborted) throw new DomainError("cancelled");
      return result;
    },
    /**
     * After `initialize` refuses, names why the initial migration cannot proceed and the one step
     * to offer. Read only, and refused while an initialization holds the one-operation guard.
     */
    async diagnoseMigrations(
      recordInput: unknown,
      credentialInput: unknown,
      caller: AbortSignal,
    ) {
      const record = provisioningOriginTarget(recordInput),
        credential = provisioningManagementCredential(credentialInput),
        parent = AbortSignal.any([caller, owner]);
      if (record.intent.buildId !== buildId)
        throw new DomainError("duplicate_request_mismatch");
      if (parent.aborted) throw new DomainError("cancelled");
      if (busy) throw new DomainError("retry_later");
      busy = true;
      try {
        const result = await migrations.diagnose(record, credential, parent);
        if (parent.aborted) throw new DomainError("cancelled");
        return result;
      } finally {
        busy = false;
      }
    },
  });
}
export type ProvisioningInitializer = ReturnType<
  typeof createProvisioningInitializer
>;
