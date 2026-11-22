import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedFunctionCatalog } from "./hosted-function-artifacts.js";
import {
  requireHostedFunctionRuntimeBinding,
  requireHostedFunctionRuntimeObservation,
  hostedFunctionRuntimeObservation,
} from "./hosted-function-runtime.js";
import {
  parseProvisioningFunctionStageRecord,
  completeProvisioningFunctionStageReceipts,
} from "./hosted-provisioning-function-stage.js";
const noncesSchema = z
  .array(uuidSchema)
  .length(hostedFunctionCatalog.length)
  .refine((values) => new Set(values).size === values.length);
/** Expectations bind a complete original to this build and ten independent fresh request nonces. */
export function provisioningFunctionRuntimeExpectations(
  stageInput: unknown,
  bindingInput: unknown,
  noncesInput: unknown,
) {
  const stage = parseProvisioningFunctionStageRecord(stageInput),
    binding = requireHostedFunctionRuntimeBinding(
      bindingInput,
      stage.intent.manifest,
    ),
    receipts = completeProvisioningFunctionStageReceipts(stage),
    nonces = noncesSchema.safeParse(noncesInput);
  if (!nonces.success) throw new DomainError("invalid_input");
  return Object.freeze(
    receipts.map((receipt, index) =>
      hostedFunctionRuntimeObservation(
        {
          service: receipt.service,
          fingerprint: binding.fingerprint,
          projectReference: stage.intent.project.reference,
          deploymentId: `${stage.intent.project.reference}_${receipt.id}_${receipt.version}`,
        },
        nonces.data[index],
      ),
    ),
  );
}

/** Provider diagnostics never escape this observation boundary. */
export function provisioningFunctionRuntimeResponse(
  expected: unknown,
  status: number,
  body: unknown,
) {
  if (status === 200)
    return requireHostedFunctionRuntimeObservation(expected, body);
  if ([400, 401, 403, 404, 405, 503].includes(status))
    throw new DomainError("capability_unavailable");
  if (status === 409) throw new DomainError("recovery_required");
  throw new DomainError("retry_later");
}
