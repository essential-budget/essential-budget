import {
  parseProvisioningFirstOwnerHistoryCursor,
  provisioningFirstOwnerHistoryPage,
  provisioningFirstOwnerHistoryPageSize,
} from "@essential-budget/core/hosted-provisioning-first-owner-history";
import {
  parseRetiredProvisioningFirstOwner,
  requireProvisioningFirstOwnerReplacement,
  requireProvisioningFirstOwnerReplacementResult,
  requireProvisioningFirstOwnerSelection,
  requireProvisioningFirstOwnerSelectionResult,
} from "@essential-budget/core/hosted-provisioning-first-owner-recovery";
import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { selectMigrations } from "@essential-budget/core/database-migrations";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningOriginTarget,
  provisioningMigrationOrigin,
} from "@essential-budget/core/hosted-provisioning-origin";
import {
  parseProvisioningFirstOwnerRecord,
  requireProvisioningFirstOwnerOriginal,
  requireProvisioningFirstOwnerIntent,
  markProvisioningFirstOwnerDispatched,
  mergeProvisioningFirstOwnerRecords,
} from "@essential-budget/core/hosted-provisioning-first-owner";
import { provisioningManagementCredential } from "../provisioning-management-policy.js";
import {
  provisioningFirstOwnerCatalog,
  provisioningFirstOwnerRead,
  provisioningFirstOwnerApply,
  provisioningFirstOwnerPrepare,
  provisioningFirstOwnerClaim,
  provisioningFirstOwnerFinalize,
  provisioningFirstOwnerHistoryCatalog,
  provisioningFirstOwnerHistoryRead,
  provisioningFirstOwnerHistoryList,
  provisioningFirstOwnerReplacementApply,
  provisioningFirstOwnerReplace,
  provisioningFirstOwnerSelectionApply,
  provisioningFirstOwnerSelect,
} from "./provisioning-first-owner-sql.js";
const catalogSchema = z
  .array(z.strictObject({ supported: z.literal(true) }))
  .max(1);
const readSchema = z
  .array(
    z.strictObject({
      owner: z.unknown(),
      empty: z.boolean(),
      instance_id: uuidSchema,
    }),
  )
  .length(1);
const writeSchema = z.array(z.strictObject({ owner: z.unknown() })).length(1);
const historyReadSchema = z
  .array(
    z.strictObject({
      retired: z.unknown(),
      empty: z.boolean(),
      instance_id: uuidSchema,
    }),
  )
  .length(1);
const replacementWriteSchema = z
  .array(
    z.strictObject({
      replacement: z
        .strictObject({ retired: z.unknown(), current: z.unknown() })
        .nullable(),
    }),
  )
  .length(1);
const historyPageSchema = z
  .array(
    z.strictObject({
      instance_id: uuidSchema,
      entries: z
        .array(z.strictObject({ requestId: uuidSchema, retired: z.unknown() }))
        .max(provisioningFirstOwnerHistoryPageSize + 1),
    }),
  )
  .length(1);
const selectionWriteSchema = z
  .array(
    z.strictObject({
      selection: z
        .strictObject({
          retired: z.unknown(),
          selected: z.unknown(),
          current: z.unknown(),
        })
        .nullable(),
    }),
  )
  .length(1);
function observedRetired(input: unknown) {
  try {
    return parseRetiredProvisioningFirstOwner(input);
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
function historyRequestId(input: unknown) {
  const parsed = uuidSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
function observed(input: unknown) {
  try {
    return parseProvisioningFirstOwnerRecord(input);
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
function written(input: unknown) {
  const parsed = writeSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  return parsed.data[0]!.owner === null
    ? null
    : observed(parsed.data[0]!.owner);
}
export function createProvisioningFirstOwnerPolicy(build: {
  buildId: string;
  migrations: unknown;
}) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    ledger = selectMigrations(build.migrations, "hosted").map((entry, index) =>
      Object.freeze({
        id: entry.id,
        ordinal: index + 1,
        scope: entry.scope,
        checksum: entry.sha256,
      }),
    );
  function request(
    originInput: unknown,
    recordInput: unknown,
    credentialInput: unknown,
    query: string,
    parameters: readonly string[],
    readOnly: boolean,
  ) {
    const target = provisioningOriginTarget(recordInput),
      credential = provisioningManagementCredential(credentialInput);
    provisioningMigrationOrigin(originInput, target, buildId);
    return Object.freeze({
      url:
        "https://api.supabase.com/v1/projects/" +
        target.project.reference +
        "/database/query",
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
  return Object.freeze({
    requireOriginal(origin: unknown, record: unknown, intent: unknown) {
      return requireProvisioningFirstOwnerOriginal(
        origin,
        record,
        intent,
        buildId,
      );
    },
    catalogRequest(origin: unknown, record: unknown, credential: unknown) {
      return request(
        origin,
        record,
        credential,
        provisioningFirstOwnerCatalog,
        [],
        true,
      );
    },
    catalogResult(input: unknown) {
      const parsed = catalogSchema.safeParse(input);
      if (!parsed.success) throw new DomainError("capability_unavailable");
      return parsed.data.length === 1;
    },
    readRequest(
      originInput: unknown,
      recordInput: unknown,
      credential: unknown,
    ) {
      const target = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(originInput, target, buildId);
      return request(
        origin,
        target,
        credential,
        provisioningFirstOwnerRead,
        [
          origin.originId,
          origin.createdAt,
          JSON.stringify(target.intent),
          JSON.stringify(target.project),
        ],
        true,
      );
    },
    readResult(origin: unknown, record: unknown, input: unknown) {
      if (Array.isArray(input) && input.length === 0)
        throw new DomainError("duplicate_request_mismatch");
      const parsed = readSchema.safeParse(input);
      if (!parsed.success) throw new DomainError("capability_unavailable");
      const row = parsed.data[0]!;
      if (row.empty) {
        if (row.owner !== null) throw new DomainError("capability_unavailable");
        return null;
      }
      const value = observed(row.owner);
      requireProvisioningFirstOwnerOriginal(
        origin,
        record,
        value.intent,
        buildId,
      );
      if (value.instanceId !== row.instance_id)
        throw new DomainError("duplicate_request_mismatch");
      return value;
    },
    prepareRequest(
      originInput: unknown,
      recordInput: unknown,
      intentInput: unknown,
      credential: unknown,
    ) {
      const origin = provisioningMigrationOrigin(
          originInput,
          recordInput,
          buildId,
        ),
        intent = requireProvisioningFirstOwnerOriginal(
          origin,
          recordInput,
          intentInput,
          buildId,
        );
      return request(
        origin,
        recordInput,
        credential,
        provisioningFirstOwnerApply,
        [
          provisioningFirstOwnerPrepare,
          JSON.stringify({ origin, ledger, intent }),
        ],
        false,
      );
    },
    prepareResult(
      origin: unknown,
      record: unknown,
      intentInput: unknown,
      input: unknown,
    ) {
      const intent = requireProvisioningFirstOwnerOriginal(
          origin,
          record,
          intentInput,
          buildId,
        ),
        value = written(input);
      if (value === null) throw new DomainError("recovery_required");
      return requireProvisioningFirstOwnerIntent(value, intent);
    },
    claimRequest(
      originInput: unknown,
      recordInput: unknown,
      ownerInput: unknown,
      credential: unknown,
    ) {
      const origin = provisioningMigrationOrigin(
          originInput,
          recordInput,
          buildId,
        ),
        previous = parseProvisioningFirstOwnerRecord(ownerInput),
        next = markProvisioningFirstOwnerDispatched(previous);
      requireProvisioningFirstOwnerOriginal(
        origin,
        recordInput,
        previous.intent,
        buildId,
      );
      return request(
        origin,
        recordInput,
        credential,
        provisioningFirstOwnerApply,
        [
          provisioningFirstOwnerClaim,
          JSON.stringify({ origin, ledger, previous, next }),
        ],
        false,
      );
    },
    finalizeRequest(
      originInput: unknown,
      recordInput: unknown,
      ownerInput: unknown,
      credential: unknown,
    ) {
      const origin = provisioningMigrationOrigin(
          originInput,
          recordInput,
          buildId,
        ),
        previous = parseProvisioningFirstOwnerRecord(ownerInput);
      requireProvisioningFirstOwnerOriginal(
        origin,
        recordInput,
        previous.intent,
        buildId,
      );
      if (!previous.dispatched) throw new DomainError("invalid_input");
      return request(
        origin,
        recordInput,
        credential,
        provisioningFirstOwnerApply,
        [
          provisioningFirstOwnerFinalize,
          JSON.stringify({ origin, ledger, previous }),
        ],
        false,
      );
    },
    finalizeResult(previous: unknown, input: unknown) {
      const value = written(input);
      if (value === null) throw new DomainError("recovery_required");
      if (value.provisionedAt === null)
        throw new DomainError("capability_unavailable");
      return mergeProvisioningFirstOwnerRecords(previous, value);
    },
    historyCatalogRequest(
      origin: unknown,
      record: unknown,
      credential: unknown,
    ) {
      return request(
        origin,
        record,
        credential,
        provisioningFirstOwnerHistoryCatalog,
        [],
        true,
      );
    },
    historyRequest(
      originInput: unknown,
      recordInput: unknown,
      requestIdInput: unknown,
      credential: unknown,
    ) {
      const target = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(originInput, target, buildId),
        requestId = historyRequestId(requestIdInput);
      return request(
        origin,
        target,
        credential,
        provisioningFirstOwnerHistoryRead,
        [
          origin.originId,
          origin.createdAt,
          JSON.stringify(target.intent),
          JSON.stringify(target.project),
          requestId,
        ],
        true,
      );
    },
    historyResult(
      origin: unknown,
      record: unknown,
      requestIdInput: unknown,
      input: unknown,
    ) {
      const requestId = historyRequestId(requestIdInput);
      if (Array.isArray(input) && input.length === 0)
        throw new DomainError("duplicate_request_mismatch");
      const parsed = historyReadSchema.safeParse(input);
      if (!parsed.success) throw new DomainError("capability_unavailable");
      const row = parsed.data[0]!;
      if (row.empty) {
        if (row.retired !== null)
          throw new DomainError("capability_unavailable");
        return null;
      }
      const retired = observedRetired(row.retired);
      requireProvisioningFirstOwnerOriginal(
        origin,
        record,
        retired.owner.intent,
        buildId,
      );
      if (
        retired.owner.intent.requestId !== requestId ||
        retired.owner.instanceId !== row.instance_id
      )
        throw new DomainError("duplicate_request_mismatch");
      return retired;
    },
    historyPageRequest(
      originInput: unknown,
      recordInput: unknown,
      cursorInput: unknown,
      credential: unknown,
    ) {
      const target = provisioningOriginTarget(recordInput),
        origin = provisioningMigrationOrigin(originInput, target, buildId),
        cursor = parseProvisioningFirstOwnerHistoryCursor(cursorInput);
      return request(
        origin,
        target,
        credential,
        provisioningFirstOwnerHistoryList,
        [
          origin.originId,
          origin.createdAt,
          JSON.stringify(target.intent),
          JSON.stringify(target.project),
          JSON.stringify(cursor),
        ],
        true,
      );
    },
    historyPageResult(
      origin: unknown,
      record: unknown,
      cursorInput: unknown,
      input: unknown,
    ) {
      const cursor = parseProvisioningFirstOwnerHistoryCursor(cursorInput);
      if (Array.isArray(input) && input.length === 0)
        throw new DomainError("duplicate_request_mismatch");
      const parsed = historyPageSchema.safeParse(input);
      if (!parsed.success) throw new DomainError("capability_unavailable");
      const row = parsed.data[0]!,
        entries = row.entries.map((value) => {
          const retired = observedRetired(value.retired);
          requireProvisioningFirstOwnerOriginal(
            origin,
            record,
            retired.owner.intent,
            buildId,
          );
          if (
            retired.owner.instanceId !== row.instance_id ||
            retired.owner.intent.requestId !== value.requestId
          )
            throw new DomainError("duplicate_request_mismatch");
          return retired;
        });
      return provisioningFirstOwnerHistoryPage(entries, cursor);
    },
    replacementRequest(
      originInput: unknown,
      recordInput: unknown,
      previousInput: unknown,
      intentInput: unknown,
      credential: unknown,
    ) {
      const origin = provisioningMigrationOrigin(
          originInput,
          recordInput,
          buildId,
        ),
        previous = parseProvisioningFirstOwnerRecord(previousInput),
        intent = requireProvisioningFirstOwnerReplacement(
          previous,
          intentInput,
        );
      requireProvisioningFirstOwnerOriginal(
        origin,
        recordInput,
        previous.intent,
        buildId,
      );
      return request(
        origin,
        recordInput,
        credential,
        provisioningFirstOwnerReplacementApply,
        [
          provisioningFirstOwnerReplace,
          JSON.stringify({ origin, ledger, previous, intent }),
        ],
        false,
      );
    },
    replacementResult(previous: unknown, intent: unknown, input: unknown) {
      const parsed = replacementWriteSchema.safeParse(input);
      if (!parsed.success) throw new DomainError("capability_unavailable");
      const value = parsed.data[0]!.replacement;
      if (value === null) throw new DomainError("recovery_required");
      return requireProvisioningFirstOwnerReplacementResult(
        previous,
        intent,
        observedRetired(value.retired),
        observed(value.current),
      );
    },
    selectionRequest(
      originInput: unknown,
      recordInput: unknown,
      previousInput: unknown,
      selectedInput: unknown,
      credential: unknown,
    ) {
      const origin = provisioningMigrationOrigin(
          originInput,
          recordInput,
          buildId,
        ),
        previous = parseProvisioningFirstOwnerRecord(previousInput),
        selected = requireProvisioningFirstOwnerSelection(
          previous,
          selectedInput,
        );
      requireProvisioningFirstOwnerOriginal(
        origin,
        recordInput,
        previous.intent,
        buildId,
      );
      return request(
        origin,
        recordInput,
        credential,
        provisioningFirstOwnerSelectionApply,
        [
          provisioningFirstOwnerSelect,
          JSON.stringify({ origin, ledger, previous, selected }),
        ],
        false,
      );
    },
    selectionResult(previous: unknown, selected: unknown, input: unknown) {
      const parsed = selectionWriteSchema.safeParse(input);
      if (!parsed.success) throw new DomainError("capability_unavailable");
      const value = parsed.data[0]!.selection;
      if (value === null) throw new DomainError("recovery_required");
      return requireProvisioningFirstOwnerSelectionResult(
        previous,
        selected,
        observedRetired(value.retired),
        observedRetired(value.selected),
        observed(value.current),
      );
    },
    claimResult(previous: unknown, input: unknown) {
      const expected = markProvisioningFirstOwnerDispatched(previous),
        value = written(input);
      if (value !== null && JSON.stringify(value) !== JSON.stringify(expected))
        throw new DomainError("duplicate_request_mismatch");
      return value;
    },
  });
}
