import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { selectMigrations } from "@essential-budget/core/database-migrations";
import { hostedFunctionManifestSchema } from "@essential-budget/core/hosted-function-artifacts";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import {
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

const responseSchema = z
  .array(z.strictObject({ stage: z.unknown(), empty: z.boolean() }))
  .length(1);

/** Composition supplies the exact release manifests; callers cannot supply SQL or a different build. */
export function createProvisioningFunctionStagePolicy(build: {
  buildId: string;
  migrations: unknown;
  functions: unknown;
}) {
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
    if (record.intent.setup.buildId !== buildId)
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
    origin: ReturnType<typeof provisioningMigrationOrigin>,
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
      [
        provisioningFunctionStageCommit,
        JSON.stringify({ previous, next, ledger }),
      ],
      false,
    );
  }
  return Object.freeze({
    requireOriginal(
      originInput: unknown,
      recordInput: unknown,
      stageInput: unknown,
    ) {
      const target = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(originInput, target, buildId);
      return bindOriginal(
        origin,
        target,
        parseProvisioningFunctionStageRecord(stageInput),
      );
    },
    readRequest(
      originInput: unknown,
      recordInput: unknown,
      credential: unknown,
    ) {
      const record = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(originInput, record, buildId);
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
    ) {
      const target = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(originInput, target, buildId),
        parsed = responseSchema.safeParse(responseInput);
      if (Array.isArray(responseInput) && responseInput.length === 0)
        throw new DomainError("duplicate_request_mismatch");
      if (!parsed.success) throw new DomainError("capability_unavailable");
      if (parsed.data[0]!.empty) {
        if (parsed.data[0]!.stage !== null)
          throw new DomainError("capability_unavailable");
        return null;
      }
      let stage: ProvisioningFunctionStageRecord;
      try {
        stage = parseProvisioningFunctionStageRecord(parsed.data[0]!.stage);
      } catch {
        throw new DomainError("capability_unavailable");
      }
      return bindOriginal(origin, target, stage);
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
