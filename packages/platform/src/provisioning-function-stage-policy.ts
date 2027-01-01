import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { selectMigrations } from "@essential-budget/core/database-migrations";
import { hostedFunctionManifestSchema } from "@essential-budget/core/hosted-function-artifacts";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningMigrationOrigin,
  provisioningOriginClaimInput,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import {
  isProvisioningFunctionUpgradeIntent,
  prepareProvisioningFunctionStage,
  parseProvisioningFunctionStageRecord,
  markProvisioningFunctionStageDispatched,
  markProvisioningFunctionPublicationDispatched,
  observeProvisioningFunctionStage,
  type ProvisioningFunctionStageRecord,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { observeProvisioningFunctionPublication } from "@essential-budget/core/hosted-provisioning-functions";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";
import { provisioningMigrationApply } from "./provisioning-migration-sql.js";
import {
  provisioningFunctionStageRead,
  provisioningFunctionStageCommit,
} from "./provisioning-function-stage-sql.js";
import {
  provisioningUpgradeFunctionStageCommit,
  provisioningUpgradeFunctionStageRead,
} from "./provisioning-upgrade-function-stage-sql.js";
import { provisioningUpgradeLeaseHolderSchema } from "./provisioning-upgrade-lease-policy.js";

const responseSchema = z
  .array(z.strictObject({ stage: z.unknown(), empty: z.boolean() }))
  .length(1);
const upgradeResponseSchema = z
  .array(z.strictObject({ present: z.boolean(), stage: z.unknown() }))
  .length(1);
const epochSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
type StageBuild = { buildId: string; migrations: unknown; functions: unknown };
type ClaimedOrigin = ReturnType<typeof provisioningMigrationOrigin>;

/**
 * The parts both kinds of staging share: the exact release manifests and history, the Management
 * query request, and every transition's write. `stagedBuild` names the build a record stages,
 * `send` how its fixed SQL is sent.
 */
function stagePolicy(
  build: StageBuild,
  kind: {
    stagedBuild(record: ProvisioningFunctionStageRecord): string;
    origin(
      originInput: unknown,
      target: ReturnType<typeof provisioningOriginTarget>,
      buildId: string,
    ): ClaimedOrigin;
    send(
      previous: ProvisioningFunctionStageRecord | null,
      next: ProvisioningFunctionStageRecord,
      ledger: unknown,
    ): readonly [string, string];
  },
) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    functions = hostedFunctionManifestSchema.parse(build.functions),
    ledger = selectMigrations(build.migrations, "hosted").map((entry, index) =>
      Object.freeze({
        id: entry.id,
        ordinal: index + 1,
        scope: entry.scope,
        checksum: entry.sha256,
      }),
    );
  function requireBuild(record: ProvisioningFunctionStageRecord) {
    if (kind.stagedBuild(record) !== buildId)
      throw new DomainError("duplicate_request_mismatch");
    for (const entry of record.intent.manifest.functions) {
      const expected = functions.functions.find(
        (value) => value.service === entry.service,
      )!;
      if (
        entry.sha256 !== expected.sha256 ||
        entry.byteSize !== expected.byteSize
      )
        throw new DomainError("duplicate_request_mismatch");
    }
  }
  function bindOriginal(
    origin: ClaimedOrigin,
    target: ReturnType<typeof provisioningOriginTarget>,
    stage: ProvisioningFunctionStageRecord,
  ) {
    if (
      stage.intent.originId !== origin.originId ||
      stage.intent.originCreatedAt !== origin.createdAt ||
      JSON.stringify(stage.intent.setup) !== JSON.stringify(target.intent) ||
      JSON.stringify(stage.intent.project) !== JSON.stringify(target.project)
    )
      throw new DomainError("duplicate_request_mismatch");
    requireBuild(stage);
    return stage;
  }
  function request(
    reference: string,
    credentialInput: unknown,
    query: string,
    parameters: readonly string[],
    readOnly: boolean,
  ) {
    const credential = provisioningManagementCredential(credentialInput);
    return Object.freeze({
      url:
        "https://api.supabase.com/v1/projects/" + reference + "/database/query",
      method: "POST" as const,
      headers: Object.freeze({
        Authorization: "Bearer " + credential.managementToken,
        Accept: "application/json",
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      }),
      body: JSON.stringify({
        query,
        parameters,
        read_only: readOnly,
        disable_statement_timeout: false,
      }),
    });
  }
  function write(
    previous: ProvisioningFunctionStageRecord | null,
    next: ProvisioningFunctionStageRecord,
    credential: unknown,
  ) {
    requireBuild(next);
    return request(
      next.intent.project.reference,
      credential,
      provisioningMigrationApply,
      kind.send(previous, next, ledger),
      false,
    );
  }
  function stored(
    origin: ClaimedOrigin,
    target: ReturnType<typeof provisioningOriginTarget>,
    value: unknown,
  ) {
    let stage: ProvisioningFunctionStageRecord;
    try {
      stage = parseProvisioningFunctionStageRecord(value);
    } catch {
      throw new DomainError("capability_unavailable");
    }
    return bindOriginal(origin, target, stage);
  }
  return Object.freeze({
    request,
    stored,
    origin(originInput: unknown, recordInput: unknown) {
      const target = provisioningOriginTarget(recordInput);
      return Object.freeze({
        target,
        origin: kind.origin(originInput, target, buildId),
      });
    },
    requireOriginal(
      originInput: unknown,
      recordInput: unknown,
      stageInput: unknown,
    ) {
      const target = provisioningOriginTarget(recordInput),
        origin = kind.origin(originInput, target, buildId);
      return bindOriginal(
        origin,
        target,
        parseProvisioningFunctionStageRecord(stageInput),
      );
    },
    prepareRequest(intent: unknown, credential: unknown) {
      return write(null, prepareProvisioningFunctionStage(intent), credential);
    },
    claimRequest(recordInput: unknown, service: unknown, credential: unknown) {
      const record = parseProvisioningFunctionStageRecord(recordInput);
      return write(
        record,
        markProvisioningFunctionStageDispatched(record, service),
        credential,
      );
    },
    observeRequest(
      recordInput: unknown,
      receipt: unknown,
      credential: unknown,
    ) {
      const record = parseProvisioningFunctionStageRecord(recordInput);
      return write(
        record,
        observeProvisioningFunctionStage(record, receipt),
        credential,
      );
    },
    claimPublicationRequest(recordInput: unknown, credential: unknown) {
      const record = parseProvisioningFunctionStageRecord(recordInput);
      return write(
        record,
        markProvisioningFunctionPublicationDispatched(record),
        credential,
      );
    },
    observePublicationRequest(
      recordInput: unknown,
      responseInput: unknown,
      credential: unknown,
    ) {
      const record = parseProvisioningFunctionStageRecord(recordInput);
      return write(
        record,
        observeProvisioningFunctionPublication(record, responseInput),
        credential,
      );
    },
  });
}

/** Composition supplies the exact release manifests; callers cannot supply SQL or a different build. */
export function createProvisioningFunctionStagePolicy(build: StageBuild) {
  const shared = stagePolicy(build, {
    // Initial setup stages only the creation build's own functions, never an upgrade.
    stagedBuild(record) {
      if (isProvisioningFunctionUpgradeIntent(record.intent))
        throw new DomainError("duplicate_request_mismatch");
      return record.intent.setup.buildId;
    },
    origin: provisioningMigrationOrigin,
    send: (previous, next, ledger) => [
      provisioningFunctionStageCommit,
      JSON.stringify({ previous, next, ledger }),
    ],
  });
  const { request, stored, origin: bind, ...writes } = shared;
  return Object.freeze({
    ...writes,
    readRequest(
      originInput: unknown,
      recordInput: unknown,
      credential: unknown,
      term?: number,
    ) {
      if (term !== undefined) throw new DomainError("invalid_input");
      const { origin, target: record } = bind(originInput, recordInput);
      return request(
        record.project.reference,
        credential,
        provisioningFunctionStageRead,
        [
          origin.originId,
          origin.createdAt,
          JSON.stringify(record.intent),
          JSON.stringify(record.project),
        ],
        true,
      );
    },
    readResult(
      originInput: unknown,
      recordInput: unknown,
      responseInput: unknown,
      term?: number,
    ) {
      if (term !== undefined) throw new DomainError("invalid_input");
      const { origin, target } = bind(originInput, recordInput),
        parsed = responseSchema.safeParse(responseInput);
      if (Array.isArray(responseInput) && responseInput.length === 0)
        throw new DomainError("duplicate_request_mismatch");
      if (!parsed.success) throw new DomainError("capability_unavailable");
      if (parsed.data[0]!.empty) {
        if (parsed.data[0]!.stage !== null)
          throw new DomainError("capability_unavailable");
        return null;
      }
      return stored(origin, target, parsed.data[0]!.stage);
    },
  });
}

/**
 * Staging for one upgrade lease term. The holder is captured here and sent only as bound data to
 * the fence; it is never stored or read back. Records name the term by epoch, stage this build's
 * functions, and belong to a group this app created, whatever build created it.
 */
export function createProvisioningFunctionUpgradeStagePolicy(
  build: StageBuild,
  holderInput: unknown,
) {
  const parsedHolder =
    provisioningUpgradeLeaseHolderSchema.safeParse(holderInput);
  if (!parsedHolder.success) throw new DomainError("invalid_input");
  const holder = parsedHolder.data;
  function term(record: ProvisioningFunctionStageRecord) {
    if (!isProvisioningFunctionUpgradeIntent(record.intent))
      throw new DomainError("duplicate_request_mismatch");
    return record.intent.upgrade;
  }
  const shared = stagePolicy(build, {
    stagedBuild: (record) => term(record).buildId,
    origin(originInput, target) {
      const { origin } = provisioningOriginClaimInput(originInput, target);
      if (origin.intent === null)
        throw new DomainError("duplicate_request_mismatch");
      return origin;
    },
    send: (previous, next, ledger) => [
      provisioningUpgradeFunctionStageCommit,
      JSON.stringify({
        holder,
        epoch: term(next).epoch,
        previous,
        next,
        ledger,
      }),
    ],
  });
  const { request, stored, origin: bind, ...writes } = shared;
  function epoch(value: unknown) {
    const parsed = epochSchema.safeParse(value);
    if (!parsed.success) throw new DomainError("invalid_input");
    return parsed.data;
  }
  return Object.freeze({
    ...writes,
    readRequest(
      originInput: unknown,
      recordInput: unknown,
      credential: unknown,
      termInput?: number,
    ) {
      const value = epoch(termInput),
        { target } = bind(originInput, recordInput);
      return request(
        target.project.reference,
        credential,
        provisioningUpgradeFunctionStageRead,
        [String(value)],
        true,
      );
    },
    readResult(
      originInput: unknown,
      recordInput: unknown,
      responseInput: unknown,
      termInput?: number,
    ) {
      const value = epoch(termInput),
        { origin, target } = bind(originInput, recordInput),
        parsed = upgradeResponseSchema.safeParse(responseInput);
      if (!parsed.success || !parsed.data[0]!.present)
        throw new DomainError("capability_unavailable");
      if (parsed.data[0]!.stage === null) return null;
      const stage = stored(origin, target, parsed.data[0]!.stage);
      if (term(stage).epoch !== value)
        throw new DomainError("capability_unavailable");
      return stage;
    },
  });
}

/** Initial setup's policy without a holder, an upgrade term's with one. */
export function provisioningFunctionStagePolicyFor(
  build: StageBuild,
  holder?: unknown,
) {
  return holder === undefined
    ? createProvisioningFunctionStagePolicy(build)
    : createProvisioningFunctionUpgradeStagePolicy(build, holder);
}
